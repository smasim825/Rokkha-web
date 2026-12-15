// Flood history: FFWC station browser for the map. Phase 1 — toggle, year select, map markers, station detail panel.
import { FFWC_CREDIT, getStations, peaksForStation, pdfUrlFor, recordFor, STATUS_COLOR, statusFor, statusLabel, statusText, type FfwcStatus } from "@/lib/ffwc/data";

export const FFWC_YEARS = Array.from({ length: 16 }, (_, i) => 2010 + i); // 2010..2025
export const FFWC_DEFAULT_YEAR = 2024;

/** GeoJSON FeatureCollection of located stations, with this year's status baked into properties for styling. */
export function buildFfwcFeatureCollection(year: number) {
  const features = getStations()
    .filter((s) => s.location)
    .map((s) => {
      const { status } = statusFor(s.station_id, year);
      return {
        type: "Feature" as const,
        id: s.station_id,
        geometry: { type: "Point" as const, coordinates: [s.location!.lng, s.location!.lat] },
        properties: { id: s.station_id, name: s.station, river: s.river, status, color: STATUS_COLOR[status], location_quality: s.location!.quality },
      };
    });
  return { type: "FeatureCollection" as const, features };
}

export function FfwcLegend({ bn }: { bn: boolean }) {
  const rows: [FfwcStatus, boolean][] = [["above1", false], ["above", false], ["below50", false], ["below", false], ["nodl", false], ["nopeak", true]];
  return (
    <div className="rounded-xl border border-rk-line bg-white/95 px-3 py-2.5 text-[12px] shadow-sm">
      <div className="mb-1.5 font-semibold text-rk-forest">{bn ? "বিপদসীমার তুলনায়" : "Vs. danger level"}</div>
      <div className="flex flex-col gap-1">
        {rows.map(([status, hollow]) => (
          <div key={status} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-rk-forest/60"
              style={{ background: hollow ? "transparent" : STATUS_COLOR[status] }}
            />
            <span className="text-rk-muted">{statusLabel(status, bn)}</span>
          </div>
        ))}
      </div>
      <div className="mt-1.5 max-w-[190px] text-[11px] leading-snug text-rk-muted">
        {bn ? "অবস্থান আনুমানিক (শহর বা জেলা পর্যায়)। সঠিক স্থানাঙ্ক প্রকাশিত নয়।" : "Locations are approximate (town or district level). Exact coordinates are not published."}
      </div>
    </div>
  );
}

export function FfwcYearSelect({ year, onChange, bn }: { year: number; onChange: (y: number) => void; bn: boolean }) {
  return (
    <label className="flex items-center gap-2 text-[13px] font-semibold text-rk-forest">
      {bn ? "বছর" : "Year"}
      <select
        value={year}
        onChange={(e) => onChange(Number(e.target.value))}
        className="rounded-lg border border-rk-line bg-white px-2 py-1 text-[13px] font-semibold text-rk-forest"
      >
        {FFWC_YEARS.map((y) => (
          <option key={y} value={y}>
            {y}
            {y >= 2022 ? (bn ? " (খসড়া)" : " (draft)") : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

export function StationDetailPanel({ stationId, year, bn, onClose, onAsk }: { stationId: string; year: number; bn: boolean; onClose: () => void; onAsk?: () => void }) {
  const station = getStations().find((s) => s.station_id === stationId);
  if (!station) return null;
  const { status, peak, rec } = statusFor(stationId, year);
  const history = peaksForStation(stationId);
  const pdfUrl = peak ? pdfUrlFor(peak.year, peak.pdf_page) : rec ? pdfUrlFor(rec.year, rec.pdf_page) : null;
  const isDraft = peak?.draft || rec?.draft;

  return (
    <div className="absolute bottom-3 right-3 z-20 w-[300px] max-w-[88vw] rounded-2xl border border-rk-line bg-white p-3.5 shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <span className="text-[15px] font-bold text-rk-forest">{station.station}</span>
            {isDraft && (
              <span className="rounded-full bg-rk-secondary px-1.5 py-0.5 text-[10px] font-semibold text-rk-muted">{bn ? "খসড়া" : "draft"}</span>
            )}
          </div>
          <div className="text-[12px] text-rk-muted">{station.river} · {station.basin}</div>
          {station.location && (
            <div className="mt-0.5 text-[11px] text-rk-muted">
              {station.location.quality === "district-centre"
                ? (bn ? `আনুমানিক অবস্থান: শুধু ${station.location.district} জেলা জানা` : `Approximate location: only the district (${station.location.district}) is known`)
                : (bn ? `আনুমানিক অবস্থান: শহর পর্যায় (${station.location.district})` : `Approximate location: town-level (${station.location.district})`)}
            </div>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label={bn ? "বন্ধ করুন" : "Close"} className="rounded-full p-1 text-rk-muted hover:bg-rk-secondary">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </div>

      <div className="mt-2 flex items-center gap-2 text-[13px]">
        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full border border-rk-forest/60" style={{ background: status === "nopeak" ? "transparent" : STATUS_COLOR[status] }} />
        <span className="font-semibold text-rk-forest">{year}:</span>
        <span className="text-rk-muted">{statusText(stationId, year, bn)}</span>
      </div>

      {rec && (
        <div className="mt-1 text-[12px] text-rk-muted">
          {bn ? "রেকর্ড শীর্ষস্তর" : "Record high"}: {rec.record_high_m.toFixed(2)} m ({rec.record_high_date})
        </div>
      )}

      {history.length > 1 && (
        <div className="mt-2.5 max-h-28 overflow-y-auto rounded-lg border border-rk-line/60">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-rk-secondary text-rk-muted">
              <tr><th className="px-1.5 py-1 text-left font-semibold">{bn ? "বছর" : "Year"}</th><th className="px-1.5 py-1 text-right font-semibold">{bn ? "শীর্ষস্তর" : "Peak"}</th><th className="px-1.5 py-1 text-right font-semibold">{bn ? "বিপদসীমা" : "DL"}</th></tr>
            </thead>
            <tbody>
              {history.map((p) => {
                const r = recordFor(stationId, p.year);
                return (
                  <tr key={p.year} className={p.year === year ? "bg-rk-brand-soft font-semibold" : ""}>
                    <td className="px-1.5 py-0.5 text-rk-forest">{p.year}{p.flag ? " ⚠" : ""}</td>
                    <td className="px-1.5 py-0.5 text-right text-rk-forest">{p.peak_wl_m != null ? p.peak_wl_m.toFixed(2) : "—"}</td>
                    <td className="px-1.5 py-0.5 text-right text-rk-muted">{r?.danger_level_m != null ? r.danger_level_m.toFixed(2) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-2 text-[11px] text-rk-muted">
        {bn ? "সূত্র" : "Source"}: FFWC Annual Report {peak?.year ?? rec?.year}, p.{peak?.pdf_page ?? rec?.pdf_page}
        {pdfUrl && (
          <>
            {" · "}
            <a href={pdfUrl} target="_blank" rel="noreferrer" className="underline">
              {bn ? "পিডিএফ" : "PDF"}
            </a>
          </>
        )}
      </div>
      {onAsk && (
        <button type="button" onClick={onAsk} className="mt-2.5 w-full rounded-xl bg-rk-brand px-3 py-1.5 text-[12px] font-semibold text-white hover:opacity-90">
          {bn ? "এই জায়গা নিয়ে প্রশ্ন করুন" : "Ask about this place"}
        </button>
      )}
      <div className="mt-1.5 text-[10px] text-rk-muted/80">{FFWC_CREDIT}</div>
    </div>
  );
}
