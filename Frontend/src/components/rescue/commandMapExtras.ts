// More helpers for the Command centre map (CommandMap.tsx): the country →
// division → district structure, the "focus on one district" mask, place
// labels, the nearest-team distance lines and the map's own buttons. Pure
// parts are unit tested in tests/unit/commandMapExtras.spec.ts.

import type { OpsPerson, OpsTeam } from "@/services/operations";
import { featureContains } from "@/lib/routeSafety";
import { distKm } from "@/lib/geo";

/** One soft colour per division, so the country reads at a glance before zooming in. */
export const DIVISION_TINT: Record<string, string> = {
  BD10: "#38bdf8", // Barishal
  BD20: "#f472b6", // Chattogram
  BD30: "#fb923c", // Dhaka
  BD40: "#34d399", // Khulna
  BD45: "#a78bfa", // Mymensingh
  BD50: "#facc15", // Rajshahi
  BD55: "#f87171", // Rangpur
  BD60: "#2dd4bf", // Sylhet
};
export const divisionTintExpr = ["match", ["get", "pcode"], ...Object.entries(DIVISION_TINT).flat(), "#94a3b8"];

/** What the mouse (or keyboard) is on: a district or a team. Shared by the map and the side lists so both light up together. */
export interface Hover {
  kind: "district" | "team";
  id: string;
}

/** Padding that keeps a fitted view clear of the map's own buttons (side panels hold everything else). */
export const CLEAN_PAD = { top: 70, bottom: 70, left: 50, right: 64 };

export interface MapFocus {
  pcode: string;
  name: string;
  division: string;
  bbox: [number, number, number, number];
}

type Geom = GeoJSON.Polygon | GeoJSON.MultiPolygon;

/** The whole region minus the focused district: drawn dark so only the district stands out. */
export function focusMask(g: Geom): GeoJSON.FeatureCollection {
  const outer: GeoJSON.Position[] = [[70, 5], [110, 5], [110, 40], [70, 40], [70, 5]];
  const holes = g.type === "Polygon" ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [outer, ...holes] } }] };
}

/** The bbox grown by a share of its size on every side (for "stay in the district" bounds). */
export function padBox(b: [number, number, number, number], share: number): [[number, number], [number, number]] {
  const dx = (b[2] - b[0]) * share;
  const dy = (b[3] - b[1]) * share;
  return [[b[0] - dx, b[1] - dy], [b[2] + dx, b[3] + dy]];
}


/** May this team be sent to this person? Demo teams never serve real SOS (spec 6.7); a team already heading elsewhere is busy. */
export function canServe(t: Pick<OpsTeam, "demo" | "status" | "order">, p: Pick<OpsPerson, "kind" | "id">): boolean {
  if (t.demo && p.kind === "sos") return false;
  if (t.status === "en_route" && t.order?.target.ref !== p.id) return false;
  return true;
}

export interface Link {
  personId: string;
  teamId: string;
  teamName: string;
  from: [number, number];
  to: [number, number];
  km: number;
}

/**
 * For each person still waiting (no team yet), the nearest team that may go: a straight line
 * and its length. Only people inside `within` when given; at most `limit`, nearest first.
 */
export function nearestLinks(
  people: OpsPerson[],
  teams: { team: OpsTeam; at: [number, number] }[],
  within: ((lng: number, lat: number) => boolean) | null,
  limit = 60
): Link[] {
  const out: Link[] = [];
  for (const p of people) {
    if (p.team_id) continue;
    if (within && !within(p.lng, p.lat)) continue;
    let best: Link | null = null;
    for (const { team, at } of teams) {
      if (!canServe(team, p)) continue;
      const d = distKm(at, [p.lng, p.lat]);
      if (!best || d < best.km) best = { personId: p.id, teamId: team.id, teamName: team.name, from: at, to: [p.lng, p.lat], km: d };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.km - b.km).slice(0, limit);
}

export function linkFeatures(links: Link[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: links.map((l) => ({ type: "Feature", properties: { km: l.km }, geometry: { type: "LineString", coordinates: [l.from, l.to] } })),
  };
}


export function insideFeature(f: { geometry: GeoJSON.Geometry | null } | null): ((lng: number, lat: number) => boolean) | null {
  if (!f?.geometry) return null;
  return (lng, lat) => featureContains(f as never, lng, lat);
}

// ---------- labels and buttons (DOM) ----------

const FONT = "var(--font-inter), var(--font-noto-bengali), sans-serif";
const STYLE_ID = "rk-command-map-extra-css";
const HALO = "0 0 2px #fff,0 0 2px #fff,0 0 3px #fff,0 0 4px #fff";
const CSS = `
.rk-lbl{pointer-events:none;white-space:nowrap;font-family:${FONT};text-shadow:${HALO};transition:opacity .25s ease;opacity:0}
.rk-lbl-div{font-size:12.5px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#14532d}
.rk-lbl-dis{font-size:11.5px;font-weight:700;color:#1e293b;display:flex;align-items:center;gap:4px}
.rk-lbl-dis i{width:7px;height:7px;border-radius:9999px;display:inline-block;box-shadow:0 0 0 1.5px #fff}
.rk-lbl-upa{font-size:10.5px;font-weight:600;color:#334155;font-style:italic}
.rk-band-0 .rk-lbl-div{opacity:.9}
.rk-band-1 .rk-lbl-dis{opacity:1}
.rk-band-1 .rk-lbl-div{opacity:.35}
.rk-band-2 .rk-lbl-dis,.rk-band-2 .rk-lbl-div{opacity:0!important}
.rk-focus .rk-lbl-div,.rk-focus .rk-lbl-dis{opacity:0!important}
.rk-focus.rk-band-1 .rk-lbl-upa,.rk-focus.rk-band-2 .rk-lbl-upa{opacity:1}
.rk-out{opacity:.28!important;filter:grayscale(.7)}
.rk-out:hover{opacity:.85!important;filter:none}
.rk-link-lbl{pointer-events:none;padding:1px 6px;border-radius:9999px;background:#0f172a;color:#fff;font:700 10.5px/16px ${FONT};box-shadow:0 1px 4px rgba(0,0,0,.3);white-space:nowrap}
.rk-band-0 .rk-link-lbl{display:none}
.rk-route-card{pointer-events:none;padding:5px 9px;border-radius:12px;background:#fff;color:#0f172a;font:600 11.5px/1.3 ${FONT};box-shadow:0 3px 12px rgba(15,23,42,.3);white-space:nowrap;border-left:4px solid var(--c)}
.rk-route-card b{font-weight:800}
`;

export function ensureExtraStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}

/** A place name for a map marker. The visible text is an inner element: MapLibre sets the marker's own opacity inline. */
export function placeLabel(text: string, level: 1 | 2 | 3, riskColor?: string | null): HTMLElement {
  const outer = document.createElement("div");
  outer.style.pointerEvents = "none";
  const el = document.createElement("div");
  el.className = `rk-lbl ${level === 1 ? "rk-lbl-div" : level === 2 ? "rk-lbl-dis" : "rk-lbl-upa"}`;
  outer.append(el);
  if (riskColor) {
    const dot = document.createElement("i");
    dot.style.background = riskColor;
    el.append(dot);
  }
  el.append(text);
  return outer;
}

/** Zoom band for which labels show: 0 country (divisions), 1 region (districts), 2 close up. */
export const zoomBand = (z: number) => (z < 7.3 ? 0 : z < 10 ? 1 : 2);
