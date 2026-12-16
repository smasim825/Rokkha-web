"use client";

// The one card shown when something on the map or in a list is selected (spec
// 6.11): the facts and one main button. Team → Send / Recall; person → Send a
// team (Send support when another team already has it); area → Send a team here.

import React, { useState } from "react";
import { Loader2, Settings2, X } from "lucide-react";
import type { OpsArea, OpsPerson, OpsState, OpsTeam } from "@/services/operations";
import { NEED_TEXT, PRIORITY_STYLE, VULNERABLE_TEXT } from "@/lib/rescueLabels";
import { kmNumber } from "@/lib/geo";
import { classifyRoute, SAFETY_COLOR, SAFETY_TEXT } from "@/lib/routeSafety";
import { useHazards } from "../useHazards";
import { STATE_COLOR, STATE_TEXT, TEAM_FALLBACK_COLOR, initials, type Selection } from "../commandMapLayers";
import RequestAnswers from "../RequestAnswers";
import {
  BTN_MAIN, LINK, PANEL, areaDestination, canDirect, makeTr, n, personDestination, personLabel, placeText,
  statusColor, statusText, straightKm, teamFits, teamPoint, type Destination, type Tr,
} from "./ccShared";

interface Props {
  selection: Selection;
  state: OpsState;
  bn: boolean;
  onClose: () => void;
  /** Team card "Send": wait for a person, area or point on the map. */
  onArm: (team: OpsTeam) => void;
  onRecall: (team: OpsTeam) => Promise<void>;
  onChooseTeam: (team: OpsTeam, dest: Destination) => void;
  onSettings: (team: OpsTeam) => void;
  /** A group of people: open the rescue operations panel (AI-ranked teams, assignment). */
  onAssign?: () => void;
}

const word = (map: Record<string, { en: string; bn: string }>, key: string, bn: boolean) =>
  map[key] ? (bn ? map[key].bn : map[key].en) : key.replace(/_/g, " ");

export function SelectionCard({ selection, state, bn, onClose, onArm, onRecall, onChooseTeam, onSettings, onAssign }: Props) {
  const tr = makeTr(bn);
  let body: React.ReactNode = null;
  let title = "";

  if (selection.kind === "team") {
    const team = state.teams.find((t) => t.id === selection.id);
    if (!team) return null;
    title = team.name;
    body = <TeamFacts team={team} state={state} bn={bn} tr={tr} onArm={onArm} onRecall={onRecall} onSettings={onSettings} />;
  } else if (selection.kind === "person") {
    const p = state.people.find((x) => x.id === selection.id);
    if (!p) return null;
    title = personLabel(p, tr);
    body = <PersonFacts p={p} state={state} bn={bn} tr={tr} onChooseTeam={onChooseTeam} onAssign={onAssign} />;
  } else {
    const a = state.areas.find((x) => x.pcode === selection.id);
    if (!a) return null;
    title = a.name;
    body = <AreaFacts a={a} state={state} bn={bn} tr={tr} onChooseTeam={onChooseTeam} />;
  }

  return (
    <section aria-label={tr("Selected", "নির্বাচিত")} className={`${PANEL} pointer-events-auto w-full space-y-2.5 p-3.5`}>
      <div className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1 truncate text-base font-extrabold text-rk-forest">{title}</h3>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-rk-muted hover:bg-rk-page" aria-label={tr("Close", "বন্ধ করুন")}>
          <X className="h-4 w-4" />
        </button>
      </div>
      {body}
    </section>
  );
}

function TeamFacts({ team, state, bn, tr, onArm, onRecall, onSettings }: {
  team: OpsTeam; state: OpsState; bn: boolean; tr: Tr;
  onArm: (t: OpsTeam) => void; onRecall: (t: OpsTeam) => Promise<void>; onSettings: (t: OpsTeam) => void;
}) {
  const [busy, setBusy] = useState(false);
  const { zones } = useHazards();
  const allowed = canDirect(state.viewer.kind, team);
  const moving = (team.status === "en_route" || team.status === "returning") && !!team.order && team.order.route.length > 1;
  const safety = moving && team.order ? classifyRoute(team.order.route, zones) : null;
  const out = team.status === "en_route" || team.status === "on_site";
  const by = team.order?.by;
  const at = team.order ? new Date(team.order.started_at).toLocaleTimeString(bn ? "bn-BD" : "en-GB", { hour: "2-digit", minute: "2-digit" }) : null;
  const recall = async () => {
    setBusy(true);
    try {
      await onRecall(team);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="flex items-center gap-2 text-sm">
        <span className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-extrabold text-white" style={{ background: team.color || TEAM_FALLBACK_COLOR, boxShadow: `0 0 0 2px ${statusColor(team.status)}` }} aria-hidden="true">
          {initials(team.name)}
        </span>
        <span className="min-w-0 flex-1 text-rk-muted">
          <b className="text-rk-forest">{statusText(team.status, bn)}</b>
          {team.organization ? ` · ${team.organization}` : ""}
        </span>
      </div>
      {team.order && team.status !== "available" && (
        <p className="text-sm text-rk-ink">
          {team.order.leg === "back" ? tr("Going back to base", "ঘাঁটিতে ফিরছে") : tr(`Going to ${team.order.target.label || "a point"}`, `${team.order.target.label || "একটি বিন্দু"}-এর দিকে`)}
          {by && <span className="text-rk-muted"> · {tr(`sent by ${by.name}${at ? ` at ${at}` : ""}`, `পাঠিয়েছেন ${by.name}${at ? `, ${at}` : ""}`)}</span>}
        </p>
      )}
      {safety && (
        <p className="flex items-center gap-1.5 text-xs font-bold" style={{ color: SAFETY_COLOR[safety.worst] }}>
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: SAFETY_COLOR[safety.worst] }} aria-hidden="true" />
          {tr(SAFETY_TEXT[safety.worst].en, SAFETY_TEXT[safety.worst].bn)}
        </p>
      )}
      {team.capabilities.length > 0 && (
        <p className="text-xs text-rk-muted">{team.capabilities.map((c) => word(CAPABILITY_TEXT, c, bn)).join(" · ")}</p>
      )}
      {allowed ? (
        <div className="flex items-center justify-between gap-2">
          <button type="button" className={LINK} onClick={() => onSettings(team)}>
            <Settings2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            {tr("Team settings", "দলের সেটিংস")}
          </button>
          <div className="flex items-center gap-2">
            {out && (
              <button type="button" className={LINK} disabled={busy} onClick={recall}>
                {busy && <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" />}
                {tr("Recall", "ফিরিয়ে আনুন")}
              </button>
            )}
            <button type="button" className={BTN_MAIN} onClick={() => onArm(team)}>{tr("Send", "পাঠান")}</button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-rk-muted">{tr("Only a real moderator can direct real teams.", "আসল দল শুধু আসল মডারেটর পরিচালনা করতে পারেন।")}</p>
      )}
    </>
  );
}

export const CAPABILITY_TEXT: Record<string, { en: string; bn: string }> = {
  boat: { en: "Boat", bn: "নৌকা" },
  medical: { en: "Medical", bn: "চিকিৎসা" },
  food_water: { en: "Food & water", bn: "খাবার ও পানি" },
  evacuation: { en: "Evacuation", bn: "উদ্ধার" },
  first_aid: { en: "First aid", bn: "প্রাথমিক চিকিৎসা" },
  swimming: { en: "Swimmers", bn: "সাঁতারু" },
};

function PersonFacts({ p, state, bn, tr, onChooseTeam, onAssign }: { p: OpsPerson; state: OpsState; bn: boolean; tr: Tr; onChooseTeam: Props["onChooseTeam"]; onAssign?: () => void }) {
  const pr = PRIORITY_STYLE[p.priority];
  const holder = p.team_id ? state.teams.find((t) => t.id === p.team_id) : null;
  let dest = personDestination(p, tr);
  // Another team already has this real request: a send is support, it does not take it over.
  const support = p.kind === "sos" && !!p.team_id;
  if (support) dest = { ...dest, asSupport: true };
  const place = placeText(p);
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {pr && <span className="rounded-full px-2 py-0.5 font-bold" style={{ background: pr.soft, color: pr.color }}>{bn ? pr.bn : pr.en}</span>}
        <span className="text-rk-muted">{tr(`${p.people} ${p.people === 1 ? "person" : "people"}`, `${n(p.people, bn)} জন`)}</span>
        {!p.demo && <span className="rounded bg-rk-danger px-1.5 text-rk-small font-bold text-white">{tr("Live SOS", "লাইভ এসওএস")}</span>}
        {p.approximate && <span className="text-rk-muted">· {tr("approximate location", "আনুমানিক অবস্থান")}</span>}
      </div>
      <p className="text-sm text-rk-ink">
        {p.needs.map((x) => word(NEED_TEXT, x, bn)).join(" · ") || tr("Needs help", "সাহায্য দরকার")}
        {p.vulnerable.length > 0 && <span className="text-rk-muted"> · {p.vulnerable.map((v) => word(VULNERABLE_TEXT, v, bn)).join(", ")}</span>}
      </p>
      {(place || p.note || p.phone) && (
        <p className="text-xs text-rk-muted">{[place, p.phone, p.note].filter(Boolean).join(" · ")}</p>
      )}
      <RequestAnswers request={p} bn={bn} />
      {holder && <p className="text-xs font-semibold text-rk-forest">{tr(`${holder.name} is on it (${statusText(holder.status, false)}).`, `${holder.name} দায়িত্বে (${statusText(holder.status, true)})।`)}</p>}
      {onAssign && !support ? (
        <div className="flex items-center justify-end gap-2">
          {p.assignment && <span className="text-xs font-semibold text-rk-muted">{tr(`Assignment: ${p.assignment.status}`, `দায়িত্ব: ${({ assigned: "দেওয়া হয়েছে", accepted: "গ্রহণ করেছে" } as Record<string, string>)[p.assignment.status] ?? p.assignment.status}`)}</span>}
          <button type="button" className={BTN_MAIN} onClick={onAssign}>{p.assignment ? tr("View mission", "মিশন দেখুন") : tr("Assign a team", "দল দিন")}</button>
        </div>
      ) : (
        <TeamPicker dest={dest} state={state} bn={bn} tr={tr} label={support ? tr("Send support", "সহায়তা পাঠান") : tr("Send a team", "দল পাঠান")} exclude={p.team_id} onChooseTeam={onChooseTeam} />
      )}
    </>
  );
}

function AreaFacts({ a, state, bn, tr, onChooseTeam }: { a: OpsArea; state: OpsState; bn: boolean; tr: Tr; onChooseTeam: Props["onChooseTeam"] }) {
  const st = STATE_TEXT[a.state];
  const names = (ids: string[]) => ids.map((id) => state.teams.find((t) => t.id === id)?.name).filter(Boolean).join(", ");
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="rounded-full px-2 py-0.5 font-bold text-white" style={{ background: a.state === "none" ? "#94a3b8" : STATE_COLOR[a.state] }}>{bn ? st.bn : st.en}</span>
        <span className="text-rk-muted">{tr(`${a.waiting} waiting`, `${n(a.waiting, bn)} জন অপেক্ষায়`)}</span>
      </div>
      {Object.keys(a.by_need).length > 0 && (
        <p className="text-sm text-rk-ink">{Object.entries(a.by_need).map(([k, v]) => `${word(NEED_TEXT, k, bn)} ${n(v, bn)}`).join(" · ")}</p>
      )}
      {(a.teams_on_site.length > 0 || a.teams_coming.length > 0) && (
        <p className="text-xs text-rk-muted">
          {a.teams_on_site.length > 0 && tr(`There: ${names(a.teams_on_site)}. `, `সেখানে: ${names(a.teams_on_site)}। `)}
          {a.teams_coming.length > 0 && tr(`Coming: ${names(a.teams_coming)}.`, `আসছে: ${names(a.teams_coming)}।`)}
        </p>
      )}
      <TeamPicker dest={areaDestination(a)} state={state} bn={bn} tr={tr} label={tr("Send a team here", "এখানে দল পাঠান")} onChooseTeam={onChooseTeam} />
    </>
  );
}

/** The main button opens a short list of the teams that may go, nearest (and AI-suggested) first. */
function TeamPicker({ dest, state, bn, tr, label, exclude, onChooseTeam }: {
  dest: Destination; state: OpsState; bn: boolean; tr: Tr; label: string; exclude?: string | null; onChooseTeam: Props["onChooseTeam"];
}) {
  const [open, setOpen] = useState(false);
  const now = Date.now();
  const suggested = new Set(state.suggestions.filter((s) => s.area_pcode === dest.target.ref).map((s) => s.team_id));
  const teams = state.teams
    .filter((t) => t.id !== exclude && canDirect(state.viewer.kind, t) && teamFits(t, dest))
    .map((t) => {
      const p = teamPoint(t, now);
      return { t, km: p ? straightKm(p, dest) : null };
    })
    .sort((a, b) => Number(suggested.has(b.t.id)) - Number(suggested.has(a.t.id)) || (a.km ?? 1e9) - (b.km ?? 1e9));

  if (!teams.length) {
    return <p className="text-xs text-rk-muted">{tr("No team you can direct may go here.", "আপনি পরিচালনা করতে পারেন এমন কোনো দল এখানে যেতে পারে না।")}</p>;
  }
  if (!open) {
    return (
      <div className="flex justify-end">
        <button type="button" className={BTN_MAIN} onClick={() => setOpen(true)}>{label}</button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <p className="text-xs font-bold text-rk-muted">{tr("Choose a team", "একটি দল বেছে নিন")}</p>
      <ul className="max-h-48 space-y-1 overflow-y-auto">
        {teams.map(({ t, km }) => (
          <li key={t.id}>
            <button type="button" onClick={() => onChooseTeam(t, dest)} className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm hover:bg-rk-page">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: statusColor(t.status) }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-bold text-rk-forest">{t.name}</span>
              {suggested.has(t.id) && <span className="rounded bg-rk-brand-soft px-1.5 text-[10px] font-bold text-rk-forest">{tr("AI pick", "এআই পছন্দ")}</span>}
              <span className="shrink-0 text-xs text-rk-muted">
                {statusText(t.status, bn)}
                {km !== null ? ` · ${tr(`${kmNumber(km, bn)} km`, `${kmNumber(km, bn)} কিমি`)}` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
