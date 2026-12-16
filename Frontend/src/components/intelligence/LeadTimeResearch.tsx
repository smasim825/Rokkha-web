"use client";

// Milestone 04 research: how many days ahead can the satellite-observable flood label be forecast?
// Every number comes from GET /predictions/model/review (lead_time_research), written by
// Backend/scripts/forecasting/m04_lead_time.py. Research only: it makes no forecast and no alert.

import React from "react";
import { Check, Telescope, X } from "lucide-react";
import type { ExpPeriodKey, LeadModelKey, LeadTimeResearch as Study } from "../../services/modelReview";
import { toBnNum } from "../../lib/translations";

type T = (en: string, bn: string) => string;

const PERIODS: { key: ExpPeriodKey; en: string; bn: string }[] = [
  { key: "validation_2022", en: "2022", bn: "২০২২" },
  { key: "test_2023_2024", en: "2023–24", bn: "২০২৩–২৪" },
  { key: "check_2025", en: "2025", bn: "২০২৫" },
];
const MODELS: { key: LeadModelKey; en: string; bn: string }[] = [
  { key: "L candidate", en: "Lead-time model (research)", bn: "আগাম-পূর্বাভাস মডেল (গবেষণা)" },
  { key: "A production reused", en: "Today's production result, reused", bn: "আজকের চালু মডেলের ফল, পুনর্ব্যবহার" },
  { key: "D persistence", en: "“Same as the last pass”", bn: "“শেষ পাসের মতোই”" },
];
const CRITERIA: Record<string, { en: string; bn: string }> = {
  "1_skill": { en: "Ranks floods better than the best simple method, beyond chance", bn: "সেরা সহজ পদ্ধতির চেয়ে ভালোভাবে বন্যা চিহ্নিত করে, কাকতালীয়ের বাইরে" },
  "2_probability_quality": { en: "Probabilities at least as accurate (Brier)", bn: "সম্ভাবনা অন্তত সমান নির্ভুল (ব্রায়ার)" },
  "3_operating_cost": { en: "Catches 5 points more floods for the same false alarms", bn: "একই ভুল সতর্কতায় ৫ পয়েন্ট বেশি বন্যা ধরে" },
  "4_spatial": { en: "Holds up in a division it never saw", bn: "অদেখা বিভাগেও টিকে থাকে" },
};

export function LeadTimeResearch({ study, tr, bn }: { study: Study; tr: T; bn: boolean }) {
  const d = (v: string | number) => (bn ? toBnNum(String(v)) : String(v));
  const f2 = (v: number | null | undefined) => (v == null ? "—" : d(v.toFixed(2)));
  const lang = bn ? "bn" : "en";
  const leads = Object.keys(study.leads).sort((a, b) => Number(a) - Number(b));
  const primary = study.leads[String(study.primary_lead_days)];
  const cell = "px-2 py-1.5 text-right tabular-nums";
  const head = "px-2 py-1.5 text-right font-bold text-rk-forest";
  const sameDay = study.leads[leads[0]].periods;

  return (
    <section aria-labelledby="rk-m04" className="mt-8 rounded-2xl border-2 border-dashed border-rk-warning-accent bg-white p-5 md:p-6" data-testid="lead-time-research">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="rk-m04" className="flex items-center gap-2 text-[20px] font-extrabold text-rk-forest">
          <Telescope className="h-5 w-5 text-rk-warning" aria-hidden="true" />
          {tr("Research: how many days ahead can we see a flood?", "গবেষণা: কত দিন আগে বন্যা দেখা যায়?")}
        </h3>
        <span className="rounded-full bg-rk-warning-soft px-2.5 py-0.5 text-[12px] font-bold text-rk-warning" data-testid="lead-time-badge">
          {tr("Research only: not used for forecasts or alerts", "শুধু গবেষণা: পূর্বাভাস বা সতর্কতায় ব্যবহৃত নয়")}
        </span>
      </div>
      <p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-rk-ink">
        {tr(
          "The model in use says whether satellites will see flooding in a district on the day itself. Here we asked the same question 1, 3, 5 and 7 days earlier, using only what would have been known on that earlier day: rain and modelled river flow up to the day before, and earlier satellite passes.",
          "চালু মডেল বলে, সেই দিনই কোনো জেলায় স্যাটেলাইট বন্যা দেখবে কি না। এখানে একই প্রশ্ন ১, ৩, ৫ ও ৭ দিন আগে করা হয়েছে, শুধু সেই আগের দিনে যা জানা থাকত তা দিয়ে: আগের দিন পর্যন্ত বৃষ্টি ও মডেলের নদী-প্রবাহ, এবং আগের স্যাটেলাইট পাস।",
        )}
      </p>

      <div className="mt-4 rounded-xl bg-rk-page p-4" data-testid="lead-time-decision">
        <p className="text-[15px] font-extrabold text-rk-forest">
          {study.qualifies
            ? tr(`At ${study.primary_lead_days} days ahead the research model met every rule set in advance. It may be tried silently alongside the service; nothing is shown or sent.`, `${d(study.primary_lead_days)} দিন আগে গবেষণা মডেল আগে থেকে ঠিক করা সব শর্ত পূরণ করেছে। এটি নীরবে পরীক্ষা করা যেতে পারে; কিছুই দেখানো বা পাঠানো হয় না।`)
            : tr(`At ${study.primary_lead_days} days ahead the research model did not reliably beat “same as the last pass”, so nothing changes.`, `${d(study.primary_lead_days)} দিন আগে গবেষণা মডেল “শেষ পাসের মতোই”-কে নির্ভরযোগ্যভাবে হারাতে পারেনি, তাই কিছুই বদলাচ্ছে না।`)}
        </p>
        <ul className="mt-2 space-y-1">
          {Object.entries(primary.criteria).map(([k, pass]) => (
            <li key={k} className="flex gap-2 text-[13.5px] text-rk-ink" data-testid={`lead-criterion-${k}`}>
              {pass ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-rk-success" aria-label={tr("met", "পূরণ")} /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-rk-clay-text" aria-label={tr("not met", "পূরণ হয়নি")} />}
              {CRITERIA[k]?.[lang] ?? k}
            </li>
          ))}
        </ul>
      </div>

      <h4 className="mt-5 text-[15px] font-extrabold text-rk-forest">{tr("Skill falls quickly with every day ahead", "প্রতিটি দিন আগালে দক্ষতা দ্রুত কমে")}</h4>
      <p className="text-[12.5px] text-rk-muted">
        {tr(
          `PR-AUC, 1 is perfect. On the day itself the model in use scores ${f2(sameDay.validation_2022.models["A0 same-day reference (not a forecast)"].pr_auc)} (2022) and ${f2(sameDay.test_2023_2024.models["A0 same-day reference (not a forecast)"].pr_auc)} (2023–24).`,
          `PR-AUC, ১ মানে নিখুঁত। সেই দিনই চালু মডেলের স্কোর ${f2(sameDay.validation_2022.models["A0 same-day reference (not a forecast)"].pr_auc)} (২০২২) ও ${f2(sameDay.test_2023_2024.models["A0 same-day reference (not a forecast)"].pr_auc)} (২০২৩–২৪)।`,
        )}
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[340px] text-[13px]" data-testid="lead-time-skill-table">
          <thead>
            <tr className="border-b border-rk-line">
              <th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("2023–24 (2022 in brackets)", "২০২৩–২৪ (বন্ধনীতে ২০২২)")}</th>
              {leads.map((k) => <th key={k} scope="col" className={head}>{tr(`${k} day${k === "1" ? "" : "s"} ahead`, `${d(k)} দিন আগে`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.key} className={`border-b border-rk-line/60 ${m.key === "L candidate" ? "bg-rk-warning-soft/40" : ""}`}>
                <th scope="row" className="px-2 py-1.5 text-left font-medium text-rk-ink">{m[lang]}</th>
                {leads.map((k) => (
                  <td key={k} className={cell}>
                    {f2(study.leads[k].periods.test_2023_2024.models[m.key].pr_auc)}{" "}
                    <span className="text-rk-muted">({f2(study.leads[k].periods.validation_2022.models[m.key].pr_auc)})</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h4 className="mt-5 text-[15px] font-extrabold text-rk-forest">{tr(`Floods not yet visible ${study.primary_lead_days} days before`, `${d(study.primary_lead_days)} দিন আগে যে বন্যা তখনও দেখা যায়নি`)}</h4>
      <p className="text-[12.5px] text-rk-muted">{tr("Caught, with every method allowed the same number of false alarms.", "ধরা পড়েছে, সব পদ্ধতিকে একই সংখ্যক ভুল সতর্কতার সুযোগ দিয়ে।")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[320px] text-[13px]" data-testid="lead-time-new-table">
          <thead>
            <tr className="border-b border-rk-line">
              <th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("Method", "পদ্ধতি")}</th>
              {PERIODS.map((p) => <th key={p.key} scope="col" className={head}>{p[lang]} <span className="font-normal text-rk-muted">(n={d(primary.periods[p.key].new_since_issue)})</span></th>)}
            </tr>
          </thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.key} className="border-b border-rk-line/60">
                <th scope="row" className="px-2 py-1.5 text-left font-medium text-rk-ink">{m[lang]}</th>
                {PERIODS.map((p) => <td key={p.key} className={cell}>{d(primary.periods[p.key].models[m.key].new_since_issue_caught)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 max-w-3xl text-[13.5px] text-rk-ink">
        {tr(
          "In 2022 the research model caught more of these new floods, but not in 2023–24, and only slightly more in 2025. Most of what can be said days ahead still comes from earlier satellite passes; rain and modelled river flow up to the day before add little. Forecast rain was not part of this study; it was tested separately, below.",
          "২০২২-এ গবেষণা মডেল এমন নতুন বন্যা বেশি ধরেছে, কিন্তু ২০২৩–২৪-এ নয়, আর ২০২৫-এ সামান্য বেশি। কয়েক দিন আগে যা বলা যায় তার বেশির ভাগ এখনও আগের স্যাটেলাইট পাস থেকেই আসে; আগের দিন পর্যন্ত বৃষ্টি ও মডেলের নদী-প্রবাহ সামান্যই যোগ করে। পূর্বাভাসিত বৃষ্টি এই গবেষণায় ছিল না; সেটি নিচে আলাদাভাবে পরীক্ষা করা হয়েছে।",
        )}
      </p>

      <details className="mt-5 rounded-lg border border-rk-line">
        <summary className="cursor-pointer px-4 py-3 text-[14px] font-semibold text-rk-forest focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("Method and reproducibility", "পদ্ধতি ও পুনরুৎপাদনযোগ্যতা")}</summary>
        <div className="space-y-2 px-4 pb-4 text-[13px] text-rk-ink">
          <p>{tr("The flood label is unchanged; only the day the information is taken from moves. The rules were written down before any lead-time model was trained and checked on 2022 only; 2023–24 and 2025 are shown, never used to choose.", "বন্যার লেবেল অপরিবর্তিত; শুধু তথ্য নেওয়ার দিন সরেছে। কোনো আগাম মডেল প্রশিক্ষণের আগেই শর্ত লেখা হয়েছিল এবং শুধু ২০২২ দিয়ে যাচাই হয়েছে; ২০২৩–২৪ ও ২০২৫ দেখানো হয়, বাছাইয়ে ব্যবহৃত হয় না।")}</p>
          <p>{tr(`Rain is reanalysis up to the day before; a live system would also have forecast rain and some delays, so these numbers are not a promise of live performance.`, `বৃষ্টি আগের দিন পর্যন্ত পুনর্বিশ্লেষণ; চালু ব্যবস্থায় পূর্বাভাসিত বৃষ্টি ও কিছু বিলম্বও থাকত, তাই এই সংখ্যা চালু কার্যক্ষমতার নিশ্চয়তা নয়।`)}</p>
          <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            <div><dt className="font-bold text-rk-forest">{tr("Rules file", "শর্তের ফাইল")}</dt><dd className="break-all font-mono text-[12px]">{study.protocol_sha256.slice(0, 16)}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Research model file", "গবেষণা মডেল-ফাইল")}</dt><dd className="break-all font-mono text-[12px]">{study.candidate.sha256.slice(0, 16)}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Days compared", "তুলনা করা দিন")}</dt><dd>{PERIODS.map((p) => `${p[lang]}: ${d(study.eligible_rows[p.key])}`).join(" · ")}</dd></div>
          </dl>
        </div>
      </details>
    </section>
  );
}
