// Helpers for the Command centre map (CommandMap.tsx): colours and words, the
// pure geometry (unit tested in tests/unit/commandMap.spec.ts), the map style and
// the HTML marker elements. No maplibre-gl runtime import here, so the pure parts
// can run without a browser.

import type { StyleSpecification } from "maplibre-gl";
import type { AreaState, OpsPerson, OpsTeam, Priority } from "@/services/operations";
import { PRIORITY_STYLE } from "@/lib/rescueLabels";
import { distM } from "@/lib/geo";
import { toBnNum } from "@/lib/translations";

export type SelectionKind = "team" | "person" | "area";
export interface Selection {
  kind: SelectionKind;
  id: string;
}

// Spec 6.2: red = needs help, amber = help coming, green = covered, over = more than enough.
export const STATE_COLOR: Record<AreaState, string> = {
  red: "#e5484d",
  amber: "#f5a524",
  green: "#2e9e6a",
  over: "#7c3aed",
  none: "rgba(0,0,0,0)",
};
export const STATE_TEXT: Record<AreaState, { en: string; bn: string }> = {
  red: { en: "Needs help", bn: "সাহায্য দরকার" },
  amber: { en: "Help coming", bn: "সাহায্য আসছে" },
  green: { en: "Covered", bn: "সাহায্য পৌঁছেছে" },
  over: { en: "More than enough help", bn: "প্রয়োজনের বেশি সাহায্য" },
  none: { en: "No requests", bn: "কোনো অনুরোধ নেই" },
};
export const STATUS_RING: Record<string, string> = {
  en_route: "#1a73e8",
  on_site: "#2e9e6a",
  returning: "#64748b",
  available: "#ffffff",
};
export const STATUS_TEXT: Record<string, { en: string; bn: string }> = {
  en_route: { en: "en route", bn: "পথে" },
  on_site: { en: "on site", bn: "ঘটনাস্থলে" },
  returning: { en: "returning", bn: "ফিরছে" },
  available: { en: "available", bn: "প্রস্তুত" },
};
export const TEAM_FALLBACK_COLOR = "#173D32";
export const MAX_BOUNDS: [[number, number], [number, number]] = [[87.4, 20.3], [93.3, 26.9]];
export const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export const num = (v: number | string, bn: boolean) => (bn ? toBnNum(String(v)) : String(v));
export const tr = (t: { en: string; bn: string } | undefined, bn: boolean, fallback = "") => (t ? (bn ? t.bn : t.en) : fallback);

/** Two letters for a team badge: the first letters of the first two words ("Haor Relief Squad" → "HR"). */
export function initials(name: string): string {
  const words = name.split(/[\s\-_.,/()&]+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}


/** The part of a route still ahead after `fraction` (0-1) of its length: the point reached, then the rest. */
export function remainingRoute(route: [number, number][], fraction: number): [number, number][] {
  if (route.length < 2) return [];
  const share = Math.min(1, Math.max(0, fraction));
  if (share >= 1) return [];
  const legs = route.slice(0, -1).map((p, i) => distM(p, route[i + 1]));
  const total = legs.reduce((s, l) => s + l, 0);
  if (total === 0) return [];
  let left = share * total;
  for (let i = 0; i < legs.length; i++) {
    if (left < legs[i]) {
      if (legs[i] - left < 0.5) return route.slice(i + 1); // already at the next point (within half a metre)
      const t = left / legs[i];
      const a = route[i];
      const b = route[i + 1];
      return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ...route.slice(i + 1)];
    }
    left -= legs[i];
  }
  return [];
}

/** How far along its order a moving team is at `nowMs` (the same rule as teamPositionAt), or null when it is not moving. */
export function teamFraction(team: OpsTeam, nowMs: number): number | null {
  const order = team.order;
  if (!order || !order.route || order.route.length < 2) return null;
  if (team.status !== "en_route" && team.status !== "returning") return null;
  const started = Date.parse(order.started_at);
  if (Number.isNaN(started)) return null;
  if (!order.eta_s || order.eta_s <= 0) return 1;
  return Math.min(1, Math.max(0, (nowMs - started) / 1000 / order.eta_s));
}

/** The district file that holds an upazila: its own field, or the first six characters of the upazila pcode. */
export const districtOf = (a: { pcode: string; district_pcode?: string | null }) => a.district_pcode || a.pcode.slice(0, 6);

export interface AreaLike {
  pcode: string;
  name: string;
  state: AreaState;
  waiting: number;
  demo: boolean;
}

/**
 * Coverage polygons: one feature per upazila. A real area wins over a demo area with the same pcode
 * (demo coverage only shows where nothing real is reported); `demo` stays on the feature so it can be marked.
 */
export function areaFeatures(areas: AreaLike[], shapes: Map<string, GeoJSON.Geometry>): GeoJSON.FeatureCollection {
  const chosen = new Map<string, AreaLike>();
  for (const a of areas) {
    const had = chosen.get(a.pcode);
    if (!had || (had.demo && !a.demo)) chosen.set(a.pcode, a);
  }
  const features: GeoJSON.Feature[] = [];
  chosen.forEach((a, pcode) => {
    const geometry = shapes.get(pcode);
    if (!geometry) return;
    features.push({ type: "Feature", geometry, properties: { pcode, name: a.name, state: a.state, waiting: a.waiting, demo: a.demo } });
  });
  return { type: "FeatureCollection", features };
}

export function peopleFeatures(people: OpsPerson[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: people.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      // asg / tc: the group's active assignment and its team colour (assigned groups are drawn muted, ringed in that colour).
      properties: { id: p.id, priority: p.priority, people: p.people, demo: p.demo, approximate: p.approximate, asg: p.assignment?.status ?? "", tc: p.assignment?.color ?? "" },
    })),
  };
}

/** [west, south, east, north] of any GeoJSON geometry. */
export function geometryBounds(g: GeoJSON.Geometry): [number, number, number, number] {
  const b: [number, number, number, number] = [180, 90, -180, -90];
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      b[0] = Math.min(b[0], c[0] as number); b[1] = Math.min(b[1], c[1] as number);
      b[2] = Math.max(b[2], c[0] as number); b[3] = Math.max(b[3], c[1] as number);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  if (g.type === "GeometryCollection") {
    g.geometries.forEach((x) => {
      const inner = geometryBounds(x);
      walk([inner.slice(0, 2), inner.slice(2)]);
    });
  } else walk(g.coordinates);
  return b;
}

/** The hover card for an upazila: name, coverage in words, people waiting, demo note. */
export function areaTip(p: AreaLike, b: boolean): HTMLElement {
  const box = document.createElement("div");
  box.style.cssText = "font:600 12px/1.35 var(--font-inter),var(--font-noto-bengali),sans-serif;color:#0f172a;min-width:120px";
  const title = document.createElement("div");
  title.style.cssText = "font-weight:800;font-size:13px";
  title.textContent = p.name;
  const line = document.createElement("div");
  line.style.cssText = "display:flex;align-items:center;gap:6px;margin-top:2px";
  line.innerHTML = `<span style="width:9px;height:9px;border-radius:9999px;background:${STATE_COLOR[p.state] || "#ccc"}"></span>`;
  line.append(`${tr(STATE_TEXT[p.state], b)} · ${num(p.waiting, b)} ${b ? "জন অপেক্ষায়" : "waiting"}`);
  box.append(title, line);
  return box;
}

// ---------- map style ----------

export const BASE_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    },
    satellite: {
      type: "raster",
      tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Imagery © Esri",
    },
  },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#F3F6EE" } },
    { id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.05, "raster-opacity": 1, "raster-contrast": 0.04, "raster-brightness-min": 0 } },
    { id: "satellite", type: "raster", source: "satellite", layout: { visibility: "none" }, paint: { "raster-opacity": 1 } },
  ],
};

/** OSM Bright first (readable streets, parks, water); Liberty as a second vector source. Raster OSM is the offline fallback. */
const VECTOR_STYLE_URLS = ["https://tiles.openfreemap.org/styles/bright", "https://tiles.openfreemap.org/styles/liberty"];
let vectorStylePromise: Promise<StyleSpecification> | null = null;

export const SATELLITE_SOURCE = BASE_STYLE.sources.satellite;

/**
 * Loads an OpenStreetMap-compatible vector basemap (OpenFreeMap). Satellite is
 * added later in CommandMap under the labels so Map ↔ Satellite does not rebuild
 * custom GeoJSON layers. Falls back to raster OSM when vector tiles are blocked.
 */
export function loadVectorBaseStyle(): Promise<StyleSpecification> {
  if (typeof window === "undefined") return Promise.resolve(BASE_STYLE);
  if (!vectorStylePromise) {
    vectorStylePromise = (async () => {
      for (const url of VECTOR_STYLE_URLS) {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 7000);
        try {
          const res = await fetch(url, { signal: ctrl.signal });
          if (!res.ok) continue;
          const raw = (await res.json()) as StyleSpecification;
          if (!raw?.sources || !Array.isArray(raw.layers)) continue;
          const layers = raw.layers
            .filter((layer) => layer.type !== "fill-extrusion" && layer.id !== "building-3d" && layer.id !== "satellite");
          const background = layers.find((layer) => layer.id === "background");
          if (background?.type === "background") {
            background.paint = { ...background.paint, "background-color": "#F3F8FA" };
          }
          const fillColors: Record<string, string> = {
            "landuse-residential": "#EEF4F5",
            "landuse-suburb": "#F2F6F5",
            "park": "#DCEBD4",
            "landcover-grass-park": "#DCEBD4",
            "water": "#A9D8E9",
            "building": "#E8F0F1",
            "building-top": "#E8F0F1",
          };
          const lineColors: Record<string, string> = {
            "waterway_tunnel": "#8FC4DC",
            "waterway-other": "#8FC4DC",
            "waterway-other-intermittent": "#8FC4DC",
            "waterway-stream-canal": "#8FC4DC",
            "waterway-stream-canal-intermittent": "#8FC4DC",
            "waterway-river": "#7DB6D3",
            "waterway-river-intermittent": "#7DB6D3",
            // Roads: a muted warm hierarchy (main roads tan, secondary pale, minor white) with casings dark enough to read on the pale base.
            "highway-motorway-link-casing": "#C2A272",
            "highway-link-casing": "#C9B28A",
            "highway-minor-casing": "#BCC7CB",
            "highway-secondary-tertiary-casing": "#CDB98F",
            "highway-primary-casing": "#C2A272",
            "highway-trunk-casing": "#C2A272",
            "highway-motorway-casing": "#C2A272",
            "highway-motorway-link": "#F3DDB0",
            "highway-link": "#F7E8C8",
            "highway-minor": "#FFFFFF",
            "highway-secondary-tertiary": "#FAEBCB",
            "highway-primary": "#F3DDB0",
            "highway-trunk": "#F1D6A0",
            "highway-motorway": "#F1D6A0",
          };
          for (const layer of layers) {
            if (layer.type === "fill" && fillColors[layer.id]) {
              layer.paint = { ...layer.paint, "fill-color": fillColors[layer.id] };
            } else if (layer.type === "line" && lineColors[layer.id]) {
              layer.paint = { ...layer.paint, "line-color": lineColors[layer.id] };
            }
          }
          return { ...raw, layers };
        } catch {
          // try the next style
        } finally {
          window.clearTimeout(timer);
        }
      }
      return BASE_STYLE;
    })();
  }
  return vectorStylePromise;
}

/** Evenly spaced interior points along a LineString, for the white dots on evacuation routes. */
export function routeWaypoints(coords: [number, number][], count = 7): [number, number][] {
  if (coords.length < 3) return [];
  const n = Math.min(count, Math.max(2, coords.length - 2));
  const out: [number, number][] = [];
  for (let i = 1; i <= n; i++) {
    const idx = Math.round((i / (n + 1)) * (coords.length - 1));
    if (idx > 0 && idx < coords.length - 1) out.push(coords[idx]);
  }
  return out;
}

const hover = ["boolean", ["feature-state", "hover"], false];
const stateColor = ["match", ["get", "state"], "red", STATE_COLOR.red, "amber", STATE_COLOR.amber, "green", STATE_COLOR.green, "over", STATE_COLOR.over, "rgba(0,0,0,0)"];
/** Strong colour when zoomed out, fading by zoom 12 so the streets show. */
export const AREA_FILL_OPACITY = ["interpolate", ["linear"], ["zoom"], 8, ["case", hover, 0.4, 0.2], 12, ["case", hover, 0.14, 0.06], 14, ["case", hover, 0.08, 0.03]];
export const AREA_FILL_PAINT = { "fill-color": stateColor, "fill-opacity": AREA_FILL_OPACITY, "fill-opacity-transition": { duration: 300 } };
export const AREA_LINE_PAINT = {
  "line-color": stateColor,
  "line-width": ["interpolate", ["linear"], ["zoom"], 7, ["case", hover, 2, 1], 12, ["case", hover, 3.5, 2]],
  "line-opacity": 0.9,
};

/** Dash steps that make a line flow from start to end. */
export const DASH_STEPS: number[][] = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5],
];

// ---------- HTML markers ----------

const FONT = "var(--font-inter), var(--font-noto-bengali), sans-serif";
const STYLE_ID = "rk-command-map-css";
const CSS = `
.rk-cm-btn{padding:0;border:0;background:none;cursor:pointer;display:block}
.rk-cm-btn:focus-visible{outline:3px solid #1a73e8;outline-offset:3px;border-radius:9999px}
.rk-cm-team{width:38px;height:38px}
.rk-cm-team .disc{transition:transform .18s ease}
.rk-cm-team:hover .disc,.rk-cm-team.is-sel .disc,.rk-cm-team.is-hot .disc{transform:scale(1.22)}
.rk-cm-team.is-hot{z-index:9!important}
.rk-cm-team.is-hot .disc{box-shadow:0 0 0 3px var(--ring),0 0 0 8px rgba(255,255,255,.85),0 4px 14px rgba(15,23,42,.45)}
.rk-cm-team .disc{position:absolute;inset:0;border-radius:9999px;display:flex;align-items:center;justify-content:center;color:#fff;font:800 13px/1 ${FONT};letter-spacing:.02em;border:3px solid #fff;box-shadow:0 0 0 3px var(--ring),0 4px 12px rgba(15,23,42,.38);text-shadow:0 1px 2px rgba(0,0,0,.35)}
.rk-cm-team .name{position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%);white-space:nowrap;padding:3px 9px;border-radius:9999px;background:#0f172a;color:#fff;font:700 11.5px/1.25 ${FONT};box-shadow:0 2px 8px rgba(0,0,0,.3);opacity:0;pointer-events:none;transition:opacity .15s}
.rk-cm-team:hover .name,.rk-cm-team.is-sel .name,.rk-cm-team.is-hot .name,.rk-cm-team:focus-visible .name{opacity:1}
.rk-cm-person{width:30px;height:36px}
.rk-cm-person .pin-drop{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 3px 6px rgba(15,23,42,.38));transition:transform .16s ease}
.rk-cm-person:hover .pin-drop,.rk-cm-person.is-sel .pin-drop{transform:scale(1.14) translateY(-2px)}
.rk-cm-person .dot{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:26px;height:26px;border-radius:9999px;display:flex;align-items:center;justify-content:center;box-sizing:border-box;color:#fff;font:800 11px/1 ${FONT};border:2.5px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,.4)}
.rk-cm-person.approx .dot{background:rgba(255,255,255,.82)!important;border:3px solid var(--c);color:var(--c);box-shadow:0 0 0 2px #fff,0 2px 6px rgba(15,23,42,.3)}
.rk-cm-person.is-sel .dot{box-shadow:0 0 0 4px #0f172a,0 3px 10px rgba(15,23,42,.5)}
.rk-cm-person.assigned .dot,.rk-cm-person.assigned .pin-drop{opacity:.58;filter:saturate(.5)}
.rk-cm-person.assigned:hover .dot,.rk-cm-person.assigned.is-sel .dot,.rk-cm-person.assigned:hover .pin-drop,.rk-cm-person.assigned.is-sel .pin-drop{opacity:1;filter:none}
.rk-cm-team.is-assigned .disc{opacity:.55;filter:saturate(.55)}
.rk-cm-team.is-assigned:hover .disc,.rk-cm-team.is-assigned.is-sel .disc,.rk-cm-team.is-assigned.is-hot .disc{opacity:1;filter:none}
.rk-mission-person{position:absolute;width:58px;height:58px;border:3px solid #fff;border-radius:50%;background:#dc2626;color:#fff;box-shadow:0 2px 8px #0f172a55;display:flex;align-items:center;justify-content:center}
.rk-mission-person.is-sel{box-shadow:0 0 0 4px #fecaca,0 3px 12px #0f172a55}
.rk-mission-person svg{width:30px;height:30px}
.rk-mission-person-count{position:absolute;right:-7px;top:-7px;min-width:23px;height:23px;padding:0 5px;border:2px solid #fff;border-radius:9999px;background:#991b1b;color:#fff;display:flex;align-items:center;justify-content:center;font:800 12px/1 ${FONT};box-shadow:0 1px 3px #0f172a55}
.rk-mission-team{position:absolute;width:58px;height:58px;border:3px solid #fff;border-radius:50%;background:var(--status-color);color:#fff;box-shadow:0 2px 8px #0f172a55;display:flex;align-items:center;justify-content:center}
.rk-mission-team svg{width:30px;height:30px}
.rk-mission-team-card{position:absolute;left:calc(100% + 10px);top:50%;transform:translateY(-50%);min-width:164px;padding:8px 12px;border:1px solid color-mix(in srgb,var(--status-color) 45%,white);border-radius:14px;background:#ffffffed;color:#0f172a;text-align:left;box-shadow:0 3px 12px #0f172a26;font:600 15px/1.2 ${FONT};pointer-events:none}
.rk-mission-team-card.is-left{left:auto;right:calc(100% + 9px)}
.rk-mission-team-name{font-weight:800;font-size:17px}
.rk-mission-team-state{display:flex;align-items:center;gap:4px;margin-top:3px;color:var(--status-color);font-weight:800;font-size:15px}
.rk-mission-team-state svg{width:16px;height:16px}
.rk-mission-team-eta{margin-top:3px;color:#475569;font-size:14px}
.rk-shelter-marker.rk-mission-shelter{width:48px;height:58px}
.rk-mission-shelter .rk-shelter-pin{width:48px;height:58px}
.rk-mission-shelter .rk-shelter-pin svg{width:48px;height:58px}
.rk-mission-shelter .rk-shelter-card{left:calc(100% + 8px);min-width:190px;padding:9px 12px;border-radius:14px;opacity:0;visibility:hidden;transition:opacity .15s ease,visibility .15s ease}
.rk-mission-shelter .rk-shelter-card.is-left{left:auto;right:calc(100% + 8px)}
.rk-mission-shelter:hover .rk-shelter-card,.rk-mission-shelter:focus-visible .rk-shelter-card{opacity:1;visibility:visible}
.rk-mission-shelter .rk-shelter-card .sh-name{font-size:16px;line-height:1.2}
.rk-mission-shelter .rk-shelter-card .sh-meta{font-size:13px}
.rk-mission-map .maplibregl-ctrl-bottom-right{right:18px;bottom:10px}
.rk-mission-map .maplibregl-ctrl-scale{padding:3px 4px;border-width:2px;color:#0f172a;background:#ffffffd9;font:700 15px/1.2 ${FONT}}
.rk-mission-map .maplibregl-ctrl-attrib{font-size:10px}
.rk-cm-pulse{position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:9999px;border:3px solid var(--c);pointer-events:none;animation:rk-cm-pulse 1.6s ease-out infinite}
.rk-cm-person.is-alert .rk-cm-pulse{top:100%;margin-top:-10px;width:20px;height:20px;margin-left:-10px}
.maplibregl-popup.rk-cm-tip{z-index:20;pointer-events:none}
.maplibregl-popup.rk-victim-popup{z-index:22}
.maplibregl-popup.rk-victim-popup .maplibregl-popup-content{border-radius:14px;padding:10px 12px;box-shadow:0 8px 24px rgba(15,23,42,.18);border:1px solid #e2e8f0;font-family:${FONT}}
.maplibregl-popup.rk-victim-popup .maplibregl-popup-close-button{top:6px;right:7px;font-size:15px;color:#64748b;padding:0 4px;border-radius:6px}
.maplibregl-popup.rk-victim-popup .maplibregl-popup-close-button:hover{background:#f1f5f9;color:#0f172a}
.maplibregl-popup.rk-mission-popup .maplibregl-popup-content{min-width:190px;padding:14px 16px;border-radius:16px}
.maplibregl-popup.rk-mission-popup .rk-mission-victim-title{font-size:17px}
.maplibregl-popup.rk-mission-popup .rk-mission-victim-line{font-size:15px}
.maplibregl-popup.rk-shelter-popup{z-index:22}
.maplibregl-popup.rk-shelter-popup .maplibregl-popup-content{border-radius:14px;padding:10px 12px;box-shadow:0 8px 24px rgba(15,23,42,.18);border:1px solid #bbf7d0;font-family:${FONT}}
@keyframes rk-cm-pulse{0%{transform:scale(1);opacity:.85}100%{transform:scale(2.1);opacity:0}}
.rk-cm-cluster{display:flex;align-items:center;justify-content:center;border-radius:9999px;color:#fff;font:800 13px/1 ${FONT};border:3px solid rgba(255,255,255,.95);box-shadow:0 0 0 5px var(--halo),0 4px 12px rgba(15,23,42,.35)}
.rk-cm-cluster:hover{box-shadow:0 0 0 9px var(--halo),0 4px 14px rgba(15,23,42,.4)}
.rk-shelter-marker{position:absolute;width:30px;height:37px;cursor:pointer;padding:0;border:0;background:none}
.rk-shelter-marker:focus-visible{outline:3px solid #15803d;outline-offset:3px;border-radius:9999px}
.rk-shelter-pin{width:30px;height:37px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 3px 8px rgba(15,23,42,.34));transition:transform .16s ease;transform-origin:50% 100%}
.rk-shelter-pin svg{width:30px;height:37px}
.rk-shelter-marker:hover .rk-shelter-pin,.rk-shelter-marker.is-target .rk-shelter-pin{transform:scale(1.05)}
.rk-mission-shelter.is-target .rk-shelter-pin{transform:none}
.rk-mission-shelter:hover .rk-shelter-pin,.rk-mission-shelter:focus-visible .rk-shelter-pin{transform:scale(1.05)}
.rk-shelter-card{position:absolute;left:calc(100% + 8px);top:42%;transform:translateY(-50%);white-space:nowrap;padding:6px 10px;border-radius:10px;background:#fff;border:1px solid #cbd5e1;box-shadow:0 4px 14px rgba(15,23,42,.16);font-family:${FONT};text-align:left;pointer-events:none;opacity:0;visibility:hidden;transition:opacity .15s ease,visibility .15s ease}
.rk-shelter-card.is-left{left:auto;right:calc(100% + 8px)}
.rk-shelter-marker:hover .rk-shelter-card,.rk-shelter-marker:focus-visible .rk-shelter-card{opacity:1;visibility:visible}
.rk-shelter-card .sh-name{font:800 12.5px/1.25 ${FONT};color:#0f172a;max-width:210px;white-space:normal}
.rk-shelter-card .sh-meta{margin-top:2px;font:700 11.5px/1.2 ${FONT};color:#475569}
.rk-route-pill{cursor:pointer;display:flex;flex-direction:column;gap:2px;padding:6px 10px;border-radius:11px;border:1.5px solid #cbd5e1;background:#fff;color:#0f172a;box-shadow:0 4px 14px rgba(15,23,42,.16);font-family:${FONT};white-space:nowrap;transition:transform .14s ease,box-shadow .14s ease}
.rk-route-pill:hover{transform:translateY(-1px);box-shadow:0 6px 18px rgba(15,23,42,.22)}
.rk-route-pill--0{background:#FEF2F2;border-color:#FCA5A5;color:#991B1B}
.rk-route-pill--1{background:#EFF6FF;border-color:#93C5FD;color:#1E40AF}
.rk-route-pill--2{background:#FFFFFF;border-color:#CBD5E1;color:#334155}
.rk-route-pill.is-active{box-shadow:0 0 0 2px #fff,0 0 0 4px currentColor,0 6px 18px rgba(15,23,42,.22)}
.rk-route-pill .rp-top{display:flex;align-items:center;gap:5px;font:800 12px/1.15 ${FONT}}
.rk-route-pill .rp-sub{display:flex;align-items:center;gap:4px;font:700 11.5px/1.2 ${FONT};color:#1e293b}
.rk-route-pill--0 .rp-sub{color:#991B1B}
.rk-route-pill--1 .rp-sub{color:#1E3A8A}
.rk-user-loc{width:18px;height:18px;border-radius:9999px;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 5px rgba(37,99,235,.25),0 2px 8px rgba(15,23,42,.35)}
@media (prefers-reduced-motion: reduce){.rk-cm-pulse{animation:none;opacity:.6}.rk-cm-team .disc,.rk-cm-person .pin-drop,.rk-shelter-pin{transition:none}}
`;

export function ensureStyles(): void {
  if (typeof document === "undefined") return;
  let el = document.getElementById(STYLE_ID);
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = CSS;
}

export interface TeamLook {
  name: string;
  color: string | null;
  status: string;
  demo: boolean;
  /** Held by an active assignment: drawn muted so free teams stand out. */
  assignment?: { status: string } | null;
}

export const teamLabel = (t: TeamLook, bn: boolean) =>
  `${t.name}, ${tr(STATUS_TEXT[t.status], bn, t.status)}`;

/** Fills (or refills) a team badge button; the element itself is kept so the marker can keep moving. */
export function paintTeamBadge(el: HTMLElement, t: TeamLook, selected: boolean, bn: boolean): void {
  // classList, not className: MapLibre's own marker classes on this element must stay.
  el.classList.add("rk-cm-btn", "rk-cm-team");
  el.classList.toggle("is-sel", selected);
  el.classList.toggle("is-assigned", !!t.assignment);
  el.style.setProperty("--ring", STATUS_RING[t.status] || "#cbd5e1");
  el.style.zIndex = selected ? "8" : "6";
  const label = `${teamLabel(t, bn)}${t.assignment ? (bn ? ", দায়িত্ব দেওয়া" : `, ${t.assignment.status}`) : ""}`;
  el.setAttribute("aria-label", label);
  el.setAttribute("aria-pressed", String(selected));
  el.innerHTML = "";
  const disc = document.createElement("span");
  disc.className = "disc";
  disc.style.background = t.color || TEAM_FALLBACK_COLOR;
  disc.textContent = initials(t.name);
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = label;
  el.append(disc, name);
}

export type MissionTeamState = "en_route" | "on_site" | "delayed" | "returning" | "available";

export function paintMissionTeamMarker(
  el: HTMLButtonElement,
  t: TeamLook,
  state: MissionTeamState,
  etaMinutes: number | null,
  selected: boolean,
  bn: boolean,
  labelLeft: boolean
): void {
  const color = state === "en_route" ? "#2563EB" : state === "on_site" ? "#16A34A" : state === "delayed" ? "#64748B" : "#64748B";
  const stateText: Record<MissionTeamState, { en: string; bn: string }> = {
    en_route: { en: "On the way", bn: "পথে আছে" },
    on_site: { en: "Reached", bn: "পৌঁছেছে" },
    delayed: { en: "Delayed", bn: "বিলম্বিত" },
    returning: { en: "Returning", bn: "ফিরছে" },
    available: { en: "Available", bn: "প্রস্তুত" },
  };
  const en = stateText[state].en;
  const bnText = stateText[state].bn;
  const eta = etaMinutes == null ? "" : bn ? `সময় ~${num(etaMinutes, true)} মিনিট` : `ETA: ~${etaMinutes} min`;
  el.className = "rk-cm-btn rk-mission-team";
  el.classList.toggle("is-sel", selected);
  el.style.setProperty("--status-color", color);
  el.style.zIndex = selected ? "9" : "6";
  el.setAttribute("aria-label", `${t.name}, ${bn ? bnText : en}${eta ? `, ${eta}` : ""}`);
  el.setAttribute("aria-pressed", String(selected));
  el.innerHTML = "";

  const car = document.createElement("span");
  car.setAttribute("aria-hidden", "true");
  car.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 11l1.5-5h11L19 11"/><path d="M3 11h18v7H3z"/><path d="M6 18v2m12-2v2"/><circle cx="7" cy="15" r="1"/><circle cx="17" cy="15" r="1"/></svg>';

  const card = document.createElement("span");
  card.className = `rk-mission-team-card${labelLeft ? " is-left" : ""}`;
  const name = document.createElement("span");
  name.className = "rk-mission-team-name";
  name.textContent = t.name;
  const status = document.createElement("span");
  status.className = "rk-mission-team-state";
  status.textContent = bn ? bnText : en;
  const statusIcon = document.createElement("span");
  statusIcon.setAttribute("aria-hidden", "true");
  statusIcon.innerHTML = state === "on_site"
    ? '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8 3 3 7-7"/></svg>'
    : state === "delayed"
      ? '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 14 13H2L8 2Z"/><path d="M8 6v3m0 2h.01"/></svg>'
      : "";
  if (statusIcon.innerHTML) status.append(statusIcon);
  card.append(name, status);
  if (eta) {
    const etaLabel = document.createElement("span");
    etaLabel.className = "rk-mission-team-eta";
    etaLabel.textContent = eta;
    card.append(etaLabel);
  }
  el.append(car, card);
}

export function missionPersonPin(selected: boolean, count: number, priority: Priority, bn: boolean): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = `rk-cm-btn rk-mission-person${selected ? " is-sel" : ""}`;
  el.style.zIndex = selected ? "10" : "6";
  const priorityLabel = PRIORITY_STYLE[priority] ? (bn ? PRIORITY_STYLE[priority].bn : PRIORITY_STYLE[priority].en) : priority;
  el.setAttribute("aria-label", bn ? `ভুক্তভোগী দল, ${num(count, true)} জন, ${priorityLabel}` : `Victim group, ${count} people, ${priorityLabel}`);
  el.setAttribute("aria-pressed", String(selected));
  el.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  const badge = document.createElement("span");
  badge.className = "rk-mission-person-count";
  badge.textContent = num(count, bn);
  el.append(badge);
  return el;
}

export function personPin(p: { priority: Priority; people: number; demo: boolean; approximate: boolean; asg?: string; tc?: string }, selected: boolean, bn: boolean, motion: boolean): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  const isAlertPin = selected || p.priority === "critical";
  const color = p.priority === "critical" ? "#DC2626" : PRIORITY_STYLE[p.priority]?.color || PRIORITY_STYLE.standard.color;
  const assigned = !!p.asg;
  el.className = `rk-cm-btn rk-cm-person${isAlertPin ? " is-alert" : ""}${p.approximate ? " approx" : ""}${selected ? " is-sel" : ""}${assigned ? " assigned" : ""}`;
  el.style.setProperty("--c", color);
  el.style.setProperty("--tc", p.tc || TEAM_FALLBACK_COLOR);
  // Waiting groups above assigned ones; the most urgent on top.
  el.style.zIndex = selected ? "9" : assigned ? "2" : p.priority === "critical" ? "6" : p.priority === "urgent" ? "4" : "3";
  if (p.priority === "critical" && motion && !assigned) {
    const ring = document.createElement("span");
    ring.className = "rk-cm-pulse";
    el.append(ring);
  }
  if (isAlertPin) {
    // Prominent red teardrop alert pin with crisp white exclamation circle matching reference.
    const drop = document.createElement("span");
    drop.className = "pin-drop";
    const fill = p.approximate ? "#FFFFFF" : color;
    const stroke = p.approximate ? color : "#FFFFFF";
    const iconColor = p.approximate ? color : "#FFFFFF";
    const textFill = p.approximate ? "#FFFFFF" : color;
    drop.innerHTML = `<svg width="30" height="36" viewBox="0 0 30 36" fill="none" aria-hidden="true">
      <path d="M15 1C7.82 1 2 6.82 2 14c0 9.15 11.4 19.9 12.22 20.66a1.15 1.15 0 0 0 1.56 0C16.6 33.9 28 23.15 28 14 28 6.82 22.18 1 15 1Z" fill="${fill}" stroke="${stroke}" stroke-width="2.2"/>
      <circle cx="15" cy="13.5" r="7.2" fill="${iconColor}"/>
      <rect x="13.9" y="8.6" width="2.2" height="5.8" rx="1.1" fill="${textFill}"/>
      <circle cx="15" cy="16.8" r="1.25" fill="${textFill}"/>
    </svg>`;
    el.append(drop);
  } else {
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = color;
    dot.textContent = num(p.people, bn);
    el.append(dot);
  }
  const pr = PRIORITY_STYLE[p.priority] || PRIORITY_STYLE.standard;
  el.setAttribute(
    "aria-label",
    `${bn ? pr.bn : pr.en}: ${num(p.people, bn)} ${bn ? "জন" : p.people === 1 ? "person" : "people"}${p.approximate ? (bn ? ", আনুমানিক অবস্থান" : ", approximate location") : ""}${p.demo ? "" : bn ? ", লাইভ এসওএস" : ", live SOS"}${assigned ? (bn ? ", দল দেওয়া হয়েছে" : `, ${p.asg}`) : ""}`
  );
  el.setAttribute("aria-pressed", String(selected));
  return el;
}

/** A count bubble; red halo when it holds a critical request, amber when urgent. */
export function clusterBubble(count: number, critical: number, urgent: number, bn: boolean): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  const color = critical > 0 ? PRIORITY_STYLE.critical.color : urgent > 0 ? PRIORITY_STYLE.urgent.color : PRIORITY_STYLE.standard.color;
  const size = Math.round(Math.min(64, 30 + Math.sqrt(count) * 4));
  el.className = "rk-cm-btn rk-cm-cluster";
  el.style.cssText = `width:${size}px;height:${size}px;background:${color};--halo:${color}40;z-index:4`;
  el.textContent = num(count, bn);
  el.setAttribute(
    "aria-label",
    bn ? `${num(count, bn)}টি অনুরোধ এখানে, কাছে যেতে চাপুন` : `${count} requests here${critical ? `, ${critical} critical` : ""}. Zoom in`
  );
  return el;
}
