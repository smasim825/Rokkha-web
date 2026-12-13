/**
 * Client-side API calls for the emergency_requests collection.
 * Talks to the moderator-api Next.js app (NEXT_PUBLIC_MODERATOR_API_URL).
 */

export type RequestStatus = "pending" | "assigned" | "in_progress" | "completed";

export interface AssignedTeam {
  id: string;
  name: string;
}

export interface EmergencyRequest {
  _id: string;
  description: string;
  location: {
    latitude: number;
    longitude: number;
    address: string;
  };
  status: RequestStatus;
  assignedTeam: AssignedTeam | null;
  createdAt: string;
  updatedAt: string;
}

// Predefined teams — same constant used by the backend.
export const RESCUE_TEAMS: AssignedTeam[] = [
  { id: "team_alpha", name: "Rescue Team Alpha" },
  { id: "team_beta",  name: "Rescue Team Beta"  },
  { id: "team_gamma", name: "Rescue Team Gamma" },
];

function base(): string {
  return (process.env.NEXT_PUBLIC_MODERATOR_API_URL ?? "http://localhost:3001").replace(/\/$/, "");
}

/** Fetch all emergency requests, optionally filtered. */
export async function fetchRequests(params?: {
  status?: RequestStatus;
  assignedTeamId?: string;
}): Promise<EmergencyRequest[]> {
  const url = new URL(`${base()}/api/emergency-requests`);
  if (params?.status)         url.searchParams.set("status", params.status);
  if (params?.assignedTeamId) url.searchParams.set("assignedTeamId", params.assignedTeamId);

  const res = await fetch(url.toString(), { cache: "no-store" });
  const json = await res.json();
  if (!json.success) throw new Error(json.message ?? "Failed to fetch requests.");
  return json.data as EmergencyRequest[];
}

/** Fetch a single emergency request by its _id. Returns null if not found. */
export async function fetchRequest(id: string): Promise<EmergencyRequest | null> {
  const res = await fetch(`${base()}/api/emergency-requests?id=${id}`, { cache: "no-store" });
  const json = await res.json();
  if (!json.success) throw new Error(json.message ?? "Failed to fetch request.");
  return json.data as EmergencyRequest | null;
}

/** Assign a rescue team to a request (also sets status → "assigned"). */
export async function assignTeam(id: string, team: AssignedTeam): Promise<EmergencyRequest> {
  const res = await fetch(`${base()}/api/emergency-requests/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assignedTeam: team, status: "assigned" }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message ?? "Failed to assign team.");
  return json.data as EmergencyRequest;
}

/** Update only the status of a request. */
export async function updateStatus(id: string, status: RequestStatus): Promise<EmergencyRequest> {
  const res = await fetch(`${base()}/api/emergency-requests/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.message ?? "Failed to update status.");
  return json.data as EmergencyRequest;
}
