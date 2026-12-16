"use client";

// Milestone 05 research: does the rain forecast that existed before the issue day add skill?
// Every number comes from GET /predictions/model/review (forecast_rain_research), written by
// Backend/scripts/forecasting/m05_forecast_rain.py. Research only: it makes no forecast and no alert.

import React from "react";
import { Check, CloudRain, X } from "lucide-react";
import type { ForecastModelKey, ForecastRainResearch as Study } from "../../services/modelReview";
import { toBnNum } from "../../lib/translations";

type T = (en: string, bn: string) => string;

const MODELS: { key: ForecastModelKey; en: string; bn: string; ceiling?: boolean }[] = [
  { key: "B1", en: "Lead-time model + forecast rain (research)", bn: "আগাম মডেল + পূর্বাভাসিত বৃষ্টি (গবেষণা)" },
  { key: "B0", en: "The same model without forecast rain", bn: "পূর্বাভাসিত বৃষ্টি ছাড়া একই মডেল" },
  { key: "A", en: "Today's production result, reused", bn: "আজকের চালু মডেলের ফল, পুনর্ব্যবহার" },
  { key: "D", en: "“Same as the last pass”", bn: "“শেষ পাসের মতোই”" },
  { key: "C_fc", en: "Forecast rain alone", bn: "শুধু পূর্বাভাসিত বৃষ্টি" },
  { key: "ceiling_not_a_forecast", en: "A perfect rain forecast (not real; shows the ceiling)", bn: "নিখুঁত বৃষ্টির পূর্বাভাস (বাস্তব নয়; সর্বোচ্চ সীমা দেখায়)", ceiling: true },
];
const CRITERIA: Record<string, { en: string; bn: string }> = {
  "1_skill": { en: "Ranks floods better than the same model without forecast rain, beyond chance", bn: "পূর্বাভাসিত বৃষ্টি ছাড়া একই মডেলের চেয়ে ভালোভাবে বন্যা চিহ্নিত করে, কাকতালীয়ের বাইরে" },
  "2_probability_quality": { en: "Probabilities at least as accurate (Brier)", bn: "সম্ভাবনা অন্তত সমান নির্ভুল (ব্রায়ার)" },
  "3_operating_cost": { en: "Catches 5 points more floods for the same false alarms, and no fewer new floods", bn: "একই ভুল সতর্কতায় ৫ পয়েন্ট বেশি বন্যা ধরে, নতুন বন্যা কম নয়" },
  "4_replication": { en: "The gain repeats when the two years swap roles", bn: "দুই বছরের ভূমিকা বদলালেও লাভ থাকে" },
};
const HEADLINE: Record<Study["outcome"], { en: string; bn: string }> = {
  A: { en: "Forecast rain added real skill in this test. It may be tried silently; nothing is shown or sent.", bn: "এই পরীক্ষায় পূর্বাভাসিত বৃষ্টি প্রকৃত দক্ষতা যোগ করেছে। এটি নীরবে পরীক্ষা করা যেতে পারে; কিছুই দেখানো বা পাঠানো হয় না।" },
  B: { en: "Forecast rain added a little, not enough to meet the rules set in advance. Nothing changes.", bn: "পূর্বাভাসিত বৃষ্টি সামান্য যোগ করেছে, আগে ঠিক করা শর্ত পূরণের মতো নয়। কিছুই বদলাচ্ছে না।" },
  C: { en: "Forecast rain did not add skill we can measure. Nothing changes.", bn: "পূর্বাভাসিত বৃষ্টি পরিমাপযোগ্য দক্ষতা যোগ করেনি। কিছুই বদলাচ্ছে না।" },
  D: { en: "The forecast archive is too small to reach a firm answer. Nothing changes.", bn: "পূর্বাভাসের সংরক্ষণ দৃঢ় উত্তরের জন্য খুব ছোট। কিছুই বদলাচ্ছে না।" },
};

export function ForecastRainResearch({ study, tr, bn }: { study: Study; tr: T; bn: boolean }) {
  const d = (v: string | number) => (bn ? toBnNum(String(v)) : String(v));
  const f2 = (v: number | null | undefined) => (v == null ? "—" : d(v.toFixed(2)));
  const f3 = (v: number) => d((v >= 0 ? "+" : "−") + Math.abs(v).toFixed(3));
  const lang = bn ? "bn" : "en";
  const leads = Object.keys(study.leads ?? {}).sort((a, b) => Number(a) - Number(b));
  const primary = study.leads?.[String(study.primary_lead_days)];
  if (!primary || leads.length === 0) {
    return (
      <section className="mt-8 rounded-2xl border-2 border-dashed border-rk-warning-accent bg-white p-5" data-testid="forecast-rain-research">
        <p className="text-[14px] text-rk-ink" data-testid="forecast-rain-unavailable">{tr("The forecast-rain study is not available on this server.", "এই সার্ভারে পূর্বাভাসিত-বৃষ্টির গবেষণা নেই।")}</p>
      </section>
    );
  }
  const cell = "px-2 py-1.5 text-right tabular-nums";
  const head = "px-2 py-1.5 text-right font-bold text-rk-forest";
  const gain = primary.test_2025.models.B1.pr_auc! - primary.test_2025.models.B0.pr_auc!;
  const ci = primary.test_2025.skill_gain_ci95;
  const offsets = Object.keys(study.forecast_quality).sort((a, b) => Number(a) - Number(b));
  const k = String(study.primary_lead_days);
  const NEW_MODELS = MODELS.filter((m) => ["B1", "B0", "A", "D", "ceiling_not_a_forecast"].includes(m.key));

  return (
    <section aria-labelledby="rk-m05" className="mt-8 rounded-2xl border-2 border-dashed border-rk-warning-accent bg-white p-5 md:p-6" data-testid="forecast-rain-research">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="rk-m05" className="flex items-center gap-2 text-[20px] font-extrabold text-rk-forest">
          <CloudRain className="h-5 w-5 text-rk-warning" aria-hidden="true" />
          {tr("Research: does the weather forecast help?", "গবেষণা: আবহাওয়ার পূর্বাভাস কি সাহায্য করে?")}
        </h3>
        <span className="rounded-full bg-rk-warning-soft px-2.5 py-0.5 text-[12px] font-bold text-rk-warning" data-testid="forecast-rain-badge">
          {tr("Research only: not used for forecasts or alerts", "শুধু গবেষণা: পূর্বাভাস বা সতর্কতায় ব্যবহৃত নয়")}
        </span>
      </div>
      <p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-rk-ink">
        {tr(
          "The earlier study used rain that had already fallen. Here we added the rain forecast that a weather centre had actually published days before, taken from an archive of past forecasts, and asked whether it helps to see floods earlier.",
          "আগের গবেষণায় ইতিমধ্যে ঝরে যাওয়া বৃষ্টি ব্যবহার হয়েছিল। এখানে কয়েক দিন আগে আবহাওয়া কেন্দ্র যে বৃষ্টির পূর্বাভাস প্রকৃতপক্ষে প্রকাশ করেছিল, সংরক্ষিত পুরোনো পূর্বাভাস থেকে তা যোগ করে দেখা হয়েছে, আগে বন্যা দেখতে তা সাহায্য করে কি না।",
        )}
      </p>
      <p className="mt-2 max-w-3xl rounded-lg bg-rk-warning-soft/50 px-3 py-2 text-[13px] text-rk-ink" data-testid="forecast-rain-exploratory">
        {tr(
          "Exploratory: past forecasts exist only for 2024 and 2025, so one year was used to fit and the other to test, then the two were swapped. This is not a full validation like the main model's.",
          "অনুসন্ধানমূলক: পুরোনো পূর্বাভাস শুধু ২০২৪ ও ২০২৫-এর জন্য আছে, তাই এক বছর দিয়ে মডেল বসানো ও অন্যটি দিয়ে পরীক্ষা করা হয়েছে, তারপর দুটি বদল করা হয়েছে। এটি মূল মডেলের মতো পূর্ণ যাচাই নয়।",
        )}
      </p>

      <div className="mt-4 rounded-xl bg-rk-page p-4" data-testid="forecast-rain-decision">
        <p className="text-[15px] font-extrabold text-rk-forest" data-testid="forecast-rain-outcome">{HEADLINE[study.outcome][lang]}</p>
        <p className="mt-1 text-[13.5px] text-rk-ink">
          {tr(
            `At ${study.primary_lead_days} days ahead, testing on 2025, the forecast changed the ranking score by ${f3(gain)} (95% range ${f3(ci[0])} to ${f3(ci[1])}). A range that includes zero means we cannot tell it apart from no change.`,
            `${d(study.primary_lead_days)} দিন আগে, ২০২৫-এ পরীক্ষায়, পূর্বাভাস র‍্যাঙ্কিং স্কোর ${f3(gain)} বদলেছে (৯৫% পরিসর ${f3(ci[0])} থেকে ${f3(ci[1])})। পরিসরে শূন্য থাকা মানে পরিবর্তন নেই থেকে আলাদা করা যায় না।`,
          )}
        </p>
        <ul className="mt-2 space-y-1">
          {Object.entries(study.criteria).map(([key, pass]) => (
            <li key={key} className="flex gap-2 text-[13.5px] text-rk-ink" data-testid={`forecast-criterion-${key}`}>
              {pass ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-rk-success" aria-label={tr("met", "পূরণ")} /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-rk-clay-text" aria-label={tr("not met", "পূরণ হয়নি")} />}
              {CRITERIA[key]?.[lang] ?? key}
            </li>
          ))}
        </ul>
      </div>

      <h4 className="mt-5 text-[15px] font-extrabold text-rk-forest">{tr("Ranking score by days ahead", "কত দিন আগে, সেই অনুযায়ী র‍্যাঙ্কিং স্কোর")}</h4>
      <p className="text-[12.5px] text-rk-muted">{tr("PR-AUC, 1 is perfect. Tested on 2025 (2024 in brackets, when the roles are swapped).", "PR-AUC, ১ মানে নিখুঁত। ২০২৫-এ পরীক্ষা (বন্ধনীতে ২০২৪, ভূমিকা বদলালে)।")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[340px] text-[13px]" data-testid="forecast-rain-skill-table">
          <thead>
            <tr className="border-b border-rk-line">
              <th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("Method", "পদ্ধতি")}</th>
              {leads.map((l) => <th key={l} scope="col" className={head}>{tr(`${l} day${l === "1" ? "" : "s"}`, `${d(l)} দিন`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.key} className={`border-b border-rk-line/60 ${m.key === "B1" ? "bg-rk-warning-soft/40" : ""} ${m.ceiling ? "italic text-rk-muted" : ""}`}>
                <th scope="row" className="px-2 py-1.5 text-left font-medium">{m[lang]}</th>
                {leads.map((l) => (
                  <td key={l} className={cell}>
                    {f2(study.leads[l].test_2025.models[m.key].pr_auc)} <span className="text-rk-muted">({f2(study.leads[l].test_2024.models[m.key].pr_auc)})</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12.5px] text-rk-muted">{tr("7 days ahead could not be tested: the archive holds forecasts only up to 7 days before, and the forecast must be older than the issue day.", "৭ দিন আগে পরীক্ষা করা যায়নি: সংরক্ষণে সর্বোচ্চ ৭ দিন আগের পূর্বাভাস আছে, আর পূর্বাভাস ইস্যু-দিনের চেয়ে পুরোনো হতে হবে।")}</p>

      <h4 className="mt-5 text-[15px] font-extrabold text-rk-forest">{tr(`Floods not yet visible ${study.primary_lead_days} days before`, `${d(study.primary_lead_days)} দিন আগে যে বন্যা তখনও দেখা যায়নি`)}</h4>
      <p className="text-[12.5px] text-rk-muted">{tr("Caught, with every method allowed about the same share of false alarms.", "ধরা পড়েছে, সব পদ্ধতিকে প্রায় একই হারে ভুল সতর্কতার সুযোগ দিয়ে।")}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[320px] text-[13px]" data-testid="forecast-rain-new-table">
          <thead>
            <tr className="border-b border-rk-line">
              <th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("Method", "পদ্ধতি")}</th>
              <th scope="col" className={head}>{tr("Tested 2025", "পরীক্ষা ২০২৫")} <span className="font-normal text-rk-muted">(n={d(primary.test_2025.new_since_issue)})</span></th>
              <th scope="col" className={head}>{tr("Tested 2024", "পরীক্ষা ২০২৪")} <span className="font-normal text-rk-muted">(n={d(primary.test_2024.new_since_issue)})</span></th>
            </tr>
          </thead>
          <tbody>
            {NEW_MODELS.map((m) => (
              <tr key={m.key} className={`border-b border-rk-line/60 ${m.ceiling ? "italic text-rk-muted" : ""}`}>
                <th scope="row" className="px-2 py-1.5 text-left font-medium">{m[lang]}</th>
                <td className={cell}>{d(primary.test_2025.models[m.key].new_since_issue_caught)}</td>
                <td className={cell}>{d(primary.test_2024.models[m.key].new_since_issue_caught)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(study.outcome === "B" || study.outcome === "C") && (
      <p className="mt-2 max-w-3xl text-[13.5px] text-rk-ink" data-testid="forecast-rain-conclusion">
        {tr(
          "Across 1, 3 and 5 days the changes are small and the ranges include zero. Even a perfect rain forecast, which no weather centre can give, would add only a modest amount, so most of what can be said days ahead still rests on earlier satellite passes. The data cannot rule out a small gain; it cannot show one either.",
          "১, ৩ ও ৫ দিনে পরিবর্তন সামান্য এবং পরিসরে শূন্য আছে। নিখুঁত বৃষ্টির পূর্বাভাসও, যা কোনো আবহাওয়া কেন্দ্র দিতে পারে না, সামান্যই যোগ করত; তাই কয়েক দিন আগে যা বলা যায় তার বেশির ভাগ এখনও আগের স্যাটেলাইট পাসের ওপর নির্ভর করে। উপাত্ত ছোট লাভ বাতিল করতে পারে না; দেখাতেও পারে না।",
        )}
      </p>
      )}

      <details className="mt-5 rounded-lg border border-rk-line">
        <summary className="cursor-pointer px-4 py-3 text-[14px] font-semibold text-rk-forest focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("What the forecast data is, and its limits", "পূর্বাভাসের উপাত্ত কী, এবং এর সীমা")}</summary>
        <div className="space-y-2 px-4 pb-4 text-[13px] text-rk-ink" data-testid="forecast-rain-details">
          <p>{tr("Past forecasts come from ECMWF's global model (0.25° grid, about 28 km), read at each district's centre, for 64 districts. Each value is what the model predicted a whole number of days before the hour it describes. The archive does not say when each run started, so this checks the timing as well as it can but is not a perfect replay of live operation.", "পুরোনো পূর্বাভাস ECMWF-এর বৈশ্বিক মডেল (০.২৫° গ্রিড, প্রায় ২৮ কিমি) থেকে, ৬৪ জেলার কেন্দ্রে। প্রতিটি মান হলো যে ঘণ্টার কথা বলা হচ্ছে তার পূর্ণসংখ্যক দিন আগে মডেল যা অনুমান করেছিল। সংরক্ষণে প্রতিটি রান কখন শুরু হয়েছিল তা নেই, তাই সময় যথাসম্ভব মেলানো হয়েছে, কিন্তু চালু অবস্থার নিখুঁত পুনরাবৃত্তি নয়।")}</p>
          <p>{tr("Only forecasts issued before 00:00 UTC on the issue day were used, and a test rejects any attempt to use a later one. A missing forecast is left out, never counted as no rain.", "ইস্যু-দিনের ০০:০০ UTC-র আগে প্রকাশিত পূর্বাভাসই ব্যবহার হয়েছে, এবং পরের কোনো পূর্বাভাস ব্যবহারের চেষ্টা একটি পরীক্ষায় প্রত্যাখ্যাত হয়। অনুপস্থিত পূর্বাভাস বাদ যায়, বৃষ্টিহীন ধরা হয় না।")}</p>
          <p className="font-bold text-rk-forest">{tr("How close the forecast is to the rain that fell (daily totals)", "পূর্বাভাস ঝরা বৃষ্টির কত কাছে (দৈনিক মোট)")}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[320px] text-[13px]" data-testid="forecast-rain-quality-table">
              <thead>
                <tr className="border-b border-rk-line">
                  <th scope="col" className="px-2 py-1.5 text-left font-bold text-rk-forest">{tr("Days before", "কত দিন আগে")}</th>
                  <th scope="col" className={head}>{tr("Correlation", "সম্পর্ক")}</th>
                  <th scope="col" className={head}>{tr("Typical error (mm)", "সাধারণ ভুল (মিমি)")}</th>
                </tr>
              </thead>
              <tbody>
                {offsets.map((o) => (
                  <tr key={o} className="border-b border-rk-line/60">
                    <th scope="row" className="px-2 py-1.5 text-left font-medium">{d(o)}</th>
                    <td className={cell}>{f2(study.forecast_quality[o].correlation)}</td>
                    <td className={cell}>{f2(study.forecast_quality[o].mean_absolute_error_mm)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="list-disc space-y-1 pl-5" data-testid="forecast-rain-limits">
            <li>{tr("Only two seasons of past forecasts exist, so there is no separate validation year.", "পুরোনো পূর্বাভাস মাত্র দুই মৌসুমের, তাই আলাদা যাচাইয়ের বছর নেই।")}</li>
            <li>{tr("One weather model and district centres only; rain over upstream catchments outside Bangladesh is not seen.", "একটি আবহাওয়া মডেল ও শুধু জেলা-কেন্দ্র; বাংলাদেশের বাইরের উজানের বৃষ্টি দেখা যায় না।")}</li>
            <li>{tr("The delay before a forecast reaches users is not modelled, and a model upgrade inside the two years would be invisible.", "পূর্বাভাস ব্যবহারকারীর কাছে পৌঁছানোর বিলম্ব ধরা হয়নি, এবং দুই বছরের মধ্যে মডেল আপগ্রেড থাকলে তা দেখা যায় না।")}</li>
            <li>{tr("Floods are those the satellite can see on pass days, as in the main model.", "বন্যা বলতে স্যাটেলাইট পাসের দিনে যা দেখা যায়, মূল মডেলের মতোই।")}</li>
          </ul>
          <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            <div><dt className="font-bold text-rk-forest">{tr("Rules file", "শর্তের ফাইল")}</dt><dd className="break-all font-mono text-[12px]">{study.protocol_sha256.slice(0, 16)}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Forecast values stored", "সংরক্ষিত পূর্বাভাস-মান")}</dt><dd>{d(study.archive.forecast_values_loaded.toLocaleString("en"))}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr(`Rows covered at ${study.primary_lead_days} days ahead`, `${d(study.primary_lead_days)} দিন আগে কভার করা সারি`)}</dt><dd>{["2024", "2025"].map((y) => `${d(y)}: ${d(study.leads[k].coverage[y].with_forecast_features)}/${d(study.leads[k].coverage[y].eligible_rows)}`).join(" · ")}</dd></div>
          </dl>
        </div>
      </details>
    </section>
  );
}
