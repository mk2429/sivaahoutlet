
import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error("Please add MONGODB_URI to .env.local");
}

let cached = global.mongoose;

if (!cached) {
  cached = global.mongoose = {
    conn: null,
    promise: null,
  };
}

export default async function connectDB() {
  if (cached.conn) {
    return cached.conn;
  }

  if (!cached.promise) {
    // Production runs on the cloned database. The original
    // sivaah_outlet_new database is left untouched as the archive.
    // Override only via MONGODB_DB_NAME in Vercel if the clone is renamed.
    const dbName =
      process.env.MONGODB_DB_NAME ||
      (process.env.VERCEL_ENV === "preview"
        ? "sivaah_outlet_test"
        : "sivaah_outlet_live2");
    cached.promise = mongoose.connect(MONGODB_URI, { dbName });
  }

  try {
    cached.conn = await cached.promise;
  } catch (error) {
    cached.promise = null;
    throw error;
  }

  return cached.conn;
}
