"use client";

// A team member's current order with big status buttons (spec 6.11: the core
// thing a team needs in the field). Status changes go through the shared
// store, so the moderator's map and the SOS board update with them.

import React, { useState } from "react";
import { Loader2, MapPin, Navigation } from "lucide-react";
import { setMyStatus, type OpsState, type OpsTeam, type TeamStatusChoice } from "@/services/operations";
import { directionsUrl } from "@/services/routing";
import { teamPositionAt } from "@/lib/opsGeo";
import { useOpsState } from "./useOpsState";
import { errorText, makeTr, n, statusColor, statusText } from "./panels/ccShared";

interface Props {
  state: OpsState;
  bn: boolean;
}

const BTN = "inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-bold transition disabled:opacity-50";

function hereNow(): Promise<{ lng: number; lat: number } | undefined> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(undefined);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lng: p.coords.longitude, lat: p.coords.latitude }),
      () => resolve(undefined),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });
}

export function MyTeamCard({ state, bn }: Props) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const [busy, setBusy] = useState<TeamStatusChoice | "here" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [helped, setHelped] = useState("1");
  const team: OpsTeam | undefined = state.teams.find((t) => t.id === state.viewer.team_id);

  if (!team) {
    return (
      <section aria-label={tr("My team", "আমার দল")} className="rounded-2xl border border-rk-line bg-white p-4 text-sm text-rk-muted shadow-lg">
        {tr("Your account is not in a team yet. A moderator will place you in one.", "আপনার অ্যাকাউন্ট এখনো কোনো দলে নেই। একজন মডারেটর আপনাকে দলে যুক্ত করবেন।")}
      </section>
    );
  }

  const order = team.order;
  const sosTarget = order?.target.kind === "sos" && order.leg !== "back" && !order.as_support;
  const run = async (status: TeamStatusChoice | "here", outcome?: { people_helped: number }) => {
    setBusy(status);
    setError(null);
    try {
      if (status === "here") {
        const at = await hereNow();
        if (!at) throw new Error(tr("Location not available on this phone.", "এই ফোনে অবস্থান পাওয়া যায়নি।"));
        await act(() => setMyStatus(team.status === "on_site" ? "on_site" : "available", at));
      } else {
        await act(() => setMyStatus(status, undefined, outcome));
      }
      setAsking(false);
    } catch (e) {
      setError(errorText(e, tr));
    } finally {
      setBusy(null);
    }
  };

  const from = teamPositionAt(team, Date.now());
  const goUrl = order && from ? directionsUrl({ lng: from[0], lat: from[1] }, { lng: order.target.lng, lat: order.target.lat }) : null;

  return (
    <section aria-label={tr("My team", "আমার দল")} className="space-y-3 rounded-2xl border border-rk-line bg-white p-4 shadow-lg">
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 rounded-full" style={{ background: statusColor(team.status) }} aria-hidden="true" />
        <h3 className="flex-1 text-base font-extrabold text-rk-forest">{team.name}</h3>
        <span className="text-xs font-bold text-rk-muted">{statusText(team.status, bn)}</span>
      </div>

      {order && team.status !== "available" ? (
        <div className="rounded-xl bg-rk-page p-3 text-sm">
          <p className="font-bold text-rk-ink">
            <MapPin className="mr-1 inline h-4 w-4 text-rk-forest" aria-hidden="true" />
            {order.leg === "back" ? tr("Going back to base", "ঘাঁটিতে ফিরছে") : order.target.label || tr("A point on the map", "মানচিত্রের একটি স্থান")}
          </p>
          <p className="mt-1 text-xs text-rk-muted">
            {tr(`${n((order.distance_m / 1000).toFixed(1), bn)} km`, `${n((order.distance_m / 1000).toFixed(1), bn)} কিমি`)}
            {team.eta_at && ` · ${tr("arrive", "পৌঁছানো")} ${new Date(team.eta_at).toLocaleTimeString(bn ? "bn-BD" : "en-GB", { hour: "2-digit", minute: "2-digit" })}`}
            {order.by && ` · ${tr(`sent by ${order.by.name}`, `পাঠিয়েছেন ${order.by.name}`)}`}
          </p>
          {goUrl && (
            <a href={goUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-rk-forest underline underline-offset-4">
              <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
              {tr("Open directions", "পথ নির্দেশনা খুলুন")}
            </a>
          )}
        </div>
      ) : (
        <p className="text-sm text-rk-muted">{tr("No order right now. Wait for the moderator or chat with them.", "এখন কোনো নির্দেশ নেই। মডারেটরের জন্য অপেক্ষা করুন বা চ্যাটে কথা বলুন।")}</p>
      )}

      {asking ? (
        <div className="space-y-2">
          <label className="block text-sm font-bold text-rk-ink">
            {tr("How many people did you help?", "কতজনকে সাহায্য করেছেন?")}
            <input type="number" min={0} value={helped} onChange={(e) => setHelped(e.target.value)} className="mt-1 w-full rounded-lg border border-rk-line px-3 py-2" />
          </label>
          <div className="flex gap-2">
            <button type="button" className={`${BTN} border border-rk-line bg-white text-rk-muted`} onClick={() => setAsking(false)}>{tr("Cancel", "বাতিল")}</button>
            <button type="button" className={`${BTN} bg-rk-forest text-white`} disabled={busy !== null} onClick={() => run("done", { people_helped: Math.max(0, parseInt(helped, 10) || 0) })}>
              {busy === "done" && <Loader2 className="h-4 w-4 animate-spin" />}
              {tr("Confirm done", "সম্পন্ন নিশ্চিত করুন")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {team.status === "en_route" && (
            <button type="button" className={`${BTN} bg-[#2e9e6a] text-white`} disabled={busy !== null} onClick={() => run("on_site")}>
              {busy === "on_site" && <Loader2 className="h-4 w-4 animate-spin" />}
              {tr("On site", "ঘটনাস্থলে")}
            </button>
          )}
          {team.status === "on_site" && (
            <button type="button" className={`${BTN} bg-rk-forest text-white`} disabled={busy !== null} onClick={() => (sosTarget ? setAsking(true) : run("done"))}>
              {busy === "done" && <Loader2 className="h-4 w-4 animate-spin" />}
              {tr("Done", "সম্পন্ন")}
            </button>
          )}
          {(team.status === "en_route" || team.status === "on_site") && !sosTarget && (
            <button type="button" className={`${BTN} border border-rk-line bg-white text-rk-ink`} disabled={busy !== null} onClick={() => run("returning")}>
              {busy === "returning" && <Loader2 className="h-4 w-4 animate-spin" />}
              {tr("Returning", "ফিরছি")}
            </button>
          )}
          {(team.status === "available" || team.status === "on_site") && (
            <button type="button" className={`${BTN} border border-rk-line bg-white text-rk-muted`} disabled={busy !== null} onClick={() => run("here")}>
              {busy === "here" && <Loader2 className="h-4 w-4 animate-spin" />}
              {tr("I'm here", "আমি এখানে")}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-xs font-semibold text-[#b3261e]">{error}</p>}
    </section>
  );
}
