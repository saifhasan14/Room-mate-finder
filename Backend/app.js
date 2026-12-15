import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { once } from "node:events";
import { connectDB, disconnectDB, validateConfig } from "./lib/db.js";
import prisma from "./lib/prisma.js";

import authRoute from "./routes/auth.route.js";
import testRoute from "./routes/test.route.js";
import userRoute from "./routes/user.route.js";
import postRoute from "./routes/post.route.js";
import chatRoute from "./routes/chat.route.js";
import messageRoute from "./routes/message.route.js";

const app = express();

app.use(cors({
    origin: process.env.CLIENT_URL,
    credentials: true
}));
app.use(express.json());
app.use(cookieParser());

app.use("/api/auth", authRoute);
app.use("/api/test", testRoute);
app.use("/api/users", userRoute);
app.use("/api/posts", postRoute);
app.use("/api/chats", chatRoute);
app.use("/api/messages", messageRoute);

app.use("/api/test", (req, res) => {
    res.send("<h1>haha</h1>")
})

app.get('/test-cookie', (req, res) => {
    console.log(req.cookies); // Check what cookies are being received
    res.send('Cookie Test');
  });
let server;
let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await startup;

  // Stop accepting requests and let active handlers finish using their clients.
  if (server?.listening) {
    const deadline = setTimeout(() => server.closeAllConnections(), 10000);
    await new Promise(resolve => server.close(resolve));
    clearTimeout(deadline);
  }

  const results = await Promise.allSettled([disconnectDB(), prisma.$disconnect()]);
  if (results.some(result => result.status === "rejected")) {
    console.error("Database cleanup failed.");
    process.exitCode = 1;
  }
}

async function start() {
  try {
    const mongooseEnabled = validateConfig();
    if (mongooseEnabled) await connectDB();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  if (shuttingDown) return;
  try {
    server = app.listen(3001, "0.0.0.0");
    await once(server, "listening");
    console.log("server is running");
  } catch {
    console.error("HTTP server failed to start.");
    process.exitCode = 1;
  }
}

const startup = start();
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
await startup;
if (process.exitCode) await shutdown();

