import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import test from "node:test";
import jwt from "jsonwebtoken";

const mongoPort = process.env.TEST_MONGO_PORT;
const origin = "http://localhost:5173";

test("real server: two sessions, listing, bookmarks, conversation and logout", {
  skip: !mongoPort, timeout: 30000
}, async t => {
  assert.match(mongoPort, /^\d{1,5}$/);
  const secret = randomUUID();
  const cwd = new URL("../", import.meta.url);
  const env = {
    ...process.env, PORT: "0", HOST: "127.0.0.1", CLIENT_URL: origin, JWT_SECRET_KEY: secret,
    DATABASE_URL: `mongodb://127.0.0.1:${mongoPort}/room_e2e_${randomUUID()}?directConnection=true`
  };
  const child = spawn(process.execPath, ["app.js"], { cwd, env });
  const closed = once(child, "close");
  let stderr = "";
  child.stderr.on("data", data => { stderr += data; });
  t.after(async () => {
    child.kill("SIGTERM");
    const [code] = await closed;
    assert.equal(code, 0);
    assert.equal(stderr.length, 0, "unexpected server error output");
  });

  const lines = createInterface({ input: child.stdout });
  const [line] = await once(lines, "line", { signal: AbortSignal.timeout(15000) });
  const port = line.match(/^Server listening on port (\d+)$/)?.[1];
  assert(port);
  const second = spawn(process.execPath, ["app.js"], { cwd, env: { ...env, PORT: port }, timeout: 6000 });
  let diagnostic = "";
  second.stderr.on("data", data => { diagnostic += data; });
  assert.equal((await once(second, "close"))[0], 1);
  assert.match(diagnostic, /is in use/);
  assert(!diagnostic.includes(secret) && !diagnostic.includes(env.DATABASE_URL));
  const base = `http://127.0.0.1:${port}/api/`;
  const preflight = await fetch(base + "posts", {
    method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "PUT" }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");

  // Node fetch does not store cookies between requests.
  function session() {
    let cookie;
    return async (method, path, body, status = 200) => {
      const response = await fetch(base + path, {
        method, headers: { Origin: origin, "Content-Type": "application/json", ...(cookie && { cookie }) },
        body: typeof body === "string" ? body : JSON.stringify(body), signal: AbortSignal.timeout(5000)
      });
      assert.equal(response.status, status, method + " " + path);
      const token = response.headers.get("set-cookie")?.split(";")[0];
      if (token) cookie = token === "token=" ? undefined : token;
      const text = await response.text();
      if (!text) return;
      const data = JSON.parse(text);
      if (status >= 400) assert.equal(typeof data.message, "string");
      return data;
    };
  }

  const owner = session();
  const tenant = session();
  const account = { username: "owner", password: randomUUID(), email: "owner@example.test" };
  await owner("POST", "auth/register", "{", 400);
  await owner("POST", "auth/register", { ...account, password: "" }, 400);
  await owner("GET", "unknown", undefined, 404);
  const user = await owner("POST", "auth/register", account);
  assert(!("password" in user));
  await owner("GET", "test/should-be-admin", undefined, 403);
  const admin = jwt.sign({ id: user.id, isAdmin: true }, secret, { expiresIn: "1m" });
  assert.equal((await fetch(base + "test/should-be-admin", { headers: { cookie: "token=" + admin } })).status, 200);
  await owner("POST", "auth/logout");
  await owner("GET", "users/profilePosts", undefined, 401);
  assert.equal((await owner("POST", "auth/login", account)).id, user.id);
  const profile = await owner("PUT", "users/" + user.id, { avatar: "profile.jpg", password: "" });
  assert.equal(profile.avatar, "profile.jpg");
  await tenant("POST", "auth/register", { username: "tenant", password: randomUUID(), email: "tenant@example.test" });

  const post = await owner("POST", "posts", {
    postData: { title: "Garden room", price: 8500, address: "Lake Road", city: "Pune",
      bedroom: 2, bathroom: 1, images: ["photo.jpg"], latitude: "18", longitude: "73",
      property: "flat", type: "share" },
    postDetail: { desc: "Near the park", size: 450, utilities: "shared", hospital: null }
  });
  const path = "posts/" + post.id;
  await tenant("DELETE", path, undefined, 403);
  await owner("PUT", path, { postData: { price: 9000 }, postDetail: { size: 500 } });
  const results = await tenant("GET", "posts?city=Pune&type=share&property=flat&minPrice=9000&maxPrice=9000&bedroom=2&search=garden");
  assert.deepEqual(results.map(item => item.id), [post.id]);
  await tenant("POST", "users/save", { postId: post.id });
  const listing = await tenant("GET", path);
  assert.equal(listing.user.avatar, profile.avatar);
  assert.equal(listing.postDetail.size, 500);
  assert.equal(listing.isSaved, true);
  assert.equal((await tenant("GET", "users/profilePosts")).savedPosts[0].id, post.id);
  await owner("DELETE", path, undefined, 409);

  const chat = await tenant("POST", "chats", { receiverId: listing.user.id });
  assert.equal((await tenant("GET", "chats"))[0].receiver.id, user.id);
  const message = await tenant("POST", "messages/" + chat.id, { text: "Available?" });
  assert.equal(await owner("GET", "users/notification"), 1);
  assert.deepEqual((await owner("GET", "chats/" + chat.id)).messages, [message]);
  await owner("PUT", "chats/read/" + chat.id);
  assert.equal(await owner("GET", "users/notification"), 0);
  assert.equal(await tenant("GET", "users/notification"), 0);

  await tenant("POST", "users/save", { postId: post.id });
  await owner("DELETE", path);
  await tenant("GET", path, undefined, 404);
  await tenant("POST", "users/save", { postId: post.id }, 404);
  assert.deepEqual((await owner("GET", "users/profilePosts")).userPosts, []);
});
