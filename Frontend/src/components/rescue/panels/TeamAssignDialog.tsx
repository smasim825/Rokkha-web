"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Loader2, MapPin, Users } from "lucide-react";
import { createAssignment, sendTeam, type OpsState } from "@/services/operations";
import { roadRoute } from "@/services/routing";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useOpsState } from "../useOpsState";
import { areaDestination, errorText, makeTr, n, placeText, teamPoint } from "./ccShared";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: OpsState;
  bn: boolean;
  teamId?: string | null;
  personId?: string | null;
  onNotice: (kind: "ok" | "error", text: string) => void;
}

const priorityRank = { critical: 0, urgent: 1, standard: 2 };

export function TeamAssignDialog({ open, onOpenChange, state, bn, teamId, personId, onNotice }: Props) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const [selectedTeam, setSelectedTeam] = useState(teamId ?? "");
  const [destination, setDestination] = useState(personId ? `sos:${personId}` : "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const teams = useMemo(
    () => state.teams.filter((team) => team.status === "available" && !team.assignment).sort((a, b) => a.name.localeCompare(b.name)),
    [state.teams]
  );
  const people = useMemo(
    () => state.people
      .filter((person) => person.kind === "sos" && person.status === "available" && !person.assignment)
      .sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority] || b.people - a.people),
    [state.people]
  );
  const areas = useMemo(
    () => state.areas.filter((area) => area.waiting > 0).sort((a, b) => b.waiting - a.waiting || a.name.localeCompare(b.name)),
    [state.areas]
  );

  useEffect(() => {
    if (!open) return;
    setSelectedTeam(teamId ?? "");
    setDestination(personId ? `sos:${personId}` : "");
    setProblem(null);
  }, [open, teamId, personId]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const team = teams.find((candidate) => candidate.id === selectedTeam);
    if (!team) {
      setProblem(tr("Choose an available team.", "একটি প্রস্তুত দল বেছে নিন।"));
      return;
    }

    const [kind, id] = destination.split(":", 2);
    const person = kind === "sos" ? people.find((candidate) => candidate.id === id) : undefined;
    const area = kind === "area" ? areas.find((candidate) => candidate.pcode === id) : undefined;
    const target = person
      ? { lng: person.lng, lat: person.lat }
      : area?.center ?? null;
    if (!target) {
      setProblem(tr("Choose an SOS request or an area that needs help.", "একটি এসওএস অনুরোধ বা সাহায্যপ্রয়োজন এমন এলাকা বেছে নিন।"));
      return;
    }

    setBusy(true);
    setProblem(null);
    try {
      const from = teamPoint(team);
      const route = from ? await roadRoute(from, target).catch(() => null) : null;
      if (person) {
        await act(() => createAssignment(team.id, person.id, route && !route.estimated ? route : undefined));
        onNotice("ok", tr(`${team.name} assigned to the SOS request.`, `${team.name}-কে এসওএস অনুরোধে দায়িত্ব দেওয়া হয়েছে।`));
      } else if (area) {
        const dest = areaDestination(area);
        await act(() => sendTeam(team.id, dest.target, route && !route.estimated ? route : undefined));
        onNotice("ok", tr(`${team.name} sent to ${area.name}.`, `${team.name}-কে ${area.name}-এ পাঠানো হয়েছে।`));
      }
      onOpenChange(false);
    } catch (error) {
      setProblem(errorText(error, tr));
    } finally {
      setBusy(false);
    }
  };

  const field = "h-10 w-full rounded-xl border border-rk-line bg-white px-3 text-sm text-rk-ink";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogTitle className="text-lg font-extrabold text-rk-forest">{tr("Assign a rescue team", "উদ্ধার দল বরাদ্দ করুন")}</DialogTitle>
        <DialogDescription className="text-sm text-rk-muted">
          {tr("Choose an available team and a live SOS request or area that needs help.", "একটি প্রস্তুত দল এবং লাইভ এসওএস অনুরোধ বা সাহায্যপ্রয়োজন এমন এলাকা বেছে নিন।")}
        </DialogDescription>
        <form onSubmit={submit} className="mt-4 space-y-3">
          <label className="block space-y-1.5 text-xs font-bold text-rk-forest">
            {tr("Available team", "প্রস্তুত দল")}
            <select className={field} value={selectedTeam} onChange={(event) => setSelectedTeam(event.target.value)} required>
              <option value="">{tr("Select a team", "দল বেছে নিন")}</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}{team.organization ? ` · ${team.organization}` : ""}</option>)}
            </select>
            {teams.length === 0 && <span className="block font-medium text-rk-muted">{tr("No unassigned available teams right now.", "এখন কোনো অবরাদ্দকৃত প্রস্তুত দল নেই।")}</span>}
          </label>

          <label className="block space-y-1.5 text-xs font-bold text-rk-forest">
            {tr("SOS request or area", "এসওএস অনুরোধ বা এলাকা")}
            <select className={field} value={destination} onChange={(event) => setDestination(event.target.value)} required>
              <option value="">{tr("Choose a destination", "গন্তব্য বেছে নিন")}</option>
              {people.length > 0 && (
                <optgroup label={tr("Open SOS requests", "খোলা এসওএস অনুরোধ")}>
                  {people.map((person) => (
                    <option key={person.id} value={`sos:${person.id}`}>
                      {person.priority.toUpperCase()} · {placeText(person) || tr(`${person.people} people`, `${n(person.people, bn)} জন`)}
                    </option>
                  ))}
                </optgroup>
              )}
              {areas.length > 0 && (
                <optgroup label={tr("Areas needing help", "সাহায্যপ্রয়োজন এমন এলাকা")}>
                  {areas.map((area) => <option key={area.pcode} value={`area:${area.pcode}`}>{area.name} · {n(area.waiting, bn)} {tr("waiting", "অপেক্ষায়")}</option>)}
                </optgroup>
              )}
            </select>
          </label>

          {problem && <p role="alert" className="rounded-lg bg-rk-danger-soft px-3 py-2 text-xs font-semibold text-rk-danger">{problem}</p>}
          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="flex items-center gap-1.5 text-[11px] text-rk-muted">
              {destination.startsWith("sos:") ? <Users className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
              {tr("Route safety is unverified.", "পথের নিরাপত্তা যাচাই করা হয়নি।")}
            </p>
            <button type="submit" disabled={busy || !teams.length} className="inline-flex h-10 items-center gap-2 rounded-xl bg-rk-forest px-4 text-sm font-bold text-white hover:bg-rk-brand-strong disabled:opacity-50">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {tr("Assign team", "দল বরাদ্দ করুন")}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
