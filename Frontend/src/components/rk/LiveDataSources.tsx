"use client";

// "What data is behind these numbers": every row is read from the live backend right now, with its kind
// (forecast / modelled / observed), its source, when it was last updated, and whether that is too old.
// A source that cannot be reached shows "unavailable", never a made-up value. Sources the live service does
// not serve yet are listed as not connected, so nothing looks more complete than it is.

import React, { useEffect, useState } from "react";
import { API_BASE } from "@/services/common/client";

type Kind = "forecast" | "modelled" | "observed";
type Row = { id: string; en: string; bn: string; kind: Kind; source: string; at: string | null; staleAfterH: number; note?: string; error?: boolean };

const KIND_LABEL: Record<Kind, { en: string; bn: string; cls: string }> = {
  forecast: { en: "Forecast", bn: "পূর্বাভাস", cls: "bg-rk-warning-soft text-rk-warning" },
  modelled: { en: "Modelled", bn: "মডেল-ভিত্তিক", cls: "bg-rk-secondary text-rk-forest" },
  observed: { en: "Observed", bn: "পর্যবেক্ষণ", cls: "bg-rk-success-soft text-rk-success" },
};

const NOT_CONNECTED: { en: string; bn: string; why: string; whyBn: string }[] = [
  { en: "River water-level gauges (BWDB / FFWC)", bn: "নদীর পানিস্তর (বিডব্লিউডিবি / এফএফডব্লিউসি)", why: "Not connected to the live service yet: station locations are not verified.", whyBn: "এখনও যুক্ত নয়: স্টেশনের অবস্থান যাচাই হয়নি।" },
  { en: "ERA5 historical rainfall", bn: "ERA৫ অতীত বৃষ্টি", why: "Not connected to the live service yet.", whyBn: "এখনও যুক্ত নয়।" },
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

async function loadRows(): Promise<Row[]> {
  const jobs: Promise<Row>[] = [
    getJson("/ingestion/rain-forecast/summary").then((d) => ({
      id: "gfs", en: "Rain forecast, next 72 hours", bn: "আগামী ৭২ ঘণ্টার বৃষ্টির পূর্বাভাস", kind: "forecast" as Kind,
      source: d.source, at: d.latest_fetched_at ?? null, staleAfterH: 36, note: `${d.count} districts`,
    })),
    getJson(`/ingestion/rain-recent?site_id=district-BD6091&start_date=${dayStr(-7)}&end_date=${dayStr(0)}`).then((d) => {
      const past = (d.values || []).filter((v: any) => !v.is_forecast && !v.missing);
      const last = past[past.length - 1];
      return { id: "rain", en: "Rain in the last days", bn: "গত কয়েক দিনের বৃষ্টি", kind: "modelled" as Kind,
        source: last?.source ?? "GFS analysis via Open-Meteo", at: last?.fetched_at ?? null, staleAfterH: 36,
        note: last ? `latest day ${String(last.date).slice(0, 10)}` : "no recent days returned" };
    }),
    getJson(`/ingestion/river?site_id=surma-sunamganj&start_date=${dayStr(-7)}&end_date=${dayStr(0)}`).then((d) => {
      const vals = (d.values || []).filter((v: any) => !v.missing);
      const last = vals[vals.length - 1];
      return { id: "glofas", en: "River flow (discharge), modelled", bn: "নদীর প্রবাহ (মডেল-ভিত্তিক)", kind: "modelled" as Kind,
        source: last?.source ?? "GloFAS via Open-Meteo", at: last?.fetched_at ?? null, staleAfterH: 36,
        note: "A model estimate at a river grid cell, not a gauge reading" };
    }),
    getJson("/geospatial/flood/satellite-observations/latest").then((d) => ({
      id: "sat", en: "Satellite flood passes (Sentinel-1)", bn: "স্যাটেলাইটে বন্যা (সেন্টিনেল-১)", kind: "observed" as Kind,
      source: "Copernicus Global Flood Monitoring", at: d.date ? `${d.date}T00:00:00Z` : null, staleAfterH: 24 * 7,
      note: `${d.count} of 64 districts seen in the last ${d.max_age_days} days`,
    })),
  ];
  const labels = ["gfs", "rain", "glofas", "sat"];
  const settled = await Promise.allSettled(jobs);
  return settled.map((s, i) => s.status === "fulfilled" ? s.value
    : { id: labels[i], en: ["Rain forecast", "Recent rain", "River flow", "Satellite flood passes"][i], bn: ["বৃষ্টির পূর্বাভাস", "সাম্প্রতিক বৃষ্টি", "নদীর প্রবাহ", "স্যাটেলাইট বন্যা"][i],
        kind: (["forecast", "modelled", "modelled", "observed"] as Kind[])[i], source: "", at: null, staleAfterH: 0, error: true });
}

function ago(iso: string, bn: boolean): string {
  const h = (Date.now() - new Date(iso).getTime()) / 3600000;
  if (h < 1) return bn ? "১ ঘণ্টার কম আগে" : "under 1 hour ago";
  if (h < 48) return bn ? `${Math.round(h)} ঘণ্টা আগে` : `${Math.round(h)} h ago`;
  return bn ? `${Math.round(h / 24)} দিন আগে` : `${Math.round(h / 24)} days ago`;
}

export function LiveDataSources({ bn }: { bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { loadRows().then(setRows); }, []);

  return (
    <section aria-label={tr("Live data sources", "লাইভ তথ্যসূত্র")} className="rounded-2xl border border-rk-line bg-white p-4 md:p-5">
      <h2 className="text-[15px] font-bold text-rk-forest">{tr("Data behind these numbers, read live from the server", "এই সংখ্যার পেছনের তথ্য, সরাসরি সার্ভার থেকে")}</h2>
      <p className="mt-1 text-[12px] text-rk-muted">
        {tr("Forecast = looks ahead. Modelled = a computer estimate of the past or present. Observed = seen by a sensor or satellite.",
            "পূর্বাভাস = সামনে তাকায়। মডেল-ভিত্তিক = অতীত বা বর্তমানের কম্পিউটার অনুমান। পর্যবেক্ষণ = সেন্সর বা স্যাটেলাইটে দেখা।")}
      </p>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        {!rows && <div className="text-[13px] text-rk-muted">{tr("Loading…", "লোড হচ্ছে…")}</div>}
        {rows?.map((r) => {
          const stale = !r.error && r.at && r.staleAfterH > 0 && Date.now() - new Date(r.at).getTime() > r.staleAfterH * 3600000;
          const state = r.error ? tr("Unavailable right now", "এই মুহূর্তে পাওয়া যাচ্ছে না") : !r.at ? tr("No data stored on the server yet", "সার্ভারে এখনও কোনো তথ্য নেই")
            : stale ? tr(`Outdated: updated ${ago(r.at, false)}`, `পুরনো: ${ago(r.at, true)} হালনাগাদ`) : tr(`Updated ${ago(r.at, false)}`, `${ago(r.at, true)} হালনাগাদ`);
          return (
            <div key={r.id} className="rounded-xl border border-rk-line p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-rk-forest">{tr(r.en, r.bn)}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${KIND_LABEL[r.kind].cls}`}>{tr(KIND_LABEL[r.kind].en, KIND_LABEL[r.kind].bn)}</span>
              </div>
              <div className={`mt-1 text-[12px] ${r.error || stale ? "font-semibold text-rk-danger" : "text-rk-muted"}`}>{state}</div>
              {r.source && <div className="text-[11px] text-rk-muted">{r.source}</div>}
              {r.note && <div className="text-[11px] text-rk-muted">{r.note}</div>}
            </div>
          );
        })}
        {NOT_CONNECTED.map((n) => (
          <div key={n.en} className="rounded-xl border border-dashed border-rk-line p-3">
            <div className="text-[13px] font-semibold text-rk-forest">{tr(n.en, n.bn)}</div>
            <div className="mt-1 text-[12px] text-rk-muted">{tr(n.why, n.whyBn)}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
