// Route safety for the Command centre map: where roads are likely under water,
// and which stretches of a team's route pass through that water.
//
// SIMULATED. Rokkha has no live road-closure feed. The flood zones are dummy
// data drawn from our own district forecast (probability / alert level) and
// from where people are waiting: the higher the forecast, the more zones and
// the more of them "blocked". The same district + day always gives the same
// zones, so every viewer sees the same picture. The UI says "simulated from
// the forecast" wherever these are shown. Pure functions, unit tested in
// tests/unit/routeSafety.spec.ts. All points are [lng, lat].

import { destPoint, distM } from "./geo";
import { seeded } from "./random";

export type Hazard = "blocked" | "risky";
export type Safety = "safe" | Hazard;

export interface HazardZone {
  id: string;
  center: [number, number];
  radiusM: number;
  level: Hazard;
  /** District pcode the zone was made for. */
  district: string;
  /** 0-1 flood risk of that district used to make it. */
  risk: number;
}

export interface DistrictForecast {
  pcode: string;
  probability: number | null;
  alert_level: "none" | "watch" | "alert" | null;
}

export interface NeedSpot {
  /** Stable id (upazila pcode). */
  id: string;
  district: string;
  lng: number;
  lat: number;
  waiting: number;
}

type Feature = { properties?: { pcode?: string } | null; geometry: { type: string; coordinates: unknown } | null };

export { distM };
const rad = (d: number) => (d * Math.PI) / 180;

/** 0-1 flood risk of a district: the forecast probability, else its alert level, else a low default. */
export function districtRisk(f: DistrictForecast | undefined, hasNeed: boolean): number {
  let r = 0.15;
  if (f) {
    if (typeof f.probability === "number") r = f.probability;
    else if (f.alert_level === "alert") r = 0.8;
    else if (f.alert_level === "watch") r = 0.5;
  }
  // People already asking for help there: water is on the ground whatever the forecast says.
  return Math.min(1, Math.max(r, hasNeed ? 0.55 : 0));
}

function ringContains(ring: number[][], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

function polygons(g: Feature["geometry"]): number[][][][] {
  if (!g) return [];
  if (g.type === "Polygon") return [g.coordinates as number[][][]];
  if (g.type === "MultiPolygon") return g.coordinates as number[][][][];
  return [];
}

export function featureContains(f: Feature, lng: number, lat: number): boolean {
  return polygons(f.geometry).some((poly) => ringContains(poly[0], lng, lat));
}

function bboxOf(f: Feature): [number, number, number, number] {
  const b: [number, number, number, number] = [180, 90, -180, -90];
  for (const poly of polygons(f.geometry))
    for (const [x, y] of poly[0]) {
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
    }
  return b;
}

function zoneCount(risk: number): number {
  return risk >= 0.7 ? 3 : risk >= 0.45 ? 2 : risk >= 0.3 ? 1 : 0;
}

function makeZone(id: string, district: string, center: [number, number], risk: number, rnd: () => number): HazardZone {
  const blocked = rnd() < 0.2 + risk * 0.45;
  const radiusM = blocked ? 1100 + rnd() * 1700 : 1800 + rnd() * 3000;
  return { id, center, radiusM: Math.round(radiusM), level: blocked ? "blocked" : "risky", district, risk };
}

/**
 * The simulated flood zones for one day: a few per district by its forecast risk (inside the district),
 * plus one near each place where people are waiting (cut off by water around them).
 */
export function hazardZones(
  districts: { features: Feature[] },
  forecast: Map<string, DistrictForecast>,
  spots: NeedSpot[],
  day: string
): HazardZone[] {
  const needIn = new Set(spots.filter((s) => s.waiting > 0).map((s) => s.district));
  const zones: HazardZone[] = [];
  for (const f of districts.features) {
    const pcode = f.properties?.pcode;
    if (!pcode || !f.geometry) continue;
    const risk = districtRisk(forecast.get(pcode), needIn.has(pcode));
    const count = zoneCount(risk);
    if (!count) continue;
    const rnd = seeded(`hazard|${pcode}|${day}`);
    const [w, s, e, n] = bboxOf(f);
    for (let k = 0, tries = 0; k < count && tries < 60; tries++) {
      const lng = w + (e - w) * rnd();
      const lat = s + (n - s) * rnd();
      if (!featureContains(f, lng, lat)) continue;
      zones.push(makeZone(`${pcode}:${k}`, pcode, [lng, lat], risk, rnd));
      k++;
    }
  }
  for (const spot of spots.filter((x) => x.waiting > 0).slice(0, 60)) {
    const rnd = seeded(`hazard-spot|${spot.id}|${day}`);
    const risk = districtRisk(forecast.get(spot.district), true);
    const at = destPoint(spot.lng, spot.lat, rnd() * 360, 1.2 + rnd() * 3);
    zones.push(makeZone(`spot:${spot.id}`, spot.district, at, risk, rnd));
  }
  return zones;
}

/** A zone as a closed polygon ring, for drawing. */
export function zoneRing(z: HazardZone, steps = 40): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) ring.push(destPoint(z.center[0], z.center[1], (360 * i) / steps, z.radiusM / 1000));
  return ring;
}

// ---------- classifying a route ----------

export interface SafetySegment {
  safety: Safety;
  coords: [number, number][];
  /** Metres from the start of the route where this stretch begins and ends. */
  fromM: number;
  toM: number;
  zone: string | null;
}

export interface RouteSafety {
  segments: SafetySegment[];
  worst: Safety;
  totalM: number;
  riskyM: number;
  blockedM: number;
  /** Zones the route passes through, worst first. */
  zones: HazardZone[];
}

const RANK: Record<Safety, number> = { safe: 0, risky: 1, blocked: 2 };
const STEP_M = 200;

function zoneAt(p: [number, number], zones: HazardZone[]): HazardZone | null {
  let found: HazardZone | null = null;
  for (const z of zones) {
    // Cheap box test first (1° lat ≈ 111 km).
    const dLat = Math.abs(p[1] - z.center[1]) * 111_000;
    if (dLat > z.radiusM) continue;
    const dLng = Math.abs(p[0] - z.center[0]) * 111_000 * Math.cos(rad(p[1]));
    if (dLng > z.radiusM) continue;
    if (distM(p, z.center) <= z.radiusM && (!found || RANK[z.level] > RANK[found.level])) found = z;
  }
  return found;
}

/** Splits a route into safe / risky / blocked stretches by the zones it passes through. */
export function classifyRoute(route: [number, number][], zones: HazardZone[]): RouteSafety {
  const empty: RouteSafety = { segments: [], worst: "safe", totalM: 0, riskyM: 0, blockedM: 0, zones: [] };
  if (route.length < 2) return empty;
  // Only the zones near the route at all.
  let [w, s, e, n] = [180, 90, -180, -90];
  for (const [x, y] of route) {
    w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y);
  }
  const near = zones.filter((z) => {
    const pad = z.radiusM / 111_000 / Math.max(0.3, Math.cos(rad(z.center[1])));
    return z.center[0] > w - pad && z.center[0] < e + pad && z.center[1] > s - pad && z.center[1] < n + pad;
  });

  // Sample points every ~200 m with their distance from the start.
  const pts: { p: [number, number]; m: number }[] = [{ p: route[0], m: 0 }];
  let at = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    const len = distM(a, b);
    const parts = Math.max(1, Math.ceil(len / STEP_M));
    for (let k = 1; k <= parts; k++) {
      const t = k / parts;
      pts.push({ p: k === parts ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], m: at + len * t });
    }
    at += len;
  }

  const hit = new Map<string, HazardZone>();
  const segments: SafetySegment[] = [];
  let cur: SafetySegment | null = null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const mid: [number, number] = [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2];
    const z = near.length ? zoneAt(mid, near) : null;
    const safety: Safety = z ? z.level : "safe";
    if (z) hit.set(z.id, z);
    if (cur && cur.safety === safety && cur.zone === (z?.id ?? null)) {
      cur.coords.push(b.p);
      cur.toM = b.m;
    } else {
      cur = { safety, coords: [a.p, b.p], fromM: a.m, toM: b.m, zone: z?.id ?? null };
      segments.push(cur);
    }
  }
  let riskyM = 0;
  let blockedM = 0;
  for (const sg of segments) {
    if (sg.safety === "risky") riskyM += sg.toM - sg.fromM;
    if (sg.safety === "blocked") blockedM += sg.toM - sg.fromM;
  }
  const zonesHit = Array.from(hit.values()).sort((x, y) => RANK[y.level] - RANK[x.level]);
  const worst: Safety = blockedM > 0 ? "blocked" : riskyM > 0 ? "risky" : "safe";
  return { segments, worst, totalM: at, riskyM, blockedM, zones: zonesHit };
}

/** The stretches still ahead once `travelledM` metres of the route are done. */
export function segmentsAhead(segments: SafetySegment[], travelledM: number): SafetySegment[] {
  const out: SafetySegment[] = [];
  for (const sg of segments) {
    if (sg.toM <= travelledM) continue;
    if (sg.fromM >= travelledM) {
      out.push(sg);
      continue;
    }
    // Cut this stretch at the point reached.
    let m = sg.fromM;
    for (let i = 0; i < sg.coords.length - 1; i++) {
      const len = distM(sg.coords[i], sg.coords[i + 1]);
      if (m + len > travelledM) {
        const t = len > 0 ? (travelledM - m) / len : 0;
        const a = sg.coords[i];
        const b = sg.coords[i + 1];
        out.push({ ...sg, fromM: travelledM, coords: [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ...sg.coords.slice(i + 1)] });
        break;
      }
      m += len;
    }
  }
  return out;
}

// "safe" only means no forecast flood zone was found on the route: there is no road-closure feed, so it is
// shown as unverified (neutral blue), never as safe.
export const SAFETY_COLOR: Record<Safety, string> = { safe: "#2563eb", risky: "#f59e0b", blocked: "#dc2626" };
export const SAFETY_TEXT: Record<Safety, { en: string; bn: string }> = {
  safe: { en: "No flood zone forecast on this route (unverified)", bn: "এই পথে বন্যার পূর্বাভাস অঞ্চল নেই (যাচাই হয়নি)" },
  risky: { en: "Risky: a simulated flood area is on this route (demo, not real)", bn: "ঝুঁকিপূর্ণ: এই পথে সিমুলেটেড বন্যা-এলাকা আছে (ডেমো, আসল নয়)" },
  blocked: { en: "Blocked?: a simulated flood area covers the road (demo, not real)", bn: "বন্ধ হতে পারে: সিমুলেটেড উচ্চ-ঝুঁকি বন্যা-এলাকা রাস্তা ঢেকেছে (ডেমো, আসল নয়)" },
};
export const HAZARD_TEXT: Record<Hazard, { en: string; bn: string }> = {
  blocked: { en: "Simulated flood area, high risk (demo, not real)", bn: "সিমুলেটেড উচ্চ-ঝুঁকি বন্যা-এলাকা (ডেমো, আসল নয়)" },
  risky: { en: "Simulated flood area, medium risk (demo, not real)", bn: "সিমুলেটেড মাঝারি-ঝুঁকি বন্যা-এলাকা (ডেমো, আসল নয়)" },
};
