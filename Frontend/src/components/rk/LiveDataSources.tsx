"use client";

// "What data is behind these numbers": every row is read from the live backend right now, with its kind
// (forecast / modelled / observed), its source, when it was last updated, and whether that is too old.
// A source that cannot be reached shows "unavailable", never a made-up value. Sources the live service does
// not serve yet are listed as not connected, so nothing looks more complete than it is.

import React, { useEffect, useState } from "react";
import { API_BASE } from "@/services/common/client";

type Kind = "forecast" | "modelled" | "historical" | "observed";
export type Row = { id: string; en: string; bn: string; kind: Kind; source: string; at: string | null; staleAfterH: number; note?: string; noteBn?: string; error?: boolean; dateOnly?: boolean };

const KIND_LABEL: Record<Kind, { en: string; bn: string; cls: string }> = {
  forecast: { en: "Forecast", bn: "পূর্বাভাস", cls: "bg-rk-warning-soft text-rk-warning" },
  modelled: { en: "Modelled", bn: "মডেল-ভিত্তিক", cls: "bg-rk-secondary text-rk-forest" },
  observed: { en: "Observed", bn: "পর্যবেক্ষণ", cls: "bg-rk-success-soft text-rk-success" },
  historical: { en: "Historical reanalysis", bn: "অতীতের রিঅ্যানালাইসিস", cls: "bg-rk-secondary text-rk-forest" },
};

const NOT_CONNECTED: { en: string; bn: string; kind: Kind; why: string; whyBn: string }[] = [
  { en: "Real-time river gauge API (BWDB / FFWC)", bn: "রিয়েল-টাইম নদীর গেজ এপিআই (বাপাউবো / এফএফডব্লিউসি)", kind: "observed", why: "Needs a registration with FFWC. Their public daily water-level table is shown under Rivers > gauges instead.", whyBn: "এফএফডব্লিউসিতে নিবন্ধন লাগে। এর বদলে তাদের প্রকাশ্য দৈনিক পানিস্তরের তালিকা নদী > গেজ-এ দেখানো হয়।" },
];

async function getJson(path: string): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const res = await fetch(`${API_BASE}${path}`, { signal: ctl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const dayStr = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

export async function loadRows(): Promise<Row[]> {
  const jobs: Promise<Row>[] = [
    getJson("/ingestion/rain-forecast/summary").then((d) => ({
      id: "gfs", en: "Rain forecast, next 72 hours", bn: "আগামী ৭২ ঘণ্টার বৃষ্টির পূর্বাভাস", kind: "forecast" as Kind,
      source: d.source, at: d.latest_fetched_at ?? null, staleAfterH: 36, note: `${d.count} districts`, noteBn: `${d.count}টি জেলা`,
    })),
    getJson(`/ingestion/rain-recent?site_id=district-BD6091&start_date=${dayStr(-7)}&end_date=${dayStr(0)}`).then((d) => {
      const past = (d.values || []).filter((v: any) => !v.is_forecast && !v.missing);
      const last = past[past.length - 1];
      return { id: "rain", en: "Rain in the last days", bn: "গত কয়েক দিনের বৃষ্টি", kind: "modelled" as Kind,
        source: last?.source ?? "GFS analysis via Open-Meteo", at: last?.fetched_at ?? null, staleAfterH: 36,
        note: last ? `latest day ${String(last.date).slice(0, 10)}` : "no recent days returned",
        noteBn: last ? `সর্বশেষ দিন ${String(last.date).slice(0, 10)}` : "সাম্প্রতিক কোনো দিনের তথ্য আসেনি" };
    }),
    getJson(`/ingestion/river?site_id=surma-sunamganj&start_date=${dayStr(-7)}&end_date=${dayStr(0)}`).then((d) => {
      const vals = (d.values || []).filter((v: any) => !v.missing);
      const last = vals[vals.length - 1];
      return { id: "glofas", en: "River flow (discharge), modelled", bn: "নদীর প্রবাহ (মডেল-ভিত্তিক)", kind: "modelled" as Kind,
        source: last?.source ?? "GloFAS via Open-Meteo", at: last?.fetched_at ?? null, staleAfterH: 36,
        note: "A model estimate at a river grid cell, not a gauge reading", noteBn: "নদীর গ্রিড-বিন্দুতে মডেলের অনুমান, গেজের পাঠ নয়" };
    }),
    getJson(`/ingestion/rain?site_id=district-BD6091&start_date=${dayStr(-21)}&end_date=${dayStr(0)}`).then((d) => {
      const days = (d.values || []).filter((v: any) => !v.missing);
      const last = days[days.length - 1];
      return { id: "era5", en: "Historical rainfall (ERA5)", bn: "অতীতের বৃষ্টি (ERA5)", kind: "historical" as Kind,
        source: last?.source ?? "ERA5 reanalysis via Open-Meteo", at: last?.fetched_at ?? null, staleAfterH: 24 * 14,
        note: last ? `latest stored day ${String(last.date).slice(0, 10)}; ERA5 lags by several days` : "no recent days returned",
        noteBn: last ? `সর্বশেষ সংরক্ষিত দিন ${String(last.date).slice(0, 10)}; ERA5 কয়েক দিন পিছিয়ে থাকে` : "সাম্প্রতিক কোনো দিনের তথ্য আসেনি" };
    }),
    getJson("/geospatial/flood/satellite-observations/latest").then((d) => ({
      id: "sat", en: "Satellite flood passes (Sentinel-1)", bn: "স্যাটেলাইটে বন্যা (সেন্টিনেল-১)", kind: "observed" as Kind,
      source: "Copernicus Global Flood Monitoring", at: d.date ? `${d.date}T00:00:00Z` : null, staleAfterH: 24 * 7, dateOnly: true,
      note: `${d.count} of 64 districts seen in the last ${d.max_age_days} days`,
      noteBn: `সর্বশেষ ${d.max_age_days} দিনে ৬৪টির মধ্যে ${d.count}টি জেলায় পাস দেখা গেছে`,
    })),
  ];
  const labels = ["gfs", "rain", "glofas", "era5", "sat"];
  const settled = await Promise.allSettled(jobs);
  return settled.map((s, i) => s.status === "fulfilled" ? s.value
    : { id: labels[i], en: ["Rain forecast", "Recent rain", "River flow", "Historical rainfall (ERA5)", "Satellite flood passes"][i], bn: ["বৃষ্টির পূর্বাভাস", "সাম্প্রতিক বৃষ্টি", "নদীর প্রবাহ", "অতীতের বৃষ্টি (ERA5)", "স্যাটেলাইট বন্যা"][i],
        kind: (["forecast", "modelled", "modelled", "historical", "observed"] as Kind[])[i], source: "", at: null, staleAfterH: 0, error: true });
}

export function ago(iso: string, bn: boolean): string {
  const h = (Date.now() - new Date(iso).getTime()) / 3600000;
  if (h < 1) return bn ? "১ ঘণ্টার কম আগে" : "under 1 hour ago";
  if (h < 48) return bn ? `${Math.round(h)} ঘণ্টা আগে` : `${Math.round(h)} h ago`;
  return bn ? `${Math.round(h / 24)} দিন আগে` : `${Math.round(h / 24)} days ago`;
}

export function LiveDataSources({ bn }: { bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { loadRows().then(setRows); }, []);

  const stateOf = (r: Row) => {
    const stale = !r.error && r.at && r.staleAfterH > 0 && Date.now() - new Date(r.at).getTime() > r.staleAfterH * 3600000;
    if (r.error) return { text: tr("Unavailable", "পাওয়া যাচ্ছে না"), cls: "text-rk-danger font-semibold" };
    if (!r.at) return { text: tr("No data stored", "তথ্য নেই"), cls: "text-rk-warning font-semibold" };
    if (stale) return { text: tr("Outdated", "পুরনো"), cls: "text-rk-danger font-semibold" };
    return { text: tr("Up to date", "হালনাগাদ"), cls: "text-rk-success font-semibold" };
  };
  const when = (r: Row) => (r.at && !r.error && r.dateOnly ? `${r.at.slice(0, 10)} (${ago(r.at, bn)})` : r.at && !r.error ? `${new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(r.at))} (${ago(r.at, bn)})` : "—");

  return (
    <section aria-label={tr("Live data sources", "লাইভ তথ্যসূত্র")} className="rounded-2xl border border-rk-line bg-white p-4 md:p-5">
      <h2 className="text-[15px] font-bold text-rk-forest">{tr("Source health: what the server holds right now", "তথ্যসূত্রের অবস্থা: সার্ভারে এই মুহূর্তে কী আছে")}</h2>
      <p className="mt-1 text-[12px] text-rk-muted">
        {tr("Read live from the server. Forecast = looks ahead. Modelled = a computer estimate of the past or present. Historical reanalysis = a rebuilt record of the past. Observed = seen by a sensor or satellite.",
            "সরাসরি সার্ভার থেকে। পূর্বাভাস = সামনে তাকায়। মডেল-ভিত্তিক = অতীত বা বর্তমানের কম্পিউটার অনুমান। অতীতের রিঅ্যানালাইসিস = অতীতের পুনর্গঠিত রেকর্ড। পর্যবেক্ষণ = সেন্সর বা স্যাটেলাইটে দেখা।")}
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[12.5px]">
          <thead className="bg-rk-secondary text-rk-muted">
            <tr><th className="px-3 py-1.5 font-semibold">{tr("Source", "সূত্র")}</th><th className="px-3 py-1.5 font-semibold">{tr("Type", "ধরন")}</th><th className="px-3 py-1.5 font-semibold">{tr("Status", "অবস্থা")}</th><th className="px-3 py-1.5 font-semibold">{tr("Last update", "সর্বশেষ হালনাগাদ")}</th></tr>
          </thead>
          <tbody>
            {!rows && <tr><td colSpan={4} className="px-3 py-3 text-rk-muted">{tr("Loading…", "লোড হচ্ছে…")}</td></tr>}
            {rows?.map((r) => {
              const st = stateOf(r);
              return (
                <tr key={r.id} className="border-t border-rk-line align-top">
                  <td className="px-3 py-2"><div className="font-semibold text-rk-forest">{tr(r.en, r.bn)}</div>{r.source && <div className="text-[11px] text-rk-muted">{r.source}</div>}{r.note && <div className="text-[11px] text-rk-muted">{bn && r.noteBn ? r.noteBn : r.note}</div>}</td>
                  <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${KIND_LABEL[r.kind].cls}`}>{tr(KIND_LABEL[r.kind].en, KIND_LABEL[r.kind].bn)}</span></td>
                  <td className={`px-3 py-2 ${st.cls}`}>{st.text}</td>
                  <td className="px-3 py-2 tabular-nums text-rk-muted">{when(r)}</td>
                </tr>
              );
            })}
            {NOT_CONNECTED.map((n) => (
              <tr key={n.en} className="border-t border-rk-line align-top">
                <td className="px-3 py-2"><div className="font-semibold text-rk-forest">{tr(n.en, n.bn)}</div><div className="text-[11px] text-rk-muted">{tr(n.why, n.whyBn)}</div></td>
                <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${KIND_LABEL[n.kind].cls}`}>{tr(KIND_LABEL[n.kind].en, KIND_LABEL[n.kind].bn)}</span></td>
                <td className="px-3 py-2 font-semibold text-rk-warning">{tr("Not connected", "যুক্ত নয়")}</td>
                <td className="px-3 py-2 text-rk-muted">—</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function isStale(r: Row): boolean {
  return !r.error && !!r.at && r.staleAfterH > 0 && Date.now() - new Date(r.at).getTime() > r.staleAfterH * 3600000;
}

/** A thin, honest status strip for the home page: the real last-update time of each live source, and how many are up to date. */
export function DataStatusStrip({ bn }: { bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { loadRows().then(setRows); }, []);
  const short: Record<string, [string, string]> = {
    gfs: ["Rainfall forecast", "বৃষ্টির পূর্বাভাস"], rain: ["Recent rain", "সাম্প্রতিক বৃষ্টি"],
    glofas: ["River discharge (modelled)", "নদীর প্রবাহ (মডেল)"], era5: ["Historical rain (ERA5)", "অতীতের বৃষ্টি (ERA5)"], sat: ["Satellite observation", "স্যাটেলাইট পর্যবেক্ষণ"],
  };
  const upToDate = rows ? rows.filter((r) => !r.error && r.at && !isStale(r)).length : 0;
  const kindWord = (k: Kind) => tr(KIND_LABEL[k].en, KIND_LABEL[k].bn);
  return (
    <div aria-label={tr("Live data status", "তথ্যের অবস্থা")} role="region" className="rounded-2xl border border-rk-line bg-rk-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-rk-heading font-extrabold text-rk-forest">{tr("The data behind these numbers", "এই সংখ্যাগুলোর পেছনের তথ্য")}</h2>
        <p className="text-rk-small font-semibold text-rk-muted">
          {rows ? tr(`${upToDate} of ${rows.length} live sources up to date`, `${rows.length}টির মধ্যে ${upToDate}টি তথ্যসূত্র হালনাগাদ`) : tr("Checking data sources…", "তথ্যসূত্র যাচাই হচ্ছে…")}
        </p>
      </div>
      <ul className="mt-3 grid gap-x-8 sm:grid-cols-2">
        {(rows ?? []).map((r) => {
          const bad = r.error || !r.at || isStale(r);
          return (
            <li key={r.id} className="flex items-start gap-2.5 border-t border-rk-line py-2.5 first:border-t-0 sm:[&:nth-child(2)]:border-t-0">
              <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${bad ? "bg-rk-warning-accent" : "bg-rk-success"}`} />
              <div className="min-w-0">
                <p className="text-rk-small font-bold text-rk-forest">{tr(short[r.id][0], short[r.id][1])} <span className="font-semibold text-rk-muted">· {kindWord(r.kind)}</span></p>
                <p className="text-[13px] text-rk-muted">
                  {r.error ? tr("Unavailable right now", "এই মুহূর্তে পাওয়া যাচ্ছে না") : !r.at ? tr("No data stored yet", "এখনও কোনো তথ্য জমা নেই") : isStale(r) ? tr(`Outdated: updated ${ago(r.at, false)}`, `পুরনো: হালনাগাদ ${ago(r.at, true)}`) : tr(`Updated ${ago(r.at, false)}`, `হালনাগাদ ${ago(r.at, true)}`)}
                </p>
              </div>
            </li>
          );
        })}
        {!rows && Array.from({ length: 4 }).map((_, i) => <li key={i} className="py-2.5"><span className="block h-9 animate-pulse rounded-lg bg-rk-secondary" /></li>)}
      </ul>
      <p className="mt-2 text-[12.5px] text-rk-muted">{tr("River water levels come from FFWC's public daily table, shown with its date under Rivers > gauges. FFWC's real-time API is not connected.", "নদীর পানিস্তর এফএফডব্লিউসির প্রকাশ্য দৈনিক তালিকা থেকে, তারিখসহ নদী > গেজ-এ দেখানো হয়। এফএফডব্লিউসির রিয়েল-টাইম এপিআই যুক্ত নয়।")}</p>
    </div>
  );
}
