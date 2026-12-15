"use client";

// Rain, rivers and satellite: every tab reads real data the backend already serves and says what KIND of data it is
// (forecast / modelled / historical reanalysis / observed), its source, when it was last updated, and what it cannot tell you.
// A value that is missing is shown as missing, never as zero. Nothing here is a flood warning.

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Language } from "../../lib/translations";
import { useScenario } from "@/state/scenario";
import { dhakaToday } from "@/lib/dates";
import {
  districtSites, floodEvents, ingestionRuns, rainForecast, rainHistory, satelliteSeries,
  type DailyRain, type DistrictSite, type HourlyRain,
} from "../../services/hydroData";
import { loadStations, STATION_STATUS, type Station } from "../map/riverStations";
import { Hydrograph } from "../map/Hydrograph";
import { BarChart, ClimateChart, PassTimeline } from "../rk/MiniCharts";
import { monthlyClimate } from "@/lib/climate";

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
            <div className="grid gap-2 sm:grid-cols-3">
              <Tile label={bn ? "পরের ২৪ ঘণ্টা" : "Next 24 hours"} value={fmt(w24)} sub={sub(w24, 24)} />
              <Tile label={bn ? "পরের ৪৮ ঘণ্টা" : "Next 48 hours"} value={fmt(w48)} sub={sub(w48, 48)} />
              <Tile label={bn ? "পরের ৭২ ঘণ্টা" : "Next 72 hours"} value={fmt(w72)} sub={sub(w72, 72)} />
            </div>
            {dry && <p className="text-[14px] font-semibold text-rk-forest">{bn ? `${site.name} জেলায় আগামী ৭২ ঘণ্টায় উল্লেখযোগ্য বৃষ্টির পূর্বাভাস নেই।` : `No measurable rain is forecast for ${site.name} in the next 72 hours.`}</p>}
            <BarChart
              bars={f.values.map((v: HourlyRain) => ({ label: dhakaHourLabel(v.valid_time), value: v.missing ? null : v.precipitation_mm }))}
              unit="mm/h" tickEvery={12} empty={bn ? "এই জেলার জন্য ঘণ্টাভিত্তিক বৃষ্টির মান নেই।" : "No hourly rain values are stored for this district."}
              caption={`Hourly forecast rain for ${site.name}, ${f.values.length} hours`}
            />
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
              <h3 className="text-[14px] font-bold text-rk-forest">{bn ? "মাসওয়ারি বৃষ্টি: গড় বনাম এই বছর" : "Monthly rainfall: past-year average vs this year"}</h3>
              <ClimateChart months={c.months} unit="mm" caption={`Average monthly rainfall over past years (ERA5): ${site.name}`} currentLabel={bn ? "এই বছরের পূর্ণ মাস" : "This year (complete months only)"} empty={bn ? "মাসওয়ারি হিসাবের মতো যথেষ্ট তথ্য নেই।" : "Not enough data for monthly totals."} />
              {missingMonths.length > 0 && <p className="mt-1 text-[12.5px] font-semibold text-rk-warning">{bn ? `সংরক্ষিত নেই: ${missingMonths.join(", ")} (ডোরাকাটা)। শুকনো মৌসুমের তথ্য এখানে অনুপস্থিত।` : `Not stored: ${missingMonths.join(", ")} (hatched). Dry-season rainfall is missing here.`}</p>}
            </div>
            <div>
              <h3 className="text-[14px] font-bold text-rk-forest">{bn ? "সর্বশেষ ৩০টি সংরক্ষিত দিন" : "Last 30 stored days"}</h3>
              <BarChart bars={lastDays.map((d) => ({ label: d.date.slice(5, 10), value: d.precipitation_mm }))} unit="mm/day" tickEvery={5} empty="—" caption={`Daily rainfall, last 30 stored days, ${site.name}`} />
            </div>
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
            <div className="rounded-xl border border-rk-warning-accent/50 bg-rk-warning-soft p-3 text-[13px] text-rk-forest">
              {bn ? "এই পরিষেবায় এখনও কোনো গেজের সর্বশেষ পানিস্তর পাওয়া যায় না। নিচে এফএফডব্লিউসির বার্ষিক বন্যা-প্রতিবেদনে (২০১০–২০২৫) থাকা স্টেশনের তালিকা। কোনো অবস্থানই যাচাইকৃত নিখুঁত নয়।"
                  : "Current water levels from BWDB/FFWC gauges are not available through the live service yet. This is the station list from FFWC's annual flood reports (2010–2025). No station location here is verified as exact."}
            </div>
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
function ArchiveTab({ site, bn }: { site: DistrictSite; bn: boolean }) {
  const runs = useAsync("runs", () => ingestionRuns(25));
  const era = useAsync(`era5-${site.site_id}-cov`, () => rainHistory(site.site_id, "2016-01-01", dhakaToday()));
  const sat = useAsync(`sat-${site.district_pcode}-cov`, () => satelliteSeries(site.district_pcode));
  const eraDays = era.data?.values.filter((v) => !v.missing && v.precipitation_mm != null) ?? [];
  const satObs = sat.data?.observations ?? [];
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Tile label={bn ? "অতীতের বৃষ্টি (ERA5), এই জেলা" : "Historical rain (ERA5), this district"} value={era.status === "ok" ? `${eraDays.length.toLocaleString("en-GB")} ${bn ? "দিন" : "days"}` : era.status === "error" ? (bn ? "পাওয়া যায়নি" : "unavailable") : "…"} sub={eraDays.length ? `${eraDays[0].date.slice(0, 10)} → ${eraDays[eraDays.length - 1].date.slice(0, 10)}` : undefined} />
        <Tile label={bn ? "স্যাটেলাইট পাস, এই জেলা" : "Satellite passes, this district"} value={sat.status === "ok" ? `${satObs.length.toLocaleString("en-GB")}` : sat.status === "error" ? (bn ? "পাওয়া যায়নি" : "unavailable") : "…"} sub={satObs.length ? `${satObs[0].date} → ${satObs[satObs.length - 1].date}` : undefined} />
      </div>
      <Status s={runs} bn={bn}>
        {runs.data && (
          <div className="overflow-x-auto rounded-xl border border-rk-line bg-white">
            <table className="w-full text-[12.5px]">
              <thead className="bg-rk-secondary text-left text-rk-muted"><tr><th className="px-3 py-1.5">{bn ? "সংগ্রহ" : "Collection"}</th><th className="px-3 py-1.5">{bn ? "অবস্থা" : "Status"}</th><th className="px-3 py-1.5">{bn ? "শেষ হয়েছে" : "Finished"}</th><th className="px-3 py-1.5 text-right">{bn ? "মান লেখা হয়েছে" : "Values written"}</th></tr></thead>
              <tbody>
                {runs.data.length === 0 && <tr><td colSpan={4} className="px-3 py-3 text-rk-muted">{bn ? "কোনো সংগ্রহের রেকর্ড নেই।" : "No collection runs recorded."}</td></tr>}
                {runs.data.map((r) => <tr key={r.run_id} className="border-t border-rk-line"><td className="px-3 py-1.5">{r.kind}<div className="text-[11px] text-rk-muted">{r.source}</div></td><td className={`px-3 py-1.5 ${r.status === "completed" || r.status === "ok" ? "" : "font-semibold text-rk-warning"}`}>{r.status}</td><td className="px-3 py-1.5 tabular-nums">{r.finished_at ? dhakaTime(r.finished_at) : "—"}</td><td className="px-3 py-1.5 text-right tabular-nums">{r.values_written ?? "—"}</td></tr>)}
              </tbody>
            </table>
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

// ───────────── Page ─────────────
const TABS: { id: Tab; en: string; bn: string }[] = [
  { id: "gfs", en: "Rain forecast (GFS)", bn: "বৃষ্টির পূর্বাভাস (GFS)" },
  { id: "glofas", en: "River flow (GloFAS)", bn: "নদীর প্রবাহ (GloFAS)" },
  { id: "era5", en: "Past rain (ERA5)", bn: "অতীতের বৃষ্টি (ERA5)" },
  { id: "sat", en: "Satellite (Sentinel-1)", bn: "স্যাটেলাইট (Sentinel-1)" },
  { id: "gauges", en: "Gauges (BWDB/FFWC)", bn: "গেজ (BWDB/FFWC)" },
  { id: "archive", en: "Archive", bn: "আর্কাইভ" },
];

export function HydroExplorer({ lang }: { lang: Language }) {
  const bn = lang === "bn";
  const tr = (en: string, b: string) => (bn ? b : en);
  const { district, setDistrict } = useScenario();
  const sites = useAsync("district-sites", () => districtSites());
  const [tab, setTab] = useState<Tab>("gfs");
  const list = useMemo(() => [...(sites.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [sites.data]);
  const site = list.find((x) => x.district_pcode === district) ?? list.find((x) => x.district_pcode === "BD6091") ?? list[0];

  return (
    <div className="mx-auto max-w-[1180px] space-y-4 px-4 py-5 md:px-6 md:py-8">
      <header>
        <p className="rk-eyebrow font-mono text-[12px] font-semibold uppercase tracking-[0.14em]">{tr("Rain, rivers and satellite", "বৃষ্টি, নদী ও স্যাটেলাইট")}</p>
        <h1 className="mt-1 text-[26px] font-extrabold leading-tight text-rk-forest md:text-[34px]">{tr("What the data says about your district", "আপনার জেলা নিয়ে তথ্য কী বলছে")}</h1>
        <p className="mt-2 max-w-3xl text-[14.5px] text-rk-ink">
          {tr("Every number here is read from Rokkha's server. Each source is marked as a forecast (looks ahead), modelled (a computer estimate), historical reanalysis (a rebuilt record of the past) or observed (seen by a satellite or instrument). District-level only: nothing here is a village-level measurement or an official warning.",
              "এখানের প্রতিটি সংখ্যা রক্ষার সার্ভার থেকে নেওয়া। প্রতিটি সূত্র চিহ্নিত: পূর্বাভাস (সামনে তাকায়), মডেল-ভিত্তিক (কম্পিউটার অনুমান), অতীতের রিঅ্যানালাইসিস (অতীতের পুনর্গঠিত রেকর্ড) বা পর্যবেক্ষণ (স্যাটেলাইট বা যন্ত্রে দেখা)। শুধু জেলা পর্যায়ের; গ্রামভিত্তিক মাপ বা সরকারি সতর্কতা নয়।")}
        </p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[13px] font-semibold text-rk-forest">
          {tr("District", "জেলা")}
          <select
            value={site?.district_pcode ?? ""}
            onChange={(e) => setDistrict(e.target.value || null)}
            disabled={!list.length}
            className="ml-2 min-h-10 rounded-lg border border-rk-line bg-white px-3 text-[14px] font-normal text-rk-ink"
          >
            {list.map((d) => <option key={d.district_pcode} value={d.district_pcode}>{d.name}</option>)}
          </select>
        </label>
        {sites.status === "error" && <span className="text-[13px] font-semibold text-rk-danger" role="alert">{tr("The district list could not be loaded.", "জেলার তালিকা লোড করা যায়নি।")}</span>}
      </div>

      <div role="tablist" aria-label={tr("Data sources", "তথ্যসূত্র")} className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} id={`rk-tab-${t.id}`} aria-controls="rk-tabpanel" type="button" onClick={() => setTab(t.id)}
            className={`min-h-10 shrink-0 rounded-full border px-3.5 text-[13px] font-semibold ${tab === t.id ? "border-rk-brand bg-rk-brand text-white" : "border-rk-line bg-white text-rk-ink hover:bg-rk-secondary"}`}>
            {bn ? t.bn : t.en}
          </button>
        ))}
      </div>

      <div id="rk-tabpanel" role="tabpanel" aria-labelledby={`rk-tab-${tab}`} className="min-h-[300px]">
        {!site ? <Status s={sites} bn={bn}><p className="text-[13px] text-rk-muted">{tr("No districts available.", "কোনো জেলা নেই।")}</p></Status> : (
          <>
            {tab === "gfs" && <GfsTab site={site} bn={bn} />}
            {tab === "glofas" && <GlofasTab pcode={site.district_pcode} bn={bn} />}
            {tab === "era5" && <Era5Tab site={site} bn={bn} />}
            {tab === "sat" && <SatTab site={site} bn={bn} />}
            {tab === "gauges" && <GaugesTab site={site} bn={bn} />}
            {tab === "archive" && <ArchiveTab site={site} bn={bn} />}
          </>
        )}
      </div>
    </div>
  );
}
