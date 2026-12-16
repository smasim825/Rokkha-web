"use client";

// Milestone 03 experiment: a forecast WITHOUT satellite persistence, compared with the production model on the same rows.
// Every number comes from GET /predictions/model/review (experimental_candidate), written by
// Backend/scripts/forecasting/m03_no_persistence.py. It is labelled experimental everywhere: it makes no forecast and no alert.

import React from "react";
import { Check, FlaskConical, ShieldAlert, X } from "lucide-react";
import type { ExpModelKey, ExpPeriodKey, ExperimentalCandidate as Exp } from "../../services/modelReview";
import { toBnNum } from "../../lib/translations";

type T = (en: string, bn: string) => string;

const MODELS: { key: ExpModelKey; en: string; bn: string }[] = [
  { key: "A production (delivered)", en: "Production model (in use)", bn: "চালু মডেল (ব্যবহৃত)" },
  { key: "B candidate (no satellite persistence)", en: "Candidate without satellite history", bn: "স্যাটেলাইট-ইতিহাস ছাড়া প্রার্থী মডেল" },
  { key: "C rain-only", en: "Rain only", bn: "শুধু বৃষ্টি" },
  { key: "D persistence", en: "“Same as last pass”", bn: "“আগের পাসের মতোই”" },
  { key: "E climatology", en: "Usual rate for the month", bn: "মাসের স্বাভাবিক হার" },
];
const PERIODS: { key: ExpPeriodKey; en: string; bn: string }[] = [
  { key: "validation_2022", en: "2022", bn: "২০২২" },
  { key: "test_2023_2024", en: "2023–24", bn: "২০২৩–২৪" },
  { key: "check_2025", en: "2025", bn: "২০২৫" },
];
const SUBSETS: { key: "clear_flood" | "borderline_flood" | "onset_flood" | "continuing_flood" | "first_seen_flood"; en: string; bn: string }[] = [
  { key: "clear_flood", en: "Clear floods (15% or more of the land)", bn: "স্পষ্ট বন্যা (ভূমির ১৫% বা বেশি)" },
  { key: "borderline_flood", en: "Borderline floods (10–15%)", bn: "সীমারেখার বন্যা (১০–১৫%)" },
  { key: "onset_flood", en: "Onset: the pass before was dry", bn: "শুরুর দিন: আগের পাসে পানি ছিল না" },
  { key: "continuing_flood", en: "Continuing: the pass before was flooded", bn: "চলমান: আগের পাসেও বন্যা ছিল" },
  { key: "first_seen_flood", en: "No pass in the 30 days before", bn: "আগের ৩০ দিনে কোনো পাস নেই" },
];
const CRITERIA: Record<string, { en: string; bn: string }> = {
  "1_skill": { en: "Ranks floods better than production on 2022, beyond chance", bn: "২০২২-এ চালু মডেলের চেয়ে ভালোভাবে বন্যা চিহ্নিত করে, কাকতালীয়ের বাইরে" },
  "2_probability_quality": { en: "Probabilities at least as accurate (Brier)", bn: "সম্ভাবনা অন্তত সমান নির্ভুল (ব্রায়ার)" },
  "3_operating_cost": { en: "No more than 10% extra false alarms at the Get ready line", bn: "“প্রস্তুত থাকুন” রেখায় ১০%-এর বেশি অতিরিক্ত ভুল সতর্কতা নয়" },
  "4_spatial": { en: "Holds up in a division it never saw", bn: "অদেখা বিভাগেও টিকে থাকে" },
};
const FAMILY: Record<string, { en: string; bn: string }> = {
  rain: { en: "Rain", bn: "বৃষ্টি" }, river: { en: "River flow (modelled)", bn: "নদীর প্রবাহ (মডেল)" }, static: { en: "Geography", bn: "ভূগোল" },
  spatial: { en: "Rain around and upstream", bn: "আশপাশের ও উজানের বৃষ্টি" }, calendar: { en: "Month", bn: "মাস" },
};

function PrCurve({ exp, tr }: { exp: Exp; tr: T }) {
  const m = exp.periods.test_2023_2024.models;
  const a = m["A production (delivered)"].pr_curve ?? [];
  const b = m["B candidate (no satellite persistence)"].pr_curve ?? [];
  if (a.length < 2 || b.length < 2) return null;
  const W = 280, H = 180, pad = 28;
  const pt = (p: { recall: number; precision: number }) => `${pad + p.recall * (W - pad - 8)},${H - pad - p.precision * (H - pad - 8)}`;
  return (
    <figure className="mt-5">
      <h4 className="text-[15px] font-extrabold text-rk-forest">{tr("Catching more floods costs precision (2023–24)", "বেশি বন্যা ধরতে নির্ভুলতা কমে (২০২৩–২৪)")}</h4>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-sm" role="img" aria-label={tr("Precision against recall, 2023–24, for the production model and the candidate", "২০২৩–২৪-এ চালু মডেল ও প্রার্থী মডেলের নির্ভুলতা বনাম ধরা-পড়ার হার")}>
        <line x1={pad} y1={H - pad} x2={W - 8} y2={H - pad} stroke="currentColor" className="text-rk-line" />
        <line x1={pad} y1={8} x2={pad} y2={H - pad} stroke="currentColor" className="text-rk-line" />
        <polyline fill="none" strokeWidth="2.5" points={a.map(pt).join(" ")} className="stroke-rk-forest" />
        <polyline fill="none" strokeWidth="2.5" strokeDasharray="5 4" points={b.map(pt).join(" ")} className="stroke-rk-warning" />
        <text x={W / 2} y={H - 6} textAnchor="middle" className="fill-rk-muted text-[10px]">{tr("share of floods caught", "ধরা পড়া বন্যার অংশ")}</text>
        <text x={10} y={H / 2} transform={`rotate(-90 10 ${H / 2})`} textAnchor="middle" className="fill-rk-muted text-[10px]">{tr("share of flags that were floods", "সতর্কতার কত অংশ সত্যি বন্যা")}</text>
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 text-[12px] text-rk-muted">
        <span><span className="mr-1 inline-block h-0.5 w-5 bg-rk-forest align-middle" />{tr("Production", "চালু মডেল")}</span>
        <span><span className="mr-1 inline-block h-0.5 w-5 border-t-2 border-dashed border-rk-warning align-middle" />{tr("Candidate (experimental)", "প্রার্থী (পরীক্ষামূলক)")}</span>
      </figcaption>
    </figure>
  );
}

export function ExperimentalCandidate({ exp, tr, bn }: { exp: Exp; tr: T; bn: boolean }) {
  const d = (v: string | number) => (bn ? toBnNum(String(v)) : String(v));
  const f2 = (v: number | null | undefined) => (v == null ? "—" : d(v.toFixed(2)));
  const pct = (v: number | null | undefined) => (v == null ? "—" : d(`${Math.round(v * 100)}%`));
  const lang = bn ? "bn" : "en";
  const A = "A production (delivered)" as const, B = "B candidate (no satellite persistence)" as const;
  const t = exp.periods.test_2023_2024, c25 = exp.periods.check_2025;
  const lodo = exp.leave_one_division_out.evaluated_on_2022_criterion;
  const cell = "px-2 py-1.5 text-right tabular-nums";
  const head = "px-2 py-1.5 text-right font-bold text-rk-forest";

  return (
    <section aria-labelledby="rk-m03" className="mt-8 rounded-2xl border-2 border-dashed border-rk-warning-accent bg-white p-5 md:p-6" data-testid="experimental-candidate">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="rk-m03" className="flex items-center gap-2 text-[20px] font-extrabold text-rk-forest">
          <FlaskConical className="h-5 w-5 text-rk-warning" aria-hidden="true" />
          {tr("Experiment: forecasting without satellite history", "পরীক্ষা: স্যাটেলাইট-ইতিহাস ছাড়া পূর্বাভাস")}
        </h3>
        <span className="rounded-full bg-rk-warning-soft px-2.5 py-0.5 text-[12px] font-bold text-rk-warning" data-testid="experimental-badge">
          {tr("Experimental: not used for forecasts or alerts", "পরীক্ষামূলক: পূর্বাভাস বা সতর্কতায় ব্যবহৃত নয়")}
        </span>
      </div>
      <p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-rk-ink">
        {tr(
          "The model in use leans heavily on recent satellite passes: if a district was flooded a few days ago, it is likely flooded today. That helps to follow a flood, but not to see one coming. We built a separate model from rain, modelled river flow and geography only, with the three satellite-history inputs removed, and compared both on exactly the same days.",
          "চালু মডেল সাম্প্রতিক স্যাটেলাইট পাসের ওপর অনেক নির্ভর করে: কয়েক দিন আগে জেলায় বন্যা থাকলে আজও সম্ভবত আছে। এতে চলমান বন্যা অনুসরণ করা যায়, কিন্তু আসন্ন বন্যা আগে দেখা যায় না। তাই শুধু বৃষ্টি, মডেলের নদী-প্রবাহ ও ভূগোল দিয়ে আলাদা একটি মডেল বানিয়েছি, স্যাটেলাইট-ইতিহাসের তিনটি ইনপুট বাদ দিয়ে, এবং দুটিকে হুবহু একই দিনগুলোতে তুলনা করেছি।",
        )}
      </p>

      {!exp.applies_to_current_model && (
        <p role="alert" className="mt-3 flex gap-2 rounded-lg border border-rk-warning-accent bg-rk-warning-soft p-3 text-[13.5px] text-rk-ink">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rk-warning" aria-hidden="true" />
          {tr("This experiment was run against an earlier production model file. Its comparison is out of date.", "এই পরীক্ষা আগের একটি চালু মডেল-ফাইলের সঙ্গে চালানো। তুলনাটি পুরোনো।")}
        </p>
      )}

      <div className="mt-4 rounded-xl bg-rk-page p-4" data-testid="experimental-decision">
        <p className="text-[15px] font-extrabold text-rk-forest">
          {exp.qualifies
            ? tr("The candidate met every rule set before the experiment. It is a proposal only: nothing changes without approval.", "প্রার্থী মডেল পরীক্ষার আগে ঠিক করা সব শর্ত পূরণ করেছে। এটি শুধু প্রস্তাব: অনুমোদন ছাড়া কিছুই বদলাবে না।")
            : tr("The candidate did not meet the rules set before the experiment, so the production model stays in use, unchanged.", "প্রার্থী মডেল পরীক্ষার আগে ঠিক করা শর্ত পূরণ করেনি, তাই চালু মডেলই অপরিবর্তিত থাকছে।")}
        </p>
        <ul className="mt-2 space-y-1">
          {Object.entries(exp.criteria).map(([k, v]) => (
            <li key={k} className="flex gap-2 text-[13.5px] text-rk-ink" data-testid={`criterion-${k}`}>
              {v.pass ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-rk-success" aria-label={tr("met", "পূরণ")} /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-rk-clay-text" aria-label={tr("not met", "পূরণ হয়নি")} />}
              {CRITERIA[k]?.[lang] ?? k}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[12.5px] text-rk-muted">{tr("The rules were written down before any candidate was trained, and checked on 2022 only. 2023–24 and 2025 are shown, never used to choose.", "শর্তগুলো কোনো প্রার্থী মডেল প্রশিক্ষণের আগেই লেখা হয়েছিল, এবং শুধু ২০২২ দিয়ে যাচাই হয়েছে। ২০২৩–২৪ ও ২০২৫ দেখানো হয়, বাছাইয়ে কখনও ব্যবহৃত হয় না।")}</p>
      </div>

      <h4 className="mt-5 text-[15px] font-extrabold text-rk-forest">{tr("How well each approach ranks flood days", "প্রতিটি পদ্ধতি বন্যার দিন কতটা ভালো চিহ্নিত করে")}</h4>
      <p className="text-[12.5px] text-rk-muted">{tr("PR-AUC, 1 is perfect. Guessing scores about the share of flood days (2–4%).", "PR-AUC, ১ মানে নিখুঁত। আন্দাজে স্কোর হয় বন্যার দিনের হারের কাছাকাছি (২–৪%)।")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[300px] text-[13px]" data-testid="experimental-skill-table">
          <thead><tr className="border-b border-rk-line"><th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("Approach", "পদ্ধতি")}</th>{PERIODS.map((p) => <th key={p.key} scope="col" className={head}>{p[lang]}</th>)}</tr></thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.key} className={`border-b border-rk-line/60 ${m.key === B ? "bg-rk-warning-soft/40" : ""}`}>
                <th scope="row" className="px-2 py-1.5 text-left font-medium text-rk-ink">{m[lang]}</th>
                {PERIODS.map((p) => <td key={p.key} className={cell}>{f2(exp.periods[p.key].models[m.key].pr_auc)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h4 className="mt-5 text-[15px] font-extrabold text-rk-forest">{tr("At each model's Get ready line", "প্রতিটি মডেলের “প্রস্তুত থাকুন” রেখায়")}</h4>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[300px] text-[13px]" data-testid="experimental-watch-table">
          <thead><tr className="border-b border-rk-line"><th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("2023–24", "২০২৩–২৪")}</th><th scope="col" className={head}>{tr("Caught", "ধরা পড়েছে")}</th><th scope="col" className={head}>{tr("Missed", "বাদ")}</th><th scope="col" className={head}>{tr("False alarms", "ভুল সতর্কতা")}</th></tr></thead>
          <tbody>
            {MODELS.slice(0, 2).map((m) => {
              const w = t.models[m.key].at_watch;
              return <tr key={m.key} className="border-b border-rk-line/60"><th scope="row" className="px-2 py-1.5 text-left font-medium text-rk-ink">{m[lang]}</th><td className={cell}>{d(w.floods_caught)}</td><td className={cell}>{d(w.floods_missed)}</td><td className={cell}>{d(w.false_alarms)}</td></tr>;
            })}
          </tbody>
        </table>
      </div>

      <h4 className="mt-5 text-[15px] font-extrabold text-rk-forest">{tr("Which floods each model catches", "কোন বন্যা কোন মডেল ধরে")}</h4>
      <p className="text-[12.5px] text-rk-muted">{tr("Share caught at each model's own Get ready line. n = number of floods.", "প্রতিটি মডেলের নিজের “প্রস্তুত থাকুন” রেখায় ধরা পড়ার হার। n = বন্যার সংখ্যা।")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[320px] text-[13px]" data-testid="experimental-subset-table">
          <thead><tr className="border-b border-rk-line"><th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("2023–24", "২০২৩–২৪")}</th><th scope="col" className={head}>n</th><th scope="col" className={head}>{tr("Production", "চালু")}</th><th scope="col" className={head}>{tr("Candidate", "প্রার্থী")}</th></tr></thead>
          <tbody>
            {SUBSETS.map((s) => (
              <tr key={s.key} className="border-b border-rk-line/60">
                <th scope="row" className="px-2 py-1.5 text-left font-medium text-rk-ink">{s[lang]}</th>
                <td className={cell}>{d(t.models[A].subsets[s.key].floods ?? 0)}</td>
                <td className={cell}>{pct(t.models[A].subsets[s.key].recall)}</td>
                <td className={cell}>{pct(t.models[B].subsets[s.key].recall)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {exp.missed_flood_overlap.test_2023_2024 && (
        <p className="mt-2 text-[13.5px] text-rk-ink" data-testid="experimental-overlap">
          {tr(
            `At each model's own Get ready line, in 2023–24 ${exp.missed_flood_overlap.test_2023_2024.all_floods.B_only} floods were caught only by the candidate (which raised far more false alarms) and ${exp.missed_flood_overlap.test_2023_2024.all_floods.A_only} only by the production model; ${exp.missed_flood_overlap.test_2023_2024.all_floods.neither} were missed by both.`,
            `প্রতিটি মডেলের নিজের “প্রস্তুত থাকুন” রেখায়, ২০২৩–২৪-এ ${d(exp.missed_flood_overlap.test_2023_2024.all_floods.B_only)}টি বন্যা শুধু প্রার্থী মডেল ধরেছে (যে অনেক বেশি ভুল সতর্কতা দিয়েছে), ${d(exp.missed_flood_overlap.test_2023_2024.all_floods.A_only)}টি শুধু চালু মডেল; ${d(exp.missed_flood_overlap.test_2023_2024.all_floods.neither)}টি কোনোটিই ধরেনি।`,
          )}
        </p>
      )}

      {exp.matched_false_alarm_check && (() => {
        const m = exp.matched_false_alarm_check;
        const rules: { key: string; en: string; bn: string }[] = [
          { key: "A production at its Watch line", en: "Production", bn: "চালু মডেল" },
          { key: "B candidate at production's 2022 false-alarm rate", en: "Candidate, same false-alarm rate", bn: "প্রার্থী, একই ভুল-সতর্কতার হার" },
          { key: "A or B (B as an extra onset signal)", en: "Either one", bn: "যেকোনো একটি" },
        ];
        return (
          <div className="mt-5" data-testid="experimental-matched">
            <h4 className="text-[15px] font-extrabold text-rk-forest">{tr("A fair test: the same number of false alarms", "ন্যায্য তুলনা: একই সংখ্যক ভুল সতর্কতা")}</h4>
            <p className="max-w-3xl text-[13.5px] text-rk-ink">
              {tr(
                "The candidate catches many more onset floods above only because its Get ready line is set very low and it raises far more false alarms. Here it may raise no more false alarms than production did in 2022 (the line is fixed on 2022 and not changed for later years). This check was added after the results, so it cannot promote anything.",
                "ওপরে প্রার্থী মডেল অনেক বেশি শুরুর-দিনের বন্যা ধরে শুধু এ কারণে যে তার “প্রস্তুত থাকুন” রেখা খুব নিচু এবং সে অনেক বেশি ভুল সতর্কতা দেয়। এখানে সে ২০২২-এ চালু মডেলের চেয়ে বেশি ভুল সতর্কতা দিতে পারবে না (রেখাটি ২০২২-এ ঠিক করা, পরের বছরে বদলানো হয়নি)। এই যাচাই ফল দেখার পরে যোগ করা, তাই এটি দিয়ে কিছু চালু করা যায় না।",
              )}
            </p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[320px] text-[13px]">
                <thead><tr className="border-b border-rk-line"><th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("Onset floods caught / false alarms", "শুরুর-দিনের বন্যা ধরা / ভুল সতর্কতা")}</th>{PERIODS.map((p) => <th key={p.key} scope="col" className={head}>{p[lang]} <span className="font-normal text-rk-muted">(n={d(m.periods[p.key].onset_floods)})</span></th>)}</tr></thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.key} className="border-b border-rk-line/60">
                      <th scope="row" className="px-2 py-1.5 text-left font-medium text-rk-ink">{r[lang]}</th>
                      {PERIODS.map((p) => { const x = m.periods[p.key].rules[r.key]; return <td key={p.key} className={cell}>{x ? `${d(x.onset_floods.caught)} / ${d(x.false_alarms)}` : "—"}</td>; })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[13.5px] text-rk-ink">
              {tr(
                "Held to the same false alarms, the candidate is no better at onset floods in 2022 or 2025. In 2023–24 it caught more, but raised about twice as many false alarms as production that year. Rain and river flow alone are not yet a reliable early signal.",
                "একই ভুল সতর্কতায় সীমাবদ্ধ রাখলে ২০২২ বা ২০২৫-এ প্রার্থী মডেল শুরুর-দিনের বন্যায় ভালো নয়। ২০২৩–২৪-এ বেশি ধরেছে, কিন্তু সে বছর চালু মডেলের প্রায় দ্বিগুণ ভুল সতর্কতা দিয়েছে। শুধু বৃষ্টি ও নদী-প্রবাহ এখনও নির্ভরযোগ্য আগাম সংকেত নয়।",
              )}
            </p>
          </div>
        );
      })()}

      <PrCurve exp={exp} tr={tr} />

      <h4 className="mt-5 text-[15px] font-extrabold text-rk-forest">{tr("In a division the model never saw (2022)", "অদেখা বিভাগে (২০২২)")}</h4>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[300px] text-[13px]" data-testid="experimental-lodo-table">
          <thead><tr className="border-b border-rk-line"><th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("Division", "বিভাগ")}</th><th scope="col" className={head}>{tr("Production recipe", "চালু পদ্ধতি")}</th><th scope="col" className={head}>{tr("Candidate", "প্রার্থী")}</th></tr></thead>
          <tbody>
            {Object.entries(lodo).filter(([k, v]) => k !== "_mean" && v["B candidate"] != null).map(([k, v]) => (
              <tr key={k} className="border-b border-rk-line/60"><th scope="row" className="px-2 py-1.5 text-left font-medium text-rk-ink">{k} <span className="text-rk-muted">({tr("floods", "বন্যা")} {d(String(v.floods))})</span></th><td className={cell}>{f2(v["A recipe (with satellite)"] as number)}</td><td className={cell}>{f2(v["B candidate"] as number)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="mt-5 rounded-lg border border-rk-line">
        <summary className="cursor-pointer px-4 py-3 text-[14px] font-semibold text-rk-forest focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("Inputs, calibration and reproducibility", "ইনপুট, ক্যালিব্রেশন ও পুনরুৎপাদনযোগ্যতা")}</summary>
        <div className="space-y-3 px-4 pb-4 text-[13px] text-rk-ink">
          <div>
            <p className="font-bold text-rk-forest">{tr("What the candidate learned from (share of its decisions)", "প্রার্থী মডেল কী থেকে শিখেছে (সিদ্ধান্তে অংশ)")}</p>
            <ul className="mt-1 space-y-0.5">{Object.entries(exp.feature_families_gain_share).sort((x, y) => y[1] - x[1]).map(([k, v]) => <li key={k}>{FAMILY[k]?.[lang] ?? k}: {pct(v)}</li>)}</ul>
            <p className="mt-1 text-rk-muted">{tr(`Removed: ${exp.removed_features.join(", ")}. Modelled river flow is not a gauge reading.`, `বাদ দেওয়া হয়েছে: ${exp.removed_features.join(", ")}। মডেলের নদী-প্রবাহ গেজ রিডিং নয়।`)}</p>
            {!exp.tier2.available && <p className="mt-1 text-rk-muted" data-testid="experimental-tier2-blocked">{tr("Daily and upstream rain inputs were not available for every year, so they are not in this run.", "দৈনিক ও উজানের বৃষ্টির ইনপুট সব বছরের জন্য পাওয়া যায়নি, তাই এই রানে নেই।")}</p>}
          </div>
          <p>{tr(`Calibration: probability error (Brier) on 2022, checked on districts left out of the fit: raw ${exp.calibration.cv_brier_2022.raw}, isotonic ${exp.calibration.cv_brier_2022.isotonic}, logistic ${exp.calibration.cv_brier_2022.platt}.`, `ক্যালিব্রেশন: ২০২২-এ সম্ভাবনার ত্রুটি (ব্রায়ার), বাদ রাখা জেলাগুলোতে যাচাই: কাঁচা ${d(exp.calibration.cv_brier_2022.raw)}, আইসোটোনিক ${d(exp.calibration.cv_brier_2022.isotonic)}, লজিস্টিক ${d(exp.calibration.cv_brier_2022.platt)}।`)}</p>
          {exp.seeds["B candidate"] && <p>{tr(`Five random seeds: 2023–24 PR-AUC ${exp.seeds["B candidate"].test_2023_2024[0]} ± ${exp.seeds["B candidate"].test_2023_2024[1]}.`, `পাঁচটি র‍্যান্ডম সিড: ২০২৩–২৪ PR-AUC ${d(exp.seeds["B candidate"].test_2023_2024[0])} ± ${d(exp.seeds["B candidate"].test_2023_2024[1])}।`)}</p>}
          <p>{tr(`2025 check: candidate ${f2(c25.models[B].pr_auc)}, production ${f2(c25.models[A].pr_auc)}.`, `২০২৫ যাচাই: প্রার্থী ${f2(c25.models[B].pr_auc)}, চালু ${f2(c25.models[A].pr_auc)}।`)}</p>
          <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            <div><dt className="font-bold text-rk-forest">{tr("Production model file", "চালু মডেল-ফাইল")}</dt><dd className="break-all font-mono text-[12px]">{exp.production_model_sha256.slice(0, 16)}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Candidate file (experiment folder)", "প্রার্থী ফাইল (পরীক্ষার ফোল্ডার)")}</dt><dd className="break-all font-mono text-[12px]">{exp.candidate.sha256.slice(0, 16)}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Rules file", "শর্তের ফাইল")}</dt><dd className="break-all font-mono text-[12px]">{exp.protocol_sha256.slice(0, 16)}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Days compared", "তুলনা করা দিন")}</dt><dd>{PERIODS.map((p) => `${p[lang]}: ${d(exp.eligible_rows[p.key])}`).join(" · ")}</dd></div>
          </dl>
        </div>
      </details>
    </section>
  );
}
