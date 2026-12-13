// Flood history chat: keyword search over narratives + structured answers computed from the peak/record rows.
// No LLM. Guardrails: no prediction/current-flood claims, Bangla input gets a Bangla "English only for now" reply,
// a specific non-peak day gets "reports give peak dates only", no match explains what the reports cover.
import { getPeaks, getRecords, getStations, pdfUrlFor, type FfwcPeak, type FfwcRecord } from "./data";
import { distKm, type LngLat } from "@/lib/geo";

export type Narrative = { id: string; year: number; pdf_page: number; section: string; draft: boolean; text: string };
let _narratives: Narrative[] | null = null;
let _loading: Promise<Narrative[]> | null = null;

export function loadNarratives(): Promise<Narrative[]> {
  if (_narratives) return Promise.resolve(_narratives);
  if (_loading) return _loading;
  _loading = fetch("/data/ffwc/ffwc_narratives.json")
    .then((r) => r.json())
    .then((j) => {
      _narratives = j.passages;
      return _narratives!;
    })
    .catch((e) => {
      _loading = null;
      throw e;
    });
  return _loading;
}

// Spelling variants the reports and common usage both use for the same place.
const ALIASES: Record<string, string> = {
  barishal: "barisal",
  chattogram: "chittagong",
  cumilla: "comilla",
  bogura: "bogra",
  sunamganj: "sunamgonj",
  sirajganj: "serajgonj",
};
function norm(s: string): string {
  const l = s.toLowerCase().trim();
  return ALIASES[l] ?? l;
}

export type Citation = { year: number; pdf_page: number; draft: boolean; url: string | null };
export type ChatAnswer = { text: string; citations: Citation[] };

const BENGALI_RE = /[ঀ-৿]/;

/** Stations within radiusKm of a point, sorted nearest first. */
export function nearbyStations(point: LngLat, radiusKm = 40) {
  return getStations()
    .filter((s) => s.location)
    .map((s) => ({ station: s, km: distKm(point, [s.location!.lng, s.location!.lat]) }))
    .filter((x) => x.km <= radiusKm)
    .sort((a, b) => a.km - b.km);
}

function citeFrom(rows: { year: number; pdf_page: number; draft: boolean }[]): Citation[] {
  return rows.map((r) => ({ year: r.year, pdf_page: r.pdf_page, draft: r.draft, url: pdfUrlFor(r.year, r.pdf_page) }));
}

function findStationByName(name: string) {
  const n = norm(name);
  return getStations().find((s) => norm(s.station).includes(n) || n.includes(norm(s.station)));
}
function findRiverByName(name: string) {
  const n = norm(name);
  return getStations().filter((s) => norm(s.river).includes(n));
}

/** "crossed DL in {year}": count + list, only counting stations that have a danger level that year. */
function crossedInYear(year: number): { crossed: FfwcPeak[]; withDl: number } {
  const recs = getRecords().filter((r) => r.year === year && r.danger_level_m != null);
  const dlMap = new Map(recs.map((r) => [r.station_id, r.danger_level_m as number]));
  const peaks = getPeaks().filter((p) => p.year === year && p.peak_wl_m != null && dlMap.has(p.station_id ?? ""));
  const crossed = peaks.filter((p) => (p.peak_wl_m as number) >= (dlMap.get(p.station_id) as number));
  return { crossed, withDl: dlMap.size };
}

const YEAR_RE = /\b(20[12]\d)\b/;
const DATE_RE = /\b(20[12]\d-\d{2}-\d{2}|\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+20[12]\d)/i;

export function answerQuestion(question: string): ChatAnswer {
  const q = question.trim();
  if (BENGALI_RE.test(q)) {
    return { text: "এখন প্রশ্ন ইংরেজিতে করতে হবে। (Please ask in English for now.)", citations: [] };
  }
  const lower = q.toLowerCase();
  if (/\b(predict|forecast|will it flood|tomorrow|today|right now|currently flooding|next week)\b/.test(lower)) {
    return { text: "This tool only reports what annual reports say. Emergency: 999", citations: [] };
  }

  const yearMatch = lower.match(YEAR_RE);
  const year = yearMatch ? Number(yearMatch[1]) : undefined;

  // "which stations crossed DL in {year}" / count query
  if (year && /crossed|above danger|how many/.test(lower) && /dl|danger level|gauge/.test(lower)) {
    const { crossed, withDl } = crossedInYear(year);
    if (withDl === 0) return { text: `The ${year} report has no danger-level rows to compare against.`, citations: [] };
    const names = crossed.slice(0, 10).map((p) => `${p.station} (${p.river})`).join(", ");
    const text = `${crossed.length} of ${withDl} gauges with a danger level crossed it in ${year}${crossed.length ? `: ${names}` : "."}`;
    return { text, citations: citeFrom(crossed.length ? crossed : getRecords().filter((r) => r.year === year)) };
  }

  // station peak-in-a-year / record-high query
  const words = q.split(/\s+/).filter((w) => w.length > 2 && !YEAR_RE.test(w));
  let station = undefined as ReturnType<typeof findStationByName>;
  for (const w of words) {
    station = findStationByName(w) ?? findRiverByName(w)[0];
    if (station) break;
  }
  if (station) {
    if (/record/.test(lower) && !year) {
      const rec = getRecords().filter((r) => r.station_id === station!.station_id).sort((a, b) => b.year - a.year)[0];
      if (!rec) return { text: `No record-high row for ${station.station} in this data.`, citations: [] };
      return { text: `Record high at ${station.station} (${station.river}): ${rec.record_high_m.toFixed(2)} m on ${rec.record_high_date} (as reported in ${rec.year}).`, citations: citeFrom([rec]) };
    }
    const y = year ?? 2024;
    const peak = getPeaks().find((p) => p.station_id === station!.station_id && p.year === y);
    const rec = getRecords().find((r) => r.station_id === station!.station_id && r.year === y);
    if (!peak || peak.peak_wl_m == null) return { text: `No peak recorded for ${station.station} in ${y}.`, citations: [] };
    const dlNote = rec?.danger_level_m != null ? `, ${Math.abs(Math.round((peak.peak_wl_m - rec.danger_level_m) * 100))} cm ${peak.peak_wl_m >= rec.danger_level_m ? "above" : "below"} DL` : " (no danger level given)";
    return { text: `${station.station} (${station.river}) peaked at ${peak.peak_wl_m.toFixed(2)} m on ${peak.date} in ${y}${dlNote}.`, citations: citeFrom([peak]) };
  }

  const dateMatch = lower.match(DATE_RE);
  if (dateMatch && !getPeaks().some((p) => p.date === dateMatch[0])) {
    return { text: "Reports give peak dates only, not a daily water-level series.", citations: [] };
  }

  // Fallback: keyword search over narratives, top 3 excerpts.
  if (!_narratives) return { text: "Loading the flood reports… ask again in a moment.", citations: [] };
  const terms = words.map(norm);
  const scored = _narratives
    .map((n) => ({ n, score: terms.reduce((s, t) => s + (norm(n.text).includes(t) ? 1 : 0), 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  if (!scored.length) {
    return { text: "The annual reports cover river water levels, danger levels, record highs, rainfall and flood narratives for 2010-2025. Try naming a station, river or year.", citations: [] };
  }
  const text = scored.map((x) => (x.n.text.length > 280 ? x.n.text.slice(0, 277) + "…" : x.n.text)).join("\n\n");
  return { text, citations: citeFrom(scored.map((x) => x.n)) };
}
