import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { connectDB, disconnectDB, validateConfig } from "../lib/db.js";

const port = process.env.TEST_MONGO_PORT;
const config = {
  DATABASE_URL: "mongodb://127.0.0.1:27017/room_connect_test",
  CLIENT_URL: "http://localhost:5173",
  JWT_SECRET_KEY: "test-only"
};

test("required application configuration is validated before connecting", t => {
  t.mock.property(process, "env", { ...config });
  assert.doesNotThrow(validateConfig);
  for (const key of Object.keys(config)) {
    process.env = { ...config, [key]: " " };
    assert.throws(validateConfig, new RegExp(key));
  }
});

test("rejects missing database names without contacting MongoDB", async t => {
  t.mock.property(process, "env", { DATABASE_URL: "mongodb://localhost/" });
  await assert.rejects(connectDB(), /database name/);
});

test("rejects invalid ports and non-origin CORS settings", t => {
  t.mock.property(process, "env", { ...config, PORT: "65536" });
  assert.throws(validateConfig, /PORT/);
  process.env.PORT = "3001";
  process.env.CLIENT_URL = "http://localhost:5173/path";
  assert.throws(validateConfig, /CLIENT_URL/);
});

test("concurrent callers share one attempt, errors are sanitized and retries work", async t => {
  t.mock.property(process, "env", { ...config });
  const connect = t.mock.method(mongoose, "connect", async () => {
    throw new Error("sensitive driver details");
  });
  const results = await Promise.allSettled([connectDB(), connectDB()]);
  assert.equal(connect.mock.callCount(), 1);
  for (const result of results) {
    assert.equal(result.status, "rejected");
    assert.equal(result.reason.message, "MongoDB connection failed. Check connectivity and credentials.");
  }
  connect.mock.mockImplementation(async () => mongoose);
  assert.equal(await connectDB(), mongoose.connection);
  assert.equal(connect.mock.callCount(), 2);
});

test("automatic collection and index creation stays disabled", () => {
  for (const option of ["autoIndex", "autoCreate", "autoSearchIndex"]) {
    assert.equal(mongoose.get(option), false);
  }
});

test("isolated MongoDB ping, pool reuse and disconnect", { skip: !port }, async t => {
  assert.match(port, /^\d{1,5}$/);
  t.mock.property(process, "env", {
    DATABASE_URL: `mongodb://127.0.0.1:${port}/room_connect_test_${process.pid}`
  });
  t.after(disconnectDB);
  const db = await connectDB();
  const client = db.getClient();
  assert.equal((await db.db.command({ ping: 1 })).ok, 1);
  assert.equal((await connectDB()).getClient(), client);
  assert.deepEqual(await db.db.listCollections().toArray(), []);
  await disconnectDB();
  assert.equal(db.readyState, 0);
});
