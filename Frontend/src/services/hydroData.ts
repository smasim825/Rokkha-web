/**
 * Read-only fetchers for the real hydro-meteorological data the backend already serves.
 * Endpoints (all GET, all existing): /ingestion/sites, /ingestion/rain-forecast, /ingestion/rain,
 * /ingestion/runs, /geospatial/flood/districts/{pcode}/satellite-observations, /geospatial/flood/events.
 * Nothing is filled in: a failed request throws, and the caller shows an "unavailable" state.
 * Responses are cached in memory for a few minutes so switching tabs or districts does not repeat requests.
 */

import { API_BASE } from "./common/client";

const cache = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
const TTL_MS = 5 * 60 * 1000;

async function getJson<T>(path: string, timeoutMs = 30000): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  const pending = inflight.get(path);
  if (pending) return pending as Promise<T>;

  const job = (async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(`${API_BASE}${path}`, { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const value = await res.json();
      cache.set(path, { at: Date.now(), value });
      return value as T;
    } finally {
      clearTimeout(timer);
      inflight.delete(path);
    }
  })();
  inflight.set(path, job);
  return job;
}

export interface DistrictSite { site_id: string; name: string; district_pcode: string; division: string | null }
export interface HourlyRain { valid_time: string; precipitation_mm: number | null; missing: boolean; accumulation: string; source: string; fetched_at: string }
export interface RainForecast { fetched_at: string; count: number; total_precipitation_mm: number | null; values: HourlyRain[]; attribution: string[] }
export interface DailyRain { date: string; precipitation_mm: number | null; missing: boolean; statistic: string; source: string; fetched_at: string }
export interface RainHistory { count: number; values: DailyRain[]; attribution: string[] }
export interface SatPass { date: string; observed_share: number; flooded_share: number; advisory_share: number; flooded: boolean }
export interface SatSeries { pcode: string; name: string; count: number; observations: SatPass[]; label_rule: { min_observed_share: number; flooded_share_threshold: number; meaning: string }; attribution?: string; limitations?: string[] }
export interface FloodEventRow { event_id: string; name: string; start: string; end: string; flooded_area_sqkm: number }
export interface FloodEvents { count: number; events: FloodEventRow[]; attribution: string }
export interface IngestionRun { run_id: string; kind: string; status: string; source: string; start_date: string | null; end_date: string | null; started_at: string; finished_at: string | null; values_written: number | null; api_calls: number | null; message: string | null }

export const districtSites = () => getJson<{ sites: DistrictSite[] }>("/ingestion/sites?kind=district").then((d) => d.sites);
export interface RainSummaryDistrict { district_pcode: string; name: string; total_mm: number | null; hours_covered: number; fetched_at: string }
export interface RainSummary { hours: number; kind: string; latest_fetched_at: string | null; count: number; districts: RainSummaryDistrict[] }
/** Every district's forecast rain total over the next `hours` (GFS). */
export const rainSummary = (hours = 24) => getJson<RainSummary>(`/ingestion/rain-forecast/summary?hours=${hours}`);
export const rainForecast = (siteId: string) => getJson<RainForecast>(`/ingestion/rain-forecast?site_id=${encodeURIComponent(siteId)}`);
export const rainHistory = (siteId: string, start: string, end: string) =>
  getJson<RainHistory>(`/ingestion/rain?site_id=${encodeURIComponent(siteId)}&start_date=${start}&end_date=${end}`, 60000);
export const satelliteSeries = (pcode: string) =>
  getJson<SatSeries>(`/geospatial/flood/districts/${pcode}/satellite-observations?start_date=2016-01-01&end_date=${new Date().toISOString().slice(0, 10)}`, 60000);
export const floodEvents = () => getJson<FloodEvents>("/geospatial/flood/events");
export const ingestionRuns = (limit = 20) => getJson<IngestionRun[]>(`/ingestion/runs?limit=${limit}`);

export interface CoverageGap { from: string; to: string; days: number }
export interface CoverageDataset {
  id: string; name: string; kind: string; note: string; sites?: number; districts?: number;
  first_date?: string | null; last_date?: string | null; days_stored?: number; span_days?: number; missing_days?: number;
  gap_count?: number; gaps?: CoverageGap[]; latest_fetched_at?: string | null; history_kept?: boolean;
  passes_days?: number; months_without_a_pass?: string[]; skipped_scenes?: number;
}
export interface ArchiveCoverage { generated_at: string; datasets: CoverageDataset[] }
/** What the server's archive holds and where it has gaps. Added after the first release: an older server answers 404. */
export const archiveCoverage = () => getJson<ArchiveCoverage>("/ingestion/coverage", 60000);
