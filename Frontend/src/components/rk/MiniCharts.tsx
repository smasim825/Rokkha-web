"use client";

// Three small SVG charts for real series. A missing value is drawn as an empty, hatched slot, never as zero.
// Each chart has a text summary (role="img" + aria-label) and a collapsible data table for screen readers.

import React, { useEffect, useRef, useState } from "react";

/** The drawing width follows the container (min 280), so text stays the same size on a phone and on a desktop. */
function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => setW(Math.max(280, Math.floor(el.clientWidth) || 640));
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};

export interface Bar { label: string; value: number | null; note?: string }

export const BarChart: React.FC<{ bars: Bar[]; unit: string; caption: string; height?: number; tickEvery?: number; color?: string; empty: string; bn?: boolean }> = ({
  bars, unit, caption, height = 200, tickEvery = 6, color = "var(--rk-river-text)", empty, bn = false,
}) => {
  const [boxRef, W] = useWidth();
  const present = bars.filter((b) => b.value != null) as { label: string; value: number }[];
  if (!present.length) return <p className="text-[13px] text-rk-muted">{empty}</p>;
  const top = niceMax(Math.max(...present.map((b) => b.value)));
  const L = 44, B = 22, T = 20, H = height;
  const bw = (W - L) / bars.length;
  // Label every `tickEvery` bars, or every multiple of it once the chart is narrow enough for labels to touch.
  const step = tickEvery * Math.max(1, Math.ceil(Math.ceil(64 / bw) / tickEvery));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  return (
    <figure ref={boxRef as React.RefObject<HTMLElement>}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={caption} className="block max-w-full">
        <defs>
          <pattern id="rk-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--rk-line)" strokeWidth="2" /></pattern>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W} y1={y(top * f)} y2={y(top * f)} stroke="var(--rk-line)" strokeWidth="1" />
            <text x={L - 6} y={y(top * f) + 4} textAnchor="end" fontSize="11" fill="var(--rk-muted)">{Number((top * f).toFixed(1))}</text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = L + i * bw + 1;
          return b.value == null
            ? <rect key={i} x={x} y={T} width={Math.max(1, bw - 2)} height={H - T - B} fill="url(#rk-hatch)" opacity="0.7"><title>{`${b.label}: ${bn ? "কোনো মান সংরক্ষিত নেই" : "no value stored"}`}</title></rect>
            : <rect key={i} x={x} y={y(b.value)} width={Math.max(1, bw - 2)} height={Math.max(1, H - B - y(b.value))} fill={color} rx="1"><title>{`${b.label}: ${b.value} ${unit}`}</title></rect>;
        })}
        {bars.map((b, i) => (i % step === 0 ? <text key={i} x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--rk-muted)">{b.label}</text> : null))}
        <text x={4} y={11} fontSize="11" fill="var(--rk-muted)">{unit}</text>
      </svg>
      <figcaption className="sr-only">{caption}</figcaption>
      <details className="mt-1 text-[12px] text-rk-muted">
        <summary className="cursor-pointer">{bn ? "তথ্যের তালিকা" : "Data table"}</summary>
        <div className="mt-1 max-h-40 overflow-auto"><table className="w-full"><tbody>{bars.map((b, i) => <tr key={i}><td className="pr-3">{b.label}</td><td>{b.value == null ? (bn ? "কোনো মান সংরক্ষিত নেই" : "no value stored") : `${b.value} ${unit}`}</td></tr>)}</tbody></table></div>
      </details>
    </figure>
  );
};

export interface ClimateMonth { label: string; mean: number | null; current: number | null; years: number }

/** Average monthly total over past years (bars) with this year's month as a dot. Months with no stored data are hatched. */
export const ClimateChart: React.FC<{ months: ClimateMonth[]; unit: string; caption: string; currentLabel: string; empty: string }> = ({ months, unit, caption, currentLabel, empty }) => {
  const [boxRef, W] = useWidth();
  const vals = months.flatMap((m) => [m.mean, m.current]).filter((v): v is number => v != null);
  if (!vals.length) return <p className="text-[13px] text-rk-muted">{empty}</p>;
  const top = niceMax(Math.max(...vals));
  const L = 44, B = 22, T = 20, H = 220;
  const bw = (W - L) / months.length;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  return (
    <figure ref={boxRef as React.RefObject<HTMLElement>}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={caption} className="block max-w-full">
        <defs>
          <pattern id="rk-hatch2" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--rk-line)" strokeWidth="2" /></pattern>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <g key={f}><line x1={L} x2={W} y1={y(top * f)} y2={y(top * f)} stroke="var(--rk-line)" /><text x={L - 6} y={y(top * f) + 4} textAnchor="end" fontSize="11" fill="var(--rk-muted)">{Math.round(top * f)}</text></g>
        ))}
        {months.map((m, i) => {
          const x = L + i * bw + 6, w = bw - 12;
          return (
            <g key={i}>
              {m.mean == null
                ? <rect x={x} y={T} width={w} height={H - T - B} fill="url(#rk-hatch2)" opacity="0.7"><title>{`${m.label}: no ERA5 data stored for this month`}</title></rect>
                : <rect x={x} y={y(m.mean)} width={w} height={Math.max(1, H - B - y(m.mean))} fill="var(--rk-river-text)" opacity="0.85"><title>{`${m.label}: average ${m.mean} ${unit} over ${m.years} years`}</title></rect>}
              {m.current != null && <circle cx={x + w / 2} cy={y(m.current)} r="5" fill="var(--rk-clay-text)" stroke="#fff" strokeWidth="1.5"><title>{`${m.label} this year: ${m.current} ${unit}`}</title></circle>}
              <text x={x + w / 2} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--rk-muted)">{m.label}</text>
            </g>
          );
        })}
        <text x={4} y={11} fontSize="11" fill="var(--rk-muted)">{unit}</text>
      </svg>
      <div className="mt-1 flex flex-wrap gap-4 text-[12px] text-rk-muted">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block h-2.5 w-4 rounded-sm" style={{ background: "var(--rk-river-text)" }} />{caption.split(":")[0]}</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: "var(--rk-clay-text)" }} />{currentLabel}</span>
      </div>
    </figure>
  );
};

/** One tick per satellite pass; tall red ticks are passes where flood water was observed. */
export const PassTimeline: React.FC<{ passes: { date: string; flooded: boolean }[]; startYear: number; endYear: number; caption: string; empty: string }> = ({ passes, startYear, endYear, caption, empty }) => {
  const [boxRef, W] = useWidth();
  if (!passes.length) return <p className="text-[13px] text-rk-muted">{empty}</p>;
  const H = 90, L = 8, B = 20;
  const t0 = Date.UTC(startYear, 0, 1), t1 = Date.UTC(endYear + 1, 0, 1);
  const x = (d: string) => L + ((Date.parse(d) - t0) / (t1 - t0)) * (W - L - 8);
  return (
    <figure ref={boxRef as React.RefObject<HTMLElement>}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={caption} className="block max-w-full">
        <line x1={L} x2={W - 8} y1={H - B} y2={H - B} stroke="var(--rk-line)" />
        {Array.from({ length: endYear - startYear + 1 }, (_, i) => startYear + i).map((yr) => (
          <text key={yr} x={x(`${yr}-07-01`)} y={H - 5} textAnchor="middle" fontSize="11" fill="var(--rk-muted)">{yr}</text>
        ))}
        {passes.map((p) => (
          <line key={p.date} x1={x(p.date)} x2={x(p.date)} y1={H - B} y2={p.flooded ? 8 : H - B - 16} stroke={p.flooded ? "var(--rk-danger-accent)" : "var(--rk-river-text)"} strokeWidth={p.flooded ? 2 : 1} opacity={p.flooded ? 1 : 0.55}><title>{`${p.date}: ${p.flooded ? "flood water observed" : "no flood observed"}`}</title></line>
        ))}
      </svg>
    </figure>
  );
};
