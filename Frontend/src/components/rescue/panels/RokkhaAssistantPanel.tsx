"use client";

import React from "react";
import { ArrowRight, Bot, Users, X } from "lucide-react";
import { PRIORITY_STYLE } from "@/lib/rescueLabels";
import { makeTr, n } from "./ccShared";
import { UI_SOS_SAMPLES } from "./rescueUiSamples";

export function RokkhaAssistantPanel({ bn, onClose }: { bn: boolean; onClose?: () => void }) {
  const tr = makeTr(bn);

  return (
    <section aria-label={tr("Rokkha AI suggestions", "রক্ষা এআই পরামর্শ")} className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-rk-line bg-white shadow-2xl">
      <header className="flex items-center gap-2.5 bg-rk-forest px-4 py-3 text-white">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15" aria-hidden="true"><Bot className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-extrabold">{tr("Rokkha AI", "রক্ষা এআই")}</span>
          <span className="block text-[11px] text-white/75">{tr("SOS priority and team plan", "এসওএস অগ্রাধিকার ও দল পরিকল্পনা")}</span>
        </span>
        {onClose && (
          <button type="button" aria-label={tr("Close Rokkha AI Assistant", "রক্ষা এআই সহকারী বন্ধ করুন")} onClick={onClose} className="rounded-lg p-1.5 text-white hover:bg-white/15">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-rk-forest">{tr("Priority queue", "অগ্রাধিকার তালিকা")}</h3>
          <span className="rounded-full bg-amber-50 px-2 py-1 text-[9px] font-extrabold uppercase tracking-wide text-amber-800">{tr("UI sample", "UI নমুনা")}</span>
        </div>
        <ol className="space-y-2">
          {UI_SOS_SAMPLES.map((sample, index) => {
            const style = PRIORITY_STYLE[sample.priority];
            return (
              <li key={sample.id} className="rounded-xl border border-rk-line p-2.5">
                <div className="flex items-start gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rk-forest text-xs font-extrabold text-white">{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-sm font-bold text-rk-forest">{sample.location}</p>
                      <span className="rounded-full px-2 py-0.5 text-[9px] font-extrabold" style={{ background: style.soft, color: style.color }}>{bn ? style.bn : style.en}</span>
                    </div>
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-rk-muted">
                      <Users className="h-3 w-3" />{n(sample.people, bn)} {tr("people", "জন")}
                      <span>· {sample.needs.join(", ")}</span>
                    </p>
                    <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-rk-brand-soft px-2 py-1.5 text-[11px]">
                      <ArrowRight className="h-3 w-3 shrink-0 text-rk-brand" />
                      <span className="text-rk-muted">{tr("Team plan", "দল পরিকল্পনা")}:</span>
                      <span className="truncate font-bold text-rk-forest">{sample.suggestedTeam}</span>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        <p className="mt-3 rounded-lg bg-slate-50 px-2.5 py-2 text-[10px] leading-relaxed text-slate-600">
          {tr("Preview suggestions only. Sample requests have no real locations and cannot be dispatched.", "শুধু প্রিভিউ পরামর্শ। নমুনা অনুরোধের বাস্তব অবস্থান নেই এবং দল পাঠানো যাবে না।")}
        </p>
      </div>
    </section>
  );
}
