"use client";

// Official FFWC water levels, with FFWC's own station forecast when it publishes one. Never mixed with Rokkha's model.
import React, { useEffect, useState } from "react";
import { getGaugeLevels, type GaugeLevels, type GaugeStation } from "@/services/official";

// District spellings that differ between Rokkha's boundaries and FFWC's annual-report station list.
const ALIAS: Record<string, string> = { Barishal: "Barisal", Chapainababganj: "Nawabganj", Netrakona: "Netrokona" };
const key = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

async function stationsIn(district: string): Promise<Set<string>> {
  const res = await fetch("/data/ffwc/ffwc_stations.json");
  if (!res.ok) throw new Error(String(res.status));
  const d = (await res.json()) as { stations: { station: string; location: null | { district: string } }[] };
  const name = ALIAS[district] ?? district;
  return new Set(d.stations.filter((s) => s.location?.district === name).map((s) => key(s.station)));
}

export function FfwcLevels({ bn, district, compact = false }: { bn: boolean; district: string; compact?: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const [data, setData] = useState<GaugeLevels | null>(null);
  const [here, setHere] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let alive = true;
    getGaugeLevels().then((d) => alive && setData(d)).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    let alive = true;
    stationsIn(district).then((s) => alive && setHere(s)).catch(() => alive && setHere(new Set()));
    return () => { alive = false; };
  }, [district]);

  const date = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const num = (v: number) => v.toLocaleString(bn ? "bn-BD" : "en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const box = "rounded-xl border border-rk-line bg-white p-3";

  if (failed || data?.status === "unavailable" || data?.status === "disabled")
    return <p className={`${box} text-[13px] text-rk-muted ${compact ? "mt-3" : ""}`} data-testid="ffwc-levels">{tr("FFWC river levels could not be loaded right now. This does not mean rivers are low.", "এফএফডব্লিউসির নদীর পানির উচ্চতা এখন আনা যায়নি। এর মানে এই নয় যে নদীতে পানি কম।")}</p>;
  if (!data) return <p className={`${box} text-[13px] text-rk-muted ${compact ? "mt-3" : ""}`}>{tr("Loading FFWC river levels…", "এফএফডব্লিউসির পানির উচ্চতা আনা হচ্ছে…")}</p>;

  const local = data.stations.filter((s) => here.has(key(s.station)));
  const readable = data.stations.filter((s) => s.latest);
  const shown = compact ? local.slice(0, 3) : all ? readable : local;

  const row = (s: GaugeStation) => (
    <li key={`${s.river}-${s.station}`} className="border-t border-rk-line py-2 first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span><strong className="text-rk-forest">{s.station}</strong> <span className="text-rk-muted">· {s.river}</span></span>
        {s.latest
          ? <span className="font-bold tabular-nums text-rk-forest">{num(s.latest.level_m)} {tr("m", "মি")}</span>
          : <span className="text-rk-muted">{tr("No reading published", "মান প্রকাশিত হয়নি")}</span>}
      </div>
      <div className="mt-0.5 text-[12px] text-rk-muted">
        {tr(`Danger level ${num(s.danger_level_m)} m`, `বিপদসীমা ${num(s.danger_level_m)} মি`)}
        {s.below_danger_m != null && ` · ${s.below_danger_m >= 0 ? tr(`${num(s.below_danger_m)} m below it`, `এর ${num(s.below_danger_m)} মি নিচে`) : tr(`${num(-s.below_danger_m)} m above it`, `এর ${num(-s.below_danger_m)} মি ওপরে`)}`}
        {s.latest && ` · ${tr(`measured ${date(s.latest.date)}`, `${date(s.latest.date)} মাপা`)}`}
        {s.reading_status === "stale" && <span className="ml-1 rounded-full bg-rk-warning-soft px-1.5 py-px font-bold text-rk-forest">{tr("old reading", "পুরোনো মান")}</span>}
      </div>
      {s.forecast.length > 0 && (
        <div className="mt-1 text-[12px] text-rk-ink">
          {tr("FFWC forecast: ", "এফএফডব্লিউসির পূর্বাভাস: ")}
          {s.forecast.slice(0, compact ? 2 : 5).map((p) => `${date(p.date)} ${p.level_m == null ? "–" : num(p.level_m)}`).join("  ·  ")}
        </div>
      )}
    </li>
  );

  return (
    <div className={`${box} ${compact ? "mt-3" : ""} text-[13px]`} data-testid="ffwc-levels">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[14px] font-bold text-rk-forest">{compact ? tr("River levels here (FFWC, official)", "এখানকার নদীর পানি (এফএফডব্লিউসি, সরকারি)") : all ? tr("Stations with a reading", "যেসব স্টেশনে মান আছে") : tr(`River levels in ${district}`, `${district} জেলার নদীর পানি`)}</h3>
        {!compact && <button type="button" onClick={() => setAll(!all)} className="min-h-9 text-[12.5px] font-semibold text-rk-brand-strong underline underline-offset-4">{all ? tr("Only this district", "শুধু এই জেলা") : tr(`All ${readable.length} stations with a reading`, `মান আছে এমন সব স্টেশন (${readable.length.toLocaleString("bn-BD")})`)}</button>}
      </div>
      {data.status === "stale" && data.table_date && (
        <p className="mt-2 rounded-lg bg-rk-warning-soft px-2.5 py-1.5 text-[12.5px] text-rk-forest">{tr(`Not live: FFWC last updated its table on ${date(data.table_date)}.`, `সরাসরি নয়: এফএফডব্লিউসি তাদের তালিকা শেষ হালনাগাদ করেছে ${date(data.table_date)}।`)}</p>
      )}
      {data.served_from_cache && <p className="mt-2 text-[12px] text-rk-muted">{tr("FFWC could not be reached just now. Showing the last copy Rokkha received.", "এখন এফএফডব্লিউসির সঙ্গে যোগাযোগ হয়নি। রক্ষার পাওয়া শেষ কপি দেখানো হচ্ছে।")}</p>}
      {shown.length > 0 ? <ul className="mt-1">{shown.map(row)}</ul> : <p className="mt-2 text-rk-muted">{tr("No FFWC station is matched to this district.", "এই জেলার সঙ্গে কোনো এফএফডব্লিউসি স্টেশন মেলানো নেই।")}</p>}
      {data.forecast_status !== "published" && (
        <p className="mt-2 text-[12px] text-rk-muted">{data.forecast_status === "unavailable" ? tr("FFWC's station forecast could not be read right now.", "এফএফডব্লিউসির স্টেশন-পূর্বাভাস এখন পড়া যায়নি।") : tr("FFWC is not publishing station forecasts at the moment. It usually does in the monsoon.", "এফএফডব্লিউসি এখন স্টেশন-পূর্বাভাস প্রকাশ করছে না। সাধারণত বর্ষায় করে।")}</p>
      )}
      <p className="mt-2 text-[11.5px] leading-snug text-rk-muted">{tr(`Source: Flood Forecasting and Warning Centre, BWDB. ${data.counts.with_reading} of ${data.counts.stations} stations have a reading. Metres above mean sea level. Official data, separate from Rokkha's model.`, `উৎস: বন্যা পূর্বাভাস ও সতর্কীকরণ কেন্দ্র, বাপাউবো। ${data.counts.stations.toLocaleString("bn-BD")}টির মধ্যে ${data.counts.with_reading.toLocaleString("bn-BD")}টি স্টেশনে মান আছে। গড় সমুদ্রপৃষ্ঠ থেকে মিটারে। সরকারি তথ্য, রক্ষার মডেল থেকে আলাদা।`)}</p>
    </div>
  );
}
