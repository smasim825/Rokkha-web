"use client";

// The left rail of the rescue maps (wide screens): the three live numbers, then
// one list at a time, Districts or Teams. Moving the mouse over a row lights up
// the same district or team on the map, and the map does the same back; a click
// flies there. Nothing sits on top of the map any more.

import { countView } from "@/lib/opsCounts";
import React, { useEffect, useMemo, useState } from "react";
import { Home, Search, ShieldAlert, Users, WifiOff } from "lucide-react";
import type { OpsCounts, OpsTeam } from "@/services/operations";
import type { DistrictForecast } from "@/lib/routeSafety";
import { districtRisk } from "@/lib/routeSafety";
import { levelFromChance } from "@/lib/levels";
import { LevelBadge } from "../rk/LevelBadge";
import { StatTile } from "../rk/StatTile";
import { ListRow } from "../rk/ListRow";
import { DIVISIONS_BN } from "@/lib/translations";
import { loadDistricts, placeName } from "../map/geoData";
import { STATE_COLOR, districtOf, type AreaLike } from "./commandMapLayers";
import type { Hover, MapFocus } from "./commandMapExtras";
import { TeamsPanel } from "./panels/TeamsPanel";
import { makeTr, n } from "./panels/ccShared";

type District = { pcode: string; name: string; division: string };
export type AreaRow = AreaLike & { district_pcode?: string | null; teams_on_site?: string[]; teams_coming?: string[] };

export function SideStats({ counts, offline, bn, demoOnly }: { counts: OpsCounts | null; offline: boolean; bn: boolean; demoOnly?: boolean }) {
  const tr = makeTr(bn);
  const items = [
    { key: "under_served" as const, label: tr("areas need help", "এলাকায় সাহায্য দরকার"), color: STATE_COLOR.red, Icon: Users },
    { key: "people_waiting" as const, label: tr("people waiting", "জন অপেক্ষায়"), color: STATE_COLOR.amber, Icon: Home },
    { key: "teams_active" as const, label: tr("teams active", "দল কাজে"), color: STATE_COLOR.green, Icon: ShieldAlert },
  ];
  return (
    <section aria-label={demoOnly ? tr("Simulated demo numbers", "সিমুলেটেড ডেমো সংখ্যা") : tr("Live numbers", "লাইভ সংখ্যা")} className="border-b border-rk-line px-3 py-3">
      {/* hidden: demo label and stats boxes
      {demoOnly && (
        <p data-testid="demo-counts-label" className="mb-2 inline-flex items-center rounded-full bg-rk-warning-soft px-2 py-0.5 text-[11px] font-bold text-rk-warning">
          {tr("Simulated demo data, not real requests", "সিমুলেটেড ডেমো তথ্য, আসল অনুরোধ নয়")}
        </p>
      )}
      <div className="grid grid-cols-3 gap-2">
        {items.map((it) => {
          const v = counts?.[it.key];
          const { main, demoExtra } = countView(v, demoOnly);
          return (
            <div key={it.key} className="rounded-xl border border-rk-line bg-[#FAF8F2] px-2 py-2.5 text-center">
              <div className="inline-flex items-center justify-center gap-1">
                <it.Icon className="h-4 w-4 shrink-0" style={{ color: it.color }} aria-hidden="true" />
                <b className="text-[18px] font-extrabold leading-none text-rk-forest">{counts ? n(main, bn) : "–"}</b>
              </div>
              <p className="mt-1 text-[10.5px] font-medium leading-tight text-rk-muted">{it.label}</p>
              {counts && demoExtra > 0 && <p className="text-[10px] font-semibold text-rk-muted">{`+${n(demoExtra, bn)} ${tr("demo", "ডেমো")}`}</p>}
            </div>
          );
        })}
      </div>
      */}
      {offline && (
        <p role="status" className="mt-2 inline-flex items-center gap-1 rounded-full bg-rk-warning-soft px-2 py-0.5 text-[11px] font-bold text-rk-warning">
          <WifiOff className="h-3 w-3" aria-hidden="true" />
          {tr("Reconnecting…", "আবার সংযোগ হচ্ছে…")}
        </p>
      )}
    </section>
  );
}

export function DistrictList({ areas, forecast, bn, focus, hot, onHover, onPick, demoOnly = false }: {
  demoOnly?: boolean;
  areas: AreaRow[]; forecast: Map<string, DistrictForecast>; bn: boolean; focus: MapFocus | null;
  hot: Hover | null; onHover: (h: Hover | null) => void; onPick: (pcode: string) => void;
}) {
  const tr = makeTr(bn);
  const [all, setAll] = useState(false);
  const [q, setQ] = useState("");
  const [districts, setDistricts] = useState<District[]>([]);
  useEffect(() => {
    let alive = true;
    loadDistricts()
      .then((fc) => alive && setDistricts(fc.features.map((f) => f.properties as District).filter(Boolean)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const rows = useMemo(() => {
    const by = new Map<string, { waiting: number; red: number; help: number }>();
    for (const a of areas) {
      const d = districtOf(a);
      const r = by.get(d) ?? { waiting: 0, red: 0, help: 0 };
      // Demo-world areas never add to the real numbers.
      if (demoOnly ? a.demo : !a.demo) {
        r.waiting += a.waiting;
        if (a.state === "red") r.red++;
      }
      r.help += (a.teams_on_site?.length ?? 0) + (a.teams_coming?.length ?? 0);
      by.set(d, r);
    }
    return districts
      .map((d) => {
        const s = by.get(d.pcode) ?? { waiting: 0, red: 0, help: 0 };
        // The chip shows the district's flood level, the same word the flood map uses for this day.
        const risk = districtRisk(forecast.get(d.pcode), false);
        const level = levelFromChance(forecast.get(d.pcode)?.probability);
        return { d, ...s, risk, level, name: placeName({ level: 2, pcode: d.pcode, name: d.name }, bn) };
      })
      .sort((a, b) => b.waiting - a.waiting || b.risk - a.risk || a.name.localeCompare(b.name));
  }, [districts, areas, forecast, bn, demoOnly]);

  const term = q.trim().toLowerCase();
  const shown = rows.filter((r) =>
    term ? r.name.toLowerCase().includes(term) || r.d.name.toLowerCase().includes(term) : all || r.waiting > 0 || r.level === "danger" || focus?.pcode === r.d.pcode
  );
  const hidden = rows.length - shown.length;

  return (
    <div className="space-y-2 px-3 pb-3">
      <label className="relative block">
        <span className="sr-only">{tr("Find a district", "জেলা খুঁজুন")}</span>
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-rk-muted" aria-hidden="true" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr("Find a district", "জেলা খুঁজুন")}
          className="h-9 w-full rounded-xl border border-rk-line bg-white pl-8 pr-2 text-sm text-rk-ink placeholder:text-rk-muted focus:outline-none focus:ring-2 focus:ring-rk-brand/40"
        />
      </label>
      {!term && (
        <p className="text-[11px] font-semibold text-rk-muted">
          {all ? tr("All districts, most waiting first", "সব জেলা, বেশি অপেক্ষায় আগে") : tr("Districts that need attention, most waiting first", "যেসব জেলায় নজর দরকার, বেশি অপেক্ষায় আগে")}
        </p>
      )}
      <ul className="space-y-1" aria-label={tr("Districts", "জেলাসমূহ")}>
        {shown.map((r) => {
          const isFocus = focus?.pcode === r.d.pcode;
          const isHot = hot?.kind === "district" && hot.id === r.d.pcode;
          return (
            <li key={r.d.pcode}>
              <ListRow
                data-cc-district={r.d.pcode}
                onClick={() => onPick(r.d.pcode)}
                onMouseEnter={() => onHover({ kind: "district", id: r.d.pcode })}
                onMouseLeave={() => onHover(null)}
                onFocus={() => onHover({ kind: "district", id: r.d.pcode })}
                onBlur={() => onHover(null)}
                selected={isFocus}
                hot={isHot}
                lead={<span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.red > 0 ? STATE_COLOR.red : r.waiting > 0 ? STATE_COLOR.amber : "#cbd5e1" }} aria-hidden="true" />}
                title={r.name}
                meta={
                  <>
                    {bn ? DIVISIONS_BN[r.d.division] || r.d.division : r.d.division}
                    {r.red > 0 ? ` · ${tr(`${r.red} ${r.red === 1 ? "area needs" : "areas need"} help`, `${n(r.red, bn)}টি এলাকায় সাহায্য দরকার`)}` : ""}
                  </>
                }
                trail={
                  <>
                    {(r.level === "danger" || r.level === "get_ready") && <LevelBadge level={r.level} bn={bn} />}
                    {r.waiting > 0 && <b className="w-10 shrink-0 text-right text-rk-heading text-rk-forest">{n(r.waiting, bn)}</b>}
                  </>
                }
              />
            </li>
          );
        })}
      </ul>
      {!term && !all && hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className="w-full rounded-xl border border-rk-line py-1.5 text-xs font-bold text-rk-muted hover:bg-rk-page">
          {tr(`Show all districts (${hidden} more)`, `সব জেলা দেখান (আরও ${n(hidden, bn)}টি)`)}
        </button>
      )}
      {!term && all && (
        <button type="button" onClick={() => setAll(false)} className="w-full rounded-xl border border-rk-line py-1.5 text-xs font-bold text-rk-muted hover:bg-rk-page">
          {tr("Only districts that need attention", "শুধু নজর দরকার এমন জেলা")}
        </button>
      )}
      {shown.length === 0 && <p className="py-3 text-center text-sm text-rk-muted">{tr("No district found.", "কোনো জেলা পাওয়া যায়নি।")}</p>}
    </div>
  );
}

interface RailProps {
  counts: OpsCounts | null;
  offline: boolean;
  demoOnly?: boolean;
  bn: boolean;
  areas: AreaRow[];
  teams: OpsTeam[];
  forecast: Map<string, DistrictForecast>;
  focus: MapFocus | null;
  hot: Hover | null;
  onHover: (h: Hover | null) => void;
  onPickDistrict: (pcode: string) => void;
  selectedTeamId: string | null;
  onPickTeam: (team: OpsTeam) => void;
  pending?: number;
  onOpenPending?: () => void;
}

export function SideRail(p: RailProps) {
  const tr = makeTr(p.bn);
  const [tab, setTab] = useState<"districts" | "teams">("districts");
  const tabs = [
    { id: "districts" as const, label: tr("Districts", "জেলা") },
    { id: "teams" as const, label: `${tr("Teams", "দল")} (${n(p.teams.length, p.bn)})` },
  ];
  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-rk-line px-3.5 py-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#165B43] text-white shadow-xs">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-[16px] font-extrabold leading-tight text-rk-forest">{tr("Rescue panel", "উদ্ধার প্যানেল")}</h2>
          <p className="truncate text-[11px] text-rk-muted">{tr("Direct teams, see needs, chat and AI tips", "দল পরিচালনা, প্রয়োজন, চ্যাট ও এআই পরামর্শ")}</p>
        </div>
      </div>
      <SideStats counts={p.counts} offline={p.offline} bn={p.bn} demoOnly={p.demoOnly} />
      <div className="px-3 pt-2.5">
        <div className="flex gap-1 rounded-xl bg-[#F4F1EA] p-1" role="tablist" aria-label={tr("Lists", "তালিকা")}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${tab === t.id ? "bg-[#165B43] text-white shadow-sm" : "text-rk-muted hover:text-rk-forest"}`}
            >
              {t.label}
              {t.id === "teams" && !!p.pending && <span className="ml-1.5 rounded-full bg-rk-danger px-1.5 text-[10px] text-white">{n(p.pending, p.bn)}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pt-3">
        {tab === "districts" ? (
          <DistrictList areas={p.areas} forecast={p.forecast} bn={p.bn} focus={p.focus} hot={p.hot} onHover={p.onHover} onPick={p.onPickDistrict} demoOnly={p.demoOnly} />
        ) : (
          <TeamsPanel
            teams={p.teams}
            bn={p.bn}
            open
            embedded
            onToggle={() => {}}
            selectedId={p.selectedTeamId}
            onPick={p.onPickTeam}
            pending={p.pending ?? 0}
            onOpenPending={p.onOpenPending}
            focus={p.focus}
            hotId={p.hot?.kind === "team" ? p.hot.id : null}
            onHoverTeam={(id) => p.onHover(id ? { kind: "team", id } : null)}
          />
        )}
      </div>
    </>
  );
}
