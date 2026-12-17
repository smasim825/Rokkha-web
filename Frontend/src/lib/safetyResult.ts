/**
 * The Check Safety result: one plain statement about a district, derived ONLY from the district-evidence record the Alerts page
 * also reads (GET /evidence/districts/{pcode}). It adds no risk calculation of its own and cannot contradict the alert.
 *
 * Rules (tested in tests/unit/safetyResult.spec.ts):
 *  - "no significant risk detected" is never "safe": it is only said when a forecast exists, is a current alert-decision day and the
 *    data behind it is complete; when data is missing or old the result is "uncertain", and with no forecast it is "cannot_say".
 *  - A satellite pass that saw flood water is shown even when the forecast is low.
 *  - Missing is never low. Every result names its source and how old it is.
 */

import type { DistrictEvidence } from "@/services/evidence";

type Pair = { en: string; bn: string };

export type SafetyKind = "danger" | "get_ready" | "observed_flooding" | "forecast_not_current" | "no_significant_risk" | "uncertain" | "cannot_say";

export interface SafetyResult {
  kind: SafetyKind;
  /** What the forecast and satellite said, never more. */
  basis: ("forecast" | "satellite")[];
  /** Why the result is uncertain or cannot be given: codes the page words in plain language. */
  doubts: ("no_forecast" | "outside_season" | "day_over" | "inputs_missing" | "data_old" | "reduced_inputs" | "satellite_old" | "satellite_none")[];
  satellite: { seen: boolean; date: string | null; ageDays: number | null } | null;
}

export function safetyResult(e: DistrictEvidence): SafetyResult {
  const f = e.forecast;
  const a = e.alert;
  const sat = e.evidence.find((i) => i.id === "satellite");
  const satFacts = sat && sat.status !== "missing" ? sat.facts : null;
  const satellite = sat
    ? {
        seen: !!satFacts && satFacts.counted_as_flooded === true && sat.status === "available",
        date: sat.observed_at ? sat.observed_at.slice(0, 10) : null,
        ageDays: typeof sat.freshness?.age_days_at_target === "number" ? (sat.freshness.age_days_at_target as number) : null,
      }
    : null;

  const doubts: SafetyResult["doubts"] = [];
  const basis: SafetyResult["basis"] = [];

  if (f.status !== "available" || f.level == null) {
    doubts.push(f.status === "inputs_missing" ? "inputs_missing" : "no_forecast");
  } else {
    basis.push("forecast");
  }
  if (!e.alert.day.in_tested_season) doubts.push("outside_season");
  if (e.alert.day.expired) doubts.push("day_over");
  if (!e.data_trust.readiness.can_forecast || e.data_trust.readiness.problems.length > 0) doubts.push("data_old");
  if (e.data_trust.readiness.reduced_inputs.length > 0 || (f.input_quality?.notes.length ?? 0) > 0) doubts.push("reduced_inputs");
  if (!satellite || sat?.status === "missing") doubts.push("satellite_none");
  else if (sat?.status === "stale") doubts.push("satellite_old");
  if (satellite && sat && sat.status !== "missing") basis.push("satellite");

  const out = (kind: SafetyKind): SafetyResult => ({ kind, basis, doubts, satellite });

  const level = f.level;
  if (a.status === "active" && level === "alert") return out("danger");
  if (a.status === "active" && level === "watch") return out("get_ready");
  if (satellite?.seen) return out("observed_flooding");
  if (level === "alert" || level === "watch") return out("forecast_not_current"); // withheld or expired: shown for information only
  if (f.status !== "available" || level == null || doubts.includes("outside_season") || doubts.includes("day_over")) return out("cannot_say");

  // A low forecast on a current day. Reassurance needs complete, recent data.
  const complete = !doubts.some((d) => d === "data_old" || d === "reduced_inputs" || d === "satellite_old" || d === "satellite_none");
  return out(complete ? "no_significant_risk" : "uncertain");
}

export const HEADLINE: Record<SafetyKind, Pair> = {
  danger: { en: "High chance of flooding here", bn: "এখানে বন্যার উচ্চ সম্ভাবনা" },
  get_ready: { en: "Get ready: flooding is possible here", bn: "প্রস্তুত থাকুন: এখানে বন্যা হতে পারে" },
  observed_flooding: { en: "A satellite pass saw flood water in this district", bn: "স্যাটেলাইটের একটি পাসে এই জেলায় বন্যার পানি দেখা গেছে" },
  forecast_not_current: { en: "A forecast exists, but it is not a current alert", bn: "পূর্বাভাস আছে, কিন্তু এটি চলমান সতর্কতা নয়" },
  no_significant_risk: { en: "No significant risk detected by the information Rokkha has", bn: "রক্ষার কাছে থাকা তথ্যে উল্লেখযোগ্য ঝুঁকি দেখা যায়নি" },
  uncertain: { en: "No significant risk detected, but some information is missing or old", bn: "উল্লেখযোগ্য ঝুঁকি দেখা যায়নি, তবে কিছু তথ্য নেই বা পুরনো" },
  cannot_say: { en: "Rokkha cannot say for this day", bn: "এই দিনের জন্য রক্ষা কিছু বলতে পারছে না" },
};

/** The sentence under the headline. It always says what the result is not. */
export const MEANING: Record<SafetyKind, Pair> = {
  danger: { en: "The model sees a high chance that a satellite pass would observe unusual flooding in this district. It is a district-level estimate, not a prediction for your street.", bn: "মডেল মনে করছে এই জেলায় স্যাটেলাইট অস্বাভাবিক বন্যা দেখার সম্ভাবনা বেশি। এটি জেলা-স্তরের অনুমান, আপনার রাস্তার জন্য নয়।" },
  get_ready: { en: "The model sees a raised chance of flooding in this district. It is a district-level estimate, not a prediction for your street.", bn: "মডেল এই জেলায় বন্যার বাড়তি সম্ভাবনা দেখছে। এটি জেলা-স্তরের অনুমান, আপনার রাস্তার জন্য নয়।" },
  observed_flooding: { en: "This was seen by radar on the date shown. The forecast itself is low, so check the evidence and local conditions.", bn: "দেখানো তারিখে রাডারে এটি দেখা গেছে। পূর্বাভাস নিজে কম, তাই প্রমাণ ও স্থানীয় অবস্থা যাচাই করুন।" },
  forecast_not_current: { en: "The model has an estimate, but it is outside the months it was tested on or the day is over, so Rokkha does not publish it as a current alert.", bn: "মডেলের একটি অনুমান আছে, কিন্তু তা পরীক্ষিত মাসের বাইরে বা দিনটি শেষ, তাই রক্ষা এটিকে চলমান সতর্কতা হিসেবে প্রকাশ করে না।" },
  no_significant_risk: { en: "This does not mean the place is verified safe. The forecast is district-wide and cannot see a blocked drain, a broken embankment or water between buildings.", bn: "এর মানে এই নয় যে জায়গাটি নিরাপদ বলে যাচাই হয়েছে। পূর্বাভাস পুরো জেলার জন্য; বন্ধ নালা, ভাঙা বাঁধ বা ভবনের মাঝের পানি এটি দেখতে পায় না।" },
  uncertain: { en: "Low is not the same as safe, and here the evidence is incomplete. Follow local conditions and official bulletins.", bn: "কম মানে নিরাপদ নয়, আর এখানে প্রমাণ অসম্পূর্ণ। স্থানীয় অবস্থা ও সরকারি বুলেটিন অনুসরণ করুন।" },
  cannot_say: { en: "That is missing information, not low risk. Follow official bulletins and local conditions.", bn: "এটি তথ্যের অভাব, কম ঝুঁকি নয়। সরকারি বুলেটিন ও স্থানীয় অবস্থা অনুসরণ করুন।" },
};

export const DOUBT: Record<SafetyResult["doubts"][number], Pair> = {
  no_forecast: { en: "No forecast is stored for this district and day.", bn: "এই জেলা ও দিনের জন্য কোনো পূর্বাভাস সংরক্ষিত নেই।" },
  inputs_missing: { en: "The forecast could not be made because some input data was missing.", bn: "কিছু ইনপুট তথ্য না থাকায় পূর্বাভাস তৈরি করা যায়নি।" },
  outside_season: { en: "This day is outside the months (April to November) the model was tested on.", bn: "এই দিনটি মডেল যে মাসগুলোতে (এপ্রিল থেকে নভেম্বর) পরীক্ষিত তার বাইরে।" },
  day_over: { en: "This day is over.", bn: "এই দিন শেষ।" },
  data_old: { en: "Some of the data feeding the forecast is old or failed to update.", bn: "পূর্বাভাসের কিছু তথ্য পুরনো বা হালনাগাদ হয়নি।" },
  reduced_inputs: { en: "The forecast was made with reduced inputs.", bn: "পূর্বাভাস কম ইনপুট দিয়ে তৈরি হয়েছে।" },
  satellite_old: { en: "The latest satellite pass is old.", bn: "সর্বশেষ স্যাটেলাইট পাস পুরনো।" },
  satellite_none: { en: "There is no recent satellite pass for this district. Unobserved is not the same as dry.", bn: "এই জেলার সাম্প্রতিক কোনো স্যাটেলাইট পাস নেই। না দেখা মানে শুকনো নয়।" },
};

/** Practical steps by result. They are general guidance, not instructions for a specific building or road. */
/** The picture shown next to an action (the words always carry the meaning). */
export type ActionIcon = "bag" | "route" | "call" | "water" | "evidence" | "bulletin";
export type Action = Pair & { icon: ActionIcon };

export const ACTIONS: Record<SafetyKind, Action[]> = {
  danger: [
    { en: "Move valuables, documents and medicines to a high place and charge your phone.", bn: "দামি জিনিস, কাগজপত্র ও ওষুধ উঁচু জায়গায় রাখুন এবং ফোন চার্জ দিন।", icon: "bag" },
    { en: "Know where you would go if you must leave, and agree on it with your family.", bn: "ছাড়তে হলে কোথায় যাবেন তা ঠিক করুন এবং পরিবারের সঙ্গে একমত হন।", icon: "route" },
    { en: "Follow local announcements and official bulletins. If anyone is in danger call 999.", bn: "স্থানীয় ঘোষণা ও সরকারি বুলেটিন অনুসরণ করুন। কেউ বিপদে থাকলে ৯৯৯-এ ফোন করুন।", icon: "call" },
  ],
  get_ready: [
    { en: "Prepare: charge your phone, store clean water and keep documents together in a bag.", bn: "প্রস্তুত থাকুন: ফোন চার্জ দিন, পরিষ্কার পানি জমান, কাগজপত্র একটি ব্যাগে রাখুন।", icon: "bag" },
    { en: "Watch the water near you and follow official bulletins today.", bn: "আপনার কাছের পানির স্তর দেখুন এবং আজ সরকারি বুলেটিন অনুসরণ করুন।", icon: "water" },
  ],
  observed_flooding: [
    { en: "Check the evidence below and what you can see around you.", bn: "নিচের প্রমাণ এবং আপনার আশপাশে যা দেখছেন তা যাচাই করুন।", icon: "evidence" },
    { en: "Follow official bulletins. If anyone is in danger call 999.", bn: "সরকারি বুলেটিন অনুসরণ করুন। কেউ বিপদে থাকলে ৯৯৯-এ ফোন করুন।", icon: "call" },
  ],
  forecast_not_current: [{ en: "Do not rely on this as an alert. Follow official bulletins from the Flood Forecasting and Warning Centre (FFWC).", bn: "এটিকে সতর্কতা হিসেবে নির্ভর করবেন না। বন্যা পূর্বাভাস ও সতর্কীকরণ কেন্দ্রের (এফএফডব্লিউসি) সরকারি বুলেটিন অনুসরণ করুন।", icon: "bulletin" }],
  no_significant_risk: [{ en: "Stay aware of local conditions. If the water near you rises, do not wait for an alert.", bn: "স্থানীয় অবস্থার দিকে নজর রাখুন। কাছের পানি বাড়লে সতর্কতার অপেক্ষা করবেন না।", icon: "water" }],
  uncertain: [{ en: "Check the official FFWC bulletin and local conditions before deciding. If the water near you rises, do not wait for an alert.", bn: "সিদ্ধান্তের আগে এফএফডব্লিউসির সরকারি বুলেটিন ও স্থানীয় অবস্থা দেখুন। কাছের পানি বাড়লে সতর্কতার অপেক্ষা করবেন না।", icon: "bulletin" }],
  cannot_say: [{ en: "Check the official FFWC bulletin and local conditions. If anyone is in danger call 999.", bn: "এফএফডব্লিউসির সরকারি বুলেটিন ও স্থানীয় অবস্থা দেখুন। কেউ বিপদে থাকলে ৯৯৯-এ ফোন করুন।", icon: "bulletin" }],
};

/** Tone classes: only a result that needs action is coloured as a warning; the low results are calm and never green-for-safe. */
export const TONE: Record<SafetyKind, { band: string; chip: string }> = {
  danger: { band: "border-rk-danger-accent bg-rk-danger-soft", chip: "bg-rk-risk-alert text-white" },
  get_ready: { band: "border-rk-warning-accent bg-rk-warning-soft", chip: "bg-rk-risk-watch text-rk-forest" },
  observed_flooding: { band: "border-rk-warning-accent bg-rk-warning-soft", chip: "bg-rk-risk-watch text-rk-forest" },
  forecast_not_current: { band: "border-rk-line bg-rk-page", chip: "bg-rk-secondary text-rk-clay-text" },
  no_significant_risk: { band: "border-rk-line bg-rk-page", chip: "bg-rk-secondary text-rk-forest" },
  uncertain: { band: "border-rk-warning-accent bg-rk-warning-soft", chip: "bg-rk-secondary text-rk-clay-text" },
  cannot_say: { band: "border-rk-line bg-rk-page", chip: "bg-rk-secondary text-rk-muted" },
};
