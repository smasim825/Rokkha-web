"use client";

// The moderator's rescue operations panel (replaces the chat): A overview,
// B groups of people in need, C AI recommendations for the chosen group,
// D active missions (and the last day's closed ones with their audit trail).
//
// The backend ranks the teams (GET /ops/recommendations) from recorded facts
// only and the moderator decides: Assign creates an assignment that the team
// accepts or rejects on its app. Everything shown here comes from the shared
// live picture (polled every few seconds), so status changes from the team
// app appear without a refresh. Route safety is always "unverified": Rokkha
// has no live road-closure feed, so a route is never called safe.

import RequestAnswers from "../RequestAnswers";
import { priorityWhy, waitText } from "@/lib/priorityWhy";
import { realScope } from "@/lib/opsCounts";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Clock, Loader2, MapPin, Route, Sparkles, Users, XCircle } from "lucide-react";
import {
  cancelAssignment, completeAssignment, createAssignment, getRecommendations, reassignAssignment,
  type Assignment, type OpsPerson, type OpsState, type OpsTeam, type Recommendation, type Recommendations,
} from "@/services/operations";
import { roadRoute, type RoadRoute } from "@/services/routing";
import { NEED_TEXT, PRIORITY_STYLE, VULNERABLE_TEXT } from "@/lib/rescueLabels";
import { TEAM_FALLBACK_COLOR, initials } from "../commandMapLayers";
import { BTN_MAIN, BTN_SOFT, LINK, errorText, makeTr, n, personLabel as baseLabel, type Tr } from "./ccShared";

const personLabel = (p: OpsPerson, tr: Tr) => baseLabel(p, tr).replace(/ \(demo\)$/, "");
import { CAPABILITY_TEXT } from "./SelectionCard";

interface Props {
  state: OpsState;
  bn: boolean;
  /** The group chosen on the map or in the list. */
  groupId: string | null;
  onSelectGroup: (id: string | null) => void;
  /** Draw (or clear) a candidate route on the map. */
  onPreview: (coords: [number, number][] | null) => void;
  act: <T>(write: () => Promise<T>) => Promise<T>;
  say: (kind: "ok" | "error", text: string) => void;
}

type Filter = "waiting" | "assigned" | "all";
const RANK = { critical: 0, urgent: 1, standard: 2 } as const;
const STATUS_STYLE: Record<string, { bg: string; fg: string; en: string; bn: string }> = {
  waiting: { bg: "#FDECEA", fg: "#B42318", en: "Unassigned", bn: "দল দেওয়া হয়নি" },
  assigned: { bg: "#FFF4E5", fg: "#B54708", en: "Assigned", bn: "দায়িত্ব দেওয়া" },
  accepted: { bg: "#E8F0FB", fg: "#1849A9", en: "Accepted", bn: "গ্রহণ করেছে" },
  rescued: { bg: "#E7F6EC", fg: "#067647", en: "Rescued", bn: "উদ্ধার হয়েছে" },
  rejected: { bg: "#F2F4F7", fg: "#475467", en: "Rejected", bn: "ফিরিয়ে দিয়েছে" },
  cancelled: { bg: "#F2F4F7", fg: "#475467", en: "Cancelled", bn: "বাতিল" },
};
const ROLE_BN: Record<string, string> = { moderator: "মডারেটর", team: "দল", system: "সিস্টেম" };
const UNAVAILABLE_BN = (reason: string) =>
  reason.startsWith("Already assigned") ? "অন্য গ্রুপের দায়িত্বে" : reason.startsWith("No base") ? "ঘাঁটি বা অবস্থান নথিভুক্ত নেই" : reason.startsWith("Busy") ? "ব্যস্ত" : reason;
const time = (iso: string | null | undefined, bn: boolean) =>
  iso ? new Date(iso).toLocaleTimeString(bn ? "bn-BD" : "en-GB", { hour: "2-digit", minute: "2-digit" }) : "—";
const ago = (iso: string, tr: Tr, bn: boolean) => {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return min < 1 ? tr("just now", "এইমাত্র") : min < 60 ? tr(`${min} min ago`, `${n(min, bn)} মিনিট আগে`) : tr(`${Math.round(min / 60)} h ago`, `${n(Math.round(min / 60), bn)} ঘণ্টা আগে`);
};
const km = (m: number, bn: boolean) => n((m / 1000).toFixed(m < 10000 ? 1 : 0), bn);
const word = (map: Record<string, { en: string; bn: string }>, key: string, bn: boolean) => (map[key] ? (bn ? map[key].bn : map[key].en) : key.replace(/_/g, " "));

function Pill({ kind, bn }: { kind: string; bn: boolean }) {
  const s = STATUS_STYLE[kind] ?? STATUS_STYLE.cancelled;
  return <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ background: s.bg, color: s.fg }}>{bn ? s.bn : s.en}</span>;
}

function TeamDot({ name, color, muted }: { name: string; color: string | null; muted?: boolean }) {
  return (
    <span
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-white"
      style={{ background: color || TEAM_FALLBACK_COLOR, opacity: muted ? 0.55 : 1 }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

function Section({ title, count, children, defaultOpen = true }: { title: string; count?: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-rk-line last:border-b-0">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1.5 px-3 py-2.5 text-left">
        {open ? <ChevronDown className="h-4 w-4 text-rk-muted" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 text-rk-muted" aria-hidden="true" />}
        <h3 className="flex-1 text-[11px] font-bold uppercase tracking-wide text-rk-muted">{title}</h3>
        {count && <span className="text-xs font-bold text-rk-forest">{count}</span>}
      </button>
      {open && <div className="px-3 pb-3">{children}</div>}
    </section>
  );
}

export function RescueOpsPanel({ state, bn, groupId, onSelectGroup, onPreview, act, say }: Props) {
  const tr = makeTr(bn);
  const missions = useMemo(() => state.assignments ?? [], [state.assignments]);
  const active = missions.filter((m) => m.status === "assigned" || m.status === "accepted");
  const closed = missions.filter((m) => m.status !== "assigned" && m.status !== "accepted");
  const waiting = state.people.filter((p) => !p.assignment && p.status === "available");
  const freeTeams = state.teams.filter((t) => t.status === "available" && !t.assignment && t.position);
  const busyTeams = state.teams.filter((t) => t.status !== "available" || !!t.assignment);
  // The overview counts REAL requests and teams; demo-world groups are shown apart, never added in.
  const demoOnly = state.viewer.kind === "demo_moderator";
  const real = {
    waiting: realScope(waiting, demoOnly),
    active: active.filter((m) => demoOnly || !m.demo),
    closed: closed.filter((m) => demoOnly || !m.demo),
    free: realScope(freeTeams, demoOnly),
    busy: realScope(busyTeams, demoOnly),
  };
  const demoWaiting = demoOnly ? 0 : waiting.length - real.waiting.length;
  const group = groupId ? state.people.find((p) => p.id === groupId) ?? null : null;
  const groupMission = groupId ? active.find((m) => m.group.id === groupId) ?? null : null;
  const areaName = (p: { area_pcode: string | null }) => state.areas.find((a) => a.pcode === p.area_pcode)?.name ?? null;

  const overview: [string, number, string][] = [
    [tr("Unassigned groups", "দলহীন"), real.waiting.length, "#B42318"],
    [tr("Assigned", "দায়িত্ব দেওয়া"), real.active.filter((m) => m.status === "assigned").length, "#B54708"],
    [tr("Accepted", "গ্রহণ করেছে"), real.active.filter((m) => m.status === "accepted").length, "#1849A9"],
    [tr("Rescued (24 h)", "উদ্ধার (২৪ ঘণ্টা)"), real.closed.filter((m) => m.status === "rescued").length, "#067647"],
    [tr("Teams available", "খালি দল"), real.free.length, "#173D32"],
    [tr("Teams busy", "ব্যস্ত দল"), real.busy.length, "#475467"],
  ];

  return (
    <div className="divide-y divide-rk-line bg-white" data-testid="rescue-ops">
      <Section title={tr("Rescue overview", "উদ্ধার সারসংক্ষেপ")}>
        <div className="grid grid-cols-3 gap-1.5">
          {overview.map(([label, value, color]) => (
            <div key={label} className="rounded-xl border border-rk-line px-2 py-1.5">
              <div className="text-lg font-extrabold leading-tight" style={{ color }}>{n(value, bn)}</div>
              <div className="text-[11px] leading-tight text-rk-muted">{label}</div>
            </div>
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-rk-muted">
          {tr(`${real.waiting.reduce((s, p) => s + p.people, 0)} people in unassigned groups.`, `দলহীন গ্রুপে ${n(real.waiting.reduce((s, p) => s + p.people, 0), bn)} জন।`)}
          {demoWaiting > 0 && ` ${tr(`+${demoWaiting} demo groups (not real).`, `+${n(demoWaiting, bn)}টি ডেমো গ্রুপ (বাস্তব নয়)।`)}`}
        </p>
      </Section>

      {group && (
        <Section title={groupMission ? tr("This group's mission", "এই গ্রুপের মিশন") : tr("AI rescue recommendations", "এআই উদ্ধার পরামর্শ")}>
          <GroupHeader p={group} area={areaName(group)} bn={bn} tr={tr} onClose={() => { onSelectGroup(null); onPreview(null); }} />
          {groupMission && <MissionCard m={groupMission} state={state} bn={bn} tr={tr} act={act} say={say} onSelectGroup={onSelectGroup} />}
          <RecommendationList
            key={group.id}
            group={group}
            mission={groupMission}
            state={state}
            bn={bn}
            tr={tr}
            onPreview={onPreview}
            act={act}
            say={say}
          />
        </Section>
      )}

      <GroupList demoOnly={demoOnly} people={state.people} bn={bn} tr={tr} selectedId={groupId} onPick={onSelectGroup} areaName={areaName} missions={active} />

      <Section title={tr("Active rescue missions", "চলমান উদ্ধার মিশন")} count={n(active.length, bn)}>
        {active.length === 0 ? (
          <p className="text-xs text-rk-muted">{tr("No team is assigned right now. Pick a group above to see which team should go.", "এখন কোনো দলকে দায়িত্ব দেওয়া নেই। কোন দল যাবে দেখতে ওপরে একটি গ্রুপ বেছে নিন।")}</p>
        ) : (
          <ul className="space-y-2">
            {active.map((m) => (
              <li key={m.id}><MissionCard m={m} state={state} bn={bn} tr={tr} act={act} say={say} onSelectGroup={onSelectGroup} compact /></li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={tr("Closed in the last 24 h", "গত ২৪ ঘণ্টায় শেষ")} count={n(closed.length, bn)} defaultOpen={false}>
        {closed.length === 0 ? (
          <p className="text-xs text-rk-muted">{tr("Nothing closed yet.", "এখনো কিছু শেষ হয়নি।")}</p>
        ) : (
          <ul className="space-y-2">
            {closed.slice(0, 40).map((m) => (
              <li key={m.id}><MissionCard m={m} state={state} bn={bn} tr={tr} act={act} say={say} onSelectGroup={onSelectGroup} compact /></li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// ---------- B: the group and the list of groups ----------

function GroupHeader({ p, area, bn, tr, onClose }: { p: OpsPerson; area: string | null; bn: boolean; tr: Tr; onClose: () => void }) {
  const pr = PRIORITY_STYLE[p.priority];
  return (
    <div className="mb-2 rounded-xl border border-rk-line p-2.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-full px-2 py-0.5 font-bold" style={{ background: pr.soft, color: pr.color }}>{bn ? pr.bn : pr.en}</span>
            <span className="font-bold text-rk-forest">{tr(`${p.people} ${p.people === 1 ? "person" : "people"}`, `${n(p.people, bn)} জন`)}</span>
            {!p.demo && <span className="rounded bg-rk-danger px-1.5 text-[11px] font-bold text-white">{tr("Live SOS", "লাইভ এসওএস")}</span>}
          </div>
          <p className="mt-1 truncate text-sm font-bold text-rk-ink">{personLabel(p, tr)}{area ? <span className="font-normal text-rk-muted"> · {area}</span> : null}</p>
          <p className="text-xs text-rk-muted">
            {p.needs.map((x) => word(NEED_TEXT, x, bn)).join(" · ")}
            {p.vulnerable.length > 0 && ` · ${p.vulnerable.map((v) => word(VULNERABLE_TEXT, v, bn)).join(", ")}`}
          </p>
          {p.note && <p className="mt-0.5 text-xs italic text-rk-muted">“{p.note}”</p>}
          <div className="mt-1.5 empty:hidden"><RequestAnswers request={p} bn={bn} /></div>
          {(waitText(p.waiting_min, bn) || priorityWhy(p.priority_why, bn).length > 0) && (
            <div className="mt-1.5 rounded-lg bg-rk-page px-2 py-1.5 text-xs text-rk-ink" data-testid="priority-why">
              <p className="font-bold text-rk-forest">{tr("Why this priority", "কেন এই অগ্রাধিকার")}: {bn ? pr.bn : pr.en}</p>
              <ul className="mt-0.5 list-disc pl-4">
                {priorityWhy(p.priority_why, bn).map((x) => <li key={x}>{x}</li>)}
                {priorityWhy(p.priority_why, bn).length === 0 && p.priority === "standard" && <li>{tr("No injury, rising water or vulnerable people were reported", "আঘাত, পানি বাড়া বা ঝুঁকিপূর্ণ মানুষের খবর নেই")}</li>}
              </ul>
              {waitText(p.waiting_min, bn) && <p className="mt-0.5 text-rk-muted">{waitText(p.waiting_min, bn)}</p>}
            </div>
          )}
        </div>
        <button type="button" onClick={onClose} className={LINK}>{tr("Close", "বন্ধ")}</button>
      </div>
    </div>
  );
}

function GroupList({ demoOnly, people, bn, tr, selectedId, onPick, areaName, missions }: {
  demoOnly: boolean; people: OpsPerson[]; bn: boolean; tr: Tr; selectedId: string | null; onPick: (id: string) => void;
  areaName: (p: OpsPerson) => string | null; missions: Assignment[];
}) {
  const [filter, setFilter] = useState<Filter>("waiting");
  const [limit, setLimit] = useState(25);
  const teamOf = new Map(missions.map((m) => [m.group.id, m]));
  const rows = people
    .filter((p) => (filter === "waiting" ? !p.assignment && p.status === "available" : filter === "assigned" ? !!p.assignment : true))
    .sort((a, b) => Number(!!a.demo) - Number(!!b.demo) || Number(!!a.assignment) - Number(!!b.assignment) || RANK[a.priority] - RANK[b.priority] || (b.waiting_min ?? 0) - (a.waiting_min ?? 0) || b.people - a.people);
  const tabs: [Filter, string][] = [["waiting", tr("Unassigned", "দলহীন")], ["assigned", tr("Assigned", "দায়িত্বপ্রাপ্ত")], ["all", tr("All", "সব")]];
  return (
    <Section title={tr("Victim groups", "সাহায্যপ্রার্থী গ্রুপ")} count={n(realScope(rows, demoOnly).length, bn)}>
      <div className="mb-2 flex gap-1" role="tablist">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            onClick={() => { setFilter(id); setLimit(25); }}
            className={`rounded-full px-2.5 py-1 text-xs font-bold ${filter === id ? "bg-rk-forest text-white" : "bg-rk-page text-rk-forest hover:bg-rk-line"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mb-1.5 text-[11px] text-rk-muted">{tr("Real requests first: most urgent, then the longest wait. Open one to see why.", "বাস্তব অনুরোধ আগে: সবচেয়ে জরুরি, তারপর সবচেয়ে বেশি অপেক্ষা। কারণ দেখতে একটি খুলুন।")}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-rk-muted">{filter === "waiting" ? tr("Every group has a team.", "প্রতিটি গ্রুপে দল আছে।") : tr("None.", "নেই।")}</p>
      ) : (
        <ul className="space-y-1">
          {rows.slice(0, limit).map((p) => {
            const pr = PRIORITY_STYLE[p.priority];
            const m = teamOf.get(p.id);
            const area = areaName(p);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => onPick(p.id)}
                  aria-pressed={selectedId === p.id}
                  className={`flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-rk-page ${selectedId === p.id ? "bg-rk-brand-soft ring-1 ring-rk-brand" : ""} ${m ? "opacity-60" : ""}`}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-white" style={{ background: pr.color, boxShadow: m ? `0 0 0 2px #fff, 0 0 0 4px ${m.team.color || TEAM_FALLBACK_COLOR}` : undefined }}>
                    {n(p.people, bn)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-rk-ink">
                      {personLabel(p, tr)}
                      {p.demo && <span className="ml-1.5 rounded bg-rk-page px-1.5 text-[10px] font-bold uppercase text-rk-muted ring-1 ring-rk-line">{tr("Demo", "ডেমো")}</span>}
                    </span>
                    <span className="block truncate text-[11px] text-rk-muted">
                      {[area, p.needs.map((x) => word(NEED_TEXT, x, bn)).join(", "), p.demo ? null : waitText(p.waiting_min, bn)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {m ? (
                    <span className="flex shrink-0 items-center gap-1 text-[11px] font-bold" style={{ color: m.team.color || TEAM_FALLBACK_COLOR }}>
                      {initials(m.team.name)} <Pill kind={m.status} bn={bn} />
                    </span>
                  ) : (
                    <span className="shrink-0 text-[11px] font-bold" style={{ color: pr.color }}>{bn ? pr.bn : pr.en}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > limit && (
        <button type="button" className={`${LINK} mt-1.5`} onClick={() => setLimit(limit + 50)}>
          {tr(`Show ${Math.min(50, rows.length - limit)} more`, `আরও ${n(Math.min(50, rows.length - limit), bn)}টি দেখুন`)}
        </button>
      )}
    </Section>
  );
}

// ---------- C: recommendations ----------

function RecommendationList({ group, mission, state, bn, tr, onPreview, act, say }: {
  group: OpsPerson; mission: Assignment | null; state: OpsState; bn: boolean; tr: Tr;
  onPreview: Props["onPreview"]; act: Props["act"]; say: Props["say"];
}) {
  const [recs, setRecs] = useState<Recommendations | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [routes, setRoutes] = useState<Record<string, RoadRoute>>({});
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  // Refetch when which teams are free changes (a team accepted, finished or came back).
  const freeKey = state.teams.filter((t) => t.status === "available" && !t.assignment).map((t) => t.id).sort().join(",");
  const missionKey = mission ? `${mission.id}:${mission.status}` : "";

  useEffect(() => {
    let alive = true;
    setError(null);
    getRecommendations(group.id)
      .then((r) => alive && setRecs(r))
      .catch((e) => alive && setError(errorText(e, tr)));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.id, freeKey, missionKey]);

  const teamById = (id: string): OpsTeam | undefined => state.teams.find((t) => t.id === id);
  const preview = async (r: Recommendation) => {
    if (shown === r.team_id) { setShown(null); onPreview(null); return; }
    const team = teamById(r.team_id);
    const from = team?.position ?? r.position;
    if (!from) return;
    setShown(r.team_id);
    const route = routes[r.team_id] ?? (await roadRoute(from, { lng: group.lng, lat: group.lat }).catch(() => null));
    if (!route) return;
    setRoutes((all) => ({ ...all, [r.team_id]: route }));
    onPreview(route.coords);
  };
  // The top pick's route is drawn straight away.
  const first = recs?.recommendations[0]?.team_id;
  const autoShown = useRef<string | null>(null);
  useEffect(() => {
    if (!recs || !first || autoShown.current === `${group.id}:${first}`) return;
    autoShown.current = `${group.id}:${first}`;
    void preview(recs.recommendations[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recs, first, group.id]);
  useEffect(() => () => onPreview(null), [onPreview]);

  const assign = async (r: Recommendation) => {
    setBusy(r.team_id);
    try {
      const route = routes[r.team_id];
      if (mission) {
        await act(() => reassignAssignment(mission.id, r.team_id, route));
        say("ok", tr(`Reassigned to ${r.name}. The team has been notified.`, `${r.name}-কে নতুন দায়িত্ব দেওয়া হয়েছে। দলকে জানানো হয়েছে।`));
      } else {
        await act(() => createAssignment(r.team_id, group.id, route));
        say("ok", tr(`${r.name} assigned. Waiting for the team to accept.`, `${r.name}-কে দায়িত্ব দেওয়া হয়েছে। দলের সাড়ার অপেক্ষা।`));
      }
      onPreview(null);
      setShown(null);
    } catch (e) {
      say("error", errorText(e, tr));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <p className="text-xs text-rk-danger">{error}</p>;
  if (!recs) return <p className="flex items-center gap-1.5 text-xs text-rk-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />{tr("Ranking the teams…", "দলগুলো যাচাই করা হচ্ছে…")}</p>;

  const accepted = mission?.status === "accepted";
  const list = showOthers ? [...recs.recommendations, ...recs.other_free] : recs.recommendations;
  return (
    <div className="mt-2 space-y-2">
      {mission && (
        <p className="text-[11px] font-bold uppercase tracking-wide text-rk-muted">{tr("Reassign to another team", "অন্য দলকে দায়িত্ব দিন")}</p>
      )}
      {list.length === 0 && (
        <p className="rounded-xl bg-rk-page p-2.5 text-xs text-rk-muted">
          {tr("No team is free right now. Busy teams are listed below with the reason; a team becomes free when it finishes or is recalled.", "এখন কোনো দল খালি নেই। ব্যস্ত দলগুলো নিচে কারণসহ আছে।")}
        </p>
      )}
      <ol className="space-y-2">
        {list.map((r) => {
          const road = routes[r.team_id];
          const distM = road && !road.estimated ? road.km * 1000 : r.distance_m;
          const fromRoad = (road && !road.estimated) || r.distance_source === "road";
          return (
            <li key={r.team_id} className={`rounded-xl border p-2.5 ${r.rank === 1 ? "border-rk-brand bg-rk-brand-soft/40" : "border-rk-line"}`} data-testid="recommendation">
              <div className="flex items-start gap-2">
                <span className="mt-0.5 text-xs font-extrabold text-rk-muted">#{n(r.rank, bn)}</span>
                <TeamDot name={r.name} color={r.color} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-extrabold text-rk-forest">{r.name}</span>
                    {r.rank === 1 && <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-rk-forest px-1.5 text-[10px] font-bold text-white"><Sparkles className="h-3 w-3" aria-hidden="true" />{tr("Best match", "সেরা মিল")}</span>}
                  </div>
                  <p className="text-[11px] text-rk-muted">
                    {r.size ? tr(`${r.size} rescuers`, `${n(r.size, bn)} জন উদ্ধারকারী`) : tr("Team size not recorded", "দলের আকার জানা নেই")}
                    {r.capabilities.length > 0 && ` · ${r.capabilities.map((c) => word(CAPABILITY_TEXT, c, bn)).join(", ")}`}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-base font-extrabold leading-none text-rk-forest">{n(r.score, bn)}</div>
                  <div className="text-[10px] text-rk-muted">{tr("score", "স্কোর")}</div>
                </div>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-rk-page" aria-hidden="true">
                <div className="h-full rounded-full bg-rk-brand" style={{ width: `${r.score}%` }} />
              </div>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-rk-ink">
                <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-rk-muted" aria-hidden="true" />{tr(`${km(distM, bn)} km`, `${km(distM, bn)} কিমি`)} {fromRoad ? tr("by road", "সড়কপথে") : tr("estimated", "আনুমানিক")}</span>
                <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5 text-rk-muted" aria-hidden="true" />{tr(`~${Math.round((fromRoad && road ? road.km * 1000 / (15000 / 3600) : r.eta_s) / 60)} min`, `~${n(Math.round((fromRoad && road ? road.km * 1000 / (15000 / 3600) : r.eta_s) / 60), bn)} মিনিট`)}</span>
                <span className="rounded bg-[#FFF4E5] px-1.5 text-[10px] font-bold text-[#B54708]">{tr("Route safety unverified", "পথের নিরাপত্তা যাচাই হয়নি")}</span>
              </p>
              {r.equipment.length > 0 && <p className="mt-1 text-[11px] text-rk-muted">{tr("Carries", "সঙ্গে")}: {r.equipment.join(", ")}</p>}
              <ul className="mt-1.5 space-y-0.5">
                {r.reasons.slice(0, 4).map((x, i) => (
                  <li key={x} className="flex gap-1 text-[11px] text-rk-ink"><CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-rk-success" aria-hidden="true" />{(bn && r.reasons_bn?.[i]) || x}</li>
                ))}
                {r.warnings.map((x, i) => (x.startsWith("Route safety unverified") ? null : (
                  <li key={x} className="flex gap-1 text-[11px] text-[#B54708]"><AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />{(bn && r.warnings_bn?.[i]) || x}</li>
                )))}
              </ul>
              <div className="mt-2 flex items-center justify-end gap-2">
                <button type="button" className={`${BTN_SOFT} px-2.5 py-1 text-xs`} onClick={() => void preview(r)} aria-pressed={shown === r.team_id}>
                  <Route className="h-3.5 w-3.5" aria-hidden="true" />{shown === r.team_id ? tr("Hide route", "পথ লুকান") : tr("Route", "পথ")}
                </button>
                {!accepted || mission ? (
                  <button type="button" className={`${BTN_MAIN} px-3 py-1 text-xs`} disabled={busy !== null} onClick={() => void assign(r)}>
                    {busy === r.team_id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {mission ? tr("Reassign here", "এই দলকে দিন") : tr("Assign", "দায়িত্ব দিন")}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {recs.other_free.length > 0 && !showOthers && (
        <button type="button" className={LINK} onClick={() => setShowOthers(true)}>{tr(`Show ${recs.other_free.length} more free teams (manual choice)`, `আরও ${n(recs.other_free.length, bn)}টি খালি দল দেখুন`)}</button>
      )}
      {recs.unavailable.length > 0 && (
        <details className="rounded-xl bg-rk-page px-2.5 py-1.5 text-xs">
          <summary className="cursor-pointer font-bold text-rk-muted">{tr(`${recs.unavailable.length} teams cannot go now`, `${n(recs.unavailable.length, bn)}টি দল এখন যেতে পারবে না`)}</summary>
          <ul className="mt-1 space-y-0.5">
            {recs.unavailable.map((u) => (
              <li key={u.team_id} className="flex justify-between gap-2"><span className="truncate font-semibold text-rk-ink">{u.name}</span><span className="shrink-0 text-rk-muted">{bn ? UNAVAILABLE_BN(u.reason) : u.reason}</span></li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-[10px] leading-snug text-rk-muted">
        {tr(
          "Ranked by capability fit, travel time, team capacity and care for vulnerable people, from recorded team data. The moderator decides; no route is confirmed safe.",
          "দলের দক্ষতা, যাতায়াতের সময়, সামর্থ্য ও ঝুঁকিপূর্ণ মানুষের যত্ন দেখে সাজানো। সিদ্ধান্ত মডারেটরের; কোনো পথ নিরাপদ বলে নিশ্চিত নয়।"
        )}
      </p>
    </div>
  );
}

// ---------- D: one mission ----------

function MissionCard({ m, state, bn, tr, act, say, onSelectGroup, compact }: {
  m: Assignment; state: OpsState; bn: boolean; tr: Tr; act: Props["act"]; say: Props["say"]; onSelectGroup: (id: string) => void; compact?: boolean;
}) {
  const [mode, setMode] = useState<null | "cancel" | "complete">(null);
  const [reason, setReason] = useState<"no_longer_needed" | "duplicate" | "wrong_team" | "unsafe" | "other">("no_longer_needed");
  const [helped, setHelped] = useState(m.group.people);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const live = m.status === "assigned" || m.status === "accepted";
  const team = state.teams.find((t) => t.id === m.team.id);
  const eta = team?.eta_at && m.status === "accepted" && team.status === "en_route" ? time(team.eta_at, bn) : null;
  const group = state.people.find((p) => p.id === m.group.id);
  const label = group ? personLabel(group, tr) : m.group.label || tr(`Group of ${m.group.people}`, `${n(m.group.people, bn)} জনের গ্রুপ`);

  const run = async (write: () => Promise<Assignment>, ok: string) => {
    setBusy(true);
    try {
      await act(write);
      say("ok", ok);
      setMode(null);
    } catch (e) {
      say("error", errorText(e, tr));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-rk-line p-2.5" style={{ borderLeft: `4px solid ${m.team.color || TEAM_FALLBACK_COLOR}` }} data-testid="mission">
      <div className="flex items-start gap-2">
        <TeamDot name={m.team.name} color={m.team.color} muted={!live} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-extrabold text-rk-forest">{m.team.name}</span>
            <Pill kind={m.status} bn={bn} />
          </div>
          <button type="button" className="block max-w-full truncate text-left text-xs text-rk-ink hover:underline" onClick={() => onSelectGroup(m.group.id)}>
            → {label} · {tr(`${m.group.people} people`, `${n(m.group.people, bn)} জন`)}
          </button>
          <p className="text-[11px] text-rk-muted">
            {m.reference} · {tr("assigned", "দায়িত্ব")} {time(m.assigned_at, bn)}
            {m.accepted_at && ` · ${tr("accepted", "গ্রহণ")} ${time(m.accepted_at, bn)}`}
            {m.closed_at && ` · ${tr("closed", "শেষ")} ${time(m.closed_at, bn)}`}
            {eta && ` · ${tr("ETA", "পৌঁছাবে")} ${eta}`}
          </p>
          {!compact || live ? (
            <p className="text-[11px] text-rk-muted">
              {tr(`${km(m.route.distance_m, bn)} km ${m.route.source === "road" ? "by road" : "estimated"}`, `${km(m.route.distance_m, bn)} কিমি`)} · {tr("route safety unverified", "পথ যাচাই হয়নি")} · {tr("updated", "হালনাগাদ")} {ago(m.updated_at, tr, bn)}
              {m.override && ` · ${tr("moderator override", "মডারেটরের নিজস্ব সিদ্ধান্ত")}`}
            </p>
          ) : null}
          {m.status === "assigned" && <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-[#B54708]"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />{tr("Waiting for the team to accept on its app", "দলের অ্যাপে গ্রহণের অপেক্ষা")}</p>}
          {m.outcome && <p className="text-[11px] font-semibold text-rk-success">{tr(`${m.outcome.people_helped} people helped`, `${n(m.outcome.people_helped, bn)} জনকে সাহায্য`)}</p>}
        </div>
      </div>

      {live && mode === null && (
        <div className="mt-2 flex flex-wrap justify-end gap-1.5">
          <button type="button" className={`${BTN_SOFT} px-2.5 py-1 text-xs`} onClick={() => setMode("cancel")}><XCircle className="h-3.5 w-3.5" aria-hidden="true" />{tr("Cancel", "বাতিল")}</button>
          <button type="button" className={`${BTN_SOFT} px-2.5 py-1 text-xs`} onClick={() => onSelectGroup(m.group.id)}><Users className="h-3.5 w-3.5" aria-hidden="true" />{tr("Reassign", "অন্য দল")}</button>
          {m.status === "accepted" && (
            <button type="button" className={`${BTN_SOFT} px-2.5 py-1 text-xs`} onClick={() => setMode("complete")}><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />{tr("Record rescue", "উদ্ধার লিখুন")}</button>
          )}
        </div>
      )}
      {mode === "cancel" && (
        <form className="mt-2 space-y-1.5 rounded-lg bg-rk-page p-2" onSubmit={(e) => { e.preventDefault(); void run(() => cancelAssignment(m.id, reason, note), tr(`${m.reference} cancelled. ${m.team.name} has been told.`, `${m.reference} বাতিল। ${m.team.name}-কে জানানো হয়েছে।`)); }}>
          <label className="block text-[11px] font-bold text-rk-muted">
            {tr("Why cancel?", "কেন বাতিল?")}
            <select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)} className="mt-0.5 w-full rounded-lg border border-rk-line bg-white px-2 py-1 text-xs font-normal text-rk-ink">
              <option value="no_longer_needed">{tr("No longer needed", "আর দরকার নেই")}</option>
              <option value="wrong_team">{tr("Wrong team", "ভুল দল")}</option>
              <option value="unsafe">{tr("Unsafe to continue", "চালিয়ে যাওয়া বিপজ্জনক")}</option>
              <option value="duplicate">{tr("Duplicate request", "একই অনুরোধ দুবার")}</option>
              <option value="other">{tr("Other", "অন্য")}</option>
            </select>
          </label>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={tr("Note (optional)", "নোট (ঐচ্ছিক)")} className="w-full rounded-lg border border-rk-line px-2 py-1 text-xs" />
          <div className="flex justify-end gap-1.5">
            <button type="button" className={LINK} onClick={() => setMode(null)}>{tr("Keep", "রাখুন")}</button>
            <button type="submit" disabled={busy} className={`${BTN_MAIN} bg-rk-danger px-3 py-1 text-xs hover:bg-rk-danger`}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{tr("Cancel assignment", "দায়িত্ব বাতিল")}</button>
          </div>
        </form>
      )}
      {mode === "complete" && (
        <form className="mt-2 space-y-1.5 rounded-lg bg-rk-page p-2" onSubmit={(e) => { e.preventDefault(); void run(() => completeAssignment(m.id, helped, note), tr(`${m.reference} marked rescued.`, `${m.reference} উদ্ধার হয়েছে।`)); }}>
          <p className="text-[11px] text-rk-muted">{tr("Only when the team has confirmed the rescue (on the app, by phone or radio).", "শুধু দল উদ্ধার নিশ্চিত করলে (অ্যাপ, ফোন বা রেডিওতে)।")}</p>
          <label className="flex items-center justify-between gap-2 text-[11px] font-bold text-rk-muted">
            {tr("People helped", "সাহায্য পেয়েছেন")}
            <input type="number" min={0} max={1000} value={helped} onChange={(e) => setHelped(Number(e.target.value))} className="w-20 rounded-lg border border-rk-line px-2 py-1 text-xs font-normal" />
          </label>
          <input required value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={tr("How it was confirmed, e.g. team leader by phone 14:20", "কীভাবে নিশ্চিত হলো, যেমন দলনেতা ফোনে ১৪:২০")} className="w-full rounded-lg border border-rk-line px-2 py-1 text-xs" />
          <div className="flex justify-end gap-1.5">
            <button type="button" className={LINK} onClick={() => setMode(null)}>{tr("Back", "ফিরে যান")}</button>
            <button type="submit" disabled={busy || !note.trim()} className={`${BTN_MAIN} px-3 py-1 text-xs`}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{tr("Confirm rescued", "উদ্ধার নিশ্চিত")}</button>
          </div>
        </form>
      )}

      <button type="button" className={`${LINK} mt-1.5`} onClick={() => setHistory(!history)} aria-expanded={history}>
        {history ? tr("Hide history", "ইতিহাস লুকান") : tr(`History (${m.history.length})`, `ইতিহাস (${n(m.history.length, bn)})`)}
      </button>
      {history && (
        <ol className="mt-1 space-y-0.5 border-l-2 border-rk-line pl-2">
          {m.history.map((h, i) => (
            <li key={i} className="text-[11px] text-rk-muted">
              <b className="text-rk-ink">{time(h.at, bn)}</b> · {STATUS_STYLE[h.status] ? (bn ? STATUS_STYLE[h.status].bn : STATUS_STYLE[h.status].en) : h.status} · {h.by.name} ({bn ? ROLE_BN[h.by.role] ?? h.by.role : h.by.role})
              {h.reason && ` · ${h.reason.replace(/_/g, " ")}`}
              {h.note && ` · “${h.note}”`}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
