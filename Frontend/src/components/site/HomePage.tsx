"use client";

import { useScenario } from "@/state/scenario";
import React, { useEffect, useState } from "react";
import Image from "next/image";
import { BigAction } from "../rk/BigAction";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";
import { DataFreshness } from "../rk/DataStatusPill";
import { DataStatusStrip } from "../rk/LiveDataSources";
import { scopeNote } from "@/lib/dataStatus";
import { getStoredAlerts } from "@/services/alerts";
import { dhakaToday } from "@/lib/dates";
import { TodayGlance } from "./TodayGlance";
import {
  ArrowRight,
  Bell,
  BrainCircuit,
  Home,
  LifeBuoy,
  Map as MapIcon,
  MapPin,
  Phone,
  Users,
  Waves,
} from "lucide-react";
import { Language, toBnNum } from "../../lib/translations";
import type { DistrictPrediction } from "../../types/api";
import type { NavAction } from "./SiteNavigation";

export type ForecastState = "loading" | "ready" | "none" | "unavailable";

interface HomePageProps {
  lang: Language;
  targetDate: string;
  forecastState: ForecastState;
  predictions: DistrictPrediction[];
  isStaff: boolean;
  onAction: (action: NavAction) => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  lang,
  targetDate,
  forecastState,
  predictions,
  isStaff,
  onAction,
}) => {
  const isBn = lang === "bn";
  const tr = (en: string, bn: string) => (isBn ? bn : en);
  const num = (v: string | number) => (isBn ? toBnNum(v) : String(v));
  const go = (
    view:
      | "map"
      | "alerts"
      | "shelters"
      | "contacts"
      | "rescue"
      | "login"
      | "intelligence",
  ) => onAction({ kind: "view", view });

  const wrap = "max-w-[1320px] mx-auto px-4 md:px-6";
  const dateLabel = new Date(`${targetDate}T00:00:00`).toLocaleDateString(
    isBn ? "bn-BD" : "en-GB",
    {
      day: "numeric",
      month: "short",
      year: "numeric",
    },
  );
  const scenarioState = useScenario();
  const isToday = !scenarioState.week || scenarioState.day === scenarioState.week.today;
  const onAlert = predictions.filter((p) => p.alert_level === "alert");
  const onWatch = predictions.filter((p) => p.alert_level === "watch");
  // Districts the model gave no number for: counted apart, never folded into "low".
  const notCovered = predictions.filter((p) => p.probability === null).length;
  const dataThrough = predictions.find((p) => p.status === "predicted" && p.data_through)?.data_through ?? null;

  // Real stored warnings for today (never the simulated week): the badge on the Alerts tile.
  const [realToday, setRealToday] = useState<number | null>(null);
  useEffect(() => {
    getStoredAlerts(dhakaToday()).then((r) => {
      if (r.kind === "ok") setRealToday(r.data.alerts.filter((a) => a.lifecycle?.publishable !== false).length);
      else if (r.kind === "none") setRealToday(0);
    });
  }, []);

  const svc: { icon: React.ElementType; en: string; bn: string; d: string; db: string; run: () => void; badge?: number | null }[] = [
    { icon: MapPin, en: "Check your area", bn: "আপনার এলাকা দেখুন", d: "Pick your district or tap the map to see the flood information held for that place.", db: "আপনার জেলা বেছে নিন বা মানচিত্রে ট্যাপ করুন; সেই এলাকার বন্যার তথ্য দেখুন।", run: () => onAction({ kind: "check" }) },
    { icon: MapIcon, en: "Flood map", bn: "বন্যার মানচিত্র", d: "Forecast, observed and historical layers, each labelled with its source and date.", db: "পূর্বাভাস, পর্যবেক্ষণ ও অতীতের স্তর; প্রতিটিতে উৎস ও তারিখ লেখা।", run: () => go("map") },
    { icon: Bell, en: "Alerts", bn: "সতর্কতা", d: "Real stored forecasts by district, with the evidence, kept apart from the simulated week.", db: "জেলাভিত্তিক আসল সংরক্ষিত পূর্বাভাস ও প্রমাণ; সিমুলেটেড সপ্তাহ থেকে আলাদা।", run: () => go("alerts"), badge: realToday },
    { icon: Waves, en: "Rain and rivers", bn: "বৃষ্টি ও নদী", d: "Rain forecast, modelled river flow, satellite passes and the data archive.", db: "বৃষ্টির পূর্বাভাস, নদীর প্রবাহ মডেল, স্যাটেলাইট পাস ও তথ্যভান্ডার।", run: () => onAction({ kind: "view", view: "hydro" }) },
    { icon: Home, en: "Find a shelter", bn: "আশ্রয়কেন্দ্র খুঁজুন", d: "Shelters and clinics near you, without needing an account.", db: "কাছের আশ্রয়কেন্দ্র ও ক্লিনিক; অ্যাকাউন্ট লাগে না।", run: () => go("shelters") },
    { icon: BrainCircuit, en: "How the model performs", bn: "মডেল কেমন কাজ করে", d: "What the flood model was tested on, how well, and where it is not yet validated.", db: "মডেল কীসের ওপর পরীক্ষা হয়েছে, কতটা ভালো, আর কোথায় এখনও যাচাই হয়নি।", run: () => go("intelligence") },
  ];
  const kinds = [
    { k: "observed", en: "Observed", bn: "পর্যবেক্ষণ", d: "Something measured or seen: a satellite radar pass over a district.", db: "মাপা বা দেখা তথ্য: কোনো জেলার ওপর স্যাটেলাইট রাডারের পাস।", bar: "bg-rk-success" },
    { k: "forecast", en: "Forecast", bn: "পূর্বাভাস", d: "A weather model looking ahead: rain expected over the next three days.", db: "সামনে তাকানো আবহাওয়া মডেল: আগামী তিন দিনে কত বৃষ্টি হতে পারে।", bar: "bg-rk-warning-accent" },
    { k: "modelled", en: "Modelled", bn: "মডেলের অনুমান", d: "A computer estimate, such as river flow at a grid cell. It is not a gauge reading.", db: "কম্পিউটারের অনুমান, যেমন নদীর প্রবাহ। এটি গেজে মাপা মান নয়।", bar: "bg-rk-river-text" },
    { k: "historical", en: "Historical", bn: "অতীতের তথ্য", d: "A rebuilt record of the past: ERA5 rainfall and mapped flood events since 2016.", db: "অতীতের পুনর্গঠিত রেকর্ড: ২০১৬ সাল থেকে ERA5 বৃষ্টি ও মানচিত্রে আঁকা বন্যা।", bar: "bg-rk-moss" },
  ];

  return (
    <div className="w-full bg-rk-page">
      {/* ── 1. HERO SECTION ── */}
      <section className="rk-home-hero relative overflow-hidden">
        <Image src="/hero.webp" alt="" fill priority sizes="100vw" className="z-[-1] object-cover" style={{ objectPosition: "center 54%" }} />
        <div className={`${wrap} relative z-10 grid w-full gap-8 lg:grid-cols-[minmax(0,620px)_minmax(0,1fr)] lg:items-end`}>
          <div className="max-w-[620px]">
            <div className="inline-flex items-center gap-2 rounded-full border border-rk-brand/20 bg-rk-brand-soft/70 px-3.5 py-1 text-xs sm:text-[13px] font-bold uppercase tracking-wider text-rk-brand-strong font-mono">
              <span
                className="h-2 w-2 rounded-full bg-rk-brand animate-pulse"
                aria-hidden="true"
              />
              {tr(
                "AI Flood Forecasting & Response",
                "বন্যা পূর্বাভাস ও জীবন রক্ষায় আগাম সতর্কতা",
              )}
            </div>

            {/* Slogan tied to Flood and Rokkha (Protection) */}
            <h1 className="mt-5 text-[34px] leading-[1.08] sm:text-[44px] lg:text-[48px] font-extrabold text-rk-forest tracking-tight">
              {tr(
                "Understand the flood risk. Protect what matters.",
                "বন্যার ঝুঁকি বুঝুন। যা মূল্যবান, তা রক্ষা করুন।",
              )}
            </h1>

            <p className="mt-4 max-w-xl text-[16.5px] leading-relaxed text-rk-ink sm:text-[18px]">
              {tr(
                "Real-world flood intelligence for communities across Bangladesh, combining rainfall forecasts, river monitoring, satellite observations and local emergency information.",
                "বাংলাদেশের মানুষের জন্য বাস্তব তথ্যভিত্তিক বন্যা-সচেতনতা: বৃষ্টির পূর্বাভাস, নদীর তথ্য, স্যাটেলাইট পর্যবেক্ষণ ও স্থানীয় জরুরি তথ্য এক জায়গায়।",
              )}
            </p>
            {/* <p className="mt-4 text-[16.5px] sm:text-[18px] text-rk-ink leading-relaxed max-w-xl">
              {tr(
                "Rokkha unites daily AI flood forecasting, satellite radar observations, and verified community rescue into one life-saving shield for Bangladesh.",
                "রক্ষা স্যাটেলাইট রাডার, বৃষ্টিপাত ও নদীর তথ্য একত্রিত করে বন্যার আগাম পূর্বাভাস দেয় — ঘরে পানি ওঠার আগেই বাংলাদেশের প্রতিটি জীবন ও সম্পদ রক্ষা করতে।"
              )}
            </p> */}

            <div className="mt-8 flex flex-col sm:flex-row gap-3">
              <BigAction icon={MapIcon} onClick={() => onAction({ kind: "check" })}>
                {tr("Check your area", "আপনার এলাকা দেখুন")}
              </BigAction>
              <BigAction icon={MapIcon} onClick={() => go("map")}>
                {tr("View flood map", "বন্যার মানচিত্র দেখুন")}
              </BigAction>
              <BigAction tone="danger" icon={LifeBuoy} onClick={() => onAction({ kind: "help" })}>
                {tr("Get help now", "এখনই সাহায্য চান")}
              </BigAction>
            </div>

            {/* Today's Forecast Status Badge */}
            <div className="mt-7 rounded-2xl border border-rk-line bg-white/90 p-4 max-w-xl shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-rk-muted">
                  {isToday
                    ? tr("Across Bangladesh today", "আজ সারা বাংলাদেশে")
                    : tr("Across Bangladesh on", "সারা বাংলাদেশে, তারিখ")}{" "}
                  · {dateLabel}
                </span>
              </div>
              {forecastState === "ready" && (
                <DataFreshness bn={isBn} dataThrough={dataThrough} className="mt-1.5 text-[11px] text-rk-muted" />
              )}

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[14px]">
                {forecastState === "loading" && (
                  <Skeleton className="h-5 w-64" label={tr("Loading the forecast…", "পূর্বাভাস লোড হচ্ছে…")} />
                )}
                {forecastState === "unavailable" && (
                  <ErrorState title={tr("Forecast temporarily unavailable.", "পূর্বাভাস সাময়িকভাবে পাওয়া যাচ্ছে না।")}>
                    {tr("This does not mean there is no risk. In danger call 999.", "এর মানে ঝুঁকি নেই, তা নয়। বিপদে ৯৯৯ নম্বরে ফোন করুন।")}
                  </ErrorState>
                )}
                {forecastState === "none" && (
                  <EmptyState title={tr("No forecast for this day yet.", "এই দিনের পূর্বাভাস এখনো নেই।")}>
                    {tr("That does not mean there is no risk.", "এর মানে ঝুঁকি নেই, তা নয়।")}
                  </EmptyState>
                )}
                {forecastState === "ready" && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="h-3 w-3 rounded-[3px] bg-rk-risk-alert"
                        aria-hidden="true"
                      />
                      <strong className="text-rk-forest">
                        {num(onAlert.length)}
                      </strong>{" "}
                      <span className="text-rk-ink">
                        {tr("districts in Danger", "জেলায় বিপদ")}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="h-3 w-3 rounded-[3px] bg-rk-risk-watch"
                        aria-hidden="true"
                      />
                      <strong className="text-rk-forest">
                        {num(onWatch.length)}
                      </strong>{" "}
                      <span className="text-rk-ink">
                        {tr("to Get ready", "জেলায় প্রস্তুত থাকুন")}
                      </span>
                    </span>
                    {notCovered > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-rk-muted">
                        <span className="h-3 w-3 rounded-[3px] border border-dashed border-rk-muted" aria-hidden="true" />
                        <strong>{num(notCovered)}</strong> {tr("not covered by the model", "জেলা মডেলের আওতার বাইরে")}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => go("alerts")}
                      className="ml-auto inline-flex items-center gap-1 text-[13px] font-bold text-rk-brand hover:underline"
                    >
                      {tr("View Alerts", "বিস্তারিত")}{" "}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
              {forecastState === "ready" && (
                <p className="mt-2 text-[11px] leading-snug text-rk-muted">{scopeNote(isBn)}</p>
              )}
            </div>
          </div>
          <div className="w-full max-w-[620px] lg:ml-auto lg:max-w-[360px]">
            <TodayGlance bn={isBn} />
          </div>
        </div>
      </section>

      {/* Quick actions: one tile per main task, overlapping the hero's lower edge. */}
      <nav aria-labelledby="rk-home-do" className={`${wrap} relative z-20 -mt-20 md:-mt-28`}>
        <h2 id="rk-home-do" className="sr-only">{tr("What you can do here", "এখানে আপনি কী করতে পারেন")}</h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="home-tiles">
          {svc.map((x) => (
            <li key={x.en}>
              <button
                type="button"
                onClick={x.run}
                className="group relative flex h-full min-h-[120px] w-full flex-col items-center gap-2 rounded-2xl border border-rk-line bg-white px-3 py-4 text-center shadow-md transition hover:-translate-y-0.5 hover:border-rk-brand/40 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rk-brand"
              >
                <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-rk-brand-soft text-rk-brand-strong transition group-hover:bg-rk-brand group-hover:text-white">
                  <x.icon className="h-6 w-6" aria-hidden="true" />
                  {x.badge != null && x.badge > 0 && (
                    <span className="absolute -right-1.5 -top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-rk-risk-alert px-1.5 text-[12px] font-extrabold text-white ring-2 ring-white" data-testid="tile-warning-count">
                      {num(x.badge)}
                    </span>
                  )}
                </span>
                <span className="text-[15px] font-extrabold leading-tight text-rk-forest">
                  {isBn ? x.bn : x.en}
                  {x.badge != null && x.badge > 0 && <span className="sr-only">{tr(`: ${x.badge} real warnings today`, `: আজ ${num(x.badge)}টি আসল সতর্কতা`)}</span>}
                </span>
                <span className="hidden text-[12.5px] leading-snug text-rk-muted md:block">{isBn ? x.db : x.d}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-label={tr("Data behind the numbers", "সংখ্যার পেছনের তথ্য")} className={`${wrap} py-10 md:py-12`}>
        <DataStatusStrip bn={isBn} />
      </section>

      {/* Observed, forecast, modelled, historical: the one distinction every other screen depends on. */}
      <section aria-labelledby="rk-home-kinds" className="border-y border-rk-line bg-rk-surface">
        <div className={`${wrap} grid gap-8 py-12 md:py-16 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-14`}>
          <div>
            <h2 id="rk-home-kinds" className="text-[26px] font-extrabold leading-tight text-rk-forest md:text-[32px]">
              {tr("Seen, forecast or estimated: Rokkha always says which", "দেখা, পূর্বাভাস না অনুমান: রক্ষা সবসময় বলে দেয়")}
            </h2>
            <p className="mt-3 max-w-md text-rk-ink">
              {tr("A satellite seeing water is not the same as a model expecting it. Every number and map layer carries one of these four labels.", "স্যাটেলাইটে পানি দেখা আর মডেলের পানি আসার অনুমান এক নয়। প্রতিটি সংখ্যা ও মানচিত্র-স্তরে এই চারটির একটি লেবেল থাকে।")}
            </p>
            <BigAction tone="quiet" className="mt-5" icon={Waves} onClick={() => onAction({ kind: "view", view: "hydro" })}>
              {tr("Explore the data behind it", "পেছনের তথ্য দেখুন")}
            </BigAction>
          </div>
          <dl className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {kinds.map((x) => (
              // A dl group may hold only dt and dd: the colour bar sits inside the dt, placed against the group.
              <div key={x.k} className="relative pl-4">
                <dt className="text-rk-heading font-extrabold text-rk-forest">
                  <span className={`absolute bottom-0 left-0 top-1 w-1 rounded-full ${x.bar}`} aria-hidden="true" />
                  {isBn ? x.bn : x.en}
                </dt>
                <dd className="mt-1 text-rk-small text-rk-ink">{isBn ? x.db : x.d}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Emergency numbers: a dark band so it cannot be mistaken for decoration. */}
      <section aria-labelledby="rk-home-emergency" className="bg-rk-forest text-white">
        <div className={`${wrap} flex flex-col gap-6 py-10 md:py-12 lg:flex-row lg:items-center lg:justify-between`}>
          <div className="max-w-xl">
            <h2 id="rk-home-emergency" className="text-[24px] font-extrabold leading-tight md:text-[28px]">
              {tr("If you are in danger, call first", "বিপদে থাকলে আগে ফোন করুন")}
            </h2>
            <p className="mt-2 text-white/85">
              {tr("These are national helplines. Rokkha is not an emergency service and cannot send a rescue team by itself.", "এগুলো জাতীয় হটলাইন। রক্ষা জরুরি সেবা নয় এবং নিজে থেকে উদ্ধারকারী দল পাঠাতে পারে না।")}
            </p>
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-rk-small">
              <button type="button" onClick={() => go("contacts")} className="min-h-11 font-bold underline underline-offset-2">{tr("All verified relief numbers", "সব যাচাই-করা নম্বর")}</button>
              <button type="button" onClick={() => go(isStaff ? "rescue" : "login")} className="inline-flex min-h-11 items-center gap-1.5 font-bold underline underline-offset-2">
                <Users className="h-4 w-4" aria-hidden="true" />
                {isStaff ? tr("Rescue board", "উদ্ধার বোর্ড") : tr("Rescue team login", "উদ্ধারকারী লগইন")}
              </button>
            </div>
          </div>
          <ul className="grid gap-3 sm:grid-cols-3 lg:min-w-[560px]">
            {[
              { n: "999", en: "National emergency", bn: "জাতীয় জরুরি সেবা" },
              { n: "1090", en: "Flood warnings (recorded)", bn: "বন্যার সতর্কবার্তা (রেকর্ড করা)" },
              { n: "333", en: "Citizen information", bn: "সরকারি তথ্য সেবা" },
            ].map((h) => (
              <li key={h.n}>
                <a href={`tel:${h.n}`} className="flex min-h-[88px] flex-col justify-center rounded-xl border border-white/25 bg-white/10 px-4 py-3 transition-colors hover:bg-white/20">
                  <span className="flex items-center gap-2 font-display text-[28px] font-extrabold leading-none"><Phone className="h-5 w-5" aria-hidden="true" />{num(h.n)}</span>
                  <span className="mt-1.5 text-[13px] text-white/85">{isBn ? h.bn : h.en}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
};

function Stat({ n, label, color, dashed }: { n: string; label: string; color: string; dashed?: boolean }) {
  return (
    <div className="rounded-xl bg-rk-page px-3 py-3">
      <dd className="order-2 font-display text-[30px] font-extrabold leading-none text-rk-forest">{n}</dd>
      <dt className="mt-1.5 flex items-center gap-1.5 text-rk-small font-semibold text-rk-muted">
        <span className="h-3 w-3 shrink-0 rounded-[3px]" style={dashed ? { border: "1.5px dashed var(--rk-muted)" } : { background: color }} aria-hidden="true" />
        {label}
      </dt>
    </div>
  );
}

export default HomePage;
