// Smooth movement for the Command centre: the same maths as the backend
// (Backend/app/modules/operations/geo.py position_along and teams.py view), so
// a team badge can glide between two polls and still end up where the server says.
// All points are [lng, lat].

import type { OpsTeam } from "@/services/operations";
import { distM } from "./geo";


/** The point a share (0-1, clamped) of the route's length from its start. */
export function positionAlong(route: [number, number][], fraction: number): [number, number] {
  if (route.length === 0) throw new Error("A route needs at least one point.");
  if (route.length === 1) return [route[0][0], route[0][1]];

  const share = Math.min(1, Math.max(0, fraction));
  const legs = route.slice(0, -1).map((p, i) => distM(p, route[i + 1]));
  const total = legs.reduce((s, l) => s + l, 0);
  if (total === 0 || share === 0) return [route[0][0], route[0][1]];

  let remaining = share * total;
  for (let i = 0; i < legs.length; i++) {
    if (remaining <= legs[i] && legs[i] > 0) {
      const t = remaining / legs[i];
      const a = route[i];
      const b = route[i + 1];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    remaining -= legs[i];
  }
  const last = route[route.length - 1];
  return [last[0], last[1]];
}

/** Where a team is at `nowMs`: along its order's route while en route or returning, else its stored position or base. */
export function teamPositionAt(team: OpsTeam, nowMs: number): [number, number] | null {
  const stored = team.position ? ([team.position.lng, team.position.lat] as [number, number]) : null;
  const base = team.base ? ([team.base.lng, team.base.lat] as [number, number]) : null;
  const order = team.order;

  if (order && order.route && order.route.length > 0 && (team.status === "en_route" || team.status === "returning")) {
    const started = Date.parse(order.started_at);
    if (!Number.isNaN(started)) {
      const etaS = order.eta_s || 0;
      const fraction = etaS <= 0 ? 1 : Math.min(1, Math.max(0, (nowMs - started) / 1000 / etaS));
      if (fraction >= 1) {
        if (team.status === "en_route") return positionAlong(order.route, 1);
        return base;
      }
      return positionAlong(order.route, fraction);
    }
  }
  return stored ?? base;
}

/** The backend takes 2-2,000 route points: thin a longer route evenly, keeping the first and last point. */
export function decimateRoute(coords: [number, number][], max = 2000): [number, number][] {
  if (coords.length <= max) return coords;
  const out: [number, number][] = [];
  for (let i = 0; i < max; i++) out.push(coords[Math.round((i * (coords.length - 1)) / (max - 1))]);
  return out;
}
