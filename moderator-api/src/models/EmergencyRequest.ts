/**
 * emergency_requests collection accessor.
 *
 * Raw MongoDB driver — no Mongoose — to stay lean in serverless routes.
 */
import { type Collection, type WithId, ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import type { RequestStatus, AssignedTeam } from "@/types/emergency-request";

/** Document shape inside MongoDB. */
export interface EmergencyRequestDoc {
  description: string;
  location: {
    latitude: number;
    longitude: number;
    address: string;
  };
  status: RequestStatus;
  assignedTeam: AssignedTeam | null;
  createdAt: Date;
  updatedAt: Date;
}

const COLLECTION_NAME = "emergency_requests";

export async function getCollection(): Promise<
  Collection<EmergencyRequestDoc>
> {
  const db = await getDb();
  return db.collection<EmergencyRequestDoc>(COLLECTION_NAME);
}

/** Serialise a MongoDB document to a plain JSON-safe object. */
export function toPlain(doc: WithId<EmergencyRequestDoc>) {
  return {
    _id: doc._id.toHexString(),
    description: doc.description,
    location: {
      latitude: doc.location.latitude,
      longitude: doc.location.longitude,
      address: doc.location.address,
    },
    status: doc.status,
    assignedTeam: doc.assignedTeam,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** Returns true when the string is a valid 24-hex MongoDB ObjectId. */
export function isValidObjectId(id: string): boolean {
  return ObjectId.isValid(id) && new ObjectId(id).toHexString() === id;
}
