import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { once } from "node:events";
import { connectDB, disconnectDB, validateConfig } from "./lib/db.js";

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

app.use((req, res) => res.status(404).json({ message: "Route not found" }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status === 413) return res.status(413).json({ message: "Request too large" });
  if (error.status === 400) return res.status(400).json({ message: "Invalid request" });
  return res.status(500).json({ message: "Internal server error" });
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

  try {
    await disconnectDB();
  } catch {
    console.error("Database cleanup failed.");
    process.exitCode = 1;
  }
}

async function start() {
  try {
    validateConfig();
    await connectDB();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  if (shuttingDown) return;
  const port = Number(process.env.PORT ?? 3001);
  try {
    server = app.listen(port, process.env.HOST || "0.0.0.0");
    await once(server, "listening");
    console.log("Server listening on port", server.address().port);
  } catch (error) {
    console.error(error.code === "EADDRINUSE"
      ? `Port ${port} is in use. Set PORT to a free port.`
      : "HTTP server failed to start.");
    process.exitCode = 1;
  }
}

const startup = start();
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
await startup;
if (process.exitCode) await shutdown();

