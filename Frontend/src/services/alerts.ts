/**
 * The stored-forecast alerts: GET /alerts and GET /alerts/history.
 *
 * Three outcomes, kept apart so the page never says something untrue (and never falls back to simulated data):
 *   ok    the server has forecasts for that day (there may be zero alerts in them);
 *   none  the server has no forecast stored for that day (404). That is "no information", not "no risk";
 *   error the server could not be reached or failed.
 */

import { API_BASE, timedFetch } from "./common/client";

export interface AlertLifecycle {
  status: "active" | "withheld" | "expired";
  publishable: boolean;
  /** outside_tested_season | expired | no_prediction */
  reasons: string[];
  /** recent_rain_from_gfs_analysis */
  caveats: string[];
  valid_from: string;
  valid_until: string;
}

export interface StoredAlert {
  alert_id: string;
  level: "watch" | "alert";
  district: { pcode: string; name: string; division: string };
  target_date: string;
  probability: number;
  message: string;
  assets_at_risk: { total: { assets: number; occupancy?: number } };
  issued_at: string;
  model_version: string;
  source: string;
  official: boolean;
  lifecycle: AlertLifecycle | null;
}

export interface StoredAlertList {
  target_date: string;
  model_version: string;
  issued_at: string | null;
  data_through: string | null;
  day: { in_tested_season: boolean; expired: boolean; reasons: string[]; valid_from: string; valid_until: string } | null;
  count: number;
  publishable_count: number;
  validated_months: number[];
  alerts: StoredAlert[];
  districts_predicted: number;
}

export interface AlertEvent {
  alert_id: string;
  pcode: string;
  name: string;
  target_date: string;
  change: "created" | "escalated" | "de_escalated" | "resolved";
  from_level: string | null;
  to_level: string | null;
  probability: number | null;
  model_version: string | null;
  at: string;
}

export interface AlertHistory {
  target_date: string;
  predictions_stored: boolean;
  issued_at: string | null;
  count: number;
  events: AlertEvent[];
}

export type Loaded<T> = { kind: "ok"; data: T } | { kind: "none" } | { kind: "error" };

async function load<T>(path: string): Promise<Loaded<T>> {
  try {
    const res = await timedFetch(`${API_BASE}${path}`);
    if (res.ok) return { kind: "ok", data: (await res.json()) as T };
    return res.status === 404 ? { kind: "none" } : { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

export const getStoredAlerts = (day: string) => load<StoredAlertList>(`/alerts?target_date=${encodeURIComponent(day)}&min_level=watch`);
export const getAlertHistory = (day: string) => load<AlertHistory>(`/alerts/history?target_date=${encodeURIComponent(day)}`);
/** The newest stored day, and the newest day whose stored forecasts raised Get ready or Danger (null: none). */
export interface LatestDays { latest_stored_day: string | null; latest_day_with_alerts: string | null }
export const getLatestDays = () => load<LatestDays>("/alerts/latest");
