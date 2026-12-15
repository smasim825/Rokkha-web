"use client";

import React, { useMemo, useState } from "react";
import { ArrowRight, Bot, Loader2, Sparkles, Users, X } from "lucide-react";
import { PRIORITY_STYLE } from "@/lib/rescueLabels";
import { missingInfo, priorityWhy, staleOpsText, waitText } from "@/lib/priorityWhy";
import { buildBrief, type Line } from "@/lib/situationBrief";
import { dataStatusOf, STATUS } from "@/lib/dataStatus";
import { useScenario } from "@/state/scenario";
import { explainFacts } from "@/services/assistant";
import {
  createAssignment,
  getRecommendations,
  type OpsPerson,
  type OpsState,
  type Recommendations,
} from "@/services/operations";
import { BTN_SOFT, errorText, makeTr, n, personLabel, placeText } from "./ccShared";
import { AssistantChat } from "./AssistantChat";
import { SosRequestsPanel, type SosStatus } from "./SosRequestsPanel";

const RANK = { critical: 0, urgent: 1, standard: 2 } as const;
const SHOWN = 8;

interface Props {
  bn: boolean;
  onClose?: () => void;
  /** What the shared live picture is doing right now (see SosRequestsPanel). */
  status: SosStatus;
  stale: boolean;
  state: OpsState | null;
  /** Set while the live picture could not be refreshed (time it was last received, or null if unknown). */
  staleSince?: number | null;
  onRetry: () => void;
  act: <T>(write: () => Promise<T>) => Promise<T>;
  say: (kind: "ok" | "error", text: string) => void;
}

const KIND_LABEL: Record<Line["kind"], [string, string]> = {
  model_estimate: ["Model estimate", "মডেলের অনুমান"],
  observed: ["Observed", "পর্যবেক্ষিত"],
  operations: ["Live operations", "চলমান কার্যক্রম"],
  missing: ["Missing", "অনুপস্থিত"],
  simulated: ["Simulated", "সিমুলেটেড"],
  action: ["Suggestion", "পরামর্শ"],
};

function BriefSection({ title, lines, bn, testid }: { title: string; lines: Line[]; bn: boolean; testid: string }) {
  if (lines.length === 0) return null;
  return (
    <div data-testid={testid} className="mt-2.5">
      <h4 className={`font-extrabold text-rk-forest ${bn ? "text-xs" : "text-[11px] uppercase tracking-wide"}`}>{title}</h4>
      <ul className="mt-1 space-y-1.5">
        {lines.map((l, i) => (
          <li key={i} className={`text-rk-ink ${bn ? "text-[13px] leading-relaxed" : "text-xs leading-snug"}`}>
            <span className={`mr-1.5 inline-block rounded-full bg-rk-soft px-1.5 py-0.5 align-middle font-extrabold text-rk-forest ${bn ? "text-[10.5px]" : "text-[9px] uppercase tracking-wide"}`}>{KIND_LABEL[l.kind][bn ? 1 : 0]}</span>
            {bn ? l.bn : l.en}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Rec = { loading: boolean; data: Recommendations | null; error: string | null };

/**
 * The quick view of who needs a team first. It reads the same live picture as the SOS tab (FastAPI
 * /ops/state), asks the server for the ranked teams (/ops/recommendations) and assigns through the one
 * assignment call (/ops/assignments). It keeps no list of its own and invents no team: the ranking is the
 * server's rule-based score (capability, distance, capacity), not a model prediction.
 */
export function RokkhaAssistantPanel({ bn, onClose, status, stale, state, staleSince, onRetry, act, say }: Props) {
  const tr = makeTr(bn);
  const [recs, setRecs] = useState<Record<string, Rec>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const waiting = useMemo(
    () =>
      (state?.people ?? [])
        .filter((p) => !p.assignment && p.status === "available")
        .sort((a, b) => Number(!!a.demo) - Number(!!b.demo) || RANK[a.priority] - RANK[b.priority] || (b.waiting_min ?? 0) - (a.waiting_min ?? 0) || b.people - a.people),
    [state?.people]
  );
  const queue = waiting.slice(0, SHOWN);

  const { week, view } = useScenario();
  const dataStatus = dataStatusOf(week);
  const brief = useMemo(
    () => buildBrief({ status: dataStatus, today: week?.today ?? new Date().toISOString().slice(0, 10), predictions: view?.predictions ?? [], state, staleSince }),
    [dataStatus, week?.today, view?.predictions, state, staleSince]
  );
  const [plain, setPlain] = useState<{ loading: boolean; text: string | null; failed: boolean }>({ loading: false, text: null, failed: false });
  const rewrite = async () => {
    setPlain({ loading: true, text: null, failed: false });
    const out = await explainFacts(bn ? "ঝুঁকি ও অনুরোধের সারসংক্ষেপ সহজ ভাষায় বলুন" : "Summarise this situation in plain words for a coordinator", brief.facts, bn);
    setPlain({ loading: false, text: out, failed: !out });
  };

  const recommend = async (p: OpsPerson) => {
    setRecs((r) => ({ ...r, [p.id]: { loading: true, data: null, error: null } }));
    try {
      const data = await getRecommendations(p.id);
      setRecs((r) => ({ ...r, [p.id]: { loading: false, data, error: null } }));
    } catch (error) {
      setRecs((r) => ({ ...r, [p.id]: { loading: false, data: null, error: errorText(error, tr) } }));
    }
  };

  const assign = async (p: OpsPerson, teamId: string, teamName: string) => {
    setBusy(p.id);
    try {
      await act(() => createAssignment(teamId, p.id));
      say("ok", tr(`${teamName} assigned. The team has been told.`, `${teamName}-কে দায়িত্ব দেওয়া হয়েছে। দলকে জানানো হয়েছে।`));
      setRecs((r) => {
        const rest = { ...r };
        delete rest[p.id];
        return rest;
      });
    } catch (error) {
      // 409 = someone else took the team or the group a moment ago: show the reason and reload the list.
      say("error", errorText(error, tr));
      void recommend(p);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label={tr("Rokkha AI suggestions", "রক্ষা এআই পরামর্শ")} className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-rk-line bg-white shadow-xl">
      <header className="flex items-center gap-2.5 bg-rk-forest px-4 py-3 text-white">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15" aria-hidden="true">
          <Bot className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-extrabold">{tr("Rokkha AI", "রক্ষা এআই")}</span>
          <span className="block text-[11px] text-white/75">{tr("SOS priority and team plan", "এসওএস অগ্রাধিকার ও দল পরিকল্পনা")}</span>
        </span>
        {onClose && (
          <button type="button" aria-label={tr("Close Rokkha AI Assistant", "রক্ষা এআই সহকারী বন্ধ করুন")} onClick={onClose} className="rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <details open data-testid="situation-brief" className="mb-3 rounded-xl border border-rk-line bg-rk-soft/40 p-3">
          <summary className={`cursor-pointer text-xs font-extrabold text-rk-forest ${bn ? "" : "uppercase tracking-wide"}`}>
            {tr("Situation briefing", "পরিস্থিতির সারসংক্ষেপ")}
            {dataStatus && <span className={`ml-2 rounded-full bg-white px-1.5 py-0.5 normal-case tracking-normal ${bn ? "text-[11px]" : "text-[9px]"}`}>{STATUS[dataStatus][bn ? "bn" : "en"]}</span>}
          </summary>
          <p className={`mt-1 text-rk-muted ${bn ? "text-xs leading-relaxed" : "text-[11px]"}`}>{tr("Built by fixed rules from the data on screen. It suggests; you decide. Not an official warning.", "স্ক্রিনের তথ্য থেকে নির্দিষ্ট নিয়মে তৈরি। এটি পরামর্শ দেয়, সিদ্ধান্ত আপনার। সরকারি সতর্কবার্তা নয়।")}</p>
          {state && staleSince !== undefined && (
            <p role="status" className={`mt-2 rounded-lg bg-rk-warning-soft px-2 py-1 font-bold text-rk-warning ${bn ? "text-xs leading-relaxed" : "text-[11px]"}`}>{staleOpsText(staleSince, bn)}</p>
          )}
          <BriefSection testid="brief-attention" bn={bn} title={tr("Areas needing attention", "যেসব এলাকায় নজর দরকার")} lines={brief.attention} />
          <BriefSection testid="brief-requests" bn={bn} title={tr("Emergency requests", "জরুরি অনুরোধ")} lines={brief.requests} />
          <BriefSection testid="brief-teams" bn={bn} title={tr("Teams", "দল")} lines={brief.teams} />
          <BriefSection testid="brief-missing" bn={bn} title={tr("Missing or uncertain", "অনুপস্থিত বা অনিশ্চিত")} lines={brief.missing} />
          <BriefSection testid="brief-actions" bn={bn} title={tr("Suggested next steps (you decide)", "পরবর্তী ধাপের পরামর্শ (সিদ্ধান্ত আপনার)")} lines={brief.actions} />
          <div className="mt-3">
            <button type="button" onClick={rewrite} disabled={plain.loading || brief.facts.length === 0} className={BTN_SOFT}>
              {plain.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
              {tr("Say it in plain words (AI)", "সহজ ভাষায় বলুন (এআই)")}
            </button>
            {plain.text && (
              <p data-testid="brief-ai" className="mt-2 rounded-lg bg-white p-2 text-xs text-rk-ink">
                {plain.text}
                <span className={`mt-1 block text-rk-muted ${bn ? "text-[11px] leading-relaxed" : "text-[10px]"}`}>{tr("AI rewording of the counts above only (no names or places of people). Check against the lists.", "ওপরের সংখ্যার এআই-কৃত পুনর্লিখন (কারও নাম বা ঠিকানা ছাড়া)। তালিকার সঙ্গে মিলিয়ে নিন।")}</span>
              </p>
            )}
            {plain.failed && <p className={`mt-2 text-rk-muted ${bn ? "text-xs leading-relaxed" : "text-[11px]"}`}>{tr("The AI is not available now. The briefing above does not depend on it.", "এআই এখন পাওয়া যাচ্ছে না। ওপরের সারসংক্ষেপ এর ওপর নির্ভর করে না।")}</p>}
          </div>
        </details>
        <AssistantChat bn={bn} />
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className={`text-xs font-extrabold text-rk-forest ${bn ? "" : "uppercase tracking-wide"}`}>{tr("Priority queue", "অগ্রাধিকার তালিকা")}</h3>
          <span className={`inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 font-extrabold text-amber-800 ${bn ? "text-[11px]" : "text-[9px] uppercase tracking-wide"}`}>
            <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
            {tr("Ranked by the server", "সার্ভারের র‍্যাঙ্কিং")}
          </span>
        </div>

        <SosRequestsPanel bn={bn} status={status} stale={stale} onRetry={onRetry}>
          {queue.length === 0 ? (
            <div className="rounded-xl border border-rk-line bg-white px-3 py-6 text-center text-sm text-rk-muted">
              <p className="font-semibold text-rk-forest">{tr("No request is waiting for a team", "কোনো অনুরোধ দলের অপেক্ষায় নেই")}</p>
              <p className="mt-1 text-xs">{tr("New requests appear here within a few seconds.", "নতুন অনুরোধ কয়েক সেকেন্ডের মধ্যে এখানে দেখা যাবে।")}</p>
            </div>
          ) : (
            <ol className="space-y-2.5">
              {queue.map((p, index) => {
                const pr = PRIORITY_STYLE[p.priority];
                const r = recs[p.id];
                const top = r?.data?.recommendations[0] ?? null;
                const reasons = top ? (bn && top.reasons_bn?.length ? top.reasons_bn : top.reasons) : [];
                return (
                  <li key={p.id} className="rounded-xl border border-rk-line bg-white p-3">
                    <div className="flex items-start gap-2">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white" style={{ background: pr.color }} aria-hidden="true">{index + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-bold text-rk-forest">{personLabel(p, tr)}</p>
                          <span className={`rounded-full px-2 py-0.5 font-extrabold ${bn ? "text-[11px]" : "text-[9px]"}`} style={{ background: pr.soft, color: pr.color }}>{bn ? pr.bn : pr.en}</span>
                          {p.demo && <span className={`rounded-full bg-rk-secondary px-2 py-0.5 font-extrabold text-rk-muted ${bn ? "text-[11px]" : "text-[9px] uppercase"}`}>{tr("Demo", "ডেমো")}</span>}
                        </div>
                        <p className={`mt-0.5 flex items-center gap-1 text-rk-muted ${bn ? "text-xs" : "text-[11px]"}`}>
                          <Users className="h-3 w-3" aria-hidden="true" />
                          {n(p.people, bn)} {tr("people", "জন")}{placeText(p) && personLabel(p, tr) !== placeText(p) ? ` · ${placeText(p)}` : ""}
                        </p>
                        <p className={`mt-1 flex flex-wrap items-center gap-1.5 ${bn ? "text-xs" : "text-[11px]"}`}>
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 font-bold text-amber-800">{tr("Unassigned", "দল দেওয়া হয়নি")}</span>
                          {waitText(p.waiting_min, bn) && <span data-testid="queue-wait" className="font-semibold text-rk-forest">{waitText(p.waiting_min, bn)}</span>}
                        </p>
                        {priorityWhy(p.priority_why, bn).length > 0 && (
                          <ul data-testid="queue-why" aria-label={tr("Why this priority", "কেন এই অগ্রাধিকার")} className={`mt-1 list-disc space-y-0.5 pl-4 text-rk-ink ${bn ? "text-xs leading-relaxed" : "text-[11px]"}`}>
                            {priorityWhy(p.priority_why, bn).map((t) => <li key={t}>{t}</li>)}
                          </ul>
                        )}
                        {missingInfo(p, bn).length > 0 && (
                          <p data-testid="queue-missing" className={`mt-1 text-rk-muted ${bn ? "text-xs leading-relaxed" : "text-[11px]"}`}>
                            <b>{tr("Not known: ", "জানা নেই: ")}</b>{missingInfo(p, bn).join("; ")}
                          </p>
                        )}
                      </div>
                    </div>

                    {!r && (
                      <button type="button" onClick={() => void recommend(p)} className={`${BTN_SOFT} mt-2 w-full py-1.5 text-xs`}>
                        {tr("Show the recommended team", "প্রস্তাবিত দল দেখান")}
                      </button>
                    )}
                    {r?.loading && (
                      <p role="status" className="mt-2 flex items-center gap-1.5 text-xs text-rk-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{tr("Ranking the teams…", "দল র‍্যাঙ্ক হচ্ছে…")}</p>
                    )}
                    {r?.error && (
                      <div role="alert" className="mt-2 rounded-lg bg-rk-danger-soft px-2.5 py-2 text-xs text-rk-danger">
                        <p className="font-semibold">{tr("Could not rank the teams.", "দল র‍্যাঙ্ক করা যায়নি।")} {r.error}</p>
                        <button type="button" onClick={() => void recommend(p)} className="mt-1 font-bold underline">{tr("Retry", "আবার চেষ্টা")}</button>
                      </div>
                    )}
                    {r?.data && !top && (
                      <p className="mt-2 rounded-lg bg-rk-secondary px-2.5 py-2 text-xs text-rk-ink">
                        {tr("No team is free right now. Nobody was assigned.", "এখন কোনো দল খালি নেই। কাউকে দায়িত্ব দেওয়া হয়নি।")}
                      </p>
                    )}
                    {top && (
                      <div className="mt-2 rounded-lg bg-rk-brand-soft px-2.5 py-2 text-[11px]" data-testid="assistant-recommendation">
                        <p className="flex items-center gap-1.5">
                          <ArrowRight className="h-3 w-3 shrink-0 text-rk-brand" aria-hidden="true" />
                          <span className="text-rk-muted">{tr("Recommended", "প্রস্তাবিত")}:</span>
                          <span className="truncate font-bold text-rk-forest">{top.name}</span>
                        </p>
                        {reasons.slice(0, 2).map((t) => <p key={t} className="mt-0.5 text-rk-ink">· {t}</p>)}
                        <p className="mt-0.5 text-rk-muted">{tr("Route safety is unverified.", "পথের নিরাপত্তা যাচাই করা হয়নি।")}</p>
                        <button type="button" disabled={busy === p.id} onClick={() => void assign(p, top.team_id, top.name)} className="mt-1.5 h-8 w-full rounded-lg bg-[#185A62] text-xs font-bold text-white hover:bg-[#114835] disabled:opacity-50">
                          {busy === p.id ? "…" : tr(`Assign ${top.name}`, `${top.name}-কে দায়িত্ব দিন`)}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {waiting.length > SHOWN && (
            <p className={`mt-2 text-center text-rk-muted ${bn ? "text-xs" : "text-[11px]"}`}>{tr(`${waiting.length - SHOWN} more in the SOS tab.`, `আরও ${n(waiting.length - SHOWN, bn)}টি এসওএস ট্যাবে আছে।`)}</p>
          )}
        </SosRequestsPanel>

        <p className={`mt-3 rounded-lg bg-slate-50 px-2.5 py-2 leading-relaxed text-slate-600 ${bn ? "text-[11.5px]" : "text-[10px]"}`}>
          {tr(
            "Assignments here are the same live assignments as in the SOS tab. The ranking is a rule-based score, not a prediction, and a moderator decides.",
            "এখানের বরাদ্দ এসওএস ট্যাবের লাইভ বরাদ্দের মতোই। র‍্যাঙ্কিং নিয়ম-ভিত্তিক স্কোর, পূর্বাভাস নয়; সিদ্ধান্ত মডারেটরের।"
          )}
        </p>
      </div>
    </section>
  );
}
