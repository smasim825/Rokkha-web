/**
 * Canonical types for the emergency_requests collection.
 * This is the shared API contract across all three portals.
 */

export type RequestStatus = "pending" | "assigned" | "in_progress" | "completed";

export const VALID_STATUSES: RequestStatus[] = [
  "pending",
  "assigned",
  "in_progress",
  "completed",
];

export interface AssignedTeam {
  id: string;
  name: string;
}

export interface EmergencyRequestLocation {
  latitude: number;
  longitude: number;
  address: string;
}

/** JSON-serialisable shape returned by all API endpoints. */
export interface EmergencyRequest {
  _id: string;
  description: string;
  location: EmergencyRequestLocation;
  status: RequestStatus;
  assignedTeam: AssignedTeam | null;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}
