/**
 * PATCH /api/emergency-requests/[id]
 *
 * Two operations share this endpoint:
 *   A. Moderator assigns a team:  { assignedTeam: { id, name }, status: "assigned" }
 *   B. Rescue team updates status: { status: "in_progress" | "completed" }
 *
 * Predefined teams are validated inline — only id+name pairs that exist in the
 * static RESCUE_TEAMS list are accepted.
 *
 * Fields _id and createdAt can NEVER be updated. Only whitelisted fields
 * are written; arbitrary keys from the request body are ignored.
 */
import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getCollection, toPlain, isValidObjectId } from "@/models/EmergencyRequest";
import { VALID_STATUSES } from "@/types/emergency-request";

// Static team registry — no collection, no schema, just a constant.
const RESCUE_TEAMS = [
  { id: "team_alpha", name: "Rescue Team Alpha" },
  { id: "team_beta",  name: "Rescue Team Beta"  },
  { id: "team_gamma", name: "Rescue Team Gamma" },
] as const;

function isValidTeam(id: string, name: string): boolean {
  return RESCUE_TEAMS.some((t) => t.id === id && t.name === name);
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const { id } = params;

  if (!isValidObjectId(id)) {
    return NextResponse.json(
      { success: false, message: "Invalid request id." },
      { status: 400 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, message: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const data = body as Record<string, unknown>;

  // ── Build $set from whitelist only ───────────────────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const $set: Record<string, any> = { updatedAt: new Date() };

  if ("status" in data) {
    const s = data.status as string;
    if (!VALID_STATUSES.includes(s as never)) {
      return NextResponse.json(
        {
          success: false,
          message: `Invalid status. Allowed values: ${VALID_STATUSES.join(", ")}.`,
        },
        { status: 400 }
      );
    }
    $set.status = s;
  }

  if ("assignedTeam" in data) {
    const at = data.assignedTeam;

    if (at === null) {
      $set.assignedTeam = null;
    } else if (
      typeof at !== "object" ||
      Array.isArray(at) ||
      typeof (at as Record<string, unknown>).id !== "string" ||
      typeof (at as Record<string, unknown>).name !== "string"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "assignedTeam must have string fields 'id' and 'name'.",
        },
        { status: 400 }
      );
    } else {
      const { id: teamId, name: teamName } = at as { id: string; name: string };
      if (!isValidTeam(teamId, teamName)) {
        return NextResponse.json(
          {
            success: false,
            message: `Unknown team. id '${teamId}' with name '${teamName}' does not match any predefined team.`,
          },
          { status: 400 }
        );
      }
      $set.assignedTeam = { id: teamId, name: teamName };
    }
  }

  // Must supply at least one real field beyond the auto-set updatedAt
  if (Object.keys($set).length === 1) {
    return NextResponse.json(
      { success: false, message: "Provide at least one of: status, assignedTeam." },
      { status: 400 }
    );
  }

  const col = await getCollection();
  const updated = await col.findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set },
    { returnDocument: "after" }
  );

  if (!updated) {
    return NextResponse.json(
      { success: false, message: "Emergency request not found." },
      { status: 404 }
    );
  }

  return NextResponse.json({ success: true, data: toPlain(updated) });
}
