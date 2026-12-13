// FFWC annual-report data: peaks, danger/record levels, station list. Loaded lazily, cached in module scope.
// See public/data/ffwc/README_DATA.md for the rules this must follow (no invented numbers, danger level is per-year, etc).

export type FfwcPeak = { year: number; station_id: string; station: string; river: string; peak_wl_m: number | null; date: string | null; pdf_page: number; draft: boolean; flag?: string | null };
export type FfwcRecord = {
  year: number; station_id: string | null; station: string; river: string;
  danger_level_m: number | null; record_high_m: number; record_high_date: string;
  new_record_this_year?: { value_m: number; date: string } | null; pdf_page: number; draft: boolean;
};
export type FfwcStationLoc = { lat: number; lng: number; quality: string; source: string; district: string };
export type FfwcStation = { station_id: string; station: string; river: string; basin: string; years_reported: number[]; location: FfwcStationLoc | null };

export type FfwcMeta = { credit: string; source_urls: Record<string, string>; draft_years: number[] };

let _peaks: FfwcPeak[] | null = null;
let _records: FfwcRecord[] | null = null;
let _stations: FfwcStation[] | null = null;
let _meta: FfwcMeta | null = null;
let _loadPromise: Promise<void> | null = null;

export const FFWC_CREDIT = "Source: FFWC, BWDB, Annual Flood Reports 2010-2025 · processed by Rokkha · not an official FFWC product";

export function loadFfwcData(): Promise<void> {
  if (_loadPromise) return _loadPromise;
  _loadPromise = Promise.all([
    fetch("/data/ffwc/ffwc_station_peaks.json").then((r) => r.json()),
    fetch("/data/ffwc/ffwc_station_records.json").then((r) => r.json()),
    fetch("/data/ffwc/ffwc_stations.json").then((r) => r.json()),
  ]).then(([p, r, s]) => {
    _peaks = p.rows;
    _records = r.rows;
    _stations = s.stations;
    _meta = p._meta;
  }).catch((e) => {
    _loadPromise = null;
    throw e;
  });
  return _loadPromise;
}

export function getPeaks(): FfwcPeak[] { return _peaks ?? []; }
export function getRecords(): FfwcRecord[] { return _records ?? []; }
export function getStations(): FfwcStation[] { return _stations ?? []; }
export function getMeta(): FfwcMeta | null { return _meta; }

export function recordFor(stationId: string, year: number): FfwcRecord | undefined {
  return getRecords().find((r) => r.station_id === stationId && r.year === year);
}
export function peakFor(stationId: string, year: number): FfwcPeak | undefined {
  return getPeaks().find((p) => p.station_id === stationId && p.year === year);
}
export function peaksForStation(stationId: string): FfwcPeak[] {
  return getPeaks().filter((p) => p.station_id === stationId).sort((a, b) => a.year - b.year);
}
export function stationYears(stationId: string): number[] {
  return Array.from(new Set(getPeaks().filter((p) => p.station_id === stationId).map((p) => p.year))).sort();
}

export type FfwcStatus = "above1" | "above" | "below50" | "below" | "nodl" | "nopeak";

/** Status of a station's peak for a year, comparing only against that same year's danger level (never another year's). */
export function statusFor(stationId: string, year: number): { status: FfwcStatus; peak?: FfwcPeak; rec?: FfwcRecord; diffCm?: number } {
  const peak = peakFor(stationId, year);
  const rec = recordFor(stationId, year);
  if (!peak || peak.peak_wl_m == null || peak.date == null) return { status: "nopeak", peak, rec };
  if (!rec || rec.danger_level_m == null) return { status: "nodl", peak, rec };
  const diffCm = Math.round((peak.peak_wl_m - rec.danger_level_m) * 100);
  if (diffCm >= 100) return { status: "above1", peak, rec, diffCm };
  if (diffCm > 0) return { status: "above", peak, rec, diffCm };
  if (diffCm > -50) return { status: "below50", peak, rec, diffCm };
  return { status: "below", peak, rec, diffCm };
}

export const STATUS_COLOR: Record<FfwcStatus, string> = {
  above1: "#8B1E1E",
  above: "#D9603A",
  below50: "#D9A32B",
  below: "#2E7D52",
  nodl: "#8A8578",
  nopeak: "#FFFFFF",
};

export function statusLabel(status: FfwcStatus, bn: boolean): string {
  const m: Record<FfwcStatus, [string, string]> = {
    above1: ["1 m+ above danger level", "বিপদসীমার ১ মি.+ উপরে"],
    above: ["Above danger level", "বিপদসীমার উপরে"],
    below50: ["Within 50 cm below", "বিপদসীমার ৫০ সে.মি.-এর মধ্যে"],
    below: ["Below danger level", "বিপদসীমার নিচে"],
    nodl: ["No danger level given", "বিপদসীমা দেওয়া নেই"],
    nopeak: ["No peak recorded", "কোনো শীর্ষস্তর নেই"],
  };
  return bn ? m[status][1] : m[status][0];
}

export function statusText(stationId: string, year: number, bn: boolean): string {
  const { status, peak, diffCm } = statusFor(stationId, year);
  if (status === "nopeak") return bn ? "এই বছরের কোনো শীর্ষস্তর রেকর্ড নেই।" : "No peak recorded for this year.";
  const dateStr = peak?.date ?? "";
  const wl = peak?.peak_wl_m?.toFixed(2) ?? "?";
  if (status === "nodl") return bn ? `${wl} মি. (${dateStr}) — বিপদসীমা দেওয়া নেই` : `${wl} m on ${dateStr} — no danger level given`;
  const cm = Math.abs(diffCm ?? 0);
  const rel = (diffCm ?? 0) >= 0 ? (bn ? "উপরে" : "above DL") : (bn ? "নিচে" : "below DL");
  return bn ? `${wl} মি. (${dateStr}), বিপদসীমার ${cm} সে.মি. ${rel}` : `${wl} m on ${dateStr}, ${cm} cm ${rel}`;
}

export function pdfUrlFor(year: number, page: number): string | null {
  const meta = getMeta();
  const url = meta?.source_urls[String(year)];
  return url ? `${url}#page=${page}` : null;
}
