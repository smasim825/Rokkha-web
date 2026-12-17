"use client";

// Real GFS rain forecast from the backend (GET /ingestion/rain-forecast/summary): the districts expected to get
// the most rain over the next 72 hours. It is a weather-model forecast at one point per district, not rain-gauge
// readings and not a flood forecast. Missing or old data is said plainly; nothing is filled in.

import React, { useEffect, useState } from "react";
import { API_BASE } from "@/services/common/client";

type Row = { name: string; total_mm: number; hours_covered: number };
type Summary = { hours: number; latest_fetched_at: string | null; count: number; districts: Row[]; source: string };

const STALE_AFTER_H = 36;

export function RainOutlook({ bn }: { bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const [data, setData] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    let cancelled = false;
    const timer = setTimeout(() => ctl.abort(), 25000);
    fetch(`${API_BASE}/ingestion/rain-forecast/summary`, { signal: ctl.signal })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((d) => { if (!cancelled) { setData(d); setFailed(false); } })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => clearTimeout(timer));
    return () => { cancelled = true; clearTimeout(timer); ctl.abort(); };
  }, []);

  const rows = (data?.districts ?? []).filter((d) => typeof d.total_mm === "number").sort((a, b) => b.total_mm - a.total_mm).slice(0, 8);
  const max = rows[0]?.total_mm || 0;
  const hoursOld = data?.latest_fetched_at ? (Date.now() - new Date(data.latest_fetched_at).getTime()) / 3600000 : null;
  const stale = hoursOld !== null && hoursOld > STALE_AFTER_H;
  const age = hoursOld === null ? "" : hoursOld < 1 ? tr("under 1 hour ago", "১ ঘণ্টার কম আগে") : hoursOld < 48 ? tr(`${Math.round(hoursOld)} h ago`, `${Math.round(hoursOld)} ঘণ্টা আগে`) : tr(`${Math.round(hoursOld / 24)} days ago`, `${Math.round(hoursOld / 24)} দিন আগে`);

  return (
    <section aria-labelledby="rk-w-rain" className="rounded-2xl border border-rk-line bg-white p-4 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="rk-w-rain" className="text-[15px] font-bold text-rk-forest">
          {tr("Rain expected in the next 72 hours", "আগামী ৭২ ঘণ্টায় প্রত্যাশিত বৃষ্টি")}
        </h2>
        <span className="rounded-full bg-rk-warning-soft px-2 py-0.5 text-[10px] font-bold text-rk-warning">{tr("Forecast", "পূর্বাভাস")}</span>
      </div>
      <p className="text-[12px] text-rk-muted">
        {tr("Weather-model rain (GFS) at one point per district. It is not a rain-gauge reading and not a flood forecast: rain is one input to flood risk.",
            "আবহাওয়া-মডেলের বৃষ্টি (জিএফএস), প্রতি জেলায় একটি বিন্দুতে। এটি বৃষ্টিমাপক নয়, বন্যার পূর্বাভাসও নয়: বৃষ্টি বন্যা-ঝুঁকির একটি উপাদান।")}
      </p>
      {!data && !failed && <div className="text-[13px] text-rk-muted">{tr("Loading…", "লোড হচ্ছে…")}</div>}
      {failed && !data && <div className="text-[13px] font-semibold text-rk-danger">{tr("The rain forecast could not be loaded right now.", "এই মুহূর্তে বৃষ্টির পূর্বাভাস লোড করা যায়নি।")}</div>}
      {data && rows.length === 0 && <div className="text-[13px] text-rk-muted">{tr("No rain forecast is stored on the server yet.", "সার্ভারে এখনও কোনো বৃষ্টির পূর্বাভাস সংরক্ষিত নেই।")}</div>}
      {rows.length > 0 && max < 0.1 && (
        <p className="text-[13px] font-semibold text-rk-forest">
          {tr("No measurable rain is forecast in any district for the next 72 hours.", "আগামী ৭২ ঘণ্টায় কোনো জেলায় উল্লেখযোগ্য বৃষ্টির পূর্বাভাস নেই।")}
        </p>
      )}
      {rows.length > 0 && max >= 0.1 && (
        <ul className="grid gap-1.5 sm:grid-cols-2">
            {rows.map((r) => (
              <li key={r.name} className="flex items-center gap-2 text-[13px]">
                <span className="w-28 shrink-0 truncate text-rk-forest">{r.name}</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-rk-secondary">
                  <span className="block h-full rounded-full bg-rk-brand" style={{ width: `${max > 0 ? Math.max(4, (r.total_mm / max) * 100) : 0}%` }} />
                </span>
                <span className="w-16 shrink-0 text-right font-semibold tabular-nums text-rk-forest">{r.total_mm.toFixed(1)} mm</span>
              </li>
            ))}
        </ul>
      )}
      {rows.length > 0 && (
          <p className={`text-[11px] ${stale ? "font-semibold text-rk-danger" : "text-rk-muted"}`}>
            {stale ? tr(`Outdated: last updated ${age}. `, `পুরনো: ${age} হালনাগাদ। `) : tr(`Updated ${age}. `, `${age} হালনাগাদ। `)}
            {data?.source}
          </p>
      )}
    </section>
  );
}
