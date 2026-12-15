/**
 * Where a risk number comes from, and what it means. One place, so the map, Home, Warnings, the district
 * report and My Location all say the same thing.
 *
 * Rules: simulated and saved data are never called live; a missing value is never a zero; a freshness time
 * is only shown when the server really sent one.
 */

import { toBnNum } from "./translations";

export type DataStatus = "simulated" | "saved" | "model";

export const STATUS: Record<DataStatus, { en: string; bn: string; whyEn: string; whyBn: string }> = {
  simulated: {
    en: "Simulated scenario",
    bn: "সিমুলেটেড পরিস্থিতি",
    whyEn: "The server is running a simulated monsoon week. These levels are not real conditions.",
    whyBn: "সার্ভারে একটি সিমুলেটেড বর্ষা-সপ্তাহ চলছে। এই স্তরগুলো বাস্তব অবস্থা নয়।",
  },
  saved: {
    en: "Saved copy · not live",
    bn: "সংরক্ষিত কপি · লাইভ নয়",
    whyEn: "The server could not be reached, so a saved copy is shown with its dates moved to today.",
    whyBn: "সার্ভারে পৌঁছানো যায়নি, তাই একটি সংরক্ষিত কপি আজকের তারিখে সরিয়ে দেখানো হচ্ছে।",
  },
  model: {
    en: "Model forecast",
    bn: "মডেলের পূর্বাভাস",
    whyEn: "The Rokkha model's stored forecast, made from the inputs shown.",
    whyBn: "দেখানো তথ্য থেকে তৈরি রক্ষা মডেলের সংরক্ষিত পূর্বাভাস।",
  },
};

export const STATUS_TONE: Record<DataStatus, string> = {
  simulated: "bg-rk-warning-soft text-rk-warning",
  saved: "bg-rk-secondary text-rk-clay-text",
  model: "bg-rk-brand-soft text-rk-brand-strong",
};

interface WeekLike {
  simulated: boolean;
  saved?: boolean;
  issued_at?: string | null;
  saved_issued_at?: string | null;
}

/** Saved copy beats simulated (the saved copy is itself a simulated week); null while nothing has loaded. */
export function dataStatusOf(week: WeekLike | null | undefined): DataStatus | null {
  if (!week) return null;
  return week.saved ? "saved" : week.simulated ? "simulated" : "model";
}

const bnIf = (bn: boolean, v: string | number) => (bn ? toBnNum(v) : String(v));

/** "81%", or "more than 95%": the model is not that sure of anything. Never a made-up number for null. */
export function chanceText(p: number | null | undefined, bn: boolean): string | null {
  if (p === null || p === undefined || Number.isNaN(p)) return null;
  if (p > 0.95) return bn ? "৯৫% এর বেশি" : "more than 95%";
  return `${bnIf(bn, Math.round(p * 100))}%`;
}

/**
 * What the number means: the chance that a Sentinel-1 satellite pass sees unusual flooding in the district
 * on that day. `place` is already written for the language ("Sylhet", "this district"; Bangla with its
 * ending: "সিলেট জেলায়", "এই জেলায়"). `date` is already formatted.
 */
export function chanceSentence(opts: { chance: string; place: string; date: string; bn: boolean }): string {
  const { chance, place, date, bn } = opts;
  return bn
    ? `মডেলের অনুমান: ${date} তারিখে ${place} স্যাটেলাইটের ছবিতে অস্বাভাবিক বন্যা দেখা যাওয়ার সম্ভাবনা ${chance}।`
    : `The model puts the chance that a satellite pass will observe unusual flooding in ${place} on ${date} at ${chance}.`;
}

/** The limits of the number, in one sentence. */
export function scopeNote(bn: boolean): string {
  return bn
    ? "স্যাটেলাইটে অস্বাভাবিক বন্যার পানি দেখা যাবে কি না, তার জেলা-ভিত্তিক অনুমান। কোনো বাড়ি বা রাস্তার জন্য নয়, সঠিক শুরুর সময় নয়, আগাম সতর্কতার নিশ্চয়তাও নয়, আর সরকারি সতর্কবার্তাও নয়।"
    : "District-level estimate of whether a satellite pass would see unusual flood water. Not for a house or road, not an exact start time, not a guarantee of early warning, and not an official warning.";
}

const dhaka = (iso: string, bn: boolean) =>
  bnIf(bn, new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }));
const day = (iso: string, bn: boolean) =>
  bnIf(bn, new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }));
const shortDay = (iso: string, bn: boolean) =>
  bnIf(bn, new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }));

/**
 * When the picture was made. Live and simulated weeks show the server's issue time and the model's input date.
 * The saved copy's own times were moved to today, so they are never shown: only the date it was really issued.
 */
export function freshnessText(week: WeekLike | null | undefined, dataThrough: string | null | undefined, bn: boolean): string {
  if (!week) return bn ? "লোড হচ্ছে…" : "Loading…";
  if (week.saved) {
    const when = week.saved_issued_at ? day(week.saved_issued_at, bn) : "—";
    return bn
      ? `${week.simulated ? "সিমুলেটেড পরিস্থিতির " : ""}সংরক্ষিত কপি, প্রকাশ ${when}; তারিখ আজকের দিনে সরানো। সার্ভারে পৌঁছানো যায়নি।`
      : `Saved copy${week.simulated ? " of a simulated scenario" : ""}, issued ${when}; dates moved to today. The server could not be reached.`;
  }
  const issued = week.issued_at ? dhaka(week.issued_at, bn) : bn ? "জানা নেই" : "not available";
  const through = dataThrough ? shortDay(dataThrough, bn) : bn ? "পাওয়া যায়নি" : "not available";
  return bn
    ? `প্রকাশ ${issued} (বাংলাদেশ সময়) · তথ্য পর্যন্ত ${through}`
    : `Issued ${issued} (Bangladesh time) · inputs through ${through}`;
}
