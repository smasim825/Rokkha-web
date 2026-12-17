"use client";

// ROKKHA INTELLIGENCE — Model architecture, evaluation, and operational boundaries.
// Tabbed workflow starting with Methodology & Features, key factors, data split, feature importance, benchmarks, and honest limits.

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BrainCircuit,
  Calendar,
  CheckCircle2,
  Crosshair,
  Database,
  ExternalLink,
  Layers,
  Map as MapIcon,
  MapPin,
  Radar,
  Shield,
  ShieldAlert,
  TrendingUp,
  Waves,
  XCircle,
} from "lucide-react";
import { toBnNum, type Language } from "../../lib/translations";
import { getFloodEvents, getModelStatus } from "../../services/api";
import check2025 from "../../data/model_check_2025.json";
import { loadDistricts } from "../map/geoData";
import { loadStations, type Station } from "../map/riverStations";
import { Hydrograph } from "../map/Hydrograph";
import type { NavAction } from "../site/SiteNavigation";
import {
  ChartFrame,
  DistrictMap,
  EventTimeline,
  HBars,
  Legend,
  LineChart,
  ReliabilityMulti,
  Scatter,
  type FloodEvent,
  type Series,
} from "./charts";
import { GLOSSARY } from "./glossary";
import { IntelligenceOverview } from "./IntelligenceOverview";
import { ModelSecondLook } from "./ModelSecondLook";
import { GeographyEvidence } from "./GeographyEvidence";
import { PerformanceSummary } from "./PerformanceSummary";

interface Props {
  lang: Language;
  onAction: (a: NavAction) => void;
}

const SECTIONS = [
  { id: "engine", en: "How it works", bn: "কীভাবে কাজ করে", icon: Layers },
  { id: "split", en: "How it was tested", bn: "কীভাবে পরীক্ষা হয়েছে", icon: Database },
  { id: "performance", en: "Results", bn: "ফলাফল", icon: TrendingUp },
  { id: "geography", en: "Geography", bn: "ভূগোল", icon: MapIcon },
  { id: "warnings", en: "Limitations", bn: "সীমাবদ্ধতা", icon: AlertTriangle },
];

const FEATURE_INFO: Record<string, { label: string; group: string; unit?: string }> = {
  rain_1d: { label: "Rain, last day", group: "Rain", unit: "mm" },
  rain_3d: { label: "Rain, last 3 days", group: "Rain", unit: "mm" },
  rain_7d: { label: "Rain, last 7 days", group: "Rain", unit: "mm" },
  rain_14d: { label: "Rain, last 14 days", group: "Rain", unit: "mm" },
  rain_30d: { label: "Rain, last 30 days", group: "Rain", unit: "mm" },
  river_log_discharge: { label: "River flow (log10 m³/s)", group: "River flow" },
  river_change_3d: { label: "River flow change over 3 days", group: "River flow" },
  river_vs_30d_mean: { label: "River flow vs its 30-day mean", group: "River flow" },
  river_distance_km: { label: "Distance to the nearest model river point", group: "Geography", unit: "km" },
  hazard_share_10yr: { label: "Land in 10-year flood zone", group: "Geography" },
  hazard_share_100yr: { label: "Land in 100-year flood zone", group: "Geography" },
  last_flooded_share: { label: "Flooded share, latest pass", group: "Recent satellite" },
  days_since_last_observation: { label: "Days since that pass", group: "Recent satellite", unit: "days" },
  max_flooded_share_14d: { label: "Highest flooded share, 14 days", group: "Recent satellite" },
  month: { label: "Month", group: "Season" },
};

const GROUP_COLOR: Record<string, string> = {
  "Recent satellite": "#6FA9B5",
  Rain: "#247A5B",
  "River flow": "#2C6573",
  Geography: "#B87955",
  Season: "#71866A",
};

const dhakaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
const pct = (v: number) => `${Math.round(v * 100)} %`;

export const IntelligencePage: React.FC<Props> = ({ lang, onAction }) => {
  const bn = lang === "bn";
  const tr = (en: string, b: string) => (bn ? b : en);

  const [meta, setMeta] = useState<any>(null);
  const [modelStatus, setModelStatus] = useState<string | null>(null);
  const [events, setEvents] = useState<FloodEvent[] | null>(null);
  const [districts, setDistricts] = useState<GeoJSON.FeatureCollection | null>(null);
  const [station, setStation] = useState<Station | null>(null);
  const [stations, setStations] = useState<Station[] | null>(null);
  const [active, setActive] = useState<string>("engine");

  // Performance toggles
  const [perfMetric, setPerfMetric] = useState<"pr_auc" | "roc_auc" | "brier" | "alert_precision" | "alert_recall">("pr_auc");
  const [perfHidden, setPerfHidden] = useState<Set<string>>(new Set());
  const [scatterPeriod, setScatterPeriod] = useState<"test" | "check">("test");
  const [scatterHidden, setScatterHidden] = useState<Set<string>>(new Set());
  const [relHidden, setRelHidden] = useState<Set<string>>(new Set());
  const [arch, setArch] = useState("inputs");

  const toggle = (set: Set<string>, id: string) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  };

  useEffect(() => {
    getModelStatus().then((s) => { setModelStatus(s?.status ?? null); setMeta(s?.model ?? null); });
    getFloodEvents().then((e: any[]) => setEvents(e));
    loadDistricts().then(setDistricts).catch(() => undefined);
    loadStations(dhakaToday()).then((s) => { setStations(s); setStation(s.find((x) => x.id === "surma-sunamganj") ?? s[0] ?? null); }).catch(() => undefined);
  }, []);

  const t = meta?.test_results;
  const imp: Record<string, number> | undefined = meta?.input_importance;
  const supported = useMemo(() => new Set<string>(meta?.supported_pcodes ?? []), [meta]);
  const groups = useMemo(() => {
    if (!imp) return [];
    const g: Record<string, number> = {};
    Object.entries(imp).forEach(([k, v]) => { const name = FEATURE_INFO[k]?.group ?? "Other"; g[name] = (g[name] ?? 0) + v; });
    return Object.entries(g).sort((a, b) => b[1] - a[1]);
  }, [imp]);

  const wrap = "mx-auto max-w-[1180px] px-4 md:px-6";
  const eyebrow = "rk-eyebrow font-mono text-[12px] font-semibold uppercase tracking-[0.14em]";
  const h2 = "mt-2 text-[26px] md:text-[34px] leading-[1.15] font-extrabold";

  // ---- evaluation data ----
  const c25 = check2025 as any;
  const v22 = meta?.validation_results;
  const PERIODS = ["2022 · val", "2023–2024 · test", "2025 · later check"];
  const metricOf = (o: any, key: typeof perfMetric, rule: "alert" | "decision" = "alert"): number | null => {
    if (!o) return null;
    if (key === "alert_precision") return (rule === "alert" ? o.at_alert : o.decision)?.precision ?? null;
    if (key === "alert_recall") return (rule === "alert" ? o.at_alert : o.decision)?.recall ?? null;
    return o[key] ?? null;
  };
  const perfSeries: Series[] = t ? [
    { id: "model", label: "Rokkha model", color: "#247A5B", values: [metricOf(v22, perfMetric), metricOf(t.model, perfMetric), metricOf(c25.model, perfMetric)] },
    { id: "persistence", label: "Persistence baseline", color: "#B87955", values: [null, metricOf(t.baseline_persistence, perfMetric, "decision"), metricOf(c25.persistence, perfMetric, "decision")] },
    { id: "climatology", label: "Climatology baseline", color: "#8C8778", values: [null, metricOf(t.baseline_climatology, perfMetric, "decision"), metricOf(c25.climatology, perfMetric, "decision")] },
    ...(perfMetric === "pr_auc" ? [
      { id: "nosat", label: "No satellite inputs", color: "#6FA9B5", values: [null, t.without_satellite_inputs.test.pr_auc, null] },
      { id: "random", label: "Random guess", color: "#C9C5BA", dashed: true, values: [v22?.flood_rate ?? null, t.model.flood_rate, c25.model.flood_rate] },
    ] : []),
  ] : [];

  const METRICS: { id: typeof perfMetric; label: string; term: string; max: number; lowerBetter?: boolean }[] = [
    { id: "pr_auc", label: "PR-AUC", term: "prauc", max: 1 },
    { id: "roc_auc", label: "ROC-AUC", term: "rocauc", max: 1 },
    { id: "brier", label: "Brier score", term: "brier", max: 0.05, lowerBetter: true },
    { id: "alert_precision", label: "Precision at Alert", term: "precision", max: 1 },
    { id: "alert_recall", label: "Recall at Alert", term: "recall", max: 1 },
  ];
  const metric = METRICS.find((m) => m.id === perfMetric)!;

  // ---- precision / recall scatter ----
  const scatterPoints = t
    ? scatterPeriod === "test"
      ? [
        { id: "mw", label: "Model · Watch", x: t.model.at_watch.recall, y: t.model.at_watch.precision, color: "#247A5B", group: "model" },
        { id: "ma", label: "Model · Alert", x: t.model.at_alert.recall, y: t.model.at_alert.precision, color: "#173D32", group: "model" },
        { id: "p", label: "Persistence", x: t.baseline_persistence.decision.recall, y: t.baseline_persistence.decision.precision, color: "#B87955", group: "baselines" },
        { id: "c", label: "Climatology", x: t.baseline_climatology.decision.recall, y: t.baseline_climatology.decision.precision, color: "#8C8778", group: "baselines" },
        { id: "nw", label: "No satellite · Watch", x: t.without_satellite_inputs.test.at_watch.recall, y: t.without_satellite_inputs.test.at_watch.precision, color: "#6FA9B5", group: "ablation" },
        { id: "na", label: "No satellite · Alert", x: t.without_satellite_inputs.test.at_alert.recall, y: t.without_satellite_inputs.test.at_alert.precision, color: "#2C6573", group: "ablation" },
      ]
      : [
        { id: "mw", label: "Model · Watch", x: c25.model.at_watch.recall, y: c25.model.at_watch.precision, color: "#247A5B", group: "model" },
        { id: "ma", label: "Model · Alert", x: c25.model.at_alert.recall, y: c25.model.at_alert.precision, color: "#173D32", group: "model" },
        { id: "p", label: "Persistence", x: c25.persistence.decision.recall, y: c25.persistence.decision.precision, color: "#B87955", group: "baselines" },
        { id: "c", label: "Climatology", x: c25.climatology.decision.recall, y: c25.climatology.decision.precision, color: "#8C8778", group: "baselines" },
      ]
    : [];

  // ---- architecture stages ----
  const ARCH = [
    {
      id: "inputs",
      k: tr("1. 15 Raw Features", "১. ১৫টি কাঁচা ফিচার"),
      v: tr("4 Environmental Data Streams", "৪টি পরিবেশ সংক্রান্ত ডেটা স্ট্রিম"),
      d: tr(
        "Rolling rainfall (1, 3, 7, 14, 30 days), GloFAS daily discharge (level, 3-day delta, ratio to 30-day mean), JRC 10/100-year hazard zones, Sentinel-1 radar recency and calendar month.",
        "বৃষ্টির রোলিং সাম (১, ৩, ৭, ১৪, ৩০ দিন), গ্লোফাস নদীর প্রবাহ ও পরিবর্তন, জেআরসি ঝুঁকি-অঞ্চল, সেন্টিনেল-১ রাডার পর্যবেক্ষণ ও ক্যালেন্ডার মাস।"
      ),
      tag: "ERA5 · GFS · GloFAS · GFM",
    },
    {
      id: "features",
      k: tr("2. Feature Engineering", "২. ফিচার ইঞ্জিনিয়ারিং"),
      v: tr("Dynamic Aggregations & Recency", "ডাইনামিক সমষ্টি ও সময়ের ব্যবধান"),
      d: tr(
        "Extracts hydrological deltas, log-transformed river discharge, days elapsed since latest satellite pass, and 14-day peak flooded surface share per district.",
        "হাইড্রোলজিক্যাল ডেল্টা, লগ-স্কেল নদী প্রবাহ, সর্বশেষ স্যাটেলাইট পাসের পর অতিক্রান্ত দিন এবং ১৪ দিনের সর্বোচ্চ প্লাবিত অংশের অনুপাত নির্ণয়।"
      ),
      tag: "features.py",
    },
    {
      id: "run",
      k: tr("3. ML Engine", "৩. মেশিন লার্নিং ইঞ্জিন"),
      v: meta?.algorithm?.split(" (")[0] ?? "XGBoost 3.4.1",
      d: tr(
        meta?.settings
          ? `${meta.settings.rounds} gradient-boosted trees (depth ${meta.settings.max_depth}, learning rate ${meta.settings.eta}). Directly optimized for Area Under the Precision-Recall Curve (PR-AUC) on highly imbalanced flood events (2.3% prevalence).`
          : "49 gradient-boosted trees optimized for PR-AUC on imbalanced flood events.",
        "বিরল প্লাবনের তথ্যে পিআর-এইউসি বৃদ্ধিতে অপ্টিমাইজড ৪৯টি গ্রেডিয়েন্ট বুস্টেড ট্রির সমন্বয়।"
      ),
      tag: "Binary Logistic",
    },
    {
      id: "output",
      k: tr("4. Calibrated Alerts", "৪. ক্যালিব্রেটেড অ্যালার্ট"),
      v: tr("Isotonic Calibration & Dual Tiers", "আইসোটোনিক ক্যালিব্রেশন ও ডুয়াল টিয়ার"),
      d: tr(
        `Raw probability calibrated against 2022 validation observations. Triggers Watch (≥ ${meta?.alert_thresholds?.watch ?? "0.18"}) for high recall and Alert (≥ ${meta?.alert_thresholds?.alert ?? "0.375"}) for high-precision action triggers.`,
        `আইসোটোনিক ক্যালিব্রেশন শেষে নজরদারি (≥ ${meta?.alert_thresholds?.watch ?? "0.18"}) ও সতর্কবার্তা (≥ ${meta?.alert_thresholds?.alert ?? "0.375"}) স্তরে সক্রিয় হয়।`
      ),
      tag: "Watch & Alert Levels",
    },
  ];
  const archSel = ARCH.find((a) => a.id === arch)!;

  return (
    <div className="w-full min-w-0 max-w-[100vw] overflow-x-clip bg-rk-page">

      {/* ── Main Page Header with Breathing Room ── */}
      <div className="border-b border-rk-line bg-rk-surface/60 pt-6 pb-5">
        <div className={wrap}>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-rk-brand/10 text-rk-brand-strong border border-rk-brand/25 px-2.5 py-1 text-[12px] font-semibold">
                  {tr("Model", "মডেল")}{" "}
                  {/^\d/.test(String(meta?.model_version ?? "2026.1")) ? "v" : ""}{meta?.model_version ?? "2026.1"}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[12px] text-rk-muted">
                  <span className={`h-2 w-2 rounded-full ${modelStatus ? "bg-rk-success" : "bg-rk-warning-accent"}`} aria-hidden="true" />
                  {modelStatus ? tr("Model loaded", "মডেল লোড হয়েছে") : tr("Model not loaded", "মডেল লোড হয়নি")}
                </span>
              </div>
              <h1 className="mt-2 text-2xl md:text-3xl font-extrabold text-rk-forest tracking-tight">
                {tr("AI performance: what it does and how well it has been tested", "এআই পারফরম্যান্স: কী করে এবং কতটা পরীক্ষিত")}
              </h1>
            </div>

            <button
              type="button"
              onClick={() => onAction({ kind: "view", view: "map" })}
              className="self-start md:self-auto h-10 shrink-0 inline-flex items-center gap-2 rounded-xl bg-rk-brand px-4 text-[13px] font-bold text-white hover:bg-rk-brand-strong transition-colors shadow-sm"
            >
              <MapIcon className="h-4 w-4" aria-hidden="true" /> {tr("Open Flood Map", "বন্যার মানচিত্র")}
            </button>
          </div>
          <PerformanceSummary meta={meta} check2025={check2025} tr={tr} num={(v) => (bn ? toBnNum(String(v)) : String(v))} />
          <IntelligenceOverview tr={tr} />
          <p className="mt-4 text-rk-small text-rk-muted">
            {tr("Where each input comes from and how fresh it is right now: ", "প্রতিটি তথ্য কোথা থেকে আসে এবং এখন কতটা হালনাগাদ: ")}
            <a href="/hydro?section=sources" className="font-bold text-rk-brand-strong underline">{tr("Rain and rivers, Sources", "বৃষ্টি ও নদী, তথ্যসূত্র")}</a>
          </p>
          <section aria-label={tr("What the model predicts", "মডেল কী পূর্বাভাস দেয়")} className="mt-4 rounded-2xl border border-rk-line bg-white p-4 md:p-5">
            <h2 className="text-[15px] font-bold text-rk-forest">{tr("What the model predicts, and what has not been validated", "মডেল কী পূর্বাভাস দেয়, আর কী এখনও যাচাই হয়নি")}</h2>
            <dl className="mt-3 grid gap-x-6 gap-y-2.5 text-[13px] md:grid-cols-2">
              <div><dt className="text-rk-muted">{tr("Model", "মডেল")}</dt><dd className="font-semibold text-rk-forest">{meta?.model_version ?? tr("Not loaded", "লোড হয়নি")}{meta?.algorithm ? ` · ${meta.algorithm.split(" (")[0]}` : ""}</dd></div>
              <div><dt className="text-rk-muted">{tr("What it predicts", "যা পূর্বাভাস দেয়")}</dt><dd className="text-rk-ink">{meta?.what_is_predicted ?? tr("Not loaded", "লোড হয়নি")}</dd></div>
              <div><dt className="text-rk-muted">{tr("Evaluation years", "মূল্যায়নের বছর")}</dt><dd className="text-rk-ink">{meta?.years ? `${tr("train", "প্রশিক্ষণ")} ${meta.years.train} · ${tr("validation", "যাচাই")} ${meta.years.validation} · ${tr("test", "পরীক্ষা")} ${meta.years.test} · ${tr("later check", "পরবর্তী পরীক্ষা")} ${(check2025.years as number[]).join(", ")}` : "—"}</dd></div>
              <div><dt className="text-rk-muted">{tr("When it is issued", "কখন প্রকাশ")}</dt><dd className="text-rk-ink">{meta?.issue_time ?? "—"}</dd></div>
              <div><dt className="text-rk-muted">{tr("Day-ahead (about 24 h)", "আগামী দিন (প্রায় ২৪ ঘণ্টা)")}</dt><dd className="font-semibold text-rk-success">{tr("Evaluated (see below)", "মূল্যায়ন হয়েছে (নিচে দেখুন)")}</dd></div>
              <div><dt className="text-rk-muted">{tr("48 h and 72 h lead time", "৪৮ ও ৭২ ঘণ্টা আগাম")}</dt><dd className="font-semibold text-rk-warning">{tr("Not yet validated", "এখনও যাচাই হয়নি")}</dd></div>
              <div><dt className="text-rk-muted">{tr("Flood-onset days (no flood seen by the last satellite pass), PR-AUC", "বন্যা শুরুর দিন (সর্বশেষ স্যাটেলাইট পাসে বন্যা ছিল না), PR-AUC")}</dt><dd className="font-semibold tabular-nums text-rk-forest">{check2025.onset_days?.pr_auc ?? tr("Not yet validated", "এখনও যাচাই হয়নি")} <span className="font-normal text-rk-muted">({tr("year", "বছর")} {(check2025.years as number[]).join(", ")}; {tr("much weaker than overall", "সামগ্রিকের চেয়ে অনেক দুর্বল")})</span></dd></div>
              <div><dt className="text-rk-muted">{tr("Reach", "পরিধি")}</dt><dd className="text-rk-ink">{tr("District level only. Not village level, and not an official warning.", "শুধু জেলা পর্যায়ে। গ্রাম পর্যায়ে নয়, সরকারি সতর্কতাও নয়।")}</dd></div>
            </dl>
            <p className="mt-3 text-[12px] text-rk-muted">
              {tr("PR-AUC and ROC-AUC measure how well flood days are ranked above non-flood days. They are not accuracy. This XGBoost classifier is a day-ahead district flood-observation model, not an automatically validated 24/48/72-hour flood-onset forecast, and it leans on the latest satellite pass.",
                  "PR-AUC ও ROC-AUC মাপে বন্যার দিনগুলো কতটা ভালোভাবে অন্য দিনের ওপরে সাজানো হয়েছে; এগুলো নির্ভুলতা (accuracy) নয়। এই XGBoost মডেল আগামী দিনের জেলাভিত্তিক বন্যা-পর্যবেক্ষণের মডেল; এটি স্বয়ংক্রিয়ভাবে যাচাইকৃত ২৪/৪৮/৭২ ঘণ্টার বন্যা-শুরুর পূর্বাভাস নয়, এবং এটি সর্বশেষ স্যাটেলাইট পাসের ওপর অনেকটা নির্ভর করে।")}
            </p>
          </section>

          {/* ── Modern Tab Navigation Bar (Starts with Methodology) ── */}
          <div role="tablist" aria-label={tr("Sections", "বিভাগ")} className="mt-6 flex overflow-x-auto p-1.5 bg-rk-secondary rounded-2xl border border-rk-line gap-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {SECTIONS.map((s) => {
              const isSelected = active === s.id;
              const Icon = s.icon;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActive(s.id)}
                  className={`flex items-center gap-2 whitespace-nowrap px-4 py-2.5 rounded-xl text-[13px] font-bold transition-all ${
                    isSelected
                      ? "bg-white text-rk-forest shadow-sm ring-1 ring-rk-line"
                      : "text-rk-muted hover:text-rk-forest hover:bg-white/50"
                  }`}
                >
                  <Icon className={`h-4 w-4 ${isSelected ? "text-rk-brand" : "text-rk-muted"}`} />
                  <span>{bn ? s.bn : s.en}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════
          TAB 1: ML METHODOLOGY & WHAT MODEL RELIES ON
      ══════════════════════════════════════ */}
      {active === "engine" && (
        <div className="animate-in fade-in duration-200">
          <section className="bg-rk-page py-10 md:py-14">
            <div className={wrap}>
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <p className={`${eyebrow} text-rk-clay-text`}>{tr("ML Methodology", "মডেলের কার্যপ্রণালী")}</p>
                  <h2 className={`${h2} text-rk-forest`}>{tr("Architecture & What The Model Relies On", "কাঠামো ও মডেলের মূল ভিত্তি")}</h2>
                </div>
                <p className="max-w-md text-[14.5px] text-rk-muted">
                  {tr(
                    "Calibrated XGBoost model estimating, per district and day, the probability that a Sentinel-1 satellite pass observes unusual flooding. Not a house-level or road-level forecast.",
                    "ক্যালিব্রেটেড এক্সজিবুস্ট মডেল, যা প্রতিটি জেলা ও দিনে সেন্টিনেল-১ স্যাটেলাইটের ছবিতে অস্বাভাবিক বন্যা দেখা যাওয়ার সম্ভাবনা অনুমান করে। বাড়ি বা রাস্তা-পর্যায়ের পূর্বাভাস নয়।"
                  )}
                </p>
              </div>

              {/* Interactive Pipeline Stages */}
              <div className="mt-8 grid gap-4 lg:grid-cols-[1fr_360px]">
                <ol className="grid gap-2 sm:grid-cols-2" aria-label="Architecture stages">
                  {ARCH.map((a) => (
                    <li key={a.id}>
                      <button type="button" aria-pressed={arch === a.id} onClick={() => setArch(a.id)}
                        className={`h-full w-full rounded-2xl border p-4 text-left transition-all ${arch === a.id ? "border-rk-brand bg-rk-surface shadow-sm ring-1 ring-rk-brand" : "border-rk-line bg-rk-surface/60 hover:bg-rk-surface"}`}>
                        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-rk-clay-text">{a.k}</span>
                        <span className="mt-1 block text-[15px] font-extrabold text-rk-forest">{a.v}</span>
                        <span className="mt-2 inline-block font-mono text-[10.5px] rounded bg-rk-secondary px-2 py-0.5 text-rk-muted">{a.tag}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                <div aria-live="polite" className="rounded-2xl border border-rk-line bg-rk-surface p-5 flex flex-col justify-between shadow-xs">
                  <div>
                    <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-rk-clay-text">{archSel.k}</p>
                    <h3 className="mt-1 text-lg font-extrabold text-rk-forest">{archSel.v}</h3>
                    <p className="mt-2 text-[14px] leading-relaxed text-rk-ink">{archSel.d}</p>
                  </div>
                  <div className="mt-4 pt-3 border-t border-rk-line font-mono text-[11.5px] text-rk-muted flex items-center justify-between">
                    <span>{tr("Source / Reference", "উৎস")}</span>
                    <span className="font-semibold text-rk-forest">{archSel.tag}</span>
                  </div>
                </div>
              </div>

              {/* Feature Importance & District Coverage Grid */}
              <div className="mt-8 grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
                <ChartFrame
                  id="imp"
                  title={tr("What the model relies on (Feature Gain Share)", "মডেল কীসের ওপর নির্ভর করে (ফিচার গেইন শেয়ার)")}
                  kind="model-output"
                  bn={bn}
                  measures={{ en: "Share of total XGBoost split gain by input group (normalized to 100%)", bn: "ইনপুট-গোষ্ঠী অনুযায়ী XGBoost-এর মোট স্প্লিট গেইনের অংশ (মোট ১০০%)" }}
                  units={{ en: "share of gain (%)", bn: "গেইনের অংশ (%)" }}
                  period={{ en: "Training set 2016–2021 (13,839 district-days)", bn: "প্রশিক্ষণ ২০১৬–২০২১ (১৩,৮৩৯ জেলা-দিন)" }}
                  source="flood_model.meta.json · input_importance"
                  howToRead={{ en: "Longer bars mean the group was used more often to split the decision trees.", bn: "দীর্ঘ দণ্ড মানে ওই গোষ্ঠী সিদ্ধান্ত-গাছে বেশি ব্যবহৃত হয়েছে।" }}
                  takeaway={{ en: "Recent satellite radar observation accounts for about 59% of the model's decisions. Multi-day rainfall sums are second, at about 20%.", bn: "মডেলের সিদ্ধান্তের প্রায় ৫৯% আসে সাম্প্রতিক স্যাটেলাইট রাডার পর্যবেক্ষণ থেকে। কয়েক দিনের বৃষ্টির যোগফল দ্বিতীয়, প্রায় ২০%।" }}
                  limits={{ en: "This shows how much the model used each group while training. It does not show what causes floods.", bn: "এটি দেখায় প্রশিক্ষণের সময় মডেল প্রতিটি গোষ্ঠী কতটা ব্যবহার করেছে। এটি বন্যার কারণ দেখায় না।" }}
                >
                  {groups.length ? (
                    <div className="py-2">
                      <HBars
                        rows={groups.map(([g, v]) => ({
                          label: g === "Geography" ? "Static geography (river distance, 10/100-year hazard zones)" : g === "Recent satellite" ? "Recent Sentinel-1 Satellite (recency, flood %)" : g,
                          value: v,
                          color: GROUP_COLOR[g],
                          strong: g === "Recent satellite",
                        }))}
                        max={0.65}
                        format={(v) => pct(v)}
                        caption="Share of gain by input group"
                      />
                      <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2 border-t border-rk-line pt-3 text-[11px] font-mono">
                        {Object.entries(GROUP_COLOR).map(([name, color]) => (
                          <div key={name} className="flex items-center gap-1.5 text-rk-ink">
                            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
                            <span className="truncate">{name}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-rk-muted py-6 text-center">{tr("Loading feature importance data…", "ফিচার তথ্য লোড হচ্ছে…")}</p>
                  )}
                </ChartFrame>

                {/* District Coverage Map */}
                <div className="rounded-2xl border border-rk-line bg-rk-surface p-5 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-rk-line">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-rk-brand" aria-hidden="true" />
                        <h3 className="text-base font-extrabold text-rk-forest">
                          {tr("Operational District Scope", "কার্যকর জেলাভিত্তিক পরিধি")}
                        </h3>
                      </div>
                      <span className="font-mono text-xs rounded bg-rk-secondary px-2 py-0.5 text-rk-forest border border-rk-line font-bold">
                        {supported.size || 56} / 64 Districts
                      </span>
                    </div>
                    <p className="mt-2 text-[13px] text-rk-muted leading-relaxed">
                      {tr(
                        "Automated daily prediction covers 56 plains and haor districts. 8 districts with steep topography or dense forest canopy are excluded due to radar backscatter limits.",
                        "৫৬টি সমতল ও হাওর জেলায় প্রতিদিন স্বয়ংক্রিয় পূর্বাভাস দেওয়া হয়। রাডার সিগন্যাল বাধার কারণে পাহাড়ি ও বনাঞ্চলের ৮টি জেলা আওতামুক্ত রাখা হয়েছে।"
                      )}
                    </p>
                    <div className="mt-3">
                      {districts && supported.size > 0 ? (
                        <DistrictMap fc={districts} fillFor={(p) => (supported.has(p) ? "#247A5B" : "#B87955")} selected={null} onSelect={() => undefined} label={tr("Districts monitored daily", "যেসব জেলায় প্রতিদিন পূর্বাভাস দেওয়া হয়")} />
                      ) : (
                        <div className="p-8 text-center text-rk-muted text-sm">{tr("Loading coverage map…", "মানচিত্র লোড হচ্ছে…")}</div>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-rk-line pt-2.5 text-[11.5px] font-mono text-rk-ink">
                    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#247A5B]" aria-hidden="true" />{supported.size} {tr("Monitored Daily", "নজরদারিতে")}</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#B87955]" aria-hidden="true" />{64 - supported.size} {tr("Excluded (Topography Limits)", "আওতামুক্ত")}</span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ══════════════════════════════════════
          TAB 2: TRAINING AND DATA SPLIT + SIGNALS
      ══════════════════════════════════════ */}
      {active === "split" && (
        <div className="animate-in fade-in duration-200">
          <section className="bg-rk-page py-10 md:py-14">
            <div className={wrap}>
              <p className={`${eyebrow} text-rk-clay-text`}>{tr("Data Split & Validation Integrity", "তথ্য-বিভাজন ও যাচাই প্রক্রিয়া")}</p>
              <h2 className={`${h2} text-rk-forest`}>{tr("Zero Data-Leakage Chronological Split", "কোনো তথ্য ফাঁস ছাড়া বছরভিত্তিক বিভাজন")}</h2>
              <p className="mt-2 max-w-3xl text-[16px] text-rk-ink leading-relaxed">
                {tr(
                  "Flood forecasting models often suffer from temporal and spatial leakage when samples are randomly shuffled. Rokkha enforces strict year-separated partitioning.",
                  "সাধারণত এলোমেলো স্যাম্পলিংয়ে অতীতের ডেটা ভবিষ্যতের সঙ্গে মিশে যায়। রক্ষা কঠোরভাবে বছরভিত্তিক বিভাজন নিশ্চিত করে।"
                )}
              </p>

              {/* Split Table */}
              <div className="mt-6 overflow-hidden rounded-2xl border border-rk-line bg-rk-surface shadow-sm">
                <div className="p-4 sm:p-5 border-b border-rk-line flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base sm:text-lg font-extrabold text-rk-forest">
                    {tr("Dataset Partitioning across 21,100+ District-Days", "২১,১০০+ জেলা-দিনের ডেটাসেট বিভাজন")}
                  </h3>
                  <span className="font-mono text-xs text-rk-muted">
                    {tr("Unit: District-Day (requires valid rain + ≥ 50% radar pass)", "একক: জেলা-দিন (বৃষ্টি ও ≥ ৫০% রাডার কভারেজ আবশ্যক)")}
                  </span>
                </div>
                {meta?.rows && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[13.5px]">
                      <thead className="bg-rk-secondary font-mono text-[11px] uppercase tracking-wider text-rk-muted border-b border-rk-line">
                        <tr>
                          <th className="py-2.5 px-4 sm:px-6">Period</th>
                          <th>Role & Description</th>
                          <th className="text-right">District-Days</th>
                          <th className="text-right">Floods Observed</th>
                          <th className="text-right px-4 sm:px-6">Prevalence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rk-line font-mono text-rk-ink">
                        <tr>
                          <td className="py-3 px-4 sm:px-6 font-bold text-rk-forest">2016–2021</td>
                          <td className="font-sans text-[13px]">{tr("Model Training (49 trees, parameters fitted)", "মডেল প্রশিক্ষণ (৪৯টি ট্রি, প্যারামিটার ফিটিং)")}</td>
                          <td className="text-right">{meta.rows.train_2016_2021.rows.toLocaleString("en-GB")}</td>
                          <td className="text-right">{meta.rows.train_2016_2021.floods}</td>
                          <td className="text-right px-4 sm:px-6 text-rk-muted">{((meta.rows.train_2016_2021.floods / meta.rows.train_2016_2021.rows) * 100).toFixed(2)}%</td>
                        </tr>
                        <tr>
                          <td className="py-3 px-4 sm:px-6 font-bold text-rk-forest">2022</td>
                          <td className="font-sans text-[13px]">{tr("Validation (Isotonic calibration & alert thresholds chosen)", "ভ্যালিডেশন (ক্যালিব্রেশন ও থ্রেশহোল্ড নির্ধারণ)")}</td>
                          <td className="text-right">{meta.rows.validation_2022.rows.toLocaleString("en-GB")}</td>
                          <td className="text-right">{meta.rows.validation_2022.floods}</td>
                          <td className="text-right px-4 sm:px-6 text-rk-muted">{((meta.rows.validation_2022.floods / meta.rows.validation_2022.rows) * 100).toFixed(2)}%</td>
                        </tr>
                        <tr className="bg-rk-brand-soft/50 font-semibold">
                          <td className="py-3 px-4 sm:px-6 text-rk-forest flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-rk-brand" />
                            2023–2024
                          </td>
                          <td className="font-sans text-[13px]">{tr("Held-Out Test (Evaluated once, never seen during training)", "টেস্ট ডেটাসেট (মডেল প্রশিক্ষণে কখনো ব্যবহৃত হয়নি)")}</td>
                          <td className="text-right">{meta.rows.test_2023_2024.rows.toLocaleString("en-GB")}</td>
                          <td className="text-right">{meta.rows.test_2023_2024.floods}</td>
                          <td className="text-right px-4 sm:px-6 text-rk-forest font-bold">{((meta.rows.test_2023_2024.floods / meta.rows.test_2023_2024.rows) * 100).toFixed(2)}%</td>
                        </tr>
                        <tr className="bg-rk-brand-soft/30">
                          <td className="py-3 px-4 sm:px-6 text-rk-forest">2025</td>
                          <td className="font-sans text-[13px]">{tr("Unseen Prospective Verification (Model frozen, tested on new year)", "পরবর্তী যাচাই (মডেল সম্পূর্ণ অপরিবর্তিত রেখে নতুন বছরে পরীক্ষা)")}</td>
                          <td className="text-right">{c25.model.rows.toLocaleString("en-GB")}</td>
                          <td className="text-right">{c25.model.floods}</td>
                          <td className="text-right px-4 sm:px-6 text-rk-muted">{((c25.model.floods / c25.model.rows) * 100).toFixed(2)}%</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="bg-rk-secondary/60 px-5 py-3 border-t border-rk-line text-[12px] text-rk-muted">
                  {tr(
                    "Integrity Guarantee: Model weights, tree splits, and alert cutoffs were locked on 2016–2022 data before running on 2023–2024 test data.",
                    "সততার নিশ্চয়তা: ২০২৩–২০২৪ টেস্ট ডেটায় চালানোর আগে ২০১৬–২০২২ তথ্যের ওপর মডেলের সমস্ত প্যারামিটার ও থ্রেশহোল্ড চূড়ান্ত করা হয়েছিল।"
                  )}
                </div>
              </div>

              {/* Key Environmental Signals Visualized */}
              <div className="mt-8 grid gap-6 lg:grid-cols-2">
                <ChartFrame
                  id="river"
                  title={tr("Hydraulic Signal: GloFAS River Flow", "হাইড্রোলিক সিগন্যাল: গ্লোফাস নদী-প্রবাহ")}
                  kind="model-output"
                  bn={bn}
                  measures={{ en: "Modelled daily river discharge (m³/s); dashed = forecast, dotted = 30-day mean", bn: "মডেল-ভিত্তিক দৈনিক নদী-প্রবাহ (ঘনমিটার/সেকেন্ড); ডটেড = পূর্বাভাস, বিন্দু-বিন্দু = ৩০ দিনের গড়" }}
                  units="m³/s"
                  period={{ en: "Recent 90 days + 10-day forecast", bn: "সাম্প্রতিক ৯০ দিন + ১০ দিনের পূর্বাভাস" }}
                  source="Copernicus GloFAS via Open-Meteo"
                  takeaway={{ en: "Gives the model three inputs: the flow level, its 3-day change, and how far it is from the 30-day average.", bn: "মডেলকে তিনটি ইনপুট দেয়: প্রবাহের মাত্রা, ৩ দিনের পরিবর্তন, এবং ৩০ দিনের গড় থেকে ব্যবধান।" }}
                  limits={{ en: "Output of a global model on a 0.05° grid. It is not a gauge reading.", bn: "০.০৫° গ্রিডের বৈশ্বিক মডেলের ফল। এটি গেজের পাঠ নয়।" }}
                  controls={stations ? (
                    <label className="flex flex-wrap items-center gap-2 text-[12.5px] text-rk-ink">
                      <span className="font-semibold">{tr("Station:", "স্টেশন:")}</span>
                      <select value={station?.id ?? ""} onChange={(e) => setStation(stations.find((x) => x.id === e.target.value) ?? null)} className="h-8 rounded-lg border border-rk-line bg-rk-surface px-2 text-[12.5px]">
                        {stations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </label>
                  ) : null}
                >
                  {station ? <Hydrograph series={station.series} usual={station.usual} bn={bn} /> : <p className="text-rk-muted py-8 text-center">{tr("Loading river hydrograph…", "লোড হচ্ছে…")}</p>}
                </ChartFrame>

                <ChartFrame
                  id="events"
                  title={tr("Ground Truth: 10 Major UNOSAT Flood Analyses", "বাস্তব রেকর্ড: ১০টি প্রধান ইউনোস্যাট প্লাবন বিশ্লেষণ")}
                  kind="observation"
                  bn={bn}
                  measures={{ en: "Flood area mapped across Bangladesh by satellite analysts", bn: "স্যাটেলাইট বিশ্লেষকদের মানচিত্রিত বাংলাদেশের বন্যাকবলিত এলাকা" }}
                  units={{ en: "km² mapped extent", bn: "বর্গকিমি মানচিত্রিত এলাকা" }}
                  period={{ en: "2016–2024 historical events", bn: "২০১৬–২০২৪ সালের ঐতিহাসিক ঘটনা" }}
                  source="UNOSAT Satellite Flood AI / Rapid Mapping"
                  takeaway={{ en: "Ten flood events mapped by analysts from satellite images. Rokkha uses them as a record of where floods really reached.", bn: "বিশ্লেষকদের স্যাটেলাইট ছবি থেকে মানচিত্রিত দশটি বন্যার ঘটনা। বন্যা সত্যিই কোথায় পৌঁছেছিল তার রেকর্ড হিসেবে রক্ষা এগুলো ব্যবহার করে।" }}
                  limits={{ en: "Each analysis covers one disaster response. An area that was not mapped was not observed; it is not confirmed dry.", bn: "প্রতিটি বিশ্লেষণ একটি দুর্যোগ-সাড়ার জন্য। যে এলাকা মানচিত্রিত হয়নি তা দেখা হয়নি; শুকনো প্রমাণিত নয়।" }}
                >
                  <div className="rounded-xl bg-rk-forest p-3">
                    {events && events.length ? (
                      <EventTimeline events={events} caption="Ten verified UNOSAT flood disaster activations, 2016–2024" />
                    ) : (
                      <p className="text-white/70 py-8 text-center">{tr("Loading flood events…", "লোড হচ্ছে…")}</p>
                    )}
                  </div>
                </ChartFrame>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ══════════════════════════════════════
          TAB 3: MODEL EVALUATION & BENCHMARKS
      ══════════════════════════════════════ */}
      {active === "performance" && (
        <div className="animate-in fade-in duration-200">
          <section className="bg-rk-page py-10 md:py-14">
            <div className={wrap}>
              <p className={`${eyebrow} text-rk-clay-text`}>{tr("Model Evaluation", "মডেল যাচাই ও বেঞ্চমার্ক")}</p>
              <h2 className={`${h2} text-rk-forest`}>{tr("Honest Benchmark on Unseen Years", "অদেখা বছরের ডেটায় নিরপেক্ষ মূল্যায়ন")}</h2>
              <p className="mt-2 max-w-3xl text-[16px] text-rk-ink leading-relaxed">
                {tr(
                  "Because floods occur on only ~2.3% of district-days, standard accuracy is misleading (a dummy model predicting 'dry' achieves 97.7% accuracy). We benchmark using PR-AUC, ROC-AUC, Brier score, and Alert Precision/Recall against Persistence and Climatology baselines.",
                  "যেহেতু বন্যার হার মাত্র ২.৩%, সাধারণ অ্যাকুরেসি অর্থহীন। আমরা পিআর-এইউসি, আরওসি-এইউসি, ব্রায়ার স্কোর এবং প্রিসিশন/রিকলের মাধ্যমে মডেলের প্রকৃত কার্যকারিতা প্রমাণ করি।"
                )}
              </p>

              {t ? (
                <>
                  {/* Metric Comparison Line Chart */}
                  <div className="mt-8">
                    <ChartFrame
                      id="perf"
                      title={tr("Evaluation Metric Across Chronological Periods", "বিভিন্ন সময়কালে মূল্যায়নের ফলাফল")}
                      kind="evaluation"
                      bn={bn}
                      measures={{ en: `${metric.label} of the model against two simple baselines${metric.lowerBetter ? " (lower is better)" : ""}`, bn: `দুটি সহজ বেসলাইনের সঙ্গে মডেলের তুলনা: ${metric.label}${metric.lowerBetter ? " (কম হলে ভালো)" : ""}` }}
                      units={metric.id === "brier" ? { en: "squared probability error (0 = perfect)", bn: "সম্ভাবনার বর্গ-ত্রুটি (০ = নিখুঁত)" } : { en: "score (0 to 1)", bn: "স্কোর (০ থেকে ১)" }}
                      period={{ en: "2022 validation · 2023–2024 test · 2025 later check", bn: "২০২২ যাচাই · ২০২৩–২০২৪ পরীক্ষা · ২০২৫ পরবর্তী যাচাই" }}
                      source="flood_model.meta.json & check_2025.json"
                      howToRead={{ en: "Switch the measure to see different sides of reliability. Persistence means 'today looks like the latest satellite pass'. Climatology means 'the usual flood rate for that district and month'.", bn: "পরিমাপ বদলে নির্ভরযোগ্যতার ভিন্ন দিক দেখুন। পারসিস্টেন্স মানে 'আজকের অবস্থা সর্বশেষ স্যাটেলাইট পাসের মতো'। ক্লাইমাটোলজি মানে 'ওই জেলা ও মাসের স্বাভাবিক বন্যার হার'।" }}
                      takeaway={
                        perfMetric === "alert_recall"
                          ? { en: "At Alert the model catches 42% of floods in 2023–24, a little fewer than the persistence rule (47%). It trades some recall for fewer false alarms.", bn: "অ্যালার্ট স্তরে ২০২৩–২৪ সালে মডেল ৪২% বন্যা ধরেছে, পারসিস্টেন্স নিয়মের (৪৭%) চেয়ে সামান্য কম। কিছু রিকল ছেড়ে ভুয়া সতর্কতা কমানো হয়েছে।" }
                          : perfMetric === "alert_precision"
                            ? { en: "About 60% of Alert days in 2023–24 had a flood seen by the satellite, against about 21% for the usual-rate baseline.", bn: "২০২৩–২৪ সালে অ্যালার্টের প্রায় ৬০% দিনে স্যাটেলাইট বন্যা দেখেছে; স্বাভাবিক-হারের বেসলাইনে তা প্রায় ২১%।" }
                            : { en: "PR-AUC is 0.46 on the 2023–24 test years and 0.57 on 2025. The persistence rule scores 0.42 and 0.50, so the model's edge over it is modest. It is far ahead of the usual-rate baseline (0.17 and 0.21).", bn: "২০২৩–২৪ পরীক্ষায় PR-AUC ০.৪৬ এবং ২০২৫-এ ০.৫৭। পারসিস্টেন্স নিয়মের স্কোর ০.৪২ ও ০.৫০, তাই মডেলের সুবিধা সামান্য। স্বাভাবিক-হারের বেসলাইনের (০.১৭ ও ০.২১) চেয়ে অনেক এগিয়ে।" }
                      }
                      limits={{ en: "Scores are for whole districts. A village inside a district can flood when the district score is low. Floods are about 2% of days, so scores swing with a few events.", bn: "স্কোর পুরো জেলার জন্য। জেলার স্কোর কম হলেও জেলার ভেতরের কোনো গ্রাম প্লাবিত হতে পারে। বন্যা মাত্র প্রায় ২% দিনে, তাই কয়েকটি ঘটনায় স্কোর বদলে যায়।" }}
                      controls={
                        <div className="flex flex-wrap items-center gap-2">
                          <div role="group" aria-label="Select metric" className="flex flex-wrap gap-1">
                            {METRICS.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                aria-pressed={perfMetric === m.id}
                                onClick={() => setPerfMetric(m.id)}
                                className={`min-h-8 rounded-lg border px-2.5 text-[12px] font-semibold transition-colors ${perfMetric === m.id ? "border-rk-brand bg-rk-brand-soft text-rk-forest" : "border-rk-line bg-rk-surface text-rk-ink hover:bg-rk-secondary"}`}
                              >
                                {m.label}
                              </button>
                            ))}
                          </div>
                          <Legend series={perfSeries} hidden={perfHidden} onToggle={(id) => setPerfHidden((h) => toggle(h, id))} />
                        </div>
                      }
                    >
                      <LineChart
                        xLabels={PERIODS}
                        series={perfSeries}
                        hidden={perfHidden}
                        yMax={metric.max}
                        yTicks={metric.max === 1 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.01, 0.02, 0.03, 0.04, 0.05]}
                        yLabel={metric.label}
                        format={(v) => (metric.id === "brier" ? v.toFixed(4) : v.toFixed(3))}
                        bands={[{ from: 0, to: 0, label: "Tuning year (optimistic)", color: "rgba(233,185,73,0.12)" }]}
                        caption={`${metric.label} across chronological evaluation periods`}
                      />
                      <p className="mt-2 text-[12px] text-rk-muted font-mono">{GLOSSARY[metric.term].def}</p>
                    </ChartFrame>
                  </div>

                  {/* Side-by-Side: Precision vs Recall Scatter & Probability Calibration */}
                  <div className="mt-6 grid gap-6 lg:grid-cols-2">
                    <ChartFrame
                      id="pr"
                      title={tr("Warning Threshold Tradeoff: Precision vs. Recall", "সতর্কতা থ্রেশহোল্ড: প্রিসিশন বনাম রিকল")}
                      kind="evaluation"
                      bn={bn}
                      measures={{ en: "Where the Watch and Alert thresholds sit, next to the baseline rules", bn: "ওয়াচ ও অ্যালার্ট থ্রেশহোল্ড কোথায় বসে, বেসলাইন নিয়মের পাশে" }}
                      units={{ en: "share (0 to 1)", bn: "অংশ (০ থেকে ১)" }}
                      period={scatterPeriod === "test" ? { en: "2023–2024 test", bn: "২০২৩–২০২৪ পরীক্ষা" } : { en: "2025 later check", bn: "২০২৫ পরবর্তী যাচাই" }}
                      source="flood_model.meta.json & check_2025.json"
                      howToRead={{ en: "Higher means more precise (fewer false alarms). Further right means more floods caught (fewer missed).", bn: "ওপরে মানে বেশি নির্ভুল (ভুয়া সতর্কতা কম)। ডানে মানে বেশি বন্যা ধরা (ছুটে যাওয়া কম)।" }}
                      takeaway={{ en: "Watch catches 62% of floods but 65% of Watch days are false alarms. Alert is right about 60% of the time (75% in 2025) but catches fewer floods (42%).", bn: "ওয়াচ ৬২% বন্যা ধরে, তবে ওয়াচ-দিনের ৬৫% ভুয়া সতর্কতা। অ্যালার্ট প্রায় ৬০% ক্ষেত্রে সঠিক (২০২৫-এ ৭৫%), কিন্তু কম বন্যা (৪২%) ধরে।" }}
                      limits={{ en: "The version without satellite inputs is shown for the 2023–2024 test years only.", bn: "স্যাটেলাইট ইনপুট ছাড়া সংস্করণটি শুধু ২০২৩–২০২৪ পরীক্ষার বছরের জন্য দেখানো।" }}
                      controls={
                        <div className="flex flex-wrap items-center gap-2">
                          <div role="group" aria-label="Select period" className="flex gap-1">
                            {([["test", "2023–2024 Test"], ["check", "2025 Check"]] as const).map(([k, l]) => (
                              <button
                                key={k}
                                type="button"
                                aria-pressed={scatterPeriod === k}
                                onClick={() => setScatterPeriod(k)}
                                className={`min-h-8 rounded-lg border px-2.5 text-[12px] font-semibold transition-colors ${scatterPeriod === k ? "border-rk-brand bg-rk-brand-soft text-rk-forest" : "border-rk-line bg-rk-surface text-rk-ink"}`}
                              >
                                {l}
                              </button>
                            ))}
                          </div>
                          <Legend
                            series={[
                              { id: "model", label: "Model", color: "#247A5B", values: [] },
                              { id: "baselines", label: "Baselines", color: "#B87955", values: [] },
                              ...(scatterPeriod === "test" ? [{ id: "ablation", label: "No-Satellite Ablation", color: "#6FA9B5", values: [] }] : []),
                            ]}
                            hidden={scatterHidden}
                            onToggle={(id) => setScatterHidden((h) => toggle(h, id))}
                          />
                        </div>
                      }
                    >
                      <Scatter points={scatterPoints} hidden={scatterHidden} caption="Precision vs recall for each warning rule" />
                    </ChartFrame>

                    <ChartFrame
                      id="cal"
                      title={tr("Reliability Diagram: Probability Calibration", "সম্ভাবনার যথার্থতা ও ক্যালিব্রেশন")}
                      kind="evaluation"
                      bn={bn}
                      measures={{ en: "Predicted probability (x) against the flood rate actually seen (y); bubble size = days in the group", bn: "পূর্বাভাসিত সম্ভাবনা (x) বনাম বাস্তবে দেখা বন্যার হার (y); বুদবুদের আকার = গোষ্ঠীর দিন সংখ্যা" }}
                      units={{ en: "probability 0–1", bn: "সম্ভাবনা ০–১" }}
                      period={{ en: "2023–2024 test and 2025 later check", bn: "২০২৩–২০২৪ পরীক্ষা ও ২০২৫ পরবর্তী যাচাই" }}
                      source="flood_model.meta.json · calibration_table & check_2025.json"
                      howToRead={{ en: "Points on the dashed diagonal mean the stated probability matches how often floods really happened.", bn: "ড্যাশ-করা কর্ণে থাকা বিন্দু মানে বলা সম্ভাবনা আর বাস্তবে বন্যা হওয়ার হার মিলেছে।" }}
                      takeaway={{ en: "In the 2023–24 test the model tended to give slightly higher probabilities than the floods that followed: of days it rated 0.8 or more, about 81% had a flood.", bn: "২০২৩–২৪ পরীক্ষায় মডেল প্রকৃত বন্যার চেয়ে কিছুটা বেশি সম্ভাবনা দিয়েছে: যেসব দিনে ০.৮ বা তার বেশি দেওয়া হয়েছিল, তার প্রায় ৮১%-এ বন্যা হয়েছিল।" }}
                      limits={{ en: "The highest-probability groups contain few days, so their rates are uncertain.", bn: "সবচেয়ে বেশি সম্ভাবনার গোষ্ঠীগুলোতে দিন কম, তাই তাদের হার অনিশ্চিত।" }}
                      controls={
                        <Legend
                          series={[
                            { id: "test", label: "2023–2024 Test", color: "#247A5B", values: [] },
                            { id: "check", label: "2025 Check", color: "#B87955", values: [] },
                          ]}
                          hidden={relHidden}
                          onToggle={(id) => setRelHidden((h) => toggle(h, id))}
                        />
                      }
                    >
                      <ReliabilityMulti
                        sets={[
                          { id: "test", label: "2023–2024", color: "#247A5B", bins: t.model.calibration_table },
                          { id: "check", label: "2025", color: "#B87955", bins: c25.reliability },
                        ]}
                        hidden={relHidden}
                        caption="Reliability diagram of predicted flood probabilities"
                      />
                    </ChartFrame>
                  </div>

                  {/* Complete Benchmark Table */}
                  <figure className="m-0 mt-6 overflow-hidden rounded-2xl border border-rk-line bg-rk-surface shadow-sm">
                    <figcaption className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 pb-3 border-b border-rk-line">
                      <div>
                        <h3 className="text-lg font-extrabold text-rk-forest">{tr("Full Benchmark Comparison Table", "সম্পূর্ণ তুলনামূলক বেঞ্চমার্ক সারণী")}</h3>
                        <p className="text-xs text-rk-muted mt-0.5">
                          {tr("Complete evaluation across all test years, baselines, and ablation variants", "টেস্ট ডেটাসেট, বেসলাইন ও অ্যাবলেশন ভ্যারিয়েন্টের বিশদ পরিসংখ্যান")}
                        </p>
                      </div>
                      <span className="font-mono text-[11.5px] rounded bg-rk-secondary px-2.5 py-1 text-rk-forest border border-rk-line">
                        Watch ≥ {meta?.alert_thresholds?.watch} · Alert ≥ {meta?.alert_thresholds?.alert}
                      </span>
                    </figcaption>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[760px] text-left text-[13px]">
                        <thead className="bg-rk-secondary font-mono text-[10.5px] uppercase tracking-wider text-rk-muted">
                          <tr>
                            <th className="px-5 py-3">Model / Strategy</th>
                            <th>Period</th>
                            <th className="text-right">District-Days</th>
                            <th className="text-right">Floods</th>
                            <th className="text-right font-bold text-rk-forest" title={GLOSSARY.prauc.def}>PR-AUC</th>
                            <th className="text-right" title={GLOSSARY.rocauc.def}>ROC-AUC</th>
                            <th className="text-right" title={GLOSSARY.brier.def}>Brier</th>
                            <th className="text-right" title={GLOSSARY.precision.def}>Alert Prec.</th>
                            <th className="px-5 text-right" title={GLOSSARY.recall.def}>Alert Rec.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-rk-line font-mono text-rk-ink">
                          {([
                            ["Rokkha Model (Tuning Year)", "2022", v22, v22?.at_alert, false],
                            ["Rokkha Model (Held-Out Test)", "2023–2024", t.model, t.model.at_alert, true],
                            ["Persistence Baseline", "2023–2024", t.baseline_persistence, t.baseline_persistence.decision, false],
                            ["Climatology Baseline", "2023–2024", t.baseline_climatology, t.baseline_climatology.decision, false],
                            ["Ablation: No Satellite Inputs", "2023–2024", t.without_satellite_inputs.test, t.without_satellite_inputs.test.at_alert, false],
                            ["Onset Days Only (Flood Start)", "2023–2024", t.onset_days.model, null, false],
                            ["Rokkha Model (Prospective Check)", "2025", c25.model, c25.model.at_alert, true],
                            ["Persistence Baseline", "2025", c25.persistence, c25.persistence.decision, false],
                            ["Climatology Baseline", "2025", c25.climatology, c25.climatology.decision, false],
                          ] as [string, string, any, any, boolean][]).map(([name, period, o, d, isHighlight], idx) =>
                            o ? (
                              <tr key={idx} className={isHighlight ? "bg-rk-brand-soft/60 font-semibold" : "hover:bg-rk-secondary/40"}>
                                <td className="px-5 py-2.5 font-sans text-rk-forest flex items-center gap-1.5">
                                  {isHighlight && <CheckCircle2 className="h-3.5 w-3.5 text-rk-brand shrink-0" aria-hidden="true" />}
                                  {name}
                                </td>
                                <td>{period}</td>
                                <td className="text-right">{o.rows?.toLocaleString("en-GB")}</td>
                                <td className="text-right">{o.floods}</td>
                                <td className="text-right font-bold text-rk-forest">{o.pr_auc?.toFixed(3)}</td>
                                <td className="text-right">{o.roc_auc?.toFixed(3)}</td>
                                <td className="text-right">{o.brier?.toFixed(4)}</td>
                                <td className="text-right">{d ? d.precision.toFixed(2) : "—"}</td>
                                <td className="px-5 text-right">{d ? d.recall.toFixed(2) : "—"}</td>
                              </tr>
                            ) : null
                          )}
                        </tbody>
                      </table>
                    </div>
                    <div className="px-5 py-3 bg-rk-secondary/40 border-t border-rk-line text-[11.5px] text-rk-muted">
                      {tr(
                        "Persistence baseline assumes today matches the latest radar pass. Climatology baseline predicts average historical flood frequency. Onset days: previous satellite pass was completely dry.",
                        "পারসিস্টেন্স বেসলাইন ধরে নেয় আজকের দিনটি আগের রাডার পাসের মতোই থাকবে। অনসেট ডে: আগের স্যাটেলাইট পাসে প্লাবন ধরা পড়েনি।"
                      )}
                    </div>
                  </figure>

                  {/* Division Breakdown */}
                  <div className="mt-6">
                    <ChartFrame
                      id="div"
                      title={tr("Generalization by Division (Spatial Hold-Out)", "বিভাগভিত্তিক কার্যকারিতা (স্থানিক যাচাই)")}
                      kind="evaluation"
                      bn={bn}
                      measures={{ en: "PR-AUC on the 2023–2024 test days in each division", bn: "প্রতিটি বিভাগের ২০২৩–২০২৪ পরীক্ষার দিনে PR-AUC" }}
                      units={{ en: "PR-AUC (0 to 1)", bn: "PR-AUC (০ থেকে ১)" }}
                      period={{ en: "2023–2024 test period", bn: "২০২৩–২০২৪ পরীক্ষার সময়" }}
                      source="flood_model.meta.json · held_out_division"
                      takeaway={{ en: "Sylhet scores highest (0.72) and also has about half of all test floods (50 of 109). Barishal (0.15) and Rajshahi (0.04) score low. Treat the model as most reliable in Sylhet.", bn: "সিলেট সবচেয়ে বেশি (০.৭২) পায় এবং পরীক্ষার প্রায় অর্ধেক বন্যা (১০৯টির মধ্যে ৫০টি) সেখানে। বরিশাল (০.১৫) ও রাজশাহী (০.০৪) কম পায়। সিলেটেই মডেলকে সবচেয়ে নির্ভরযোগ্য ধরুন।" }}
                      limits={{ en: "Divisions with fewer than 5 observed floods (Khulna, Rangpur) are left out because a score would mean little.", bn: "যেসব বিভাগে ৫টির কম বন্যা দেখা গেছে (খুলনা, রংপুর) সেগুলো বাদ, কারণ স্কোরের অর্থ থাকে না।" }}
                    >
                      <div className="py-2">
                        <HBars
                          rows={Object.entries(t.held_out_division as Record<string, any>)
                            .filter(([, v]) => v.pr_auc != null)
                            .sort((a, b) => b[1].pr_auc - a[1].pr_auc)
                            .map(([k, v]) => ({
                              label: `${k} Division (${v.floods} recorded floods)`,
                              value: v.pr_auc,
                              color: "#2C6573",
                              strong: v.pr_auc > 0.5,
                            }))}
                          max={1}
                          caption="PR-AUC by held-out division"
                        />
                      </div>
                    </ChartFrame>
                  </div>
                </>
              ) : (
                <p className="mt-8 text-rk-muted py-8 text-center">{tr("Evaluation metrics not available.", "ফলাফল পাওয়া যায়নি।")}</p>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ══════════════════════════════════════
          TAB: GEOGRAPHY EVIDENCE (river links, rain cell, ground facts per district)
      ══════════════════════════════════════ */}
      {active === "geography" && (
        <div className="animate-in fade-in duration-200">
          <section className="bg-rk-page py-10 md:py-14">
            <div className={wrap}>
              <h2 className={`${h2} text-rk-forest`}>{tr("Geography behind the numbers", "সংখ্যার পেছনের ভূগোল")}</h2>
              <GeographyEvidence tr={tr} bn={bn} />
            </div>
          </section>
        </div>
      )}

      {/* ══════════════════════════════════════
          TAB 4: WARNINGS & LIMITATIONS
      ══════════════════════════════════════ */}
      {active === "warnings" && (
        <div className="animate-in fade-in duration-200">
          <section className="bg-rk-page py-10 md:py-14">
            <div className={wrap}>
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <p className={`${eyebrow} text-rk-clay-text`}>{tr("Honest AI & Operational Boundaries", "দায়িত্বশীল ব্যবহার ও সীমাবদ্ধতা")}</p>
                  <h2 className={`${h2} text-rk-forest`}>{tr("Failure Modes, Weaknesses & Warnings", "দুর্বলতা, পরিচিত ত্রুটি ও সতর্কতা")}</h2>
                </div>
                <p className="max-w-md text-[14.5px] text-rk-muted">
                  {tr(
                    "Where the model works well, and where it does not. Read this before relying on a result.",
                    "মডেল কোথায় ভালো কাজ করে আর কোথায় করে না। কোনো ফলের ওপর নির্ভর করার আগে এটি পড়ুন।"
                  )}
                </p>
              </div>

              <ModelSecondLook tr={tr} bn={bn} />

              {/* Prominent Weakness Callout: Onset Days */}
              {t?.onset_days && (
                <div className="mt-8 rounded-2xl border border-[#F3D89A] bg-[#FFFBEB] p-5 shadow-sm">
                  <div className="flex items-start gap-3.5">
                    <div className="h-10 w-10 rounded-full bg-[#FEF3C7] text-[#D97706] flex items-center justify-center shrink-0 mt-0.5" aria-hidden="true">
                      <AlertTriangle className="h-5 w-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[17px] font-extrabold text-rk-forest">
                          {tr("Primary Known Weakness: Flood Onset Days", "প্রধান পরিচিত দুর্বলতা: প্লাবনের শুরুর দিন")}
                        </h3>
                        <span className="inline-flex items-center gap-2 rounded-xl border border-[#F3D89A] bg-white px-3 py-1.5 text-xs shadow-xs">
                          <span className="text-rk-muted font-medium">{tr("PR-AUC Drops to", "PR-AUC নেমে আসে")}</span>
                          <strong className="font-mono font-extrabold text-[#D97706]">{t.onset_days.model.pr_auc}</strong>
                        </span>
                      </div>
                      <p className="mt-2 text-[14px] leading-relaxed text-rk-ink">
                        {tr(
                          `When the most recent Sentinel-1 radar pass was completely dry (${t.onset_days.model.rows.toLocaleString("en-GB")} test days, ${t.onset_days.model.floods} floods), model performance drops significantly. Predicting the very first day of waterlogging before radar confirmation is inherently challenging. At Watch level, the model successfully caught ${t.onset_days.model.at_watch.floods_caught} onset events, but missed ${t.onset_days.model.at_watch.floods_missed}. Users should be aware that confidence is highest once water has begun accumulating.`,
                          `যখন আগের সেন্টিনেল-১ পাসে কোনো প্লাবন ছিল না (${t.onset_days.model.rows.toLocaleString("en-GB")} টেস্ট দিন, ${t.onset_days.model.floods}টি প্লাবন), তখন মডেলের পিআর-এইউসি নেমে আসে ${t.onset_days.model.pr_auc}-এ। নজরদারি স্তরে মডেলটি ${t.onset_days.model.at_watch.floods_caught}টি শুরুর ঘটনা সফলভাবে শনাক্ত করলেও ${t.onset_days.model.at_watch.floods_missed}টি মিস করেছে।`
                        )}
                      </p>
                      <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="rounded-xl border border-rk-line bg-white px-3.5 py-2.5 flex items-center justify-between gap-3 shadow-xs">
                          <span className="inline-flex items-center gap-2 text-xs font-semibold text-rk-forest">
                            <span className="h-7 w-7 rounded-full bg-[#EAF7EF] text-[#156B3D] inline-flex items-center justify-center shrink-0" aria-hidden="true">
                              <Crosshair className="h-3.5 w-3.5" />
                            </span>
                            {tr("Onset Caught at Watch", "নজরদারিতে ধরা")}
                          </span>
                          <strong className="text-lg font-extrabold text-[#156B3D]">{t.onset_days.model.at_watch.floods_caught}</strong>
                        </div>
                        <div className="rounded-xl border border-rk-line bg-white px-3.5 py-2.5 flex items-center justify-between gap-3 shadow-xs">
                          <span className="inline-flex items-center gap-2 text-xs font-semibold text-rk-forest">
                            <span className="h-7 w-7 rounded-full bg-[#FDECEC] text-[#DC2626] inline-flex items-center justify-center shrink-0" aria-hidden="true">
                              <XCircle className="h-3.5 w-3.5" />
                            </span>
                            {tr("Onset Missed at Watch", "নজরদারিতে মিস")}
                          </span>
                          <strong className="text-lg font-extrabold text-[#DC2626]">{t.onset_days.model.at_watch.floods_missed}</strong>
                        </div>
                        <div className="rounded-xl border border-rk-line bg-white px-3.5 py-2.5 flex items-center justify-between gap-3 shadow-xs">
                          <span className="inline-flex items-center gap-2 text-xs font-semibold text-rk-forest">
                            <span className="h-7 w-7 rounded-full bg-[#EAF7EF] text-[#165B43] inline-flex items-center justify-center shrink-0" aria-hidden="true">
                              <Waves className="h-3.5 w-3.5" />
                            </span>
                            {tr("Total Onset Flood Events", "মোট শুরুর প্লাবন")}
                          </span>
                          <strong className="text-lg font-extrabold text-[#165B43]">{t.onset_days.model.floods}</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 4 Core Operational Limitations Cards */}
              <div className="mt-6 grid gap-4 md:grid-cols-2">
                {[
                  {
                    icon: Shield,
                    t: tr("Not an Official Warning (Regulatory Precedence)", "সরকারি সতর্কবার্তা নয় (আইনি মর্যাদা)"),
                    d: tr(
                      "Rokkha is a community preparedness and early anticipation tool. Official flood warnings and evacuation orders are issued by national and local government authorities.",
                      "রক্ষা একটি আগাম প্রস্তুতিমূলক প্রযুক্তি। সরকারি বন্যা সতর্কবার্তা ও সরে যাওয়ার নির্দেশ দেয় সরকারি কর্তৃপক্ষ।"
                    ),
                  },
                  {
                    icon: Radar,
                    t: tr("Physical Radar Blind Spots (Sentinel-1 SAR)", "রাডারের সীমাবদ্ধতা ও অন্ধবিন্দু"),
                    d: tr(
                      "Synthetic Aperture Radar cannot penetrate dense tree canopy, steep hills, or narrow urban concrete corridors. Rapid urban flash waterlogging (e.g. Dhaka street floods) is not reliably detected. 8 hilly/forested districts are explicitly excluded from daily forecasts.",
                      "ঘন বন, পাহাড়ি এলাকা ও শহরের কংক্রিট বিল্ডিংয়ে রাডার সিগন্যাল বাধাগ্রস্ত হয়। তাই দ্রুতগতির শহুরে জলাবদ্ধতা রাডারে ধরা পড়ে না। ৮টি জেলা মডেলের আওতামুক্ত রাখা হয়েছে।"
                    ),
                  },
                  {
                    icon: Waves,
                    t: tr("Hydrological Model vs. Physical Gauges", "হাইড্রোলজিক্যাল মডেল বনাম গেজ রিডিং"),
                    d: tr(
                      "River inputs rely on GloFAS numerical model discharge at 9 global grid points rather than real-time physical telemetry river gauges. Measured river water levels will only be surfaced when authorized direct sensor APIs are integrated.",
                      "নদীর তথ্য মূলত গ্লোফাস বৈশ্বিক নিউমেরিক্যাল মডেল থেকে সংগৃহীত, যা সরাসরি নদীর গেজ মাপ নয়। অনুমোদিত সরকারি সেন্সর ডেটা যুক্ত হলে সরাসরি গেজ রিডিং প্রদর্শিত হবে।"
                    ),
                  },
                  {
                    icon: Calendar,
                    t: tr("Spatial Granularity & 1-Day Forecast Horizon", "স্থানিক রেজোলিউশন ও ১-দিনের পূর্বাভাস সীমা"),
                    d: tr(
                      "Predictions are produced once daily at district aggregate level (~90m Point Check raster). Micro-topography differences (such as individual houses or raised plinths) require on-ground local inspection.",
                      "পূর্বাভাস দৈনিক একবার জেলা পর্যায়ে দেওয়া হয়। কোনো সুনির্দিষ্ট বাড়ি বা উঁচু ভিটার অবস্থা জানতে স্থানীয় পর্যায়ে যাচাই আবশ্যক।"
                    ),
                  },
                ].map((c) => (
                  <div key={c.t} className="rounded-2xl border border-rk-line bg-white p-5 shadow-sm flex items-start gap-3.5">
                    <div className="h-10 w-10 rounded-full bg-[#EAF7EF] border border-[#CBEAD7] text-[#165B43] flex items-center justify-center shrink-0 mt-0.5" aria-hidden="true">
                      <c.icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[15px] font-extrabold text-rk-forest leading-snug">{c.t}</h3>
                      <p className="mt-1.5 text-[13.5px] leading-relaxed text-rk-ink">{c.d}</p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Quick Action Navigation */}
              <div className="mt-8 flex flex-col sm:flex-row items-center gap-3">
                <button
                  type="button"
                  onClick={() => onAction({ kind: "view", view: "map" })}
                  className="w-full sm:w-auto inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#165B43] px-5 text-[14px] font-bold text-white hover:bg-[#114835] transition-colors shadow-sm"
                >
                  <MapIcon className="h-4 w-4" aria-hidden="true" /> {tr("Explore the Live Flood Map →", "লাইভ বন্যার মানচিত্র দেখুন →")}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

    </div>
  );
};

export default IntelligencePage;
