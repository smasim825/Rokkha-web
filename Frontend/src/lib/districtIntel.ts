// The coordinator's district briefing, built only from what the app already holds: the shared day's
// prediction, satellite pass and rain forecast for the district, plus the live operations picture.
// Nothing is estimated here. Every value is either copied from a source (with its date) or is null
// and shows up in `missing`. Pure functions: unit tested.

import { levelFromAlert, levelFromChance, type FloodLevel } from "./levels";
import type { Facilities, ScenarioPrediction } from "@/services/scenario";
import type { OpsArea, OpsPerson, OpsTeam } from "@/services/operations";
import type { RainForecastRow, SatelliteLatest } from "@/components/map/mapLayers";

export type EvidenceKind = "model_estimate" | "model_input" | "observed" | "weather_forecast";

export interface Evidence {
  id: "chance" | "rain" | "river" | "satellite" | "rain_forecast";
  kind: EvidenceKind;
  /** The value as plain text, or null when the source does not have it. */
  value: string | null;
  /** The date the value belongs to (YYYY-MM-DD), when the source gives one. */
  date: string | null;
  /** Older than the stated limit: shown, but not to be read as today's condition. */
  stale: boolean;
}

export interface DistrictOps {
  /** REAL SOS requests placed in this district. Demo-world groups are counted apart and never added in. */
  real: { total: number; waiting: number; waitingPeople: number; assigned: number; criticalWaiting: number; longestWaitMin: number | null };
  demoGroups: number;
  teamsOnSite: string[];
  teamsComing: string[];
}

export interface DistrictIntel {
  pcode: string;
  level: FloodLevel;
  chance: number | null;
  /** From the model's own reason when it could not predict. */
  noForecastReason: string | null;
  evidence: Evidence[];
  /** Plain statements of what is not available or too old. Always ends with the geographic limit. */
  missing: { en: string; bn: string }[];
  ops: DistrictOps;
  shelters: { count: number; atRisk: number } | null;
  next: { en: string; bn: string; action?: "sos" | "teams" }[];
}

export interface IntelInput {
  pcode: string;
  /** The scenario's / server's today (YYYY-MM-DD): staleness is measured against it, not the browser clock. */
  today: string;
  prediction: ScenarioPrediction | null | undefined;
  satellite: SatelliteLatest | null | undefined;
  rain: RainForecastRow | null | undefined;
  facilities: Facilities | null | undefined;
  people: readonly OpsPerson[];
  areas: readonly OpsArea[];
  teams: readonly OpsTeam[];
}

const STALE_MODEL_DAYS = 3;
const STALE_SATELLITE_DAYS = 14;
const STALE_RAIN_FORECAST_DAYS = 2;

const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000);
export const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);

const mm = (v: number | null | undefined) => (v == null ? null : `${Math.round(v)} mm`);

export function buildDistrictIntel(i: IntelInput): DistrictIntel {
  const p = i.prediction ?? null;
  const predicted = p?.status === "predicted";
  const f = predicted ? p?.features ?? null : null;
  const chance = predicted ? p?.probability ?? null : null;
  const level: FloodLevel = predicted ? (p?.alert_level ? levelFromAlert(p.alert_level) : levelFromChance(chance)) : "no_data";

  const modelDate = p?.data_through ?? null;
  const modelStale = !!modelDate && daysBetween(modelDate, i.today) > STALE_MODEL_DAYS;
  const rain3 = f && (f.rain_1d != null || f.rain_3d != null || f.rain_7d != null);
  const obs = i.satellite?.observation ?? null;

  const evidence: Evidence[] = [
    { id: "chance", kind: "model_estimate", value: chance == null ? null : `${Math.round(Math.min(chance, 0.95) * 100)}${chance > 0.95 ? "+" : ""}%`, date: p?.target_date ?? null, stale: modelStale },
    { id: "rain", kind: "model_input", value: rain3 ? [mm(f?.rain_1d), mm(f?.rain_3d), mm(f?.rain_7d)].map((x) => x ?? "—").join(" · ") : null, date: modelDate, stale: modelStale },
    { id: "river", kind: "model_input", value: f?.river_vs_30d_mean != null ? `×${Number(f.river_vs_30d_mean).toFixed(2)}` : null, date: modelDate, stale: modelStale },
    { id: "satellite", kind: "observed", value: obs ? `${obs.flooded_share * 100 < 10 ? (obs.flooded_share * 100).toFixed(1) : Math.round(obs.flooded_share * 100)}%` : null, date: obs?.date ?? null, stale: !!obs && i.satellite?.days_ago != null && i.satellite.days_ago > STALE_SATELLITE_DAYS },
    { id: "rain_forecast", kind: "weather_forecast", value: mm(i.rain?.total_mm), date: i.rain?.window_start?.slice(0, 10) ?? null, stale: !!i.rain?.window_start && daysBetween(i.rain.window_start, i.today) > STALE_RAIN_FORECAST_DAYS },
  ];

  const missing: DistrictIntel["missing"] = [];
  if (!predicted) {
    missing.push({
      en: `No flood estimate for this district${p?.reason ? ` (${p.reason})` : ""}. This is not "safe": it means the model could not give a number.`,
      bn: `এই জেলার জন্য বন্যার অনুমান নেই${p?.reason ? ` (${p.reason})` : ""}। এর মানে “নিরাপদ” নয়: মডেল কোনো সংখ্যা দিতে পারেনি।`,
    });
  } else {
    if (!rain3) missing.push({ en: "Recent rain totals are not available.", bn: "সাম্প্রতিক বৃষ্টির হিসাব পাওয়া যায়নি।" });
    if (f?.river_vs_30d_mean == null) missing.push({ en: "River flow is not available for this district.", bn: "এই জেলার নদী-প্রবাহের তথ্য পাওয়া যায়নি।" });
  }
  if (modelStale) missing.push({ en: `The model inputs are ${daysBetween(modelDate!, i.today)} days old.`, bn: `মডেলের ইনপুট ${daysBetween(modelDate!, i.today)} দিনের পুরনো।` });
  if (i.satellite && !i.satellite.observable) missing.push({ en: "Radar cannot see this district (hills, forest or city), so there is no satellite flood observation.", bn: "রাডারে এই জেলা দেখা যায় না (পাহাড়, বন বা শহর), তাই স্যাটেলাইটের বন্যা-পর্যবেক্ষণ নেই।" });
  else if (!obs) missing.push({ en: "No recent satellite pass over this district.", bn: "সম্প্রতি এই জেলার ওপর স্যাটেলাইটের ছবি নেই।" });
  else if (evidence[3].stale) missing.push({ en: `The last satellite pass is ${i.satellite!.days_ago} days old.`, bn: `সর্বশেষ স্যাটেলাইট ছবি ${i.satellite!.days_ago} দিনের পুরনো।` });
  if (i.rain?.total_mm == null) missing.push({ en: "No rain forecast for the next 72 hours.", bn: "পরের ৭২ ঘণ্টার বৃষ্টির পূর্বাভাস নেই।" });
  missing.push({
    en: "All of this is district-level. There is no upazila, union or village flood data, so it says nothing certain about one village or household.",
    bn: "সবই জেলা-পর্যায়ের তথ্য। উপজেলা, ইউনিয়ন বা গ্রামের বন্যার তথ্য নেই, তাই কোনো একটি গ্রাম বা পরিবার সম্পর্কে নিশ্চিত কিছু বলা যায় না।",
  });

  const inDistrict = (code: string | null | undefined) => !!code && code.startsWith(i.pcode);
  const sos = i.people.filter((x) => !x.demo && inDistrict(x.area_pcode));
  const waiting = sos.filter((x) => !x.assignment && x.status === "available");
  const waits = waiting.map((x) => x.waiting_min).filter((v): v is number => typeof v === "number");
  const realAreas = i.areas.filter((a) => !a.demo && (a.district_pcode || a.pcode.slice(0, 6)) === i.pcode);
  const teamNames = (ids: string[]) => {
    const wanted = new Set(ids);
    return i.teams.filter((t) => !t.demo && wanted.has(t.id)).map((t) => t.name);
  };
  const ops: DistrictOps = {
    real: {
      total: sos.length,
      waiting: waiting.length,
      // The same headcount the map chip shows for this district (people nobody is helping yet).
      waitingPeople: waiting.reduce((t, x) => t + (x.people || 1), 0),
      assigned: sos.filter((x) => !!x.assignment).length,
      criticalWaiting: waiting.filter((x) => x.priority === "critical").length,
      longestWaitMin: waits.length ? Math.max(...waits) : null,
    },
    demoGroups: i.people.filter((x) => x.demo && inDistrict(x.area_pcode)).length,
    teamsOnSite: teamNames(realAreas.flatMap((a) => a.teams_on_site)),
    teamsComing: teamNames(realAreas.flatMap((a) => a.teams_coming)),
  };

  const next: DistrictIntel["next"] = [];
  if (ops.real.waiting > 0) {
    next.push({
      en: `${ops.real.waiting} real request${ops.real.waiting === 1 ? " is" : "s are"} waiting here${ops.real.criticalWaiting ? `, ${ops.real.criticalWaiting} critical` : ""}. Open them and assign a team.`,
      bn: `এখানে ${ops.real.waiting}টি বাস্তব অনুরোধ অপেক্ষায়${ops.real.criticalWaiting ? `, ${ops.real.criticalWaiting}টি সংকটাপন্ন` : ""}। খুলে একটি দলকে দায়িত্ব দিন।`,
      action: "sos",
    });
  }
  if (ops.real.waiting > 0 && ops.teamsOnSite.length + ops.teamsComing.length === 0) {
    next.push({ en: "No real team is on site or on the way. Check which teams are free.", bn: "কোনো বাস্তব দল এখানে নেই বা পথে নেই। কোন দল খালি দেখুন।", action: "teams" });
  }
  if (level === "danger" || level === "get_ready") {
    if (ops.real.total === 0) next.push({ en: "The model says flooding is possible, and no real SOS has arrived from here. Watch this district; a missing request does not mean no one needs help.", bn: "মডেল বলছে বন্যা হতে পারে, কিন্তু এখান থেকে কোনো বাস্তব এসওএস আসেনি। জেলাটির দিকে নজর রাখুন; অনুরোধ না আসার মানে কারও সাহায্য লাগছে না এমন নয়।" });
  }
  if (!predicted) next.push({ en: "No estimate for this district: check the official flood bulletin (FFWC) before deciding.", bn: "এই জেলার অনুমান নেই: সিদ্ধান্তের আগে সরকারি বন্যা বুলেটিন (এফএফডব্লিউসি) দেখুন।" });
  if (next.length === 0) next.push({ en: "Nothing needs action here right now. The numbers above are the latest the system has.", bn: "এখন এখানে কোনো পদক্ষেপ দরকার নেই। ওপরের সংখ্যাগুলোই সিস্টেমের সর্বশেষ তথ্য।" });

  return {
    pcode: i.pcode,
    level,
    chance,
    noForecastReason: predicted ? null : p?.reason ?? null,
    evidence,
    missing,
    ops,
    shelters: i.facilities ? { count: i.facilities.shelters, atRisk: i.facilities.at_risk } : null,
    next,
  };
}
