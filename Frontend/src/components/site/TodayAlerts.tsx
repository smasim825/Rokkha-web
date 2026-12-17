"use client";

// The home hero's headline numbers: the alerts stored from the real model run, never the simulated week. Before the
// morning run there is no forecast for today yet, so yesterday's is shown under its own date.

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";
import { getStoredAlerts, type StoredAlertList } from "@/services/alerts";
import { addDays, dhakaToday, formatDay } from "@/lib/dates";
import { scopeNote } from "@/lib/dataStatus";
import { toBnNum } from "@/lib/translations";

type State =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "error" }
  | { kind: "ok"; day: string; today: string; data: StoredAlertList };

export function TodayAlerts({ bn }: { bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const num = (v: number) => (bn ? toBnNum(v) : String(v));
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    const today = dhakaToday();
    (async () => {
      for (const day of [today, addDays(today, -1)]) {
        const r = await getStoredAlerts(day);
        if (!live) return;
        if (r.kind === "ok") return setState({ kind: "ok", day, today, data: r.data });
        if (r.kind === "error") return setState({ kind: "error" });
      }
      setState({ kind: "none" });
    })();
    return () => {
      live = false;
    };
  }, []);

  let body: React.ReactNode;
  if (state.kind === "loading") body = <Skeleton className="h-5 w-64" label={tr("Loading the forecast…", "পূর্বাভাস লোড হচ্ছে…")} />;
  else if (state.kind === "error")
    body = (
      <ErrorState title={tr("Forecast temporarily unavailable.", "পূর্বাভাস সাময়িকভাবে পাওয়া যাচ্ছে না।")}>
        {tr("This does not mean there is no risk. In danger call 999.", "এর মানে ঝুঁকি নেই, তা নয়। বিপদে ৯৯৯ নম্বরে ফোন করুন।")}
      </ErrorState>
    );
  else if (state.kind === "none")
    body = (
      <EmptyState title={tr("No recent forecast is available.", "সাম্প্রতিক কোনো পূর্বাভাস নেই।")}>
        {tr("That does not mean there is no risk.", "এর মানে ঝুঁকি নেই, তা নয়।")}
      </EmptyState>
    );
  else {
    const { day, today, data } = state;
    const shown = data.alerts.filter((a) => a.lifecycle?.publishable !== false);
    const danger = shown.filter((a) => a.level === "alert").length;
    const watch = shown.length - danger;
    const month = Number(day.slice(5, 7));
    const inSeason = data.day?.in_tested_season ?? (month >= 4 && month <= 11);
    const date = formatDay(day, bn ? "bn" : "en");
    const isToday = day === today;
    body = (
      <>
        {!isToday && (
          <p className="text-[12.5px] text-rk-muted">{tr(`Today's forecast is not in yet. Latest, for ${date}:`, `আজকের পূর্বাভাস এখনো আসেনি। সর্বশেষ, ${date}:`)}</p>
        )}
        {shown.length > 0 ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[14px]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-[3px] bg-rk-risk-alert" aria-hidden="true" />
              <strong className="text-rk-forest" data-testid="home-danger">{num(danger)}</strong>
              <span className="text-rk-ink">{tr("districts in Danger", "জেলায় বিপদ")}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-[3px] bg-rk-risk-watch" aria-hidden="true" />
              <strong className="text-rk-forest" data-testid="home-watch">{num(watch)}</strong>
              <span className="text-rk-ink">{tr("to Get ready", "জেলায় প্রস্তুত থাকুন")}</span>
            </span>
          </div>
        ) : (
          <p className="mt-1 flex items-center gap-2 text-[18px] font-extrabold text-rk-forest">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-rk-brand" aria-hidden="true" />
            {isToday ? tr("No flood alerts today", "আজ কোনো বন্যার সতর্কতা নেই") : tr("No flood alerts that day", "সেদিন কোনো বন্যার সতর্কতা ছিল না")}
          </p>
        )}
        <p className="mt-1.5 text-[12.5px] leading-snug text-rk-muted">
          {inSeason
            ? shown.length > 0
              ? scopeNote(bn)
              : tr("No alert does not mean no risk. In danger call 999.", "সতর্কতা না থাকা মানে ঝুঁকি নেই, তা নয়। বিপদে ৯৯৯ নম্বরে ফোন করুন।")
            : tr("It is outside flood season. Rokkha's model is tested for April to November and does not issue alerts now. In danger call 999.",
                 "এখন বন্যার মৌসুম নয়। রক্ষার মডেল এপ্রিল থেকে নভেম্বরের জন্য পরীক্ষিত, এখন সতর্কতা দেয় না। বিপদে ৯৯৯ নম্বরে ফোন করুন।")}
        </p>
      </>
    );
  }

  const link = "inline-flex items-center gap-1 text-[13px] font-bold text-rk-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rk-brand";
  return (
    <div className="mt-7 max-w-xl rounded-2xl border border-rk-line bg-white/90 p-4 shadow-xs" data-testid="home-today">
      <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-rk-muted">
        {tr("Across Bangladesh", "সারা বাংলাদেশে")}
        {state.kind === "ok" && ` · ${formatDay(state.day, bn ? "bn" : "en")}`}
      </p>
      <div className="mt-2">{body}</div>
      <div className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-2 border-t border-rk-line pt-3">
        <Link href="/alerts?source=stored" className={link}>{tr("View real forecasts", "আসল পূর্বাভাস দেখুন")}</Link>
        <Link href="/alerts?source=scenario" className={link}>
          {tr("See how it works in a flood", "বন্যার সময় এটি কীভাবে কাজ করে দেখুন")} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
