// The Command centre's shared picture and actions (backend: /ops/*, see
// Backend/docs/FRONTEND_API_GUIDE.md section J). Field names mirror the backend JSON.

import { AccountUser, call, callAllowNotModified } from "./auth";
import type { RoadRoute } from "./routing";
import { decimateRoute } from "@/lib/opsGeo";

export type Capability = "boat" | "medical" | "food_water" | "evacuation" | "first_aid" | "swimming";
export type TeamStatus = "available" | "en_route" | "on_site" | "returning";
export type ViewerKind = "member" | "moderator" | "demo_moderator";
export type Need = string;
export type Priority = "critical" | "urgent" | "standard";
export type AreaState = "red" | "amber" | "green" | "over" | "none";

export interface LngLatPoint {
  lng: number;
  lat: number;
}

export interface OrderTarget {
  kind: "sos" | "demo_person" | "area" | "point";
  ref?: string | null;
  lng?: number | null;
  lat?: number | null;
  label?: string | null;
}

export interface TeamOrder {
  target: OrderTarget;
  route: [number, number][];
  distance_m: number;
  eta_s: number;
  started_at: string;
  by: { id: string; name: string } | null;
  leg: "out" | "back";
  estimated: boolean;
  /** Sent to support an SOS another team holds. */
  as_support?: boolean;
}

export interface OpsTeam {
  id: string;
  name: string;
  organization: string;
  color: string | null;
  capabilities: Capability[];
  base: LngLatPoint | null;
  status: TeamStatus | string;
  position: LngLatPoint | null;
  progress: number | null;
  eta_at: string | null;
  order: TeamOrder | null;
  demo: boolean;
  rev?: number;
  members?: number;
  created_at?: string;
  /** Rescuers on duty and what they carry, as recorded (null / empty when not recorded). */
  size?: number | null;
  equipment?: string[];
  /** The active assignment holding this team, if any. */
  assignment?: AssignmentLink | null;
}

export interface OpsPerson {
  id: string;
  kind: "sos" | "demo";
  lng: number;
  lat: number;
  approximate: boolean;
  priority: Priority;
  status: string;
  needs: Need[];
  people: number;
  vulnerable: string[];
  area_pcode: string | null;
  team_id: string | null;
  demo: boolean;
  /** The active assignment for this group, if any. */
  assignment?: AssignmentLink | null;
  /** Why this priority (reason codes, lib/priorityWhy) and how long the request has waited: absent for the anonymous demo moderator. */
  priority_why?: string[];
  waiting_min?: number | null;
  // Only for viewers with rights (absent or null otherwise).
  name?: string | null;
  phone?: string | null;
  place?: string | null;
  note?: string | null;
  reference?: string | null;
  /** The sender's own five answers (only those answered) and a separate AI-written summary. Neither sets priority. */
  quick_answers?: import("./rescue").SosRequest["quick_answers"];
  ai_summary?: import("./rescue").SosRequest["ai_summary"];
}

export interface OpsArea {
  pcode: string;
  name: string;
  district_pcode: string | null;
  need: number;
  help: number;
  waiting: number;
  /** People a team is already on the way to or with. */
  being_helped?: number;
  /** The district's flood level and chance, the same the flood map shows. */
  flood_level?: import("@/lib/levels").FloodLevel;
  flood_chance?: number | null;
  by_need: Record<string, number>;
  state: AreaState;
  teams_on_site: string[];
  teams_coming: string[];
  demo: boolean;
  center: LngLatPoint;
}

export interface OpsSuggestion {
  area_pcode: string;
  team_id: string;
  distance_m: number;
  eta_min: number;
  reason_en: string;
  reason_bn: string;
  demo: boolean;
}

export interface RealDemo {
  real: number;
  demo: number;
}

export interface OpsCounts {
  teams_active: RealDemo;
  under_served: RealDemo;
  /** Requests still open (one request may be for several people). */
  open_requests: RealDemo;
  /** People no team is helping yet: what "people waiting" shows. */
  people_waiting: RealDemo;
}

export interface OpsState {
  version: string;
  viewer: { kind: ViewerKind; team_id: string | null };
  teams: OpsTeam[];
  people: OpsPerson[];
  areas: OpsArea[];
  suggestions: OpsSuggestion[];
  /** Active assignments and those closed in the last 24 h. */
  assignments?: Assignment[];
  demo_world: boolean;
  counts: OpsCounts;
}

// ---------- rescue assignments (docs/RESCUE_ASSIGNMENTS_API.md) ----------

export type AssignmentStatus = "assigned" | "accepted" | "rescued" | "rejected" | "cancelled";

export interface AssignmentLink {
  id: string;
  status: AssignmentStatus;
  team_id: string;
  group_id: string;
  color: string | null;
}

export interface AssignmentStep {
  status: AssignmentStatus;
  at: string;
  by: { id: string; name: string; role: "moderator" | "team" | "system" };
  note: string | null;
  reason: string | null;
}

export interface Assignment {
  id: string;
  reference: string;
  status: AssignmentStatus;
  demo: boolean;
  team: { id: string; name: string; color: string | null };
  group: { id: string; kind: "sos" | "demo"; people: number; priority: Priority; needs: string[]; vulnerable: string[]; lng: number; lat: number; area_pcode: string | null; label: string | null };
  route: { coordinates: [number, number][] | null; distance_m: number; eta_s: number; source: "road" | "estimated"; safety: "unverified" };
  recommendation: { rank: number; score: number; reasons: string[]; warnings: string[] } | null;
  override: boolean;
  replaces: string | null;
  replaced_by: string | null;
  outcome: { people_helped: number; note: string | null } | null;
  order?: { started_at: string; eta_s: number; distance_m: number; estimated: boolean } | null;
  note: string | null;
  history: AssignmentStep[];
  created_at: string;
  updated_at: string;
  assigned_at: string;
  accepted_at: string | null;
  closed_at: string | null;
}

export interface Recommendation {
  rank: number;
  team_id: string;
  name: string;
  color: string | null;
  capabilities: Capability[];
  equipment: string[];
  size: number | null;
  position: LngLatPoint | null;
  score: number;
  parts: { capability: number; travel: number; capacity: number; care: number; reach: number };
  capability_match: number;
  distance_m: number;
  eta_s: number;
  distance_source: "road" | "estimated";
  route_safety: "unverified";
  reasons: string[];
  warnings: string[];
  reasons_bn?: string[];
  warnings_bn?: string[];
}

export interface Recommendations {
  group_id: string;
  flood_level: string | null;
  active_assignment_id: string | null;
  recommendations: Recommendation[];
  other_free: Recommendation[];
  unavailable: { team_id: string; name: string; status: string; reason: string }[];
  method: string;
}

export interface PublicState {
  version: string;
  teams: { id: string; name: string; color: string | null; status: string; position: LngLatPoint | null; demo: boolean }[];
  areas: { pcode: string; name: string; state: AreaState; waiting: number; by_need: Record<string, number>; demo: boolean }[];
  counts: OpsCounts;
}

export interface ChatMessage {
  id: string;
  channel: string;
  text: string;
  at: string;
  sender: { name: string; team_name: string | null; role_label: "Moderator" | "Team" };
  auto: boolean;
}

export interface PendingAccount {
  id: string;
  name: string;
  email: string;
  created_at: string;
}

export type TeamStatusChoice = "on_site" | "done" | "returning" | "available";

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

function sinceQuery(since?: string): string {
  return since ? `?since=${encodeURIComponent(since)}` : "";
}

/** The shared picture; "unchanged" when `since` is still the current version (HTTP 304). */
export function getOpsState(since?: string): Promise<OpsState | "unchanged"> {
  return callAllowNotModified<OpsState>(`/ops/state${sinceQuery(since)}`);
}

/** The public aggregates (no login). */
export function getPublicState(since?: string): Promise<PublicState | "unchanged"> {
  return callAllowNotModified<PublicState>(`/ops/public${sinceQuery(since)}`, {}, false);
}

/** `asSupport` (SOS targets only): join an SOS another team already has as support; the primary team keeps it. */
export function sendTeam(teamId: string, target: OrderTarget, route?: RoadRoute, asSupport = false): Promise<OpsTeam> {
  const body: Record<string, unknown> = { target };
  if (asSupport) body.as_support = true;
  const coords = route ? decimateRoute(route.coords) : [];
  if (route && coords.length >= 2) {
    body.route = coords;
    body.distance_m = Math.round(route.km * 1000);
    body.eta_s = Math.round(route.min * 60);
  }
  return call<OpsTeam>(`/ops/teams/${encodeURIComponent(teamId)}/order`, post(body));
}

export function recallTeam(teamId: string): Promise<OpsTeam> {
  return call<OpsTeam>(`/ops/teams/${encodeURIComponent(teamId)}/recall`, post({}));
}

export function setMyStatus(
  status: TeamStatusChoice,
  location?: LngLatPoint,
  outcome?: { people_helped: number; note?: string }
): Promise<OpsTeam> {
  const body: Record<string, unknown> = { status };
  if (location) body.location = location;
  if (outcome) body.outcome = outcome;
  return call<OpsTeam>("/ops/teams/me/status", post(body));
}

export function patchTeam(
  teamId: string,
  changes: { color?: string; capabilities?: Capability[]; base?: LngLatPoint; size?: number; equipment?: string[] }
): Promise<OpsTeam> {
  return call<OpsTeam>(`/ops/teams/${encodeURIComponent(teamId)}`, { method: "PATCH", body: JSON.stringify(changes) });
}

export async function listPending(): Promise<PendingAccount[]> {
  const res = await call<{ accounts: PendingAccount[] }>("/ops/accounts/pending");
  return res.accounts;
}

export function approveAccount(
  id: string,
  choice: { teamId: string } | { newTeam: { name: string; organization: string } }
): Promise<AccountUser> {
  const body = "teamId" in choice ? { team_id: choice.teamId } : { new_team: choice.newTeam };
  return call<AccountUser>(`/ops/accounts/${encodeURIComponent(id)}/approve`, post(body));
}

export function rejectAccount(id: string): Promise<AccountUser> {
  return call<AccountUser>(`/ops/accounts/${encodeURIComponent(id)}/reject`, post({}));
}

export function setDemoWorld(enabled: boolean): Promise<{ enabled: boolean }> {
  return call<{ enabled: boolean }>("/ops/demo-world", { method: "PUT", body: JSON.stringify({ enabled }) });
}

export async function getChat(channel: string, after?: string): Promise<ChatMessage[]> {
  const query = `?channel=${encodeURIComponent(channel)}${after ? `&after=${encodeURIComponent(after)}` : ""}`;
  const res = await call<{ messages: ChatMessage[] }>(`/ops/chat${query}`);
  return res.messages;
}

export function postChat(channel: string, text: string): Promise<ChatMessage> {
  return call<ChatMessage>("/ops/chat", post({ channel, text }));
}

// ---------- rescue assignments ----------

type RouteBody = { coordinates: [number, number][]; distance_m: number; eta_s: number };

function routeBody(route?: RoadRoute): RouteBody | undefined {
  const coords = route && !route.estimated ? decimateRoute(route.coords) : [];
  return route && coords.length >= 2 ? { coordinates: coords, distance_m: Math.round(route.km * 1000), eta_s: Math.round(route.min * 60) } : undefined;
}

export function getRecommendations(groupId: string): Promise<Recommendations> {
  return call<Recommendations>(`/ops/recommendations?group_id=${encodeURIComponent(groupId)}`);
}

export function createAssignment(teamId: string, groupId: string, route?: RoadRoute, note?: string): Promise<Assignment> {
  return call<Assignment>("/ops/assignments", post({ team_id: teamId, group_id: groupId, route: routeBody(route), note: note || undefined }));
}

export function cancelAssignment(id: string, reason: "no_longer_needed" | "duplicate" | "wrong_team" | "unsafe" | "other", note?: string): Promise<Assignment> {
  return call<Assignment>(`/ops/assignments/${encodeURIComponent(id)}/cancel`, post({ reason, note: note || undefined }));
}

export function reassignAssignment(id: string, teamId: string, route?: RoadRoute, note?: string): Promise<Assignment> {
  return call<Assignment>(`/ops/assignments/${encodeURIComponent(id)}/reassign`, post({ team_id: teamId, route: routeBody(route), note: note || undefined }));
}

export function completeAssignment(id: string, peopleHelped: number, note?: string): Promise<Assignment> {
  return call<Assignment>(`/ops/assignments/${encodeURIComponent(id)}/complete`, post({ people_helped: peopleHelped, note: note || undefined }));
}

// ---------- operations intelligence (read-only decision support for moderators) ----------

export interface Words { en: string; bn: string }
export interface PlanTeam {
  team_id: string; name: string; color: string; role: "lead" | "support"; responsibility: Words;
  distance_m: number; eta_s: number; distance_source: string; straight_m: number; dry_road_s: number | null;
  position: { lng: number; lat: number }; route: [number, number][] | null; alternative: [number, number][] | null;
}
export interface RescuePlan {
  id: string; recommended: boolean; kinds: string[]; labels: Words[]; why: Words;
  score: number; reach: number; breakdown: { key: string; weight: number; points: number }[]; first_eta_s: number;
  resources: { teams: number; rescuers: number | null; people: number; equipment: string[] };
  pros: Words[]; cons: Words[]; risks: Words[]; contingencies: Words[]; teams: PlanTeam[];
}
export interface IntelligenceTeam {
  team_id: string; name: string; color: string; capabilities: string[]; equipment: string[]; size: number | null;
  available: boolean; unavailable_reason: string | null;
  position?: { lng: number; lat: number }; straight_m?: number;
  travel?: { distance_m: number; eta_s: number; source: string };
}
export interface Intelligence {
  group_id: string; kind: string; demo: boolean; point: { lng: number; lat: number };
  assessment: {
    facts: { key: string; basis: "reported" | "verified" | "estimated" | "unknown"; label: Words; value: Words }[];
    missing: Words[]; hazards: Words[];
  };
  teams: IntelligenceTeam[]; plans: RescuePlan[]; no_plan: Words | null;
  assignment: { id: string; status: string; team_id: string; team_name: string } | null;
  method: { planning_speed_kmh: number; note: Words };
  ai_available: boolean; generated_at: string;
}

export function getIntelligence(groupId: string): Promise<Intelligence> {
  return call<Intelligence>(`/ops/intelligence?group_id=${encodeURIComponent(groupId)}`);
}

export function askIntelligence(groupId: string, question: string, lang: "en" | "bn"): Promise<{ source: "ai" | "unavailable"; text: string | null; reason: string }> {
  return call("/ops/intelligence/ask", post({ group_id: groupId, question, lang }));
}

/** A second team to a request another team has already accepted (the existing support order). */
export function sendSupportTeam(teamId: string, groupId: string, point: { lng: number; lat: number }): Promise<OpsTeam> {
  return sendTeam(teamId, { kind: "sos", ref: groupId, lng: point.lng, lat: point.lat }, undefined, true);
}
