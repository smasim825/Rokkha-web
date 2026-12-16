/**
 * How far a district's linked river point can be trusted as that district's river: GET /geospatial/river-links.
 * Fetched once for all 64 districts. null = the server could not say (older server, 404, network): the UI then says the
 * information is unavailable, and never presents the link as local.
 */

import { API_BASE, timedFetch } from "./common/client";

export type RiverLinkClass = "verified_local" | "verified_catchment" | "nearby_unverified" | "not_local" | "unavailable";

export interface RiverLink {
  pcode: string;
  name: string;
  class: RiverLinkClass;
  /** verified_catchment only: is the point upstream or downstream of the district? */
  direction: "upstream" | "downstream" | null;
  reasons: string[];
  site_id: string | null;
  site_name: string | null;
  distance_km: number | null;
  inside_district: boolean;
  /** Added by the catchment analysis. Absent on an older server: the UI then shows no strength, never a guess. */
  river_path_km?: number | null;
  subbasin_overlap_share?: number | null;
  evidence_strength?: "strong" | "moderate" | "weak" | "none";
  has_better_evidenced_alternative?: boolean;
}

let cache: Promise<Map<string, RiverLink> | null> | null = null;

export function getRiverLinks(): Promise<Map<string, RiverLink> | null> {
  cache ??= timedFetch(`${API_BASE}/geospatial/river-links`)
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json()) as { districts: RiverLink[] };
      return new Map(body.districts.map((d) => [d.pcode, d]));
    })
    .catch(() => null)
    .then((m) => {
      if (m === null) cache = null; // do not remember a failure: the next panel tries again
      return m;
    });
  return cache;
}
