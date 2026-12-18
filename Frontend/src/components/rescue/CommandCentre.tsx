"use client";

// The moderator's Command centre (spec 6.2 layout A, 6.11 core first): a
// full-size map with floating panels. Always visible: the map, three numbers,
// the top AI suggestion, the card of what is selected (one main button), the
// rescue assignments button and the pending badge. One click away: team list,
// rescue operations (overview, groups, AI team recommendations, missions),
// team settings, the ⋯ menu. Phones (< 768 px): a bottom sheet with the tabs
// Teams / Assign / AI. Every write goes through `act`.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Expand, Map as MapIcon, MessageSquare, MousePointerClick, UserPlus, Users, X } from "lucide-react";
import { listPending, recallTeam, sendTeam, type LngLatPoint, type OpsState, type OpsSuggestion, type OpsTeam, type PendingAccount } from "@/services/operations";
import { roadRoute } from "@/services/routing";
import { CommandMap, FocusBar, type CommandMapHandle, type Hover, type MapFocus, type Selection } from "./CommandMap";
import { districtOf } from "./commandMapLayers";
import { areaTotals } from "@/lib/opsCounts";
import { useOpsState } from "./useOpsState";
import { useHazards } from "./useHazards";
import { DistrictList, SideStats } from "./SideRail";
import { StatsBar } from "./panels/StatsBar";
import { TeamsPanel, teamSummary } from "./panels/TeamsPanel";
import { RescueOpsPanel } from "./panels/RescueOpsPanel";
import { SuggestionBar, visibleSuggestions } from "./panels/SuggestionBar";
import { SelectionCard } from "./panels/SelectionCard";
import { SendTeamCard } from "./panels/SendTeamCard";
import { TeamSettings } from "./panels/TeamSettings";
import { ApproveDialog } from "./panels/ApproveDialog";
import { CloseSosDialog, MoreMenu } from "./panels/MoreMenu";
import { FacilitiesPanel } from "./panels/FacilitiesPanel";
import { TeamAssignDialog } from "./panels/TeamAssignDialog";
import { RokkhaAssistantPanel } from "./panels/RokkhaAssistantPanel";
import { DistrictIntelPanel } from "./panels/DistrictIntelPanel";
import { SampleTeamAssignDialog, SosRequestsPanel, type SosStatus } from "./panels/SosRequestsPanel";
import { UI_DEMO_TEAMS } from "./panels/rescueUiSamples";
import { PRIORITY_STYLE } from "@/lib/rescueLabels";
import type { PlanOverlay } from "./CommandMap";
import { DispatchPanel, RequestQueue, StepBar, TeamStrip } from "./panels/RescueRoom";
import {
  BTN_SOFT, PANEL, areaDestination, canDirect, errorText, makeTr, n, personDestination, pointDestination, readStore, showLiveMissions, teamPoint, useMedia, writeStore,
  type Destination,
} from "./panels/ccShared";

const PANELS_KEY = "rk.cc.panels";
const PENDING_POLL_MS = 30_000;
type Notice = { kind: "ok" | "error"; text: string } | null;
type Pick = { purpose: "base" | "facility"; done: (p: LngLatPoint) => void } | null;
type SheetTab = "teams" | "ops" | "ai" | null;
type DesktopTab = "requests" | "teams" | "sos" | "districts";

function MapPriorityGuide({ bn }: { bn: boolean }) {
  const tr = makeTr(bn);
  return (
    <div aria-label={tr("How to read the rescue map", "উদ্ধার মানচিত্র বোঝার উপায়")} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rk-line bg-[#F7FAF8] px-3.5 py-2 text-[10.5px] font-semibold text-slate-700">
      <span className="font-extrabold text-rk-forest">{tr("Save first:", "আগে উদ্ধার করুন:")}</span>
      {(["critical", "urgent", "standard"] as const).map((priority) => (
        <span key={priority} className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: PRIORITY_STYLE[priority].color }} aria-hidden="true" />
          {bn ? PRIORITY_STYLE[priority].bn : PRIORITY_STYLE[priority].en}
        </span>
      ))}
      <span className="text-rk-muted">{tr("Select an SOS pin for needs; select a team marker for its status.", "প্রয়োজন দেখতে SOS পিন, দলের অবস্থা দেখতে দলের চিহ্ন নির্বাচন করুন।")}</span>
    </div>
  );
}

function useIsPhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

export function CommandCentre({ bn }: { bn: boolean }) {
  const tr = makeTr(bn);
  const { state: data, offline, act, refresh, localPreview, lastUpdated } = useOpsState();
  const state = data && "viewer" in data ? (data as OpsState) : null;
  const kind = state?.viewer.kind;
  const realModerator = kind === "moderator";
  const phone = useIsPhone();
  // Wide screens: the map stays clean and everything else lives in a left and a right panel.
  const wide = useMedia("(min-width: 1024px)");
  const { forecast } = useHazards();
  const [hot, setHot] = useState<Hover | null>(null);
  const [desktopTab, setDesktopTab] = useState<DesktopTab>("requests");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<{ teamId: string | null; personId: string | null } | null>(null);
  const mapRef = useRef<CommandMapHandle>(null);
  // The numbers and the focus bar float over the top of the map and wrap on a narrow screen. The map's own
  // controls (zoom, Map/Satellite) start below whatever height they really take, so nothing sits under them.
  const [controlsTop, setControlsTop] = useState(12);
  const stackObserver = useRef<ResizeObserver | null>(null);
  // A callback ref: the stack only exists while the narrow layout is showing (not while loading or on desktop).
  const topStackRef = useCallback((el: HTMLDivElement | null) => {
    stackObserver.current?.disconnect();
    stackObserver.current = null;
    if (!el || typeof ResizeObserver === "undefined") {
      setControlsTop(12);
      return;
    }
    // overlay padding (8 or 12) + the stack's own height + a small gap
    const measure = () => setControlsTop(Math.round(el.offsetHeight + (window.innerWidth >= 640 ? 12 : 8) + 8));
    measure();
    stackObserver.current = new ResizeObserver(measure);
    stackObserver.current.observe(el);
  }, []);

  const [selected, setSelected] = useState<Selection | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [sending, setSending] = useState<{ teamId: string; dest: Destination } | null>(null);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [pick, setPick] = useState<Pick>(null);
  const [panels, setPanels] = useState({ teams: false, ops: false });
  const [facilities, setFacilities] = useState(false);
  const [sheet, setSheet] = useState<SheetTab>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, setPending] = useState<PendingAccount[]>([]);
  const [approveOpen, setApproveOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [preview, setPreview] = useState<[number, number][] | null>(null);
  const [plan, setPlan] = useState<PlanOverlay | null>(null);

  useEffect(() => setPanels((p) => ({ ...p, ...readStore(PANELS_KEY, {}) })), []);
  const setPanel = (name: "teams" | "ops", open: boolean) =>
    setPanels((p) => {
      const next = { ...p, [name]: open };
      writeStore(PANELS_KEY, next);
      return next;
    });

  // A group of people opens the SOS tab on a wide screen (its recommendations and assign buttons).
  useEffect(() => {
    if (wide && selected?.kind === "person") setDesktopTab((t) => (t === "requests" ? t : "sos"));
  }, [wide, selected]);

  // Choosing a district on the map opens its briefing (Districts tab).
  useEffect(() => {
    if (wide && focus?.pcode) setDesktopTab("districts");
  }, [wide, focus?.pcode]);

  // Any finished action (save, recall, send, close) ends "pick a place to send this team".
  const say = useCallback((kindOf: "ok" | "error", text: string) => {
    setArmed(null);
    setNotice({ kind: kindOf, text });
  }, []);
  // So does opening anything else: settings, another tab, facilities or a dialog; and Esc.
  useEffect(() => setArmed(null), [settingsFor, desktopTab, facilities, approveOpen, closeOpen]);
  useEffect(() => {
    if (!armed) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setArmed(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [armed]);
  useEffect(() => () => setArmed(null), []);
  useEffect(() => {
    if (notice?.kind !== "ok") return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const loadPending = useCallback(() => {
    if (!realModerator) return;
    listPending().then(setPending).catch(() => { }); // the badge just stays as it was
  }, [realModerator]);
  useEffect(() => {
    if (!realModerator) return setPending([]);
    loadPending();
    const timer = setInterval(loadPending, PENDING_POLL_MS);
    return () => clearInterval(timer);
  }, [realModerator, loadPending]);

  const opsOpen = phone ? sheet === "ops" : wide ? desktopTab === "sos" : panels.ops;
  // The badge on the assignments button: critical groups that no team has yet.
  // Critical requests nobody has taken yet: REAL ones (demo-world groups are not counted here).
  const unread = state ? state.people.filter((p) => !p.assignment && p.status === "available" && p.priority === "critical" && (kind === "demo_moderator" || !p.demo)).length : 0;
  const groupId = selected?.kind === "person" ? selected.id : null;
  // What the SOS views may show: the live picture, a wait, an error (never an empty list), or labelled samples.
  const sosStatus: SosStatus = state ? "ready" : localPreview ? "preview" : offline ? "offline" : "loading";
  const sosStale = !!state && offline;
  const retrySos = () => void refresh();
  const opsList = state ? (
    <RescueOpsPanel
      state={state}
      bn={bn}
      groupId={groupId}
      onSelectGroup={(id) => (id ? select({ kind: "person", id }) : setSelected(null))}
      onPreview={setPreview}
      act={(write) => act(write)}
      say={say}
    />
  ) : null;
  // Every layout shows the same thing: the live list, a wait, an error with Retry, or labelled samples (preview).
  const opsPanel = <SosRequestsPanel bn={bn} status={sosStatus} stale={sosStale} onRetry={retrySos}>{opsList}</SosRequestsPanel>;

  const teamById = (id: string | null) => (id && state ? state.teams.find((t) => t.id === id) ?? null : null);
  const armedTeam = teamById(armed);

  const select = (s: Selection) => {
    if (armedTeam && state) {
      const dest = s.kind === "person"
        ? (() => { const p = state.people.find((x) => x.id === s.id); return p ? personDestination(p, tr) : null; })()
        : s.kind === "area"
          ? (() => { const a = state.areas.find((x) => x.pcode === s.id); return a ? areaDestination(a) : null; })()
          : null;
      if (dest) {
        setSending({ teamId: armedTeam.id, dest });
        setArmed(null);
        return;
      }
      setArmed(null);
    }
    setSending(null);
    setSettingsFor(null);
    setSelected(s);
    mapRef.current?.flyTo(s);
    if (phone) setSheet(null);
  };

  const onPickPoint = pick || armedTeam
    ? (p: LngLatPoint) => {
      if (pick) {
        pick.done(p);
        setPick(null);
      } else if (armedTeam) {
        setSending({ teamId: armedTeam.id, dest: pointDestination(p.lng, p.lat, tr) });
        setArmed(null);
      }
    }
    : undefined;

  const recall = async (team: OpsTeam) => {
    setArmed(null);
    try {
      await act(() => recallTeam(team.id), (s) => ({ ...s, teams: s.teams.map((t) => (t.id === team.id ? { ...t, status: "returning" } : t)) }) as typeof s);
      say("ok", tr(`${team.name} is coming back to base.`, `${team.name} ঘাঁটিতে ফিরছে।`));
    } catch (error) {
      say("error", errorText(error, tr));
    }
  };

  const sendSuggestion = async (s: OpsSuggestion) => {
    const team = teamById(s.team_id);
    const area = state?.areas.find((a) => a.pcode === s.area_pcode);
    if (!team || !area) return say("error", tr("This suggestion is out of date.", "এই পরামর্শ আর প্রযোজ্য নয়।"));
    const dest = areaDestination(area);
    try {
      const from = teamPoint(team);
      const route = from ? await roadRoute(from, dest) : undefined;
      await act(() => sendTeam(team.id, dest.target, route && !route.estimated ? route : undefined));
      say("ok", tr(`${team.name} is on the way to ${area.name}.`, `${team.name} ${area.name}-এর পথে।`));
      setSelected({ kind: "team", id: team.id });
    } catch (error) {
      say("error", errorText(error, tr));
    }
  };

  const sendingTeam = sending ? teamById(sending.teamId) : null;
  const settingsTeam = teamById(settingsFor);
  const card = sendingTeam && sending ? (
    <SendTeamCard
      key={`${sendingTeam.id}:${sending.dest.lng}:${sending.dest.lat}`}
      team={sendingTeam}
      dest={sending.dest}
      bn={bn}
      onCancel={() => { setSending(null); setPreview(null); }}
      onRoute={setPreview}
      onSent={(team, text) => {
        setSending(null);
        setPreview(null);
        setSelected({ kind: "team", id: team.id });
        say("ok", text);
      }}
    />
  ) : settingsTeam ? (
    <TeamSettings
      team={settingsTeam}
      bn={bn}
      picking={pick?.purpose === "base"}
      onPickBase={(done) => setPick({ purpose: "base", done })}
      onClose={() => { setSettingsFor(null); setPick(null); }}
      onNotice={say}
    />
  ) : selected && state ? (
    <SelectionCard
      selection={selected}
      state={state}
      bn={bn}
      onClose={() => { setArmed(null); setSelected(null); }}
      onArm={(t) => { setArmed(t.id); if (phone) setSheet(null); }}
      onRecall={recall}
      onChooseTeam={(t, dest) => setSending({ teamId: t.id, dest })}
      onSettings={(t) => { setArmed(null); setSettingsFor(t.id); }}
      onAssign={() => (phone ? setSheet("ops") : wide ? setDesktopTab("sos") : setPanel("ops", true))}
    />
  ) : null;

  // One district at a time: what is happening, why, what is missing, what to do (needs a focused district).
  const districtIntel = focus ? (
    <DistrictIntelPanel
      focus={focus}
      bn={bn}
      state={state}
      onClose={() => mapRef.current?.focusDistrict(null)}
      onOpenSos={() => (phone ? setSheet("ops") : setDesktopTab("sos"))}
      onOpenTeams={() => (phone ? setSheet("teams") : setDesktopTab("teams"))}
      staleSince={sosStale ? (lastUpdated ?? null) : undefined}
    />
  ) : null;

  const teams = state?.teams ?? UI_DEMO_TEAMS;
  const priorityTeamIds = useMemo(() => {
    const suggested = new Map((state?.suggestions ?? []).map((s, index) => [s.team_id, index]));
    return [...teams]
      .sort((a, b) => {
        const rank = (team: OpsTeam) => {
          if (team.status === "en_route" || team.status === "on_site") return 0;
          if (team.assignment) return 1;
          if (suggested.has(team.id)) return 2 + (suggested.get(team.id) ?? 999);
          if (team.status === "available") return 100;
          if (team.status === "returning") return 200;
          return 300;
        };
        return rank(a) - rank(b) || a.name.localeCompare(b.name);
      })
      .slice(0, 3)
      .map((team) => team.id);
  }, [teams, state?.suggestions]);
  const priorityTeams = useMemo(
    () => priorityTeamIds.flatMap((id) => {
      const team = teams.find((candidate) => candidate.id === id);
      return team ? [team] : [];
    }),
    [priorityTeamIds, teams]
  );
  const [showAllTeams, setShowAllTeams] = useState(false);
  const listedTeams = showAllTeams ? teams : priorityTeams;
  const mapTeamIds = useMemo(() => new Set(priorityTeamIds), [priorityTeamIds]);
  const focusWaiting = focus && state ? areaTotals(state.areas, focus.pcode, kind === "demo_moderator") : { waiting: 0, red: 0, demoWaiting: 0 };
  const suggestions = state?.suggestions ?? [];
  const canSendSuggestion = (s: OpsSuggestion) => {
    const t = teamById(s.team_id);
    return !!t && canDirect(kind, t);
  };
  const teamsPanel = (embedded: boolean, onAssign?: (team: OpsTeam) => void) => (
    <TeamsPanel
      teams={listedTeams}
      bn={bn}
      open={embedded || panels.teams}
      onToggle={() => setPanel("teams", !panels.teams)}
      selectedId={selected?.kind === "team" ? selected.id : null}
      onPick={(t) => select({ kind: "team", id: t.id })}
      focus={focus}
      pending={pending.length}
      onOpenPending={realModerator ? () => setApproveOpen(true) : undefined}
      embedded={embedded}
      onAssign={onAssign}
      totalTeamCount={teams.length}
      showAllTeams={showAllTeams}
      onToggleAllTeams={() => setShowAllTeams((show) => !show)}
    />
  );
  const empty = state && !state.demo_world && !state.teams.some((t) => !t.demo) && state.people.length === 0;
  const menu = realModerator && state ? (
    <MoreMenu bn={bn} demoWorld={state.demo_world} onFacilities={() => setFacilities(true)} onCloseSos={() => setCloseOpen(true)} onNotice={say} compact={phone} />
  ) : undefined;
  const hint = armedTeam
    ? tr(`Click a person, an area or any point on the map to send ${armedTeam.name}.`, `${armedTeam.name} পাঠাতে মানচিত্রে একজন মানুষ, এলাকা বা যেকোনো বিন্দুতে ক্লিক করুন।`)
    : pick ? tr("Click the map to choose the point.", "বিন্দু বেছে নিতে মানচিত্রে ক্লিক করুন।") : null;

  const dialogs = realModerator && state ? (
    <>
      <ApproveDialog open={approveOpen} onOpenChange={setApproveOpen} accounts={pending} teams={state.teams} bn={bn} onChanged={loadPending} onNotice={say} />
      <CloseSosDialog open={closeOpen} onOpenChange={setCloseOpen} people={state.people} preselect={selected?.kind === "person" ? selected.id : null} bn={bn} onNotice={say} />
    </>
  ) : null;
  const reconnecting = !state && offline ? (
    <div className="absolute inset-x-0 top-1/3 z-10 mx-auto w-fit rounded-xl bg-white px-4 py-3 text-sm text-rk-muted shadow">
      {tr("The server is waking up. Trying again…", "সার্ভার চালু হচ্ছে। আবার চেষ্টা করা হচ্ছে…")}
      <button type="button" className={`${BTN_SOFT} ml-2 py-1`} onClick={() => window.location.reload()}>{tr("Reload", "আবার লোড")}</button>
    </div>
  ) : null;

  const selectedPerson = groupId ? state?.people.find((p) => p.id === groupId) ?? null : null;
  const step: 1 | 2 | 3 = !selectedPerson ? 1 : !selectedPerson.assignment && selectedPerson.status === "available" ? 2 : 3;

  if (wide) {
    return (
      <div className="flex h-full w-full flex-col gap-3 p-0.5">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-rk-forest px-4 py-2.5 text-white">
        <h2 className="text-[21px] font-extrabold leading-tight">{tr("Rescue room", "উদ্ধার কক্ষ")}</h2>
        {kind === "demo_moderator" && <p className="text-[13px] font-semibold text-[#F7DFA0]">{tr("Practice account: requests marked Demo can be tried.", "অনুশীলনের অ্যাকাউন্ট: ‘ডেমো’ লেখা অনুরোধে চেষ্টা করা যাবে।")}</p>}
        <div className="ml-auto flex flex-wrap gap-2" role="tablist" aria-label={tr("Rescue lists", "উদ্ধার তালিকা")}>
          {(["requests", "districts", "teams", "sos"] as const).map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={desktopTab === tab} onClick={() => setDesktopTab(tab)} className={`min-h-10 rounded-xl border px-3.5 text-[14px] font-bold ${desktopTab === tab ? "border-white bg-white text-rk-forest" : "border-white/35 text-white hover:bg-white/10"}`}>
              {tab === "requests"
                ? tr("Requests", "অনুরোধ")
                : tab === "teams"
                  ? `${tr("Teams", "দল")} (${n(listedTeams.length, bn)})`
                  : tab === "sos"
                    ? `${tr("SOS", "এসওএস")}${unread > 0 ? ` (${n(unread, bn)})` : ""}`
                    : tr("Districts", "জেলা")}
            </button>
          ))}
        </div>
      </header>
      {/* <StepBar bn={bn} step={step} /> */}
      <div className={`grid min-h-0 flex-1 gap-3 overflow-hidden ${desktopTab === "requests" ? "grid-cols-[280px_minmax(0,1fr)_290px] xl:grid-cols-[320px_minmax(0,1fr)_340px]" : "grid-cols-[minmax(0,7fr)_minmax(0,13fr)]"}`}>
        <aside aria-label={tr("Rescue panel", "উদ্ধার প্যানেল")} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-rk-line bg-white shadow-sm">
          {desktopTab !== "requests" && <div className="flex items-center gap-2.5 border-b border-rk-line px-3.5 py-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#165B43] text-white shadow-xs"><Users className="h-5 w-5" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[16px] font-extrabold leading-tight text-rk-forest">{tr("Rescue panel", "উদ্ধার প্যানেল")}</h2>
              <p className="truncate text-[11px] text-rk-muted">{tr("Teams and SOS requests", "দল ও এসওএস অনুরোধ")}</p>
            </div>
            {pending.length > 0 && realModerator && <button type="button" onClick={() => setApproveOpen(true)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-rk-line px-2 text-xs font-bold text-rk-forest"><UserPlus className="h-4 w-4" />{n(pending.length, bn)}</button>}
          </div>}
          {desktopTab !== "requests" && <SideStats counts={state?.counts ?? null} offline={offline} bn={bn} demoOnly={kind === "demo_moderator"} />}
          <div className="min-h-0 flex-1 overflow-y-auto pt-3">
            {desktopTab === "requests"
              ? (state
                ? <RequestQueue state={state} bn={bn} selectedId={groupId} onSelect={(id) => select({ kind: "person", id })} />
                : opsPanel)
              : desktopTab === "teams"
              ? teamsPanel(true, (team) => setAssignTarget({ teamId: team.id, personId: null }))
              : desktopTab === "sos"
                ? opsPanel
                : <>
                {districtIntel}
                <DistrictList
                  areas={state?.areas ?? []}
                  forecast={forecast}
                  bn={bn}
                  focus={focus}
                  hot={hot}
                  onHover={setHot}
                  onPick={(pcode) => mapRef.current?.focusDistrict(pcode)}
                  demoOnly={kind === "demo_moderator"}
                />
                </>}
          </div>
          {desktopTab === "requests" && (
            <div className="border-t border-rk-line [&>section]:border-b-0">
              <SideStats counts={state?.counts ?? null} offline={offline} bn={bn} demoOnly={kind === "demo_moderator"} />
            </div>
          )}
        </aside>

        <div className="flex min-h-0 min-w-0 flex-col gap-3">
        <section aria-label={tr("Rescue map", "উদ্ধার মানচিত্র")} className="relative flex min-h-0 flex-1 min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border-2 border-[#B8CDC3] bg-white shadow-[0_8px_24px_rgba(23,61,50,0.14)]">
          {desktopTab !== "requests" && <div className="flex items-center justify-between gap-2 border-b border-rk-line bg-white px-3.5 py-2">
            <h2 className="inline-flex items-center gap-1.5 text-[14px] font-extrabold text-rk-forest"><MapIcon className="h-4 w-4 text-[#165B43]" aria-hidden="true" />{tr("Bangladesh Map", "বাংলাদেশ মানচিত্র")}</h2>
            <div className="flex items-center gap-2">
              {pending.length > 0 && realModerator && <button type="button" onClick={() => setApproveOpen(true)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-rk-line px-2 text-xs font-bold text-rk-forest"><UserPlus className="h-4 w-4" />{n(pending.length, bn)}</button>}
              <button type="button" onClick={showLiveMissions} aria-label={tr("Expand live missions map", "লাইভ মিশন মানচিত্র বড় করুন")} title={tr("Expand live missions map", "লাইভ মিশন মানচিত্র বড় করুন")} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rk-line bg-white text-rk-forest hover:bg-rk-page">
                <Expand className="h-4 w-4" aria-hidden="true" />
              </button>
              {menu}
            </div>
          </div>}
          {desktopTab === "requests" && (
            <div className="absolute right-3 top-14 z-10 flex flex-col items-end gap-2">
              <button type="button" onClick={showLiveMissions} aria-label={tr("Expand live missions map", "লাইভ মিশন মানচিত্র বড় করুন")} title={tr("Expand live missions map", "লাইভ মিশন মানচিত্র বড় করুন")} className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-rk-line bg-white text-rk-forest shadow-sm hover:bg-rk-page">
                <Expand className="h-4 w-4" aria-hidden="true" />
              </button>
              {menu}
            </div>
          )}
          {desktopTab !== "requests" && <MapPriorityGuide bn={bn} />}
          <div className="relative min-h-0 flex-1">
            <CommandMap ref={mapRef} demoOnly={kind === "demo_moderator"} mode="moderator" selected={selected} onSelect={select} onPickPoint={onPickPoint} bn={bn} onFocusChange={setFocus} preview={sending || desktopTab === "sos" || desktopTab === "requests" ? preview : null} plan={desktopTab === "requests" ? plan : null} hot={hot} onHover={setHot} teamIds={mapTeamIds} clean />
            {(hint || notice) && (
              <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex flex-col items-center gap-1.5 px-8">
                {hint && <div role="status" className="pointer-events-auto flex max-w-[560px] items-center gap-2 rounded-xl bg-rk-forest px-3 py-2 text-sm font-semibold text-white shadow-md"><MousePointerClick className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{hint}</span><button type="button" className="rounded-lg bg-white/15 px-2 py-0.5 text-xs font-bold" onClick={() => { setArmed(null); setPick(null); }}>{tr("Cancel", "বাতিল")}</button></div>}
                {notice && <div role={notice.kind === "error" ? "alert" : "status"} className={`pointer-events-auto flex max-w-[560px] items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold shadow-md ${notice.kind === "error" ? "bg-rk-danger-soft text-rk-danger" : "bg-rk-success-soft text-rk-success"}`}><span>{notice.text}</span><button type="button" className="text-xs underline" onClick={() => setNotice(null)}>{tr("Close", "বন্ধ")}</button></div>}
              </div>
            )}
            {empty && !card && (
              <div className={`${PANEL} absolute inset-x-0 bottom-14 z-10 mx-auto max-w-md space-y-1.5 p-4 text-center`}>
                <Users className="mx-auto h-6 w-6 text-rk-brand" aria-hidden="true" />
                <h3 className="text-base font-extrabold text-rk-forest">{tr("No teams or requests yet", "এখনো কোনো দল বা অনুরোধ নেই")}</h3>
                <p className="text-sm text-rk-muted">
                  {tr(
                    "Volunteers sign up as rescuers on the login page. They appear under Pending approval; approve each one into a team and the team shows here. Requests appear as soon as someone presses SOS.",
                    "স্বেচ্ছাসেবকরা লগ-ইন পাতায় উদ্ধারকারী হিসেবে নিবন্ধন করেন। তাঁরা 'অনুমোদনের অপেক্ষায়' তালিকায় আসেন; প্রত্যেককে একটি দলে অনুমোদন দিলে দলটি এখানে দেখা যাবে। কেউ SOS চাপলেই অনুরোধ এখানে আসে।"
                  )}
                </p>
              </div>
            )}
            {card && (sending || settingsFor || selected?.kind !== "person") && (
              <div className="absolute bottom-3 left-3 z-20 max-h-[80%] w-[min(360px,calc(100%-1.5rem))] overflow-y-auto">{card}</div>
            )}
            {facilities && realModerator && <div className="absolute inset-3 z-30"><FacilitiesPanel bn={bn} onClose={() => setFacilities(false)} picking={pick?.purpose === "facility"} onPickPoint={(done) => setPick({ purpose: "facility", done })} /></div>}
            {assistantOpen && (
              <div className="absolute bottom-20 right-4 z-40 flex max-h-[75%] w-[min(390px,calc(100%-2rem))] flex-col overflow-hidden rounded-2xl shadow-2xl">
                <RokkhaAssistantPanel bn={bn} onClose={() => setAssistantOpen(false)} status={sosStatus} stale={sosStale} state={state} staleSince={sosStale ? (lastUpdated ?? null) : undefined} onRetry={retrySos} act={act} say={say} />
              </div>
            )}
            <button type="button" aria-label={tr("Open Rokkha AI Assistant", "রক্ষা এআই সহকারী খুলুন")} aria-expanded={assistantOpen} onClick={() => setAssistantOpen((open) => !open)} className="absolute bottom-5 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#165B43] text-white shadow-lg ring-4 ring-white/80 hover:bg-[#114835]">
              {assistantOpen ? <X className="h-6 w-6" /> : <MessageSquare className="h-6 w-6" />}
            </button>
          </div>
          {reconnecting}
        </section>
        {/* {desktopTab === "requests" && state && (
          <TeamStrip teams={[...teams].sort((a, b) => (priorityTeamIds.indexOf(a.id) + 1 || 99) - (priorityTeamIds.indexOf(b.id) + 1 || 99)).slice(0, 8)} bn={bn} selectedId={selected?.kind === "team" ? selected.id : null} onPick={(t) => select({ kind: "team", id: t.id })} />
        )} */}
        </div>
        {desktopTab === "requests" && (
          <DispatchPanel state={state} personId={groupId} bn={bn} act={(write) => act(write)} say={say} onPreview={setPreview} onPlan={setPlan} onOpenSos={() => setDesktopTab("sos")} />
        )}
        {assignTarget && state && <TeamAssignDialog open onOpenChange={(open) => { if (!open) setAssignTarget(null); }} state={state} bn={bn} teamId={assignTarget.teamId} personId={assignTarget.personId} onNotice={say} />}
        {assignTarget && !state && (
          <SampleTeamAssignDialog
            teamName={UI_DEMO_TEAMS.find((team) => team.id === assignTarget.teamId)?.name ?? tr("Demo team", "ডেমো দল")}
            bn={bn}
            onClose={() => setAssignTarget(null)}
            onPreview={(text) => say("ok", text)}
          />
        )}
        {dialogs}
      </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div className="absolute inset-0">
        <CommandMap ref={mapRef} controlsTop={controlsTop} mode="moderator" selected={selected} onSelect={select} onPickPoint={onPickPoint} bn={bn} onFocusChange={setFocus} externalFocusBar demoOnly={kind === "demo_moderator"} preview={sending ? preview : null} teamIds={mapTeamIds} />
      </div>
      <div className="pointer-events-none absolute inset-0 z-10 flex flex-col gap-2 p-2 sm:p-3">
        <div ref={topStackRef} className="flex flex-col gap-2">
        <div className="pr-12">
          <StatsBar
            counts={state?.counts ?? null}
            offline={offline}
            bn={bn}
            pending={pending.length}
            onOpenPending={realModerator ? () => setApproveOpen(true) : undefined}
            unread={unread}
            chatOpen={opsOpen}
            onToggleChat={() => (phone ? setSheet(sheet === "ops" ? null : "ops") : setPanel("ops", !panels.ops))}
            menu={menu}
            compact={phone}
            demoOnly={kind === "demo_moderator"}
          />
        </div>
        <div className="flex justify-center pr-12">
          <FocusBar focus={focus} bn={bn} waiting={focusWaiting.waiting} red={focusWaiting.red} demo={kind === "demo_moderator"} onExit={() => mapRef.current?.focusDistrict(null)} />
        </div>
        </div>
        {(hint || notice) && (
          <div className="flex flex-col items-center gap-1.5">
            {hint && (
              <div role="status" className="pointer-events-auto flex max-w-[560px] items-center gap-2 rounded-xl bg-rk-forest px-3 py-2 text-sm font-semibold text-white shadow-md">
                <MousePointerClick className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{hint}</span>
                <button type="button" className="rounded-lg bg-white/15 px-2 py-0.5 text-xs font-bold hover:bg-white/25" onClick={() => { setArmed(null); setPick(null); }}>
                  {tr("Cancel", "বাতিল")}
                </button>
              </div>
            )}
            {notice && (
              <div
                role={notice.kind === "error" ? "alert" : "status"}
                className={`pointer-events-auto flex max-w-[560px] items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold shadow-md ${notice.kind === "error" ? "bg-rk-danger-soft text-rk-danger" : "bg-rk-success-soft text-rk-success"}`}
              >
                <span>{notice.text}</span>
                <button type="button" className="text-xs underline" onClick={() => setNotice(null)}>{tr("Close", "বন্ধ")}</button>
              </div>
            )}
          </div>
        )}
        {!phone && (
          <div className="flex min-h-0 flex-1 items-start justify-between gap-3 pr-12">
            <div className="flex max-h-full flex-col gap-2">{teamsPanel(false)}</div>
            <div className="flex max-h-full min-h-0 w-[340px] flex-col gap-2">
              {panels.ops && state && (
                <div className={`${PANEL} pointer-events-auto max-h-full min-h-0 overflow-y-auto`}>
                  <div className="flex items-center justify-between border-b border-rk-line px-3 py-2">
                    <span className="text-sm font-extrabold text-rk-forest">{tr("Rescue operations", "উদ্ধার কাজ")}</span>
                    <button type="button" className="text-xs underline" onClick={() => setPanel("ops", false)}>{tr("Close", "বন্ধ")}</button>
                  </div>
                  {opsPanel}
                </div>
              )}
              {facilities && realModerator && (
                <FacilitiesPanel bn={bn} onClose={() => setFacilities(false)} picking={pick?.purpose === "facility"} onPickPoint={(done) => setPick({ purpose: "facility", done })} />
              )}
            </div>
          </div>
        )}
        {phone && <div className="flex-1" />}
        {empty && !card && (
          <div className={`${PANEL} pointer-events-auto mx-auto max-w-md space-y-1.5 p-4 text-center`}>
            <Users className="mx-auto h-6 w-6 text-rk-brand" aria-hidden="true" />
            <h3 className="text-base font-extrabold text-rk-forest">{tr("No teams or requests yet", "এখনো কোনো দল বা অনুরোধ নেই")}</h3>
            <p className="text-sm text-rk-muted">
              {tr(
                "Volunteers sign up as rescuers on the login page. They appear under Pending approval; approve each one into a team and the team shows here. Requests appear as soon as someone presses SOS.",
                "স্বেচ্ছাসেবকরা লগ-ইন পাতায় উদ্ধারকারী হিসেবে নিবন্ধন করেন। তাঁরা 'অনুমোদনের অপেক্ষায়' তালিকায় আসেন; প্রত্যেককে একটি দলে অনুমোদন দিলে দলটি এখানে দেখা যাবে। কেউ SOS চাপলেই অনুরোধ এখানে আসে।"
              )}
            </p>
          </div>
        )}
        <div className={`flex items-end gap-3 ${phone ? "flex-col items-stretch" : "pr-[110px]"}`}>
          {card && !(phone && sheet) && <div className={phone ? "w-full" : "w-[360px] shrink-0"}>{card}</div>}
          {!(phone && (card || sheet)) && (
            <div className="flex min-w-0 flex-1 justify-center">
              <SuggestionBar suggestions={suggestions} bn={bn} canSend={canSendSuggestion} onSend={sendSuggestion} />
            </div>
          )}
        </div>
        {phone && (state || localPreview) && (
          <div className={`${PANEL} pointer-events-auto overflow-hidden`}>
            <div className="flex border-b border-rk-line text-xs font-bold" role="tablist">
              {(["teams", "ops", "ai"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={sheet === t}
                  onClick={() => setSheet(sheet === t ? null : t)}
                  className={`flex-1 px-2 py-2.5 ${sheet === t ? "bg-rk-forest text-white" : "text-rk-forest"}`}
                >
                  {t === "teams" ? tr("Teams", "দল") : t === "ops" ? `${tr("Assign", "দায়িত্ব")}${unread ? ` (${n(unread, bn)})` : ""}` : `${tr("AI", "এআই")} (${n(visibleSuggestions(suggestions).length, bn)})`}
                </button>
              ))}
            </div>
            {sheet === null && <p className="truncate px-3 py-1.5 text-xs text-rk-muted">{teamSummary(teams, bn)}</p>}
            {sheet && (
              <div className="h-[42vh] overflow-y-auto">
                {sheet === "teams" && <div className="pt-2.5">{districtIntel}{teamsPanel(true)}</div>}
                {sheet === "ops" && opsPanel}
                {sheet === "ai" && <SuggestionBar suggestions={suggestions} bn={bn} canSend={canSendSuggestion} onSend={sendSuggestion} embedded />}
              </div>
            )}
          </div>
        )}
        {phone && facilities && realModerator && (
          <div className="pointer-events-auto absolute inset-x-2 bottom-2 top-14 z-20">
            <FacilitiesPanel bn={bn} onClose={() => setFacilities(false)} picking={pick?.purpose === "facility"} onPickPoint={(done) => { setPick({ purpose: "facility", done }); }} />
          </div>
        )}
      </div>
      {dialogs}
      {reconnecting}
    </div>
  );
}
