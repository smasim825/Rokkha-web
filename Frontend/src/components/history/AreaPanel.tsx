// Flood history: district-level panel — nearby gauges + narrative excerpts for a clicked district (History mode, Phase 2).
import { getRecords, getStations, peakFor, pdfUrlFor, statusFor, STATUS_COLOR, FFWC_CREDIT } from "@/lib/ffwc/data";
import { nearbyStations, loadNarratives, type Narrative } from "@/lib/ffwc/chat";
import { useEffect, useState } from "react";
import type { LngLat } from "@/lib/geo";

function excerptsFor(narratives: Narrative[], districtName: string, stationNames: string[], riverNames: string[]): Narrative[] {
  const needles = [districtName, ...stationNames, ...riverNames].map((s) => s.toLowerCase());
  return narratives
    .filter((n) => needles.some((w) => n.text.toLowerCase().includes(w)))
    .slice(0, 3);
}

const toBn = (v: number | string) => String(v).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[+d]);

export function AreaPanel({
  districtName,
  point,
  year,
  bn,
  onClose,
  onOpenChat,
}: {
  districtName: string;
  point: LngLat;
  year: number;
  bn: boolean;
  onClose: () => void;
  onOpenChat: () => void;
}) {
  const [narratives, setNarratives] = useState<Narrative[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    loadNarratives()
      .then(setNarratives)
      .catch(() => setFailed(true));
  }, []);

  const nearby = nearbyStations(point, 40);
  const recs = getRecords().filter((r) => r.year === year && r.danger_level_m != null);
  const dlStations = nearby.filter((x) => recs.some((r) => r.station_id === x.station.station_id));
  const crossed = dlStations.filter((x) => {
    const { status } = statusFor(x.station.station_id, year);
    return status === "above" || status === "above1";
  });

  const excerpts = narratives
    ? excerptsFor(narratives, districtName, nearby.map((x) => x.station.station), nearby.map((x) => x.station.river))
    : [];

  return (
    <div className="absolute bottom-3 right-3 z-20 w-[320px] max-w-[88vw] max-h-[70vh] overflow-y-auto rounded-2xl border border-rk-line bg-white p-3.5 shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[15px] font-bold text-rk-forest">{districtName}</div>
        </div>
        <button type="button" onClick={onClose} aria-label={bn ? "বন্ধ করুন" : "Close"} className="rounded-full p-1 text-rk-muted hover:bg-rk-secondary">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </div>

      {dlStations.length > 0 ? (
        <div className="mt-1.5 text-[13px] font-semibold text-rk-forest">
          {bn ? toBn(crossed.length) : crossed.length} {bn ? "/" : "of"} {bn ? toBn(dlStations.length) : dlStations.length} {bn ? `টি গেজ ${year} সালে বিপদসীমা অতিক্রম করেছে` : `gauges crossed danger level in ${year}`}
        </div>
      ) : (
        <div className="mt-1.5 text-[13px] text-rk-muted">{bn ? "কাছাকাছি কোনো বিপদসীমা-যুক্ত গেজ নেই।" : "No nearby gauge has a danger level on record."}</div>
      )}

      {nearby.length === 0 && <div className="mt-2 text-[12px] text-rk-muted">{bn ? "৪০ কি.মি.-এর মধ্যে কোনো গেজ স্টেশন নেই।" : "No gauge stations within 40 km."}</div>}

      {nearby.slice(0, 6).map(({ station, km }) => {
        const { status } = statusFor(station.station_id, year);
        const peak = peakFor(station.station_id, year);
        return (
          <div key={station.station_id} className="mt-1.5 flex items-center gap-2 text-[12px]">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full border border-rk-forest/60" style={{ background: status === "nopeak" ? "transparent" : STATUS_COLOR[status] }} />
            <span className="font-semibold text-rk-forest">{station.station}</span>
            <span className="text-rk-muted">({station.river}, {km.toFixed(0)} km)</span>
            {peak?.peak_wl_m != null && <span className="ml-auto text-rk-muted">{peak.peak_wl_m.toFixed(2)} m</span>}
          </div>
        );
      })}

      <div className="mt-3 border-t border-rk-line pt-2.5">
        <div className="mb-1 text-[12px] font-semibold text-rk-forest">{bn ? "প্রতিবেদনের অংশ" : "From the reports"}</div>
        {failed ? (
          <div className="text-[12px] text-rk-muted">{bn ? "প্রতিবেদনগুলো লোড হয়নি। পরে আবার চেষ্টা করুন।" : "The reports did not load. Try again later."}</div>
        ) : !narratives ? (
          <div className="text-[12px] text-rk-muted">{bn ? "লোড হচ্ছে…" : "Loading…"}</div>
        ) : excerpts.length === 0 ? (
          <div className="text-[12px] text-rk-muted">{bn ? `${year} সালের প্রতিবেদনে এই জায়গার কোনো বিবরণ নেই। অন্য বছর বেছে নিন বা নিচে প্রশ্ন করুন।` : `The ${year} report has no passage about this place. Pick another year or ask below.`}</div>
        ) : (
          excerpts.map((n) => {
            const url = pdfUrlFor(n.year, n.pdf_page);
            return (
              <div key={n.id} className="mt-1.5 text-[12px]">
                <p className="text-rk-muted">{n.text.length > 280 ? n.text.slice(0, 277) + "…" : n.text}</p>
                <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-rk-secondary px-1.5 py-0.5 text-[10px] font-semibold text-rk-muted">
                  FFWC {n.year} · p.{n.pdf_page}
                  {n.draft ? ` · ${bn ? "খসড়া" : "draft"}` : ""}
                  {url && <a href={url} target="_blank" rel="noreferrer" className="underline">{bn ? "পিডিএফ" : "PDF"}</a>}
                </span>
              </div>
            );
          })
        )}
      </div>

      <button type="button" onClick={onOpenChat} className="mt-3 w-full rounded-xl bg-rk-brand px-3 py-2 text-[13px] font-semibold text-white hover:opacity-90">
        {bn ? "এই জায়গা নিয়ে প্রশ্ন করুন" : "Ask about this place"}
      </button>
      <div className="mt-2 text-[10px] text-rk-muted/80">{FFWC_CREDIT}</div>
    </div>
  );
}
