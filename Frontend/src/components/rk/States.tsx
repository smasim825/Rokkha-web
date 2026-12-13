import React from "react";
import { CloudOff, Inbox } from "lucide-react";

/** A grey block in the shape of what is loading. Screen readers hear `label` once. */
export function Skeleton({ className = "", label }: { className?: string; label?: string }) {
  return <span role={label ? "status" : undefined} aria-label={label} className={`block animate-pulse rounded-lg bg-rk-secondary ${className}`} />;
}

/** Nothing to show, said plainly, with what it does and does not mean (MASTER.md §5). */
export function EmptyState({ title, children, action }: { title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl bg-rk-page px-3 py-2.5 text-rk-small text-rk-muted">
      <Inbox className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-bold text-rk-ink">{title}</p>
        {children && <p>{children}</p>}
        {action && <div className="mt-1.5">{action}</div>}
      </div>
    </div>
  );
}

/** Could not load: says so and offers a retry when there is one. Never shown as "no risk". */
export function ErrorState({ title, children, onRetry, retryLabel }: { title: React.ReactNode; children?: React.ReactNode; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div role="status" className="flex items-start gap-2.5 rounded-xl border border-rk-warning-accent bg-rk-warning-soft px-3 py-2.5 text-rk-small text-rk-warning">
      <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-bold">{title}</p>
        {children && <p className="text-rk-ink">{children}</p>}
        {onRetry && (
          <button type="button" onClick={onRetry} className="mt-1.5 font-bold underline">
            {retryLabel ?? "Try again"}
          </button>
        )}
      </div>
    </div>
  );
}
