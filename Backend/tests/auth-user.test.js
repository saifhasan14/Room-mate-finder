import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { describe, it, before, after } from "node:test";
import bcrypt from "bcrypt";
import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../models/User.js";
import Post from "../models/Post.js";
import SavedPost from "../models/SavedPost.js";
import Chat from "../models/Chat.js";
import { getUser } from "../controllers/user.controller.js";
import { connectDB, disconnectDB } from "../lib/db.js";

const port = process.env.TEST_MONGO_PORT;
describe("auth and user HTTP contracts", { skip: !port }, () => {
  let server;
  const secret = randomUUID();
  before(async () => {
    assert.match(port, /^\d{1,5}$/);
    process.env.DATABASE_URL = `mongodb://127.0.0.1:${port}/room_auth_${randomUUID()}?directConnection=true`;
    process.env.JWT_SECRET_KEY = secret;
    await connectDB();
    // Only this new, isolated database needs fixture indexes.
    await User.createIndexes();
    await SavedPost.createIndexes();
    const app = express();
    app.use(express.json(), cookieParser());
    app.use("/api/auth", (await import("../routes/auth.route.js")).default);
    app.use("/api/users", (await import("../routes/user.route.js")).default);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
  });
  after(async () => {
    server?.close();
    await disconnectDB();
  });

  async function request(method, path, status, body, cookie) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
      method, headers: { "Content-Type": "application/json", ...(cookie && { cookie }) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
    });
    assert.equal(response.status, status, method + " " + path);
    const data = await response.json();
    const header = response.headers.get("set-cookie");
    return { data, header, cookie: header?.split(";")[0] };
  }

  const account = name => ({ username: name, email: name + "@example.test", password: "test-only" });
  const register = name => request("POST", "auth/register", 200, account(name));

  it("registers, hashes, signs the existing cookie, logs in and clears the cookie", async () => {
    const input = account("maya");
    const registered = await register(input.username);
    const { id } = registered.data;
    assert.match(id, /^[a-f0-9]{24}$/);
    assert.deepEqual(Object.keys(registered.data).sort(), ["avatar", "createdAt", "email", "id", "username"]);
    assert.equal(registered.data.avatar, null);
    const stored = await User.findById(id).select("+password");
    assert.equal(bcrypt.getRounds(stored.password), 10);
    assert(await bcrypt.compare(input.password, stored.password));
    const login = await request("POST", "auth/login", 200, input);
    assert.deepEqual(login.data, registered.data);
    for (const result of [registered, login]) {
      assert(result.header.includes("HttpOnly") && result.header.includes("Max-Age=604800"));
      const payload = jwt.verify(result.cookie.slice("token=".length), secret);
      assert.equal(payload.id, id);
      assert.equal(payload.isAdmin, false);
      assert.equal(payload.exp - payload.iat, 604800);
    }
    const logout = await request("POST", "auth/logout", 200, {}, login.cookie);
    assert.equal(logout.cookie, "token=");
    assert.equal(logout.data.message, "Logout Successful");
  });

  it("rejects duplicate username/email and preserves login errors", async () => {
    await register("amy");
    for (const field of ["username", "email"]) {
      const body = { ...account("other"), [field]: account("amy")[field] };
      const result = await request("POST", "auth/register", 400, body);
      assert.equal(result.data.message, "Username or Email already exist");
    }
    for (const input of [account("absent"), { username: "amy", password: "wrong" }, {}]) {
      const result = await request("POST", "auth/login", 400, input);
      assert.equal(result.data.message, input.username ? "Invalid Credentials!" : "Credentials Required!");
    }
  });

  it("enforces authentication and ownership, updates credentials and handles missing owners", async () => {
    const { cookie, data } = await register("sam");
    const path = "users/" + data.id;
    await request("GET", "users/profilePosts", 401);
    await request("GET", "users/profilePosts", 403, undefined, "token=invalid");
    for (const method of ["PUT", "DELETE"]) {
      await request(method, "users/" + new mongoose.Types.ObjectId(), 403, {}, cookie);
    }
    const changed = await request("PUT", path, 200, { avatar: "avatar.jpg", password: "" }, cookie);
    assert.deepEqual(changed.data, { ...data, avatar: "avatar.jpg" });
    await request("POST", "auth/login", 200, account("sam"));
    const updated = { ...account("sara"), password: "changed-password" };
    await request("PUT", path, 200, updated, cookie);
    await request("POST", "auth/login", 200, updated);
    await request("POST", "auth/login", 400, account("sara"));
    await request("POST", "auth/login", 400, account("sam"));
    assert.equal((await request("DELETE", path, 200, {}, cookie)).data.message, "User deleted");
    await request("PUT", path, 404, { username: "gone" }, cookie);
    await request("DELETE", path, 404, {}, cookie);
  });

  it("toggles saved posts, populates profile results and protects related records", async () => {
    const { cookie, data } = await register("owner");
    const reader = await register("reader");
    const post = await Post.create({ userId: data.id, title: "Room", city: "Pune", price: 7000,
      images: [], bedroom: 1, bathroom: 1, type: "rent", property: "flat",
      address: "Example", latitude: "18", longitude: "73" });
    const save = () => request("POST", "users/save", 200, { postId: post.id }, reader.cookie);
    assert.equal((await save()).data.message, "Post saved");
    const profile = async token => (await request("GET", "users/profilePosts", 200, undefined, token)).data;
    const listing = JSON.parse(JSON.stringify(post));
    assert.deepEqual(await profile(cookie), { userPosts: [listing], savedPosts: [] });
    assert.deepEqual(await profile(reader.cookie), { userPosts: [], savedPosts: [listing] });
    await request("DELETE", "users/" + data.id, 409, {}, cookie);
    await request("DELETE", "users/" + reader.data.id, 409, {}, reader.cookie);
    assert.equal((await save()).data.message, "Post removed from saved list");
    assert.deepEqual((await profile(reader.cookie)).savedPosts, []);
    await request("POST", "users/save", 400, { postId: "invalid" }, cookie);
    const missing = new mongoose.Types.ObjectId();
    await SavedPost.create({ userId: reader.data.id, postId: missing });
    assert.deepEqual((await profile(reader.cookie)).savedPosts, []);
    assert(await SavedPost.exists({ postId: missing }));
  });

  it("reads a pre-existing account without rewriting it or exposing its hash", async () => {
    const input = account("legacy");
    const original = { ...input, password: await bcrypt.hash(input.password, 10), createdAt: new Date() };
    const { insertedId } = await User.collection.insertOne(original);
    const { data } = await request("POST", "auth/login", 200, input);
    assert.equal(data.id, String(insertedId));
    assert.equal(data.avatar, null);
    const users = (await request("GET", "users", 200)).data;
    assert.deepEqual(users.find(user => user.id === data.id), data);
    assert(users.every(user => !("password" in user || "_id" in user)));
    assert.deepEqual(await User.collection.findOne({ _id: insertedId }), original);
  });

  it("preserves the unmounted getUser handler's missing and invalid ID responses", async () => {
    const res = {
      status(code) { this.code = code; return this; },
      json(data) { return { code: this.code, data }; }
    };
    const lookup = id => getUser({ params: { id } }, res);
    const { data } = await register("lookup");
    assert.deepEqual((await lookup(data.id)).data, { ...data, createdAt: new Date(data.createdAt) });
    assert.deepEqual(await lookup(String(new mongoose.Types.ObjectId())), { code: 200, data: null });
    assert.deepEqual(await lookup("invalid"), { code: 500, data: { message: "Failed to get user!" } });
  });

  it("handles a duplicate-key race, invalid updates and duplicate profile emails", async t => {
    const owner = await register("edit");
    const path = "users/" + owner.data.id;
    const other = await register("taken");
    // Simulate the stale duplicate check and let MongoDB enforce the real index.
    const exists = t.mock.method(User, "exists", async () => null);
    const conflict = await request("POST", "auth/register", 400, account("taken"));
    exists.mock.restore();
    assert.equal(conflict.data.message, "Username or Email already exist");
    await request("PUT", path, 409, { email: other.data.email }, owner.cookie);
    await request("PUT", path, 400, { username: null }, owner.cookie);
    const login = await request("POST", "auth/login", 200, account("edit"));
    assert.deepEqual(login.data, owner.data);
    await request("POST", "auth/login", 400, { username: { $ne: null }, password: "test-only" });
  });

  it("counts only unread conversations for either participant", async () => {
    const { data, cookie } = await register("chats");
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    await Chat.create([
      { user1Id: a, user2Id: data.id, seenBy: [a] },
      { user1Id: data.id, user2Id: b, seenBy: [] },
      { user1Id: data.id, user2Id: a, seenBy: [data.id] },
      { user1Id: a, user2Id: b, seenBy: [] }
    ]);
    const result = await request("GET", "users/notification", 200, undefined, cookie);
    assert.equal(result.data, 2);
  });
});
