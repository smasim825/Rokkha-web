"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw, Users } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { makeTr, n } from "./ccShared";
import { UI_DEMO_TEAMS, UI_SOS_SAMPLES } from "./rescueUiSamples";
import {
  fetchRequests,
  assignTeam,
  updateStatus,
  RESCUE_TEAMS,
  type EmergencyRequest,
  type AssignedTeam,
  type RequestStatus,
} from "@/services/emergencyRequests";

// ── Status badge ──────────────────────────────────────────────────────────────

const STATUS_STYLE: Record<
  RequestStatus,
  { label: string; color: string; soft: string }
> = {
  pending: { label: "Pending", color: "#C62828", soft: "#FDECEA" },
  assigned: { label: "Assigned", color: "#1565C0", soft: "#E8F0FB" },
  in_progress: { label: "In Progress", color: "#E07B00", soft: "#FFF3E0" },
  completed: { label: "Completed", color: "#2E7046", soft: "#E6F2E9" },
};

function StatusBadge({ status }: { status: RequestStatus }) {
  const s = STATUS_STYLE[status] ?? { label: status, color: "#64748B", soft: "#F1F5F9" };
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide"
      style={{ background: s.soft, color: s.color }}
    >
      {s.label}
    </span>
  );
}

// ── SampleTeamAssignDialog — kept intact for when state is unavailable ────────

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
  const request =
    UI_SOS_SAMPLES.find((sample) => sample.id === requestId) ?? UI_SOS_SAMPLES[0];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogTitle className="text-lg font-extrabold text-rk-forest">
          {tr("Preview team assignment", "দল বরাদ্দের প্রিভিউ")}
        </DialogTitle>
        <DialogDescription className="text-sm text-rk-muted">
          {tr(`${teamName} · UI preview only`, `${teamName} · শুধু UI প্রিভিউ`)}
        </DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onPreview(
              tr(
                `${teamName} previewed for ${request.location}. No team was dispatched.`,
                `${request.location}-এর জন্য ${teamName} প্রিভিউ করা হয়েছে। কোনো দল পাঠানো হয়নি।`
              )
            );
            onClose();
          }}
          className="mt-4 space-y-3"
        >
          <label className="block space-y-1.5 text-xs font-bold text-rk-forest">
            {tr("Sample SOS request", "নমুনা এসওএস অনুরোধ")}
            <select
              value={requestId}
              onChange={(event) => setRequestId(event.target.value)}
              className="h-10 w-full rounded-xl border border-rk-line bg-white px-3 text-sm font-medium"
            >
              {UI_SOS_SAMPLES.map((sample) => (
                <option key={sample.id} value={sample.id}>
                  {sample.location} · {sample.people} {tr("people", "জন")}
                </option>
              ))}
            </select>
          </label>
          <p className="rounded-lg bg-rk-info-soft px-3 py-2 text-xs text-rk-info">
            {tr(
              "Sample only. This preview does not contact the server or create a live assignment.",
              "শুধু নমুনা। এই প্রিভিউ সার্ভারে সংযোগ করে না বা লাইভ বরাদ্দ তৈরি করে না।"
            )}
          </p>
          <button
            type="submit"
            className="h-10 w-full rounded-xl bg-rk-forest text-sm font-bold text-white hover:bg-rk-brand-strong"
          >
            {tr("Preview assignment", "বরাদ্দ প্রিভিউ")}
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Assign / status dialog ─────────────────────────────────────────────────────

function RequestActionDialog({
  request,
  bn,
  onClose,
  onUpdated,
}: {
  request: EmergencyRequest;
  bn: boolean;
  onClose: () => void;
  onUpdated: (updated: EmergencyRequest) => void;
}) {
  const tr = makeTr(bn);
  const [teamId, setTeamId] = useState(request.assignedTeam?.id ?? RESCUE_TEAMS[0].id);
  const [status, setStatus] = useState<RequestStatus>(request.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const NEXT_STATUSES: RequestStatus[] = ["pending", "assigned", "in_progress", "completed"];

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const team = RESCUE_TEAMS.find((t) => t.id === teamId)!;
      let updated: EmergencyRequest;

      const assigningNewTeam =
        teamId !== request.assignedTeam?.id || status === "assigned";

      if (assigningNewTeam && teamId) {
        // Assign team first (backend also sets status → assigned)
        updated = await assignTeam(request._id, team);
        // If moderator also changed status to something other than assigned, patch again
        if (status !== "assigned" && status !== "pending") {
          updated = await updateStatus(request._id, status);
        }
      } else {
        // Only a status update
        updated = await updateStatus(request._id, status);
      }

      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogTitle className="text-lg font-extrabold text-rk-forest">
          {tr("Manage SOS Request", "এসওএস অনুরোধ পরিচালনা")}
        </DialogTitle>
        <DialogDescription className="text-sm text-rk-muted">
          {request.location.address}
        </DialogDescription>

        <form onSubmit={handleSave} className="mt-3 space-y-4">
          {/* Request info */}
          <div className="rounded-xl border border-rk-line bg-rk-secondary px-3 py-2.5 text-xs text-rk-ink space-y-1">
            <p className="font-semibold">{request.description}</p>
            <p className="text-rk-muted">
              {request.location.latitude.toFixed(5)}, {request.location.longitude.toFixed(5)}
            </p>
            <p className="text-rk-muted font-mono text-[10px]">ID: {request._id.slice(-8)}</p>
          </div>

          {/* Assign team */}
          <label className="block space-y-1.5 text-xs font-bold text-rk-forest">
            {tr("Assign rescue team", "উদ্ধার দল বরাদ্দ")}
            <select
              value={teamId}
              onChange={(e) => setTeamId(e.target.value)}
              className="h-10 w-full rounded-xl border border-rk-line bg-white px-3 text-sm font-medium text-rk-ink"
            >
              {RESCUE_TEAMS.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>

          {/* Status */}
          <label className="block space-y-1.5 text-xs font-bold text-rk-forest">
            {tr("Status", "অবস্থা")}
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as RequestStatus)}
              className="h-10 w-full rounded-xl border border-rk-line bg-white px-3 text-sm font-medium text-rk-ink"
            >
              {NEXT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_STYLE[s].label}
                </option>
              ))}
            </select>
          </label>

          {error && (
            <p className="rounded-lg bg-rk-danger-soft px-3 py-2 text-xs text-rk-danger">
              {error}
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="h-10 flex-1 rounded-xl border border-rk-line text-sm font-bold text-rk-muted hover:bg-rk-page disabled:opacity-50"
            >
              {tr("Cancel", "বাতিল")}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-10 flex-1 rounded-xl bg-rk-forest text-sm font-bold text-white hover:bg-rk-brand-strong disabled:opacity-50"
            >
              {busy ? tr("Saving…", "সংরক্ষণ হচ্ছে…") : tr("Save", "সংরক্ষণ")}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export function SosRequestsPanel({ bn }: { bn: boolean }) {
  const tr = makeTr(bn);
  const [requests, setRequests] = useState<EmergencyRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [active, setActive] = useState<EmergencyRequest | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const data = await fetchRequests();
      setRequests(data);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Failed to load requests.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  function handleUpdated(updated: EmergencyRequest) {
    setRequests((prev) =>
      prev.map((r) => (r._id === updated._id ? updated : r))
    );
  }

  // ── Loading ──
  if (loading) {
    return (
      <section className="space-y-3 px-3 pb-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="rounded-xl border border-rk-line bg-white p-3 shadow-sm animate-pulse">
            <div className="h-4 w-2/3 rounded bg-rk-secondary mb-2" />
            <div className="h-3 w-1/2 rounded bg-rk-secondary" />
          </div>
        ))}
      </section>
    );
  }

  // ── Error ──
  if (fetchError) {
    return (
      <section className="space-y-3 px-3 pb-4">
        <div className="rounded-xl border border-rk-danger-soft bg-rk-danger-soft px-3 py-3 text-xs text-rk-danger">
          <p className="font-bold">{tr("Could not load SOS requests", "এসওএস অনুরোধ লোড করা যায়নি")}</p>
          <p className="mt-0.5 text-rk-muted">{fetchError}</p>
        </div>
        <button
          onClick={load}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-rk-line bg-white py-2 text-xs font-bold text-rk-forest hover:bg-rk-page"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {tr("Retry", "আবার চেষ্টা")}
        </button>
      </section>
    );
  }

  // ── Empty ──
  if (requests.length === 0) {
    return (
      <section className="space-y-3 px-3 pb-4">
        <div className="rounded-xl border border-rk-line bg-white px-3 py-6 text-center text-sm text-rk-muted shadow-sm">
          <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-rk-warning-accent" />
          <p className="font-semibold text-rk-forest">{tr("No SOS requests", "কোনো এসওএস অনুরোধ নেই")}</p>
          <p className="mt-1 text-xs">{tr("New requests from the mobile app will appear here.", "মোবাইল অ্যাপ থেকে নতুন অনুরোধ এখানে দেখাবে।")}</p>
        </div>
        <button
          onClick={load}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-rk-line bg-white py-2 text-xs font-bold text-rk-forest hover:bg-rk-page"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {tr("Refresh", "রিফ্রেশ")}
        </button>
      </section>
    );
  }

  // ── List ──
  return (
    <section aria-label={tr("SOS requests", "এসওএস অনুরোধসমূহ")} className="space-y-3 px-3 pb-4">
      {/* Header with refresh */}
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold text-rk-muted uppercase tracking-wide">
          {n(requests.length, bn)} {tr("request(s)", "টি অনুরোধ")}
        </p>
        <button
          onClick={load}
          className="inline-flex items-center gap-1 rounded-lg border border-rk-line bg-white px-2.5 py-1 text-[11px] font-bold text-rk-forest hover:bg-rk-page"
          aria-label={tr("Refresh requests", "অনুরোধ রিফ্রেশ")}
        >
          <RefreshCw className="h-3 w-3" />
          {tr("Refresh", "রিফ্রেশ")}
        </button>
      </div>

      {requests.map((req, index) => {
        const st = STATUS_STYLE[req.status];
        return (
          <article key={req._id} className="rounded-xl border border-rk-line bg-white p-3 shadow-sm">
            <div className="flex items-start gap-2.5">
              {/* Index bubble */}
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-white"
                style={{ background: req.status === "pending" ? "#C62828" : req.status === "completed" ? "#2E7046" : "#1565C0" }}
              >
                {index + 1}
              </span>

              <div className="min-w-0 flex-1">
                {/* Location / description */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="truncate text-sm font-extrabold text-rk-forest">
                    {req.location.address}
                  </h3>
                </div>

                {/* Status + coords */}
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-rk-muted">
                  <StatusBadge status={req.status} />
                  <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                    {req.location.latitude.toFixed(4)}, {req.location.longitude.toFixed(4)}
                  </span>
                </div>

                {/* Description */}
                <p className="mt-1.5 text-xs text-rk-muted line-clamp-2">{req.description}</p>

                {/* Assigned team */}
                {req.assignedTeam ? (
                  <p className="mt-2 text-xs font-bold text-rk-success">
                    {tr("Team", "দল")}: {req.assignedTeam.name}
                  </p>
                ) : (
                  <p className="mt-2 text-[10px] text-rk-muted italic">
                    {tr("No team assigned", "কোনো দল বরাদ্দ নেই")}
                  </p>
                )}

                {/* Timestamp */}
                <p className="mt-1 text-[10px] text-rk-muted font-mono">
                  {new Date(req.createdAt).toLocaleString()}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActive(req)}
              className="mt-3 h-8 w-full rounded-lg border border-rk-line text-xs font-bold text-rk-forest hover:bg-rk-page"
            >
              {req.assignedTeam
                ? tr("Change team / status", "দল / অবস্থা পরিবর্তন")
                : tr("Assign team", "দল বরাদ্দ")}
            </button>
          </article>
        );
      })}

      {/* Action dialog */}
      {active && (
        <RequestActionDialog
          request={active}
          bn={bn}
          onClose={() => setActive(null)}
          onUpdated={handleUpdated}
        />
      )}
    </section>
  );
}
