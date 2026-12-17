"use client";

import React, { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { useScenario } from "@/state/scenario";
import { dataStatusOf } from "@/lib/dataStatus";
import type { CitizenView } from "@/components/SideDashboard";

/**
 * One strip under the site header, on every page, while the server runs the simulated monsoon week
 * (or shows its saved copy). It says, in one place, which pages show simulated levels and which use real
 * information only, so the simulated pages never seem to contradict Check your safety or the
 * Real forecasts tab of Alerts. The mode comes from the server (/scenario), never from the page, so
 * refreshing or moving between pages cannot change it. Nothing is shown in live mode.
 */

export type ModeScope = "simulated" | "real" | "split" | "rescue" | "other";

/** What each page shows while the site is in simulated mode. Only pages whose sources were checked. */
export function scopeOf(view: CitizenView): ModeScope {
  if (view === "overview") return "simulated";
  if (view === "map") return "split";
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
    en: "This page opens on the simulated week. Real stored forecasts are on the “Real forecasts” tab.",
    bn: "এই পাতা সিমুলেটেড সপ্তাহ দিয়ে খোলে। আসল সংরক্ষিত পূর্বাভাস আছে “আসল পূর্বাভাস” ট্যাবে।",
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
  // The flood map opens on real data; its Map layers menu can switch it to the simulated week.
  const [mapLayer, setMapLayer] = useState<string>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("layer")) ?? "situation");
  useEffect(() => {
    const on = (e: Event) => setMapLayer((e as CustomEvent<string>).detail);
    window.addEventListener("rokkha:map-layer", on);
    return () => window.removeEventListener("rokkha:map-layer", on);
  }, []);
  const status = dataStatusOf(week);
  if (status !== "simulated" && status !== "saved") return null;
  const mapIsReal = view === "map" && mapLayer !== "forecast";
  const scope = view === "map" && !mapIsReal ? "simulated" : scopeOf(view);
  const tr = (en: string, bnText: string) => (bn ? bnText : en);

  const mode =
    status === "saved"
      ? tr("Saved sample, not live: the server could not be reached.", "সংরক্ষিত নমুনা, লাইভ নয়: সার্ভারে পৌঁছানো যায়নি।")
      : tr(
          "Demonstration mode: Home, Alerts and the Command centre show a simulated monsoon week, not real conditions. The Flood Map and Check your safety use real information.",
          "প্রদর্শন মোড: হোম, সতর্কতা ও কমান্ড সেন্টারে একটি সিমুলেটেড বর্ষা-সপ্তাহ দেখানো হচ্ছে, বাস্তব অবস্থা নয়। বন্যা মানচিত্র ও “আপনার এলাকার ঝুঁকি দেখুন” আসল তথ্য ব্যবহার করে।",
        );

  // The map is a full-screen tool: one short line, with the emergency numbers always in view.
  const onMap = view === "map" && status === "simulated";
  const pageText = onMap
    ? mapIsReal ? tr("Not an official warning.", "এটি সরকারি সতর্কবার্তা নয়।") : tr("Not an official warning.", "বিপদ ও প্রস্তুত থাকুন আসল সতর্কতা নয়। এটি সরকারি সতর্কবার্তা নয়।")
    : bn ? PAGE[scope].bn : PAGE[scope].en;
  const modeText = !onMap ? mode : mapIsReal
    ? tr("Demonstration mode is on, but this map is coloured from real data.", "প্রদর্শন মোড চালু, তবে এই মানচিত্র প্রকৃত তথ্য থেকে রঙ করা।")
    : tr("Demonstration mode: a simulated week, not real conditions.", "প্রদর্শন মোড: একটি সিমুলেটেড বর্ষা-সপ্তাহ, বাস্তব অবস্থা নয়।");

  return (
    <div
      data-testid="mode-bar"
      data-mode={status}
      data-scope={scope}
      role="note"
      aria-label={tr("Information mode", "তথ্যের ধরন")}
      className="border-b border-rk-warning-accent bg-rk-warning-soft"
    >
      <div className={`mx-auto flex items-start gap-2 ${onMap ? "max-w-none" : "max-w-[1360px]"} px-3 py-1.5 text-[13px] leading-snug text-rk-ink sm:px-6 md:px-8`}>
        <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-rk-warning" aria-hidden="true" />
        <p className="min-w-0">
          {/* Phones: the mode in two words, then what this page shows. Wider screens: the whole picture. */}
          <span className="font-bold text-rk-warning sm:hidden">
            {status === "saved" ? tr("Saved sample, not live.", "সংরক্ষিত নমুনা, লাইভ নয়।") : tr("Demonstration mode.", "প্রদর্শন মোড।")}
          </span>
          <span className="hidden font-bold text-rk-warning sm:inline">{modeText}</span>{" "}
          <span data-testid="mode-bar-page">{pageText}</span>
          {onMap && (
            <span className="ml-2 whitespace-nowrap font-bold text-rk-forest">
              {tr("Emergency 999 · Flood warnings 1090", "জরুরি ৯৯৯ · বন্যার সতর্কবার্তা ১০৯০")}
            </span>
          )}
        </p>
      </div>
    </div>
  );
}
