import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose from "mongoose";
import User from "../models/User.js";
import Post from "../models/Post.js";
import PostDetail from "../models/PostDetail.js";
import SavedPost from "../models/SavedPost.js";
import Chat from "../models/Chat.js";
import Message from "../models/Message.js";

const models = [User, Post, PostDetail, SavedPost, Chat, Message];

function fixtures() {
  const user = new User({ username: "maya", email: "maya@example.test", password: "mock-hash" });
  const post = new Post({
    userId: user.id, title: "Sunny room", price: 8500, images: ["room.jpg"],
    address: "12 Example Road", city: "Pune", bedroom: 2, bathroom: 1,
    latitude: "18.52", longitude: "73.85", type: "share", property: "flat"
  });
  const detail = new PostDetail({ postId: post.id, desc: "Furnished", size: 700, bus: 0 });
  const saved = new SavedPost({ postId: post.id, userId: user.id });
  const chat = new Chat({
    user1Id: user.id, user2Id: new mongoose.Types.ObjectId(), seenBy: [user.id]
  });
  const message = new Message({ chatId: chat.id, userId: user.id, text: "Available?" });
  return { user, post, detail, saved, chat, message };
}

test("all six models preserve collection names, dates, IDs and safe serialization", async () => {
  const docs = fixtures();
  for (const doc of Object.values(docs)) {
    await doc.validate();
    assert.equal(doc.collection.name, doc.constructor.modelName);
    assert(doc._id instanceof mongoose.Types.ObjectId);
    assert.equal(doc.createdAt instanceof Date, doc !== docs.detail);
    for (const value of [doc.toObject(), JSON.parse(JSON.stringify(doc))]) {
      assert.equal(value.id, String(doc._id));
      for (const key of ["_id", "password", "__v", "updatedAt"]) assert(!(key in value));
    }
  }
  assert.equal(docs.user.password, "mock-hash");
  assert.equal(docs.message.userId, docs.user.id);
  assert.deepEqual(docs.chat.toJSON().seenBy, [docs.user.id]);
  assert.deepEqual(new Chat().seenBy.toObject(), []);
  assert.deepEqual(new Post().images.toObject(), []);
});

test("required fields, enum choices, integers and references are validated", async () => {
  for (const Model of models) await assert.rejects(new Model().validate(), mongoose.Error.ValidationError);
  const { post, detail, chat } = fixtures();
  post.type = "buy";
  post.property = "office";
  post.price = 1.5;
  post.bedroom = 2 ** 31;
  post.userId = "bad-id";
  detail.size = 4.2;
  chat.seenBy = ["invalid"];
  await assert.rejects(post.validate(), error => {
    for (const field of ["price", "bedroom", "type", "property", "userId"]) assert(error.errors[field]);
    return true;
  });
  await assert.rejects(detail.validate(), /size/);
  await assert.rejects(chat.validate(), /seenBy/);
});

test("list fields accept empty arrays but reject null entries", async () => {
  const { post, chat } = fixtures();
  post.images = [];
  chat.seenBy = [];
  await post.validate();
  await chat.validate();
  post.images = [null];
  chat.seenBy = [null];
  await assert.rejects(post.validate(), /images/);
  await assert.rejects(chat.validate(), /seenBy/);
});

test("unique index declarations match Prisma and automatic creation is off", () => {
  const expected = {
    User: [{ email: 1 }, { username: 1 }],
    PostDetail: [{ postId: 1 }],
    SavedPost: [{ userId: 1, postId: 1 }],
    Chat: [{ user1Id: 1, user2Id: 1 }]
  };
  for (const Model of models) {
    const keys = Model.schema.indexes().map(([fields, options]) => {
      assert.equal(options.unique, true);
      return fields;
    });
    assert.deepEqual(keys, expected[Model.modelName] ?? []);
    for (const key of ["autoIndex", "autoCreate", "autoSearchIndex"]) {
      assert.equal(Model.schema.get(key), false);
    }
  }
});

// Only use an explicitly supplied loopback port, never the application's DATABASE_URL.
const port = process.env.TEST_MONGO_PORT;
test("isolated MongoDB preserves BSON, relationships and password projection", { skip: !port }, async t => {
  assert.match(port, /^\d{1,5}$/);
  const dbName = "room_connect_models_" + randomUUID();
  t.after(() => mongoose.disconnect());
  await mongoose.connect(`mongodb://127.0.0.1:${port}/${dbName}`, { serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db;
  await Promise.all(models.map(Model => Model.init()));
  assert.deepEqual(await db.listCollections().toArray(), []);

  const { user, post, detail, saved, chat, message } = fixtures();
  for (const doc of [user, post, detail, saved, chat, message]) {
    await doc.save();
    const collection = db.collection(doc.collection.name);
    const raw = await collection.findOne({}, { promoteValues: false });
    assert.equal(raw._id._bsontype, "ObjectId");
    for (const key of ["id", "__v", "updatedAt", "posts", "messages", "postDetail"]) assert(!(key in raw));
    assert.equal(raw.createdAt instanceof Date, doc !== detail);
    assert.deepEqual((await collection.indexes()).map(index => index.name), ["_id_"]);
    if (doc === user) assert.equal(raw.password, "mock-hash");
    if (doc === post) {
      assert.equal(raw.price._bsontype, "Int32");
      assert.equal(raw.latitude, "18.52");
    }
    if (doc === detail) assert.equal(raw.size._bsontype, "Int32");
    if (doc === chat) assert.equal(raw.seenBy[0]._bsontype, "ObjectId");
    if (doc === message) assert.equal(raw.userId, user.id);
    for (const key of ["userId", "postId", "chatId", "user1Id", "user2Id"]) {
      if (key in raw && !(doc === message && key === "userId")) assert.equal(raw[key]._bsontype, "ObjectId");
    }
  }

  const account = await User.findById(user.id).populate("posts savedPosts");
  assert.equal(account.password, undefined);
  assert.equal(account.posts[0].id, post.id);
  assert.equal(account.savedPosts[0].id, saved.id);
  const login = await User.findById(user.id).select("+password");
  assert.equal(login.password, "mock-hash");
  assert.equal(login.toJSON().password, undefined);
  const listing = await Post.findById(post.id).populate("user postDetail savedPosts");
  assert.equal(listing.toJSON().userId, user.id);
  assert.equal(listing.toJSON().user.id, user.id);
  assert.equal(listing.toJSON().user.password, undefined);
  assert.equal(listing.postDetail.id, detail.id);
  assert.equal(listing.savedPosts[0].id, saved.id);
  assert.equal((await detail.populate("post")).post.id, post.id);
  await saved.populate("user post");
  assert.equal(saved.user.id, user.id);
  assert.equal(saved.post.id, post.id);
  assert.equal((await chat.populate("messages")).messages[0].id, message.id);
  assert.equal((await message.populate("chat")).chat.id, chat.id);
});
