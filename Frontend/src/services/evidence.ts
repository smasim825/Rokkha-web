/**
 * District evidence: GET /evidence/districts and /evidence/districts/{pcode}.
 *
 * The forecast and alert parts are the same stored records the Alerts page reads, so both always agree.
 * Three outcomes, kept apart: ok (an answer, which may itself say "no forecast stored"), none (unknown district),
 * error (server unreachable or failed). Nothing falls back to simulated data.
 */

import { API_BASE, timedFetch } from "./common/client";
import type { AlertEvent, AlertLifecycle, Loaded } from "./alerts";
import type { RiverLink } from "./riverLinks";

export type EvidenceStatus = "available" | "stale" | "missing" | "static" | "unknown";
export type EvidenceKind = "observed" | "observed_model" | "modelled" | "historical_hazard" | "forecast";

export interface EvidenceItem {
  id: "rain" | "river" | "satellite" | "hazard" | "rain_forecast";
  kind: EvidenceKind;
  title: string;
  source: string;
  status: EvidenceStatus;
  observed_at: string | null;
  describes: string | null;
  relevance: string;
  freshness: Record<string, number | boolean | null> | null;
  facts: Record<string, number | string | boolean | null | Array<Record<string, number | string>>>;
  /** English; shown in technical details only. The panel writes its own bilingual wording. */
  limitations: string[];
  technical: { data_class?: string; used_in_forecast?: boolean; link?: RiverLink | null; label_rule?: unknown };
}

export interface InputQuality {
  rain: { last_day: string | null; days_filled_from_gfs: number };
  river: { last_day: string | null; days_behind: number | null };
  satellite: { last_pass_day: string | null; days_since_last_pass: number | null };
  /** e.g. river_flow_missing, no_recent_satellite_pass */
  notes: string[];
}

export interface EvidenceForecast {
  status: "available" | "unavailable" | "unsupported" | "inputs_missing";
  target_date: string;
  prediction_id: string | null;
  level: "none" | "watch" | "alert" | null;
  probability: number | null;
  reason: string | null;
  message: string | null;
  model_version?: string;
  issued_at?: string;
  data_through?: string;
  recent_rain_days?: number | null;
  input_quality?: InputQuality | null;
  thresholds?: { watch: number; alert: number } | null;
  official: false;
}

export interface EvidenceAlert {
  status: "active" | "withheld" | "expired" | "none" | "unavailable";
  alert_id: string | null;
  level: string | null;
  lifecycle: AlertLifecycle | null;
  day: { in_tested_season: boolean; expired: boolean; reasons: string[] };
  history: AlertEvent[];
  message: string | null;
}

export interface TrustSource {
  source_id: string;
  label: string;
  status: "fresh" | "stale" | "missing" | "static";
  age_days: number | null;
  latest_observation: string | null;
  suitable_for_forecasting: boolean;
  suitability_reason: string;
  last_error: { at: string | null; message: string; after_last_success: boolean } | null;
}

export interface DistrictEvidence {
  district: { pcode: string; name: string; division: string; forecast_supported: boolean };
  target_date: string;
  generated_at: string;
  forecast: EvidenceForecast;
  alert: EvidenceAlert;
  evidence: EvidenceItem[];
  missing: string[];
  data_trust: { readiness: { target_date: string; can_forecast: boolean; summary: string; problems: string[]; reduced_inputs: string[] }; sources: TrustSource[] };
  source: string;
}

export interface EvidenceDistrict { pcode: string; name: string; division: string; forecast_supported: boolean }

async function load<T>(path: string): Promise<Loaded<T>> {
  try {
    const res = await timedFetch(`${API_BASE}${path}`);
    if (res.ok) return { kind: "ok", data: (await res.json()) as T };
    return res.status === 404 ? { kind: "none" } : { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

export const getDistrictEvidence = (pcode: string, targetDate: string) =>
  load<DistrictEvidence>(`/evidence/districts/${encodeURIComponent(pcode)}?target_date=${encodeURIComponent(targetDate)}`);

export const getEvidenceDistricts = () => load<{ count: number; districts: EvidenceDistrict[] }>("/evidence/districts");
