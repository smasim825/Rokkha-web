"use client";

// "A second look": the evaluation we re-ran ourselves on the model that is serving. It states plainly what the
// numbers do and do not show, including where the first look over-claimed. Hidden when the server has no review.

import React, { useEffect, useState } from "react";
import { FlaskConical, ShieldAlert } from "lucide-react";
import { getModelReview, type ModelReview } from "../../services/modelReview";
import { toBnNum } from "../../lib/translations";
import { ExperimentalCandidate } from "./ExperimentalCandidate";
import { LeadTimeResearch } from "./LeadTimeResearch";
import { ForecastRainResearch } from "./ForecastRainResearch";

type T = (en: string, bn: string) => string;


export function ModelSecondLook({ tr, bn = false }: { tr: T; bn?: boolean }) {
  const d = (v: string | number) => (bn ? toBnNum(String(v)) : String(v));
  const pct = (v: number) => d(`${Math.round(v * 100)}%`);
  const signed = (v: number) => d(`${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`);
  const [review, setReview] = useState<ModelReview | null | undefined>(undefined);
  useEffect(() => { getModelReview().then(setReview); }, []);
  if (!review) return null; // loading, or an older server: nothing to claim

  const a = review.threshold_audit;
  const rows: { en: string; bn: string; p: typeof a.validation_2022 }[] = [
    { en: "2022", bn: "২০২২", p: a.validation_2022 },
    { en: "2023–24", bn: "২০২৩–২৪", p: a.test_2023_2024 },
    { en: "2025", bn: "২০২৫", p: a.check_2025 },
  ];
  const edge = review.edge_over_persistence.test_2023_2024;
  const edge25 = review.edge_over_persistence.check_2025;
  const jan = review.month_sensitivity.if_month_were["1"];
  const cell = "px-1.5 py-2 text-right tabular-nums";

  return (
    <section aria-labelledby="rk-second-look" className="mt-8 rounded-2xl border border-rk-line bg-white p-5 md:p-6">
      <h3 id="rk-second-look" className="flex items-center gap-2 text-[20px] font-extrabold text-rk-forest">
        <FlaskConical className="h-5 w-5 text-rk-brand" aria-hidden="true" />
        {tr("A second look at the model", "মডেলের দ্বিতীয় পরীক্ষা")}
      </h3>
      <p className="mt-1 max-w-3xl text-[14px] text-rk-muted">
        {tr(
          `We re-trained the model from scratch, reproduced its published numbers, and tried ${d(review.candidates.length - 2)} alternatives. Nothing beat it on the 2022 year that choices are allowed to use, so the model is unchanged.`,
          `আমরা মডেলটি শুরু থেকে আবার প্রশিক্ষণ দিয়ে প্রকাশিত সংখ্যা মিলিয়েছি এবং ${d(review.candidates.length - 2)}টি বিকল্প চেষ্টা করেছি। যে ২০২২ সালে সিদ্ধান্ত নেওয়া অনুমোদিত, তাতে কোনোটিই এটিকে হারায়নি; তাই মডেল অপরিবর্তিত।`,
        )}
      </p>

      {!review.applies_to_current_model && (
        <p role="alert" className="mt-3 flex gap-2 rounded-lg border border-[#F3D89A] bg-[#FFFBEB] p-3 text-[13.5px] text-rk-ink">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
          {tr("This review was run on an earlier model file. Treat the numbers below as out of date until it is re-run.", "এই পর্যালোচনা আগের একটি মডেল-ফাইলের ওপর চালানো। আবার না চালানো পর্যন্ত নিচের সংখ্যাগুলোকে পুরোনো ধরুন।")}
        </p>
      )}
      {!review.today_in_validated_season && (
        <p className="mt-3 flex gap-2 rounded-lg border border-rk-line bg-rk-page p-3 text-[13.5px] text-rk-ink">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rk-clay-text" aria-hidden="true" />
          {tr(
            "Today is outside April to November, the months the model was tested on. Winter results have not been checked, so alerts for these days are withheld from publication.",
            "আজ এপ্রিল থেকে নভেম্বরের বাইরে, যে মাসগুলোতে মডেল পরীক্ষিত। শীতের ফল যাচাই হয়নি, তাই এই দিনগুলোর সতর্কতা প্রকাশ থেকে আটকে রাখা হয়।",
          )}
        </p>
      )}

      <h4 className="mt-6 text-[15px] font-extrabold text-rk-forest">{tr("How many floods the Get-ready level catches", "“প্রস্তুত থাকুন” স্তর কতগুলো বন্যা ধরে")}</h4>
      <p className="mt-1 max-w-3xl text-[13.5px] text-rk-ink">
        {tr(
          "The cut-off was set so that 80% of 2022's floods would be caught. That held in 2022, the year it was set on, but not in the new years 2023–24 and 2025: there it catches about six in ten, and more than half of Get-ready days are false alarms.",
          "সীমাটি এমনভাবে ঠিক হয়েছিল যাতে ২০২২ সালের ৮০% বন্যা ধরা পড়ে। যে ২০২২ সালে সীমা ঠিক হয়েছিল তাতে মিলেছে, কিন্তু নতুন বছর ২০২৩–২৪ ও ২০২৫-এ মেলেনি: প্রায় দশটির মধ্যে ছয়টি ধরা পড়ে, আর “প্রস্তুত থাকুন” দিনের অর্ধেকের বেশি ভুল সতর্কতা।",
        )}
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-[12.5px] sm:text-[13.5px]">
          <caption className="sr-only">{tr("Recall and precision by year and level", "বছর ও স্তর অনুযায়ী ধরা-পড়া ও নির্ভুলতা")}</caption>
          <thead>
            <tr className="text-rk-forest">
              <td />
              <th scope="colgroup" colSpan={2} className="border-b border-rk-line px-2 py-1.5 text-center font-bold">{tr("Get ready", "প্রস্তুত থাকুন")}</th>
              <th scope="colgroup" colSpan={2} className="border-b border-rk-line px-2 py-1.5 text-center font-bold">{tr("Danger", "বিপদ")}</th>
            </tr>
            <tr className="border-b border-rk-line text-left text-rk-muted">
              <th scope="col" className="px-2 py-2 font-semibold">{tr("Period", "সময়")}</th>
              {[0, 1].map((g) => (
                <React.Fragment key={g}>
                  <th scope="col" className="px-1.5 py-2 text-right font-semibold">{tr("Caught", "ধরা")}</th>
                  <th scope="col" className="px-1.5 py-2 text-right font-semibold">{tr("Right", "সঠিক")}</th>
                </React.Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.en} className="border-b border-rk-line/60">
                <th scope="row" className="px-2 py-2 text-left font-medium text-rk-ink">{tr(r.en, r.bn)}</th>
                <td className={cell}>{pct(r.p.watch.recall)}</td>
                <td className={cell}>{pct(r.p.watch.precision)}</td>
                <td className={cell}>{pct(r.p.alert.recall)}</td>
                <td className={cell}>{pct(r.p.alert.precision)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12.5px] text-rk-muted">{tr("Caught: share of real floods that were flagged. Right: share of flagged days that were real floods. Real means seen by a satellite pass.", "ধরা: বাস্তব বন্যার যত অংশ চিহ্নিত হয়েছে। সঠিক: চিহ্নিত দিনের যত অংশ সত্যিই বন্যা ছিল। বাস্তব মানে স্যাটেলাইট পাসে দেখা।")}</p>

      <div className="mt-6 grid gap-x-8 gap-y-5 md:grid-cols-2">
        <div>
          <h4 className="text-[15px] font-extrabold text-rk-forest">{tr("Is it better than “same as last satellite pass”?", "“শেষ স্যাটেলাইট পাসের মতোই” ধরার চেয়ে কি ভালো?")}</h4>
          <p className="mt-1 text-[13.5px] leading-relaxed text-rk-ink">
            {tr(
              `Ahead by ${signed(edge.mean_difference)} (2023–24) and ${signed(edge25.mean_difference)} (2025) on the main score, but the margin of error reaches below zero (${signed(edge.ci95[0])} to ${signed(edge.ci95[1])}). We treat it as promising, not proven.`,
              `প্রধান স্কোরে ${signed(edge.mean_difference)} (২০২৩–২৪) ও ${signed(edge25.mean_difference)} (২০২৫) এগিয়ে, কিন্তু ত্রুটির সীমা শূন্যের নিচে নামে (${signed(edge.ci95[0])} থেকে ${signed(edge.ci95[1])})। আমরা একে সম্ভাবনাময় ধরি, প্রমাণিত নয়।`,
            )}
          </p>
        </div>
        <div>
          <h4 className="text-[15px] font-extrabold text-rk-forest">{tr("Does the calendar drive the answer?", "ক্যালেন্ডারই কি উত্তর ঠিক করছে?")}</h4>
          <p className="mt-1 text-[13.5px] leading-relaxed text-rk-ink">
            {tr(
              `With identical weather, relabelling the days as January raises the average chance by ${d(Math.round((jan.change_vs_real_month / review.month_sensitivity.real_months_mean_probability) * 100))}%. The month matters, so winter output cannot be trusted yet.`,
              `একই আবহাওয়ায় দিনগুলোকে জানুয়ারি ধরলে গড় সম্ভাবনা ${d(Math.round((jan.change_vs_real_month / review.month_sensitivity.real_months_mean_probability) * 100))}% বাড়ে। মাসের প্রভাব আছে, তাই শীতের ফল এখনই ভরসাযোগ্য নয়।`,
            )}
          </p>
        </div>
      </div>

      {review.river_inputs?.link_classes && (() => {
        const c = review.river_inputs!.link_classes!;
        const doubtful = c.not_local + c.nearby_unverified + c.unavailable;
        const a = review.river_inputs!.candidates.find((x) => x.name.startsWith("A."));
        const hid = review.river_inputs!.candidates.find((x) => x.name.includes("not_local"));
        return (
          <div className="mt-6" data-testid="river-inputs-note">
            <h4 className="text-[15px] font-extrabold text-rk-forest">{tr("Where the river numbers come from", "নদীর সংখ্যাগুলো কোথা থেকে আসে")}</h4>
            <p className="mt-1 text-[13.5px] leading-relaxed text-rk-ink">
              {tr(
                `Each district's river input is the nearest of nine model river points, chosen by distance. Only ${d(c.verified_local)} districts have a point that is inside them and on a river that crosses them, and ${d(c.verified_catchment)} more are linked through the river network. For ${d(doubtful)} districts the point is not shown to be connected, and for ${d(c.not_local)} it is more than 50 km away. The river figure there is regional context, not a reading of the local river.`,
                `প্রতিটি জেলার নদী-ইনপুট হলো নয়টি মডেল-নদী-বিন্দুর মধ্যে দূরত্বে সবচেয়ে কাছেরটি। মাত্র ${d(c.verified_local)}টি জেলার বিন্দু জেলার ভেতরে ও জেলার ওপর দিয়ে যাওয়া নদীতে, আর ${d(c.verified_catchment)}টি নদী-ব্যবস্থার মাধ্যমে যুক্ত। ${d(doubtful)}টি জেলার বিন্দু যুক্ত বলে প্রমাণিত নয়, ${d(c.not_local)}টির বিন্দু ৫০ কিমির বেশি দূরে। সেখানে নদীর সংখ্যা আঞ্চলিক প্রেক্ষাপট, স্থানীয় নদীর মাপ নয়।`,
              )}
            </p>
            {a?.test_pr_auc != null && hid?.test_pr_auc != null && (
              <p className="mt-2 text-[13.5px] leading-relaxed text-rk-ink">
                {tr(
                  `We tested hiding the river inputs where the link is not local. The main score fell from ${d(a.test_pr_auc.toFixed(2))} to ${d(hid.test_pr_auc.toFixed(2))} (2023–24), so the model is unchanged: the river figures still carry useful regional signal.`,
                  `যেখানে সংযোগ স্থানীয় নয়, সেখানে নদীর ইনপুট লুকিয়ে পরীক্ষা করেছি। প্রধান স্কোর ${d(a.test_pr_auc.toFixed(2))} থেকে নেমে ${d(hid.test_pr_auc.toFixed(2))} হয়েছে (২০২৩–২৪), তাই মডেল অপরিবর্তিত: নদীর সংখ্যাগুলো এখনও কাজের আঞ্চলিক সংকেত দেয়।`,
                )}
              </p>
            )}
          </div>
        );
      })()}

      {review.missed_floods?.applies_to_current_model && (() => {
        const [t, c] = review.missed_floods!.periods;
        const g = t.missed.primary_cause_group;
        const at = (p: typeof t, key: string) => p.threshold_counterfactual[key];
        const l15 = at(t, "0.1500"), l12 = at(t, "0.1200");
        const pc = (v: number) => `${d(Math.round(v * 100))}%`;
        return (
          <div className="mt-6" data-testid="missed-floods-note">
            <h4 className="text-[15px] font-extrabold text-rk-forest">{tr("Why some floods are missed", "কিছু বন্যা কেন ধরা পড়ে না")}</h4>
            <p className="mt-1 text-[13.5px] leading-relaxed text-rk-ink">
              {tr(
                `At the Get ready line the model caught ${d(t.at_watch.floods_caught)} of ${d(t.floods)} floods in 2023–24 (${pc(t.at_watch.recall)}) and raised ${d(t.at_watch.false_alarms)} false alarms. In 2025 it caught ${d(c.at_watch.floods_caught)} of ${d(c.floods)} (${pc(c.at_watch.recall)}).`,
                `“প্রস্তুত থাকুন” রেখায় মডেল ২০২৩–২৪ সালে ${d(t.floods)}টি বন্যার মধ্যে ${d(t.at_watch.floods_caught)}টি ধরেছে (${pc(t.at_watch.recall)}) এবং ${d(t.at_watch.false_alarms)}টি ভুল সতর্কতা দিয়েছে। ২০২৫ সালে ${d(c.floods)}টির মধ্যে ${d(c.at_watch.floods_caught)}টি (${pc(c.at_watch.recall)})।`,
              )}
            </p>
            <p className="mt-2 text-[13.5px] leading-relaxed text-rk-ink">
              {tr(
                `Of the ${d(t.missed.count)} floods missed in 2023–24, we traced ${d(g.data_quality ?? 0)} to the data (floods only just over the satellite’s 10% line, or a pass that saw little of the district), ${d(g.alert_policy ?? 0)} to the Get ready line sitting just above the model’s score, ${d(g.model_limit ?? 0)} to the model scoring low although it had signal, and ${d(g.feature_limit ?? 0)} to floods that nothing in its inputs pointed at. In 2025, ${d(c.missed.primary_cause_group.data_quality ?? 0)} of ${d(c.missed.count)} misses were barely-over-the-line floods.`,
                `২০২৩–২৪-এর ${d(t.missed.count)}টি অধরা বন্যার মধ্যে ${d(g.data_quality ?? 0)}টি তথ্যের কারণে (স্যাটেলাইটের ১০% রেখার সামান্য ওপরের বন্যা, অথবা যে পাস জেলার সামান্যই দেখেছে), ${d(g.alert_policy ?? 0)}টি “প্রস্তুত থাকুন” রেখা মডেলের স্কোরের একটু ওপরে থাকায়, ${d(g.model_limit ?? 0)}টি সংকেত থাকা সত্ত্বেও মডেলের কম স্কোরে, আর ${d(g.feature_limit ?? 0)}টি এমন বন্যা যার দিকে ইনপুটে কিছুই ইঙ্গিত করেনি। ২০২৫-এ ${d(c.missed.count)}টির মধ্যে ${d(c.missed.primary_cause_group.data_quality ?? 0)}টি রেখার সামান্য ওপরের বন্যা।`,
              )}
            </p>
            {l15 && l12 && (
              <p className="mt-2 text-[13.5px] leading-relaxed text-rk-ink">
                {tr(
                  `Moving the line is a trade, not a fix: at 0.15 the model would have caught ${d(l15.floods_caught)} floods with ${d(l15.false_alarms)} false alarms, and at 0.12 it would have caught ${d(l12.floods_caught)} with ${d(l12.false_alarms)}. The line has not been changed. That needs approval and a new model version.`,
                  `রেখা সরানো সমাধান নয়, একটি বিনিময়: ০.১৫-তে মডেল ${d(l15.floods_caught)}টি বন্যা ধরত, ভুল সতর্কতা ${d(l15.false_alarms)}টি; ০.১২-তে ${d(l12.floods_caught)}টি ধরত, ভুল সতর্কতা ${d(l12.false_alarms)}টি। রেখা বদলানো হয়নি। এর জন্য অনুমোদন ও নতুন মডেল-সংস্করণ দরকার।`,
                )}
              </p>
            )}
            <p className="mt-2 text-[12.5px] text-rk-muted">{tr("The causes are a transparent rule-based sort, not proof. Nothing about the model was changed.", "কারণগুলো স্বচ্ছ নিয়মে সাজানো, প্রমাণ নয়। মডেলে কিছুই বদলানো হয়নি।")}</p>
          </div>
        );
      })()}

      <details className="mt-6 rounded-lg border border-rk-line">
        <summary className="cursor-pointer px-4 py-3 text-[14px] font-semibold text-rk-forest focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("All models we compared", "তুলনা করা সব মডেল")}</summary>
        <div className="overflow-x-auto px-4 pb-4">
          <table className="w-full min-w-[560px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-rk-line text-left text-rk-muted">
                <th scope="col" className="py-2 font-semibold">{tr("Model", "মডেল")}</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">2022</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">2023–24</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">2025</th>
              </tr>
            </thead>
            <tbody>
              {review.candidates.map((c) => (
                <tr key={c.name} className="border-b border-rk-line/60">
                  <th scope="row" className="py-2 pr-3 text-left font-medium text-rk-ink">{c.name}</th>
                  {[c.validation_pr_auc, c.test_pr_auc, c.check_2025_pr_auc].map((v, i) => <td key={i} className={cell}>{v == null ? "–" : d(v.toFixed(2))}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[12.5px] text-rk-muted">{tr("Main score (PR-AUC): higher is better. Model names are in English. Method: fit 2016–2021, choose on 2022 only, then report 2023–24 and 2025.", "প্রধান স্কোর (PR-AUC): বেশি হলে ভালো। মডেলের নাম ইংরেজিতে। পদ্ধতি: ২০১৬–২০২১-এ প্রশিক্ষণ, শুধু ২০২২-এ বাছাই, তারপর ২০২৩–২৪ ও ২০২৫-এর ফল।")}</p>
        </div>
      </details>
      {review.experimental_candidate && <ExperimentalCandidate exp={review.experimental_candidate} tr={tr} bn={bn} />}
      {review.lead_time_research && <LeadTimeResearch study={review.lead_time_research} tr={tr} bn={bn} />}
      {review.forecast_rain_research && <ForecastRainResearch study={review.forecast_rain_research} tr={tr} bn={bn} />}
    </section>
  );
}
