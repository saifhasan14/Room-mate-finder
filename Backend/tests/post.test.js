import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { before, after, describe, it } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../models/User.js";
import Post from "../models/Post.js";
import PostDetail from "../models/PostDetail.js";
import SavedPost from "../models/SavedPost.js";
import { connectDB, disconnectDB } from "../lib/db.js";

const port = process.env.TEST_MONGO_PORT;
describe("listing HTTP contracts", { skip: !port }, () => {
  const secret = randomUUID();
  let owner, reader, server;
  const postData = {
    title: "Garden room", price: 8000, images: ["a.jpg"], city: "Pune",
    address: "Lake Road", type: "share", property: "flat", bedroom: 2,
    bathroom: 1, latitude: "18.5", longitude: "73.8"
  };
  const postDetail = { desc: "Sunny", bus: 0, pet: "allowed" };

  before(async () => {
    assert.match(port, /^\d{1,5}$/);
    process.env.DATABASE_URL = `mongodb://127.0.0.1:${port}/room_posts_${randomUUID()}?directConnection=true`;
    process.env.JWT_SECRET_KEY = secret;
    await connectDB();
    await PostDetail.createIndexes();
    await SavedPost.createIndexes();
    [owner, reader] = await User.create(["owner", "reader"].map(username => ({
      username, email: username + "@example.test", password: "fixture"
    })));
    const app = express();
    app.use(express.json(), cookieParser());
    app.use("/api/posts", (await import("../routes/post.route.js")).default);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
  });

  after(async () => {
    server?.close();
    await disconnectDB();
  });

  async function request(method, path, status, user, body) {
    const headers = { "Content-Type": "application/json" };
    if (user) headers.cookie = "token=" + (user === "invalid" ? user : jwt.sign({ id: user.id }, secret));
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/posts${path}`, {
      method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(6000)
    });
    const text = await res.text();
    assert.equal(res.status, status, method + " " + path + " " + text);
    return text ? JSON.parse(text) : null;
  }

  it("requires a token for all writes and rejects non-owner deletion", async () => {
    const post = await Post.create({ ...postData, userId: owner.id });
    for (const method of ["POST", "PUT", "DELETE"]) {
      const path = method === "POST" ? "" : "/" + post.id;
      await request(method, path, 401, null, {});
      await request(method, path, 403, "invalid", {});
    }
    const denied = await request("DELETE", "/" + post.id, 403, reader);
    assert.equal(denied.message, "Not Authorized!");
    assert.equal((await request("DELETE", "/" + post.id, 200, owner)).message, "Post deleted");
    assert.equal(await Post.findById(post.id), null);
  });

  it("creates a listing with details, returns public owner fields and personalizes isSaved", async () => {
    const created = await request("POST", "", 200, owner, { postData, postDetail });
    assert.match(created.id, /^[a-f0-9]{24}$/);
    assert.deepEqual(created, { ...postData, userId: owner.id, id: created.id, createdAt: created.createdAt });
    const path = "/" + created.id;
    const detail = await PostDetail.findOne({ postId: created.id });
    const result = await request("GET", path, 200);
    assert.deepEqual(await request("GET", path, 200, "invalid"), result);
    assert.deepEqual(result, {
      ...created, isSaved: false, user: { id: owner.id, username: owner.username, avatar: null },
      postDetail: { ...postDetail, id: detail.id, postId: created.id,
        income: null, utilities: null, size: null, hospital: null, restaurant: null }
    });
    await SavedPost.create({ userId: reader.id, postId: created.id });
    assert.equal((await request("GET", path, 200, reader)).isSaved, true);
    assert.equal((await request("GET", path, 200, owner)).isSaved, false);
    await request("DELETE", path, 409, owner);
    assert(await Post.exists({ _id: created.id }));
  });

  it("preserves all six exact and inclusive filters and the unwrapped listing array", async () => {
    const listing = await Post.create({ ...postData, userId: owner.id, city: "Delhi" });
    await Post.create({ ...postData, userId: owner.id, city: "Delhi", price: 9000 });
    const path = "?city=Delhi&type=share&property=flat&bedroom=2&minPrice=8000&maxPrice=8000";
    assert.deepEqual(await request("GET", path, 200), [JSON.parse(JSON.stringify(listing))]);
    assert.deepEqual(await request("GET", "?city=Delhi&property=house", 200), []);
    assert.equal((await request("GET", "?city=Delhi&bedroom=&minPrice=", 200)).length, 2);
    const { postDetail: missing } = await request("GET", "/" + listing.id, 200);
    assert.equal(missing.desc, "");
    assert.equal(missing.size, null);
    assert.equal(await PostDetail.exists({ postId: listing.id }), null);
  });

  it("rolls back invalid nested creates and preserves missing listing responses", async () => {
    const data = { ...postData, title: "Invalid create" };
    await request("POST", "", 400, owner, { postData: data, postDetail: { size: 10 } });
    assert.equal(await Post.exists({ title: data.title }), null);
    const path = "/" + new mongoose.Types.ObjectId();
    await request("GET", path, 404);
    await request("GET", "/invalid", 400);
    await request("DELETE", path, 404, owner);
  });

  it("returns empty 200 on PUT and deletes the owned detail atomically", async () => {
    const post = await Post.create({ ...postData, userId: owner.id });
    await PostDetail.create({ ...postDetail, postId: post.id });
    assert.equal(await request("PUT", "/" + post.id, 200, owner, { postData: { price: 42 } }), null);
    assert.equal((await Post.findById(post.id)).price, 42);
    await request("DELETE", "/" + post.id, 200, owner);
    assert.equal(await PostDetail.exists({ postId: post.id }), null);
    assert.equal(await Post.exists({ _id: post.id }), null);
  });

  it("accepts a post without details and restricts deletion with a bookmark alone", async () => {
    const post = await request("POST", "", 200, owner, { postData });
    await SavedPost.create({ postId: post.id, userId: reader.id });
    await request("DELETE", "/" + post.id, 409, owner);
    await request("GET", "?type=bad", 400);
  });

  it("restricts edits to the owner and rolls back both writes on invalid details", async () => {
    const created = await request("POST", "", 200, owner, {
      postData: { ...postData, userId: reader.id }, postDetail
    });
    const path = "/" + created.id;
    const edit = {
      postData: { userId: reader.id, title: "Updated" },
      postDetail: { postId: new mongoose.Types.ObjectId(), size: 500 }
    };
    await request("PUT", path, 403, reader, edit);
    assert.equal((await Post.findById(created.id)).title, postData.title);
    await request("PUT", path, 200, owner, edit);
    const after = await request("GET", path, 200);
    assert.equal(after.userId, owner.id);
    assert.equal(after.title, "Updated");
    assert.equal(after.postDetail.postId, created.id);
    assert.equal(after.postDetail.size, 500);
    assert.equal(after.postDetail.desc, postDetail.desc);
    await request("PUT", path, 400, owner, { postData: { price: 111 }, postDetail: { size: 2.5 } });
    assert.deepEqual(await request("GET", path, 200), after);
    await request("PUT", path, 400, owner, { postData: { type: "invalid" } });
    await request("PUT", "/" + new mongoose.Types.ObjectId(), 404, owner, edit);
  });

  it("adds missing details and validates the required description", async () => {
    const post = await Post.create({ ...postData, userId: owner.id });
    const path = "/" + post.id;
    await request("PUT", path, 400, owner, { postDetail: { size: 30 } });
    await request("PUT", path, 200, owner, { postDetail });
    assert.equal((await request("GET", path, 200)).postDetail.desc, postDetail.desc);
  });

  it("supports zero bounds, literal search, stable pagination and one query per list", async () => {
    const rows = await Post.create([0, 10, 10, 20].map((price, i) => ({
      ...postData, title: i === 0 ? "Studio [1]" : "Balcony", bedroom: i,
      userId: owner.id, city: "Kochi", price
    })));
    const list = extra => request("GET", "?city=Kochi&" + extra, 200);
    assert.equal((await list("bedroom=0&maxPrice=0")).length, 1);
    assert.equal((await list("search=studio%20%5B1%5D")).length, 1);
    assert.equal((await list("search=.*")).length, 0);
    assert.equal((await list("search=lake")).length, 4);
    assert.deepEqual((await list("sort=-price")).map(p => p.price), [20, 10, 10, 0]);
    const first = await list("sort=price&page=1&limit=2");
    const second = await list("sort=price&page=2&limit=2");
    assert.deepEqual([...first, ...second].map(p => p.id), rows.map(row => row.id));
    await request("GET", "?minPrice=500&maxPrice=400", 400);
    await request("GET", "?minPrice=20abc", 400);
    await request("GET", "?limit=101", 400);
    await request("GET", "?page=-1", 400);
    await request("GET", "?sort=password", 400);
    const queries = [];
    mongoose.set("debug", (collection, method) => queries.push([collection, method]));
    try {
      assert.equal((await list("")).length, 4);
      assert.deepEqual(queries, [["Post", "find"]]);
    } finally {
      mongoose.set("debug", false);
    }
  });
});
