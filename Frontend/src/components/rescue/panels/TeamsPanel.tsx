"use client";

// The team list (spec 6.11: closed by default to one line). Open: teams
// grouped by status or by organisation and, for real
// moderators, "Pending approval (n)". Every row says where the team is now
// (district) and, while the map is focused on a district, how far away it is:
// teams in or nearest that district come first.

import React, { useEffect, useMemo, useState } from "react";
import { Building2, ChevronDown, ChevronUp, MapPin, UserPlus, Users } from "lucide-react";
import type { OpsTeam } from "@/services/operations";
import { featureContains } from "@/lib/routeSafety";
import { TEAM_FALLBACK_COLOR, initials } from "../commandMapLayers";
import type { MapFocus } from "../commandMapExtras";
import { distKm, kmNumber } from "@/lib/geo";
import { loadDistricts, placeName } from "../../map/geoData";
import { CAPABILITY_TEXT } from "./SelectionCard";
import { PANEL, STATUS_ORDER, makeTr, n, readStore, statusColor, statusText, teamPoint, writeStore } from "./ccShared";

type Grouping = "status" | "org";
type TeamFilter = "all" | "available" | "assigned" | "on_site" | "returning";
const GROUP_KEY = "rk.cc.teamGrouping";

interface Props {
  teams: OpsTeam[];
  bn: boolean;
  open: boolean;
  onToggle: () => void;
  selectedId: string | null;
  onPick: (team: OpsTeam) => void;
  pending: number;
  onOpenPending?: () => void;
  /** Phones: the list sits in the bottom sheet, always open, no own frame. */
  embedded?: boolean;
  /** The district the map is focused on: nearest teams first. */
  focus?: MapFocus | null;
  /** The team the mouse is on (map or list): its row lights up. */
  hotId?: string | null;
  onHoverTeam?: (id: string | null) => void;
  onAssign?: (team: OpsTeam) => void;
  totalTeamCount?: number;
  showAllTeams?: boolean;
  onToggleAllTeams?: () => void;
}

export function teamSummary(teams: OpsTeam[], bn: boolean): string {
  const tr = makeTr(bn);
  const count = (s: string) => teams.filter((t) => t.status === s).length;
  return tr(
    `${teams.length} teams · ${count("en_route")} moving · ${count("on_site")} on site · ${count("returning")} returning`,
    `${n(teams.length, bn)}টি দল · ${n(count("en_route"), bn)} পথে · ${n(count("on_site"), bn)} ঘটনাস্থলে · ${n(count("returning"), bn)} ফিরছে`
  );
}

type DistrictFC = { features: { properties: { pcode: string; name: string } | null; geometry: { type: string; coordinates: unknown } | null }[] };

/** District name at a point, from the boundary file (downloaded once, shared with the map). */
function useDistrictAt() {
  const [fc, setFc] = useState<DistrictFC | null>(null);
  useEffect(() => {
    let alive = true;
    loadDistricts().then((d) => alive && setFc(d as unknown as DistrictFC)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return useMemo(() => {
    const cache = new Map<string, { pcode: string; name: string } | null>();
    return (lng: number, lat: number) => {
      if (!fc) return null;
      const key = `${lng.toFixed(3)},${lat.toFixed(3)}`;
      if (!cache.has(key)) cache.set(key, fc.features.find((f) => featureContains(f, lng, lat))?.properties ?? null);
      return cache.get(key) ?? null;
    };
  }, [fc]);
}

export function TeamsPanel({ teams, bn, open, onToggle, selectedId, onPick, pending, onOpenPending, embedded, focus, hotId, onHoverTeam, onAssign, totalTeamCount, showAllTeams, onToggleAllTeams }: Props) {
  const tr = makeTr(bn);
  const [grouping, setGrouping] = useState<Grouping>("status");
  const [filter, setFilter] = useState<TeamFilter>("all");
  useEffect(() => setGrouping(readStore<Grouping>(GROUP_KEY, "status")), []);
  const group = (g: Grouping) => {
    setGrouping(g);
    writeStore(GROUP_KEY, g);
  };
  const districtAt = useDistrictAt();
  const now = Date.now();

  const rows = teams
    .filter((team) => {
      if (filter === "available") return team.status === "available" && !team.assignment;
      if (filter === "assigned") return !!team.assignment || team.status === "en_route";
      if (filter === "on_site") return team.status === "on_site";
      if (filter === "returning") return team.status === "returning";
      return true;
    })
    .map((t) => {
      const p = teamPoint(t, now);
      const district = p ? districtAt(p.lng, p.lat) : null;
      const away = p && focus ? (district?.pcode === focus.pcode ? 0 : distKm([p.lng, p.lat], [(focus.bbox[0] + focus.bbox[2]) / 2, (focus.bbox[1] + focus.bbox[3]) / 2])) : null;
      return { t, district, away };
    });
  const order = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    (focus ? (a.away ?? 1e9) - (b.away ?? 1e9) : 0) || a.t.name.localeCompare(b.t.name);

  const known = new Set<string>(STATUS_ORDER);
  const groups =
    grouping === "status"
      ? [...STATUS_ORDER, "other"].map((s) => ({
          key: s,
          title: s === "other" ? tr("Other", "অন্যান্য") : statusText(s, bn),
          dot: statusColor(s),
          members: null as number | null,
          rows: rows.filter((r) => (s === "other" ? !known.has(r.t.status) : r.t.status === s)).sort(order),
        }))
      : Array.from(new Set(rows.map((r) => r.t.organization || "—")))
          .sort((a, b) => a.localeCompare(b))
          .map((org) => {
            const list = rows.filter((r) => (r.t.organization || "—") === org).sort(order);
            return {
              key: org,
              title: org === "—" ? tr("No organisation", "সংগঠন নেই") : org,
              dot: null as string | null,
              members: list.reduce((s, r) => s + (r.t.members ?? 0), 0),
              rows: list,
            };
          });
  const shownGroups = groups.filter((g) => g.rows.length);
  const uiPreview = teams.some((team) => team.id.startsWith("ui-team-"));

  const summary = (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] font-bold text-rk-forest"
    >
      <Users className="h-4 w-4 shrink-0 text-rk-brand" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{teamSummary(teams, bn)}</span>
      {pending > 0 && <span className="rounded-full bg-rk-danger px-1.5 text-[11px] text-white" aria-hidden="true">{n(pending, bn)}</span>}
      {open ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
    </button>
  );

  const seg = (on: boolean) => `rounded-md px-2.5 py-1 ${on ? "bg-rk-forest text-white" : "text-rk-muted hover:bg-rk-page"}`;
  const list = (
    <section aria-label={tr("Teams", "দলসমূহ")} className="space-y-2.5 px-3 pb-3">
      {uiPreview && (
        <p className="rounded-lg bg-amber-50 px-2.5 py-2 text-[11px] font-medium text-amber-900">
          {tr("UI preview teams only; no live team status is connected.", "শুধু UI প্রিভিউ দল; লাইভ দলের অবস্থা সংযুক্ত নয়।")}
        </p>
      )}
      {totalTeamCount !== undefined && totalTeamCount > 3 && onToggleAllTeams && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-rk-page px-2.5 py-2 text-[11px] text-rk-muted">
          <span>{showAllTeams ? tr("All teams shown", "সব দল দেখানো হচ্ছে") : tr("Top 3 teams for current response", "বর্তমান উদ্ধারের জন্য শীর্ষ ৩টি দল")}</span>
          <button type="button" onClick={onToggleAllTeams} className="shrink-0 font-bold text-rk-forest underline underline-offset-2">
            {showAllTeams ? tr("Show top 3", "শীর্ষ ৩টি দেখান") : tr(`Show all ${n(totalTeamCount, bn)}`, `সব ${n(totalTeamCount, bn)}টি দেখান`)}
          </button>
        </div>
      )}
      {onAssign && (
        <label className="block space-y-1 text-[11px] font-bold text-rk-muted">
          {tr("Filter teams", "দল ফিল্টার করুন")}
          <select
            aria-label={tr("Filter teams by status", "অবস্থা অনুযায়ী দল ফিল্টার করুন")}
            value={filter}
            onChange={(event) => setFilter(event.target.value as TeamFilter)}
            className="h-9 w-full rounded-lg border border-rk-line bg-white px-2.5 text-sm font-semibold text-rk-forest"
          >
            <option value="all">{tr("All teams", "সব দল")}</option>
            <option value="available">{tr("Available", "প্রস্তুত")}</option>
            <option value="assigned">{tr("Assigned / on the way", "বরাদ্দ / পথে")}</option>
            <option value="on_site">{tr("Reached", "পৌঁছেছে")}</option>
            <option value="returning">{tr("Returning", "ফিরছে")}</option>
          </select>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="inline-flex rounded-lg border border-rk-line p-0.5 text-xs font-bold" role="group" aria-label={tr("Group by", "যেভাবে সাজানো")}>
          <button type="button" aria-pressed={grouping === "status"} onClick={() => group("status")} className={seg(grouping === "status")}>{tr("By status", "অবস্থা")}</button>
          <button type="button" aria-pressed={grouping === "org"} onClick={() => group("org")} className={seg(grouping === "org")}>{tr("By organisation", "সংগঠন")}</button>
        </div>
      </div>
      {focus && (
        <p className="flex items-center gap-1.5 rounded-lg bg-rk-brand-soft px-2.5 py-1.5 text-xs font-semibold text-rk-forest">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {tr(`Nearest to ${focus.name} first`, `${placeName({ level: 2, pcode: focus.pcode, name: focus.name }, true)}-এর নিকটতম দল আগে`)}
        </p>
      )}
      {pending > 0 && onOpenPending && (
        <button type="button" onClick={onOpenPending} className="flex w-full items-center gap-2 rounded-xl bg-rk-warning-soft px-3 py-2 text-left text-sm font-bold text-rk-warning">
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          {tr(`Pending approval (${pending})`, `অনুমোদনের অপেক্ষায় (${n(pending, bn)})`)}
        </button>
      )}
      {shownGroups.length === 0 && <p className="py-2 text-sm text-rk-muted">{tr("No teams yet.", "এখনো কোনো দল নেই।")}</p>}
      {shownGroups.map((g) => (
        <div key={g.key}>
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-rk-muted">
            {g.dot ? <span className="h-2 w-2 rounded-full" style={{ background: g.dot }} aria-hidden="true" /> : <Building2 className="h-3.5 w-3.5" aria-hidden="true" />}
            <span className="truncate">{g.title}</span>
            <span>· {tr(`${g.rows.length} ${g.rows.length === 1 ? "team" : "teams"}`, `${n(g.rows.length, bn)}টি দল`)}</span>
            {g.members ? <span>· {tr(`${g.members} people`, `${n(g.members, bn)} জন`)}</span> : null}
          </div>
          <ul className="space-y-1">
            {g.rows.map(({ t, district, away }) => (
              <li key={t.id} className="flex items-center gap-1">
                <button
                  type="button"
                  data-cc-team=""
                  data-name={t.name}
                  data-status={t.status}
                  data-demo={String(t.demo)}
                  data-placed={String(!!(t.position || t.base))}
                  onClick={() => onPick(t)}
                  onMouseEnter={() => onHoverTeam?.(t.id)}
                  onMouseLeave={() => onHoverTeam?.(null)}
                  onFocus={() => onHoverTeam?.(t.id)}
                  onBlur={() => onHoverTeam?.(null)}
                  aria-current={selectedId === t.id ? "true" : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm transition ${selectedId === t.id ? "bg-rk-brand-soft" : hotId === t.id ? "bg-rk-page ring-1 ring-rk-brand/40" : "hover:bg-rk-page"}`}
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-white"
                    style={{ background: t.color || TEAM_FALLBACK_COLOR, boxShadow: `0 0 0 2px ${statusColor(t.status)}` }}
                    aria-hidden="true"
                  >
                    {initials(t.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-bold text-rk-forest">{t.name}</span>
                      {t.id.startsWith("ui-team-") && <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-slate-600">{tr("Preview", "প্রিভিউ")}</span>}
                    </span>
                    <span className="block truncate text-xs text-rk-muted">
                      {statusText(t.status, bn)}
                      {t.order?.target.label && t.status !== "available"
                        ? ` → ${t.order.target.label}`
                        : t.capabilities.length
                        ? ` · ${t.capabilities.map((c) => (bn ? CAPABILITY_TEXT[c]?.bn : CAPABILITY_TEXT[c]?.en) || c).join(" · ")}`
                        : ""}
                    </span>
                    <span className="flex items-center gap-1 truncate text-[11px] font-semibold text-slate-500">
                      <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                      {district
                        ? tr(`${district.name} district`, `${placeName({ level: 2, pcode: district.pcode, name: district.name }, true)} জেলা`)
                        : t.position || t.base ? tr("Location shown on map", "মানচিত্রে অবস্থান") : tr("No location yet", "এখনো অবস্থান নেই")}
                      {away !== null && (
                        <span className={`ml-auto shrink-0 rounded-full px-1.5 ${away === 0 ? "bg-rk-success-soft text-rk-success" : "bg-rk-page text-rk-muted"}`}>
                          {away === 0 ? tr("here", "এখানে") : tr(`${kmNumber(away, bn)} km away`, `${kmNumber(away, bn)} কিমি দূরে`)}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
                {onAssign && (
                  <button
                    type="button"
                    onClick={() => onAssign(t)}
                    disabled={t.status !== "available" || !!t.assignment}
                    className="h-8 shrink-0 rounded-lg border border-rk-line px-2 text-[11px] font-bold text-rk-forest hover:bg-rk-page disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {tr("Assign", "বরাদ্দ")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );

  if (embedded) return list;
  return (
    <div className={`${PANEL} pointer-events-auto w-[340px] overflow-hidden`}>
      {summary}
      {open && <div className="max-h-[52vh] overflow-y-auto border-t border-rk-line pt-2.5">{list}</div>}
    </div>
  );
}
