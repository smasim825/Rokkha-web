// The coordinator's situation briefing. Built by fixed rules from data the app already holds:
// the shared day's district estimates and the live operations picture. No language model writes
// a fact here; an optional plain-words rewrite (assistant/explain) only receives these sentences.
// It never names or locates a person (no names, phones, notes or exact places leave this file),
// and it only SUGGESTS: nothing here assigns a team.

import type { FloodLevel } from "./levels";
import { levelFromAlert, levelFromChance } from "./levels";
import { dateText } from "./bnDate";
import { DISTRICTS_BN } from "./translations";
import { priorityWhy, staleOpsText } from "./priorityWhy";
import type { OpsPerson, OpsState } from "@/services/operations";
import type { ScenarioPrediction } from "@/services/scenario";
import type { DataStatus } from "./dataStatus";

export interface Line {
  en: string;
  bn: string;
  /** What kind of statement this is, so the screen can badge it. */
  kind: "model_estimate" | "observed" | "operations" | "missing" | "simulated" | "action";
}

export interface Brief {
  status: DataStatus | null;
  attention: Line[];
  requests: Line[];
  teams: Line[];
  missing: Line[];
  actions: Line[];
  /** At most 6 plain English sentences, for the optional plain-words rewrite. Counts and district names only. */
  facts: string[];
}

export interface BriefInput {
  status: DataStatus | null;
  today: string;
  predictions: readonly ScenarioPrediction[];
  state: OpsState | null;
  /** Unassigned this long counts as delayed (minutes). */
  delayedAfterMin?: number;
  /** Set while the live picture could not be refreshed: the time it was last received (null if unknown). */
  staleSince?: number | null;
}

const bnNum = (v: number | string) => String(v).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
const LEVEL_EN: Record<FloodLevel, string> = { danger: "Danger", get_ready: "Get ready", low: "Low risk", no_data: "No data" };
const LEVEL_BN: Record<FloodLevel, string> = { danger: "বিপদ", get_ready: "প্রস্তুত থাকুন", low: "কম ঝুঁকি", no_data: "তথ্য নেই" };

const levelOf = (p: ScenarioPrediction): FloodLevel =>
  p.status !== "predicted" ? "no_data" : p.alert_level ? levelFromAlert(p.alert_level) : levelFromChance(p.probability);

const inDistrict = (person: OpsPerson, pcode: string) => !!person.area_pcode && person.area_pcode.startsWith(pcode);

export function buildBrief(i: BriefInput): Brief {
  const delayedAfter = i.delayedAfterMin ?? 60;
  const attention: Line[] = [];
  const requests: Line[] = [];
  const teams: Line[] = [];
  const missing: Line[] = [];
  const actions: Line[] = [];
  const facts: string[] = [];

  const state = i.state;
  if (state && i.staleSince !== undefined) {
    const stale = staleOpsText(i.staleSince, false);
    missing.push({ kind: "missing", en: stale + " Requests and teams below may have changed.", bn: staleOpsText(i.staleSince, true) + " নিচের অনুরোধ ও দলের তথ্য বদলে যেতে পারে।" });
    facts.push("The live requests and teams could not be refreshed, so the counts may be out of date.");
  }
  const realPeople = state ? state.people.filter((p) => !p.demo) : [];
  const waiting = realPeople.filter((p) => !p.assignment && p.status === "available");

  // ---- areas needing attention: the model's own levels, labelled as estimates
  const risky = i.predictions
    .map((p) => ({ p, level: levelOf(p) }))
    .filter((x) => x.level === "danger" || x.level === "get_ready")
    .sort((a, b) => (b.p.probability ?? 0) - (a.p.probability ?? 0));
  for (const { p, level } of risky.slice(0, 5)) {
    const chance = p.probability != null ? `${Math.round(Math.min(p.probability, 0.95) * 100)}${p.probability > 0.95 ? "+" : ""}%` : null;
    const real = realPeople.filter((x) => inDistrict(x, p.pcode));
    const real_waiting = real.filter((x) => !x.assignment && x.status === "available").length;
    const through = p.data_through ? `, inputs through ${p.data_through}` : "";
    attention.push({
      kind: i.status === "simulated" ? "simulated" : "model_estimate",
      en: `${p.name}: ${LEVEL_EN[level]}${chance ? `, model chance ${chance}` : ""}${through}. ${real.length ? `${real.length} real request(s) here, ${real_waiting} waiting.` : "No real SOS from here yet."}`,
      bn: `${DISTRICTS_BN[p.pcode] || p.name}: ${LEVEL_BN[level]}${chance ? `, মডেলের সম্ভাবনা ${bnNum(chance)}` : ""}${p.data_through ? `, ইনপুট ${dateText(p.data_through, true)} পর্যন্ত` : ""}। ${real.length ? `এখানে ${bnNum(real.length)}টি বাস্তব অনুরোধ, ${bnNum(real_waiting)}টি অপেক্ষায়।` : "এখান থেকে এখনো কোনো বাস্তব এসওএস আসেনি।"}`,
    });
  }
  if (risky.length > 5) {
    attention.push({ kind: "model_estimate", en: `${risky.length - 5} more districts are at Get ready or Danger.`, bn: `আরও ${bnNum(risky.length - 5)}টি জেলা “প্রস্তুত থাকুন” বা “বিপদ” স্তরে।` });
  }
  if (risky.length > 0) {
    facts.push(`${risky.length} districts are at Get ready or Danger by the flood model (a model estimate, not an official warning). Highest: ${risky.slice(0, 3).map((x) => x.p.name).join(", ")}.`);
  } else if (i.predictions.length > 0) {
    attention.push({ kind: "model_estimate", en: "No district is at Get ready or Danger in the model's estimate. Low risk is not zero.", bn: "মডেলের অনুমানে কোনো জেলা “প্রস্তুত থাকুন” বা “বিপদ” স্তরে নেই। কম ঝুঁকি মানে শূন্য নয়।" });
  }

  // ---- real emergency requests
  if (!state) {
    missing.push({ kind: "missing", en: "Emergency requests and teams are not loaded, so this briefing says nothing about them.", bn: "অনুরোধ ও দলের তথ্য লোড হয়নি, তাই এই সারসংক্ষেপে সেগুলোর কথা নেই।" });
  } else {
    const critical = waiting.filter((p) => p.priority === "critical");
    const waits = waiting.map((p) => p.waiting_min).filter((v): v is number => typeof v === "number");
    const longest = waits.length ? Math.max(...waits) : null;
    const delayed = waiting.filter((p) => typeof p.waiting_min === "number" && p.waiting_min >= delayedAfter);
    requests.push({
      kind: "operations",
      en: realPeople.length === 0 ? "No real SOS requests are open." : `${realPeople.length} real request(s) are open: ${waiting.length} without a team${critical.length ? `, ${critical.length} critical` : ""}${longest != null ? `; the longest wait is ${longest} min` : ""}.`,
      bn: realPeople.length === 0 ? "কোনো বাস্তব এসওএস অনুরোধ খোলা নেই।" : `${bnNum(realPeople.length)}টি বাস্তব অনুরোধ খোলা: ${bnNum(waiting.length)}টিতে দল নেই${critical.length ? `, ${bnNum(critical.length)}টি সংকটাপন্ন` : ""}${longest != null ? `; সবচেয়ে বেশি অপেক্ষা ${bnNum(longest)} মিনিট` : ""}।`,
    });
    facts.push(realPeople.length === 0 ? "There are no open real SOS requests." : `${realPeople.length} real SOS requests are open; ${waiting.length} have no team yet, ${critical.length} of those are critical.`);
    if (delayed.length > 0) {
      requests.push({
        kind: "operations",
        en: `${delayed.length} request(s) have waited ${delayedAfter} min or more without a team.`,
        bn: `${bnNum(delayed.length)}টি অনুরোধ ${bnNum(delayedAfter)} মিনিট বা বেশি দল ছাড়া অপেক্ষায়।`,
      });
      facts.push(`${delayed.length} requests have waited ${delayedAfter} minutes or more without a team.`);
    }
    const top = [...waiting].sort((a, b) => ({ critical: 0, urgent: 1, standard: 2 })[a.priority] - ({ critical: 0, urgent: 1, standard: 2 })[b.priority] || (b.waiting_min ?? 0) - (a.waiting_min ?? 0))[0];
    if (top) {
      const area = state.areas.find((a) => a.pcode === top.area_pcode)?.name;
      const why = priorityWhy(top.priority_why, false);
      requests.push({
        kind: "operations",
        en: `Most urgent: ${top.priority}${area ? ` in ${area}` : ""}, ${top.people} people${why.length ? ` (${why.slice(0, 2).join("; ").toLowerCase()})` : ""}.`,
        bn: `সবচেয়ে জরুরি: ${top.priority === "critical" ? "সংকটাপন্ন" : top.priority === "urgent" ? "জরুরি" : "সাধারণ"}${area ? `, ${area}` : ""}, ${bnNum(top.people)} জন।`,
      });
    }

    // ---- real teams
    const real = state.teams.filter((t) => !t.demo);
    const free = real.filter((t) => t.status === "available" && !t.assignment && t.position);
    const noPosition = real.filter((t) => t.status === "available" && !t.assignment && !t.position);
    const busy = real.filter((t) => t.status !== "available" || !!t.assignment);
    teams.push({
      kind: "operations",
      en: real.length === 0 ? "No real rescue team is registered." : `${free.length} real team(s) free, ${busy.length} busy.`,
      bn: real.length === 0 ? "কোনো বাস্তব উদ্ধার দল নিবন্ধিত নেই।" : `${bnNum(free.length)}টি বাস্তব দল খালি, ${bnNum(busy.length)}টি ব্যস্ত।`,
    });
    if (noPosition.length > 0) {
      teams.push({ kind: "missing", en: `${noPosition.length} free team(s) have no base or position recorded, so they cannot be recommended.`, bn: `${bnNum(noPosition.length)}টি খালি দলের ঘাঁটি বা অবস্থান জানা নেই, তাই সুপারিশ করা যায় না।` });
    }
    facts.push(real.length === 0 ? "No real rescue team is registered." : `${free.length} real rescue teams are free and ${busy.length} are busy.`);

    // ---- suggestions (the coordinator decides)
    if (critical.length > 0 && free.length > 0) {
      actions.push({ kind: "action", en: "Open the most urgent request, read why it is critical, and review the recommended team. You make the assignment.", bn: "সবচেয়ে জরুরি অনুরোধটি খুলুন, কেন সংকটাপন্ন তা পড়ুন, আর সুপারিশ করা দল দেখুন। দায়িত্ব আপনিই দেবেন।" });
    } else if (critical.length > 0) {
      actions.push({ kind: "action", en: "Critical requests are waiting and no real team is free. Check busy teams that may finish soon, or ask other organisations for help.", bn: "সংকটাপন্ন অনুরোধ অপেক্ষায়, কিন্তু কোনো বাস্তব দল খালি নেই। শিগগির ফ্রি হবে এমন ব্যস্ত দল দেখুন বা অন্য সংস্থার সাহায্য চান।" });
    } else if (waiting.length > 0 && free.length > 0) {
      actions.push({ kind: "action", en: "Requests are waiting and teams are free. Review the recommendations in the SOS tab.", bn: "অনুরোধ অপেক্ষায় আছে আর দল খালি আছে। এসওএস ট্যাবে সুপারিশ দেখুন।" });
    }
    if (noPosition.length > 0) {
      actions.push({ kind: "action", en: "Record a base for the free teams without one, so they can be recommended.", bn: "যেসব খালি দলের ঘাঁটি নেই, তাদের ঘাঁটি যোগ করুন, তাহলে সুপারিশ করা যাবে।" });
    }
    if (state.demo_world) {
      missing.push({ kind: "simulated", en: `The demo world is on: ${state.people.filter((p) => p.demo).length} demo groups exist. They are kept out of every number above.`, bn: `ডেমো জগৎ চালু: ${bnNum(state.people.filter((p) => p.demo).length)}টি ডেমো গ্রুপ আছে। ওপরের কোনো সংখ্যায় এগুলো ধরা হয়নি।` });
    }
  }
  const watchDistrict = risky.find((x) => !realPeople.some((p) => inDistrict(p, x.p.pcode)));
  if (watchDistrict) {
    actions.push({ kind: "action", en: `Keep watching ${watchDistrict.p.name}: the model sees flood risk and no request has come from there. No request does not mean no need.`, bn: `${DISTRICTS_BN[watchDistrict.p.pcode] || watchDistrict.p.name} জেলার দিকে নজর রাখুন: মডেল বন্যার ঝুঁকি দেখছে, কিন্তু সেখান থেকে অনুরোধ আসেনি। অনুরোধ না আসা মানে প্রয়োজন নেই এমন নয়।` });
  }

  // ---- what is missing or too old
  const noEstimate = i.predictions.filter((p) => p.status !== "predicted").length;
  if (i.predictions.length === 0) missing.push({ kind: "missing", en: "No district flood estimates are loaded. This is not an all-clear.", bn: "জেলার বন্যার অনুমান লোড হয়নি। এটি নিরাপদ থাকার খবর নয়।" });
  else if (noEstimate > 0) missing.push({ kind: "missing", en: `${noEstimate} district(s) have no estimate today. They are not shown as safe.`, bn: `আজ ${bnNum(noEstimate)}টি জেলার অনুমান নেই। এগুলো নিরাপদ বলে দেখানো হয়নি।` });
  const stale = i.predictions.filter((p) => p.data_through && (Date.parse(i.today) - Date.parse(p.data_through)) / 86_400_000 > 3).length;
  if (stale > 0) missing.push({ kind: "missing", en: `${stale} district estimate(s) use inputs older than 3 days.`, bn: `${bnNum(stale)}টি জেলার অনুমানে ৩ দিনের বেশি পুরনো ইনপুট আছে।` });
  if (i.status === "simulated") missing.push({ kind: "simulated", en: "The flood levels are a simulated scenario, not today's real conditions.", bn: "বন্যার স্তরগুলো সিমুলেটেড পরিস্থিতি, আজকের বাস্তব অবস্থা নয়।" });
  if (i.status === "saved") missing.push({ kind: "missing", en: "These are saved copies: the server could not be reached.", bn: "এগুলো সংরক্ষিত কপি: সার্ভারে পৌঁছানো যায়নি।" });
  missing.push({ kind: "missing", en: "All flood information is district-level. There is no village-level prediction, and no official warning is included.", bn: "বন্যার সব তথ্য জেলা-পর্যায়ের। গ্রাম-পর্যায়ের পূর্বাভাস নেই, আর কোনো সরকারি সতর্কবার্তা এতে নেই।" });
  if (i.status === "simulated") facts.push("The flood levels come from a simulated scenario, not today's real conditions.");

  return { status: i.status, attention, requests, teams, missing, actions, facts: facts.slice(0, 6) };
}
