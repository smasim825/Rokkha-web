/**
 * POST  /api/emergency-requests   — user mobile app creates a request
 * GET   /api/emergency-requests   — query requests
 *
 * GET query parameters (all optional, combined with AND):
 *   ?id=<objectId>           — single document lookup
 *   ?status=pending|assigned|in_progress|completed
 *   ?assignedTeamId=team_alpha   — rescuer team fetches its own requests
 */
import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getCollection, toPlain, isValidObjectId } from "@/models/EmergencyRequest";
import { VALID_STATUSES } from "@/types/emergency-request";

// ─── POST ─────────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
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

  // ── Validate description ──
  if (typeof data.description !== "string" || !data.description.trim()) {
    return NextResponse.json(
      { success: false, message: "description is required and must be a non-empty string." },
      { status: 400 }
    );
  }

  // ── Validate location ──
  const loc = data.location as Record<string, unknown> | undefined;
  if (!loc || typeof loc !== "object" || Array.isArray(loc)) {
    return NextResponse.json(
      { success: false, message: "location object is required." },
      { status: 400 }
    );
  }

  const lat = Number(loc.latitude);
  const lng = Number(loc.longitude);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return NextResponse.json(
      { success: false, message: "location.latitude must be a number between -90 and 90." },
      { status: 400 }
    );
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return NextResponse.json(
      { success: false, message: "location.longitude must be a number between -180 and 180." },
      { status: 400 }
    );
  }
  if (typeof loc.address !== "string" || !loc.address.trim()) {
    return NextResponse.json(
      { success: false, message: "location.address is required and must be a non-empty string." },
      { status: 400 }
    );
  }

  const now = new Date();
  const col = await getCollection();

  const result = await col.insertOne({
    description: data.description.trim(),
    location: {
      latitude: lat,
      longitude: lng,
      address: (loc.address as string).trim(),
    },
    status: "pending",
    assignedTeam: null,
    createdAt: now,
    updatedAt: now,
  });

  const inserted = await col.findOne({ _id: result.insertedId });
  if (!inserted) {
    return NextResponse.json(
      { success: false, message: "Failed to retrieve created document." },
      { status: 500 }
    );
  }

  return NextResponse.json(
    {
      success: true,
      message: "Emergency request created successfully",
      data: toPlain(inserted),
    },
    { status: 201 }
  );
}

// ─── GET ──────────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const id = searchParams.get("id");
  const status = searchParams.get("status");
  const assignedTeamId = searchParams.get("assignedTeamId");

  const col = await getCollection();

  // Single document lookup
  if (id) {
    if (!isValidObjectId(id)) {
      return NextResponse.json(
        { success: false, message: "Invalid request id." },
        { status: 400 }
      );
    }
    const doc = await col.findOne({ _id: new ObjectId(id) });
    return NextResponse.json({ success: true, data: doc ? toPlain(doc) : null });
  }

  // List query — build filter from query params
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filter: Record<string, any> = {};

  if (status) {
    if (!VALID_STATUSES.includes(status as never)) {
      return NextResponse.json(
        {
          success: false,
          message: `Invalid status value. Allowed: ${VALID_STATUSES.join(", ")}.`,
        },
        { status: 400 }
      );
    }
    filter.status = status;
  }

  if (assignedTeamId) {
    filter["assignedTeam.id"] = assignedTeamId;
  }

  const docs = await col.find(filter).sort({ createdAt: -1 }).toArray();
  return NextResponse.json({ success: true, data: docs.map(toPlain) });
}
