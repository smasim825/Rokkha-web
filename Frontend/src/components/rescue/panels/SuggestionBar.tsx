"use client";

// The AI tip bar (spec 6.2, 6.11): the most important suggestion with Send and
// Skip, and a "+2 more" link for the others. Skips are remembered for 10 minutes
// in localStorage (rk.cc.skip).

import React, { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import type { OpsSuggestion } from "@/services/operations";
import { BTN_MAIN, BTN_SOFT, LINK, PANEL, makeTr, n, readStore, writeStore } from "./ccShared";

const SKIP_KEY = "rk.cc.skip";
const SKIP_MS = 10 * 60 * 1000;
const MAX = 3;

export const suggestionKey = (s: OpsSuggestion) => `${s.area_pcode}|${s.team_id}`;

/** The suggestions not skipped in the last 10 minutes, at most three. */
export function visibleSuggestions(all: OpsSuggestion[], now = Date.now()): OpsSuggestion[] {
  const skipped = readStore<Record<string, number>>(SKIP_KEY, {});
  return all.filter((s) => !(skipped[suggestionKey(s)] > now)).slice(0, MAX);
}

function skip(s: OpsSuggestion) {
  const now = Date.now();
  const skipped = readStore<Record<string, number>>(SKIP_KEY, {});
  const kept = Object.fromEntries(Object.entries(skipped).filter(([, until]) => until > now));
  writeStore(SKIP_KEY, { ...kept, [suggestionKey(s)]: now + SKIP_MS });
}

interface Props {
  suggestions: OpsSuggestion[];
  bn: boolean;
  canSend: (s: OpsSuggestion) => boolean;
  onSend: (s: OpsSuggestion) => Promise<void>;
  embedded?: boolean;
}

export function SuggestionBar({ suggestions, bn, canSend, onSend, embedded }: Props) {
  const tr = makeTr(bn);
  const [, setTick] = useState(0); // re-read the skip list after a skip
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = visibleSuggestions(suggestions);
  if (!shown.length) {
    return embedded ? <p className="px-3 py-3 text-sm text-rk-muted">{tr("No suggestions right now.", "এই মুহূর্তে কোনো পরামর্শ নেই।")}</p> : null;
  }
  const list = more || embedded ? shown : shown.slice(0, 1);

  const send = async (s: OpsSuggestion) => {
    setBusy(suggestionKey(s));
    try {
      await onSend(s);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label={tr("AI suggestions", "এআই পরামর্শ")} className={embedded ? "space-y-2.5" : `${PANEL} pointer-events-auto w-full max-w-[640px] space-y-2 px-3 py-2`}>
      {list.map((s, idx) => {
        const key = suggestionKey(s);
        const palette = [
          { border: "border-[#F5B7B1]", badge: "bg-[#DC2626] text-white", pill: "bg-[#FDECEC] text-[#B91C1C]", label: tr("High Priority", "উচ্চ অগ্রাধিকার") },
          { border: "border-[#93C5FD]", badge: "bg-[#2563EB] text-white", pill: "bg-[#FDECEC] text-[#B91C1C]", label: tr("High Priority", "উচ্চ অগ্রাধিকার") },
          { border: "border-[#F7DF9C]", badge: "bg-[#F59E0B] text-white", pill: "bg-[#FEF6E0] text-[#9A6300]", label: tr("Medium Priority", "মাঝারি অগ্রাধিকার") },
        ][idx % 3];
        return (
          <div key={key} className={`rounded-xl border ${palette.border} bg-white p-3 shadow-xs space-y-2`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`h-5 w-5 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 ${palette.badge}`}>
                  {n(idx + 1, bn)}
                </span>
                <span className="text-[12.5px] font-bold text-rk-forest truncate">{tr("Action Plan", "কর্মপরিকল্পনা")} {n(idx + 1, bn)}</span>
              </div>
              <span className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold ${palette.pill}`}>
                {palette.label}
              </span>
            </div>
            <p className="text-[12.5px] leading-snug text-rk-ink">
              {bn ? s.reason_bn : s.reason_en}
            </p>
            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              {canSend(s) && (
                <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165B43] px-3 text-xs font-bold text-white hover:bg-[#114835]" disabled={busy !== null} onClick={() => send(s)}>
                  {busy === key && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {tr("Send", "পাঠান")}
                </button>
              )}
              <button type="button" className={`${BTN_SOFT} h-8 px-3 text-xs`} onClick={() => { skip(s); setTick((t) => t + 1); }}>
                {tr("Skip", "বাদ দিন")}
              </button>
            </div>
          </div>
        );
      })}
      {!embedded && shown.length > 1 && (
        <button type="button" className={LINK} onClick={() => setMore((m) => !m)}>
          {more ? tr("Show only the first", "শুধু প্রথমটি দেখান") : tr(`+${shown.length - 1} more`, `আরও ${n(shown.length - 1, bn)}টি`)}
        </button>
      )}
    </section>
  );
}
