"use client";

// Top bar of the Command centre (spec 6.11): three numbers only, then the small
// always-there buttons: reconnecting badge, pending approvals, rescue assignments, settings.

import { countView } from "@/lib/opsCounts";
import React from "react";
import { Eye, Sparkles, UserPlus, WifiOff } from "lucide-react";
import type { OpsCounts } from "@/services/operations";
import { STATE_COLOR } from "../commandMapLayers";
import { makeTr, n, showLiveMissions } from "./ccShared";

interface Props {
  counts: OpsCounts | null;
  offline: boolean;
  bn: boolean;
  pending: number;
  onOpenPending?: () => void;
  unread: number;
  chatOpen: boolean;
  onToggleChat: () => void;
  /** The ⋯ menu for real moderators; demo moderators get only the public view link. */
  menu?: React.ReactNode;
  compact?: boolean;
  /** The demo moderator: show the demo world's numbers, labelled demo. */
  demoOnly?: boolean;
}


export function StatsBar({ counts, offline, bn, pending, onOpenPending, unread, chatOpen, onToggleChat, menu, compact, demoOnly }: Props) {
  const tr = makeTr(bn);
  // One number per stat: real requests, with the demo world's number shown apart (never added to it).
  const items = [
    { key: "under_served" as const, label: tr("areas need help", "এলাকায় সাহায্য দরকার"), short: tr("need help", "সাহায্য দরকার"), color: STATE_COLOR.red },
    { key: "people_waiting" as const, label: tr("people waiting", "জন অপেক্ষায়"), short: tr("waiting", "অপেক্ষায়"), color: STATE_COLOR.amber },
    { key: "teams_active" as const, label: tr("teams active", "দল কাজে"), short: tr("active", "কাজে"), color: STATE_COLOR.green },
  ];
  return (
    <div className="pointer-events-auto flex items-center gap-1.5">
      <section
        aria-label={demoOnly ? tr("Simulated demo numbers", "সিমুলেটেড ডেমো সংখ্যা") : tr("Live numbers", "লাইভ সংখ্যা")}
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-2xl border border-rk-line bg-white/95 px-3 py-1.5 shadow-md backdrop-blur-sm"
      >
        {demoOnly && (
          <span data-testid="demo-counts-label" className="inline-flex items-center whitespace-nowrap rounded-full bg-rk-warning-soft px-2 py-0.5 text-[11px] font-bold text-rk-warning">
            {tr("Simulated demo data", "সিমুলেটেড ডেমো তথ্য")}
          </span>
        )}
        {items.map((it) => {
          const v = counts?.[it.key];
          const { main, demoExtra } = countView(v, demoOnly);
          return (
            <span key={it.key} className="flex min-w-0 items-baseline gap-1 whitespace-nowrap text-xs text-rk-muted">
              <span className="h-2 w-2 shrink-0 self-center rounded-full" style={{ background: it.color }} aria-hidden="true" />
              <b className="text-base font-extrabold text-rk-forest">{counts ? n(main, bn) : "–"}</b>
              <span>{compact ? it.short : it.label}</span>
              {counts && demoExtra > 0 && <span className="text-[10.5px] font-semibold text-rk-muted">{`+${n(demoExtra, bn)} ${tr("demo", "ডেমো")}`}</span>}
            </span>
          );
        })}
        {offline && (
          <span role="status" className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rk-warning-soft px-2 py-0.5 text-[11px] font-bold text-rk-warning">
            <WifiOff className="h-3 w-3" aria-hidden="true" />
            {tr("Reconnecting…", "আবার সংযোগ হচ্ছে…")}
          </span>
        )}
      </section>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {pending > 0 && onOpenPending && (
          <button
            type="button"
            onClick={onOpenPending}
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-rk-line bg-white/95 px-2.5 text-xs font-bold text-rk-forest shadow-md hover:bg-rk-page"
            aria-label={tr(`Pending approval (${pending})`, `অনুমোদনের অপেক্ষায় (${n(pending, bn)})`)}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span className="rounded-full bg-rk-danger px-1.5 text-[11px] text-white">{n(pending, bn)}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onToggleChat}
          aria-expanded={chatOpen}
          className={`relative inline-flex h-9 items-center gap-1.5 rounded-xl border border-rk-line px-2.5 text-xs font-bold shadow-md ${chatOpen ? "bg-rk-forest text-white" : "bg-white/95 text-rk-forest hover:bg-rk-page"}`}
          aria-label={unread > 0 ? tr(`Rescue assignments, ${unread} groups waiting`, `উদ্ধার দায়িত্ব, ${n(unread, bn)}টি দল অপেক্ষায়`) : tr("Rescue assignments", "উদ্ধার দায়িত্ব")}
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {!compact && tr("Assign", "দায়িত্ব")}
          {unread > 0 && (
            <span className="absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-rk-danger px-1 text-center text-[11px] leading-[18px] text-white">
              {n(unread > 99 ? "99+" : unread, bn)}
            </span>
          )}
        </button>
        {menu ?? (
          <a
            href="/rescue?view=live"
            onClick={showLiveMissions}
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-rk-line bg-white/95 px-2.5 text-xs font-bold text-rk-forest shadow-md hover:bg-rk-page"
            aria-label={tr("Live missions map", "লাইভ মিশন মানচিত্র")}
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            {!compact && tr("Live missions", "লাইভ মিশন")}
          </a>
        )}
      </div>
    </div>
  );
}
