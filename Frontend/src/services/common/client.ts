// The one place the backend address is decided. Every build and `npm run dev`
// use NEXT_PUBLIC_API_URL when it is set (.env.production, .env.local or the
// Vercel setting); otherwise they use the hosted backend on Render. To work
// against a backend on this computer, put
// NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1 in .env.local.
const HOSTED_API = "https://rokkha-backend.onrender.com/api/v1";

export const API_BASE: string = process.env.NEXT_PUBLIC_API_URL || HOSTED_API;

/** How long a read waits for the server. A sleeping Render server can take ~40 s to wake; past this the caller shows its labelled fallback or an error instead of loading forever. */
export const READ_TIMEOUT_MS = 45000;

/** fetch() that gives up after `ms`, and still honours a caller's own `signal`. Reads only: never used for sending a help request. */
export function timedFetch(input: RequestInfo | URL, init: RequestInit = {}, ms: number = READ_TIMEOUT_MS): Promise<Response> {
  // A plain AbortController: AbortSignal.timeout / .any are missing in older phone browsers.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) ctl.abort();
    else outer.addEventListener("abort", () => ctl.abort(), { once: true });
  }
  return fetch(input, { ...init, signal: ctl.signal }).finally(() => clearTimeout(timer));
}

export function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0],
      yi = ring[i][1];
    const xj = ring[j][0],
      yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// Point-in-district lookup now loads the boundary file on demand (see lib/districts.ts).
export { findDistrictByPoint } from "@/lib/districts";


