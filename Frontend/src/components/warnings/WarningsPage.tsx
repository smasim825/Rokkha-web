"use client";

// Flood warnings: the chosen day on a large map, every day of the week as a mini map beside it, the national
// counts, and one warning card per district at Danger or Get ready with what to do now. Everything reads the
// shared scenario (state/scenario.tsx), so it matches Home, the flood map and the district report.

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileText,
  Filter,
  Map as MapIcon,
  MapPin,
  Minus,
  Phone,
  Plus,
  Search,
  TrendingUp,
  Waves,
} from "lucide-react";
import { useScenario } from "@/state/scenario";
import type { ScenarioDay, ScenarioPrediction } from "@/services/scenario";
import { LEVELS, type FloodLevel } from "@/lib/levels";
import { DISTRICTS_BN, DIVISIONS_BN, toBnNum } from "@/lib/translations";
import { LevelBadge } from "../rk/LevelBadge";
import { ChanceLegend } from "../rk/ChanceLegend";
import { DataStatusPill } from "../rk/DataStatusPill";
import { RainOutlook } from "../rk/RainOutlook";
import { dataStatusOf, freshnessText, scopeNote } from "@/lib/dataStatus";
import { PageHeader } from "../rk/PageHeader";
import { StatTile } from "../rk/StatTile";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";
import { RiverWatch } from "./RiverWatch";
import { DistrictMiniMap, VIEW_BOX, fillFor, useShapes, type DistrictShape } from "./DistrictMiniMap";

type View = "map" | "shelters";

interface Props {
  bn: boolean;
  /** Opens the district report (the same dialog as the map's). */
  onOpenReport: (pcode: string, name: string) => void;
  onNavigate: (view: View) => void;
}

const ADVICE: Record<"danger" | "get_ready", { head: [string, string]; what: [string, string]; todo: [string, string] }> = {
  danger: {
    head: ["Flooding likely", "বন্যার আশঙ্কা বেশি"],
    what: ["Water may enter homes, roads and fields in low areas.", "নিচু এলাকার ঘরবাড়ি, রাস্তা ও জমিতে পানি ঢুকতে পারে।"],
    todo: [
      "Move people, livestock and important papers to high ground or a shelter. Keep phones charged. If trapped, call 999.",
      "মানুষ, গবাদিপশু ও জরুরি কাগজপত্র উঁচু জায়গায় বা আশ্রয়কেন্দ্রে সরান। ফোন চার্জ রাখুন। আটকে পড়লে ৯৯৯ নম্বরে ফোন করুন।",
    ],
  },
  get_ready: {
    head: ["Flooding possible", "বন্যা হতে পারে"],
    what: ["Rivers may rise; low areas near rivers could flood.", "নদীর পানি বাড়তে পারে; নদীর কাছের নিচু এলাকা প্লাবিত হতে পারে।"],
    todo: [
      "Pack an emergency bag (water, dry food, medicine, papers). Know your nearest shelter and the way there. Follow local announcements.",
      "জরুরি ব্যাগ গুছিয়ে রাখুন (পানি, শুকনো খাবার, ওষুধ, কাগজপত্র)। নিকটতম আশ্রয়কেন্দ্র ও সেখানে যাওয়ার পথ জেনে রাখুন। স্থানীয় ঘোষণা অনুসরণ করুন।",
    ],
  },
};

const ROW_COLS = "xl:grid-cols-[minmax(0,1fr)_92px_128px_64px_88px_84px_330px] xl:items-center xl:gap-x-4";

export function WarningsPage({ bn, onOpenReport, onNavigate }: Props) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const num = (v: number | string) => (bn ? toBnNum(String(v)) : String(v));
  const { week, day, setDay, dayData, district, setDistrict, failed } = useScenario();
  const shapes = useShapes();
  const [query, setQuery] = useState("");
  const [division, setDivision] = useState("");
  const [sortBy, setSortBy] = useState<"risk" | "name">("risk");
  const [mapZoom, setMapZoom] = useState(1);
  const [all, setAll] = useState<Record<string, boolean>>({});
  const [sort, setSort] = useState<"chance" | "rain" | "river" | "name">("chance");
  const [hover, setHover] = useState<{ pcode: string; x: number; y: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const days = useMemo(() => week?.days ?? [], [week]);
  const idx = days.findIndex((d) => d.date === day);
  const prevDay: ScenarioDay | null = idx > 0 ? days[idx - 1] : idx === 0 ? week?.before ?? null : null;

  const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => {
    const s = new Date(`${iso}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { ...opts, timeZone: "UTC" });
    return bn ? toBnNum(s) : s;
  };
  const dayName = (iso: string) => fmt(iso, { weekday: "short", day: "numeric", month: "short" });
  const offsetName = (o: number) => (o === 0 ? tr("Today", "আজ") : o > 0 ? tr(`Day ${o}`, `দিন ${num(o)}`) : tr(`${-o} day${o === -1 ? "" : "s"} ago`, `${num(-o)} দিন আগে`));
  const status = dataStatusOf(week);
  const dataThrough = dayData?.predictions.find((p) => p.status === "predicted" && p.data_through)?.data_through ?? null;
  const freshness = freshnessText(week, dataThrough, bn);

  const chanceOf = useMemo(() => {
    const m = new Map<string, Map<string, number | null>>();
    for (const d of [...days, ...(week?.before ? [week.before] : [])]) m.set(d.date, new Map(d.predictions.map((p) => [p.pcode, p.probability])));
    return m;
  }, [days, week?.before]);
  const today = chanceOf.get(day) ?? new Map<string, number | null>();
  const byPcode = useMemo(() => new Map((dayData?.predictions ?? []).map((p) => [p.pcode, p])), [dayData]);

  const name = (p: { pcode: string; name: string }) => (bn ? DISTRICTS_BN[p.pcode] || p.name : p.name);
  const divName = (d: string) => (bn ? DIVISIONS_BN[d] || d : d);
  const pct = (p: number) => `${num(Math.min(95, Math.round(p * 100)))}%${p > 0.95 ? "+" : ""}`;

  const warnings = useMemo(() => {
    const rank = (l: FloodLevel) => (l === "danger" ? 0 : 1);
    return (dayData?.predictions ?? [])
      .filter((p): p is ScenarioPrediction & { level: "danger" | "get_ready"; probability: number } => (p.level === "danger" || p.level === "get_ready") && p.probability !== null)
      .sort((a, b) => sortBy === "name" ? a.name.localeCompare(b.name) : rank(a.level) - rank(b.level) || b.probability - a.probability);
  }, [dayData, sortBy]);
  const divisions = useMemo(() => Array.from(new Set(warnings.map((w) => w.division))).sort(), [warnings]);
  const shown = warnings.filter((w) => (!division || w.division === division) && (!query || `${w.name} ${DISTRICTS_BN[w.pcode] ?? ""}`.toLowerCase().includes(query.toLowerCase())));

  const went = useMemo(() => {
    if (!prevDay || !dayData) return { up: 0, down: 0 };
    const rank = (l?: FloodLevel) => (l === "danger" ? 2 : l === "get_ready" ? 1 : 0);
    const before = new Map(prevDay.predictions.map((p) => [p.pcode, p.level]));
    let up = 0, down = 0;
    for (const p of dayData.predictions) {
      // A district without a forecast on either day is neither up nor down.
      if (p.level === "no_data" || before.get(p.pcode) === "no_data" || !before.has(p.pcode)) continue;
      const a = rank(before.get(p.pcode)), b = rank(p.level);
      if (b > a) up++;
      else if (b < a) down++;
    }
    return { up, down };
  }, [prevDay, dayData]);

  const topTrendDistricts = useMemo(() => {
    const list = [...(dayData?.predictions ?? [])]
      .filter((p): p is ScenarioPrediction & { probability: number } => p.probability !== null)
      .sort((a, b) => b.probability - a.probability)
      .slice(0, 6);
    return list;
  }, [dayData]);

  const sorted = [...shown].sort((a, b) =>
    sortBy === "name" ? name(a).localeCompare(name(b), bn ? "bn" : "en") : b.probability - a.probability
  );

  // A district picked elsewhere (or on the big map) scrolls its card into view.
  useEffect(() => {
    if (!district) return;
    const el = listRef.current?.querySelector(`[data-warning="${district}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [district]);

  const openOnMap = (pcode: string) => {
    setDistrict(pcode);
    onNavigate("map");
  };

  if (failed && !week) {
    return <ErrorState title={tr("Warnings could not be loaded.", "সতর্কবার্তা লোড করা যায়নি।")}>{tr("This does not mean there is no risk. In danger call 999; flood information 1090.", "এর মানে ঝুঁকি নেই, তা নয়। বিপদে ৯৯৯; বন্যার তথ্য ১০৯০।")}</ErrorState>;
  }

  const stepper = (
    <div className="inline-flex items-center gap-1 rounded-xl border border-rk-line bg-white px-1.5 py-1 shadow-sm" role="group" aria-label={tr("Forecast day", "পূর্বাভাসের দিন")}>
      <button type="button" className="rounded-lg p-1.5 text-rk-forest hover:bg-rk-secondary disabled:opacity-40" disabled={idx <= 0} onClick={() => setDay(days[idx - 1].date)} aria-label={tr("Previous day", "আগের দিন")}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span className="inline-flex items-center gap-1.5 min-w-[11rem] justify-center text-[13px] font-bold text-rk-forest px-2">
        <CalendarIcon className="h-3.5 w-3.5 text-[#185A62]" aria-hidden="true" />
        {day ? `${offsetName(days[idx]?.offset ?? 0)} · ${dayName(day)}` : "—"}
      </span>
      <button type="button" className="rounded-lg p-1.5 text-rk-forest hover:bg-rk-secondary disabled:opacity-40" disabled={idx < 0 || idx >= days.length - 1} onClick={() => setDay(days[idx + 1].date)} aria-label={tr("Next day", "পরের দিন")}>
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );

  const hovered = hover ? byPcode.get(hover.pcode) : null;

  return (
    <div className="space-y-4 pb-8">
      {/* Header matching reference */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-[#EAF7EF] border border-[#CBEAD7] flex items-center justify-center text-[#185A62] shrink-0">
              <Waves className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-[22px] sm:text-[26px] font-extrabold tracking-tight text-rk-forest leading-tight">
                {tr("Flood Warnings", "বন্যা সতর্কবার্তা")}
              </h1>
              <p className="text-[12px] text-rk-muted mt-0.5">
                {freshness} | {tr("Source: Rokkha flood model", "সূত্র: রক্ষা বন্যা মডেল")}
              </p>
            </div>
          </div>

          {/* The real state of the data: never a fixed "Live" badge. */}
          <DataStatusPill bn={bn} className="!px-3 !py-1 !text-[12px]" />
        </div>

        <div className="flex justify-center">
          {stepper}
        </div>
      </div>

      {/* Top Two-Column Grid: Flood Outlook Map + The Week at a Glance */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* Left: Flood Outlook */}
        <section className="relative min-w-0 overflow-hidden rounded-2xl border border-rk-line bg-white shadow-sm flex flex-col" aria-labelledby="rk-w-map">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#185A62] text-white px-4 py-2.5">
            <h2 id="rk-w-map" className="text-[14px] font-bold inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-white/90" aria-hidden="true" />
              {tr("Flood outlook", "বন্যার পূর্বাভাস")} : {day ? dayName(day) : ""}
            </h2>
            <div className="flex items-center gap-3 text-[11.5px] font-semibold">
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" aria-hidden="true" />{tr("High", "বেশি")}</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#F5A623]" aria-hidden="true" />{tr("Medium", "মাঝারি")}</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-[#2E9E5B]" aria-hidden="true" />{tr("Low", "কম")}</span>
            </div>
          </div>

          <div className="relative flex-1 bg-[#FAF8F2] p-3 flex items-center justify-center overflow-hidden">
            {/* Map Zoom Controls */}
            <div className="absolute left-3 top-3 z-10 flex flex-col rounded-xl border border-rk-line bg-white shadow-sm overflow-hidden">
              <button type="button" onClick={() => setMapZoom((z) => Math.min(2, +(z + 0.2).toFixed(1)))} className="h-8 w-8 inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary border-b border-rk-line" aria-label={tr("Zoom in", "বড় করুন")}>
                <Plus className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setMapZoom((z) => Math.max(0.8, +(z - 0.2).toFixed(1)))} className="h-8 w-8 inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary border-b border-rk-line" aria-label={tr("Zoom out", "ছোট করুন")}>
                <Minus className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => { setMapZoom(1); setDistrict(null); }} className="h-8 w-8 inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary" aria-label={tr("Reset map", "রিসেট")}>
                <Crosshair className="h-4 w-4" />
              </button>
            </div>

            {shapes && dayData ? (
              <div className="w-full transition-transform duration-200 origin-center" style={{ transform: `scale(${mapZoom})` }}>
                <BigMap
                  shapes={shapes}
                  chance={today}
                  selected={district}
                  onHover={setHover}
                  onPick={(pcode) => setDistrict(pcode)}
                  label={(s) => name(s)}
                  title={tr("Bangladesh flood outlook by district", "জেলাভিত্তিক বন্যার পূর্বাভাস")}
                />
              </div>
            ) : (
              <Skeleton className="mx-auto aspect-[4/5] w-full max-w-[440px]" label={tr("Loading the map…", "মানচিত্র লোড হচ্ছে…")} />
            )}

            {hover && hovered && (
              <div className="pointer-events-none absolute z-20 rounded-xl border border-rk-line bg-white px-3 py-2 shadow-lg" style={{ left: hover.x + 14, top: hover.y + 14 }}>
                <p className="text-[13px] font-bold text-rk-forest">{name(hovered)}</p>
                <p className="text-[11px] text-rk-muted">{divName(hovered.division)}</p>
                <div className="mt-1 flex items-center gap-2">
                  <LevelBadge level={hovered.level} bn={bn} />
                  {hovered.probability !== null && <span className="text-[11px] font-semibold text-rk-ink">{pct(hovered.probability)}</span>}
                </div>
              </div>
            )}

            <div className="mt-2 rounded-xl border border-rk-line bg-white/95 px-3 py-2 shadow-sm sm:absolute sm:bottom-3 sm:left-3 sm:mt-0 sm:w-[235px]">
              <ChanceLegend bn={bn} />
            </div>
          </div>
        </section>

        {/* Right: The week at a glance */}
        <section aria-labelledby="rk-w-week" className="min-w-0 overflow-hidden rounded-2xl border border-rk-line bg-white shadow-sm flex flex-col">
          <div className="bg-[#185A62] text-white px-4 py-2.5 flex items-center gap-2">
            <CalendarIcon className="h-4 w-4 text-white/90" aria-hidden="true" />
            <h2 id="rk-w-week" className="text-[14px] font-bold">{tr("The week at a glance", "এক নজরে সপ্তাহ")}</h2>
          </div>

          <div className="p-3 flex-1 flex flex-col justify-between">
            <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {days.map((d) => {
                const on = d.date === day;
                const covered = d.counts.low + d.counts.get_ready + d.counts.danger;
                const dayStatus = covered === 0
                  ? { label: tr("No data", "তথ্য নেই"), dot: "#B9B4A8" }
                  : d.counts.danger >= 10
                  ? { label: tr("High Risk", "উচ্চ ঝুঁকি"), dot: "#DC2626" }
                  : d.counts.danger > 0 || d.counts.get_ready >= 8
                    ? { label: tr("Medium", "মাঝারি"), dot: "#F5A623" }
                    : { label: tr("Low", "কম"), dot: "#2E9E5B" };
                return (
                  <li key={d.date}>
                    <button
                      type="button"
                      onClick={() => setDay(d.date)}
                      aria-pressed={on}
                      className={`group flex w-full flex-col overflow-hidden rounded-xl border p-2 text-left transition ${on ? "border-[#185A62] bg-[#EAF7EF]/40 ring-1 ring-[#185A62]" : "border-rk-line bg-white hover:border-[#185A62]/50"}`}
                    >
                      <span className="text-[12px] font-bold text-rk-forest truncate">{d.offset === 0 ? `${tr("Today", "আজ")}, ${fmt(d.date, { day: "numeric", month: "short" })}` : dayName(d.date)}</span>
                      <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-rk-muted">
                        <span className="h-2 w-2 rounded-full shrink-0" style={{ background: dayStatus.dot }} aria-hidden="true" />
                        {dayStatus.label}
                      </span>
                      <span className="my-1.5 block rounded-lg bg-[#FAF8F2] p-1">
                        {shapes ? <DistrictMiniMap shapes={shapes} chance={chanceOf.get(d.date)!} className="mx-auto aspect-[4/5] w-full max-h-[115px]" /> : <Skeleton className="aspect-[4/5] w-full" />}
                      </span>
                      <span className="flex items-center justify-between gap-1 text-[11px] font-semibold pt-1 border-t border-rk-line/60">
                        <span className="inline-flex items-center gap-1 text-[#B91C1C]">
                          <span className="h-2 w-2 rounded-sm bg-[#DC2626]" aria-hidden="true" />
                          {num(d.counts.danger)} {tr("Danger", "বিপদ")}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[#9A6300]">
                          <span className="h-2 w-2 rounded-sm bg-[#F5A623]" aria-hidden="true" />
                          {num(d.counts.get_ready)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>
      </div>

      {/* Active Warnings Table */}
      <section aria-labelledby="rk-w-list" className="rounded-2xl border border-rk-line bg-white shadow-sm p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="rk-w-list" className="text-[16px] font-extrabold text-rk-forest inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#F5A623]" aria-hidden="true" />
            <span>{tr("Districts at Danger or Get ready", "বিপদ বা প্রস্তুত থাকুন স্তরের জেলা")} ({num(warnings.length)})</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[12px] text-rk-muted">
              <span>{tr("Sort by:", "সাজান:")}</span>
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as "risk" | "name")} className="h-9 rounded-xl border border-rk-line bg-white px-2.5 text-[12px] font-semibold text-rk-forest focus:border-[#185A62] focus:outline-none">
                <option value="risk">{tr("Highest Risk First", "সর্বোচ্চ ঝুঁকি আগে")}</option>
                <option value="name">{tr("District Name", "জেলার নাম")}</option>
              </select>
            </label>
            <label className="relative">
              <span className="sr-only">{tr("Search district...", "জেলা খুঁজুন...")}</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-rk-muted" aria-hidden="true" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search district...", "জেলা খুঁজুন...")} className="h-9 w-44 rounded-xl border border-rk-line bg-white pl-8 pr-3 text-[12px] text-rk-ink focus:border-[#185A62] focus:outline-none" />
            </label>
            <label className="inline-flex items-center gap-1">
              <Filter className="h-3.5 w-3.5 text-rk-muted" aria-hidden="true" />
              <select aria-label={tr("Filter by division", "বিভাগ অনুযায়ী ছাঁকুন")} value={division} onChange={(e) => setDivision(e.target.value)} className="h-9 rounded-xl border border-rk-line bg-white px-2.5 text-[12px] font-semibold text-rk-forest focus:border-[#185A62] focus:outline-none">
                <option value="">{tr("All Districts", "সব জেলা")}</option>
                {divisions.map((d) => <option key={d} value={d}>{divName(d)}</option>)}
              </select>
            </label>
          </div>
        </div>

        <div ref={listRef} className="space-y-3">
          {!dayData && <Skeleton className="h-40 w-full" label={tr("Loading warnings…", "সতর্কবার্তা লোড হচ্ছে…")} />}
          {dayData && warnings.length === 0 && (
            <EmptyState title={tr("No district is at Danger or Get ready on this day.", "এই দিনে কোনো জেলা বিপদ বা প্রস্তুতি স্তরে নেই।")}>
              {tr("Low risk is not the same as safe. Keep following local announcements.", "কম ঝুঁকি মানেই নিরাপদ নয়। স্থানীয় ঘোষণা অনুসরণ করুন।")}
            </EmptyState>
          )}
          {dayData && warnings.length > 0 && shown.length === 0 && <EmptyState title={tr("No warning matches this search.", "এই খোঁজে কোনো সতর্কবার্তা নেই।")} />}
          {(["danger", "get_ready"] as const).map((lev) => {
            const group = sorted.filter((w) => w.level === lev);
            if (!group.length) return null;
            const isDanger = lev === "danger";
            const visibleRows = all[lev] || group.length <= 6 || query || group.some((w) => w.pcode === district) ? group : group.slice(0, 5);
            return (
              <div
                key={lev}
                className={`overflow-hidden rounded-2xl border p-3 ${isDanger ? "border-[#F5B7B1] bg-[#FEF6F6]" : "border-[#F7DF9C] bg-[#FFFDF2]"}`}
              >
                <div className="flex flex-wrap items-center gap-2.5 pb-2.5">
                  <span className={`inline-flex items-center rounded-full px-3 py-0.5 text-[11.5px] font-bold ${isDanger ? "bg-[#DC2626] text-white" : "bg-[#F5A623] text-[#3B2600]"}`}>
                    {isDanger ? tr("High Risk", "উচ্চ ঝুঁকি") : tr("Moderate Risk", "মাঝারি ঝুঁকি")}
                  </span>
                  <p className="text-[12.5px] font-semibold text-rk-forest">
                    {isDanger
                      ? tr("The model's chance of unusual flooding is high in these districts. Take precautions.", "এই জেলাগুলোতে অস্বাভাবিক বন্যার মডেল-সম্ভাবনা বেশি। সতর্কতা নিন।")
                      : tr("Higher chance than usual of unusual flooding on this day. Stay alert.", "এই দিনে অস্বাভাবিক বন্যার সম্ভাবনা স্বাভাবিকের চেয়ে বেশি। সতর্ক থাকুন।")}
                  </p>
                </div>
                <div className="overflow-x-auto rounded-xl border border-black/5 bg-white">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-rk-line text-[11px] font-semibold text-rk-muted">
                        <th className="py-2 px-3">{tr("District", "জেলা")}</th>
                        <th className="py-2 px-2 text-center">{tr("Risk Level", "ঝুঁকির মাত্রা")}</th>
                        <th className="py-2 px-2 text-center" title={scopeNote(bn)}>{tr("Chance", "সম্ভাবনা")}</th>
                        <th className="py-2 px-2" title={tr("The same chance, drawn as bars", "একই সম্ভাবনা, বারে দেখানো")}>{tr("Meter", "মিটার")}</th>
                        <th className="py-2 px-2">{tr("Status", "অবস্থা")}</th>
                        <th className="py-2 px-3 text-right">{tr("Actions", "পদক্ষেপ")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rk-line/70">
                      {visibleRows.map((w) => {
                        const on = district === w.pcode;
                        const activeBars = Math.max(1, Math.min(10, Math.round(w.probability * 10)));
                        return (
                          <tr key={w.pcode} data-warning={w.pcode} className={on ? "bg-[#EAF7EF]/60" : "hover:bg-rk-page/50"}>
                            <td className="py-2 px-3">
                              <p className="text-[13px] font-bold text-rk-forest leading-tight">{name(w)}</p>
                              <p className="text-[11px] text-rk-muted">{tr(`${w.division} Division`, `${divName(w.division)} বিভাগ`)}</p>
                            </td>
                            <td className="py-2 px-2 text-center">
                              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${isDanger ? "bg-[#FDECEC] text-[#B91C1C]" : "bg-[#FEF6E0] text-[#9A6300]"}`}>
                                {isDanger ? tr("High", "বেশি") : tr("Medium", "মাঝারি")}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-center text-[13px] font-extrabold text-rk-forest">{pct(w.probability)}</td>
                            <td className="py-2 px-2">
                              <div className="flex items-end gap-0.5 h-4" aria-hidden="true">
                                {Array.from({ length: 10 }).map((_, i) => (
                                  <span
                                    key={i}
                                    className="w-1.5 rounded-t-sm"
                                    style={{
                                      height: "70%",
                                      background: i < activeBars ? (isDanger ? "#DC2626" : "#F5A623") : "#E5E7EB",
                                    }}
                                  />
                                ))}
                              </div>
                            </td>
                            <td className="py-2 px-2">
                              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-rk-forest whitespace-nowrap">
                                <span className={`h-2 w-2 rounded-full ${isDanger ? "bg-[#DC2626]" : "bg-[#F5A623]"}`} aria-hidden="true" />
                                {isDanger ? tr("Danger", "বিপদ") : tr("Get ready", "প্রস্তুত থাকুন")}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex justify-end gap-1.5">
                                <CardAction icon={MapIcon} onClick={() => openOnMap(w.pcode)}>{tr("Map", "মানচিত্র")}</CardAction>
                                <CardAction icon={Building2} onClick={() => { setDistrict(w.pcode); onNavigate("shelters"); }}>{tr("Shelters", "আশ্রয়কেন্দ্র")}</CardAction>
                                <CardAction icon={FileText} onClick={() => onOpenReport(w.pcode, w.name)}>{tr("Report", "প্রতিবেদন")}</CardAction>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {group.length > 5 && !query && !all[lev] && !group.some((w) => w.pcode === district) && (
                  <div className="mt-2.5 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setAll((v) => ({ ...v, [lev]: true }))}
                      className="rounded-full border border-rk-line bg-white px-4 py-1 text-[12px] font-bold text-rk-forest shadow-sm hover:bg-rk-secondary"
                    >
                      {tr(`View all ${group.length} warnings →`, `সব ${num(group.length)}টি সতর্কবার্তা দেখুন →`)}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <RainOutlook bn={bn} />

      {/* District-wise Flood Trends */}
      {days.length > 1 && topTrendDistricts.length > 0 && (
        <section className="rounded-2xl border border-rk-line bg-white p-4 shadow-sm space-y-3" aria-labelledby="rk-w-trends">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="rk-w-trends" className="text-[15px] font-extrabold text-rk-forest inline-flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-[#185A62]" aria-hidden="true" />
              {tr("Chance over the forecast week", "পূর্বাভাস সপ্তাহে সম্ভাবনা")}
            </h2>
            <p className="text-[11.5px] text-rk-muted">{tr("Six districts with the highest chance on the chosen day, across every forecast day.", "বেছে নেওয়া দিনে সবচেয়ে বেশি সম্ভাবনার ছয়টি জেলা, প্রতিটি পূর্বাভাস দিনে।")}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {topTrendDistricts.map((dist) => {
              // A day without a number stays a gap: it is never drawn as 0%.
              const pts = days.map((d) => {
                const p = d.predictions.find((x) => x.pcode === dist.pcode)?.probability;
                return p == null ? null : Math.round(p * 100);
              });
              const have = pts.filter((v): v is number => v !== null);
              const delta = have.length >= 2 ? have[have.length - 1] - have[0] : null;
              const w = 220;
              const h = 44;
              const coords = pts.flatMap((val, i) => {
                if (val === null) return [];
                const x = pts.length === 1 ? w / 2 : (i / (pts.length - 1)) * (w - 12) + 6;
                const y = h - 6 - (Math.min(100, Math.max(0, val)) / 100) * (h - 14);
                return [{ x, y }];
              });
              const polyline = coords.map((c) => `${c.x},${c.y}`).join(" ");
              return (
                <div key={dist.pcode} className="rounded-xl border border-rk-line bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-rk-forest">{name(dist)}</span>
                    <span className={`text-[11.5px] font-bold ${delta === null ? "text-rk-muted" : delta > 0 ? "text-[#DC2626]" : "text-[#156B3D]"}`}>
                      {delta === null ? "—" : delta >= 0 ? `↑ +${num(delta)}%` : `↓ ${num(delta)}%`}
                    </span>
                  </div>
                  <svg viewBox={`0 0 ${w} ${h}`} className="mt-2 h-11 w-full overflow-visible" aria-hidden="true">
                    <polyline fill="none" stroke="#2E9E5B" strokeWidth="1.8" points={polyline} />
                    {coords.map((c, i) => (
                      <circle key={i} cx={c.x} cy={c.y} r="2.5" fill="#185A62" />
                    ))}
                  </svg>
                  <div className="mt-1 flex justify-between text-[10.5px] text-rk-muted">
                    <span>{fmt(days[0].date, { day: "numeric", month: "short" })}</span>
                    <span>{fmt(days[days.length - 1].date, { day: "numeric", month: "short" })}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
      {day && <RiverWatch day={day} bn={bn} onPick={openOnMap} />}

      <p className="rounded-2xl border border-rk-line bg-rk-surface px-4 py-3 text-rk-small text-rk-ink">
        {status === "simulated"
          ? tr("This is a simulated scenario, not real conditions. ", "এটি একটি সিমুলেটেড পরিস্থিতি, বাস্তব অবস্থা নয়। ")
          : status === "saved"
            ? tr("This is a saved copy, not current information. ", "এটি একটি সংরক্ষিত কপি, বর্তমান তথ্য নয়। ")
            : ""}
        {scopeNote(bn)}{" "}
        <span className="inline-flex items-center gap-1 font-semibold">
          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
          {tr("In danger call ", "বিপদে ফোন করুন ")}<a href="tel:999" className="underline">{num(999)}</a>
          {tr(" · flood information ", " · বন্যার তথ্য ")}<a href="tel:1090" className="underline">{num(1090)}</a>
        </span>
      </p>
    </div>
  );
}

function LevelCount({ level, n, bn }: { level: "danger" | "get_ready"; n: number; bn: boolean }) {
  const s = LEVELS[level];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-rk-small font-bold" style={{ background: s.soft, color: s.ink }}>
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
      {bn ? toBnNum(String(n)) : n} {bn ? s.bn : s.en}
    </span>
  );
}

function CardAction({ icon: Icon, children, onClick }: { icon?: React.ElementType; children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-rk-line bg-rk-surface px-3 text-rk-small font-bold text-rk-forest hover:bg-rk-secondary">
      {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** The chosen day's map: hover for the district, click to pick it. */
function BigMap({ shapes, chance, selected, onHover, onPick, label, title }: {
  title: string;
  shapes: DistrictShape[];
  chance: Map<string, number | null>;
  selected: string | null;
  onHover: (h: { pcode: string; x: number; y: number } | null) => void;
  onPick: (pcode: string) => void;
  label: (s: DistrictShape) => string;
}) {
  const box = useRef<SVGSVGElement>(null);
  const where = (e: React.MouseEvent) => {
    const r = box.current!.parentElement!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const sel = shapes.find((s) => s.pcode === selected);
  return (
    <svg ref={box} viewBox={VIEW_BOX} className="mx-auto block h-auto max-h-[640px] w-full" role="img" aria-label={title} onMouseLeave={() => onHover(null)}>
      {shapes.map((s) => (
        <path
          key={s.pcode}
          d={s.d}
          fill={fillFor(chance.get(s.pcode))}
          stroke="#ffffff"
          strokeWidth={1.6}
          strokeLinejoin="round"
          className="cursor-pointer transition-[fill] duration-300 hover:opacity-85"
          onMouseMove={(e) => onHover({ pcode: s.pcode, ...where(e) })}
          onClick={() => onPick(s.pcode)}
        >
          <title>{label(s)}</title>
        </path>
      ))}
      {sel && <path d={sel.d} fill="none" stroke="#123A42" strokeWidth={4} strokeLinejoin="round" pointerEvents="none" />}
    </svg>
  );
}
