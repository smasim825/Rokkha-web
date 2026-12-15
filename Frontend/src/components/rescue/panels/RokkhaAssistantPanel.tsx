"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, Bot, CheckCircle2, RefreshCw, Sparkles, Users, X } from "lucide-react";
import { PRIORITY_STYLE } from "@/lib/rescueLabels";
import type { Priority } from "@/lib/rescueLabels";
import { makeTr, n } from "./ccShared";
import {
  fetchRequests,
  assignTeam,
  RESCUE_TEAMS,
  type EmergencyRequest,
} from "@/services/emergencyRequests";

export interface AiAssignment {
  sosId: string;
  teamId: string;
  teamName: string;
}

// Derive a display priority from the request's current status.
function toPriority(status: EmergencyRequest["status"]): Priority {
  if (status === "pending") return "critical";
  if (status === "assigned" || status === "in_progress") return "urgent";
  return "standard";
}

// Suggestion: plain round-robin (not a model, so the screen must not call it AI) across RESCUE_TEAMS by index so every request gets one.
function suggestTeamIndex(index: number) {
  return RESCUE_TEAMS[index % RESCUE_TEAMS.length];
}

export function RokkhaAssistantPanel({
  bn,
  onClose,
  onAssign,
}: {
  bn: boolean;
  onClose?: () => void;
  onAssign?: (assignment: AiAssignment) => void;
}) {
  const tr = makeTr(bn);

  const [requests, setRequests] = useState<EmergencyRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Per-request team picker selection (keyed by request _id).
  const [picks, setPicks] = useState<Record<string, string>>({});

  // Per-request busy flag while the PATCH is in flight.
  const [busy, setBusy] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const data = await fetchRequests();
      setRequests(data);
      // Seed picks: pre-select the already-assigned team if present, otherwise the AI suggestion.
      setPicks((prev) => {
        const next = { ...prev };
        data.forEach((req, i) => {
          if (!next[req._id]) {
            next[req._id] = req.assignedTeam?.id ?? suggestTeamIndex(i).id;
          }
        });
        return next;
      });
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Failed to load requests.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleAssign(req: EmergencyRequest) {
    const teamId = picks[req._id];
    const team = RESCUE_TEAMS.find((t) => t.id === teamId);
    if (!team) return;
    setBusy((prev) => ({ ...prev, [req._id]: true }));
    try {
      const updated = await assignTeam(req._id, team);
      setRequests((prev) => prev.map((r) => (r._id === updated._id ? updated : r)));
      onAssign?.({ sosId: req._id, teamId: team.id, teamName: team.name });
    } catch {
      // leave the card as-is; the user can retry
    } finally {
      setBusy((prev) => ({ ...prev, [req._id]: false }));
    }
  }

  return (
    <section aria-label={tr("Rokkha AI suggestions", "রক্ষা এআই পরামর্শ")} className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-rk-line bg-white shadow-2xl">
      {/* Header */}
      <header className="flex items-center gap-2.5 bg-rk-forest px-4 py-3 text-white">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15" aria-hidden="true">
          <Bot className="h-5 w-5" />
        </span>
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
        {/* Section header */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-rk-forest">
            {tr("Priority queue", "অগ্রাধিকার তালিকা")}
          </h3>
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[9px] font-extrabold uppercase tracking-wide text-amber-800">
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              {tr("Suggested (rotation)", "প্রস্তাবিত (পালাক্রমে)")}
            </span>
            <button
              type="button"
              onClick={load}
              aria-label={tr("Refresh", "রিফ্রেশ")}
              className="rounded-lg border border-rk-line bg-white p-1 text-rk-muted hover:text-rk-forest"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Loading skeleton */}
        {loading && (
          <div className="space-y-2.5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="animate-pulse rounded-xl border border-rk-line bg-white p-3">
                <div className="mb-2 h-4 w-2/3 rounded bg-slate-100" />
                <div className="h-3 w-1/2 rounded bg-slate-100" />
              </div>
            ))}
          </div>
        )}

        {/* Error state */}
        {!loading && fetchError && (
          <div className="space-y-2.5">
            <div className="rounded-xl border border-rk-line bg-rk-danger-soft px-3 py-3 text-xs text-rk-danger">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {tr("Could not load SOS requests", "এসওএস অনুরোধ লোড করা যায়নি")}
              </div>
              <p className="mt-0.5 text-rk-muted">{fetchError}</p>
            </div>
            <button
              type="button"
              onClick={load}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rk-line bg-white py-2 text-xs font-bold text-rk-forest hover:bg-rk-page"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              {tr("Retry", "আবার চেষ্টা")}
            </button>
          </div>
        )}

        {/* Empty state */}
        {!loading && !fetchError && requests.length === 0 && (
          <div className="rounded-xl border border-rk-line bg-white px-3 py-6 text-center text-sm text-rk-muted">
            <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-rk-warning-accent" aria-hidden="true" />
            <p className="font-semibold text-rk-forest">{tr("No SOS requests", "কোনো এসওএস অনুরোধ নেই")}</p>
            <p className="mt-1 text-xs">{tr("New requests will appear here automatically.", "নতুন অনুরোধ এখানে স্বয়ংক্রিয়ভাবে আসবে।")}</p>
          </div>
        )}

        {/* Request list */}
        {!loading && !fetchError && requests.length > 0 && (
          <ol className="space-y-2.5">
            {requests.map((req, index) => {
              const priority = toPriority(req.status);
              const style = PRIORITY_STYLE[priority];
              const isAssigned = req.status === "assigned" || req.status === "in_progress" || req.status === "completed";
              const selectedTeamId = picks[req._id] ?? RESCUE_TEAMS[0].id;
              const aiSuggestion = suggestTeamIndex(index);
              const isSuggested = (teamId: string) => teamId === aiSuggestion.id;
              const isBusy = busy[req._id] ?? false;

              return (
                <li
                  key={req._id}
                  className={`rounded-xl border p-3 transition-colors ${isAssigned ? "border-[#CBEAD7] bg-[#EAF7EF]/60" : "border-rk-line bg-white"}`}
                >
                  {/* Rank + location + badges */}
                  <div className="flex items-start gap-2">
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white"
                      style={{ background: isAssigned ? "#2E7046" : style.color }}
                      aria-hidden="true"
                    >
                      {isAssigned ? <CheckCircle2 className="h-3.5 w-3.5" /> : index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-rk-forest">{req.location.address}</p>
                        <span
                          className="rounded-full px-2 py-0.5 text-[9px] font-extrabold"
                          style={{ background: style.soft, color: style.color }}
                        >
                          {bn ? style.bn : style.en}
                        </span>
                        {isAssigned && (
                          <span className="rounded-full bg-[#CBEAD7] px-2 py-0.5 text-[9px] font-extrabold text-[#165B43]">
                            {tr("Assigned", "বরাদ্দ")}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-rk-muted">
                        <Users className="h-3 w-3" aria-hidden="true" />
                        {req.description}
                      </p>
                      {req.assignedTeam && (
                        <p className="mt-0.5 text-[11px] font-semibold text-[#165B43]">
                          {tr("Team", "দল")}: {req.assignedTeam.name}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* AI suggestion row */}
                  <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-rk-brand-soft px-2 py-1.5 text-[11px]">
                    <ArrowRight className="h-3 w-3 shrink-0 text-rk-brand" aria-hidden="true" />
                    <span className="text-rk-muted">{tr("Next in rotation", "পালাক্রমে পরবর্তী")}:</span>
                    <span className="truncate font-bold text-rk-forest">{aiSuggestion.name}</span>
                  </div>

                  {/* Team assignment controls */}
                  {!isAssigned ? (
                    <div className="mt-2.5 flex items-center gap-2">
                      <div className="relative min-w-0 flex-1">
                        <select
                          aria-label={tr(`Assign team to ${req.location.address}`, `${req.location.address}-এর জন্য দল বেছে নিন`)}
                          value={selectedTeamId}
                          onChange={(e) => setPicks((prev) => ({ ...prev, [req._id]: e.target.value }))}
                          disabled={isBusy}
                          className="h-8 w-full appearance-none rounded-lg border border-rk-line bg-white pl-2.5 pr-7 text-xs font-semibold text-rk-ink focus:border-[#165B43] focus:outline-none focus:ring-1 focus:ring-[#165B43]/30 disabled:opacity-50"
                        >
                          {RESCUE_TEAMS.map((team) => (
                            <option key={team.id} value={team.id}>
                              {team.name}{isSuggested(team.id) ? " ★" : ""}
                            </option>
                          ))}
                        </select>
                        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-rk-muted" aria-hidden="true">
                          <svg width="10" height="6" viewBox="0 0 10 6" fill="none">
                            <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAssign(req)}
                        disabled={isBusy || !selectedTeamId}
                        className="h-8 shrink-0 rounded-lg bg-[#165B43] px-3 text-xs font-bold text-white hover:bg-[#114835] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isBusy ? tr("…", "…") : tr("Assign", "বরাদ্দ")}
                      </button>
                    </div>
                  ) : (
                    <div className="mt-2.5 rounded-lg border border-[#CBEAD7] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#165B43]">
                      {req.assignedTeam?.name ?? tr("Team assigned", "দল বরাদ্দ")}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        <p className="mt-3 rounded-lg bg-slate-50 px-2.5 py-2 text-[10px] leading-relaxed text-slate-600">
          {tr(
            "Assignments here are live and sync with the SOS section.",
            "এখানে বরাদ্দ লাইভ এবং এসওএস বিভাগের সাথে সমন্বিত।"
          )}
        </p>
      </div>
    </section>
  );
}
