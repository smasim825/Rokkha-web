"use client";

// The first thing on the AI Performance page: how well the production model does, next to the two simple rules it
// has to beat, and where it is weak. Every number comes from the served model card (/predictions/model, test years)
// or the saved 2025 check (data/model_check_2025.json). Nothing is rounded up and no "accuracy" is shown.

import React from "react";
import { AlertTriangle } from "lucide-react";

type T = (en: string, bn: string) => string;

interface Scores { model: number | null; persistence: number | null; climatology: number | null }

const COLORS = { model: "#247A5B", persistence: "#B87955", climatology: "#8C8778" };

function Bars({ title, scores, tr, fmt }: { title: string; scores: Scores; tr: T; fmt: (v: number) => string }) {
  const rows: [keyof Scores, string][] = [
    ["model", tr("Rokkha model", "রক্ষা মডেল")],
    ["persistence", tr("Same as the last satellite pass", "শেষ স্যাটেলাইট পাসের মতোই")],
    ["climatology", tr("Usual flood rate for the district", "জেলার স্বাভাবিক বন্যার হার")],
  ];
  return (
    <figure className="min-w-0">
      <figcaption className="text-rk-small font-bold text-rk-forest">{title}</figcaption>
      <ul className="mt-2 space-y-2">
        {rows.map(([key, label]) => {
          const v = scores[key];
          return (
            <li key={key} className="grid grid-cols-[minmax(0,11rem)_1fr_3rem] items-center gap-2 text-rk-small">
              <span className={key === "model" ? "font-bold text-rk-forest" : "text-rk-muted"}>{label}</span>
              <span className="h-3 rounded-full bg-rk-secondary" aria-hidden="true">
                {v != null && <span className="block h-3 rounded-full" style={{ width: `${Math.max(2, v * 100)}%`, background: COLORS[key] }} />}
              </span>
              <span className="text-right font-bold tabular-nums text-rk-forest">{v == null ? tr("n/a", "নেই") : fmt(v)}</span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

export function PerformanceSummary({ meta, check2025, tr, num }: { meta: any; check2025: any; tr: T; num: (v: number | string) => string }) {
  const t = meta?.test_results;
  if (!t) {
    return (
      <section aria-labelledby="rk-ai-results" className="mt-6 rounded-2xl border border-rk-line bg-white p-4 md:p-5">
        <h2 id="rk-ai-results" className="text-rk-heading font-extrabold text-rk-forest">{tr("How well it works", "এটি কতটা ভালো কাজ করে")}</h2>
        <p className="mt-1 text-rk-small text-rk-muted">{tr("The model's results could not be loaded from the server. Nothing is shown in their place.", "সার্ভার থেকে মডেলের ফলাফল আনা যায়নি। এর বদলে কিছু দেখানো হচ্ছে না।")}</p>
      </section>
    );
  }
  const fmt = (v: number) => num(v.toFixed(2));
  const test: Scores = { model: t.model?.pr_auc ?? null, persistence: t.baseline_persistence?.pr_auc ?? null, climatology: t.baseline_climatology?.pr_auc ?? null };
  const later: Scores = { model: check2025?.model?.pr_auc ?? null, persistence: check2025?.persistence?.pr_auc ?? null, climatology: check2025?.climatology?.pr_auc ?? null };
  const onset = t.onset_days?.model;
  const rate = t.model?.flood_rate;
  const noSat = t.without_satellite_inputs?.test?.pr_auc;
  const years = (check2025?.years as number[] | undefined)?.join(", ") ?? "2025";

  return (
    <section aria-labelledby="rk-ai-results" className="mt-6 rounded-2xl border border-rk-line bg-white p-4 md:p-6">
      <h2 id="rk-ai-results" className="text-[22px] font-extrabold text-rk-forest md:text-[26px]">{tr("How well it works", "এটি কতটা ভালো কাজ করে")}</h2>
      <p className="mt-1 max-w-3xl text-rk-body text-rk-ink">
        {tr(
          "The model has to beat two simple rules. It ranks flood days better than both, but its lead over “same as the last satellite pass” is small: most of what it knows comes from that pass.",
          "মডেলকে দুটি সহজ নিয়মকে হারাতে হয়। এটি দুটির চেয়েই ভালোভাবে বন্যার দিন চিহ্নিত করে, কিন্তু “শেষ স্যাটেলাইট পাসের মতোই” নিয়মের চেয়ে এগিয়ে থাকা সামান্য: এর জ্ঞানের বেশিরভাগ ওই পাস থেকেই আসে।",
        )}
      </p>

      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <Bars title={tr(`Test years ${meta?.years?.test ?? "2023–2024"} (PR-AUC)`, `পরীক্ষার বছর ${meta?.years?.test ?? "২০২৩–২০২৪"} (PR-AUC)`)} scores={test} tr={tr} fmt={fmt} />
        <Bars title={tr(`Later check, ${years} (PR-AUC)`, `পরবর্তী যাচাই, ${num(years)} (PR-AUC)`)} scores={later} tr={tr} fmt={fmt} />
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div data-testid="ai-onset" className="rounded-xl border border-rk-warning-accent bg-rk-warning-soft p-4">
          <h3 className="flex items-center gap-2 text-rk-body font-extrabold text-rk-warning">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            {tr("Weak at new floods", "নতুন বন্যায় দুর্বল")}
          </h3>
          {onset ? (
            <p className="mt-1 text-rk-small text-rk-ink">
              {tr(
                `On days when the last satellite pass saw no flood, PR-AUC falls to ${fmt(onset.pr_auc)}. Of ${onset.floods} new floods in the test years, the Danger level caught ${onset.at_alert?.floods_caught ?? "n/a"} and Get ready caught ${onset.at_watch?.floods_caught ?? "n/a"} (with ${onset.at_watch?.false_alarms ?? "n/a"} false alarms). Rokkha is not a reliable early warning for floods that have not started.`,
                `যেদিন শেষ স্যাটেলাইট পাসে বন্যা ছিল না, সেদিন PR-AUC নেমে আসে ${fmt(onset.pr_auc)}-এ। পরীক্ষার বছরগুলোর ${num(onset.floods)}টি নতুন বন্যার মধ্যে বিপদ স্তর ধরেছে ${num(onset.at_alert?.floods_caught ?? "-")}টি, প্রস্তুত থাকুন ধরেছে ${num(onset.at_watch?.floods_caught ?? "-")}টি (${num(onset.at_watch?.false_alarms ?? "-")}টি ভুল সতর্কতাসহ)। যে বন্যা এখনও শুরু হয়নি, তার নির্ভরযোগ্য আগাম সতর্কতা রক্ষা নয়।`,
              )}
            </p>
          ) : (
            <p className="mt-1 text-rk-small text-rk-ink">{tr("The new-flood results are not in the served model card.", "নতুন বন্যার ফলাফল মডেল কার্ডে নেই।")}</p>
          )}
        </div>
        <div className="rounded-xl border border-rk-line bg-rk-page p-4">
          <h3 className="text-rk-body font-extrabold text-rk-forest">{tr("What PR-AUC means", "PR-AUC মানে কী")}</h3>
          <p className="mt-1 text-rk-small text-rk-ink">
            {tr(
              `A score from 0 to 1 for how well flood days are ranked above days without flooding; higher is better.${rate ? ` Floods were seen on only ${num((rate * 100).toFixed(1))}% of district-days, so a rule that always says “no flood” would be right ${num((100 - rate * 100).toFixed(1))}% of the time and still useless.` : ""} That is why Rokkha shows no accuracy figure.${noSat != null ? ` Without satellite inputs the model scores ${fmt(noSat)}.` : ""}`,
              `০ থেকে ১-এর একটি স্কোর: বন্যার দিনগুলো বন্যাহীন দিনের ওপরে কতটা ভালোভাবে সাজানো হয়েছে; বেশি হলে ভালো।${rate ? ` জেলা-দিনের মাত্র ${num((rate * 100).toFixed(1))}% দিনে বন্যা দেখা গেছে, তাই সবসময় “বন্যা নেই” বলা একটি নিয়ম ${num((100 - rate * 100).toFixed(1))}% সময় ঠিক হয়েও অকেজো।` : ""} এ কারণে রক্ষা কোনো নির্ভুলতার হার দেখায় না।${noSat != null ? ` স্যাটেলাইট তথ্য ছাড়া মডেলের স্কোর ${fmt(noSat)}।` : ""}`,
            )}
          </p>
        </div>
      </div>

      <p className="mt-4 text-rk-small text-rk-muted">
        {tr(
          `These are the production model's results (${meta?.model_version ?? "version not loaded"}), for the day ahead only; 48 h and 72 h have not been validated. The research panels under Results are experiments and are not used for warnings.`,
          `এগুলো চালু থাকা মডেলের ফলাফল (${meta?.model_version ?? "সংস্করণ লোড হয়নি"}), শুধু আগামী দিনের জন্য; ৪৮ ও ৭২ ঘণ্টা যাচাই হয়নি। ফলাফলের নিচের গবেষণা অংশগুলো পরীক্ষা মাত্র, সতর্কতায় ব্যবহৃত হয় না।`,
        )}
      </p>
    </section>
  );
}
