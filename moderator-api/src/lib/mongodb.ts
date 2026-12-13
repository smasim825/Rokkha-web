/**
 * Shared MongoDB connection.
 *
 * Uses a module-level cached promise so a single MongoClient is reused across
 * API route invocations in the same Node.js process (serverless warm reuse).
 * Never import this in client components.
 */
import { MongoClient, type Db } from "mongodb";

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI environment variable is not set.");

const DB_NAME = "rokkha_rescue";

declare global {
  // Persist the promise across Hot Module Replacement in development.
  // eslint-disable-next-line no-var
  var _mongoClientPromise: Promise<MongoClient> | undefined;
}

let clientPromise: Promise<MongoClient>;

if (process.env.NODE_ENV === "development") {
  if (!global._mongoClientPromise) {
    global._mongoClientPromise = new MongoClient(uri).connect();
  }
  clientPromise = global._mongoClientPromise;
} else {
  clientPromise = new MongoClient(uri).connect();
}

export async function getDb(): Promise<Db> {
  const client = await clientPromise;
  return client.db(DB_NAME);
}

export default clientPromise;
