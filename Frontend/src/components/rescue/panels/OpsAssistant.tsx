"use client";

// AI operations assistant for one selected request: what is known, which teams could go, up to three scored
// plans, and questions to the language model. Every number comes from GET /ops/intelligence; nothing is computed
// here. A plan is only sent after the moderator confirms it, through the existing assignment API.

import React, { useEffect, useState } from "react";
import { AlertTriangle, Check, Loader2, Minus, Plus, Send } from "lucide-react";
import {
  askIntelligence, createAssignment, getIntelligence, sendSupportTeam,
  type Intelligence, type RescuePlan, type Words,
} from "@/services/operations";
import { CAPABILITY_TEXT } from "./SelectionCard";
import type { PlanOverlay } from "../CommandMap";
import { errorText, makeTr, n } from "./ccShared";

type Act = (write: () => Promise<unknown>) => Promise<unknown>;

interface Props {
  groupId: string;
  /** Changes when teams or the request change, so the plans are recalculated. */
  refreshKey: string;
  bn: boolean;
  act: Act;
  say: (kind: "ok" | "error", text: string) => void;
  onPlan: (plan: PlanOverlay | null) => void;
}

const BASIS: Record<string, { en: string; bn: string; cls: string }> = {
  reported: { en: "Reported", bn: "জানানো", cls: "bg-[#FEF6E0] text-[#7A5200]" },
  verified: { en: "Verified", bn: "যাচাইকৃত", cls: "bg-rk-brand-soft text-rk-brand-strong" },
  estimated: { en: "Estimated", bn: "আনুমানিক", cls: "bg-rk-secondary text-rk-ink" },
  unknown: { en: "Unknown", bn: "অজানা", cls: "border border-dashed border-rk-muted text-rk-muted" },
};
const CRITERIA: Record<string, [string, string]> = {
  capability: ["Team capability", "দলের দক্ষতা"],
  response: ["Response time", "সাড়ার সময়"],
  care: ["Vulnerable people", "ঝুঁকিতে থাকা মানুষ"],
  capacity: ["Capacity", "সামর্থ্য"],
  route: ["Route confidence", "পথের নির্ভরযোগ্যতা"],
  redundancy: ["Backup", "বিকল্প ব্যবস্থা"],
  simplicity: ["Easy to coordinate", "সমন্বয় সহজ"],
};
const UNAVAILABLE: Record<string, [string, string]> = {
  not_configured: ["The AI assistant is not switched on for this server. The plans above do not need it.", "এই সার্ভারে এআই সহকারী চালু নেই। ওপরের পরিকল্পনাগুলোর জন্য এটি লাগে না।"],
  rate_limited: ["Too many questions in a minute. Try again shortly.", "এক মিনিটে অনেক প্রশ্ন হয়েছে। একটু পরে চেষ্টা করুন।"],
  timeout: ["The AI assistant took too long. The plans above are unaffected.", "এআই সহকারী দেরি করছে। ওপরের পরিকল্পনাগুলো ঠিক আছে।"],
  rejected: ["The AI's answer did not match the calculated facts, so it was not shown. Use the plan details above.", "এআই-এর উত্তর হিসাব করা তথ্যের সঙ্গে মেলেনি, তাই দেখানো হয়নি। ওপরের বিবরণ দেখুন।"],
  unavailable: ["The AI assistant could not be reached. The plans above are unaffected.", "এআই সহকারীকে পাওয়া যাচ্ছে না। ওপরের পরিকল্পনাগুলো ঠিক আছে।"],
};

export function OpsAssistant({ groupId, refreshKey, bn, act, say, onPlan }: Props) {
  const tr = makeTr(bn);
  const t = (w: Words) => (bn ? w.bn : w.en);
  const [data, setData] = useState<Intelligence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  /** Plan id -> team id the moderator put in as lead instead of the suggested one. */
  const [leadOverride, setLeadOverride] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [talk, setTalk] = useState<{ q: string; a: string; ai: boolean }[]>([]);

  useEffect(() => {
    setTalk([]);
    setPlanId(null);
    setLeadOverride({});
    setData(null);
  }, [groupId]);

  useEffect(() => {
    let alive = true;
    setError(null);
    setConfirming(false);
    getIntelligence(groupId)
      .then((r) => {
        if (!alive) return;
        setData(r);
        setPlanId((cur) => (r.plans.some((p) => p.id === cur) ? cur : r.plans[0]?.id ?? null));
      })
      .catch((e) => alive && setError(errorText(e, tr)));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, refreshKey]);

  const plan = data?.plans.find((p) => p.id === planId) ?? null;
  const free = data?.teams.filter((x) => x.available) ?? [];
  const lead = plan?.teams[0] ?? null;
  const overrideId = plan ? leadOverride[plan.id] : undefined;
  const override = overrideId && overrideId !== lead?.team_id ? free.find((x) => x.team_id === overrideId) ?? null : null;
  const sendingTeam = override ? { team_id: override.team_id, name: override.name } : lead;

  useEffect(() => {
    if (!data || !plan) return void onPlan(null);
    onPlan({
      point: data.point,
      teams: override && override.position
        ? [{ name: override.name, color: override.color, position: override.position, route: null, alternative: null, label: tr(`Proposed: ${override.name}`, `প্রস্তাবিত: ${override.name}`) }]
        : plan.teams.map((m) => ({
            name: m.name, color: m.color, position: m.position, route: m.route, alternative: m.alternative,
            label: tr(`Proposed: ${m.name} · ${(m.distance_m / 1000).toFixed(0)} km · ~${mins(m.eta_s)} min`, `প্রস্তাবিত: ${m.name} · ${n((m.distance_m / 1000).toFixed(0), bn)} কিমি · ~${n(mins(m.eta_s), bn)} মিনিট`),
          })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, planId, overrideId, bn]);
  useEffect(() => () => onPlan(null), [onPlan]);

  const authorise = async () => {
    if (!plan || !sendingTeam) return;
    setBusy(true);
    try {
      const support = !override && plan.teams.length > 1 ? ` Support planned: ${plan.teams.slice(1).map((m) => m.name).join(", ")}.` : "";
      const note = override ? `Plan ${plan.id} (suitability ${plan.score}), lead team changed by the moderator.` : `Plan ${plan.id} (suitability ${plan.score}).${support}`;
      const road = !override && lead?.distance_source === "road" && lead.route ? { coords: lead.route, km: lead.distance_m / 1000, min: lead.eta_s / 60, estimated: false } : undefined;
      await act(() => createAssignment(sendingTeam.team_id, groupId, road, note));
      say("ok", tr(`${sendingTeam.name} assigned. Waiting for the team to accept.`, `${sendingTeam.name}-কে দায়িত্ব দেওয়া হয়েছে। দলের সাড়ার অপেক্ষা।`));
      setConfirming(false);
    } catch (e) {
      say("error", errorText(e, tr));
    } finally {
      setBusy(false);
    }
  };

  const [supportId, setSupportId] = useState<string | null>(null);
  const support = async (teamId: string, name: string) => {
    if (!data) return;
    setBusy(true);
    try {
      await act(() => sendSupportTeam(teamId, groupId, data.point));
      say("ok", tr(`${name} is going as support.`, `${name} সহায়ক দল হিসেবে যাচ্ছে।`));
      setSupportId(null);
    } catch (e) {
      say("error", errorText(e, tr));
    } finally {
      setBusy(false);
    }
  };

  const send = async (text: string) => {
    const q = text.trim();
    if (q.length < 2 || asking) return;
    setAsking(true);
    setQuestion("");
    try {
      const r = await askIntelligence(groupId, q, bn ? "bn" : "en");
      const why = UNAVAILABLE[r.reason] ?? UNAVAILABLE.unavailable;
      setTalk((old) => [...old, { q, a: r.source === "ai" && r.text ? r.text : tr(...why), ai: r.source === "ai" }]);
    } catch (e) {
      setTalk((old) => [...old, { q, a: errorText(e, tr), ai: false }]);
    } finally {
      setAsking(false);
    }
  };

  if (error) return <p role="alert" className="mt-3 rounded-xl bg-rk-danger-soft px-3 py-2 text-[13px] font-semibold text-rk-danger">{error}</p>;
  if (!data) return <p className="mt-4 flex items-center gap-2 text-[13px] text-rk-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{tr("Assessing the request and checking roads…", "অনুরোধ যাচাই ও রাস্তা দেখা হচ্ছে…")}</p>;

  const h = "text-[14.5px] font-extrabold text-rk-forest";
  const box = "group rounded-2xl border border-rk-line bg-white";
  const summary = `flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 ${h}`;
  const prompts = plan
    ? [tr(`Why is Plan ${data.plans[0].id} recommended?`, `পরিকল্পনা ${data.plans[0].id} কেন সুপারিশ করা হলো?`), tr("What if the road becomes inaccessible?", "রাস্তা বন্ধ হলে কী হবে?"), tr("Which free team has a boat?", "কোন খালি দলের নৌকা আছে?"), tr("What are the biggest risks?", "সবচেয়ে বড় ঝুঁকি কী?")]
    : [tr("What information is missing?", "কোন তথ্য নেই?")];
  const assignment = data.assignment;
  const canSupport = assignment?.status === "accepted" && data.kind === "sos" && !data.demo;

  return (
    <div className="mt-3 space-y-3" data-testid="ops-assistant">
      <details open className={box}>
        <summary className={summary}>{tr("Situation", "পরিস্থিতি")}</summary>
        <div className="space-y-2 px-3 pb-3">
          {data.assessment.hazards.map((x) => (
            <p key={x.en} className="flex gap-2 rounded-xl bg-rk-danger-soft px-2.5 py-1.5 text-[12.5px] font-semibold text-rk-danger"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t(x)}</p>
          ))}
          <dl className="space-y-1.5">
            {data.assessment.facts.map((f) => (
              <div key={f.key} className="text-[12.5px]">
                <dt className="flex items-center justify-between gap-2 text-rk-muted">{t(f.label)}<span className={`shrink-0 rounded-full px-1.5 py-px text-[10.5px] font-bold ${BASIS[f.basis].cls}`}>{BASIS[f.basis][bn ? "bn" : "en"]}</span></dt>
                <dd className="font-semibold text-rk-ink">{t(f.value)}</dd>
              </div>
            ))}
          </dl>
          {data.assessment.missing.length > 0 && (
            <div>
              <p className="text-[12px] font-bold text-rk-forest">{tr("Not known", "জানা নেই")}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] text-rk-muted">{data.assessment.missing.map((m) => <li key={m.en}>{t(m)}</li>)}</ul>
            </div>
          )}
        </div>
      </details>

      <details className={box}>
        <summary className={summary}>{tr(`Teams (${free.length} free)`, `দল (${n(free.length, bn)}টি খালি)`)}</summary>
        <ul className="space-y-1.5 px-3 pb-3" data-testid="ops-team-comparison">
          {data.teams.map((x) => (
            <li key={x.team_id} className={`rounded-xl border border-rk-line px-2.5 py-2 text-[12.5px] ${x.available ? "bg-white" : "bg-rk-page text-rk-muted"}`}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-bold text-rk-forest">{x.name}</span>
                <span className="shrink-0 font-semibold">{x.available ? tr("Free", "খালি") : tr("Not available", "খালি নেই")}</span>
              </span>
              <span className="mt-0.5 block text-rk-muted">
                {x.capabilities.length ? x.capabilities.map((c) => CAPABILITY_TEXT[c]?.[bn ? "bn" : "en"] ?? c).join(", ") : tr("No capabilities recorded", "দক্ষতা নথিভুক্ত নেই")}
                {" · "}{x.size ? tr(`${x.size} rescuers`, `${n(x.size, bn)} জন`) : tr("size not recorded", "আকার জানা নেই")}
              </span>
              {x.available && x.travel ? (
                <span className="mt-0.5 block text-rk-ink">
                  {x.travel.source === "road"
                    ? tr(`${km(x.travel.distance_m)} km by road, about ${mins(x.travel.eta_s)} min`, `সড়কপথে ${n(km(x.travel.distance_m), bn)} কিমি, প্রায় ${n(mins(x.travel.eta_s), bn)} মিনিট`)
                    : tr(`No road route found. About ${km(x.travel.distance_m)} km, ${mins(x.travel.eta_s)} min (estimated)`, `সড়কপথ পাওয়া যায়নি। প্রায় ${n(km(x.travel.distance_m), bn)} কিমি, ${n(mins(x.travel.eta_s), bn)} মিনিট (আনুমানিক)`)}
                  {" · "}{tr(`${km(x.straight_m ?? 0)} km straight line`, `সোজা ${n(km(x.straight_m ?? 0), bn)} কিমি`)}
                </span>
              ) : <span className="mt-0.5 block">{x.unavailable_reason}</span>}
              {canSupport && x.available && (
                supportId === x.team_id
                  ? <span className="mt-1.5 flex gap-1.5">
                      <button type="button" disabled={busy} onClick={() => void support(x.team_id, x.name)} className="min-h-9 flex-1 rounded-lg bg-rk-brand px-2 text-[12px] font-bold text-white disabled:opacity-50">{tr("Confirm: send as support", "নিশ্চিত: সহায়ক হিসেবে পাঠান")}</button>
                      <button type="button" onClick={() => setSupportId(null)} className="min-h-9 rounded-lg border border-rk-line px-2 text-[12px] font-bold text-rk-forest">{tr("Cancel", "বাতিল")}</button>
                    </span>
                  : <button type="button" onClick={() => setSupportId(x.team_id)} className="mt-1.5 min-h-9 w-full rounded-lg border border-rk-line text-[12px] font-bold text-rk-forest hover:bg-rk-secondary">{tr("Send as support team", "সহায়ক দল হিসেবে পাঠান")}</button>
              )}
            </li>
          ))}
          {data.teams.length === 0 && <li className="text-[12.5px] text-rk-muted">{tr("No teams are registered for this request.", "এই অনুরোধের জন্য কোনো দল নেই।")}</li>}
        </ul>
      </details>

      <div>
        <h4 className={h}>{tr("Rescue plans", "উদ্ধার পরিকল্পনা")}</h4>
        {data.no_plan && <p className="mt-2 rounded-2xl bg-rk-page p-3 text-[13px] text-rk-ink">{assignment ? tr(`${assignment.team_name} is on this request (${assignment.status === "assigned" ? "waiting for the team to accept" : "accepted"}).`, `${assignment.team_name} এই অনুরোধে আছে (${assignment.status === "assigned" ? "দলের গ্রহণের অপেক্ষা" : "গ্রহণ করেছে"})।`) : t(data.no_plan)}</p>}
        <ul className="mt-2 space-y-2">
          {data.plans.map((p) => (
            <li key={p.id}>
              <PlanCard plan={p} on={p.id === planId} bn={bn} onPick={() => { setPlanId(p.id); setConfirming(false); }} />
            </li>
          ))}
        </ul>
        {data.plans.length > 0 && <p className="mt-2 text-[11.5px] leading-snug text-rk-muted">{t(data.method.note)} {tr(`Times assume ${data.method.planning_speed_kmh} km/h in flood conditions.`, `সময় বন্যায় ঘণ্টায় ${n(data.method.planning_speed_kmh, bn)} কিমি ধরে।`)}</p>}
      </div>

      {plan && sendingTeam && (
        <div className="rounded-2xl border-2 border-rk-brand bg-rk-brand-soft p-3">
          <label className="block text-[12.5px] font-bold text-rk-forest">
            {tr("Lead team", "প্রধান দল")}
            <select value={sendingTeam.team_id} onChange={(e) => { setLeadOverride((o) => ({ ...o, [plan.id]: e.target.value })); setConfirming(false); }} className="mt-1 h-11 w-full rounded-xl border border-rk-line bg-white px-2 text-[13.5px] font-semibold text-rk-forest">
              {free.map((x) => <option key={x.team_id} value={x.team_id}>{x.name}{x.team_id === lead?.team_id ? tr(" (as planned)", " (পরিকল্পনা অনুযায়ী)") : ""}</option>)}
            </select>
          </label>
          {!confirming ? (
            <button type="button" data-testid="ops-review" onClick={() => setConfirming(true)} className="mt-2.5 min-h-12 w-full rounded-xl bg-rk-brand px-3 text-[15px] font-extrabold text-white hover:bg-rk-brand-strong">
              {tr(`Review and authorise Plan ${plan.id}`, `পরিকল্পনা ${plan.id} দেখে অনুমোদন করুন`)}
            </button>
          ) : (
            <div className="mt-2.5" role="group" aria-label={tr("Confirm dispatch", "পাঠানো নিশ্চিত করুন")}>
              <p className="text-[13px] text-rk-forest">
                {tr(`You are assigning ${sendingTeam.name} to this request. The team is notified and must accept.`, `আপনি এই অনুরোধে ${sendingTeam.name}-কে দায়িত্ব দিচ্ছেন। দলকে জানানো হবে এবং তাদের গ্রহণ করতে হবে।`)}
                {!override && plan.teams.length > 1 && " " + (data.demo
                  ? tr(`${plan.teams[1].name} is planned as support. Demo requests take one team, so only the lead is sent.`, `${plan.teams[1].name} সহায়ক হিসেবে পরিকল্পিত। ডেমো অনুরোধে একটি দলই যায়, তাই শুধু প্রধান দল যাবে।`)
                  : tr(`Only the lead is sent now. Once it accepts, send ${plan.teams[1].name} as support from the Teams list here.`, `এখন শুধু প্রধান দল যাবে। তারা গ্রহণ করলে এখানকার দলের তালিকা থেকে ${plan.teams[1].name}-কে সহায়ক হিসেবে পাঠান।`))}
              </p>
              <div className="mt-2 flex gap-2">
                <button type="button" data-testid="ops-confirm" disabled={busy} onClick={() => void authorise()} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-rk-brand px-3 text-[15px] font-extrabold text-white hover:bg-rk-brand-strong disabled:opacity-50">
                  {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{tr(`Confirm: send ${sendingTeam.name}`, `নিশ্চিত: ${sendingTeam.name} পাঠান`)}
                </button>
                <button type="button" onClick={() => setConfirming(false)} className="min-h-12 rounded-xl border border-rk-line bg-white px-3 text-[14px] font-bold text-rk-forest">{tr("Back", "ফিরে যান")}</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="rounded-2xl border border-rk-line bg-white p-3">
        <h4 className={h}>{tr("Ask the assistant", "সহকারীকে জিজ্ঞাসা করুন")}</h4>
        <div aria-live="polite" className="space-y-2">
          {talk.map((m, i) => (
            <div key={i} className="mt-2 text-[12.5px]">
              <p className="font-bold text-rk-forest">{m.q}</p>
              <p className={`mt-1 whitespace-pre-line rounded-xl px-2.5 py-2 ${m.ai ? "bg-rk-brand-soft text-rk-ink" : "bg-rk-page text-rk-muted"}`}>{m.a}</p>
              {m.ai && <p className="mt-0.5 text-[10.5px] text-rk-muted">{tr("Written by AI from the calculated plans. Check before acting.", "হিসাব করা পরিকল্পনা থেকে এআই-এর লেখা। কাজের আগে যাচাই করুন।")}</p>}
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {prompts.map((p) => <button key={p} type="button" disabled={asking} onClick={() => void send(p)} className="min-h-9 rounded-full border border-rk-line px-2.5 text-left text-[11.5px] font-semibold text-rk-forest hover:bg-rk-secondary disabled:opacity-50">{p}</button>)}
        </div>
        <form className="mt-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void send(question); }}>
          <input value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} aria-label={tr("Your question about this request", "এই অনুরোধ নিয়ে আপনার প্রশ্ন")} placeholder={tr("Type a question", "প্রশ্ন লিখুন")} className="h-11 min-w-0 flex-1 rounded-xl border border-rk-line bg-white px-3 text-[13px] text-rk-ink focus:border-rk-brand focus:outline-none" />
          <button type="submit" disabled={asking || question.trim().length < 2} aria-label={tr("Ask", "জিজ্ঞাসা করুন")} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rk-forest text-white disabled:opacity-40">
            {asking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
          </button>
        </form>
      </div>
    </div>
  );
}

const mins = (s: number) => Math.max(1, Math.round(s / 60));
const km = (m: number) => (m / 1000).toFixed(m < 10_000 ? 1 : 0);

function PlanCard({ plan, on, bn, onPick }: { plan: RescuePlan; on: boolean; bn: boolean; onPick: () => void }) {
  const tr = makeTr(bn);
  const t = (w: Words) => (bn ? w.bn : w.en);
  const list = (title: string, items: Words[], Icon: typeof Plus, color: string) =>
    items.length > 0 && (
      <div className="mt-2.5">
        <p className="text-[12px] font-bold text-rk-forest">{title}</p>
        <ul className="mt-1 space-y-1">{items.map((x) => <li key={x.en} className="flex gap-1.5 text-[12px] leading-snug text-rk-ink"><Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${color}`} aria-hidden="true" />{t(x)}</li>)}</ul>
      </div>
    );
  return (
    <div data-testid="ops-plan" data-plan={plan.id} className={`rounded-2xl border-2 bg-white ${on ? "border-rk-forest" : "border-rk-line"}`}>
      <button type="button" aria-pressed={on} onClick={onPick} className="flex w-full items-start gap-2.5 p-3 text-left">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[15px] font-extrabold ${on ? "bg-rk-forest text-white" : "bg-rk-page text-rk-forest"}`}>{plan.id}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-extrabold leading-tight text-rk-forest">{plan.labels.map(t).join(" · ")}</span>
          <span className="mt-0.5 block text-[12.5px] text-rk-ink">{plan.teams.map((m) => m.name).join(" + ")}</span>
          <span className="mt-0.5 block text-[12px] text-rk-muted">{tr(`First team in about ${mins(plan.first_eta_s)} min`, `প্রথম দল প্রায় ${n(mins(plan.first_eta_s), bn)} মিনিটে`)}</span>
          {plan.recommended && <span className="mt-1 inline-block rounded-full bg-rk-brand-soft px-2 py-0.5 text-[11px] font-bold text-rk-brand-strong">{tr("Recommended", "সুপারিশকৃত")}</span>}
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[24px] font-extrabold leading-none tabular-nums text-rk-forest">{n(plan.score, bn)}</span>
          <span className="block text-[10px] text-rk-muted">{tr("suitability", "উপযুক্ততা")}</span>
        </span>
      </button>
      {on && (
        <div className="border-t border-rk-line px-3 pb-3 pt-2">
          <p className="text-[12.5px] font-semibold text-rk-forest">{t(plan.why)}</p>
          <ul className="mt-2 space-y-1.5">
            {plan.teams.map((m) => (
              <li key={m.team_id} className="rounded-xl bg-rk-page px-2.5 py-1.5 text-[12px]">
                <span className="font-bold text-rk-forest">{m.name}</span>: {t(m.responsibility)}
                <span className="mt-0.5 block text-rk-muted">
                  {m.distance_source === "road" ? tr(`${km(m.distance_m)} km by road`, `সড়কপথে ${n(km(m.distance_m), bn)} কিমি`) : tr(`about ${km(m.distance_m)} km, estimated`, `প্রায় ${n(km(m.distance_m), bn)} কিমি, আনুমানিক`)}
                  {" · "}{tr(`~${mins(m.eta_s)} min`, `~${n(mins(m.eta_s), bn)} মিনিট`)}
                  {m.dry_road_s != null && ` · ${tr(`${mins(m.dry_road_s)} min on a dry road`, `শুকনো রাস্তায় ${n(mins(m.dry_road_s), bn)} মিনিট`)}`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-rk-muted">
            {plan.resources.rescuers != null ? tr(`${plan.resources.rescuers} rescuers for ${plan.resources.people} people`, `${n(plan.resources.people, bn)} জনের জন্য ${n(plan.resources.rescuers, bn)} জন উদ্ধারকারী`) : tr(`${plan.resources.people} people; rescuer count not recorded`, `${n(plan.resources.people, bn)} জন; উদ্ধারকারীর সংখ্যা জানা নেই`)}
            {plan.resources.equipment.length > 0 && ` · ${plan.resources.equipment.join(", ")}`}
          </p>
          {list(tr("Advantages", "সুবিধা"), plan.pros, Check, "text-rk-brand")}
          {list(tr("Disadvantages", "অসুবিধা"), plan.cons, Minus, "text-[#9A6300]")}
          {list(tr("Risks", "ঝুঁকি"), plan.risks, AlertTriangle, "text-rk-danger")}
          {list(tr("If things change", "পরিস্থিতি বদলালে"), plan.contingencies, Plus, "text-rk-forest")}
          <div className="mt-2.5">
            <p className="text-[12px] font-bold text-rk-forest">{tr("How the score is made", "স্কোর যেভাবে হয়েছে")}</p>
            <ul className="mt-1 space-y-1">
              {plan.breakdown.map((b) => (
                <li key={b.key} className="flex items-center gap-2 text-[11.5px]">
                  <span className="w-[112px] shrink-0 text-rk-ink">{tr(...(CRITERIA[b.key] ?? [b.key, b.key]))}</span>
                  <span aria-hidden="true" className="h-1.5 flex-1 overflow-hidden rounded-full bg-rk-page"><span className="block h-full rounded-full bg-rk-brand" style={{ width: `${(100 * b.points) / b.weight}%` }} /></span>
                  <span className="w-12 shrink-0 text-right tabular-nums text-rk-muted">{n(Math.round(b.points), bn)}/{n(b.weight, bn)}</span>
                </li>
              ))}
            </ul>
            {plan.reach < 1 && <p className="mt-1 text-[11.5px] text-rk-muted">{tr(`Multiplied by ${plan.reach} because the first team arrives after the waiting limit.`, `প্রথম দল অপেক্ষার সীমার পরে পৌঁছাবে বলে ${n(plan.reach, bn)} দিয়ে গুণ করা হয়েছে।`)}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
