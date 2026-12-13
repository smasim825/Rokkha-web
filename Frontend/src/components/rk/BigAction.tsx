import React from "react";

const TONE = {
  primary: "bg-rk-brand text-white hover:bg-rk-brand-strong",
  danger: "bg-rk-danger text-white hover:bg-rk-danger-accent",
  quiet: "border border-rk-line bg-rk-surface text-rk-forest hover:bg-rk-secondary",
} as const;

/** The main thing to do on a screen: at least 48 px tall, icon + words (MASTER.md §5). */
export function BigAction({ tone = "primary", icon: Icon, children, className = "", ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONE; icon?: React.ElementType }) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-rk-body font-bold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rk-brand focus-visible:ring-offset-2 disabled:opacity-60 ${TONE[tone]} ${className}`}
    >
      {Icon && <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />}
      {children}
    </button>
  );
}
