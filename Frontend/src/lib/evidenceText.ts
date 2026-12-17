/**
 * Plain-language wording for the district evidence panel, English and Bangla. Pure functions, so they can be tested.
 * Rules the wording keeps:
 *  - a forecast that is not stored is "no information", never "low risk";
 *  - a map of past hazard is never described as a current observation;
 *  - modelled river flow is never a gauge, and a regional river is never "the district's river";
 *  - a missing input says it is missing, never zero.
 */

import type { EvidenceForecast, EvidenceItem, EvidenceStatus, InputQuality, TrustSource } from "@/services/evidence";
import { riverLinkIsLocal } from "./riverLinkText";
import { formatDay } from "./dates";
import { toBnNum } from "./translations";

type Pair = { en: string; bn: string };
type Lang = "en" | "bn";

const pick = (p: Pair, bn: boolean) => (bn ? p.bn : p.en);
const num = (v: number | string, bn: boolean) => (bn ? toBnNum(String(v)) : String(v));
const round1 = (v: number) => Math.round(v * 10) / 10;
const pct = (v: number, bn: boolean) => `${num(Math.round(v * 100), bn)}%`;
const day = (iso: string, bn: boolean) => formatDay(iso, bn ? "bn" : "en");

export const ITEM_TITLE: Record<EvidenceItem["id"], Pair> = {
  rain: { en: "Recent rain", bn: "সাম্প্রতিক বৃষ্টি" },
  river: { en: "River flow (modelled)", bn: "নদীর প্রবাহ (মডেল)" },
  satellite: { en: "Satellite flood passes", bn: "স্যাটেলাইটের বন্যা-পর্যবেক্ষণ" },
  hazard: { en: "Historical flood hazard", bn: "ঐতিহাসিক বন্যা-ঝুঁকি" },
  rain_forecast: { en: "Rain forecast, next 72 hours", bn: "বৃষ্টির পূর্বাভাস, পরবর্তী ৭২ ঘণ্টা" },
};

/** What KIND of information this is: the label a reader needs to avoid mixing them up. */
export const KIND_LABEL: Record<EvidenceItem["kind"], Pair> = {
  observed: { en: "Observation", bn: "পর্যবেক্ষণ" },
  observed_model: { en: "Measured by model", bn: "মডেলে পরিমাপ" },
  modelled: { en: "Model estimate", bn: "মডেলের হিসাব" },
  historical_hazard: { en: "Past hazard map", bn: "অতীতের ঝুঁকি-মানচিত্র" },
  forecast: { en: "Forecast", bn: "পূর্বাভাস" },
};

export const STATUS_LABEL: Record<EvidenceStatus, Pair> = {
  available: { en: "Current", bn: "হালনাগাদ" },
  stale: { en: "Out of date", bn: "পুরোনো" },
  missing: { en: "Not available", bn: "পাওয়া যায়নি" },
  static: { en: "Fixed map", bn: "স্থির মানচিত্র" },
  unknown: { en: "Age unknown", bn: "বয়স অজানা" },
};

export const STATUS_TONE: Record<EvidenceStatus, string> = {
  available: "bg-rk-success-soft text-rk-success",
  stale: "bg-rk-warning-soft text-rk-warning",
  unknown: "bg-rk-warning-soft text-rk-warning",
  missing: "bg-rk-secondary text-rk-muted",
  static: "bg-rk-secondary text-rk-forest",
};

export const SOURCE_STATUS: Record<TrustSource["status"], Pair> = {
  fresh: { en: "Current", bn: "হালনাগাদ" },
  stale: { en: "Out of date", bn: "পুরোনো" },
  missing: { en: "Nothing stored", bn: "কিছু সংরক্ষিত নেই" },
  static: { en: "Fixed", bn: "স্থির" },
};

export const SOURCE_NAME: Record<string, Pair> = {
  era5_rain: { en: "Historical rain (ERA5)", bn: "ঐতিহাসিক বৃষ্টি (ERA5)" },
  gfs_recent_rain: { en: "Recent rain (GFS)", bn: "সাম্প্রতিক বৃষ্টি (GFS)" },
  glofas_river: { en: "River flow (GloFAS)", bn: "নদীর প্রবাহ (GloFAS)" },
  gfs_rain_forecast: { en: "Rain forecast (GFS)", bn: "বৃষ্টির পূর্বাভাস (GFS)" },
  sentinel1_flood_passes: { en: "Satellite passes (Sentinel-1)", bn: "স্যাটেলাইট পাস (Sentinel-1)" },
  jrc_flood_hazard: { en: "Flood hazard map (JRC)", bn: "বন্যা-ঝুঁকির মানচিত্র (JRC)" },
};

export const NOTE_TEXT: Record<string, Pair> = {
  rain_not_through_yesterday: { en: "Rain was not stored up to yesterday.", bn: "গতকাল পর্যন্ত বৃষ্টির তথ্য সংরক্ষিত ছিল না।" },
  rain_partly_from_gfs_analysis: { en: "The newest rain days come from a weather-model analysis.", bn: "সবচেয়ে নতুন দিনের বৃষ্টি আবহাওয়া-মডেলের বিশ্লেষণ থেকে নেওয়া।" },
  river_flow_missing: { en: "No river flow was available.", bn: "নদীর প্রবাহের তথ্য ছিল না।" },
  river_flow_not_through_yesterday: { en: "River flow was older than yesterday.", bn: "নদীর প্রবাহের তথ্য গতকালের চেয়ে পুরোনো ছিল।" },
  no_recent_satellite_pass: { en: "No recent satellite pass.", bn: "সাম্প্রতিক কোনো স্যাটেলাইট পাস নেই।" },
};

export const noteText = (code: string, bn: boolean) => (NOTE_TEXT[code] ? pick(NOTE_TEXT[code], bn) : code);

/** The forecast, said without hiding that it may be missing. */
export function forecastLine(f: EvidenceForecast, bn: boolean): string {
  if (f.status === "unavailable")
    return bn ? "এই দিনের কোনো পূর্বাভাস সংরক্ষিত নেই। এটি কম ঝুঁকি বোঝায় না; কিছুই বলা যাচ্ছে না।" : "No forecast is stored for this day. That does not mean low risk: nothing can be said.";
  if (f.status === "unsupported")
    return bn ? "এই জেলার জন্য মডেলের পূর্বাভাস নেই (স্যাটেলাইটে যাচাই করা যায় না)। এটি কম ঝুঁকি বোঝায় না।" : "The model does not forecast this district (satellites cannot check it). That does not mean low risk.";
  if (f.status === "inputs_missing")
    return bn ? "প্রয়োজনীয় বৃষ্টির তথ্য সংরক্ষিত না থাকায় পূর্বাভাস তৈরি হয়নি। এটি কম ঝুঁকি বোঝায় না।" : "No forecast was made because the rain it needs is not stored. That does not mean low risk.";
  const chance = f.probability == null ? null : f.probability > 0.95 ? (bn ? "৯৫%-এর বেশি" : "more than 95%") : pct(f.probability, bn);
  return bn
    ? `মডেলের অনুমান: এই জেলায় স্যাটেলাইটের ছবিতে অস্বাভাবিক বন্যা দেখা যাওয়ার সম্ভাবনা ${chance}। জেলাভিত্তিক অনুমান, সরকারি সতর্কতা নয়।`
    : `The model puts the chance that a satellite pass sees unusual flooding in this district at ${chance}. A district-level estimate, not an official warning.`;
}

const rainSentence = (f: EvidenceItem["facts"], bn: boolean) => {
  const g = (k: string) => (typeof f[k] === "number" ? round1(f[k] as number) : null);
  const parts: string[] = [];
  const add = (k: string, en: string, b: string) => { const v = g(k); if (v !== null) parts.push(bn ? `${b} ${num(v, bn)} মিমি` : `${en} ${v} mm`); };
  add("rain_1d_mm", "1 day", "১ দিনে"); add("rain_3d_mm", "3 days", "৩ দিনে"); add("rain_7d_mm", "7 days", "৭ দিনে"); add("rain_30d_mm", "30 days", "৩০ দিনে");
  return parts.join(" · ");
};

/** The one line under an item's title: its main facts, in words. Missing says missing. */
export function itemSummary(item: EvidenceItem, bn: boolean): string {
  const f = item.facts;
  if (item.status === "missing") {
    return item.id === "rain_forecast"
      ? bn ? "এই দিনকে কভার করে এমন কোনো বৃষ্টির পূর্বাভাস সংরক্ষিত নেই।" : "No stored rain forecast covers this day."
      : bn ? "এই দিনের আগের কোনো তথ্য সংরক্ষিত নেই। এর মানে এই নয় যে মান শূন্য।" : "Nothing is stored for the days before this one. That does not mean the value is zero.";
  }
  switch (item.id) {
    case "rain": return rainSentence(f, bn) || (bn ? "বৃষ্টির তথ্য আছে।" : "Rain data is stored.");
    case "river": {
      const flow = f.discharge_m3s as number | null;
      const ratio = f.versus_30d_mean as number | null;
      if (flow == null) return bn ? "নদীর প্রবাহের তথ্য ছিল না।" : "No river flow was available.";
      const base = bn ? `মডেলের হিসাবে প্রবাহ প্রায় ${num(Math.round(flow), bn)} ঘনমিটার/সেকেন্ড` : `Modelled flow about ${Math.round(flow)} m³/s`;
      return ratio == null ? base : bn ? `${base}, ৩০ দিনের গড়ের ${num(round1(ratio), bn)} গুণ।` : `${base}, ${round1(ratio)}× its 30-day average.`;
    }
    case "satellite": {
      const share = f.flooded_share as number | null;
      const seen = f.observed_share as number | null;
      if (share == null) return bn ? "পাসের তথ্য আছে।" : "A pass is stored.";
      const age = item.freshness?.age_days_at_target;
      const when = item.observed_at ? day(item.observed_at, bn) : "";
      const ago = typeof age === "number" ? ` (${before(age, bn)})` : "";
      return bn
        ? `সর্বশেষ পাস ${when}${ago}: দৃশ্যমান ভূমির ${pct(share, bn)}-এ অস্বাভাবিক পানি; পাস জেলার ${seen == null ? "" : pct(seen, bn) + " "}দেখতে পেয়েছে।`
        : `Latest pass ${when}${ago}: unusual water on ${pct(share, bn)} of the visible land; the pass saw ${seen == null ? "part" : pct(seen, bn)} of the district.`;
    }
    case "hazard": {
      const a = f.inside_10yr_zone as number | null, b = f.inside_100yr_zone as number | null;
      if (a == null || b == null) return "";
      return bn ? `জেলার ${pct(a, bn)} ১০ বছরের এবং ${pct(b, bn)} ১০০ বছরের মডেল-করা বন্যা-অঞ্চলের ভেতরে। এটি আজকের অবস্থা নয়।` : `${pct(a, bn)} of the district lies in the modelled 10-year flood zone and ${pct(b, bn)} in the 100-year zone. This is not today's situation.`;
    }
    case "rain_forecast": {
      const t = f.total_mm as number | null, h = f.hours_covered as number;
      if (t == null) return bn ? "পূর্বাভাসের মান নেই।" : "The forecast has no value.";
      return bn ? `পরবর্তী ৭২ ঘণ্টায় প্রায় ${num(round1(t), bn)} মিমি (${num(h, bn)} ঘণ্টার তথ্য)। এটি পূর্বাভাস, পর্যবেক্ষণ নয়।` : `About ${round1(t)} mm in the next 72 hours (${h} hours of data). A forecast, not an observation.`;
    }
  }
}

/** What a reader must keep in mind for this item (written here in both languages; the server's English is in technical details). */
export function itemLimits(item: EvidenceItem, bn: boolean): string[] {
  const out: string[] = [];
  const t = (en: string, b: string) => out.push(bn ? b : en);
  switch (item.id) {
    case "rain":
      t("One point for the whole district, not an area average.", "পুরো জেলার জন্য একটি বিন্দু, এলাকার গড় নয়।");
      t("Rain from reanalysis and weather models, not a rain-gauge reading.", "পুনর্বিশ্লেষণ ও আবহাওয়া-মডেলের বৃষ্টি, বৃষ্টিমাপক যন্ত্রের রিডিং নয়।");
      if (item.technical.used_in_forecast === false) t("No forecast is stored for this day, so this is the latest stored rain only.", "এই দিনের কোনো পূর্বাভাস নেই, তাই এটি শুধু সর্বশেষ সংরক্ষিত বৃষ্টি।");
      if (item.freshness && item.freshness.age_recorded === false) t("The age of this rain was not recorded when the forecast was issued.", "পূর্বাভাস প্রকাশের সময় এই বৃষ্টির তথ্যের বয়স নথিভুক্ত হয়নি।");
      if (typeof item.freshness?.days_from_gfs_analysis === "number" && item.freshness.days_from_gfs_analysis > 0)
        t(`${item.freshness.days_from_gfs_analysis} recent days come from a weather-model analysis, not the reanalysis the model learned from.`, `${num(item.freshness.days_from_gfs_analysis, true)}টি সাম্প্রতিক দিন আবহাওয়া-মডেলের বিশ্লেষণ থেকে, যে পুনর্বিশ্লেষণ থেকে মডেল শিখেছে তা থেকে নয়।`);
      break;
    case "river": {
      const local = riverLinkIsLocal(item.technical.link ?? null);
      t("Modelled flow at a river grid cell. It is not a gauge reading, and no BWDB or FFWC reading is used.", "নদীর গ্রিড-ঘরের মডেল প্রবাহ। এটি গেজ রিডিং নয়, এবং BWDB বা FFWC-র কোনো রিডিং ব্যবহৃত হয়নি।");
      if (!local) t("This is a regional river, not a verified local reading for this district.", "এটি একটি আঞ্চলিক নদী; এই জেলার জন্য যাচাই-করা স্থানীয় রিডিং নয়।");
      if (item.status === "stale") t("The flow data is older than yesterday.", "প্রবাহের তথ্য গতকালের চেয়ে পুরোনো।");
      break;
    }
    case "satellite":
      t("A pass happens every few days and can miss a short flood.", "পাস কয়েক দিন পরপর হয়, তাই স্বল্পস্থায়ী বন্যা বাদ পড়তে পারে।");
      t("Radar largely cannot see water between buildings, so city waterlogging is missed.", "রাডার দালানের মাঝের পানি প্রায় দেখতে পায় না, তাই শহরের জলাবদ্ধতা ধরা পড়ে না।");
      t("A district with no recent pass is unobserved, not dry.", "সাম্প্রতিক পাস নেই এমন জেলা অপর্যবেক্ষিত, শুকনো নয়।");
      if (item.status === "stale") t("This pass is old, so it says little about now.", "এই পাসটি পুরোনো, তাই বর্তমান অবস্থা সম্পর্কে এটি সামান্যই বলে।");
      break;
    case "hazard":
      t("A fixed map of where floods could occur. It does not say flooding is happening now.", "বন্যা কোথায় হতে পারে তার স্থির মানচিত্র; এখন বন্যা হচ্ছে কি না তা বলে না।");
      t("Modelled hazard, not an observation.", "মডেল-করা ঝুঁকি, পর্যবেক্ষণ নয়।");
      break;
    case "rain_forecast":
      t("A forecast, never an observation.", "এটি পূর্বাভাস, কখনও পর্যবেক্ষণ নয়।");
      t("Shown beside the flood forecast, but not an input to it.", "বন্যার পূর্বাভাসের পাশে দেখানো হয়, কিন্তু তার ইনপুট নয়।");
      if (item.status === "stale") t("This forecast is more than a day and a half old.", "এই পূর্বাভাস দেড় দিনের চেয়ে পুরোনো।");
      break;
  }
  return out;
}

/** Where the evidence applies: the district's own point, the whole district, or a regional river. */
export function relevanceText(item: EvidenceItem, bn: boolean): string {
  if (item.id === "river") return riverLinkIsLocal(item.technical.link ?? null) ? (bn ? "স্থানীয় নদী" : "Local river") : (bn ? "আঞ্চলিক নদী, স্থানীয় রিডিং নয়" : "Regional river, not a local reading");
  return item.relevance === "district-wide" ? (bn ? "পুরো জেলা" : "Whole district") : (bn ? "জেলার বৃষ্টি-বিন্দু" : "District rain point");
}

export function trustSummary(r: { can_forecast: boolean; reduced_inputs: string[]; problems: string[] }, bn: boolean): string {
  if (!r.can_forecast) return bn ? "সংরক্ষিত বৃষ্টির তথ্য থেকে আজকের পূর্বাভাস তৈরি করা যাবে না।" : "A forecast for today cannot be built from the stored rain.";
  return r.reduced_inputs.length
    ? bn ? "পূর্বাভাস তৈরি করা যায়, তবে কিছু ইনপুট কম নির্ভরযোগ্য বা অনুপস্থিত।" : "A forecast can be built, but some inputs are out of date or missing."
    : bn ? "পূর্বাভাস তৈরি করা যায়; সব ইনপুট হালনাগাদ।" : "A forecast can be built; all inputs are current.";
}

export const ageText = (age: number | null, bn: boolean) =>
  age == null ? "" : age === 0 ? (bn ? "আজ" : "today") : bn ? `${num(age, bn)} দিন আগে` : `${age} day${age === 1 ? "" : "s"} old`;

/** "1 day before" / "3 days before" for a pass relative to the forecast day. */
const before = (n: number, bn: boolean) => (bn ? `${num(n, bn)} দিন আগে` : `${n} day${n === 1 ? "" : "s"} before`);

/** The trust summary describes the data stored TODAY. For another forecast day it must say so. */
export const trustAsOf = (todayIso: string, forecastDay: string, bn: boolean): string | null =>
  todayIso === forecastDay ? null
    : bn ? `এটি আজকের (${formatDay(todayIso, "bn")}) সংরক্ষিত তথ্যের অবস্থা, এই পূর্বাভাসের দিনের নয়। এই পূর্বাভাস যে তথ্য থেকে তৈরি তা ওপরে দেওয়া আছে।`
    : `This is the state of the data stored today (${formatDay(todayIso, "en")}), not on the forecast day. The inputs this forecast was made from are listed above.`;

export const qualityNotes = (q: InputQuality | null | undefined) => q?.notes ?? [];
export type { Lang };
