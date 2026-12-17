"use client";

// Rain, rivers and satellite: every tab reads real data the backend already serves and says what KIND of data it is
// (forecast / modelled / historical reanalysis / observed), its source, when it was last updated, and what it cannot tell you.
// A value that is missing is shown as missing, never as zero. Nothing here is a flood warning.

import { FfwcLevels } from "@/components/hydro/FfwcLevels";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Language } from "../../lib/translations";
import { useScenario } from "@/state/scenario";
import { dhakaToday } from "@/lib/dates";
import {
  districtSites, floodEvents, ingestionRuns, archiveCoverage, type ArchiveCoverage, rainForecast, rainHistory, satelliteSeries,
  type DailyRain, type DistrictSite, type HourlyRain,
} from "../../services/hydroData";
import { loadStations, STATION_STATUS, type Station } from "../map/riverStations";
import { Hydrograph } from "../map/Hydrograph";
import { BarChart, ClimateChart, PassTimeline } from "../rk/MiniCharts";
import { monthlyClimate } from "@/lib/climate";
import { ago, isStale, loadRows, type Row } from "../rk/LiveDataSources";
import { Info } from "lucide-react";

type Tab = "gfs" | "glofas" | "era5" | "sat" | "gauges" | "archive";
type Kind = "forecast" | "modelled" | "historical" | "observed" | "archive";

const KIND: Record<Kind, { en: string; bn: string; cls: string }> = {
  forecast: { en: "Forecast", bn: "পূর্বাভাস", cls: "bg-rk-warning-soft text-rk-warning" },
  modelled: { en: "Modelled", bn: "মডেল-ভিত্তিক", cls: "bg-rk-info-soft text-rk-info" },
  historical: { en: "Historical reanalysis", bn: "অতীতের রিঅ্যানালাইসিস", cls: "bg-rk-secondary text-rk-forest" },
  observed: { en: "Observed", bn: "পর্যবেক্ষণ", cls: "bg-rk-success-soft text-rk-success" },
  archive: { en: "Collection record", bn: "সংগ্রহের রেকর্ড", cls: "bg-rk-secondary text-rk-forest" },
};

function useAsync<T>(key: string | null, fn: () => Promise<T>) {
  const [state, set] = useState<{ status: "idle" | "loading" | "ok" | "error"; data?: T }>({ status: "idle" });
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (key == null) return;
    let cancelled = false;
    set({ status: "loading" });
    ref.current().then((data) => { if (!cancelled) set({ status: "ok", data }); }).catch(() => { if (!cancelled) set({ status: "error" }); });
    return () => { cancelled = true; };
  }, [key]);
  return state;
}

const hoursAgo = (iso: string) => (Date.now() - new Date(iso).getTime()) / 3600000;
function agoText(iso: string, bn: boolean) {
  const h = hoursAgo(iso);
  if (h < 1) return bn ? "১ ঘণ্টার কম আগে" : "under 1 hour ago";
  if (h < 48) return bn ? `${Math.round(h)} ঘণ্টা আগে` : `${Math.round(h)} h ago`;
  return bn ? `${Math.round(h / 24)} দিন আগে` : `${Math.round(h / 24)} days ago`;
}
const dhakaTime = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const dhakaHourLabel = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", weekday: "short", hour: "2-digit", hour12: false }).format(new Date(iso)).replace(",", "");

/** What kind of data this is, where it comes from, when it was last updated (and whether that is too old). */
const SourceNote: React.FC<{ kind: Kind; source: string; at?: string | null; staleAfterH?: number; bn: boolean; children?: React.ReactNode }> = ({ kind, source, at, staleAfterH, bn, children }) => {
  const stale = !!at && !!staleAfterH && hoursAgo(at) > staleAfterH;
  return (
    <div className="rounded-xl border border-rk-line bg-white p-3 text-[12.5px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${KIND[kind].cls}`}>{bn ? KIND[kind].bn : KIND[kind].en}</span>
        <span className="text-rk-muted">{source}</span>
      </div>
      {at !== undefined && (
        <div className={`mt-1.5 ${stale ? "font-semibold text-rk-danger" : "text-rk-muted"}`}>
          {at ? `${stale ? (bn ? "পুরনো: " : "Outdated: ") : ""}${bn ? "হালনাগাদ" : "Updated"} ${dhakaTime(at)} (${agoText(at, bn)})` : (bn ? "হালনাগাদের সময় জানা নেই" : "Update time not available")}
        </div>
      )}
      {children && <div className="mt-1.5 text-rk-muted">{children}</div>}
    </div>
  );
};

const Status: React.FC<{ s: { status: string }; bn: boolean; children: React.ReactNode }> = ({ s, bn, children }) => {
  if (s.status === "loading" || s.status === "idle") return <div className="py-6 text-[13px] text-rk-muted" role="status">{bn ? "লোড হচ্ছে…" : "Loading…"}</div>;
  if (s.status === "error") return <div className="rounded-xl border border-rk-danger-accent/40 bg-rk-danger-soft p-3 text-[13px] font-semibold text-rk-danger" role="alert">{bn ? "এই মুহূর্তে এই তথ্য পাওয়া যাচ্ছে না। কোনো মান অনুমান করে দেখানো হয়নি।" : "This data could not be loaded right now. No value has been guessed."}</div>;
  return <>{children}</>;
};

const Tile: React.FC<{ label: string; value: string; sub?: string }> = ({ label, value, sub }) => (
  <div className="rounded-xl border border-rk-line bg-white p-3">
    <div className="text-[12px] text-rk-muted">{label}</div>
    <div className="mt-0.5 text-[22px] font-extrabold tabular-nums text-rk-forest">{value}</div>
    {sub && <div className="text-[11.5px] text-rk-muted">{sub}</div>}
  </div>
);

/** A short, plain-words reading of the chart above it. Says what it shows and what it cannot show. */
const Meaning: React.FC<{ bn: boolean; children: React.ReactNode }> = ({ bn, children }) => (
  <div className="flex items-start gap-2.5 rounded-xl bg-rk-brand-soft/70 px-3.5 py-3 text-[13.5px] leading-relaxed text-rk-ink">
    <Info className="mt-0.5 h-4 w-4 shrink-0 text-rk-brand-strong" aria-hidden="true" />
    <p><strong className="text-rk-forest">{bn ? "এর মানে কী: " : "What this means: "}</strong>{children}</p>
  </div>
);

const Question: React.FC<{ children: React.ReactNode }> = ({ children }) => <h3 className="text-[17px] font-extrabold leading-snug text-rk-forest">{children}</h3>;

// ───────────── GFS ─────────────
function GfsTab({ site, bn }: { site: DistrictSite; bn: boolean }) {
  const s = useAsync(`gfs-${site.site_id}`, () => rainForecast(site.site_id));
  return (
    <Status s={s} bn={bn}>
      {s.data && (() => {
        const f = s.data;
        if (!f.values.length) return <p className="text-[13px] text-rk-muted">{bn ? "এই জেলার জন্য এখনও কোনো বৃষ্টির পূর্বাভাস সংরক্ষিত নেই।" : "No rain forecast is stored for this district yet."}</p>;
        const fetched = new Date(f.fetched_at).getTime();
        const ahead = f.values.filter((v) => new Date(v.valid_time).getTime() > fetched);
        const window = (n: number) => {
          const part = ahead.slice(0, n);
          const known = part.filter((v) => v.precipitation_mm != null && !v.missing);
          return { n: part.length, known: known.length, total: known.reduce((a, v) => a + (v.precipitation_mm as number), 0) };
        };
        const fmt = (w: ReturnType<typeof window>) => (w.n === 0 ? "—" : w.known < w.n ? `${w.total.toFixed(1)}+ mm` : `${w.total.toFixed(1)} mm`);
        const sub = (w: ReturnType<typeof window>, h: number) => (w.n < h ? (bn ? `${w.n}/${h} ঘণ্টার তথ্য` : `only ${w.n} of ${h} hours stored`) : w.known < w.n ? (bn ? `${w.n - w.known} ঘণ্টা অনুপস্থিত` : `${w.n - w.known} hours missing`) : (bn ? "পূর্ণ সময়সীমা" : "full period"));
        const w24 = window(24), w48 = window(48), w72 = window(72);
        const last = f.values[f.values.length - 1];
        const lead = last ? Math.round((new Date(last.valid_time).getTime() - fetched) / 3600000) : null;
        const dry = w72.known > 0 && w72.known === w72.n && w72.total < 0.1;
        return (
          <div className="space-y-3">
            <Question>{bn ? `আগামী কয়েক দিনে ${site.name} জেলায় কত বৃষ্টির পূর্বাভাস আছে?` : `How much rain is forecast for ${site.name} in the next few days?`}</Question>
            <div className="grid gap-2 sm:grid-cols-3">
              <Tile label={bn ? "পরের ২৪ ঘণ্টা" : "Next 24 hours"} value={fmt(w24)} sub={sub(w24, 24)} />
              <Tile label={bn ? "পরের ৪৮ ঘণ্টা" : "Next 48 hours"} value={fmt(w48)} sub={sub(w48, 48)} />
              <Tile label={bn ? "পরের ৭২ ঘণ্টা" : "Next 72 hours"} value={fmt(w72)} sub={sub(w72, 72)} />
            </div>
            {dry && <p className="text-[14px] font-semibold text-rk-forest">{bn ? `${site.name} জেলায় আগামী ৭২ ঘণ্টায় উল্লেখযোগ্য বৃষ্টির পূর্বাভাস নেই।` : `No measurable rain is forecast for ${site.name} in the next 72 hours.`}</p>}
            <BarChart bn={bn}
              bars={f.values.map((v: HourlyRain) => ({ label: dhakaHourLabel(v.valid_time), value: v.missing ? null : v.precipitation_mm }))}
              unit="mm/h" tickEvery={12} empty={bn ? "এই জেলার জন্য ঘণ্টাভিত্তিক বৃষ্টির মান নেই।" : "No hourly rain values are stored for this district."}
              caption={`Hourly forecast rain for ${site.name}, ${f.values.length} hours`}
            />
            <Meaning bn={bn}>{bn ? "উঁচু দণ্ড মানে সেই ঘণ্টায় বেশি বৃষ্টির পূর্বাভাস। এটি পূর্বাভাস, পরের হালনাগাদে বদলাতে পারে। বৃষ্টি বেশি হলেই বন্যা হবে, তা নয়: বন্যা নির্ভর করে নদী, মাটি ও জোয়ারের ওপরও।" : "Taller bars mean more rain is forecast in that hour. It is a forecast and can change at the next update. Heavy rain does not by itself mean a flood: rivers, soil and tides matter too."}</Meaning>
            <SourceNote kind="forecast" source={f.values[0]?.source ?? "GFS (NOAA NCEP) via Open-Meteo"} at={f.fetched_at} staleAfterH={36} bn={bn}>
              <ul className="list-disc space-y-0.5 pl-4">
                <li>{bn ? "প্রতিটি দণ্ড এক ঘণ্টার বৃষ্টি (ঘণ্টা শেষের মান)। সময় বাংলাদেশ সময়ে।" : `Each bar is one hour of rain (${f.values[0]?.accumulation ?? "1 h"}). Times are Bangladesh time (UTC+6).`}</li>
                <li>{bn ? `তথ্য আনার সময়: ${dhakaTime(f.fetched_at)}। মডেল চালুর সময় (initialization) সংরক্ষিত নেই।` : `Retrieved ${dhakaTime(f.fetched_at)}. The model initialization time is not recorded by the live service.`}{lead != null && (bn ? ` শেষ মান আনার ${lead} ঘণ্টা পরের।` : ` The last value is ${lead} h after retrieval.`)}</li>
                <li>{bn ? "জেলার একটি বিন্দুর আবহাওয়া-মডেলের মান; এলাকার গড় নয়, বৃষ্টিমাপক নয়, বন্যার পূর্বাভাসও নয়।" : "One weather-model point per district: not an area average, not a rain-gauge reading and not a flood forecast. It is district-level, not village-level."}</li>
              </ul>
            </SourceNote>
          </div>
        );
      })()}
    </Status>
  );
}

// ───────────── GloFAS ─────────────
function GlofasTab({ pcode, bn }: { pcode: string; bn: boolean }) {
  const s = useAsync("glofas", () => loadStations(dhakaToday()));
  const [pick, setPick] = useState<string | null>(null);
  return (
    <Status s={s} bn={bn}>
      {s.data && (() => {
        const stations: Station[] = s.data;
        if (!stations.length) return <p className="text-[13px] text-rk-muted">{bn ? "কোনো নদীর স্থান সংরক্ষিত নেই।" : "No river sites are stored."}</p>;
        const here = stations.find((x) => x.district_pcode === pcode);
        const cur = stations.find((x) => x.id === pick) ?? here ?? stations[0];
        const st = STATION_STATUS[cur.status];
        return (
          <div className="space-y-3">
            <Question>{bn ? "নদী মডেল অনুযায়ী এই নদীতে কত পানি বইছে?" : "How much water does the river model say is flowing here?"}</Question>
            <div className="rounded-xl border border-rk-warning-accent/50 bg-rk-warning-soft p-3 text-[13px] text-rk-forest">
              <strong>{bn ? "মনে রাখুন: " : "Please note: "}</strong>
              {bn ? "মডেল-ভিত্তিক নদী-প্রবাহ বিডব্লিউডিবি/এফএফডব্লিউসির মাপা পানিস্তর নয়। ৯টি মডেল-পয়েন্ট সারা দেশের নদী পর্যবেক্ষণ নয়।"
                  : "Modelled river discharge is not the same as a physical BWDB/FFWC water-level gauge reading. These nine modelled river points are not complete national river monitoring."}
            </div>
            <div role="group" aria-label={bn ? "নদীর স্থান" : "River sites"} className="flex flex-wrap gap-1.5">
              {stations.map((x) => (
                <button key={x.id} type="button" aria-pressed={x.id === cur.id} onClick={() => setPick(x.id)}
                  className={`min-h-9 rounded-full border px-3 text-[12.5px] font-semibold ${x.id === cur.id ? "border-rk-brand bg-rk-brand-soft text-rk-brand-strong" : "border-rk-line text-rk-ink"}`}>
                  {x.name}{x.district_pcode === pcode ? (bn ? " • এই জেলা" : " • this district") : ""}
                </button>
              ))}
            </div>
            {!here && <p className="text-[12.5px] text-rk-muted">{bn ? "নির্বাচিত জেলায় কোনো মডেল-নদীপয়েন্ট নেই; নিচে অন্য স্থান দেখানো হয়েছে।" : "No modelled river point lies in the selected district; showing another site."}</p>}
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="rounded-xl border border-rk-line bg-white p-3">
                <div className="text-[14px] font-bold text-rk-forest">{cur.name}{cur.river ? ` — ${cur.river}` : ""}</div>
                {cur.sample && <div className="mt-1 text-[12px] font-semibold text-rk-danger">{bn ? "সংরক্ষিত কপি — সরাসরি তথ্য নয়" : "Saved copy, not live data"}</div>}
                <Hydrograph series={cur.series} usual={cur.usual} bn={bn} days={90} />
              </div>
              <div className="grid content-start gap-2">
                <Tile label={bn ? "সর্বশেষ মডেল-প্রবাহ" : "Latest modelled flow"} value={cur.latest?.value != null ? `${Math.round(cur.latest.value).toLocaleString("en-GB")} m³/s` : "—"} sub={cur.latest ? `${bn ? "তারিখ" : "for"} ${cur.latest.date}` : (bn ? "সাম্প্রতিক মান নেই" : "no recent value stored")} />
                <Tile label={bn ? "স্বাভাবিকের তুলনায়" : "Compared with usual"} value={bn ? st.bn : st.en} sub={cur.usual != null ? `${bn ? "গত ৩০ দিনের গড়" : "30-day average"} ${Math.round(cur.usual).toLocaleString("en-GB")} m³/s` : (bn ? "তুলনার জন্য যথেষ্ট তথ্য নেই" : "not enough days stored to compare")} />
                {cur.forecastPeak && <Tile label={bn ? "আসন্ন সর্বোচ্চ (পূর্বাভাস)" : "Forecast peak"} value={cur.forecastPeak.value != null ? `${Math.round(cur.forecastPeak.value).toLocaleString("en-GB")} m³/s` : "—"} sub={cur.forecastPeak.date} />}
              </div>
            </div>
            <Meaning bn={bn}>{bn ? "রেখা যত ওপরে, মডেলের হিসাবে নদীতে তত বেশি পানি বইছে। ধাপে ধাপে বাড়তে থাকলে সতর্ক থাকার কারণ, কিন্তু এটি নদীর পানিস্তর নয় এবং বিপদসীমার সঙ্গে মেলানো যায় না।" : "The higher the line, the more water the model says is flowing. A steady rise is a reason to stay alert, but this is not the river's water level and cannot be compared with a danger level."}</Meaning>
            <SourceNote kind="modelled" source={cur.source ?? "GloFAS (Copernicus EMS) via Open-Meteo Flood API"} at={cur.fetchedAt} staleAfterH={36} bn={bn}>
              {bn ? "এটি নদীর গ্রিড-ঘরের দৈনিক গড় প্রবাহের কম্পিউটার অনুমান। এর কোনো সরকারি বিপদসীমা নেই।" : "A computer estimate of daily mean flow at a river grid cell. It has no official danger level."}
            </SourceNote>
          </div>
        );
      })()}
    </Status>
  );
}

// ───────────── ERA5 ─────────────
function Era5Tab({ site, bn }: { site: DistrictSite; bn: boolean }) {
  const today = dhakaToday();
  const s = useAsync(`era5-${site.site_id}`, () => rainHistory(site.site_id, "2016-01-01", today));
  return (
    <Status s={s} bn={bn}>
      {s.data && (() => {
        const v = s.data.values;
        if (!v.length) return <p className="text-[13px] text-rk-muted">{bn ? "এই জেলার জন্য অতীতের বৃষ্টির তথ্য সংরক্ষিত নেই।" : "No historical rainfall is stored for this district."}</p>;
        const c = monthlyClimate(v, Number(today.slice(0, 4)));
        const missingMonths = c.months.filter((m) => m.mean == null).map((m) => m.label);
        const lastDays = v.filter((d) => !d.missing).slice(-30);
        const fetchedAt = v[v.length - 1]?.fetched_at ?? null;
        return (
          <div className="space-y-3">
            <div>
              <Question>{bn ? `${site.name} জেলায় এই বছর কি স্বাভাবিকের চেয়ে বেশি বৃষ্টি হয়েছে?` : `Has ${site.name} been wetter or drier than usual this year?`}</Question>
              <ClimateChart months={c.months} unit="mm" caption={`Average monthly rainfall over past years (ERA5): ${site.name}`} currentLabel={bn ? "এই বছরের পূর্ণ মাস" : "This year (complete months only)"} empty={bn ? "মাসওয়ারি হিসাবের মতো যথেষ্ট তথ্য নেই।" : "Not enough data for monthly totals."} />
              {missingMonths.length > 0 && <p className="mt-1 text-[12.5px] font-semibold text-rk-warning">{bn ? `সংরক্ষিত নেই: ${missingMonths.join(", ")} (ডোরাকাটা)। শুকনো মৌসুমের তথ্য এখানে অনুপস্থিত।` : `Not stored: ${missingMonths.join(", ")} (hatched). Dry-season rainfall is missing here.`}</p>}
            </div>
            <div>
              <h3 className="text-[14px] font-bold text-rk-forest">{bn ? "সর্বশেষ ৩০টি সংরক্ষিত দিন" : "Last 30 stored days"}</h3>
              <BarChart bn={bn} bars={lastDays.map((d) => ({ label: d.date.slice(5, 10), value: d.precipitation_mm }))} unit="mm/day" tickEvery={5} empty="—" caption={`Daily rainfall, last 30 stored days, ${site.name}`} />
            </div>
            <Meaning bn={bn}>{bn ? "ধূসর দণ্ড অতীতের বছরগুলোর মাসিক গড়; পূর্ণ মাসে এই বছরের মান আলাদা চিহ্নে দেখানো হয়। এটি অতীতের হিসাব: কী ঘটেছিল তা বোঝায়, কী ঘটবে তা নয়।" : "Bars show the usual monthly rain from past years; this year's complete months are marked separately. It describes what has happened, not what will happen."}</Meaning>
            <SourceNote kind="historical" source={v[0].source} at={fetchedAt} bn={bn}>
              {bn ? `সংরক্ষিত দিন: ${c.daysStored.toLocaleString("en-GB")} (${c.first} থেকে ${c.last})। এটি অতীতের পুনর্বিশ্লেষণ, আজকের আবহাওয়ার পূর্বাভাস নয়, এবং কয়েক দিন পিছিয়ে থাকে।`
                  : `${c.daysStored.toLocaleString("en-GB")} days stored, ${c.first} to ${c.last}. This is a reanalysis of the past, not a weather forecast, and it lags by several days. One point per district, not a rain gauge.`}
            </SourceNote>
          </div>
        );
      })()}
    </Status>
  );
}

// ───────────── Sentinel-1 ─────────────
function SatTab({ site, bn }: { site: DistrictSite; bn: boolean }) {
  const s = useAsync(`sat-${site.district_pcode}`, () => satelliteSeries(site.district_pcode));
  const ev = useAsync("events", () => floodEvents());
  const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
  return (
    <Status s={s} bn={bn}>
      {s.data && (() => {
        const o = s.data.observations;
        if (!o.length) return <p className="text-[13px] text-rk-muted">{bn ? "এই জেলার জন্য স্যাটেলাইট পাস সংরক্ষিত নেই।" : "No satellite passes are stored for this district."}</p>;
        const min = s.data.label_rule.min_observed_share;
        const last = o[o.length - 1];
        const floods = o.filter((p) => p.flooded).length;
        const verdict = (p: typeof last) => (p.flooded ? (bn ? "বন্যার পানি দেখা গেছে" : "Flood water observed") : p.observed_share < min ? (bn ? `জেলার ${pct(p.observed_share)} দেখা গেছে: অপর্যাপ্ত` : `Only ${pct(p.observed_share)} of the district seen: not enough`) : (bn ? "বন্যা দেখা যায়নি" : "No flood observed"));
        return (
          <div className="space-y-3">
            <Question>{bn ? `স্যাটেলাইট কি ${site.name} জেলায় বন্যার পানি দেখেছে?` : `Has a satellite seen flood water in ${site.name}?`}</Question>
            <div className="grid gap-2 sm:grid-cols-3">
              <Tile label={bn ? "সর্বশেষ পাস" : "Latest pass"} value={last.date} sub={verdict(last)} />
              <Tile label={bn ? "মোট পাস" : "Passes stored"} value={o.length.toLocaleString("en-GB")} sub={`${o[0].date} → ${last.date}`} />
              <Tile label={bn ? "বন্যা দেখা গেছে এমন পাস" : "Passes with flood observed"} value={String(floods)} />
            </div>
            <PassTimeline passes={o} startYear={Number(o[0].date.slice(0, 4))} endYear={Number(last.date.slice(0, 4))} caption={`Satellite passes over ${site.name}; red = flood observed`} empty="—" />
            <p className="text-[12px] text-rk-muted">{bn ? "লাল দাগ = বন্যার পানি দেখা গেছে; নীল = দেখা যায়নি।" : "Red ticks: flood water observed. Blue ticks: pass saw no flood."}</p>
            <div className="overflow-x-auto rounded-xl border border-rk-line bg-white">
              <table className="w-full text-[12.5px]">
                <thead className="bg-rk-secondary text-left text-rk-muted"><tr><th className="px-3 py-1.5">{bn ? "তারিখ (UTC)" : "Date (UTC)"}</th><th className="px-3 py-1.5">{bn ? "জেলার কতটা দেখা গেছে" : "District seen"}</th><th className="px-3 py-1.5">{bn ? "বন্যা-পানি" : "Flood water"}</th><th className="px-3 py-1.5">{bn ? "ফল" : "Result"}</th></tr></thead>
                <tbody>{o.slice(-8).reverse().map((p) => <tr key={p.date} className="border-t border-rk-line"><td className="px-3 py-1.5 tabular-nums">{p.date}</td><td className="px-3 py-1.5 tabular-nums">{pct(p.observed_share)}</td><td className="px-3 py-1.5 tabular-nums">{pct(p.flooded_share)}</td><td className="px-3 py-1.5">{verdict(p)}</td></tr>)}</tbody>
              </table>
            </div>
            <Meaning bn={bn}>{bn ? "প্রতিটি দাগ একটি স্যাটেলাইট পাস। লাল দাগ মানে সেদিন বন্যার পানি দেখা গেছে। এটি যা দেখা গেছে তার রেকর্ড; ভবিষ্যতের বন্যার প্রমাণ নয়।" : "Each tick is one satellite pass. A red tick means flood water was seen that day. It records what was seen, not whether a flood will come."}</Meaning>
            <SourceNote kind="observed" source="Copernicus Global Flood Monitoring (Sentinel-1 radar)" at={`${last.date}T00:00:00Z`} staleAfterH={24 * 10} bn={bn}>
              {bn ? "স্যাটেলাইট পর্যবেক্ষণ ভবিষ্যৎ বন্যার পূর্বাভাস নয়। কয়েক দিন পরপর পাস আসে, তাই মাঝের স্বল্পস্থায়ী বন্যা ধরা নাও পড়তে পারে। নিয়ম: জেলার অন্তত ৫০% দেখা গেলে এবং ১০% বা বেশি স্থলে বন্যার পানি থাকলে ‘বন্যা দেখা গেছে’।"
                  : `A satellite observation is not a prediction of future flooding. Passes come every few days, so short floods between passes can be missed. Rule: flood observed when at least ${pct(min)} of the district was seen and ${pct(s.data.label_rule.flooded_share_threshold)} or more of that land showed flood water. District-level, not a single place.`}
            </SourceNote>
            <Status s={ev} bn={bn}>
              {ev.data && (
                <div className="rounded-xl border border-rk-line bg-white p-3">
                  <h3 className="text-[14px] font-bold text-rk-forest">{bn ? "মানচিত্রে আঁকা অতীতের বন্যা (ইউনোস্যাট)" : "Mapped historical flood events (UNOSAT)"}</h3>
                  <ul className="mt-1.5 space-y-1 text-[12.5px]">
                    {ev.data.events.map((e) => <li key={e.event_id} className="flex flex-wrap justify-between gap-2"><span className="text-rk-ink">{e.name}</span><span className="tabular-nums text-rk-muted">{e.start.slice(0, 10)} · {Math.round(e.flooded_area_sqkm).toLocaleString("en-GB")} km²</span></li>)}
                  </ul>
                  <p className="mt-1.5 text-[11.5px] text-rk-muted">{bn ? "ঐতিহাসিক পর্যবেক্ষণ; বর্তমান বন্যা নয়।" : "Historical observations, not current flooding."} {ev.data.attribution}</p>
                </div>
              )}
            </Status>
          </div>
        );
      })()}
    </Status>
  );
}

// ───────────── BWDB / FFWC ─────────────
interface FfwcStation { station_id: string; station: string; river: string; basin: string; years_reported: number[]; location: null | { lat: number; lng: number; quality: string; source: string; district: string } }
const ALIAS: Record<string, string> = { Barishal: "Barisal", Chapainababganj: "Nawabganj", Netrakona: "Netrokona" };

function GaugesTab({ site, bn }: { site: DistrictSite; bn: boolean }) {
  const s = useAsync("ffwc", () => fetch("/data/ffwc/ffwc_stations.json").then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<{ stations: FfwcStation[] }>; }));
  return (
    <Status s={s} bn={bn}>
      {s.data && (() => {
        const all = s.data.stations;
        const located = all.filter((x) => x.location);
        const name = ALIAS[site.name] ?? site.name;
        const here = located.filter((x) => x.location!.district === name);
        return (
          <div className="space-y-3">
            <FfwcLevels bn={bn} district={site.name} />
            <p className="text-[12.5px] text-rk-muted">
              {bn ? "নিচে এফএফডব্লিউসির বার্ষিক বন্যা-প্রতিবেদনে (২০১০–২০২৫) থাকা স্টেশনের তালিকা। কোনো অবস্থানই যাচাইকৃত নিখুঁত নয়।"
                  : "Below is the station list from FFWC's annual flood reports (2010–2025). No station location here is verified as exact."}
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <Tile label={bn ? "তালিকাভুক্ত স্টেশন" : "Stations listed"} value={String(all.length)} />
              <Tile label={bn ? "আনুমানিক অবস্থানসহ" : "With an approximate location"} value={String(located.length)} sub={bn ? "শহর বা জেলা পর্যায়" : "town or district level"} />
              <Tile label={bn ? "অবস্থান নেই" : "No location (not on the map)"} value={String(all.length - located.length)} />
            </div>
            <div className="rounded-xl border border-rk-line bg-white p-3">
              <h3 className="text-[14px] font-bold text-rk-forest">{bn ? `${site.name} জেলার স্টেশন` : `Stations placed in ${site.name}`}</h3>
              {here.length === 0 ? <p className="mt-1 text-[13px] text-rk-muted">{bn ? "এই জেলায় কোনো স্টেশনের অবস্থান পাওয়া যায়নি।" : "No station has a known location in this district."}</p> : (
                <ul className="mt-1.5 space-y-1.5 text-[13px]">
                  {here.map((x) => <li key={x.station_id} className="flex flex-wrap justify-between gap-2"><span><strong className="text-rk-forest">{x.station}</strong> · {x.river}</span><span className="text-rk-muted">{x.location!.quality === "district-centre" ? (bn ? "আনুমানিক: শুধু জেলা জানা" : "approximate: district only") : (bn ? "আনুমানিক: শহর পর্যায়" : "approximate: town-level")} · {x.years_reported.length} {bn ? "বছরের রেকর্ড" : "years reported"}</span></li>)}
                </ul>
              )}
            </div>
            <SourceNote kind="observed" source="FFWC / BWDB annual flood reports (static extract)" bn={bn}>
              {bn ? "সময়ভিত্তিক পরিমাপ নয়: এগুলো বার্ষিক রিপোর্ট থেকে নেওয়া সর্বোচ্চ স্তর। একই নামের ভিন্ন স্টেশন আলাদা রাখা হয়েছে। বিপদসীমা কেবল যাচাই হলে দেখানো হবে।" : "These are annual peak levels from reports, not live readings. Stations with ambiguous names are kept separate. Danger levels are shown only when verified."}
            </SourceNote>
          </div>
        );
      })()}
    </Status>
  );
}

// ───────────── Archive / collection record ─────────────
function DistrictTiles({ site, bn }: { site: DistrictSite; bn: boolean }) {
  const era = useAsync(`era5-${site.site_id}-cov`, () => rainHistory(site.site_id, "2016-01-01", dhakaToday()));
  const sat = useAsync(`sat-${site.district_pcode}-cov`, () => satelliteSeries(site.district_pcode));
  const eraDays = era.data?.values.filter((v) => !v.missing && v.precipitation_mm != null) ?? [];
  const satObs = sat.data?.observations ?? [];
  return (
      <div className={`grid gap-2 sm:grid-cols-2`}>
        <Tile label={bn ? "অতীতের বৃষ্টি (ERA5), এই জেলা" : "Historical rain (ERA5), this district"} value={era.status === "ok" ? `${eraDays.length.toLocaleString("en-GB")} ${bn ? "দিন" : "days"}` : era.status === "error" ? (bn ? "পাওয়া যায়নি" : "unavailable") : "…"} sub={eraDays.length ? `${eraDays[0].date.slice(0, 10)} → ${eraDays[eraDays.length - 1].date.slice(0, 10)}` : undefined} />
        <Tile label={bn ? "স্যাটেলাইট পাস, এই জেলা" : "Satellite passes, this district"} value={sat.status === "ok" ? `${satObs.length.toLocaleString("en-GB")}` : sat.status === "error" ? (bn ? "পাওয়া যায়নি" : "unavailable") : "…"} sub={satObs.length ? `${satObs[0].date} → ${satObs[satObs.length - 1].date}` : undefined} />
      </div>
  );
}

function ArchiveTab({ site, bn }: { site: DistrictSite; bn: boolean }) {
  const runs = useAsync("runs", () => ingestionRuns(25));
  const coverage = useAsync("coverage", archiveCoverage);
  const [showAll, setShowAll] = useState(false);
  return (
    <div className="space-y-3">
      {coverage.status === "ok" && coverage.data && <CoverageList data={coverage.data} bn={bn} />}
      {/* Older servers have no coverage summary: fall back to counting this district's stored days. */}
      {coverage.status === "error" && <DistrictTiles site={site} bn={bn} />}
      <Status s={runs} bn={bn}>
        {runs.data && (
          <div className="overflow-x-auto rounded-xl border border-rk-line bg-white">
            <table className="w-full text-[12.5px]">
              <thead className="bg-rk-secondary text-left text-rk-muted"><tr><th className="px-3 py-1.5">{bn ? "সংগ্রহ" : "Collection"}</th><th className="px-3 py-1.5">{bn ? "অবস্থা" : "Status"}</th><th className="px-3 py-1.5">{bn ? "শেষ হয়েছে" : "Finished"}</th><th className="px-3 py-1.5 text-right">{bn ? "মান লেখা হয়েছে" : "Values written"}</th></tr></thead>
              <tbody>
                {runs.data.length === 0 && <tr><td colSpan={4} className="px-3 py-3 text-rk-muted">{bn ? "কোনো সংগ্রহের রেকর্ড নেই।" : "No collection runs recorded."}</td></tr>}
                {(showAll ? runs.data : runs.data.slice(0, 8)).map((r) => <tr key={r.run_id} className="border-t border-rk-line"><td className="px-3 py-1.5">{r.kind}<div className="text-[11px] text-rk-muted">{r.source}</div></td><td className={`px-3 py-1.5 ${r.status === "completed" || r.status === "ok" ? "" : "font-semibold text-rk-warning"}`}>{r.status}</td><td className="px-3 py-1.5 tabular-nums">{r.finished_at ? dhakaTime(r.finished_at) : "—"}</td><td className="px-3 py-1.5 text-right tabular-nums">{r.values_written ?? "—"}</td></tr>)}
              </tbody>
            </table>
            {runs.data.length > 8 && (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="min-h-11 w-full border-t border-rk-line text-[13px] font-bold text-rk-brand-strong hover:bg-rk-page">
                {showAll ? (bn ? "কম দেখান" : "Show fewer") : (bn ? `সব ${runs.data.length}টি দেখান` : `Show all ${runs.data.length} runs`)}
              </button>
            )}
          </div>
        )}
      </Status>
      <SourceNote kind="archive" source="GET /ingestion/runs (collection log of the live server)" bn={bn}>
        {bn ? "এখানে কেবল সরাসরি সার্ভারের সংগ্রহের লগ দেখানো হয়। GFS পূর্বাভাসের ভিন্টেজ ও FFWC-র দৈনিক আর্কাইভ আলাদা মডিউলে আছে; সেটি প্রোডাকশনে চালু নয় এবং এখনও এপিআই-তে প্রকাশিত নয়, তাই এখানে তার সংখ্যা দেখানো হয়নি।"
            : "Only the live server's collection log is shown here. The GFS forecast-vintage and FFWC daily archive live in a separate module that is not activated in production and is not yet exposed through the API, so no counts for it are shown."}
      </SourceNote>
    </div>
  );
}

const DATASET_BN: Record<string, string> = {
  era5_rain: "অতীতের বৃষ্টি (ERA5)", recent_rain: "সাম্প্রতিক বৃষ্টি (GFS বিশ্লেষণ)", glofas_river: "নদীর প্রবাহ (GloFAS)",
  gfs_forecast: "বৃষ্টির পূর্বাভাস (GFS)", sentinel1: "স্যাটেলাইট বন্যা-পাস (Sentinel-1)",
};

const NOTE_BN: Record<string, string> = {
  era5_rain: "ERA5 কয়েক দিন দেরিতে আসে। শুধু মার্চ থেকে ডিসেম্বর সংগ্রহ হয়েছে, তাই প্রতি জানুয়ারি ও ফেব্রুয়ারি ফাঁক।",
  recent_rain: "সাম্প্রতিক কয়েক দিনের একটি চলমান জানালা, দীর্ঘ রেকর্ড নয়।",
  glofas_river: "নদীর গ্রিড-বিন্দুতে মডেলের অনুমান, গেজের পাঠ নয়।",
  gfs_forecast: "শুধু সর্বশেষ পূর্বাভাস রাখা হয়। আগের পূর্বাভাস বদলে যায়, তাই অতীতের পূর্বাভাসের সঙ্গে বাস্তবের তুলনা করা যায় না।",
  sentinel1: "পাস কয়েক দিন পরপর হয় এবং স্বল্পস্থায়ী বন্যা ধরতে না-ও পারে। যে জেলায় পাস নেই সেখানে পর্যবেক্ষণ হয়নি, শুকনো প্রমাণিত নয়।",
};

/** What each dataset holds and where it has gaps. Gaps are runs of days with nothing stored, never filled in. */
function CoverageList({ data, bn }: { data: ArchiveCoverage; bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const [open, setOpen] = useState<string | null>(null);
  const fmt = (n: number) => n.toLocaleString("en-GB");
  return (
    <ul className="divide-y divide-rk-line rounded-xl border border-rk-line bg-white" aria-label={tr("Archive coverage", "আর্কাইভের আওতা")}>
      {data.datasets.map((d) => {
        const isDaily = d.days_stored !== undefined;
        const gaps = d.gaps ?? [];
        return (
          <li key={d.id} className="px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <h4 className="text-[14.5px] font-extrabold text-rk-forest">{bn ? DATASET_BN[d.id] ?? d.name : d.name}</h4>
              <span className="text-[13px] text-rk-ink">
                {isDaily && (d.days_stored ? `${d.first_date} → ${d.last_date}` : tr("Nothing stored yet", "এখনও কিছু সংরক্ষিত নেই"))}
                {d.id === "gfs_forecast" && (d.latest_fetched_at ? `${tr("latest", "সর্বশেষ")} ${d.latest_fetched_at.slice(0, 16).replace("T", " ")} UTC` : tr("Nothing stored yet", "এখনও কিছু সংরক্ষিত নেই"))}
                {d.id === "sentinel1" && `${d.first_date} → ${d.last_date}`}
              </span>
            </div>
            <p className="mt-0.5 text-[13px] text-rk-muted">
              {isDaily && d.days_stored ? `${fmt(d.days_stored)} ${tr("days stored", "দিনের তথ্য")} · ${d.sites} ${tr("sites", "স্থান")} · ${fmt(d.missing_days ?? 0)} ${tr("days missing inside that range", "দিন ওই সময়ের মধ্যে অনুপস্থিত")}` : ""}
              {d.id === "gfs_forecast" && `${d.sites} ${tr("sites", "স্থান")} · ${tr("only the latest forecast is kept", "শুধু সর্বশেষ পূর্বাভাস রাখা হয়")}`}
              {d.id === "sentinel1" && `${d.districts} ${tr("districts", "জেলা")} · ${fmt(d.passes_days ?? 0)} ${tr("pass days", "পাসের দিন")} · ${d.skipped_scenes} ${tr("scenes skipped", "দৃশ্য বাদ")}`}
            </p>
            <p className="mt-0.5 text-[12.5px] text-rk-muted">{bn ? NOTE_BN[d.id] ?? d.note : d.note}</p>
            {gaps.length > 0 && (
              <>
                <button type="button" onClick={() => setOpen(open === d.id ? null : d.id)} aria-expanded={open === d.id} className="mt-1 min-h-11 text-[13px] font-bold text-rk-brand-strong underline underline-offset-2">
                  {open === d.id ? tr("Hide missing periods", "অনুপস্থিত সময় লুকান") : tr(`Show ${d.gap_count} missing periods`, `${d.gap_count}টি অনুপস্থিত সময় দেখান`)}
                </button>
                {open === d.id && (
                  <ul className="mt-1 grid gap-x-4 text-[12.5px] text-rk-ink sm:grid-cols-2">
                    {gaps.map((g) => <li key={g.from}>{g.from} → {g.to} <span className="text-rk-muted">({g.days} {tr("days", "দিন")})</span></li>)}
                    {(d.gap_count ?? 0) > gaps.length && <li className="text-rk-muted">{tr(`…and ${(d.gap_count ?? 0) - gaps.length} earlier`, `…আরও ${(d.gap_count ?? 0) - gaps.length}টি আগের`)}</li>}
                  </ul>
                )}
              </>
            )}
            {d.id === "sentinel1" && (d.months_without_a_pass?.length ?? 0) > 0 && <p className="mt-1 text-[12.5px] text-rk-ink">{tr("Months with no pass at all: ", "যে মাসে কোনো পাসই নেই: ")}{d.months_without_a_pass!.join(", ")}</p>}
          </li>
        );
      })}
    </ul>
  );
}

// ───────────── Data sources ─────────────
type Src = { id: string; row?: string; en: string; bn: string; kind: Kind; gives: string; givesBn: string; cover: (rows: Row[]) => string; coverBn: (rows: Row[]) => string; limit: string; limitBn: string };
const SOURCES: Src[] = [
  { id: "gfs", row: "gfs", en: "GFS rain forecast", bn: "GFS বৃষ্টির পূর্বাভাস", kind: "forecast", gives: "Hourly rain expected over the coming days.", givesBn: "আগামী কয়েক দিনের ঘণ্টাভিত্তিক বৃষ্টি।", cover: (r) => r.find((x) => x.id === "gfs")?.note ?? "Coverage not reported", coverBn: (r) => r.find((x) => x.id === "gfs")?.note ?? "কভারেজ জানানো হয়নি", limit: "One weather-model point per district. Not a rain gauge and not a flood forecast.", limitBn: "প্রতি জেলায় একটি আবহাওয়া-মডেল বিন্দু। বৃষ্টিমাপক নয়, বন্যার পূর্বাভাসও নয়।" },
  { id: "era5", row: "era5", en: "ERA5 rainfall history", bn: "ERA5 অতীতের বৃষ্টি", kind: "historical", gives: "A rebuilt daily record of past rain, from 2016.", givesBn: "২০১৬ থেকে অতীতের দৈনিক বৃষ্টির পুনর্গঠিত রেকর্ড।", cover: () => "District points; see the archive below for stored days", coverBn: () => "জেলার বিন্দু; সংরক্ষিত দিন নিচের আর্কাইভে", limit: "Lags by several days and is not a forecast. Some months are not stored.", limitBn: "কয়েক দিন পিছিয়ে থাকে, পূর্বাভাস নয়। কিছু মাসের তথ্য সংরক্ষিত নেই।" },
  { id: "glofas", row: "glofas", en: "GloFAS river flow", bn: "GloFAS নদীর প্রবাহ", kind: "modelled", gives: "Modelled daily river flow at nine river points, with a short outlook.", givesBn: "নয়টি নদী-বিন্দুতে মডেল-ভিত্তিক দৈনিক প্রবাহ ও স্বল্পমেয়াদি পূর্বাভাস।", cover: () => "Nine modelled river points, not the whole river network", coverBn: () => "নয়টি মডেল নদী-বিন্দু, পুরো নদী-ব্যবস্থা নয়", limit: "A computer estimate, not a physical gauge reading. No official danger level.", limitBn: "কম্পিউটারের অনুমান, মাপা গেজ-মান নয়। সরকারি বিপদসীমা নেই।" },
  { id: "sat", row: "sat", en: "Sentinel-1 satellite passes", bn: "Sentinel-1 স্যাটেলাইট পাস", kind: "observed", gives: "Whether radar saw flood water in each district.", givesBn: "রাডারে প্রতিটি জেলায় বন্যার পানি দেখা গেছে কি না।", cover: (r) => r.find((x) => x.id === "sat")?.note ?? "Coverage not reported", coverBn: (r) => r.find((x) => x.id === "sat")?.note ?? "কভারেজ জানানো হয়নি", limit: "A pass every few days; short floods can be missed. Not a prediction.", limitBn: "কয়েক দিন পরপর পাস; স্বল্পস্থায়ী বন্যা বাদ পড়তে পারে। পূর্বাভাস নয়।" },
  { id: "ffwc", en: "BWDB / FFWC river gauges", bn: "BWDB / FFWC নদীর গেজ", kind: "observed", gives: "Physical water-level readings by Bangladesh's flood forecasting centre.", givesBn: "বাংলাদেশের বন্যা পূর্বাভাস কেন্দ্রের মাপা পানিস্তর।", cover: () => "About 115 stations in FFWC's public daily table; many have no reading on a given day", coverBn: () => "এফএফডব্লিউসির প্রকাশ্য দৈনিক তালিকার প্রায় ১১৫ স্টেশন; অনেকগুলোর নির্দিষ্ট দিনে মান থাকে না", limit: "A daily table that can be days old, shown with its date. FFWC's real-time API needs registration. Station locations are approximate.", limitBn: "দৈনিক তালিকা, কয়েক দিনের পুরোনো হতে পারে; তারিখসহ দেখানো হয়। রিয়েল-টাইম এপিআই-এ নিবন্ধন লাগে। স্টেশনের অবস্থান আনুমানিক।" },
];

function SourcesTab({ site, bn }: { site: DistrictSite; bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { loadRows().then(setRows); }, []);
  return (
    <div className="space-y-6">
      <div>
        <Question>{tr("Where does each number come from?", "প্রতিটি সংখ্যা কোথা থেকে আসে?")}</Question>
        <p className="mt-1 max-w-3xl text-[14px] text-rk-ink">{tr("Each source below is a separate feed. Rokkha shows what it holds right now, when it last updated, and what it cannot tell you.", "নিচের প্রতিটি আলাদা তথ্যসূত্র। রক্ষা এখন কী আছে, কবে হালনাগাদ হয়েছে এবং কী বলতে পারে না, তা দেখায়।")}</p>
      </div>
      <ul className="divide-y divide-rk-line rounded-2xl border border-rk-line bg-white">
        {SOURCES.map((x) => {
          const r = x.row ? rows?.find((y) => y.id === x.row) : undefined;
          const connected = x.row ? (rows ? !!r && !r.error : null) : false;
          const state = x.id === "ffwc" ? tr("Public daily table: see Rivers > gauges", "প্রকাশ্য দৈনিক তালিকা: নদী > গেজ দেখুন") : !x.row ? tr("Not connected", "যুক্ত নয়") : !rows ? tr("Checking…", "যাচাই হচ্ছে…") : !r || r.error ? tr("Unavailable right now", "এই মুহূর্তে পাওয়া যাচ্ছে না") : !r.at ? tr("Connected, no data stored yet", "যুক্ত, এখনও তথ্য জমা নেই") : isStale(r) ? tr("Connected, outdated", "যুক্ত, পুরনো") : tr("Connected, up to date", "যুক্ত, হালনাগাদ");
          const good = !!x.row && !!r && !r.error && !!r.at && !isStale(r);
          return (
            <li key={x.id} className="grid gap-x-6 gap-y-2 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-[16px] font-extrabold text-rk-forest">{tr(x.en, x.bn)}</h4>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${KIND[x.kind].cls}`}>{bn ? KIND[x.kind].bn : KIND[x.kind].en}</span>
                </div>
                <p className="mt-1 text-[14px] text-rk-ink">{tr(x.gives, x.givesBn)}</p>
                <p className={`mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold ${good ? "text-rk-success" : "text-rk-warning"}`}>
                  <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${good ? "bg-rk-success" : "bg-rk-warning-accent"}`} />
                  {state}
                </p>
                {r?.at && !r.error && <p className="text-[13px] text-rk-muted">{tr("Last update", "সর্বশেষ হালনাগাদ")}: {r.dateOnly ? r.at.slice(0, 10) : dhakaTime(r.at)} ({ago(r.at, bn)})</p>}
              </div>
              <dl className="space-y-1.5 text-[13.5px]">
                <div><dt className="inline font-bold text-rk-forest">{tr("Coverage: ", "কভারেজ: ")}</dt><dd className="inline text-rk-ink">{rows ? (bn ? x.coverBn(rows) : x.cover(rows)) : "…"}</dd></div>
                <div><dt className="inline font-bold text-rk-forest">{tr("Limits: ", "সীমাবদ্ধতা: ")}</dt><dd className="inline text-rk-ink">{tr(x.limit, x.limitBn)}</dd></div>
                {r?.source && <div><dt className="inline font-bold text-rk-forest">{tr("Source: ", "সূত্র: ")}</dt><dd className="inline text-rk-muted">{r.source}</dd></div>}
              </dl>
            </li>
          );
        })}
      </ul>
      <div className="space-y-3">
        <Question>{tr("What has Rokkha collected so far?", "রক্ষা এ পর্যন্ত কী সংগ্রহ করেছে?")}</Question>
        <ArchiveTab site={site} bn={bn} />
      </div>
    </div>
  );
}

// ───────────── Page ─────────────
type Section = "rain" | "rivers" | "sat" | "sources";
const SECTIONS: { id: Section; en: string; bn: string; sub?: { id: Tab; en: string; bn: string }[] }[] = [
  { id: "rain", en: "Rainfall", bn: "বৃষ্টি", sub: [{ id: "gfs", en: "Coming days (forecast)", bn: "আগামী দিন (পূর্বাভাস)" }, { id: "era5", en: "Past years (history)", bn: "অতীতের বছর (ইতিহাস)" }] },
  { id: "rivers", en: "Rivers", bn: "নদী", sub: [{ id: "glofas", en: "Modelled river flow", bn: "মডেল নদী-প্রবাহ" }, { id: "gauges", en: "Gauge stations", bn: "গেজ স্টেশন" }] },
  { id: "sat", en: "Satellite", bn: "স্যাটেলাইট" },
  { id: "sources", en: "Sources", bn: "তথ্যসূত্র" },
];

export function HydroExplorer({ lang }: { lang: Language }) {
  const bn = lang === "bn";
  const tr = (en: string, b: string) => (bn ? b : en);
  const { district, setDistrict } = useScenario();
  const sites = useAsync("district-sites", () => districtSites());
  // ?section=sources (or rivers, sat) opens that tab: other pages link straight to the source table.
  const [section, setSection] = useState<Section>("rain");
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("section");
    if (SECTIONS.some((x) => x.id === asked)) setSection(asked as Section);
  }, []);
  const [subTab, setSubTab] = useState<Record<string, Tab>>({ rain: "gfs", rivers: "glofas" });
  const list = useMemo(() => [...(sites.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [sites.data]);
  const site = list.find((x) => x.district_pcode === district) ?? list.find((x) => x.district_pcode === "BD6091") ?? list[0];
  const sec = SECTIONS.find((x) => x.id === section)!;
  const tab: Tab = sec.sub ? subTab[section] : section === "sat" ? "sat" : "archive";

  return (
    <div className="mx-auto max-w-[1180px] space-y-5 px-4 py-6 md:px-6 md:py-10">
      <header>
        <h1 className="text-[28px] font-extrabold leading-tight text-rk-forest md:text-[36px]">{tr("Rain and rivers", "বৃষ্টি ও নদী")}</h1>
        <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-rk-ink">
          {tr("The water data behind Rokkha: what rain is expected, what the rivers are doing, what satellites have seen, and where each number comes from. Everything here is district-level and none of it is an official warning.",
              "রক্ষার পেছনের পানির তথ্য: কত বৃষ্টি আসছে, নদী কী করছে, স্যাটেলাইট কী দেখেছে এবং প্রতিটি সংখ্যা কোথা থেকে আসে। সবই জেলা-পর্যায়ের এবং কোনোটিই সরকারি সতর্কতা নয়।")}
        </p>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-rk-muted">
          {(["forecast", "modelled", "historical", "observed"] as Kind[]).map((k) => (
            <span key={k} className={`rounded-full px-2.5 py-0.5 font-bold ${KIND[k].cls}`}>{bn ? KIND[k].bn : KIND[k].en}</span>
          ))}
          <span className="self-center">{tr("Every source below carries one of these labels.", "নিচের প্রতিটি সূত্রে এর একটি লেবেল থাকে।")}</span>
        </p>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-rk-line pb-0">
        <div role="tablist" aria-label={tr("Sections", "বিভাগ")} className="-mb-px flex w-full gap-0.5 sm:w-auto sm:gap-1">
          {SECTIONS.map((t) => (
            <button key={t.id} role="tab" aria-selected={section === t.id} id={`rk-tab-${t.id}`} aria-controls="rk-tabpanel" type="button" onClick={() => setSection(t.id)}
              className={`min-h-11 min-w-0 flex-1 border-b-[3px] px-2 text-[14.5px] font-bold transition-colors sm:flex-none sm:px-4 sm:text-[15px] ${section === t.id ? "border-rk-brand text-rk-forest" : "border-transparent text-rk-muted hover:text-rk-forest"}`}>
              {bn ? t.bn : t.en}
            </button>
          ))}
        </div>
        <label className="mb-2 text-[13px] font-semibold text-rk-forest">
          {tr("District", "জেলা")}
          <select
            value={site?.district_pcode ?? ""}
            onChange={(e) => setDistrict(e.target.value || null)}
            disabled={!list.length}
            className="ml-2 min-h-11 rounded-lg border border-rk-line bg-white px-3 text-[14px] font-normal text-rk-ink"
          >
            {list.map((d) => <option key={d.district_pcode} value={d.district_pcode}>{d.name}</option>)}
          </select>
        </label>
      </div>
      {sites.status === "error" && <p className="text-[13px] font-semibold text-rk-danger" role="alert">{tr("The district list could not be loaded.", "জেলার তালিকা লোড করা যায়নি।")}</p>}

      {sec.sub && (
        <div role="group" aria-label={tr("View", "দৃশ্য")} className="flex flex-wrap gap-2">
          {sec.sub.map((x) => (
            <button key={x.id} type="button" aria-pressed={tab === x.id} onClick={() => setSubTab((cur) => ({ ...cur, [section]: x.id }))}
              className={`min-h-10 rounded-full border px-4 text-[13.5px] font-semibold ${tab === x.id ? "border-rk-brand bg-rk-brand text-white" : "border-rk-line bg-white text-rk-ink hover:bg-rk-secondary"}`}>
              {bn ? x.bn : x.en}
            </button>
          ))}
        </div>
      )}

      <div id="rk-tabpanel" role="tabpanel" aria-labelledby={`rk-tab-${section}`} className="min-h-[300px]">
        {!site ? <Status s={sites} bn={bn}><p className="text-[13px] text-rk-muted">{tr("No districts available.", "কোনো জেলা নেই।")}</p></Status> : (
          <>
            {tab === "gfs" && <GfsTab site={site} bn={bn} />}
            {tab === "glofas" && <GlofasTab pcode={site.district_pcode} bn={bn} />}
            {tab === "era5" && <Era5Tab site={site} bn={bn} />}
            {tab === "sat" && <SatTab site={site} bn={bn} />}
            {tab === "gauges" && <GaugesTab site={site} bn={bn} />}
            {section === "sources" && <SourcesTab site={site} bn={bn} />}
          </>
        )}
      </div>
    </div>
  );
}
