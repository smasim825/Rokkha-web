/**
 * Spatial evidence per district: GET /geospatial/spatial-evidence (all 64, compact) and /spatial-evidence/{pcode} (one, full).
 * Each block says what kind of evidence it is, whether it is available and why not. A failed read is `null` and is never cached,
 * so the UI shows "could not load" (never "no data" and never zero) and tries again next time.
 */

import { API_BASE, timedFetch } from "./common/client";
import type { RiverLinkClass } from "./riverLinks";

export type EvidenceStrength = "strong" | "moderate" | "weak" | "none";

export interface SpatialRiver {
  status: "available" | "unavailable";
  kind: "local_river_evidence" | "regional_river_context" | "modelled_river_discharge";
  is_local: boolean;
  is_physical_gauge: false;
  reason?: string;
  link_class?: RiverLinkClass;
  direction?: "upstream" | "downstream" | null;
  river_site?: { id: string | null; name: string | null };
  straight_distance_km?: number | null;
  point_inside_district?: boolean;
  river_path_km?: number | null;
  network_relation?: "upstream" | "downstream" | null;
  subbasin_overlap_share?: number | null;
  evidence_strength?: EvidenceStrength;
  better_evidenced_alternative?: { site_id: string; site_name: string | null; class: RiverLinkClass; direction: string | null; river_path_km: number | null; subbasin_overlap_share: number | null; evidence_strength: EvidenceStrength } | null;
  connected_points?: { site_id: string; site_name: string | null; class: RiverLinkClass; direction: string | null; river_path_km: number | null }[];
  expert_review?: string[];
}

export interface SpatialRain {
  status: "available" | "unavailable";
  kind: "spatial_rain";
  method: "single_point_era5_cell";
  statement: string;
  point_cell_share_of_area: number | null;
  cells_covering_district: number | null;
  measured: null | {
    season: [string, string];
    days_compared: number;
    correlation_daily: number;
    mae_daily_mm: number;
    mae_3day_mm: number;
    bias_mm: number;
    heavy_50: { district_mean_days: number; point_also_reached: number; share: number | null } | null;
    median_cell_spread_mm: number;
  };
}


export interface SpatialTerrain {
  status: "available" | "unavailable";
  kind: "static_susceptibility";
  statement: string;
  reason?: string;
  cells?: number;
  elevation_m?: { mean: number; p10: number; median: number; p90: number; relief_p90_minus_p10: number };
  share_at_or_below_m?: Record<string, number>;
  relative_to_5km_surroundings_m?: { median: number; share_2m_or_more_below: number };
  river_distance_km?: { median_any_reach: number; median_main_reach: number; share_within_2km_of_any_reach: number; share_within_5km_of_a_main_reach: number };
  observed_flooding?: { events: number; observed_land_cells: number; share_of_observed_land_ever_flooded: number | null; share_of_district_ever_observed: number; note: string };
  modelled_hazard?: { "10yr_any_depth": number; "100yr_any_depth": number; note: string };
  permanent_water_share?: number | null;
  limits?: string[];
}

export interface SpatialGauge {
  status: "unavailable";
  kind: "physical_gauge";
  linked_to_district: false;
  named_stations: number | null;
  stations_with_coordinates: number | null;
  reason: string;
}

export interface SpatialEvidence {
  pcode: string;
  name: string;
  division: string | null;
  river: SpatialRiver;
  gauge: SpatialGauge;
  rain: SpatialRain;
  terrain: SpatialTerrain;
  evidence_kinds: Record<string, string>;
  provenance: { id: string; name: string; source: string; static: boolean; note: string }[];
}

export interface SpatialRow {
  pcode: string;
  name: string;
  division: string | null;
  link_class: RiverLinkClass | null;
  evidence_strength: EvidenceStrength | null;
  river_path_km: number | null;
  straight_distance_km: number | null;
  has_better_alternative: boolean;
  rain_cells: number | null;
  rain_point_cell_share: number | null;
  elevation_median_m: number | null;
  share_at_or_below_5m: number | null;
  ever_flooded_share: number | null;
}

export interface SpatialOverview {
  districts: SpatialRow[];
  river: null | { counts_current: Record<string, number>; strength_counts: Record<string, number>; strength_rule: string; districts_with_a_better_evidenced_alternative: number; verified_catchment_river_path_km: { n: number; median: number; max: number } & Record<string, number>; limits: string[] };
  rain: null | { districts: number; season: [string, string]; overall: { district_days_compared: number; median_district_correlation: number; pooled_mae_daily_mm: number; pooled_heavy_50: { district_mean_days: number; point_also_reached: number; share: number }; pooled_heavy_100: { district_mean_days: number; point_also_reached: number; share: number }; share_of_district_days_with_cell_spread_over_20mm: number }; limits: string[] };
  terrain: null | {
    usable_districts: number;
    slope_check: { offered?: boolean; decision?: string } & Record<string, unknown>;
    evidence_held_out_2024: { cells_used: number; flooded_in_2024_events: number; held_out_events: string[]; single_feature_roc_auc: Record<string, number>; leave_one_division_out: Record<string, { roc_auc: number | null; cells_scored: number }> };
    sources: unknown;
    limits: string[];
  };
  gauge: SpatialGauge;
  evidence_kinds: Record<string, string>;
  provenance: SpatialEvidence["provenance"];
}

async function read<T>(path: string): Promise<T | null> {
  try {
    const res = await timedFetch(`${API_BASE}${path}`);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

let overviewCache: Promise<SpatialOverview | null> | null = null;
export function getSpatialOverview(): Promise<SpatialOverview | null> {
  overviewCache ??= read<SpatialOverview>("/geospatial/spatial-evidence").then((v) => {
    if (v === null) overviewCache = null; // never remember a failure
    return v;
  });
  return overviewCache;
}

const oneCache = new Map<string, SpatialEvidence>();
export async function getSpatialEvidence(pcode: string): Promise<SpatialEvidence | null> {
  const hit = oneCache.get(pcode);
  if (hit) return hit;
  const v = await read<SpatialEvidence>(`/geospatial/spatial-evidence/${encodeURIComponent(pcode)}`);
  if (v) oneCache.set(pcode, v);
  return v;
}
