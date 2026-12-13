// Road distances and routes from OpenStreetMap through the public OSRM service
// (router.project-osrm.org, car profile). Used by the rescue portal's mission
// map. When OSRM cannot be reached the callers get a straight-line estimate,
// marked `estimated`, so the map always works.

import { distKm } from "@/lib/geo";

const OSRM = "https://router.project-osrm.org";
const TIMEOUT_MS = 9000;

export type LngLat = { lng: number; lat: number };

export interface Travel {
  km: number;
  min: number;
  /** How far the point is from the nearest road OSRM knows (metres); null when estimated. */
  offRoadM: number | null;
  estimated: boolean;
}

export interface RoadRoute {
  coords: [number, number][];
  km: number;
  min: number;
  estimated: boolean;
}

// Straight line × 1.4 for bends, at 22 km/h (slow, partly flooded rural roads).
export function estimateTravel(a: LngLat, b: LngLat): Travel {
  const km = distKm([a.lng, a.lat], [b.lng, b.lat]) * 1.4;
  return { km, min: (km / 22) * 60, offRoadM: null, estimated: true };
}

async function getJson(url: string, signal?: AbortSignal): Promise<any> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  signal?.addEventListener("abort", () => ctrl.abort());
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`OSRM ${res.status}`);
    const body = await res.json();
    if (body.code !== "Ok") throw new Error(`OSRM ${body.code}`);
    return body;
  } finally {
    window.clearTimeout(timer);
  }
}

const fmt = (p: LngLat) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;

/** Road distance and driving time from one origin to many points (one request). */
export async function travelFrom(origin: LngLat, points: LngLat[], signal?: AbortSignal): Promise<Travel[]> {
  if (!points.length) return [];
  try {
    const coords = [origin, ...points].map(fmt).join(";");
    const body = await getJson(`${OSRM}/table/v1/driving/${coords}?sources=0&annotations=duration,distance`, signal);
    const durations: (number | null)[] = body.durations[0];
    const distances: (number | null)[] = body.distances[0];
    return points.map((p, i) => {
      const d = durations[i + 1];
      const m = distances[i + 1];
      if (d == null || m == null) return estimateTravel(origin, p);
      return { km: m / 1000, min: d / 60, offRoadM: body.destinations[i + 1]?.distance ?? null, estimated: false };
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    return points.map((p) => estimateTravel(origin, p));
  }
}

export interface Matrix {
  min: number[][];
  km: number[][];
  /** Road distance of each point from the nearest road (metres); null when estimated. */
  offRoadM: (number | null)[];
  estimated: boolean;
}

function estimateMatrix(points: LngLat[]): Matrix {
  const min = points.map((a) => points.map((b) => estimateTravel(a, b).min));
  const km = points.map((a) => points.map((b) => estimateTravel(a, b).km));
  return { min, km, offRoadM: points.map(() => null), estimated: true };
}

/** Road minutes and km between every pair of points (one OSRM request, up to ~25 points). */
export async function travelMatrix(points: LngLat[], signal?: AbortSignal): Promise<Matrix> {
  if (points.length < 2) return estimateMatrix(points);
  try {
    const body = await getJson(`${OSRM}/table/v1/driving/${points.map(fmt).join(";")}?annotations=duration,distance`, signal);
    const min = (body.durations as (number | null)[][]).map((row, i) =>
      row.map((d, j) => (d == null ? estimateTravel(points[i], points[j]).min : d / 60))
    );
    const km = (body.distances as (number | null)[][]).map((row, i) =>
      row.map((d, j) => (d == null ? estimateTravel(points[i], points[j]).km : d / 1000))
    );
    return { min, km, offRoadM: body.destinations.map((d: any) => d?.distance ?? null), estimated: false };
  } catch (error) {
    if (signal?.aborted) throw error;
    return estimateMatrix(points);
  }
}

const routeCache = new Map<string, RoadRoute>();
const multiRouteCache = new Map<string, RoadRoute[]>();

/** The road route between two points; a straight line when OSRM cannot answer. */
export async function roadRoute(a: LngLat, b: LngLat, signal?: AbortSignal): Promise<RoadRoute> {
  const key = `${fmt(a)};${fmt(b)}`;
  const hit = routeCache.get(key);
  if (hit) return hit;
  try {
    const body = await getJson(`${OSRM}/route/v1/driving/${key}?overview=full&geometries=geojson`, signal);
    const r = body.routes[0];
    const route: RoadRoute = { coords: r.geometry.coordinates, km: r.distance / 1000, min: r.duration / 60, estimated: false };
    routeCache.set(key, route);
    return route;
  } catch (error) {
    if (signal?.aborted) throw error;
    const t = estimateTravel(a, b);
    return { coords: [[a.lng, a.lat], [b.lng, b.lat]], km: t.km, min: t.min, estimated: true };
  }
}

/** Return only distinct road routes OSRM provides between the supplied endpoints. */
export async function roadRoutes(a: LngLat, b: LngLat, maxPaths = 6, signal?: AbortSignal): Promise<RoadRoute[]> {
  const key = `${fmt(a)};${fmt(b)}:${maxPaths}`;
  const hit = multiRouteCache.get(key);
  if (hit) return hit;

  const collected: RoadRoute[] = [];
  const seen = new Set<string>();
  const addUnique = (r: RoadRoute) => {
    const mid = r.coords[Math.floor(r.coords.length / 2)] ?? [0, 0];
    const sig = `${Math.round(r.km * 20)}:${mid[0].toFixed(3)},${mid[1].toFixed(3)}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    collected.push(r);
  };

  try {
    const body = await getJson(`${OSRM}/route/v1/driving/${fmt(a)};${fmt(b)}?overview=full&geometries=geojson&alternatives=3`, signal);
    for (const r of body.routes ?? []) {
      addUnique({ coords: r.geometry.coordinates, km: r.distance / 1000, min: r.duration / 60, estimated: false });
    }
  } catch (error) {
    if (signal?.aborted) throw error;
  }

  const out = collected.sort((x, y) => x.min - y.min || x.km - y.km).slice(0, maxPaths);
  if (out.length) multiRouteCache.set(key, out);
  return out;
}

/** Opens turn-by-turn directions in Google Maps (works in the app on phones). */
export function directionsUrl(from: LngLat, to: LngLat): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=driving`;
}
