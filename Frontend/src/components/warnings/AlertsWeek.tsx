"use client";

// The week's flood alerts: one day on a large map with its district detail beside it, then every district that
// needs watching as a "wave" (its chance over the week) so people can see when it could flood where they live.
// Everything reads the shared scenario (state/scenario.tsx), so it matches Home, the flood map and the report.
// A day without a forecast is a gap in every chart; it is never drawn as 0%.

import { FfwcLevels } from "@/components/hydro/FfwcLevels";
import React, { useEffect, useId, useMemo, useState } from "react";
import { Crosshair, LocateFixed, Minus, Pause, Phone, Play, Plus, Search } from "lucide-react";
import { useScenario } from "@/state/scenario";
import { getModelReview } from "@/services/modelReview";
import { LEVELS, THRESHOLDS, levelFromChance, levelWord, type FloodLevel } from "@/lib/levels";
import { findDistrictByPoint } from "@/lib/districts";
import { DISTRICTS_BN, DIVISIONS_BN, toBnNum } from "@/lib/translations";
import { dataStatusOf, freshnessText, scopeNote } from "@/lib/dataStatus";
import { RainOutlook } from "../rk/RainOutlook";
import { ErrorState, Skeleton } from "../rk/States";
import { FloodReportChat, type MapFacts } from "../history/FloodReportChat";
import { RiverWatch } from "./RiverWatch";
import { VIEW_BOX, useShapes, type DistrictShape } from "./DistrictMiniMap";

interface Props {
  bn: boolean;
  onOpenReport: (pcode: string, name: string) => void;
  onNavigate: (view: "map" | "shelters") => void;
}

/** Flat level fills: on this page a district is one of three colours, matching the legend exactly. */
const FILL: Record<FloodLevel, string> = { danger: "#DC2626", get_ready: "#F5A623", low: "#CFE0D3", no_data: "#DEDBD4" };
const BAR: Record<FloodLevel, string> = { danger: "#DC2626", get_ready: "#F5A623", low: "#9DBFA8", no_data: "#DEDBD4" };
const INK: Record<FloodLevel, string> = { danger: "#B91C1C", get_ready: "#8A5A06", low: "#2F5B45", no_data: "#4F5F53" };
/** Places named on the big map: the division cities. */
const LABELLED = new Set(["Dhaka", "Chattogram", "Sylhet", "Rangpur", "Rajshahi", "Khulna", "Barisal", "Barishal", "Mymensingh"]);

type Series = (number | null)[];
type Group = "now" | "coming" | "alert";
interface Row {
  pcode: string;
  name: string;
  division: string;
  series: Series;
  today: number | null;
  peak: number;
  peakAt: number;
  group: Group;
  /** Index of the first day at Danger from today on (-1 when none). */
  first: number;
  /** Index of the last day of that unbroken Danger spell. */
  last: number;
}

// Wave height. The two cut-offs get fixed heights so the dashed Danger line sits in the same place on every row.
const WAVE_H = 40;
const rise = (p: number) => {
  const { watch, alert } = THRESHOLDS;
  if (p < watch) return 2 + (p / watch) * 10;
  if (p < alert) return 12 + ((p - watch) / (alert - watch)) * 10;
  return 22 + (Math.min(p, 0.95) - alert) / (0.95 - alert) * 16;
};
const Y_WATCH = WAVE_H - rise(THRESHOLDS.watch);
const Y_ALERT = WAVE_H - rise(THRESHOLDS.alert);

/** Smooth outlines for each unbroken run of days that have a forecast. */
function wavePaths(series: Series): { line: string; area: string }[] {
  const runs: [number, number][][] = [];
  let run: [number, number][] = [];
  series.forEach((p, i) => {
    if (p === null) {
      if (run.length) runs.push(run);
      run = [];
      return;
    }
    run.push([i * 100 + 50, WAVE_H - rise(p)]);
  });
  if (run.length) runs.push(run);
  return runs.map((pts) => {
    // Extend to the edges of the first and last day's columns.
    const a = pts[0], z = pts[pts.length - 1];
    const all: [number, number][] = [[a[0] - 50, a[1]], ...pts, [z[0] + 50, z[1]]];
    let line = `M${all[0][0]},${all[0][1]}`;
    for (let i = 1; i < all.length; i++) {
      const [x0, y0] = all[i - 1], [x1, y1] = all[i], mx = (x0 + x1) / 2;
      line += `C${mx},${y0} ${mx},${y1} ${x1},${y1}`;
    }
    return { line, area: `${line}L${z[0] + 50},${WAVE_H}L${a[0] - 50},${WAVE_H}Z` };
  });
}

function Wave({ row, todayIdx }: { row: Row; todayIdx: number }) {
  const id = useId().replace(/:/g, "");
  const n = row.series.length;
  const w = n * 100;
  const paths = useMemo(() => wavePaths(row.series), [row.series]);
  return (
    <div className="relative h-10 w-full" aria-hidden="true">
      <svg viewBox={`0 0 ${w} ${WAVE_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
        <defs>
          <clipPath id={id}>{paths.map((p, i) => <path key={i} d={p.area} />)}</clipPath>
        </defs>
        <g clipPath={`url(#${id})`}>
          <rect width={w} height={Y_ALERT} fill="#E5383B" />
          <rect y={Y_ALERT} width={w} height={Y_WATCH - Y_ALERT} fill="#F8B133" />
          <rect y={Y_WATCH} width={w} height={WAVE_H - Y_WATCH} fill="#B9D6C3" />
        </g>
        {paths.map((p, i) => <path key={i} d={p.line} fill="none" stroke="#173D32" strokeOpacity={0.35} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
        <line x1={0} x2={w} y1={Y_ALERT} y2={Y_ALERT} stroke="#B91C1C" strokeOpacity={0.45} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        {todayIdx > 0 && <rect width={todayIdx * 100} height={WAVE_H} fill="#FFFFFF" fillOpacity={0.55} />}
        <line x1={todayIdx * 100 + 50} x2={todayIdx * 100 + 50} y1={0} y2={WAVE_H} stroke="#173D32" strokeOpacity={0.35} vectorEffect="non-scaling-stroke" />
      </svg>
      <span
        className="absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-rk-forest"
        style={{ left: `${((row.peakAt + 0.5) / n) * 100}%`, top: `${((WAVE_H - rise(row.peak)) / WAVE_H) * 100}%` }}
      />
    </div>
  );
}

function MiniLevels({ shapes, levels }: { shapes: DistrictShape[]; levels: Map<string, FloodLevel> }) {
  return (
    <svg viewBox={VIEW_BOX} className="mx-auto h-[68px] w-auto" aria-hidden="true">
      {shapes.map((s) => <path key={s.pcode} d={s.d} fill={FILL[levels.get(s.pcode) ?? "no_data"]} stroke="#ffffff" strokeWidth={4} strokeLinejoin="round" />)}
    </svg>
  );
}

export function AlertsWeek({ bn, onOpenReport, onNavigate }: Props) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const num = (v: number | string) => (bn ? toBnNum(String(v)) : String(v));
  const { week, day, setDay, dayData, district, setDistrict, failed } = useScenario();
  const shapes = useShapes();
  const [zoom, setZoom] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [query, setQuery] = useState("");
  const [division, setDivision] = useState("");
  const [sortBy, setSortBy] = useState<"soonest" | "chance" | "name">("soonest");
  const [group, setGroup] = useState<Group | null>(null);
  const [showNumbers, setShowNumbers] = useState(false);
  const [locate, setLocate] = useState<"idle" | "busy" | "denied" | "outside">("idle");
  const [bot, setBot] = useState(false);
  const [outsideSeason, setOutsideSeason] = useState(false);

  useEffect(() => { getModelReview().then((r) => setOutsideSeason(r ? !r.today_in_validated_season : false)); }, []);

  const days = useMemo(() => week?.days ?? [], [week]);
  const idx = days.findIndex((d) => d.date === day);
  const todayIdx = Math.max(0, days.findIndex((d) => d.date === week?.today));

  useEffect(() => {
    if (!playing || days.length < 2) return;
    const t = setTimeout(() => setDay(days[(idx + 1) % days.length].date), 1400);
    return () => clearTimeout(t);
  }, [playing, idx, days, setDay]);

  const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => {
    const s = new Date(`${iso}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { ...opts, timeZone: "UTC" });
    return bn ? toBnNum(s.replace(",", "")) : s.replace(",", "");
  };
  const short = (iso: string) => fmt(iso, { weekday: "short", day: "numeric" });
  const long = (iso: string) => fmt(iso, { weekday: "short", day: "numeric", month: "short" });
  const name = (p: { pcode: string; name: string }) => (bn ? DISTRICTS_BN[p.pcode] || p.name : p.name);
  const divName = (d: string) => (bn ? DIVISIONS_BN[d] || d : d);
  const pct = (p: number) => `${num(Math.min(95, Math.round(p * 100)))}%${p > 0.95 ? "+" : ""}`;

  const byDay = useMemo(
    () => new Map(days.map((d) => [d.date, {
      levels: new Map(d.predictions.map((p) => [p.pcode, p.probability === null ? "no_data" as FloodLevel : p.level])),
      chance: new Map(d.predictions.map((p) => [p.pcode, p.probability])),
    }])),
    [days]
  );

  const predictions = useMemo(() => dayData?.predictions ?? [], [dayData]);
  const counts = dayData?.counts ?? { danger: 0, get_ready: 0, low: 0 };
  const covered = counts.danger + counts.get_ready + counts.low;
  const noForecast = Math.max(0, predictions.length - covered);
  const top = useMemo(
    () => predictions.filter((p) => p.probability !== null).sort((a, b) => (b.probability ?? 0) - (a.probability ?? 0)),
    [predictions]
  );
  const focus = predictions.find((p) => p.pcode === district) ?? top[0] ?? predictions[0] ?? null;

  const rows = useMemo<Row[]>(() => {
    if (!days.length) return [];
    const out: Row[] = [];
    for (const p of days[todayIdx].predictions) {
      const series: Series = days.map((d) => byDay.get(d.date)!.chance.get(p.pcode) ?? null);
      const levels = series.map(levelFromChance);
      const ahead = levels.slice(todayIdx);
      const firstAhead = ahead.indexOf("danger");
      let g: Group;
      if (levels[todayIdx] === "danger") g = "now";
      else if (firstAhead > 0) g = "coming";
      else if (ahead.includes("get_ready")) g = "alert";
      else continue;
      const first = firstAhead < 0 ? -1 : todayIdx + firstAhead;
      let last = first;
      while (first >= 0 && last + 1 < levels.length && levels[last + 1] === "danger") last++;
      let peak = -1, peakAt = 0;
      series.forEach((v, i) => { if (v !== null && v > peak) { peak = v; peakAt = i; } });
      out.push({ pcode: p.pcode, name: p.name, division: p.division, series, today: series[todayIdx], peak, peakAt, group: g, first, last });
    }
    return out;
  }, [days, todayIdx, byDay]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => (!division || r.division === division) && (!q || `${r.name} ${DISTRICTS_BN[r.pcode] ?? ""}`.toLowerCase().includes(q)))
      .sort((a, b) => {
        if (sortBy === "name") return name(a).localeCompare(name(b), bn ? "bn" : "en");
        if (sortBy === "soonest" && a.group === "coming" && b.group === "coming" && a.first !== b.first) return a.first - b.first;
        return (b.today ?? -1) - (a.today ?? -1);
      });
  }, [rows, query, division, sortBy, bn]); // eslint-disable-line react-hooks/exhaustive-deps

  const moved = useMemo(() => {
    const prev = idx > 0 ? days[idx - 1] : idx === 0 ? week?.before ?? null : null;
    if (!prev || !dayData) return null;
    const rank: Record<FloodLevel, number> = { no_data: -1, low: 0, get_ready: 1, danger: 2 };
    const before = new Map(prev.predictions.map((p) => [p.pcode, p.level]));
    let up = 0, down = 0;
    for (const p of dayData.predictions) {
      const was = before.get(p.pcode);
      if (!was || was === "no_data" || p.level === "no_data") continue;
      if (rank[p.level] > rank[was]) up++;
      else if (rank[p.level] < rank[was]) down++;
    }
    return { up, down };
  }, [idx, days, week?.before, dayData]);

  if (failed && !week) {
    return <ErrorState title={tr("Alerts could not be loaded.", "সতর্কবার্তা লোড করা যায়নি।")}>{tr("This does not mean there is no risk. In danger call 999; flood information 1090.", "এর মানে ঝুঁকি নেই, তা নয়। বিপদে ৯৯৯; বন্যার তথ্য ১০৯০।")}</ErrorState>;
  }
  if (!week || !dayData) return <Skeleton className="h-[520px] w-full" label={tr("Loading alerts…", "সতর্কবার্তা লোড হচ্ছে…")} />;

  const status = dataStatusOf(week);
  const isToday = day === week.today;
  const when = isToday ? tr("today", "আজ") : tr(`on ${long(day)}`, long(day));
  const headline = covered === 0
    ? tr("No forecast was issued for this day", "এই দিনের জন্য কোনো পূর্বাভাস দেওয়া হয়নি")
    : counts.danger === 0
      ? tr(`No district is in danger ${when}`, `${when} কোনো জেলা বিপদে নেই`)
      : tr(`${counts.danger} ${counts.danger === 1 ? "district is" : "districts are"} in danger ${when}`, `${when} ${num(counts.danger)}টি জেলা বিপদে আছে`);
  const peakDay = days.reduce((best, d) => (d.counts.danger > best.counts.danger ? d : best), days[0]);
  const sub = [
    peakDay.counts.danger > 0 ? tr(`The peak is ${long(peakDay.date)}, with ${peakDay.counts.danger} ${peakDay.counts.danger === 1 ? "district" : "districts"}.`, `সবচেয়ে বেশি ${long(peakDay.date)}, ${num(peakDay.counts.danger)}টি জেলা।`) : "",
    moved ? (moved.up === 0 && moved.down === 0
      ? tr("No district changed level since the day before.", "আগের দিনের পর কোনো জেলার মাত্রা বদলায়নি।")
      : tr(`${moved.up} ${moved.up === 1 ? "district" : "districts"} moved up a level since the day before, ${moved.down === 0 ? "none" : moved.down} moved down.`, `আগের দিনের পর ${num(moved.up)}টি জেলার মাত্রা বেড়েছে, ${num(moved.down)}টির কমেছে।`)) : "",
  ].filter(Boolean).join(" ");

  const focusSeries: Series = focus ? days.map((d) => byDay.get(d.date)!.chance.get(focus.pcode) ?? null) : [];
  const focusLevel: FloodLevel = focus && focus.probability !== null ? focus.level : "no_data";
  const focusSentence = (() => {
    if (!focus || idx < 0) return "";
    if (focusLevel === "no_data") return tr("There is no forecast for this district on this day. That is not the same as safe.", "এই দিনে এই জেলার কোনো পূর্বাভাস নেই। এর মানে নিরাপদ নয়।");
    const levels = focusSeries.map(levelFromChance);
    let end = idx;
    while (end + 1 < levels.length && levels[end + 1] === focusLevel) end++;
    const word = levelWord(focusLevel, bn);
    const at = isToday ? tr("today", "আজ") : tr(`on ${long(day)}`, long(day));
    if (end > idx) return tr(`At ${word} ${at} and expected to stay there through ${long(days[end].date)}.`, `${at} “${word}” স্তরে, ${long(days[end].date)} পর্যন্ত এমনই থাকতে পারে।`);
    const next = levels[idx + 1];
    if (next === undefined) return tr(`At ${word} ${at}. This is the last day of the forecast.`, `${at} “${word}” স্তরে। এটি পূর্বাভাসের শেষ দিন।`);
    if (next === "no_data") return tr(`At ${word} ${at}. There is no forecast for the next day.`, `${at} “${word}” স্তরে। পরের দিনের পূর্বাভাস নেই।`);
    return tr(`At ${word} ${at}, then ${levelWord(next, false)} on ${long(days[idx + 1].date)}.`, `${at} “${word}” স্তরে, ${long(days[idx + 1].date)} “${levelWord(next, true)}”।`);
  })();

  const useMyLocation = () => {
    if (!("geolocation" in navigator)) { setLocate("denied"); return; }
    setLocate("busy");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const found = await findDistrictByPoint(pos.coords.longitude, pos.coords.latitude).catch(() => null);
        if (found?.pcode) { setDistrict(found.pcode); setLocate("idle"); } else setLocate("outside");
      },
      () => setLocate("denied"),
      { timeout: 10_000 }
    );
  };

  const openOnMap = (pcode: string) => { setDistrict(pcode); onNavigate("map"); };
  const shelters = (pcode: string) => { setDistrict(pcode); onNavigate("shelters"); };

  const botFacts: MapFacts = {
    dayLabel: long(day),
    isToday,
    danger: top.filter((p) => p.level === "danger").map((p) => ({ name: name(p), chance: p.probability ?? 0 })),
    getReady: counts.get_ready,
    peak: peakDay.date > day && peakDay.counts.danger > counts.danger ? { weekday: fmt(peakDay.date, { weekday: "long" }), count: peakDay.counts.danger } : null,
    daysAhead: idx < 0 ? 0 : days.length - 1 - idx,
    simulated: week.simulated,
    covered: covered > 0,
  };

  const expect = (r: Row): { chip: string; chipCls: string; note: string } => {
    const at = (i: number) => long(days[i].date);
    if (r.group === "now") {
      const after = r.series[r.last + 1];
      return {
        chip: tr(`Until ${short(days[r.last].date)}`, `${short(days[r.last].date)} পর্যন্ত`),
        chipCls: "bg-[#C81E1E] text-white",
        note: r.last === days.length - 1 ? tr("Danger to the end of this forecast", "পূর্বাভাসের শেষ পর্যন্ত বিপদ")
          : after === null ? tr(`No forecast for ${at(r.last + 1)}`, `${at(r.last + 1)} পূর্বাভাস নেই`)
          : tr(`Drops below on ${short(days[r.last + 1].date)}`, `${short(days[r.last + 1].date)} নিচে নামবে`),
      };
    }
    if (r.group === "coming") {
      const gap = r.first - todayIdx;
      return {
        chip: gap === 1 ? tr("Tomorrow", "আগামীকাল") : tr(`In ${gap} days`, `${num(gap)} দিন পরে`),
        chipCls: gap === 1 ? "bg-[#B45309] text-white" : "bg-[#FDE9B0] text-[#5F4300]",
        note: r.last === days.length - 1 ? tr(`Danger from ${short(days[r.first].date)} onwards`, `${short(days[r.first].date)} থেকে বিপদ`)
          : r.last === r.first ? tr(`Danger on ${short(days[r.first].date)} only`, `শুধু ${short(days[r.first].date)} বিপদ`)
          : tr(`Danger from ${short(days[r.first].date)} to ${short(days[r.last].date)}`, `${short(days[r.first].date)} থেকে ${short(days[r.last].date)} বিপদ`),
      };
    }
    return {
      chip: tr("No Danger", "বিপদ নেই"),
      chipCls: "bg-rk-secondary text-rk-ink",
      note: tr(`Up to ${short(days[days.length - 1].date)}. Not the same as safe`, `${short(days[days.length - 1].date)} পর্যন্ত। এর মানে নিরাপদ নয়`),
    };
  };

  const GROUPS: { id: Group; title: string; hint: string; color: string; tile: string; tileHint: string }[] = [
    { id: "now", title: tr("In danger now", "এখন বিপদে"), hint: tr("Act today", "আজই ব্যবস্থা নিন"), color: "#C81E1E", tile: tr("In danger now", "এখন বিপদে"), tileHint: tr("Above the line today", "আজ রেখার ওপরে") },
    { id: "coming", title: tr("Danger is coming", "বিপদ আসছে"), hint: sortBy === "soonest" ? tr("Ordered by the day each district crosses the line", "কোন দিন রেখা পার হবে সেই ক্রমে") : "", color: "#A34F06", tile: tr("Danger coming", "বিপদ আসছে"), tileHint: tr(`${rows.filter((r) => r.group === "coming" && r.first === todayIdx + 1).length} of them tomorrow`, `এর ${num(rows.filter((r) => r.group === "coming" && r.first === todayIdx + 1).length)}টি আগামীকাল`) },
    { id: "alert", title: tr("Stay alert", "সতর্ক থাকুন"), hint: tr("Reaches Get ready, but stays under the Danger line", "প্রস্তুতি স্তরে, তবে বিপদরেখার নিচে"), color: "#5B6660", tile: tr("Stay alert", "সতর্ক থাকুন"), tileHint: tr("No Danger ahead", "সামনে বিপদ নেই") },
  ];

  const select = "h-11 rounded-xl border border-rk-line bg-white px-3 text-[14px] font-semibold text-rk-forest focus:border-rk-brand focus:outline-none";
  const btn = "inline-flex min-h-11 items-center justify-center rounded-xl px-3 text-[14px] font-bold";
  const btnDark = `${btn} bg-rk-forest text-white hover:bg-[#0F2D24]`;
  const btnLine = `${btn} border border-rk-line bg-white text-rk-forest hover:bg-rk-secondary`;
  const cols = "md:grid md:grid-cols-[132px_64px_minmax(0,1fr)_176px] md:items-center md:gap-x-3";
  const allDistricts = [...predictions].sort((a, b) => name(a).localeCompare(name(b), bn ? "bn" : "en"));

  return (
    <div className="space-y-4 pb-8" data-testid="alerts-week">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-[26px] font-extrabold leading-tight tracking-tight text-rk-forest sm:text-[30px]">{headline}</h2>
          {sub && <p className="mt-1 text-[14.5px] text-rk-muted">{sub}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[13.5px] font-bold text-rk-forest">
            {tr("Find your district", "আপনার জেলা খুঁজুন")}
            <select className={`${select} min-w-[10rem]`} value={focus?.pcode ?? ""} onChange={(e) => setDistrict(e.target.value)}>
              {allDistricts.map((p) => <option key={p.pcode} value={p.pcode}>{name(p)}</option>)}
            </select>
          </label>
          <button type="button" className={`${btnLine} gap-2`} onClick={useMyLocation} disabled={locate === "busy"}>
            <LocateFixed className="h-4 w-4" aria-hidden="true" />
            {locate === "busy" ? tr("Finding you…", "খোঁজা হচ্ছে…") : tr("Use my location", "আমার অবস্থান ব্যবহার করুন")}
          </button>
          {(locate === "denied" || locate === "outside") && (
            <p role="status" className="w-full text-[13px] text-rk-muted lg:text-right">
              {locate === "denied" ? tr("Your location could not be read. Choose your district from the list.", "আপনার অবস্থান জানা যায়নি। তালিকা থেকে জেলা বেছে নিন।") : tr("That location is outside Bangladesh's districts. Choose a district from the list.", "এই অবস্থান বাংলাদেশের জেলার বাইরে। তালিকা থেকে জেলা বেছে নিন।")}
            </p>
          )}
        </div>
      </div>

      {outsideSeason && status !== "simulated" && (
        <p role="note" className="rounded-2xl border border-[#F3D89A] bg-[#FFFBEB] px-4 py-3 text-[13.5px] text-rk-ink">
          <strong className="font-bold text-rk-forest">{tr("Outside the tested season. ", "পরীক্ষিত মৌসুমের বাইরে। ")}</strong>
          {tr("The model has only been tested on April to November. Winter results are unchecked, so treat these as a rough guide and follow official FFWC warnings.", "মডেলটি শুধু এপ্রিল থেকে নভেম্বরের ওপর পরীক্ষিত। শীতের ফল যাচাই হয়নি, তাই এগুলোকে মোটামুটি ধারণা হিসেবে নিন এবং সরকারি এফএফডব্লিউসি সতর্কতা অনুসরণ করুন।")}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_330px] xl:grid-cols-[minmax(0,1fr)_350px]">
        {/* Map and the days */}
        <section aria-label={tr("Flood outlook map", "বন্যার পূর্বাভাসের মানচিত্র")} className="min-w-0 overflow-hidden rounded-2xl border border-rk-line bg-white">
          <div className="relative overflow-hidden bg-[#EEF2EF] p-3">
            <div className="absolute left-3 top-3 z-10 flex flex-col overflow-hidden rounded-xl border border-rk-line bg-white">
              <button type="button" onClick={() => setZoom((z) => Math.min(2, +(z + 0.2).toFixed(1)))} className="inline-flex h-10 w-10 items-center justify-center border-b border-rk-line text-rk-forest hover:bg-rk-secondary" aria-label={tr("Zoom in", "বড় করুন")}><Plus className="h-4 w-4" /></button>
              <button type="button" onClick={() => setZoom((z) => Math.max(0.8, +(z - 0.2).toFixed(1)))} className="inline-flex h-10 w-10 items-center justify-center border-b border-rk-line text-rk-forest hover:bg-rk-secondary" aria-label={tr("Zoom out", "ছোট করুন")}><Minus className="h-4 w-4" /></button>
              <button type="button" onClick={() => setZoom(1)} className="inline-flex h-10 w-10 items-center justify-center text-rk-forest hover:bg-rk-secondary" aria-label={tr("Reset map", "রিসেট")}><Crosshair className="h-4 w-4" /></button>
            </div>

            {shapes ? (
              <svg viewBox={VIEW_BOX} className="mx-auto block h-[380px] w-full transition-transform duration-200 sm:h-[430px]" style={{ transform: `scale(${zoom})` }} role="img" aria-label={tr("Bangladesh flood alerts by district", "জেলাভিত্তিক বন্যার সতর্কতা")}>
                {shapes.map((s) => (
                  <path key={s.pcode} d={s.d} fill={FILL[byDay.get(day)?.levels.get(s.pcode) ?? "no_data"]} stroke="#ffffff" strokeWidth={1.6} strokeLinejoin="round" className="cursor-pointer transition-[fill] duration-300 hover:opacity-85" onClick={() => setDistrict(s.pcode)}>
                    <title>{name(s)}</title>
                  </path>
                ))}
                {shapes.filter((s) => s.pcode === focus?.pcode).map((s) => <path key="sel" d={s.d} fill="none" stroke="#173D32" strokeWidth={4} strokeLinejoin="round" pointerEvents="none" />)}
                {shapes.filter((s) => LABELLED.has(s.name)).map((s) => (
                  <text key={`t-${s.pcode}`} x={s.at[0]} y={s.at[1]} textAnchor="middle" fontSize={27} fontWeight={700} fill="#173D32" stroke="#ffffff" strokeWidth={6} paintOrder="stroke" pointerEvents="none">{name(s)}</text>
                ))}
              </svg>
            ) : (
              <Skeleton className="h-[380px] w-full sm:h-[430px]" label={tr("Loading the map…", "মানচিত্র লোড হচ্ছে…")} />
            )}

            <div className="mt-2 rounded-xl border border-rk-line bg-white p-3 md:absolute md:right-3 md:top-3 md:mt-0 md:w-[200px]">
              <h3 className="text-[13.5px] font-bold text-rk-forest">{isToday ? tr("Highest chance, today", "সবচেয়ে বেশি সম্ভাবনা, আজ") : tr(`Highest chance, ${long(day)}`, `সবচেয়ে বেশি সম্ভাবনা, ${long(day)}`)}</h3>
              {top.length === 0 && <p className="mt-2 text-[12.5px] text-rk-muted">{tr("No forecast for this day.", "এই দিনের পূর্বাভাস নেই।")}</p>}
              <ol className="mt-1 divide-y divide-rk-line">
                {top.slice(0, 6).map((p) => (
                  <li key={p.pcode}>
                    <button type="button" onClick={() => setDistrict(p.pcode)} className="block w-full py-1.5 text-left">
                      <span className="flex justify-between text-[13px] font-bold text-rk-forest"><span>{name(p)}</span><span className="tabular-nums">{pct(p.probability!)}</span></span>
                      <span className="mt-0.5 block h-1 overflow-hidden rounded-full bg-rk-secondary" aria-hidden="true"><span className="block h-full rounded-full" style={{ width: `${Math.round(p.probability! * 100)}%`, background: BAR[p.level] }} /></span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>

            <div className="mt-2 rounded-xl border border-rk-line bg-white p-3 md:absolute md:bottom-3 md:left-3 md:mt-0 md:w-[210px]">
              <h3 className="text-[13px] font-bold leading-snug text-rk-forest">{tr("Chance a satellite sees unusual flooding", "স্যাটেলাইটে অস্বাভাবিক বন্যা দেখার সম্ভাবনা")}</h3>
              <ul className="mt-2 space-y-1.5 text-[12.5px] text-rk-ink">
                {([
                  ["danger", tr("Danger, 38%+", "বিপদ, ৩৮%+"), counts.danger],
                  ["get_ready", tr("Get ready, 18–38%", "প্রস্তুত থাকুন, ১৮–৩৮%"), counts.get_ready],
                  ["low", tr("Low risk, under 18%", "কম ঝুঁকি, ১৮%-এর কম"), counts.low],
                  ["no_data", tr("No forecast", "পূর্বাভাস নেই"), noForecast],
                ] as [FloodLevel, string, number][]).map(([l, label, c]) => (
                  <li key={l} className="flex items-center gap-2">
                    <span className="h-3 w-3 shrink-0 rounded" style={{ background: FILL[l] }} aria-hidden="true" />
                    <span className="flex-1">{label}</span>
                    <span className="font-bold tabular-nums">{num(c)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="relative flex gap-2 overflow-x-auto border-t border-rk-line p-2.5" role="group" aria-label={tr("Choose a day", "দিন বেছে নিন")}>
            <button type="button" onClick={() => setPlaying((v) => !v)} aria-pressed={playing} className={`${btnDark} shrink-0 flex-col gap-1 !px-3.5`}>
              {playing ? <Pause className="h-5 w-5" aria-hidden="true" /> : <Play className="h-5 w-5" aria-hidden="true" />}
              <span className="text-[12.5px]">{playing ? tr("Pause", "থামান") : tr("Play", "চালান")}</span>
            </button>
            {days.map((d) => (
              <button key={d.date} type="button" onClick={() => { setPlaying(false); setDay(d.date); }} aria-pressed={d.date === day} className={`min-w-[84px] flex-1 rounded-xl border-2 px-1 py-1.5 text-center ${d.date === day ? "border-rk-forest bg-rk-brand-soft" : "border-transparent hover:bg-rk-secondary"}`}>
                <span className="block text-[12.5px] font-bold text-rk-forest">{d.date === week.today ? tr("Today", "আজ") : short(d.date)}</span>
                {shapes ? <MiniLevels shapes={shapes} levels={byDay.get(d.date)!.levels} /> : <Skeleton className="h-[68px] w-full" />}
                <span className="mt-0.5 flex justify-center gap-2 text-[12px] font-bold tabular-nums">
                  {d.counts.danger + d.counts.get_ready + d.counts.low === 0 ? <span className="text-rk-muted">{tr("No data", "তথ্য নেই")}</span> : <>
                    <span style={{ color: INK.danger }}><span aria-hidden="true">● </span>{num(d.counts.danger)}<span className="sr-only"> {tr("Danger", "বিপদ")}</span></span>
                    <span style={{ color: INK.get_ready }}><span aria-hidden="true">● </span>{num(d.counts.get_ready)}<span className="sr-only"> {tr("Get ready", "প্রস্তুত থাকুন")}</span></span>
                  </>}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* The chosen district */}
        {focus && (
          <aside aria-label={tr("District detail", "জেলার বিস্তারিত")} data-testid="alerts-district" className="flex min-w-0 flex-col rounded-2xl border border-rk-line bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-[23px] font-extrabold leading-tight text-rk-forest">{name(focus)}</h3>
                <p className="text-[13px] text-rk-muted">{tr(`${focus.division} Division`, `${divName(focus.division)} বিভাগ`)}</p>
              </div>
              <span className="rounded-full px-3 py-1 text-[13px] font-bold" style={{ background: focusLevel === "danger" ? "#C81E1E" : FILL[focusLevel], color: focusLevel === "danger" ? "#fff" : "#173D32" }}>{levelWord(focusLevel, bn)}</span>
            </div>
            {focus.probability !== null ? (
              <div className="mt-3 flex items-center gap-3">
                <span className="text-[58px] font-extrabold leading-none tabular-nums text-rk-forest">{pct(focus.probability)}</span>
                <span className="text-[13px] leading-snug text-rk-muted">{tr("chance of unusual flooding", "অস্বাভাবিক বন্যার সম্ভাবনা")}<br />{isToday ? `${tr("today", "আজ")}, ${long(day)}` : long(day)}</span>
              </div>
            ) : (
              <p className="mt-3 text-[28px] font-extrabold text-rk-muted">{tr("No forecast", "পূর্বাভাস নেই")}</p>
            )}
            <p className="mt-3 text-[15px] font-bold leading-snug text-rk-forest">{focusSentence}</p>

            <div className="relative mt-4 h-[190px]" aria-hidden="true">
              {[THRESHOLDS.alert, THRESHOLDS.watch].map((t, i) => (
                <span key={t} className="absolute inset-x-0 border-t border-dashed" style={{ bottom: 22 + t * 140, borderColor: i === 0 ? "#B91C1C" : "#B7791F" }} />
              ))}
              <div className="absolute inset-0 flex items-end gap-1.5">
                {focusSeries.map((p, i) => (
                  <div key={days[i].date} className={`relative flex h-full flex-1 flex-col items-center justify-end rounded-lg ${days[i].date === day ? "bg-rk-brand-soft" : ""}`}>
                    {p === null ? <span className="mb-1 text-[11px] text-rk-muted">–</span> : <>
                      <span className="mb-0.5 text-[11px] font-bold text-rk-forest">{pct(p)}</span>
                      <span className="w-[68%] rounded-t-md" style={{ height: Math.max(3, Math.min(p, 0.95) * 140), background: BAR[levelFromChance(p)] }} />
                    </>}
                    <span className="h-[22px] text-[11.5px] leading-[22px] text-rk-muted">{fmt(days[i].date, { day: "numeric" })}</span>
                  </div>
                ))}
              </div>
            </div>
            <p className="mt-1 text-[12px] text-rk-muted">{tr(`${long(days[0].date)} to ${long(days[days.length - 1].date)}. Dashed lines: Danger 38%, Get ready 18%.`, `${long(days[0].date)} থেকে ${long(days[days.length - 1].date)}। ভাঙা রেখা: বিপদ ৩৮%, প্রস্তুত থাকুন ১৮%।`)}</p>
            <p className="sr-only">{focusSeries.map((p, i) => `${long(days[i].date)}: ${p === null ? tr("no forecast", "পূর্বাভাস নেই") : pct(p)}`).join(", ")}</p>

            <FfwcLevels bn={bn} district={focus.name} compact />

            <div className="mt-auto space-y-2 pt-4">
              <button type="button" className={`${btnDark} w-full !min-h-12`} onClick={() => shelters(focus.pcode)}>{tr("Show nearest shelter", "কাছের আশ্রয়কেন্দ্র দেখুন")}</button>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={btnLine} onClick={() => openOnMap(focus.pcode)}>{tr("Open on flood map", "বন্যা মানচিত্রে দেখুন")}</button>
                <button type="button" className={btnLine} onClick={() => onOpenReport(focus.pcode, focus.name)}>{tr("Flood report", "বন্যার প্রতিবেদন")}</button>
              </div>
              <button type="button" className={`${btn} w-full border border-rk-line bg-rk-brand-soft text-rk-forest`} onClick={() => setBot(true)}>{tr("Ask Rokkha Bot", "রক্ষা বটকে জিজ্ঞাসা করুন")}</button>
            </div>
          </aside>
        )}
      </div>

      {/* The waves */}
      <section aria-labelledby="rk-waves" className="rounded-2xl border border-rk-line bg-white p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
          <div>
            <h2 id="rk-waves" className="text-[21px] font-extrabold text-rk-forest">{tr("When could it flood where you live?", "আপনার এলাকায় কবে বন্যা হতে পারে?")}</h2>
            <p className="mt-0.5 text-[13.5px] text-rk-muted">{tr(`Each wave is one district over ${days.length} days. Red above the dashed line means Danger. Faded days are past.`, `প্রতিটি ঢেউ ${num(days.length)} দিনে একটি জেলা। ভাঙা রেখার ওপরে লাল মানে বিপদ। ফিকে দিনগুলো চলে গেছে।`)}</p>
            <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] font-semibold text-rk-forest">
              {(["danger", "get_ready", "low"] as const).map((l) => (
                <li key={l} className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: l === "low" ? "#B9D6C3" : FILL[l] }} aria-hidden="true" />{levelWord(l, bn)}</li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <span className="sr-only">{tr("Search district", "জেলা খুঁজুন")}</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-rk-muted" aria-hidden="true" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search district", "জেলা খুঁজুন")} className="h-11 w-44 rounded-xl border border-rk-line bg-white pl-9 pr-3 text-[14px] text-rk-ink focus:border-rk-brand focus:outline-none" />
            </label>
            <select aria-label={tr("Filter by division", "বিভাগ অনুযায়ী ছাঁকুন")} className={select} value={division} onChange={(e) => setDivision(e.target.value)}>
              <option value="">{tr("All divisions", "সব বিভাগ")}</option>
              {Array.from(new Set(rows.map((r) => r.division))).sort().map((d) => <option key={d} value={d}>{divName(d)}</option>)}
            </select>
            <select aria-label={tr("Sort districts", "জেলা সাজান")} className={select} value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
              <option value="soonest">{tr("Soonest first", "সবচেয়ে আগে")}</option>
              <option value="chance">{tr("Highest chance", "সবচেয়ে বেশি সম্ভাবনা")}</option>
              <option value="name">{tr("District name", "জেলার নাম")}</option>
            </select>
            <button type="button" className={btnLine} aria-pressed={showNumbers} onClick={() => setShowNumbers((v) => !v)}>{showNumbers ? tr("Hide numbers", "সংখ্যা লুকান") : tr("Show all numbers", "সব সংখ্যা দেখুন")}</button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[{ id: null as Group | null, n: rows.length, label: tr("All to watch", "নজরে রাখার মতো"), hint: tr("Every district below", "নিচের সব জেলা"), color: "#173D32" },
            ...GROUPS.map((g) => ({ id: g.id as Group | null, n: rows.filter((r) => r.group === g.id).length, label: g.tile, hint: g.tileHint, color: g.color }))].map((t) => (
            <button key={t.id ?? "all"} type="button" aria-pressed={group === t.id} onClick={() => setGroup(t.id)} className={`flex min-h-[58px] items-center gap-3 rounded-xl border-2 px-3 py-2 text-left ${group === t.id ? "border-rk-forest bg-rk-brand-soft" : "border-rk-line bg-white hover:bg-rk-page"}`}>
              <span className="text-[32px] font-extrabold leading-none tabular-nums" style={{ color: t.color }}>{num(t.n)}</span>
              <span className="min-w-0">
                <span className="block text-[14px] font-bold leading-tight text-rk-forest">{t.label}</span>
                <span className="block text-[12px] leading-tight text-rk-muted">{t.hint}</span>
              </span>
            </button>
          ))}
        </div>

        <div className={`mt-3 hidden ${cols}`}>
          <span className="pl-2 text-[12px] font-bold text-rk-muted">{tr("District", "জেলা")}</span>
          <span className="text-[12px] font-bold leading-tight text-rk-muted">{tr("Chance today", "আজকের সম্ভাবনা")}</span>
          <div className="flex gap-px">
            {days.map((d) => (
              <span key={d.date} className={`min-w-0 flex-1 rounded-lg px-0.5 py-1 text-center ${d.date === week.today ? "bg-rk-forest text-white" : "bg-rk-page text-rk-forest"}`}>
                <span className="block truncate text-[12px] font-bold">{d.date === week.today ? tr("Today", "আজ") : short(d.date)}</span>
                <span className={`hidden truncate text-[10.5px] xl:block ${d.date === week.today ? "text-white/80" : "text-rk-muted"}`}>{tr(`${d.counts.danger} in danger`, `${num(d.counts.danger)}টি বিপদে`)}</span>
              </span>
            ))}
          </div>
          <span className="text-[12px] font-bold text-rk-muted">{tr("What to expect", "কী হতে পারে")}</span>
        </div>

        {shown.length === 0 && (
          <p className="mt-4 rounded-xl bg-rk-page px-4 py-3 text-[14px] text-rk-ink">{rows.length === 0 ? tr("No district reaches Get ready from today on in this forecast. Low risk is not the same as safe.", "এই পূর্বাভাসে আজ থেকে কোনো জেলা প্রস্তুতি স্তরে পৌঁছায় না। কম ঝুঁকি মানেই নিরাপদ নয়।") : tr("No district matches this search.", "এই খোঁজে কোনো জেলা নেই।")}</p>
        )}
        {GROUPS.filter((g) => !group || group === g.id).map((g) => {
          const list = shown.filter((r) => r.group === g.id);
          if (!list.length) return null;
          return (
            <div key={g.id} className="mt-4" data-testid={`alerts-group-${g.id}`}>
              <h3 className="flex flex-wrap items-baseline gap-x-2.5 border-b-2 px-2 pb-1.5" style={{ borderColor: g.color }}>
                <span className="text-[16px] font-extrabold" style={{ color: g.color }}>{g.title}</span>
                <span className="text-[14px] font-bold" style={{ color: g.color }}>{num(list.length)}</span>
                <span className="text-[12.5px] text-rk-muted">{g.hint}</span>
              </h3>
              <ul className="divide-y divide-rk-line">
                {list.map((r) => {
                  const on = district === r.pcode;
                  const e = expect(r);
                  return (
                    <li key={r.pcode} data-warning={r.pcode} className={on ? "bg-rk-brand-soft" : ""}>
                      <button type="button" aria-expanded={on} onClick={() => setDistrict(on ? null : r.pcode)} className={`w-full px-2 py-2 text-left hover:bg-rk-page/70 ${cols}`}>
                        <span className="flex items-baseline justify-between gap-2 md:block">
                          <span className="block text-[15px] font-bold leading-tight text-rk-forest">{name(r)}</span>
                          <span className="block text-[12px] text-rk-muted">{divName(r.division)}</span>
                        </span>
                        <span className="my-1 block text-[19px] font-extrabold tabular-nums md:my-0" style={{ color: INK[levelFromChance(r.today)] }}>{r.today === null ? "–" : pct(r.today)}</span>
                        <span className="block min-w-0">
                          <Wave row={r} todayIdx={todayIdx} />
                          {showNumbers && (
                            <span className="mt-0.5 flex text-[11px] font-semibold tabular-nums text-rk-ink">
                              {r.series.map((p, i) => <span key={i} className="flex-1 text-center">{p === null ? "–" : pct(p)}</span>)}
                            </span>
                          )}
                        </span>
                        <span className="mt-1.5 block md:mt-0">
                          <span className={`inline-block rounded-full px-2.5 py-0.5 text-[12.5px] font-bold ${e.chipCls}`}>{e.chip}</span>
                          <span className="mt-0.5 block text-[12px] leading-tight text-rk-muted">{e.note}</span>
                        </span>
                      </button>
                      {on && (
                        <div className="flex flex-wrap items-center gap-2 px-2 pb-3">
                          <p className="mr-auto text-[13px] text-rk-ink"><strong className="font-bold text-rk-forest">{tr(`Peak ${pct(r.peak)} on ${short(days[r.peakAt].date)}.`, `সর্বোচ্চ ${pct(r.peak)}, ${short(days[r.peakAt].date)}।`)}</strong> {tr("The wave shows the chance of unusual flooding each day.", "ঢেউটি প্রতিদিনের অস্বাভাবিক বন্যার সম্ভাবনা দেখায়।")}</p>
                          <button type="button" className={btnDark} onClick={() => shelters(r.pcode)}>{tr("Nearest shelter", "কাছের আশ্রয়কেন্দ্র")}</button>
                          <button type="button" className={btnLine} onClick={() => openOnMap(r.pcode)}>{tr("Open on map", "মানচিত্রে দেখুন")}</button>
                          <button type="button" className={btnLine} onClick={() => onOpenReport(r.pcode, r.name)}>{tr("Flood report", "বন্যার প্রতিবেদন")}</button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>

      <section aria-labelledby="rk-todo" className="grid gap-3 md:grid-cols-2">
        <h2 id="rk-todo" className="sr-only">{tr("What you can do", "আপনি কী করতে পারেন")}</h2>
        {[
          { l: "danger" as const, items: [tr("Move people, livestock and important papers to high ground or a shelter.", "মানুষ, গবাদিপশু ও জরুরি কাগজপত্র উঁচু জায়গায় বা আশ্রয়কেন্দ্রে সরান।"), tr("Keep a phone charged and follow your local authority and the 1090 recorded warnings.", "ফোন চার্জ রাখুন; স্থানীয় প্রশাসন ও ১০৯০ রেকর্ড-করা সতর্কবার্তা অনুসরণ করুন।"), tr("If water reaches your home or anyone is in danger, call 999 or request help here.", "ঘরে পানি ঢুকলে বা কেউ বিপদে থাকলে ৯৯৯-এ ফোন করুন বা এখান থেকে সাহায্য চান।")] },
          { l: "get_ready" as const, items: [tr("Pack an emergency bag: water, dry food, medicine and papers.", "জরুরি ব্যাগ গুছিয়ে রাখুন: পানি, শুকনো খাবার, ওষুধ ও কাগজপত্র।"), tr("Find your nearest shelter and the way there, before you need it.", "প্রয়োজনের আগেই কাছের আশ্রয়কেন্দ্র ও সেখানে যাওয়ার পথ জেনে রাখুন।"), tr("Check this page again tomorrow.", "আগামীকাল আবার এই পাতা দেখুন।")] },
        ].map((c) => (
          <div key={c.l} className="rounded-2xl border border-rk-line bg-white p-4" style={{ borderLeft: `6px solid ${FILL[c.l]}` }}>
            <h3 className="text-[15px] font-bold" style={{ color: INK[c.l] }}>{tr(`What to do at ${LEVELS[c.l].en}`, `“${LEVELS[c.l].bn}” স্তরে কী করবেন`)}</h3>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[13.5px] text-rk-ink">{c.items.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        ))}
      </section>

      <RainOutlook bn={bn} />
      {day && <RiverWatch day={day} bn={bn} onPick={openOnMap} />}

      <div className="rounded-2xl border border-rk-line bg-rk-surface px-4 py-3 text-rk-small text-rk-ink">
        <p>
          <strong className="font-bold text-rk-forest">{status === "simulated" ? tr("Simulated scenario for demonstration", "প্রদর্শনের জন্য সিমুলেটেড পরিস্থিতি") : tr("Model-generated signal, not an official warning", "মডেল-তৈরি সংকেত, সরকারি সতর্কতা নয়")}.</strong>{" "}
          {tr("Source: Rokkha flood model.", "সূত্র: রক্ষা বন্যা মডেল।")} {freshnessText(week, dayData.predictions.find((p) => p.status === "predicted" && p.data_through)?.data_through ?? null, bn)}
        </p>
        <p className="mt-1">
          {scopeNote(bn)}{" "}
          <span className="inline-flex items-center gap-1 font-semibold">
            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
            {tr("In danger call ", "বিপদে ফোন করুন ")}<a href="tel:999" className="underline">{num(999)}</a>
            {tr(" · flood information ", " · বন্যার তথ্য ")}<a href="tel:1090" className="underline">{num(1090)}</a>
          </span>
        </p>
      </div>

      {bot && <FloodReportChat bn={bn} facts={botFacts} onClose={() => setBot(false)} />}
    </div>
  );
}
