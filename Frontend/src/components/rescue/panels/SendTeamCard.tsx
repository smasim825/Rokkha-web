"use client";

// Confirm a send (spec 6.2): road distance and time from OSRM (a straight-line
// estimate tagged "approximate" when OSRM cannot answer), then one main button.
// A 409 because another team already has the SOS offers "Send as support":
// the team goes to the same place without taking the request over.

import React, { useEffect, useState } from "react";
import { Loader2, Navigation, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { sendTeam, type OpsTeam } from "@/services/operations";
import { estimateTravel, roadRoute, type RoadRoute } from "@/services/routing";
import { classifyRoute, SAFETY_COLOR, SAFETY_TEXT } from "@/lib/routeSafety";
import { kmNumber, minText } from "@/lib/geo";
import { useOpsState } from "../useOpsState";
import { useHazards } from "../useHazards";
import { BTN_MAIN, BTN_SOFT, PANEL, conflictOwner, errorText, makeTr, teamPoint, type Destination } from "./ccShared";

interface Props {
  team: OpsTeam;
  dest: Destination;
  bn: boolean;
  onSent: (team: OpsTeam, text: string) => void;
  onCancel: () => void;
  /** The road route once known (null while loading), so the map can draw it. */
  onRoute?: (coords: [number, number][] | null) => void;
}

export function SendTeamCard({ team, dest, bn, onSent, onCancel, onRoute }: Props) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const { zones } = useHazards();
  const [route, setRoute] = useState<RoadRoute | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; owner: string | null } | null>(null);
  const from = teamPoint(team);
  const fromKey = from ? `${from.lng.toFixed(2)},${from.lat.toFixed(2)}` : "";

  useEffect(() => {
    setRoute(null);
    setProblem(null);
    onRoute?.(null);
    if (!from) return;
    const ctrl = new AbortController();
    roadRoute(from, { lng: dest.lng, lat: dest.lat }, ctrl.signal)
      .then((r) => {
        setRoute(r);
        onRoute?.(r.coords);
      })
      .catch(() => {});
    return () => ctrl.abort();
    // from is re-derived each render; fromKey is its stable identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team.id, fromKey, dest.lng, dest.lat]);

  const guess = from ? estimateTravel(from, dest) : null;
  const safety = route ? classifyRoute(route.coords, zones) : null;
  const hasBoat = team.capabilities.includes("boat");
  const shown = route ?? (guess ? { km: guess.km, min: guess.min, estimated: true } : null);

  const go = async (asSupport: boolean) => {
    setBusy(true);
    setProblem(null);
    const useRoute = route && !route.estimated ? route : undefined;
    try {
      await act(
        () => sendTeam(team.id, dest.target, useRoute, asSupport),
        (s) => ({ ...s, teams: s.teams.map((t) => (t.id === team.id ? { ...t, status: "en_route" } : t)) }) as typeof s
      );
      onSent(team, asSupport
        ? tr(`${team.name} is on the way to support.`, `${team.name} সহায়তায় রওনা হয়েছে।`)
        : tr(`${team.name} is on the way to ${dest.label}.`, `${team.name} ${dest.label}-এর পথে।`));
    } catch (error) {
      setProblem({ text: errorText(error, tr), owner: asSupport || !dest.realSos ? null : conflictOwner(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={tr("Send a team", "দল পাঠান")} className={`${PANEL} pointer-events-auto w-full space-y-2.5 p-3.5`}>
      <div className="flex items-start gap-2">
        <Navigation className="mt-0.5 h-4 w-4 shrink-0 text-rk-brand" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-sm text-rk-ink">
          {tr("Send", "পাঠান")} <b className="text-rk-forest">{team.name}</b> {tr("to", "→")} <b className="text-rk-forest">{dest.label}</b>
        </p>
        <button type="button" onClick={onCancel} className="rounded-lg p-1 text-rk-muted hover:bg-rk-page" aria-label={tr("Cancel", "বাতিল")}>
          <X className="h-4 w-4" />
        </button>
      </div>
      {!from ? (
        <p className="rounded-xl bg-rk-warning-soft px-3 py-2 text-sm font-semibold text-rk-warning">
          {tr("This team has no base or position yet. Set its base in the team settings first.", "এই দলের এখনো কোনো ঘাঁটি বা অবস্থান নেই। আগে দলের সেটিংসে ঘাঁটি ঠিক করুন।")}
        </p>
      ) : shown && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-rk-muted">
          <b className="text-base font-extrabold text-rk-forest">{tr(`${kmNumber(shown.km, bn)} km`, `${kmNumber(shown.km, bn)} কিমি`)}</b>
          <span>·</span>
          <b className="text-base font-extrabold text-rk-forest">{minText(shown.min, bn)}</b>
          {!route ? (
            <span className="inline-flex items-center gap-1 text-xs"><Loader2 className="h-3 w-3 animate-spin" /> {tr("checking roads…", "রাস্তা দেখা হচ্ছে…")}</span>
          ) : route.estimated ? (
            <span className="rounded-full bg-rk-warning-soft px-2 py-0.5 text-[11px] font-bold text-rk-warning">{tr("approximate", "আনুমানিক")}</span>
          ) : (
            <span className="text-xs">{tr("by road", "সড়কপথে")}</span>
          )}
        </p>
      )}
      {safety && (
        <div
          className="flex items-start gap-2 rounded-xl px-3 py-2 text-sm"
          style={{ background: `${SAFETY_COLOR[safety.worst]}14`, color: SAFETY_COLOR[safety.worst] }}
        >
          {safety.worst === "safe" ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
          <div className="min-w-0">
            <p className="font-bold">{tr(SAFETY_TEXT[safety.worst].en, SAFETY_TEXT[safety.worst].bn)}</p>
            {safety.worst !== "safe" && (
              <p className="text-xs font-semibold text-rk-ink">
                {safety.blockedM > 0 && tr(`${kmNumber(safety.blockedM / 1000, bn)} km under water. `, `${kmNumber(safety.blockedM / 1000, bn)} কিমি পানির নিচে। `)}
                {safety.riskyM > 0 && tr(`${kmNumber(safety.riskyM / 1000, bn)} km with water likely. `, `${kmNumber(safety.riskyM / 1000, bn)} কিমিতে পানি থাকতে পারে। `)}
                {safety.worst === "blocked"
                  ? hasBoat
                    ? tr("This team has a boat: it can cross by water.", "এই দলের নৌকা আছে: পানিপথে পার হতে পারবে।")
                    : tr("This team has no boat: send a boat team or expect delays.", "এই দলের নৌকা নেই: নৌকাসহ দল পাঠান বা দেরি হতে পারে।")
                  : tr("Drive slowly and check the water depth.", "ধীরে চালান, পানির গভীরতা দেখে নিন।")}
              </p>
            )}
            <p className="mt-0.5 text-[10.5px] font-semibold text-rk-muted">{tr("From our flood forecast", "আমাদের বন্যার পূর্বাভাস থেকে")}</p>
          </div>
        </div>
      )}
      {problem && (
        <div role="alert" className="space-y-2 rounded-xl bg-rk-danger-soft px-3 py-2 text-sm font-semibold text-rk-danger">
          <p>{problem.owner ? tr(`${problem.owner} is already responding to this request.`, `${problem.owner} ইতিমধ্যে এই অনুরোধে সাড়া দিচ্ছে।`) : problem.text}</p>
          {problem.owner && (
            <button type="button" className={BTN_SOFT} disabled={busy} onClick={() => go(true)}>
              {tr("Send as support", "সহায়তা হিসেবে পাঠান")}
            </button>
          )}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={BTN_SOFT} onClick={onCancel}>{tr("Cancel", "বাতিল")}</button>
        <button type="button" className={BTN_MAIN} disabled={busy || !from} onClick={() => go(!!dest.asSupport)}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {tr(`Send ${team.name}`, `${team.name} পাঠান`)}
        </button>
      </div>
    </section>
  );
}
