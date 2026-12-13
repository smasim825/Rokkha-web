import React from "react";

/** Page title, one line of help and the page's own controls (MASTER.md §5). One h1 per page. */
export function PageHeader({ title, subtitle, actions, className = "" }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <header className={`flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between ${className}`}>
      <div className="min-w-0 max-w-2xl">
        <h1 className="font-display text-rk-title text-rk-forest">{title}</h1>
        {subtitle && <p className="mt-0.5 text-rk-small text-rk-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
