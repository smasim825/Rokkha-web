import React from "react";

/**
 * One number and what it counts (MASTER.md §5). `mark` is a small colour key that always sits next to words, never
 * alone. `note` is a second, quieter line, for example "+12 demo" or "DEMO".
 */
export function StatTile({ value, label, mark, note, className = "" }: { value: React.ReactNode; label: React.ReactNode; mark?: string; note?: React.ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 rounded-xl bg-rk-page px-3 py-2 ${className}`}>
      <div className="flex items-center gap-1.5">
        {mark && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: mark }} aria-hidden="true" />}
        <b className="font-display text-rk-title leading-none text-rk-forest">{value}</b>
      </div>
      <p className="mt-1 text-rk-small font-semibold leading-tight text-rk-muted">{label}</p>
      {note && <p className="text-rk-small leading-tight text-rk-muted">{note}</p>}
    </div>
  );
}
