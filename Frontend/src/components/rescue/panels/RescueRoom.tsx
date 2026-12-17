"use client";

// The dispatcher's three-step view of the Command centre: who needs help (queue on the left), which team goes
// (panel on the right, one green button) and what the teams are doing (cards under the map). Everything here
// reads the shared ops state and writes through the same assignment API as the SOS tools.

import { OpsAssistant } from "./OpsAssistant";
import RequestAnswers from "../RequestAnswers";
import type { PlanOverlay } from "../CommandMap";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, MousePointerClick } from "lucide-react";
import {
  createAssignment, getRecommendations,
  type OpsPerson, type OpsState, type OpsTeam, type Recommendation, type Recommendations,
} from "@/services/operations";
import { roadRoute, type RoadRoute } from "@/services/routing";
import { NEED_TEXT, PRIORITY_RANK, PRIORITY_STYLE, VULNERABLE_TEXT, type ShortNeed } from "@/lib/rescueLabels";
import type { Vulnerable } from "@/services/rescue";
import { errorText, makeTr, n, personLabel, placeText, statusText, type Tr } from "./ccShared";

const needWords = (p: OpsPerson, bn: boolean, tr: Tr) =>
  p.needs.map((x) => NEED_TEXT[x as ShortNeed]?.[bn ? "bn" : "en"] ?? tr("Other help", "অন্য সাহায্য")).join(", ") || tr("Need not recorded", "প্রয়োজন জানা নেই");
const peopleText = (p: OpsPerson, bn: boolean, tr: Tr) => tr(`${p.people} ${p.people === 1 ? "person" : "people"}`, `${n(p.people, bn)} জন`);
const demoChip = (tr: Tr) => <span className="rounded-full bg-rk-secondary px-2 py-0.5 text-[11px] font-bold text-rk-muted">{tr("Demo", "ডেমো")}</span>;
const priorityChip = (p: OpsPerson, bn: boolean) => (
  <span className="rounded-full px-2 py-0.5 text-[12px] font-bold" style={{ background: PRIORITY_STYLE[p.priority].soft, color: p.priority === "urgent" ? "#8A4B00" : PRIORITY_STYLE[p.priority].color }}>
    {PRIORITY_STYLE[p.priority][bn ? "bn" : "en"]}
  </span>
);

export function StepBar({ step, bn }: { step: 1 | 2 | 3; bn: boolean }) {
  const tr = makeTr(bn);
  const steps = [
    [tr("Choose who needs help", "কার সাহায্য লাগবে বেছে নিন"), tr("Most urgent is on top", "সবচেয়ে জরুরি সবার ওপরে")],
    [tr("Send a team", "দল পাঠান"), tr("Press the green button", "সবুজ বোতাম চাপুন")],
    [tr("Watch the map", "মানচিত্রে নজর রাখুন"), tr("Until everyone is safe", "সবাই নিরাপদ না হওয়া পর্যন্ত")],
  ];
  return (
    <ol className="grid grid-cols-3 gap-3" aria-label={tr("Steps", "ধাপ")}>
      {steps.map(([title, hint], i) => {
        const on = i + 1 === step;
        return (
          <li key={title} aria-current={on ? "step" : undefined} className={`flex items-center gap-3 rounded-2xl border-2 px-3 py-2 ${on ? "border-rk-brand bg-rk-brand-soft" : "border-rk-line bg-white"}`}>
            <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-extrabold text-white ${on ? "bg-rk-brand" : "bg-rk-forest"}`}>{n(i + 1, bn)}</span>
            <span className="min-w-0">
              <span className="block text-[15px] font-extrabold leading-tight text-rk-forest">{title}</span>
              <span className="hidden text-[12.5px] text-rk-muted xl:block">{hint}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

type QueueTab = "waiting" | "sent" | "safe";

export function RequestQueue({ state, bn, selectedId, onSelect }: { state: OpsState; bn: boolean; selectedId: string | null; onSelect: (id: string) => void }) {
  const tr = makeTr(bn);
  const [tab, setTab] = useState<QueueTab>("waiting");
  // A demo coordinator can only act on demo requests, so those lead their list; a real one sees real requests first.
  const demoFirst = state.viewer.kind === "demo_moderator" ? -1 : 1;
  const waiting = useMemo(
    () => state.people
      .filter((p) => !p.assignment && p.status === "available")
      .sort((a, b) => demoFirst * (Number(a.demo) - Number(b.demo)) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || (b.waiting_min ?? 0) - (a.waiting_min ?? 0)),
    [state.people, demoFirst]
  );
  const sent = state.people.filter((p) => p.assignment || (p.team_id && p.status !== "available" && p.status !== "completed" && p.status !== "cancelled"));
  const safe = (state.assignments ?? []).filter((a) => a.status === "rescued");
  const tabs: [QueueTab, string, number][] = [
    ["waiting", tr("Waiting", "অপেক্ষায়"), waiting.length],
    ["sent", tr("Team sent", "দল গেছে"), sent.length],
    ["safe", tr("Safe", "নিরাপদ"), safe.length],
  ];
  const list = tab === "waiting" ? waiting : tab === "sent" ? sent : [];
  return (
    <div className="px-3 pb-3" data-testid="request-queue">
      <div className="flex gap-1 rounded-xl bg-rk-page p-1" role="group" aria-label={tr("Requests by state", "অবস্থা অনুযায়ী অনুরোধ")}>
        {tabs.map(([id, label, count]) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={`min-h-10 flex-1 rounded-lg px-1 text-[13px] font-bold ${tab === id ? "bg-rk-forest text-white" : "text-rk-forest hover:bg-white"}`}>
            {label} {n(count, bn)}
          </button>
        ))}
      </div>
      <ul className="mt-2.5 space-y-2.5">
        {list.slice(0, 50).map((p, i) => {
          const on = p.id === selectedId;
          return (
            <li key={p.id}>
              <button type="button" onClick={() => onSelect(p.id)} aria-pressed={on} data-testid="queue-request" className={`flex w-full gap-3 rounded-2xl border-2 p-3 text-left transition-colors ${on ? "border-rk-forest bg-rk-brand-soft" : "border-rk-line bg-white hover:border-rk-brand"}`}>
                <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[15px] font-extrabold text-white" style={{ background: PRIORITY_STYLE[p.priority].color }}>{n(i + 1, bn)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15.5px] font-extrabold leading-tight text-rk-forest">{personLabel(p, tr)}</span>
                  <span className="mt-1 flex flex-wrap gap-1.5">{priorityChip(p, bn)}{p.demo && demoChip(tr)}</span>
                  <span className="mt-1 block text-[14px] font-semibold text-rk-ink">{needWords(p, bn, tr)}</span>
                  <span className="mt-0.5 block text-[13px] text-rk-muted">
                    {peopleText(p, bn, tr)}
                    {p.waiting_min != null && tr(`, waiting ${Math.round(p.waiting_min)} min`, `, ${n(Math.round(p.waiting_min), bn)} মিনিট অপেক্ষায়`)}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {tab === "safe" && safe.map((a) => (
          <li key={a.id} className="rounded-2xl border-2 border-rk-line bg-white p-3">
            <span className="block text-[14.5px] font-extrabold text-rk-forest">{a.group.label || a.reference}</span>
            <span className="mt-0.5 block text-[13px] text-rk-muted">{a.team.name} · {tr(`${a.outcome?.people_helped ?? a.group.people} helped`, `${n(a.outcome?.people_helped ?? a.group.people, bn)} জনকে সাহায্য`)}</span>
            {a.demo && <span className="mt-1 inline-block">{demoChip(tr)}</span>}
          </li>
        ))}
        {(tab === "safe" ? safe.length : list.length) === 0 && (
          <li className="rounded-2xl border border-dashed border-rk-line px-3 py-6 text-center text-[14px] text-rk-muted">
            {tab === "waiting" ? tr("Nobody is waiting for a team right now.", "এখন কেউ দলের অপেক্ষায় নেই।") : tab === "sent" ? tr("No team has been sent yet.", "এখনো কোনো দল পাঠানো হয়নি।") : tr("No rescue was completed in the last 24 hours.", "গত ২৪ ঘণ্টায় কোনো উদ্ধার শেষ হয়নি।")}
          </li>
        )}
      </ul>
      {tab === "waiting" && waiting.length > 1 && <p className="mt-2.5 text-[12.5px] text-rk-muted">{tr("Most urgent first, then the longest wait.", "সবচেয়ে জরুরি আগে, তারপর যিনি বেশি সময় অপেক্ষায়।")}</p>}
    </div>
  );
}

function TeamBadge({ name, color }: { name: string; color: string | null }) {
  const letter = name.replace(/^(rescue\s+)?team\s+/i, "").trim().charAt(0).toUpperCase() || "T";
  return <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[15px] font-extrabold text-white" style={{ background: color || "#173D32" }}>{letter}</span>;
}

type Act = (write: () => Promise<unknown>) => Promise<unknown>;

export function DispatchPanel({ state, personId, bn, act, say, onPreview, onPlan, onOpenSos }: {
  state: OpsState | null;
  personId: string | null;
  bn: boolean;
  act: Act;
  say: (kind: "ok" | "error", text: string) => void;
  onPreview: (route: [number, number][] | null) => void;
  /** The plan being considered in the operations assistant, for the map. */
  onPlan: (plan: PlanOverlay | null) => void;
  onOpenSos: () => void;
}) {
  const tr = makeTr(bn);
  const person = state?.people.find((p) => p.id === personId) ?? null;
  const open = !!person && !person.assignment && person.status === "available";
  const [recs, setRecs] = useState<Recommendations | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const routes = useRef<Record<string, RoadRoute>>({});
  const [route, setRoute] = useState<RoadRoute | null>(null);
  const [view, setView] = useState<"quick" | "plans">("quick");
  const planning = view === "plans" && !!state?.viewer && (state.viewer.kind === "moderator" || state.viewer.kind === "demo_moderator");
  const id = person?.id;
  const freeKey = state?.teams.filter((t) => t.status === "available" && !t.assignment).map((t) => t.id).sort().join(",");

  useEffect(() => {
    setRecs(null);
    setError(null);
    setChosen(null);
    routes.current = {};
    if (!id || !open) return;
    let alive = true;
    getRecommendations(id)
      .then((r) => {
        if (!alive) return;
        setRecs(r);
        setChosen(r.recommendations[0]?.team_id ?? r.other_free[0]?.team_id ?? null);
      })
      .catch((e) => alive && setError(errorText(e, tr)));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, open, freeKey]);

  const free: Recommendation[] = recs ? [...recs.recommendations, ...recs.other_free] : [];
  const pick = free.find((r) => r.team_id === chosen) ?? null;
  const lng = person?.lng, lat = person?.lat;
  const from = pick ? state?.teams.find((t) => t.id === pick.team_id)?.position ?? pick.position : null;
  const fromKey = from ? `${from.lng},${from.lat}` : "";
  useEffect(() => {
    setRoute(null);
    onPreview(null);
    if (planning || !chosen || !from || lng == null || lat == null) return;
    let alive = true;
    roadRoute(from, { lng, lat })
      .then((r) => {
        if (!alive || !r) return;
        routes.current[chosen] = r;
        setRoute(r);
        onPreview(r.coords);
      })
      .catch(() => undefined);
    return () => { alive = false; onPreview(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, fromKey, lng, lat, onPreview, planning]);

  const send = async () => {
    if (!person || !pick) return;
    setBusy(true);
    try {
      const r = routes.current[pick.team_id];
      await act(() => createAssignment(pick.team_id, person.id, r && !r.estimated ? r : undefined));
      say("ok", tr(`${pick.name} assigned. Waiting for the team to accept.`, `${pick.name}-কে দায়িত্ব দেওয়া হয়েছে। দলের সাড়ার অপেক্ষা।`));
    } catch (e) {
      say("error", errorText(e, tr));
    } finally {
      setBusy(false);
    }
  };

  const shell = "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-rk-line bg-white shadow-sm";
  const label = tr("Send a team", "দল পাঠান");
  if (!state || !person) {
    return (
      <aside aria-label={label} data-testid="dispatch-panel" className={`${shell} items-center justify-center p-6 text-center`}>
        <MousePointerClick className="h-10 w-10 text-rk-brand" aria-hidden="true" />
        <h3 className="mt-3 text-[18px] font-extrabold text-rk-forest">{tr("Choose who needs help", "কার সাহায্য লাগবে বেছে নিন")}</h3>
        <p className="mt-1 text-[14px] text-rk-muted">{tr("Pick a request from the list or a pin on the map. The teams that can go will show here.", "তালিকা থেকে একটি অনুরোধ বা মানচিত্রের একটি পিন বেছে নিন। যে দলগুলো যেতে পারে সেগুলো এখানে দেখা যাবে।")}</p>
      </aside>
    );
  }

  const km = route && !route.estimated ? route.km : pick ? pick.distance_m / 1000 : null;
  const byRoad = (route && !route.estimated) || pick?.distance_source === "road";
  const assignedTeam = person.assignment ? state.teams.find((t) => t.id === person.assignment?.team_id) : null;
  const place = placeText(person);
  const moderator = state.viewer.kind === "moderator" || state.viewer.kind === "demo_moderator";
  return (
    <aside aria-label={label} data-testid="dispatch-panel" className={shell}>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="flex flex-wrap items-center gap-2">
          {priorityChip(person, bn)}
          {person.demo && demoChip(tr)}
          {person.waiting_min != null && <span className="ml-auto text-[13px] text-rk-muted">{tr(`Asked ${Math.round(person.waiting_min)} min ago`, `${n(Math.round(person.waiting_min), bn)} মিনিট আগে জানিয়েছেন`)}</span>}
        </div>
        <h3 className="mt-2 text-[22px] font-extrabold leading-tight text-rk-forest">{personLabel(person, tr)}</h3>
        <p className="mt-1 text-[16px] font-bold text-rk-ink">{needWords(person, bn, tr)}</p>
        <p className="mt-0.5 text-[14px] text-rk-muted">
          {peopleText(person, bn, tr)}
          {place && place !== personLabel(person, tr) ? ` · ${place}` : ""}
          {person.vulnerable.length > 0 ? ` · ${person.vulnerable.map((v) => VULNERABLE_TEXT[v as Vulnerable]?.[bn ? "bn" : "en"] ?? v).join(", ")}` : ""}
        </p>
        {moderator && (person.quick_answers || person.ai_summary) && (
          <div className="mt-3"><RequestAnswers request={person} bn={bn} /></div>
        )}

        {moderator && (
          <div role="group" aria-label={tr("How to dispatch", "কীভাবে পাঠাবেন")} className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-rk-page p-1">
            {([["quick", tr("Quick send", "দ্রুত পাঠান")], ["plans", tr("AI plans", "এআই পরিকল্পনা")]] as const).map(([key, text]) => (
              <button key={key} type="button" aria-pressed={view === key} data-testid={`dispatch-view-${key}`} onClick={() => setView(key)} className={`min-h-10 rounded-lg text-[13px] font-bold ${view === key ? "bg-white text-rk-forest shadow-sm" : "text-rk-muted hover:text-rk-forest"}`}>{text}</button>
            ))}
          </div>
        )}
        {planning ? (
          <OpsAssistant groupId={person.id} refreshKey={`${freeKey}|${person.assignment?.status ?? ""}|${person.status}`} bn={bn} act={act} say={say} onPlan={onPlan} />
        ) : open ? (
          <>
            <h4 className="mt-4 text-[15px] font-extrabold text-rk-forest" id="rk-which-team">{tr("Which team goes?", "কোন দল যাবে?")}</h4>
            {error && <p role="alert" className="mt-2 rounded-xl bg-rk-danger-soft px-3 py-2 text-[13px] font-semibold text-rk-danger">{error}</p>}
            {!recs && !error && <p className="mt-2 flex items-center gap-2 text-[13px] text-rk-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{tr("Ranking the teams…", "দলগুলো যাচাই করা হচ্ছে…")}</p>}
            <ul className="mt-2 space-y-2" role="group" aria-labelledby="rk-which-team">
              {free.map((r) => {
                const on = r.team_id === chosen;
                return (
                  <li key={r.team_id}>
                    <button type="button" aria-pressed={on} onClick={() => setChosen(r.team_id)} className={`flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 px-3 py-2 text-left ${on ? "border-rk-brand bg-rk-brand-soft" : "border-rk-line bg-white hover:border-rk-brand"}`}>
                      <TeamBadge name={r.name} color={r.color} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[14.5px] font-extrabold leading-tight text-rk-forest">{r.name}</span>
                        <span className="block text-[12.5px] text-rk-muted">{tr(`${(r.distance_m / 1000).toFixed(0)} km away`, `${n((r.distance_m / 1000).toFixed(0), bn)} কিমি দূরে`)}{r.distance_source !== "road" ? tr(", estimated", ", আনুমানিক") : ""}</span>
                      </span>
                      <span className="shrink-0 text-[12.5px] font-bold text-rk-brand-strong">{r.team_id === recs?.recommendations[0]?.team_id ? tr("Best", "সেরা") : tr("Free", "খালি")}</span>
                    </button>
                  </li>
                );
              })}
              {recs?.unavailable.map((u) => (
                <li key={u.team_id} className="flex min-h-12 items-center gap-3 rounded-2xl border-2 border-rk-line bg-rk-page/50 px-3 py-2">
                  <TeamBadge name={u.name} color="#6F7F73" />
                  <span className="min-w-0 flex-1 text-[14px] font-bold text-rk-muted">{u.name}</span>
                  <span className="shrink-0 text-[12.5px] font-semibold text-rk-muted">{tr("Busy", "ব্যস্ত")}</span>
                </li>
              ))}
            </ul>
            {recs && free.length === 0 && <p className="mt-2 rounded-2xl bg-rk-page p-3 text-[13.5px] text-rk-ink">{state.viewer.kind === "demo_moderator" && !person.demo
              ? tr("This is a real request. A demo account cannot send a team to it. Choose a request marked Demo to try this.", "এটি একটি আসল অনুরোধ। ডেমো অ্যাকাউন্ট এতে দল পাঠাতে পারে না। চেষ্টা করতে ‘ডেমো’ লেখা অনুরোধ বেছে নিন।")
              : tr("No team is free right now. A team becomes free when it finishes or is called back.", "এখন কোনো দল খালি নেই। দল কাজ শেষ করলে বা ফিরিয়ে আনা হলে খালি হয়।")}</p>}
            {pick && (
              <div className="mt-3 rounded-2xl bg-rk-brand-soft p-3 text-[14px] text-rk-forest">
                {(bn && pick.reasons_bn?.[0]) || pick.reasons[0] || tr(`${pick.name} is free.`, `${pick.name} খালি আছে।`)}
                {km != null && <span className="mt-1 block">{byRoad ? tr(`By road it is ${km.toFixed(0)} km.`, `সড়কপথে ${n(km.toFixed(0), bn)} কিমি।`) : tr(`It is about ${km.toFixed(0)} km (estimated).`, `আনুমানিক ${n(km.toFixed(0), bn)} কিমি।`)}</span>}
                <span className="mt-1 block text-[12.5px] text-rk-muted">{tr("Route safety is unverified.", "পথের নিরাপত্তা যাচাই করা হয়নি।")}</span>
              </div>
            )}
          </>
        ) : (
          <div className="mt-4 rounded-2xl bg-rk-brand-soft p-3 text-[14.5px] text-rk-forest">
            {assignedTeam
              ? tr(`${assignedTeam.name} is on this request: ${person.assignment?.status === "assigned" ? "waiting for the team to accept" : statusText(assignedTeam.status, false)}.`, `${assignedTeam.name} এই অনুরোধে আছে: ${person.assignment?.status === "assigned" ? "দলের গ্রহণের অপেক্ষা" : statusText(assignedTeam.status, true)}।`)
              : tr("This request is already being handled.", "এই অনুরোধ নিয়ে কাজ চলছে।")}
          </div>
        )}
        <button type="button" onClick={onOpenSos} className="mt-3 min-h-10 text-[13px] font-semibold text-rk-brand-strong underline underline-offset-4">
          {tr("All details, messages and reassigning", "পুরো বিবরণ, বার্তা ও দল বদল")}
        </button>
      </div>
      {open && !planning && (
        <div className="border-t border-rk-line p-3">
          <button type="button" data-testid="dispatch-send" disabled={!pick || busy} onClick={() => void send()} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-rk-brand px-3 text-[18px] font-extrabold text-white shadow-sm hover:bg-rk-brand-strong disabled:cursor-not-allowed disabled:opacity-50">
            {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
            <span className="flex flex-col leading-tight">
              <span>{pick ? tr(`Send ${pick.name}`, `${pick.name} পাঠান`) : tr("Send a team", "দল পাঠান")}</span>
              {!bn && <span lang="bn" className="text-[13px] font-semibold text-white/85">দল পাঠান</span>}
            </span>
          </button>
        </div>
      )}
    </aside>
  );
}

export function TeamStrip({ teams, bn, selectedId, onPick }: { teams: OpsTeam[]; bn: boolean; selectedId: string | null; onPick: (t: OpsTeam) => void }) {
  const tr = makeTr(bn);
  if (teams.length === 0) return null;
  return (
    <ul className="flex gap-2.5 overflow-x-auto pb-1" aria-label={tr("What the teams are doing", "দলগুলো এখন কী করছে")} data-testid="team-strip">
      {teams.map((t) => {
        const on = t.id === selectedId;
        const pct = t.status === "on_site" ? 100 : Math.round((t.progress ?? 0) * 100);
        const eta = t.eta_at ? Math.max(0, Math.round((new Date(t.eta_at).getTime() - Date.now()) / 60000)) : null;
        return (
          <li key={t.id} className="min-w-[200px] flex-1">
            <button type="button" onClick={() => onPick(t)} aria-pressed={on} className={`h-full w-full rounded-2xl border-2 p-3 text-left ${on ? "border-rk-forest bg-rk-brand-soft" : "border-rk-line bg-white hover:border-rk-brand"}`}>
              <span className="flex items-center gap-2">
                <TeamBadge name={t.name} color={t.color} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-extrabold text-rk-forest">{t.name}</span>
                  <span className="block text-[12.5px] font-semibold text-rk-muted">{t.status === "available" ? tr("Free", "খালি") : statusText(t.status, bn)}{t.demo ? ` · ${tr("Demo", "ডেমো")}` : ""}</span>
                </span>
              </span>
              <span className="mt-1.5 block min-h-[20px] truncate text-[13px] text-rk-ink">
                {t.status === "en_route" && eta != null ? tr(`About ${eta} min away`, `প্রায় ${n(eta, bn)} মিনিট দূরে`) : t.order?.target.label || (t.status === "available" ? tr("Ready to be sent", "পাঠানোর জন্য প্রস্তুত") : "")}
              </span>
              <span aria-hidden="true" className="mt-1.5 block h-2 overflow-hidden rounded-full bg-rk-page">
                <span className="block h-full rounded-full" style={{ width: `${t.status === "available" ? 0 : pct}%`, background: t.color || "#247A5B" }} />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
