"use client";

import { useScenario } from "@/state/scenario";
import React from "react";
import Image from "next/image";
import { BigAction } from "../rk/BigAction";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";
import { DataFreshness } from "../rk/DataStatusPill";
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
                "Intelligent flood foresight to protect lives before waters rise.",
                "পানি বাড়ার আগেই আগাম প্রস্তুতি — বন্যা থেকে জানমাল সুরক্ষায় 'রক্ষা'।",
              )}
            </h1>

            {/* <p className="mt-4 text-[16.5px] sm:text-[18px] text-rk-ink leading-relaxed max-w-xl">
              {tr(
                "Rokkha unites daily AI flood forecasting, satellite radar observations, and verified community rescue into one life-saving shield for Bangladesh.",
                "রক্ষা স্যাটেলাইট রাডার, বৃষ্টিপাত ও নদীর তথ্য একত্রিত করে বন্যার আগাম পূর্বাভাস দেয় — ঘরে পানি ওঠার আগেই বাংলাদেশের প্রতিটি জীবন ও সম্পদ রক্ষা করতে।"
              )}
            </p> */}

            <div className="mt-8 flex flex-col sm:flex-row gap-3">
              <BigAction icon={MapIcon} onClick={() => go("map")}>
                {tr("Open the flood map", "বন্যার মানচিত্র খুলুন")}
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
