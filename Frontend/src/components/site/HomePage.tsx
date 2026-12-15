"use client";

import { useScenario } from "@/state/scenario";
import React from "react";
import Image from "next/image";
import { BigAction } from "../rk/BigAction";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";
import { DataFreshness } from "../rk/DataStatusPill";
import { DataStatusStrip } from "../rk/LiveDataSources";
import { scopeNote } from "@/lib/dataStatus";
import {
  ArrowRight,
  BrainCircuit,
  ExternalLink,
  LifeBuoy,
  Map as MapIcon,
  MapPin,
  Phone,
  ShieldCheck,
  Users,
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

  return (
    <div className="w-full bg-rk-page">
      {/* ── 1. HERO SECTION ── */}
      <section className="rk-home-hero relative overflow-hidden">
        <Image src="/hero.webp" alt="" fill priority sizes="100vw" className="z-[-1] object-cover" style={{ objectPosition: "center 54%" }} />
        <div className={`${wrap} relative z-10 w-full`}>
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
        </div>
      </section>

      <DataStatusStrip bn={isBn} />

      {/* ── How the data becomes a warning: the real pipeline, with what kind of data each step is ── */}
      <section aria-labelledby="rk-home-pipeline" className={`${wrap} py-12 md:py-16`}>
        <h2 id="rk-home-pipeline" className="text-[26px] font-extrabold text-rk-forest md:text-[32px]">
          {tr("How Rokkha turns data into flood information", "রক্ষা কীভাবে তথ্যকে বন্যার তথ্যে পরিণত করে")}
        </h2>
        <p className="mt-2 max-w-3xl text-[15px] text-rk-ink">
          {tr("An observation is something measured or seen. A model is a computer estimate. A forecast looks ahead. Rokkha keeps them apart and labels each one.",
              "পর্যবেক্ষণ মানে মাপা বা দেখা তথ্য। মডেল মানে কম্পিউটারের অনুমান। পূর্বাভাস সামনে তাকায়। রক্ষা এগুলো আলাদা রাখে এবং প্রতিটিকে চিহ্নিত করে।")}
        </p>
        <ol className="mt-6 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {[
            { k: "forecast", en: "Weather forecasts", bn: "আবহাওয়ার পূর্বাভাস", t: "Forecast", tb: "পূর্বাভাস", d: "GFS rain for the next days, one point per district.", db: "আগামী কয়েক দিনের জিএফএস বৃষ্টি, প্রতি জেলায় একটি বিন্দু।" },
            { k: "modelled", en: "River discharge modelling", bn: "নদীর প্রবাহ মডেল", t: "Modelled", tb: "মডেল-ভিত্তিক", d: "GloFAS flow at nine river points. Not a gauge reading.", db: "নয়টি নদী-বিন্দুতে গ্লোফাস প্রবাহ। মাপা গেজ-মান নয়।" },
            { k: "historical", en: "Historical rainfall and floods", bn: "অতীতের বৃষ্টি ও বন্যা", t: "Historical", tb: "ঐতিহাসিক", d: "ERA5 rainfall since 2016 and mapped UNOSAT flood events.", db: "২০১৬ সাল থেকে ERA5 বৃষ্টি ও ইউনোস্যাটের মানচিত্রে আঁকা বন্যা।" },
            { k: "observed", en: "Satellite observations", bn: "স্যাটেলাইট পর্যবেক্ষণ", t: "Observed", tb: "পর্যবেক্ষণ", d: "Sentinel-1 radar passes every few days: what the satellite saw.", db: "কয়েক দিন পরপর সেন্টিনেল-১ রাডার পাস: স্যাটেলাইটে যা দেখা গেছে।" },
            { k: "geo", en: "Geographic analysis", bn: "ভৌগোলিক বিশ্লেষণ", t: "Method", tb: "পদ্ধতি", d: "Official district boundaries decide which district a place and each data point belong to.", db: "সরকারি জেলা-সীমানা ঠিক করে একটি স্থান ও প্রতিটি তথ্য কোন জেলার।" },
            { k: "risk", en: "Risk reading and community help", bn: "ঝুঁকির ব্যাখ্যা ও জনসহায়তা", t: "Model estimate", tb: "মডেলের অনুমান", d: "A district-level chance of flooding, in plain words, and a way to ask for help. Not an official warning.", db: "জেলা-পর্যায়ের বন্যার সম্ভাবনা সহজ ভাষায় এবং সাহায্য চাওয়ার উপায়। সরকারি সতর্কতা নয়।" },
          ].map((x, i) => (
            <li key={x.k} className="rounded-xl border border-rk-line bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[12px] font-bold text-rk-muted">{String(i + 1).padStart(2, "0")}</span>
                <span className="rounded-full bg-rk-secondary px-2 py-0.5 text-[11px] font-bold text-rk-forest">{isBn ? x.tb : x.t}</span>
              </div>
              <h3 className="mt-1.5 text-[16px] font-bold text-rk-forest">{isBn ? x.bn : x.en}</h3>
              <p className="mt-1 text-[13.5px] text-rk-ink">{isBn ? x.db : x.d}</p>
            </li>
          ))}
        </ol>
        <div className="mt-5">
          <BigAction icon={MapIcon} onClick={() => onAction({ kind: "view", view: "hydro" })}>
            {tr("Explore the data behind it", "পেছনের তথ্য দেখুন")}
          </BigAction>
        </div>
      </section>

      {/* ── 2. THREE CORE PILLARS (Only the Essential Needed Features) ── */}
      <section className={`${wrap} py-14 md:py-20`}>
        <div className="text-center max-w-2xl mx-auto">
          <p className="font-mono text-xs font-bold uppercase tracking-wider text-rk-brand-strong">
            {tr("Core Capabilities", "মূল সুবিধাসমূহ")}
          </p>
          <h2 className="mt-2 text-2xl sm:text-3xl font-extrabold text-rk-forest tracking-tight">
            {tr(
              "How Rokkha Protects Communities",
              "রক্ষা কীভাবে জানমাল রক্ষা করে",
            )}
          </h2>
          <p className="mt-2 text-[15px] sm:text-[16px] text-rk-muted">
            {tr(
              "Combining satellite intelligence, local topography, and real-time community coordination into three essential tools.",
              "স্যাটেলাইট তথ্য, মাটির গঠন ও সরাসরি উদ্ধার সমন্বয়ের মাধ্যমে তিনটি মূল সেবা।",
            )}
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {/* Pillar 1: AI Flood Forecasting */}
          <div className="group rounded-3xl border border-rk-line bg-rk-surface p-6 sm:p-7 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rk-brand-soft text-rk-brand">
                <BrainCircuit className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-xl font-extrabold text-rk-forest font-display">
                {tr("Daily AI Forecasting", "দৈনিক এআই পূর্বাভাস")}
              </h3>
              <p className="mt-2 text-[14.5px] text-rk-muted leading-relaxed">
                {tr(
                  "Calibrated machine-learning model computes flood risk every morning across 56 districts from Sentinel-1 radar, rainfall sums, and GloFAS river discharge.",
                  "প্রতিদিন সকালে সেন্টিনেল-১ রাডার, বৃষ্টিপাত ও নদীর প্রবাহ বিশ্লেষণ করে ৫৬টি জেলায় সম্ভাব্য প্লাবনের পূর্বাভাস দেয়।",
                )}
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-rk-line/80">
              <button
                type="button"
                onClick={() => go("map")}
                className="inline-flex items-center gap-1.5 text-[14px] font-bold text-rk-brand hover:text-rk-brand-strong"
              >
                {tr("Open Forecast Map", "পূর্বাভাস মানচিত্র দেখুন")}{" "}
                <ArrowRight className="h-4 w-4 group-hover:translate-x-1 transition-transform" />
              </button>
            </div>
          </div>

          {/* Pillar 2: Point Risk Check */}
          <div className="group rounded-3xl border border-rk-line bg-rk-surface p-6 sm:p-7 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rk-secondary text-rk-forest">
                <MapPin className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-xl font-extrabold text-rk-forest font-display">
                {tr("Point-in-Zone Risk Check", "নির্দিষ্ট এলাকার ঝুঁকি যাচাই")}
              </h3>
              <p className="mt-2 text-[14.5px] text-rk-muted leading-relaxed">
                {tr(
                  "Tap anywhere on the map or use GPS to inspect modelled flood depths (~90m grid) and verify historical UNOSAT satellite flood inundation records.",
                  "মানচিত্রে যেকোনো স্থানে ট্যাপ করে বা জিপিএস দিয়ে ৯০ মিটার গ্রিডে পানির সম্ভাব্য গভীরতা ও অতীতের প্লাবন রেকর্ড যাচাই করুন।",
                )}
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-rk-line/80">
              <button
                type="button"
                onClick={() => onAction({ kind: "check" })}
                className="inline-flex items-center gap-1.5 text-[14px] font-bold text-rk-forest hover:text-rk-brand"
              >
                {tr("Inspect a Location", "এলাকা যাচাই করুন")}{" "}
                <ArrowRight className="h-4 w-4 group-hover:translate-x-1 transition-transform" />
              </button>
            </div>
          </div>

          {/* Pillar 3: Emergency Assistance & Shelters */}
          <div className="group rounded-3xl border border-rk-line bg-rk-surface p-6 sm:p-7 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rk-warning-soft text-rk-warning-accent">
                <LifeBuoy className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-xl font-extrabold text-rk-forest font-display">
                {tr("Verified Shelters & Rescue", "নিবন্ধিত আশ্রয় ও উদ্ধার")}
              </h3>
              <p className="mt-2 text-[14.5px] text-rk-muted leading-relaxed">
                {tr(
                  "Locate verified flood shelters, clinics, and submit urgent SOS assistance requests directly to coordinated volunteer and rescue teams without an account.",
                  "কাছের আশ্রয়কেন্দ্র ও ক্লিনিক খুঁজুন এবং কোনো অ্যাকাউন্ট ছাড়াই জরুরি উদ্ধার বা ত্রাণের অনুরোধ সরাসরি পাঠান।",
                )}
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-rk-line/80">
              <button
                type="button"
                onClick={() => go("shelters")}
                className="inline-flex items-center gap-1.5 text-[14px] font-bold text-rk-forest hover:text-rk-brand"
              >
                {tr("Find Safe Shelters", "আশ্রয়কেন্দ্র দেখুন")}{" "}
                <ArrowRight className="h-4 w-4 group-hover:translate-x-1 transition-transform" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ── 3. EMERGENCY HOTLINES & VERIFIED ACCESS ── */}
      <section className="border-t border-rk-line bg-rk-secondary/60 py-10 md:py-14">
        <div className={wrap}>
          <div className="rounded-3xl border border-rk-line bg-rk-surface p-6 sm:p-8 shadow-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div>
                <span className="font-mono text-xs font-bold uppercase tracking-wider text-rk-brand-strong flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-rk-brand" />
                  {tr(
                    "Immediate Emergency Access",
                    "জরুরি সরকারি হটলাইন ও সেবা",
                  )}
                </span>
                <h3 className="mt-1 text-xl sm:text-2xl font-extrabold text-rk-forest">
                  {tr(
                    "In Immediate Flood Distress?",
                    "জরুরি বিপদে সাহায্য দরকার?",
                  )}
                </h3>
                <p className="mt-1 text-sm text-rk-muted max-w-xl">
                  {tr(
                    "Call toll-free national helplines for immediate disaster response and emergency relief.",
                    "যেকোনো জরুরি দুর্যোগকালীন সহায়তার জন্য টোল-ফ্রি জাতীয় হটলাইনে যোগাযোগ করুন।",
                  )}
                </p>
              </div>

              {/* Verified Hotlines Pills */}
              <div className="flex flex-wrap items-center gap-2.5">
                {[
                  {
                    num: "999",
                    label: tr("National Emergency", "জাতীয় জরুরি সেবা"),
                  },
                  {
                    num: "1090",
                    label: tr("Disaster Early Warning", "দুর্যোগ আগাম বার্তা"),
                  },
                  {
                    num: "333",
                    label: tr("Citizen Information", "সরকারি তথ্য সেবা"),
                  },
                ].map((item) => (
                  <a
                    key={item.num}
                    href={`tel:${item.num}`}
                    className="inline-flex items-center gap-2 rounded-xl border border-rk-line bg-rk-secondary px-3.5 py-2 font-mono text-xs sm:text-sm font-bold text-rk-forest hover:border-rk-brand transition-colors"
                  >
                    <Phone className="h-3.5 w-3.5 text-rk-brand shrink-0" />
                    <span className="font-extrabold">{item.num}</span>
                    <span className="text-rk-muted font-sans text-xs">
                      ({item.label})
                    </span>
                  </a>
                ))}
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-rk-line flex flex-wrap items-center justify-between gap-4 text-xs sm:text-sm text-rk-muted">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => go("contacts")}
                  className="font-bold text-rk-brand hover:underline"
                >
                  {tr("All Verified Relief Numbers", "সব উদ্ধার ও ত্রাণ নম্বর")}
                </button>
                <button
                  type="button"
                  onClick={() => go(isStaff ? "rescue" : "login")}
                  className="inline-flex items-center gap-1 font-bold text-rk-forest hover:text-rk-brand"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>
                    {isStaff
                      ? tr("Rescue Board", "উদ্ধার বোর্ড")
                      : tr("Rescue Team Login", "উদ্ধারকারী লগইন")}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default HomePage;
