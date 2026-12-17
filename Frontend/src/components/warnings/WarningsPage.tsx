"use client";

// The Alerts page. Two clearly separate sources on their own tabs: the week view (AlertsWeek) and the alerts the
// server stored from real model runs (StoredAlerts). They are never mixed on one screen.

import React, { useState } from "react";
import { useScenario } from "@/state/scenario";
import { Skeleton } from "../rk/States";
import { AlertsWeek } from "./AlertsWeek";
import { StoredAlerts } from "./StoredAlerts";

type View = "map" | "shelters";

interface Props {
  bn: boolean;
  /** Opens the district report (the same dialog as the map's). */
  onOpenReport: (pcode: string, name: string) => void;
  onNavigate: (view: View) => void;
}

type Source = "stored" | "scenario";

/**
 * Two clearly separate sources, switched by the person and kept in the address (?source=scenario|stored):
 *  scenario the labelled simulated week. It opens first while the server is in demonstration mode;
 *  stored   the alerts the server stored from real model runs, with their lifecycle and history. It opens first
 *           in live mode, when the week cannot be loaded, and for any link to a stored day (?adate=).
 */
export function WarningsPage(props: Props) {
  const { bn } = props;
  const tr = (en: string, b: string) => (bn ? b : en);
  const { week, failed } = useScenario();
  const [chosen, setSource] = useState<Source | null>(() => {
    if (typeof window === "undefined") return null;
    const q = new URLSearchParams(window.location.search);
    const asked = q.get("source");
    if (asked === "scenario" || asked === "stored") return asked;
    return q.has("adate") ? "stored" : null;
  });
  const source: Source | null = chosen ?? (week ? (week.simulated ? "scenario" : "stored") : failed ? "stored" : null);

  const choose = (next: Source) => {
    setSource(next);
    const url = new URL(window.location.href);
    url.searchParams.set("source", next);
    window.history.replaceState(window.history.state, "", url);
  };

  const tab = (id: Source, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={source === id}
      onClick={() => choose(id)}
      className={`rounded-lg px-3 py-1.5 text-[13.5px] font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand ${source === id ? "bg-rk-brand-strong text-white" : "text-rk-forest hover:bg-rk-secondary"}`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      {/* One page title for both sources (it matches the menu); the tabs below say which source is shown. */}
      <header>
        <h1 className="font-display text-rk-title text-rk-forest">{tr("Alerts", "সতর্কতা")}</h1>
        <p className="mt-0.5 max-w-3xl text-rk-small text-rk-muted">
          {tr("District flood alerts from Rokkha's model. Real stored forecasts and the simulated demonstration week are kept on separate tabs and never mixed.",
              "রক্ষা মডেলের জেলাভিত্তিক বন্যার সতর্কতা। আসল সংরক্ষিত পূর্বাভাস আর সিমুলেটেড প্রদর্শনী সপ্তাহ আলাদা ট্যাবে থাকে, কখনো মেশানো হয় না।")}
        </p>
      </header>
      <div role="tablist" aria-label={tr("Where the alerts come from", "সতর্কবার্তা কোথা থেকে আসছে")} className="inline-flex gap-1 rounded-xl border border-rk-line bg-white p-1">
        {tab("scenario", tr("Simulated scenario", "সিমুলেটেড পরিস্থিতি"))}
        {tab("stored", tr("Real forecasts", "আসল পূর্বাভাস"))}
      </div>
      {source === null ? <Skeleton className="h-[420px] w-full" label={tr("Loading alerts…", "সতর্কবার্তা লোড হচ্ছে…")} />
        : source === "stored" ? <StoredAlerts bn={bn} onOpenReport={props.onOpenReport} onUseScenario={() => choose("scenario")} />
        : <AlertsWeek {...props} />}
    </div>
  );
}
