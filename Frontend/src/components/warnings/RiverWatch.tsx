"use client";

// River flow at the followed river sites: past days solid, forecast days dashed, the chosen day marked.

import React, { useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Waves } from "lucide-react";
import { getScenarioRivers, type RiverSeries } from "@/services/scenario";
import { LEVELS } from "@/lib/levels";
import { DISTRICTS_BN, toBnNum } from "@/lib/translations";

const W = 240;
const H = 56;

const tidy = (s: string) => s.replace(" area river (name not verified)", " river");

export function RiverWatch({ day, bn, onPick }: { day: string; bn: boolean; onPick: (pcode: string) => void }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const num = (v: number | string) => (bn ? toBnNum(String(v)) : String(v));
  const [rivers, setRivers] = useState<RiverSeries[]>([]);
  useEffect(() => {
    getScenarioRivers().then(setRivers).catch(() => {});
  }, []);

  const date = (iso: string) => num(new Date(`${iso}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }));

  const cards = rivers
    .map((full) => {
      // The last three weeks and the forecast: the rise is readable and old history does not flatten it.
      const at = full.series.findIndex((p) => p.date === day);
      const r = { ...full, series: full.series.slice(Math.max(0, at - 21)) };
      const i = r.series.findIndex((p) => p.date === day);
      if (i < 0) return null;
      const now = r.series[i].value;
      const before = i > 0 ? r.series[i - 1].value : now;
      const peak = r.series.reduce((a, b) => (b.value > a.value ? b : a));
      return { r, i, now, change: before ? Math.round(((now - before) / before) * 100) : 0, peak };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .sort((a, b) => b.change - a.change);

  if (!cards.length) return null;

  return (
    <section aria-labelledby="rk-w-rivers" className="rounded-2xl border border-rk-line bg-rk-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rk-line px-4 py-3">
        <h2 id="rk-w-rivers" className="inline-flex items-center gap-2 font-display text-rk-heading text-rk-forest">
          <Waves className="h-5 w-5 text-rk-brand" aria-hidden="true" /> {tr("Rivers to watch", "নজরে রাখার নদী")}
        </h2>
        <p className="text-rk-small text-rk-muted">{tr("River flow, fastest rising first · solid: past · dashed: forecast", "নদীর প্রবাহ, দ্রুত বাড়ছে আগে · সরল রেখা: আগের · ভাঙা রেখা: পূর্বাভাস")}</p>
      </div>
      <ul className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-3">
        {cards.map(({ r, i, now, change, peak }) => {
          const values = r.series.map((p) => p.value);
          const lo = Math.min(...values);
          const span = Math.max(...values) - lo || 1;
          const x = (k: number) => (k / (r.series.length - 1)) * W;
          const y = (v: number) => H - 6 - ((v - lo) / span) * (H - 12);
          const line = (from: number, to: number) => r.series.slice(from, to + 1).map((p, k) => `${k ? "L" : "M"}${x(from + k).toFixed(1)} ${y(p.value).toFixed(1)}`).join("");
          const first = r.series.findIndex((p) => p.forecast);
          const split = first < 0 ? r.series.length - 1 : Math.max(0, first - 1);
          const rising = change > 0;
          return (
            <li key={r.site_id}>
              <button type="button" onClick={() => onPick(r.district_pcode)} className="w-full rounded-xl border border-rk-line p-3 text-left transition hover:border-rk-brand hover:shadow-card">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate text-rk-body font-bold text-rk-forest">{tidy(r.river ?? r.name)}</span>
                    <span className="block truncate text-rk-small text-rk-muted">{tr("At", "স্থান:")} {tidy(r.name.split(" near ").pop()!)}{bn && DISTRICTS_BN[r.district_pcode] ? ` · ${DISTRICTS_BN[r.district_pcode]}` : ""}</span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-0.5 text-rk-small font-bold" style={{ color: rising ? LEVELS.danger.ink : LEVELS.low.ink }}>
                    {change !== 0 && (rising ? <ArrowUpRight className="h-4 w-4" aria-hidden="true" /> : <ArrowDownRight className="h-4 w-4" aria-hidden="true" />)}
                    {change > 0 ? "+" : ""}{num(change)}%
                  </span>
                </span>
                <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-2 h-14 w-full" aria-hidden="true">
                  <path d={`${line(0, r.series.length - 1)}L${W} ${H}L0 ${H}Z`} fill="#4F8FA3" opacity={0.12} />
                  <path d={line(0, split)} fill="none" stroke="#2F7A8C" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                  <path d={line(split, r.series.length - 1)} fill="none" stroke="#2F7A8C" strokeWidth={2} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
                  <line x1={x(i)} x2={x(i)} y1={0} y2={H} stroke="#173D32" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                </svg>
                <span className="mt-1 flex items-baseline justify-between gap-2 text-rk-small">
                  <span className="font-display font-bold text-rk-forest">{num(Math.round(now).toLocaleString("en-GB"))} {tr("m³/s", "ঘনমিটার/সে.")}</span>
                  <span className="text-rk-muted">{tr("Peak", "সর্বোচ্চ")} {date(peak.date)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
