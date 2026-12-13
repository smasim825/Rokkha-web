"use client";

import React, { useState } from "react";
import { AlertTriangle, Users } from "lucide-react";
import { PRIORITY_STYLE } from "@/lib/rescueLabels";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { makeTr, n } from "./ccShared";
import { UI_DEMO_TEAMS, UI_SOS_SAMPLES, type UiSosSample } from "./rescueUiSamples";

export function SampleTeamAssignDialog({
  teamName,
  bn,
  onClose,
  onPreview,
}: {
  teamName: string;
  bn: boolean;
  onClose: () => void;
  onPreview: (message: string) => void;
}) {
  const tr = makeTr(bn);
  const [requestId, setRequestId] = useState(UI_SOS_SAMPLES[0].id);
  const request = UI_SOS_SAMPLES.find((sample) => sample.id === requestId) ?? UI_SOS_SAMPLES[0];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogTitle className="text-lg font-extrabold text-rk-forest">{tr("Preview team assignment", "দল বরাদ্দের প্রিভিউ")}</DialogTitle>
        <DialogDescription className="text-sm text-rk-muted">
          {tr(`${teamName} · UI preview only`, `${teamName} · শুধু UI প্রিভিউ`)}
        </DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onPreview(tr(`${teamName} previewed for ${request.location}. No team was dispatched.`, `${request.location}-এর জন্য ${teamName} প্রিভিউ করা হয়েছে। কোনো দল পাঠানো হয়নি।`));
            onClose();
          }}
          className="mt-4 space-y-3"
        >
          <label className="block space-y-1.5 text-xs font-bold text-rk-forest">
            {tr("Sample SOS request", "নমুনা এসওএস অনুরোধ")}
            <select value={requestId} onChange={(event) => setRequestId(event.target.value)} className="h-10 w-full rounded-xl border border-rk-line bg-white px-3 text-sm font-medium">
              {UI_SOS_SAMPLES.map((sample) => <option key={sample.id} value={sample.id}>{sample.location} · {sample.people} {tr("people", "জন")}</option>)}
            </select>
          </label>
          <p className="rounded-lg bg-rk-info-soft px-3 py-2 text-xs text-rk-info">
            {tr("Sample only. This preview does not contact the server or create a live assignment.", "শুধু নমুনা। এই প্রিভিউ সার্ভারে সংযোগ করে না বা লাইভ বরাদ্দ তৈরি করে না।")}
          </p>
          <button type="submit" className="h-10 w-full rounded-xl bg-rk-forest text-sm font-bold text-white hover:bg-rk-brand-strong">{tr("Preview assignment", "বরাদ্দ প্রিভিউ")}</button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SosRequestsPanel({ bn }: { bn: boolean }) {
  const tr = makeTr(bn);
  const [request, setRequest] = useState<UiSosSample | null>(null);
  const [teamId, setTeamId] = useState("");
  const [previewAssignments, setPreviewAssignments] = useState<Record<string, string>>({});

  const openAssign = (sample: UiSosSample) => {
    setRequest(sample);
    setTeamId(UI_DEMO_TEAMS.find((team) => team.name === sample.suggestedTeam)?.id ?? UI_DEMO_TEAMS[0].id);
  };

  const confirmPreview = (event: React.FormEvent) => {
    event.preventDefault();
    const team = UI_DEMO_TEAMS.find((candidate) => candidate.id === teamId);
    if (request && team) setPreviewAssignments((current) => ({ ...current, [request.id]: team.name }));
    setRequest(null);
  };

  return (
    <section aria-label={tr("SOS requests", "এসওএস অনুরোধসমূহ")} className="space-y-3 px-3 pb-4">
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
        <span className="font-extrabold">{tr("UI SAMPLE DATA", "UI নমুনা তথ্য")}</span>
        {" · "}
        {tr("These placeholder requests are not live incidents and cannot dispatch teams.", "এগুলো নমুনা অনুরোধ, লাইভ ঘটনা নয় এবং দল পাঠায় না।")}
      </div>
      {UI_SOS_SAMPLES.map((sample, index) => {
        const priority = PRIORITY_STYLE[sample.priority];
        const assignedTeam = previewAssignments[sample.id];
        return (
          <article key={sample.id} className="rounded-xl border border-rk-line bg-white p-3 shadow-sm">
            <div className="flex items-start gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-white" style={{ background: priority.color }}>{index + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="truncate text-sm font-extrabold text-rk-forest">{sample.location}</h3>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-slate-600">{tr("Sample", "নমুনা")}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-rk-muted">
                  <span className="rounded-full px-2 py-0.5 font-bold" style={{ background: priority.soft, color: priority.color }}>{bn ? priority.bn : priority.en}</span>
                  <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" />{n(sample.people, bn)} {tr("people", "জন")}</span>
                </div>
                <p className="mt-1.5 text-xs text-rk-muted">{sample.needs.join(" · ")}</p>
                {assignedTeam && <p className="mt-2 text-xs font-bold text-rk-success">{tr("Preview team", "প্রিভিউ দল")}: {assignedTeam}</p>}
              </div>
            </div>
            <button type="button" onClick={() => openAssign(sample)} className="mt-3 h-8 w-full rounded-lg border border-rk-line text-xs font-bold text-rk-forest hover:bg-rk-page">
              {assignedTeam ? tr("Change preview assignment", "প্রিভিউ বরাদ্দ পরিবর্তন") : tr("Assign team", "দল বরাদ্দ")}
            </button>
          </article>
        );
      })}

      <Dialog open={!!request} onOpenChange={(open) => { if (!open) setRequest(null); }}>
        <DialogContent className="max-w-md">
          <DialogTitle className="text-lg font-extrabold text-rk-forest">{tr("Preview team assignment", "দল বরাদ্দের প্রিভিউ")}</DialogTitle>
          <DialogDescription className="text-sm text-rk-muted">
            {request && `${request.location} · ${n(request.people, bn)} ${tr("people", "জন")}`}
          </DialogDescription>
          <form onSubmit={confirmPreview} className="mt-4 space-y-3">
            <label className="block space-y-1.5 text-xs font-bold text-rk-forest">
              {tr("Suggested team", "প্রস্তাবিত দল")}
              <select value={teamId} onChange={(event) => setTeamId(event.target.value)} className="h-10 w-full rounded-xl border border-rk-line bg-white px-3 text-sm font-medium">
                {UI_DEMO_TEAMS.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
              </select>
            </label>
            <p className="flex items-center gap-1.5 rounded-lg bg-rk-info-soft px-3 py-2 text-xs text-rk-info">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {tr("Preview only. No live assignment or map location is created.", "শুধু প্রিভিউ। কোনো লাইভ বরাদ্দ বা মানচিত্রের অবস্থান তৈরি হবে না।")}
            </p>
            <button type="submit" className="h-10 w-full rounded-xl bg-rk-forest text-sm font-bold text-white hover:bg-rk-brand-strong">
              {tr("Save preview", "প্রিভিউ সংরক্ষণ")}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
