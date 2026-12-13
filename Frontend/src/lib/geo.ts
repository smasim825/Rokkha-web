/**
 * The one place for distance, travel time and their words (same maths as Backend/app/modules/operations/geo.py).
 * Points are [lng, lat].
 */

import { toBnNum } from "./translations";

export type LngLat = [number, number];

const EARTH_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distM(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
}

/** Great-circle distance in km. */
export const distKm = (a: LngLat, b: LngLat) => distM(a, b) / 1000;

/** The point `km` away from (lng, lat) on a bearing in degrees. */
export function destPoint(lng: number, lat: number, bearingDeg: number, km: number): LngLat {
  const d = (km * 1000) / EARTH_M;
  const b = rad(bearingDeg);
  const p1 = rad(lat);
  const l1 = rad(lng);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [(l2 * 180) / Math.PI, (p2 * 180) / Math.PI];
}

/** Road distance is longer than the straight line; the backend uses the same factor. */
export const ROAD_DETOUR = 1.3;
/** Boat / vehicle speed assumed for a rescue team (km/h), as in the backend demo world. */
export const TEAM_SPEED_KMH = 15;

/** Minutes for a team to cover `km` of straight-line distance. */
export const etaMin = (km: number) => (km * ROAD_DETOUR * 60) / TEAM_SPEED_KMH;

/** "3.2" / "১২" — one decimal under 10 km, whole numbers above. */
export function kmNumber(km: number, bn: boolean): string {
  const s = km < 10 ? km.toFixed(1) : String(Math.round(km));
  return bn ? toBnNum(s) : s;
}

/** "3.2 km" / "৩.২ কিমি". */
export const kmText = (km: number, bn: boolean) => `${kmNumber(km, bn)} ${bn ? "কিমি" : "km"}`;

/** "25 min" / "1 h 5 min" (and Bangla). */
export function minText(min: number, bn: boolean): string {
  const m = Math.max(1, Math.round(min));
  if (m < 60) return bn ? `${toBnNum(String(m))} মিনিট` : `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return bn ? `${toBnNum(String(h))} ঘণ্টা ${toBnNum(String(r))} মিনিট` : `${h} h ${r} min`;
}
