/**
 * What an alert's lifecycle means, in plain words, English and Bangla. Pure functions so they can be tested.
 * Rules: a withheld or expired alert is never called active; "official: false" is always said; a reason code the
 * page does not know is shown as-is rather than dropped.
 */

import type { AlertEvent, StoredAlert, StoredAlertList } from "@/services/alerts";

type Pair = { en: string; bn: string };

export const NOT_OFFICIAL: Pair = {
  en: "Rokkha model signal — not an official government warning.",
  bn: "রক্ষা মডেলের সংকেত — সরকারি সতর্কতা নয়।",
};

export const NOT_PUBLISHED_SEASON: Pair = {
  en: "Not published: outside the model's tested season.",
  bn: "প্রকাশিত নয়: মডেল যে মৌসুমে পরীক্ষিত তার বাইরে।",
};

export const REASON: Record<string, Pair> = {
  outside_tested_season: NOT_PUBLISHED_SEASON,
  expired: { en: "This forecast day is over, so it is no longer a current alert.", bn: "এই পূর্বাভাসের দিন শেষ, তাই এটি আর চলমান সতর্কতা নয়।" },
  no_prediction: { en: "The model made no estimate for this district.", bn: "এই জেলার জন্য মডেল কোনো অনুমান করেনি।" },
};

export const CAVEAT: Record<string, Pair> = {
  recent_rain_from_gfs_analysis: {
    en: "Rain for the latest days comes from a weather-model analysis, not the reanalysis the model learned from.",
    bn: "সাম্প্রতিক দিনের বৃষ্টি আবহাওয়া-মডেলের বিশ্লেষণ থেকে নেওয়া, যে পুনর্বিশ্লেষণ থেকে মডেল শিখেছে তা থেকে নয়।",
  },
};

export const STATUS_WORD: Record<"active" | "withheld" | "expired", Pair> = {
  active: { en: "Active", bn: "চলমান" },
  withheld: { en: "Not published", bn: "প্রকাশিত নয়" },
  expired: { en: "Expired", bn: "মেয়াদ শেষ" },
};

export const EVENT_WORD: Record<AlertEvent["change"], Pair> = {
  created: { en: "Raised", bn: "জারি হয়েছে" },
  escalated: { en: "Raised higher", bn: "আরও বাড়ানো হয়েছে" },
  de_escalated: { en: "Lowered", bn: "কমানো হয়েছে" },
  resolved: { en: "Cleared", bn: "প্রত্যাহার" },
};

/** The model's own level word for a stored level. */
export const levelName = (level: string | null): Pair =>
  level === "alert" ? { en: "Danger", bn: "বিপদ" } : level === "watch" ? { en: "Get ready", bn: "প্রস্তুত থাকুন" } : { en: "Low risk", bn: "কম ঝুঁকি" };

export const reasonText = (code: string, bn: boolean) => (REASON[code] ? REASON[code][bn ? "bn" : "en"] : code);

/** One sentence per history event, from real fields only. */
export function eventSentence(e: AlertEvent, bn: boolean): string {
  const to = levelName(e.to_level)[bn ? "bn" : "en"];
  const from = levelName(e.from_level)[bn ? "bn" : "en"];
  switch (e.change) {
    case "created": return bn ? `${e.name}: ${to} স্তরে পৌঁছেছে।` : `${e.name} reached ${to}.`;
    case "escalated": return bn ? `${e.name}: ${from} থেকে ${to}-এ উঠেছে।` : `${e.name} rose from ${from} to ${to}.`;
    case "de_escalated": return bn ? `${e.name}: ${from} থেকে ${to}-এ নেমেছে।` : `${e.name} fell from ${from} to ${to}.`;
    default: return bn ? `${e.name}: ${from} স্তর আর নেই।` : `${e.name} is no longer at ${from}.`;
  }
}

export type DayState =
  | { kind: "withheld_day" }          // outside the tested season: nothing for this day may be published
  | { kind: "past_day" }              // in season but the day is over: shown for the record
  | { kind: "no_alerts" }             // forecasts exist, no district reached Get ready
  | { kind: "alerts" };

/** The page's one headline state for a loaded day. Season beats everything: out of season nothing is "published". */
export function dayState(list: StoredAlertList): DayState {
  if (list.day && !list.day.in_tested_season) return { kind: "withheld_day" };
  if (list.day?.expired) return { kind: "past_day" };
  return list.count === 0 ? { kind: "no_alerts" } : { kind: "alerts" };
}

/** Whole hours since `iso`, or null when it cannot be read. */
export function hoursSince(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.floor((now - t) / 3_600_000);
}

/** A forecast for a day that is not over, issued more than a day ago, may be out of date. */
export const STALE_AFTER_HOURS = 24;
export function isStale(list: StoredAlertList, now: number): boolean {
  if (list.day?.expired) return false;
  const h = hoursSince(list.issued_at, now);
  return h !== null && h > STALE_AFTER_HOURS;
}
