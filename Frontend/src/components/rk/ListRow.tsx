import React from "react";

type Props = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "title"> & {
  title: React.ReactNode;
  meta?: React.ReactNode;
  lead?: React.ReactNode;
  trail?: React.ReactNode;
  /** The row that is open now (aria-current). */
  selected?: boolean;
  /** Pointed at from elsewhere, for example the map. */
  hot?: boolean;
};

/** One row of a list you can pick from: title, a quiet second line, and something on the right (MASTER.md §5). */
export function ListRow({ title, meta, lead, trail, selected, hot, className = "", ...rest }: Props) {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      {...rest}
      className={`flex w-full min-h-12 items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-left transition-colors ${selected ? "border-rk-brand bg-rk-brand-soft" : hot ? "border-rk-brand/40 bg-rk-page" : "border-transparent hover:border-rk-line hover:bg-rk-page"} ${className}`}
    >
      {lead}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-rk-body font-bold text-rk-forest">{title}</span>
        {meta && <span className="block truncate text-rk-small text-rk-muted">{meta}</span>}
      </span>
      {trail}
    </button>
  );
}
