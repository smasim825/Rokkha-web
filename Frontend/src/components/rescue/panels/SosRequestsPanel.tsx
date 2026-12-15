"use client";

import React, { useState } from "react";
import { AlertTriangle, RefreshCw, WifiOff } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PRIORITY_STYLE } from "@/lib/rescueLabels";
import { BTN_SOFT, makeTr, n } from "./ccShared";
import { UI_SOS_SAMPLES } from "./rescueUiSamples";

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

// ── The SOS tab ───────────────────────────────────────────────────────────────
//
// The list of real requests is the rescue operations panel (FastAPI /ops/state, /ops/recommendations,
// /ops/assignments); this component decides what to show around it, so a missing list is never
// mistaken for "no SOS requests":
//   ready    the live picture loaded (children = the rescue operations panel)
//   loading  first load in progress
//   offline  the server did not answer: an error with Retry, never an empty list
//   preview  the no-server-login preview: clearly labelled sample requests, nothing is real

export type SosStatus = "ready" | "loading" | "offline" | "preview";

export function SosRequestsPanel({
  bn,
  status,
  stale = false,
  onRetry,
  children,
}: {
  bn: boolean;
  status: SosStatus;
  /** Live data is on screen but the last refresh failed. */
  stale?: boolean;
  onRetry: () => void;
  children?: React.ReactNode;
}) {
  const tr = makeTr(bn);

  if (status === "ready") {
    return (
      <div>
        {stale && (
          <div role="alert" className="mx-3 mb-2 flex items-start gap-2 rounded-xl border border-rk-warning-accent bg-rk-warning-soft px-3 py-2 text-xs text-rk-warning">
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-bold">{tr("Connection lost. This list may be out of date.", "সংযোগ বিচ্ছিন্ন। এই তালিকা পুরোনো হতে পারে।")}</p>
              <p className="mt-0.5 text-rk-ink">{tr("Trying again every few seconds. New requests will not show until it reconnects.", "কয়েক সেকেন্ড পরপর আবার চেষ্টা চলছে। সংযোগ ফিরলে নতুন অনুরোধ দেখা যাবে।")}</p>
            </div>
            <button type="button" onClick={onRetry} className={`${BTN_SOFT} shrink-0 py-1 text-xs`}>{tr("Retry now", "এখনই আবার")}</button>
          </div>
        )}
        {children}
      </div>
    );
  }

  if (status === "loading") {
    return (
      <section role="status" aria-label={tr("Loading SOS requests", "এসওএস অনুরোধ লোড হচ্ছে")} className="space-y-3 px-3 pb-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="animate-pulse rounded-xl border border-rk-line bg-white p-3 shadow-sm">
            <div className="mb-2 h-4 w-2/3 rounded bg-rk-secondary" />
            <div className="h-3 w-1/2 rounded bg-rk-secondary" />
          </div>
        ))}
        <p className="text-center text-xs text-rk-muted">{tr("Loading the live picture…", "লাইভ চিত্র লোড হচ্ছে…")}</p>
      </section>
    );
  }

  if (status === "offline") {
    return (
      <section className="space-y-3 px-3 pb-4">
        <div role="alert" className="rounded-xl border border-rk-danger-accent bg-rk-danger-soft px-3 py-3 text-xs text-rk-danger">
          <p className="flex items-center gap-1.5 font-bold"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{tr("Could not load SOS requests", "এসওএস অনুরোধ লোড করা যায়নি")}</p>
          <p className="mt-1 text-rk-ink">
            {tr(
              "The server did not answer. This is not an empty list: there may be requests waiting. Retry, and call 999 for any emergency you hear about.",
              "সার্ভার সাড়া দেয়নি। এটি খালি তালিকা নয়: অনুরোধ অপেক্ষায় থাকতে পারে। আবার চেষ্টা করুন, আর কোনো জরুরি অবস্থার খবর পেলে ৯৯৯-এ ফোন করুন।"
            )}
          </p>
        </div>
        <button type="button" onClick={onRetry} className="flex w-full items-center justify-center gap-2 rounded-xl border border-rk-line bg-white py-2 text-xs font-bold text-rk-forest hover:bg-rk-page">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {tr("Retry", "আবার চেষ্টা")}
        </button>
      </section>
    );
  }

  // preview: sample requests, labelled on the panel and on every card
  return (
    <section aria-label={tr("Sample SOS requests", "নমুনা এসওএস অনুরোধ")} className="space-y-3 px-3 pb-4" data-testid="sos-preview">
      <div role="status" className="rounded-xl border border-rk-info/30 bg-rk-info-soft px-3 py-2 text-xs text-rk-info">
        <p className="font-bold">{tr("Sample data: not real SOS requests", "নমুনা তথ্য: বাস্তব এসওএস অনুরোধ নয়")}</p>
        <p className="mt-0.5 text-rk-ink">
          {tr(
            "You are in the preview without a server login. These requests are made up to show the layout. Sign in as a moderator to see real requests.",
            "আপনি সার্ভার লগ-ইন ছাড়া প্রিভিউতে আছেন। এই অনুরোধগুলো বানানো, শুধু নকশা দেখানোর জন্য। বাস্তব অনুরোধ দেখতে মডারেটর হিসেবে লগ-ইন করুন।"
          )}
        </p>
      </div>
      <ul className="space-y-2">
        {UI_SOS_SAMPLES.map((sample) => {
          const pr = PRIORITY_STYLE[sample.priority];
          return (
            <li key={sample.id} className="rounded-xl border border-dashed border-rk-muted bg-white p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full bg-rk-secondary px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-rk-muted">{tr("Sample", "নমুনা")}</span>
                <span className="rounded-full px-2 py-0.5 text-[10px] font-extrabold" style={{ background: pr.soft, color: pr.color }}>{bn ? pr.bn : pr.en}</span>
                <h3 className="truncate text-sm font-extrabold text-rk-forest">{sample.location}</h3>
              </div>
              <p className="mt-1 text-xs text-rk-muted">
                {n(sample.people, bn)} {tr("people", "জন")} · {sample.needs.join(", ")}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
