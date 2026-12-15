import React from "react";
import { CHANCE_GRADIENT_CSS, LEVELS, THRESHOLDS } from "@/lib/levels";

const pct = (x: number, bn: boolean) => {
  const v = `${Math.round(x * 100)}%`;
  return bn ? v.replace(/[0-9]/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]) : v;
};

/**
 * The map's colour key (MASTER.md §5): the fill blends with the chance a satellite pass sees unusual flooding, and the three level words sit
 *: each level word with its range of chance. "No data" is a separate grey square, never part of the ramp.
 */
export function ChanceLegend({ bn, className = "" }: { bn: boolean; className?: string }) {
  const w = pct(THRESHOLDS.watch, bn), a = pct(THRESHOLDS.alert, bn);
  const words = [
    { s: LEVELS.low, range: `< ${w}` },
    { s: LEVELS.get_ready, range: `${w}–${a}` },
    { s: LEVELS.danger, range: `${a}+` },
  ];
  return (
    <div className={`text-rk-small text-rk-ink ${className}`}>
      <p className="font-bold text-rk-forest">{bn ? "স্যাটেলাইটে অস্বাভাবিক বন্যা দেখার সম্ভাবনা" : "Chance a satellite sees unusual flooding"}</p>
      <div className="mt-1 h-3 rounded-full border border-rk-line" style={{ background: CHANCE_GRADIENT_CSS }} aria-hidden="true" />
      <ul className="mt-1.5 flex justify-between gap-2">
        {words.map(({ s, range }) => (
          <li key={s.en} className="min-w-0 leading-tight">
            <span className="block font-semibold">{bn ? s.bn : s.en}</span>
            <span className="block text-rk-muted">{range}</span>
          </li>
        ))}
      </ul>
      <p className="mt-0.5 inline-flex items-center gap-1.5 text-rk-muted">
        <span className="h-3 w-3 rounded-sm" style={{ background: LEVELS.no_data.color }} aria-hidden="true" />
        {bn ? LEVELS.no_data.bn : LEVELS.no_data.en}
      </p>
    </div>
  );
}
