import mongoose from "mongoose";

// Existing collections and indexes are managed separately during migration.
mongoose.set({ autoCreate: false, autoIndex: false, autoSearchIndex: false });

mongoose.connection.on("error", () => {
  console.error("Mongoose connection error.");
});

export function validateConfig() {
  for (const key of ["DATABASE_URL", "JWT_SECRET_KEY", "CLIENT_URL"]) {
    if (!process.env[key]?.trim()) throw new Error(`${key} is required.`);
  }
  const port = process.env.PORT ?? "3001";
  if (!/^\d+$/.test(port) || Number(port) > 65535) {
    throw new Error("PORT must be an integer between 0 and 65535.");
  }
  const origin = process.env.CLIENT_URL;
  if (!URL.canParse(origin) || !/^https?:\/\//.test(origin) || new URL(origin).origin !== origin) {
    throw new Error("CLIENT_URL must be an HTTP origin without a path or trailing slash.");
  }
}

let connecting;

export async function connectDB() {
  if (connecting) return connecting;
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  const uri = process.env.DATABASE_URL?.trim();
  if (!/^mongodb(?:\+srv)?:\/\/[^/?\s]+\/[^/?\s]+(?:\?.*)?$/.test(uri ?? "")) {
    throw new Error("DATABASE_URL must specify a MongoDB server and database name.");
  }

  connecting = openConnection(uri);
  try {
    return await connecting;
  } finally {
    connecting = undefined;
  }
}

async function openConnection(uri) {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    return mongoose.connection;
  } catch {
    // Driver errors may contain credentials or the full URI.
    throw new Error("MongoDB connection failed. Check connectivity and credentials.");
  }
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
