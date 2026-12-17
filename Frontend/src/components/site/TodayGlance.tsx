"use client";

// Two at-a-glance cards for the home hero, from real stored data only:
//  - rain: every district's GFS forecast total for the next 24 hours;
//  - rivers: modelled GloFAS flow at the river points, compared with three days earlier and the previous 30 days.
// Each card names its kind (forecast / modelled), its source and its age. Missing is shown as missing, never as zero.

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CloudRain, Waves } from "lucide-react";
import { rainSummary, type RainSummary } from "@/services/hydroData";
import { loadStations, type Station } from "@/components/map/riverStations";
import { dhakaToday } from "@/lib/dates";
import { toBnNum } from "@/lib/translations";

/** BMD calls up to 10 mm in a day light rain: above that is worth a look. */
const NOTABLE_MM = 10;

type Load<T> = { kind: "loading" } | { kind: "ok"; data: T } | { kind: "error" };

function ago(iso: string | null | undefined, bn: boolean): string | null {
  if (!iso) return null;
  const h = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000));
  const n = (v: number) => (bn ? toBnNum(v) : String(v));
  if (h < 1) return bn ? "এক ঘণ্টার কম আগে" : "under an hour ago";
  if (h < 48) return bn ? `${n(h)} ঘণ্টা আগে` : `${h} h ago`;
  return bn ? `${n(Math.round(h / 24))} দিন আগে` : `${Math.round(h / 24)} days ago`;
}

function Card({ testid, icon: Icon, iconClass, title, kindLabel, href, children, foot }: {
  testid: string; icon: React.ElementType; iconClass: string; title: string; kindLabel: string; href: string; children: React.ReactNode; foot: string;
}) {
  return (
    <Link
      href={href}
      data-testid={testid}
      className="group block rounded-2xl border border-white/70 bg-white/90 p-4 shadow-lg backdrop-blur-sm transition hover:-translate-y-0.5 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rk-brand"
    >
      <div className="flex items-start gap-3">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${iconClass}`}>
          <Icon className="h-6 w-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-rk-small font-bold text-rk-muted">
            {title}
            <span className="rounded-full bg-rk-page px-2 py-0.5 text-[11px] font-bold text-rk-ink">{kindLabel}</span>
          </p>
          <div className="mt-1 text-rk-ink">{children}</div>
        </div>
        <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-rk-muted transition group-hover:translate-x-0.5 group-hover:text-rk-brand" aria-hidden="true" />
      </div>
      <p className="mt-2 border-t border-rk-line pt-2 text-[11.5px] leading-snug text-rk-muted">{foot}</p>
    </Link>
  );
}

export function TodayGlance({ bn }: { bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const n = (v: number | string) => (bn ? toBnNum(v) : String(v));
  const [rain, setRain] = useState<Load<RainSummary>>({ kind: "loading" });
  const [rivers, setRivers] = useState<Load<Station[]>>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    rainSummary(24).then((d) => live && setRain({ kind: "ok", data: d })).catch(() => live && setRain({ kind: "error" }));
    loadStations(dhakaToday()).then((d) => live && setRivers({ kind: "ok", data: d })).catch(() => live && setRivers({ kind: "error" }));
    return () => { live = false; };
  }, []);

  // Rain: districts with a usable 24 h total; the wettest one; how many pass the notable mark.
  let rainBody: React.ReactNode = <span className="block h-5 w-40 animate-pulse rounded bg-rk-line" aria-label={tr("Loading", "লোড হচ্ছে")} />;
  let rainFoot = tr("Forecast · GFS weather model, one point per district", "পূর্বাভাস · GFS আবহাওয়া মডেল, প্রতি জেলায় একটি বিন্দু");
  if (rain.kind === "error") rainBody = <strong className="text-rk-clay-text">{tr("Rain forecast could not be loaded.", "বৃষ্টির পূর্বাভাস আনা যায়নি।")}</strong>;
  if (rain.kind === "ok") {
    const usable = rain.data.districts.filter((d) => d.total_mm != null && d.hours_covered >= 20);
    const wettest = usable.reduce<(typeof usable)[number] | null>((m, d) => (m == null || (d.total_mm ?? 0) > (m.total_mm ?? 0) ? d : m), null);
    const notable = usable.filter((d) => (d.total_mm ?? 0) >= NOTABLE_MM).length;
    const age = ago(rain.data.latest_fetched_at, bn);
    if (age) rainFoot += tr(` · updated ${age}`, ` · হালনাগাদ ${age}`);
    rainBody = usable.length === 0 ? (
      <strong className="text-rk-clay-text">{tr("No usable rain forecast is stored.", "ব্যবহারযোগ্য বৃষ্টির পূর্বাভাস নেই।")}</strong>
    ) : (
      <>
        <strong className="block text-[17px] leading-snug text-rk-forest">
          {notable > 0
            ? tr(`${notable} of ${usable.length} districts expect ${NOTABLE_MM} mm or more`, `${n(usable.length)}টির মধ্যে ${n(notable)}টি জেলায় ${n(NOTABLE_MM)} মিমি বা বেশি বৃষ্টির সম্ভাবনা`)
            : tr(`No district expects ${NOTABLE_MM} mm or more`, `কোনো জেলায় ${n(NOTABLE_MM)} মিমি বা বেশি বৃষ্টির সম্ভাবনা নেই`)}
        </strong>
        <span className="mt-0.5 block text-rk-small">
          {wettest && (wettest.total_mm ?? 0) > 0
            ? tr(`Wettest: ${wettest.name}, ${wettest.total_mm!.toFixed(1)} mm`, `সবচেয়ে বেশি: ${wettest.name}, ${n(wettest.total_mm!.toFixed(1))} মিমি`)
            : tr(`No measurable rain in any of ${usable.length} districts`, `${n(usable.length)}টি জেলার কোথাও মাপার মতো বৃষ্টি নেই`)}
        </span>
      </>
    );
  }

  // Rivers: modelled flow vs three days earlier (rising at +5 %) and vs its own 30-day average (high at 1.25x).
  let riverBody: React.ReactNode = <span className="block h-5 w-40 animate-pulse rounded bg-rk-line" aria-label={tr("Loading", "লোড হচ্ছে")} />;
  let riverFoot = tr("Modelled · GloFAS river model, not a gauge reading", "মডেলের অনুমান · GloFAS নদী মডেল, গেজে মাপা মান নয়");
  if (rivers.kind === "error") riverBody = <strong className="text-rk-clay-text">{tr("River data could not be loaded.", "নদীর তথ্য আনা যায়নি।")}</strong>;
  if (rivers.kind === "ok") {
    const known = rivers.data.filter((s) => s.trend != null);
    const rising = known.filter((s) => s.trend === "rising").length;
    const above = rivers.data.filter((s) => s.status === "high" || s.status === "high2").length;
    const newest = rivers.data.map((s) => s.fetchedAt).filter(Boolean).sort().at(-1);
    const age = ago(newest, bn);
    if (age) riverFoot += tr(` · updated ${age}`, ` · হালনাগাদ ${age}`);
    riverBody = known.length === 0 ? (
      <strong className="text-rk-clay-text">{tr("No recent river values are stored.", "সাম্প্রতিক নদীর মান নেই।")}</strong>
    ) : (
      <>
        <strong className="block text-[17px] leading-snug text-rk-forest">
          {tr(`Rising at ${rising} of ${known.length} river points`, `${n(known.length)}টি নদী-বিন্দুর ${n(rising)}টিতে প্রবাহ বাড়ছে`)}
        </strong>
        <span className="mt-0.5 block text-rk-small">
          {tr(`Higher than their last 30 days at ${above}`, `${n(above)}টিতে গত ৩০ দিনের চেয়ে বেশি`)}
        </span>
      </>
    );
  }

  return (
    <section aria-label={tr("Today at a glance", "আজ এক নজরে")} className="grid gap-3" data-testid="today-glance">
      <Card testid="glance-rain" icon={CloudRain} iconClass="bg-rk-info-soft text-rk-river-text" title={tr("Rain, next 24 hours", "বৃষ্টি, আগামী ২৪ ঘণ্টা")} kindLabel={tr("Forecast", "পূর্বাভাস")} href="/hydro?section=rain" foot={rainFoot}>
        {rainBody}
      </Card>
      <Card testid="glance-rivers" icon={Waves} iconClass="bg-rk-brand-soft text-rk-brand-strong" title={tr("River flow", "নদীর প্রবাহ")} kindLabel={tr("Modelled", "মডেলের অনুমান")} href="/hydro?section=rivers" foot={riverFoot}>
        {riverBody}
      </Card>
    </section>
  );
}
