"use client";

// Volunteers waiting for approval (spec 6.7): approve into a team (an existing
// one or a new one, chosen in the same row) or reject. Real moderators only.

import React, { useState } from "react";
import { Loader2 } from "lucide-react";
import { approveAccount, rejectAccount, type OpsTeam, type PendingAccount } from "@/services/operations";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useOpsState } from "../useOpsState";
import { BTN_MAIN, BTN_SOFT, errorText, makeTr } from "./ccShared";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: PendingAccount[];
  teams: OpsTeam[];
  bn: boolean;
  onChanged: () => void;
  onNotice: (kind: "ok" | "error", text: string) => void;
}

const NEW = "__new__";

export function ApproveDialog({ open, onOpenChange, accounts, teams, bn, onChanged, onNotice }: Props) {
  const tr = makeTr(bn);
  const realTeams = teams.filter((t) => !t.demo).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogTitle className="text-lg font-extrabold text-rk-forest">{tr("Pending approval", "অনুমোদনের অপেক্ষায়")}</DialogTitle>
        <DialogDescription className="text-sm text-rk-muted">
          {tr("Volunteers who signed up as rescuers. Put each one in a team to approve them.", "যাঁরা উদ্ধারকারী হিসেবে নিবন্ধন করেছেন। অনুমোদন দিতে প্রত্যেককে একটি দলে দিন।")}
        </DialogDescription>
        <div className="mt-4 space-y-2.5">
          {accounts.length === 0 && <p className="rounded-xl bg-rk-page px-3 py-3 text-sm text-rk-muted">{tr("Nobody is waiting.", "কেউ অপেক্ষায় নেই।")}</p>}
          {accounts.map((a) => (
            <PendingRow key={a.id} account={a} teams={realTeams} bn={bn} onChanged={onChanged} onNotice={onNotice} />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PendingRow({ account, teams, bn, onChanged, onNotice }: {
  account: PendingAccount; teams: OpsTeam[]; bn: boolean; onChanged: () => void; onNotice: Props["onNotice"];
}) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const [team, setTeam] = useState(teams[0]?.id ?? NEW);
  const [name, setName] = useState("");
  const [org, setOrg] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (what: "approve" | "reject") => {
    if (what === "reject" && !window.confirm(tr(`Reject ${account.name}?`, `${account.name}-কে প্রত্যাখ্যান করবেন?`))) return;
    setBusy(what);
    setProblem(null);
    try {
      if (what === "approve") {
        const choice = team === NEW ? { newTeam: { name: name.trim(), organization: org.trim() } } : { teamId: team };
        await act(() => approveAccount(account.id, choice));
        onNotice("ok", tr(`${account.name} is approved.`, `${account.name} অনুমোদিত।`));
      } else {
        await act(() => rejectAccount(account.id));
        onNotice("ok", tr(`${account.name} was rejected.`, `${account.name} প্রত্যাখ্যাত।`));
      }
      onChanged();
    } catch (error) {
      setProblem(errorText(error, tr));
    } finally {
      setBusy(null);
    }
  };

  const field = "h-9 rounded-lg border border-rk-line bg-white px-2 text-sm";
  const newOk = name.trim().length >= 2 && org.trim().length >= 2;
  return (
    <div className="space-y-2 rounded-xl border border-rk-line bg-white px-3 py-2.5">
      <div className="text-sm">
        <b className="text-rk-forest">{account.name}</b> <span className="text-rk-muted">· {account.email}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={tr(`Team for ${account.name}`, `${account.name}-এর দল`)} value={team} onChange={(e) => setTeam(e.target.value)} className={`${field} min-w-0 flex-1`}>
          {teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.organization ? ` (${t.organization})` : ""}</option>)}
          <option value={NEW}>{tr("New team…", "নতুন দল…")}</option>
        </select>
        {team === NEW && (
          <>
            <input aria-label={tr("New team name", "নতুন দলের নাম")} placeholder={tr("Team name", "দলের নাম")} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={`${field} min-w-0 flex-1`} />
            <input aria-label={tr("Organisation", "সংস্থা")} placeholder={tr("Organisation", "সংস্থা")} value={org} maxLength={80} onChange={(e) => setOrg(e.target.value)} className={`${field} min-w-0 flex-1`} />
          </>
        )}
      </div>
      {problem && <p role="alert" className="rounded-lg bg-rk-danger-soft px-2 py-1 text-xs font-semibold text-rk-danger">{problem}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={`${BTN_SOFT} py-1.5`} disabled={busy !== null} onClick={() => run("reject")}>
          {busy === "reject" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {tr("Reject", "প্রত্যাখ্যান")}
        </button>
        <button type="button" className={`${BTN_MAIN} py-1.5`} disabled={busy !== null || (team === NEW && !newOk)} onClick={() => run("approve")}>
          {busy === "approve" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {tr("Approve", "অনুমোদন")}
        </button>
      </div>
    </div>
  );
}
