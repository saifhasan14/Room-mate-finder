import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { before, after, describe, it } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../lib/db.js";
import Chat from "../models/Chat.js";
import Message from "../models/Message.js";
import User from "../models/User.js";

const port = process.env.TEST_MONGO_PORT;
describe("chat and message HTTP contracts", { skip: !port }, () => {
  const secret = randomUUID();
  let server, alice, bob, eve;
  before(async () => {
    assert.match(port, /^\d{1,5}$/);
    process.env.DATABASE_URL = `mongodb://127.0.0.1:${port}/room_chat_${randomUUID()}?directConnection=true`;
    process.env.JWT_SECRET_KEY = secret;
    await connectDB();
    await Chat.createIndexes();
    [alice, bob, eve] = await User.create(["alice", "bob", "eve"].map(username => ({
      username, email: username + "@example.test", password: "fixture"
    })));
    const app = express();
    app.use(express.json(), cookieParser());
    app.use("/api/chats", (await import("../routes/chat.route.js")).default);
    app.use("/api/messages", (await import("../routes/message.route.js")).default);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
  });
  after(async () => {
    server?.close();
    await disconnectDB();
  });

  async function request(method, path, user, status, body) {
    const headers = { "Content-Type": "application/json" };
    if (user) headers.cookie = "token=" + (user === "invalid" ? user : jwt.sign({ id: user.id }, secret));
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
      method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(6000)
    });
    assert.equal(res.status, status, method + " " + path);
    return res.json();
  }
  const open = (user, receiver) => request("POST", "chats", user, 200, { receiverId: receiver.id });

  it("authenticates all endpoints and separates missing and malformed IDs", async () => {
    const id = new mongoose.Types.ObjectId();
    for (const [method, path] of [["GET", "chats"], ["POST", "chats"], ["GET", "chats/" + id],
      ["PUT", "chats/read/" + id], ["POST", "messages/" + id]]) {
      await request(method, path, null, 401, method === "GET" ? undefined : {});
      await request(method, path, "invalid", 403, method === "GET" ? undefined : {});
    }
    await request("GET", "chats/" + id, alice, 404);
    await request("PUT", "chats/read/" + id, alice, 404, {});
    await request("POST", "messages/" + id, alice, 404, { text: "hello" });
    await request("GET", "chats/bad", alice, 400);
    await request("POST", "chats", alice, 400, { receiverId: "bad" });
    await request("POST", "messages/bad", alice, 400, { text: "hello" });
  });

  it("orders the pair, reuses the same chat, and projects only public receiver fields", async () => {
    assert.deepEqual(await request("GET", "chats", alice, 200), []);
    const chat = await open(bob, alice);
    const [user1Id, user2Id] = [bob.id, alice.id].sort();
    assert.deepEqual(chat, { id: chat.id, user1Id, user2Id, createdAt: chat.createdAt,
      lastMessage: null, seenBy: [bob.id] });
    assert.deepEqual(await open(alice, bob), chat);
    assert.equal(await Chat.countDocuments(), 1);
    assert.deepEqual(await request("GET", "chats", eve, 200), []);
    assert.deepEqual(await request("GET", "chats", alice, 200), [
      { ...chat, receiver: { id: bob.id, username: "bob", avatar: null } }
    ]);
  });

  it("rejects nonparticipants without modifying read state or messages", async () => {
    const chat = await open(alice, bob);
    await request("GET", "chats/" + chat.id, eve, 403);
    await request("PUT", "chats/read/" + chat.id, eve, 403, {});
    await request("POST", "messages/" + chat.id, eve, 403, { text: "denied" });
    assert.deepEqual(await open(alice, bob), chat);
    assert.equal(await Message.countDocuments({ chatId: chat.id }), 0);
  });

  it("uses the token sender, updates the preview and keeps GET and PUT read receipts idempotent", async () => {
    const chat = await open(alice, eve);
    const path = "messages/" + chat.id;
    await request("POST", path, alice, 400, {});
    const sent = await request("POST", path, eve, 200, { text: "hello", userId: bob.id });
    assert.match(sent.id, /^[a-f0-9]{24}$/);
    assert.deepEqual(sent, { id: sent.id, chatId: chat.id, userId: eve.id, text: "hello", createdAt: sent.createdAt });
    const stored = await Message.collection.findOne({ _id: new mongoose.Types.ObjectId(sent.id) });
    assert.equal(stored.userId, eve.id);
    assert(stored.chatId.equals(chat.id));
    const older = await Message.create({ text: "earlier", chatId: chat.id, userId: alice.id, createdAt: new Date(0) });
    const read = await request("GET", "chats/" + chat.id, alice, 200);
    assert.equal(read.lastMessage, "hello");
    assert.deepEqual(read.messages, [JSON.parse(JSON.stringify(older)), sent]);
    assert.deepEqual(read.seenBy, [eve.id, alice.id]);
    const again = await request("GET", "chats/" + chat.id, alice, 200);
    assert.deepEqual(again.seenBy, [eve.id, alice.id]);
    assert.deepEqual((await open(alice, eve)).seenBy, [eve.id, alice.id]);
    const updated = await request("PUT", "chats/read/" + chat.id, alice, 200, {});
    assert.deepEqual(updated.seenBy, [eve.id, alice.id]);
    assert.equal(updated.messages, undefined);
    await request("POST", path, alice, 400, { text: "" });
  });

  it("batches receiver queries, including missing users", async () => {
    await open(alice, bob);
    await open(alice, eve);
    const missing = new mongoose.Types.ObjectId();
    await request("POST", "chats", alice, 404, { receiverId: String(missing) });
    await Chat.create({ user1Id: alice.id, user2Id: missing });
    const queries = [];
    mongoose.set("debug", (collection, method) => queries.push([collection, method]));
    try {
      const chats = await request("GET", "chats", alice, 200);
      assert.equal(chats.length, 3);
      assert.equal(chats.filter(chat => chat.receiver.username === "Deleted user").length, 1);
      assert.deepEqual(queries, [["Chat", "find"], ["User", "find"]]);
    } finally {
      mongoose.set("debug", false);
    }
  });

  it("reuses a unique pair during simultaneous requests and permits repeated messages", async () => {
    const chats = await Promise.all([open(eve, bob), open(bob, eve), open(eve, bob)]);
    assert.equal(new Set(chats.map(chat => chat.id)).size, 1);
    const chatId = chats[0].id;
    for (let i = 0; i < 2; i++) {
      await request("POST", "messages/" + chatId, bob, 200, { text: "same" });
    }
    assert.equal(await Message.countDocuments({ chatId }), 2);
    assert.deepEqual((await open(eve, bob)).seenBy, [bob.id]);
  });

  it("rolls back an inserted message if the chat update fails", async t => {
    const chat = await open(alice, bob);
    t.mock.method(Chat, "updateOne", async () => ({ matchedCount: 0 }));
    await request("POST", "messages/" + chat.id, alice, 500, { text: "rollback" });
    assert.equal(await Message.countDocuments({ chatId: chat.id, text: "rollback" }), 0);
    assert.deepEqual(await open(alice, bob), chat);
  });
});
