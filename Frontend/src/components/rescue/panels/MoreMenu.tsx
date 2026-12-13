"use client";

// The ⋯ menu of a real moderator (spec 6.6, 6.11): demo world on/off, the public
// view link, and "More": Facilities and Close a fake or duplicate SOS. The demo
// moderator never gets this menu (the backend refuses all of it for them too).

import React, { useEffect, useRef, useState } from "react";
import { Building2, Eye, MoreHorizontal, XCircle } from "lucide-react";
import { closeSos } from "@/services/rescue";
import { setDemoWorld, type OpsPerson } from "@/services/operations";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useOpsState } from "../useOpsState";
import { BTN_MAIN, BTN_SOFT, errorText, makeTr, personLabel, showLiveMissions } from "./ccShared";

interface Props {
  bn: boolean;
  demoWorld: boolean;
  onFacilities: () => void;
  onCloseSos: () => void;
  onNotice: (kind: "ok" | "error", text: string) => void;
  compact?: boolean;
}

export function MoreMenu({ bn, demoWorld, onFacilities, onCloseSos, onNotice, compact }: Props) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleDemo = async () => {
    setBusy(true);
    try {
      await act(() => setDemoWorld(!demoWorld));
      onNotice("ok", !demoWorld ? tr("Scenario teams and requests are on.", "পরিস্থিতির দল ও অনুরোধ চালু।") : tr("Scenario is off: only live teams and requests.", "পরিস্থিতি বন্ধ: শুধু লাইভ দল ও অনুরোধ।"));
    } catch (error) {
      onNotice("error", errorText(error, tr));
    } finally {
      setBusy(false);
    }
  };

  const item = "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold text-rk-forest hover:bg-rk-page";
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={tr("Settings and more", "সেটিংস ও আরও")}
        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-rk-line bg-white/95 text-rk-forest shadow-md hover:bg-rk-page"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div role="menu" className={`absolute right-0 top-11 z-30 w-64 rounded-2xl border border-rk-line bg-white p-1.5 shadow-lg ${compact ? "max-w-[85vw]" : ""}`}>
          <button type="button" role="switch" aria-checked={demoWorld} disabled={busy} onClick={toggleDemo} className={`${item} justify-between`}>
            <span>{tr("Scenario teams", "পরিস্থিতির দল")}</span>
            <span className={`relative h-5 w-9 rounded-full transition ${demoWorld ? "bg-rk-forest" : "bg-slate-300"}`} aria-hidden="true">
              <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${demoWorld ? "left-[18px]" : "left-0.5"}`} />
            </span>
          </button>
          <a role="menuitem" href="/rescue?view=live" className={item} onClick={(e) => { setOpen(false); showLiveMissions(e); }}>
            <Eye className="h-4 w-4" aria-hidden="true" /> {tr("Live missions map", "লাইভ মিশন মানচিত্র")}
          </a>
          <div className="mx-2.5 mb-1 mt-2 text-[11px] font-bold uppercase tracking-wide text-rk-muted">{tr("More", "আরও")}</div>
          <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); onFacilities(); }}>
            <Building2 className="h-4 w-4" aria-hidden="true" /> {tr("Facilities", "সুবিধা ও আশ্রয়কেন্দ্র")}
          </button>
          <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); onCloseSos(); }}>
            <XCircle className="h-4 w-4" aria-hidden="true" /> {tr("Close a fake or duplicate SOS", "ভুয়া বা দ্বিগুণ SOS বন্ধ করুন")}
          </button>
        </div>
      )}
    </div>
  );
}

const REASONS = [
  { id: "duplicate", en: "Duplicate of another request", bn: "অন্য অনুরোধের পুনরাবৃত্তি" },
  { id: "not_genuine", en: "Not genuine (fake or test)", bn: "আসল নয় (ভুয়া বা পরীক্ষা)" },
  { id: "other", en: "Other reason", bn: "অন্য কারণ" },
] as const;

/** Close a real SOS that should not be on the board (existing POST /sos/{id}/close). */
export function CloseSosDialog({ open, onOpenChange, people, preselect, bn, onNotice }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  people: OpsPerson[];
  preselect: string | null;
  bn: boolean;
  onNotice: (kind: "ok" | "error", text: string) => void;
}) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const openSos = people.filter((p) => p.kind === "sos" && !["completed", "cancelled"].includes(p.status));
  const [id, setId] = useState("");
  const [reason, setReason] = useState<(typeof REASONS)[number]["id"]>("duplicate");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setId(preselect && openSos.some((p) => p.id === preselect) ? preselect : "");
      setProblem(null);
      setNote("");
    }
    // only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setBusy(true);
    setProblem(null);
    try {
      await act(() => closeSos(id, reason, note.trim() || undefined));
      onNotice("ok", tr("The request was closed.", "অনুরোধটি বন্ধ করা হয়েছে।"));
      onOpenChange(false);
    } catch (error) {
      setProblem(errorText(error, tr));
    } finally {
      setBusy(false);
    }
  };

  const field = "mt-1 h-10 w-full rounded-xl border border-rk-line bg-white px-3 text-sm";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogTitle className="text-lg font-extrabold text-rk-forest">{tr("Close a fake or duplicate SOS", "ভুয়া বা দ্বিগুণ SOS বন্ধ করুন")}</DialogTitle>
        <DialogDescription className="text-sm text-rk-muted">
          {tr("The request leaves the board and the map. The sender is not told. This is recorded.", "অনুরোধটি বোর্ড ও মানচিত্র থেকে সরে যাবে। পাঠানো ব্যক্তিকে জানানো হয় না। এটি লিখে রাখা হয়।")}
        </DialogDescription>
        {openSos.length === 0 ? (
          <p className="mt-4 rounded-xl bg-rk-page px-3 py-3 text-sm text-rk-muted">{tr("There are no open real requests.", "কোনো খোলা আসল অনুরোধ নেই।")}</p>
        ) : (
          <form onSubmit={submit} className="mt-4 space-y-3">
            <label className="block text-xs font-bold text-rk-muted">
              {tr("Request", "অনুরোধ")}
              <select required value={id} onChange={(e) => setId(e.target.value)} className={field}>
                <option value="">{tr("Choose a request…", "একটি অনুরোধ বেছে নিন…")}</option>
                {openSos.map((p) => (
                  <option key={p.id} value={p.id}>{[p.reference, personLabel(p, tr)].filter(Boolean).join(" · ")}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-rk-muted">
              {tr("Reason", "কারণ")}
              <select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)} className={field}>
                {REASONS.map((r) => <option key={r.id} value={r.id}>{bn ? r.bn : r.en}</option>)}
              </select>
            </label>
            <label className="block text-xs font-bold text-rk-muted">
              {tr("Note (optional)", "নোট (ঐচ্ছিক)")}
              <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={field} />
            </label>
            {problem && <p role="alert" className="rounded-xl bg-rk-danger-soft px-3 py-2 text-sm font-semibold text-rk-danger">{problem}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className={BTN_SOFT} onClick={() => onOpenChange(false)}>{tr("Cancel", "বাতিল")}</button>
              <button type="submit" className={BTN_MAIN} disabled={busy || !id}>{tr("Close request", "অনুরোধ বন্ধ করুন")}</button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
