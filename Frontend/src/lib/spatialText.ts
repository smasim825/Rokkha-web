/**
 * Plain-words labels and number formats for the spatial-evidence views (English and Bangla). Pure, so it can be unit-tested.
 * Rules kept here: a missing number is "—", never 0; a static fact is always called static; a modelled river number is never
 * called a gauge reading; the advisory alternative is never described as something the forecast uses.
 */

import type { EvidenceStrength } from "@/services/spatialEvidence";
import { toBnNum } from "./translations";

export type Pair = { en: string; bn: string };

export const STRENGTH_LABEL: Record<EvidenceStrength, Pair> = {
  strong: { en: "Strong link", bn: "জোরালো সংযোগ" },
  moderate: { en: "Moderate link", bn: "মাঝারি সংযোগ" },
  weak: { en: "Weak link", bn: "দুর্বল সংযোগ" },
  none: { en: "No link", bn: "সংযোগ নেই" },
};

export const STRENGTH_TONE: Record<EvidenceStrength, string> = {
  strong: "bg-rk-success-soft text-rk-success",
  moderate: "bg-rk-secondary text-rk-forest",
  weak: "bg-rk-warning-soft text-rk-warning",
  none: "bg-rk-secondary text-rk-muted",
};

export const STRENGTH_MEANING: Record<EvidenceStrength, Pair> = {
  strong: { en: "The river point is on or close to this district's river system, with a large shared sub-basin.", bn: "নদী-বিন্দুটি এই জেলার নদী-ব্যবস্থার ওপর বা কাছে, এবং উপ-অববাহিকার বড় অংশ একই।" },
  moderate: { en: "Connected by the river network, but farther away or with a smaller shared sub-basin.", bn: "নদী-নেটওয়ার্কে যুক্ত, তবে দূরে বা উপ-অববাহিকার অংশ ছোট।" },
  weak: { en: "Connected on paper, but far away or with very little shared sub-basin. Treat as background only.", bn: "কাগজে-কলমে যুক্ত, কিন্তু দূরে বা উপ-অববাহিকার অংশ খুব কম। শুধু প্রেক্ষাপট হিসেবে দেখুন।" },
  none: { en: "No river-network connection was found.", bn: "নদী-নেটওয়ার্কে কোনো সংযোগ পাওয়া যায়নি।" },
};

/** The evidence kinds, in the order the legend shows them. */
export const KIND_ORDER = [
  "local_river_evidence", "regional_river_context", "modelled_river_discharge", "physical_gauge",
  "satellite_observation", "historical_exposure", "static_hazard", "spatial_rain",
] as const;

export const KIND_LABEL: Record<string, Pair> = {
  local_river_evidence: { en: "Local river (modelled)", bn: "স্থানীয় নদী (মডেল)" },
  regional_river_context: { en: "Regional river context", bn: "আঞ্চলিক নদী-প্রেক্ষাপট" },
  modelled_river_discharge: { en: "Modelled river flow", bn: "মডেল-করা নদী-প্রবাহ" },
  physical_gauge: { en: "Physical gauge", bn: "প্রকৃত গেজ" },
  satellite_observation: { en: "Satellite observation", bn: "স্যাটেলাইট পর্যবেক্ষণ" },
  historical_exposure: { en: "Past flooding seen", bn: "অতীতে দেখা বন্যা" },
  static_hazard: { en: "Modelled flood zone", bn: "মডেল-করা বন্যা-অঞ্চল" },
  spatial_rain: { en: "Area rain (one cell)", bn: "এলাকার বৃষ্টি (একটি ঘর)" },
  static_susceptibility: { en: "Static geography", bn: "স্থির ভূগোল" },
};

export const KIND_MEANING: Record<string, Pair> = {
  local_river_evidence: { en: "Modelled flow at a point on a river that crosses the district.", bn: "জেলার ওপর দিয়ে যাওয়া নদীর একটি বিন্দুতে মডেল-করা প্রবাহ।" },
  regional_river_context: { en: "Modelled flow at a connected or nearby point. Not a local reading.", bn: "যুক্ত বা কাছের বিন্দুতে মডেল-করা প্রবাহ। স্থানীয় মাপ নয়।" },
  modelled_river_discharge: { en: "Copernicus GloFAS model output. Every river flow number in Rokkha is this; none is a gauge reading.", bn: "কোপারনিকাস গ্লোফাস মডেলের ফল। রক্ষার প্রতিটি নদী-প্রবাহের সংখ্যা এটাই; কোনোটিই গেজ রিডিং নয়।" },
  physical_gauge: { en: "A real water-level gauge (FFWC/BWDB). None can be placed in a district yet.", bn: "প্রকৃত পানি-স্তরের গেজ (এফএফডব্লিউসি/বিডব্লিউডিবি)। এখনও কোনোটিকে জেলায় বসানো যায়নি।" },
  satellite_observation: { en: "A current Sentinel-1 flood pass over the district.", bn: "জেলার ওপর সাম্প্রতিক সেন্টিনেল-১ বন্যার পাস।" },
  historical_exposure: { en: "Flood water seen in ten past satellite analyses. Static.", bn: "অতীতের দশটি স্যাটেলাইট বিশ্লেষণে দেখা বন্যার পানি। স্থির।" },
  static_hazard: { en: "Modelled flood zones (JRC). Static; never a current flood.", bn: "মডেল-করা বন্যা-অঞ্চল (জেআরসি)। স্থির; কখনোই বর্তমান বন্যা নয়।" },
  spatial_rain: { en: "ERA5 rain at one grid cell per district, with how much of the district that cell covers.", bn: "জেলাপ্রতি একটি গ্রিড-ঘরের ইআরএ৫ বৃষ্টি, সেই ঘর জেলার কতটা ঢাকে সহ।" },
};

export const dash = "—";

export const num = (v: number | null | undefined, bn: boolean, digits = 0): string =>
  v == null || !Number.isFinite(v) ? dash : bn ? toBnNum(v.toFixed(digits)) : v.toFixed(digits);

export const pct = (v: number | null | undefined, bn: boolean, digits = 0): string =>
  v == null || !Number.isFinite(v) ? dash : `${num(v * 100, bn, digits)}${bn ? "%" : " %"}`;

export const km = (v: number | null | undefined, bn: boolean): string =>
  v == null || !Number.isFinite(v) ? dash : `${num(v, bn)} ${bn ? "কিমি" : "km"}`;

export const metres = (v: number | null | undefined, bn: boolean, digits = 0): string =>
  v == null || !Number.isFinite(v) ? dash : `${num(v, bn, digits)} ${bn ? "মি" : "m"}`;

export const mm = (v: number | null | undefined, bn: boolean, digits = 1): string =>
  v == null || !Number.isFinite(v) ? dash : `${num(v, bn, digits)} ${bn ? "মিমি" : "mm"}`;

/** How much of the district the one rain cell covers, as a sentence that says it is partial when it is. */
export function rainCoverageSentence(share: number | null, cells: number | null, bn: boolean): string {
  if (share == null || cells == null) return bn ? "জেলার বৃষ্টি-ঘরের তথ্য তৈরি হয়নি।" : "The rain-cell coverage has not been built for this district.";
  const p = pct(share, bn);
  const c = num(cells, bn);
  return bn
    ? `জেলার বৃষ্টি একটি ঘর থেকে নেওয়া হয়, যা জেলার প্রায় ${p} ঢাকে। জেলাটি মোট ${c}টি ঘরে ছড়ানো।`
    : `District rain is read from one grid cell that covers about ${p} of the district. The district spreads over ${c} cells.`;
}

/** Order for sorting the river class column: best evidence first. */
export const CLASS_RANK: Record<string, number> = { verified_local: 0, verified_catchment: 1, nearby_unverified: 2, not_local: 3, unavailable: 4 };
export const STRENGTH_RANK: Record<string, number> = { strong: 0, moderate: 1, weak: 2, none: 3 };
