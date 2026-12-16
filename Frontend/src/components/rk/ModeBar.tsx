"use client";

import React from "react";
import { FlaskConical } from "lucide-react";
import { useScenario } from "@/state/scenario";
import { dataStatusOf } from "@/lib/dataStatus";
import type { CitizenView } from "@/components/SideDashboard";

/**
 * One strip under the site header, on every page, while the server runs the simulated monsoon week
 * (or shows its saved copy). It says, in one place, which pages show simulated levels and which use real
 * information only, so Home and the Flood Map (simulated) never seem to contradict Latest Alerts or
 * Check your safety (real). The mode comes from the server (/scenario), never from the page, so
 * refreshing or moving between pages cannot change it. Nothing is shown in live mode.
 */

export type ModeScope = "simulated" | "real" | "split" | "rescue" | "other";

/** What each page shows while the site is in simulated mode. Only pages whose sources were checked. */
export function scopeOf(view: CitizenView): ModeScope {
  if (view === "overview" || view === "map") return "simulated";
  if (view === "safety") return "real";
  if (view === "alerts") return "split";
  if (view === "rescue") return "rescue";
  return "other";
}

const PAGE: Record<ModeScope, { en: string; bn: string }> = {
  simulated: {
    en: "This page shows the simulated week: its Danger and Get ready districts are not real warnings.",
    bn: "এই পাতায় সিমুলেটেড সপ্তাহ দেখানো হচ্ছে: এর বিপদ ও প্রস্তুত থাকুন জেলাগুলো আসল সতর্কতা নয়।",
  },
  real: {
    en: "This page uses real information only. The simulated week is never part of its answer.",
    bn: "এই পাতা শুধু আসল তথ্য ব্যবহার করে। সিমুলেটেড সপ্তাহ কখনো এর উত্তরের অংশ নয়।",
  },
  split: {
    en: "This page opens on real stored forecasts. The “Simulated scenario” tab is the demonstration week.",
    bn: "এই পাতা আসল সংরক্ষিত পূর্বাভাস দিয়ে খোলে। “সিমুলেটেড পরিস্থিতি” ট্যাবটি প্রদর্শনের সপ্তাহ।",
  },
  rescue: {
    en: "Simulated teams and requests are marked as demo. Real requests appear without personal details.",
    bn: "সিমুলেটেড দল ও অনুরোধ ‘ডেমো’ চিহ্নিত। আসল অনুরোধ ব্যক্তিগত তথ্য ছাড়া দেখানো হয়।",
  },
  other: {
    en: "Each page says which of its numbers are simulated.",
    bn: "প্রতিটি পাতা বলে দেয় এর কোন সংখ্যা সিমুলেটেড।",
  },
};

export function ModeBar({ view, bn }: { view: CitizenView; bn: boolean }) {
  const { week } = useScenario();
  const status = dataStatusOf(week);
  if (status !== "simulated" && status !== "saved") return null;
  const scope = scopeOf(view);
  const tr = (en: string, bnText: string) => (bn ? bnText : en);

  const mode =
    status === "saved"
      ? tr("Saved sample, not live: the server could not be reached.", "সংরক্ষিত নমুনা, লাইভ নয়: সার্ভারে পৌঁছানো যায়নি।")
      : tr(
          "Demonstration mode: Home, the Flood Map and the Command centre show a simulated monsoon week, not real conditions. Current warnings and Check your safety use real information.",
          "প্রদর্শন মোড: হোম, বন্যা মানচিত্র ও কমান্ড সেন্টারে একটি সিমুলেটেড বর্ষা-সপ্তাহ দেখানো হচ্ছে, বাস্তব অবস্থা নয়। “বর্তমান সতর্কতা” ও “আপনার এলাকার ঝুঁকি দেখুন” আসল তথ্য ব্যবহার করে।",
        );

  return (
    <div
      data-testid="mode-bar"
      data-mode={status}
      data-scope={scope}
      role="note"
      aria-label={tr("Information mode", "তথ্যের ধরন")}
      className="border-b border-rk-warning-accent bg-rk-warning-soft"
    >
      <div className="mx-auto flex max-w-[1360px] items-start gap-2 px-3 py-1.5 text-[13px] leading-snug text-rk-ink sm:px-6 md:px-8">
        <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-rk-warning" aria-hidden="true" />
        <p className="min-w-0">
          {/* Phones: the mode in two words, then what this page shows. Wider screens: the whole picture. */}
          <span className="font-bold text-rk-warning sm:hidden">
            {status === "saved" ? tr("Saved sample, not live.", "সংরক্ষিত নমুনা, লাইভ নয়।") : tr("Demonstration mode.", "প্রদর্শন মোড।")}
          </span>
          <span className="hidden font-bold text-rk-warning sm:inline">{mode}</span>{" "}
          <span data-testid="mode-bar-page">{bn ? PAGE[scope].bn : PAGE[scope].en}</span>
        </p>
      </div>
    </div>
  );
}
