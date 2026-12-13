"use client";

// One-click entry: big buttons that sign in as a ready-made demo account
// (POST /auth/demo), so nobody has to type an email and password to show or
// test the rescue portal as a team or as the moderator.

import React, { useEffect, useState } from "react";
import { ArrowRight, LifeBuoy, Loader2, ShieldCheck, UserRound } from "lucide-react";
import { AccountUser, AuthError, demoLogin } from "@/services/auth";
import { Language, localError } from "@/lib/translations";

export type EntryRole = "rescue" | "rescuer" | "admin" | "citizen";

interface Props {
  lang: Language;
  /** Which buttons to show, in order. */
  roles?: EntryRole[];
  /** Roles that should enter a local UI preview instead of calling the backend. */
  localDemoRoles?: EntryRole[];
  /** user is null for the citizen button (no account needed). */
  onEntered: (user: AccountUser | null, role: EntryRole) => void;
  compact?: boolean;
}

const TEXT: Record<EntryRole, { en: string; bn: string; subEn: string; subBn: string; color: string; Icon: typeof LifeBuoy }> = {
  // The one entry on the login page: the rescue panel (Moderator panel + Live missions map) as the demo moderator.
  rescue: {
    en: "Rescue login",
    bn: "উদ্ধার লগ ইন",
    subEn: "Open the local moderator UI preview — no server sign-in",
    subBn: "স্থানীয় মডারেটর UI প্রিভিউ খুলুন — সার্ভার লগ-ইন নেই",
    color: "#173D32",
    Icon: ShieldCheck,
  },
  rescuer: {
    en: "Rescue team",
    bn: "উদ্ধারকারী দল",
    subEn: "Mission map: who needs help first and the fastest road there",
    subBn: "মিশন মানচিত্র: কার আগে সাহায্য দরকার ও সবচেয়ে দ্রুত পথ",
    color: "#C62828",
    Icon: LifeBuoy,
  },
  admin: {
    en: "Moderator",
    bn: "মডারেটর",
    subEn: "Command centre: teams, needs and chat on one map",
    subBn: "কমান্ড সেন্টার: এক মানচিত্রে দল, প্রয়োজন ও চ্যাট",
    color: "#173D32",
    Icon: ShieldCheck,
  },
  citizen: {
    en: "Citizen",
    bn: "নাগরিক",
    subEn: "Flood map, warnings, shelters and SOS — no account needed",
    subBn: "বন্যার মানচিত্র, সতর্কতা, আশ্রয়কেন্দ্র ও SOS — অ্যাকাউন্ট লাগবে না",
    color: "#247A5B",
    Icon: UserRound,
  },
};

export function QuickEntry({ lang, roles = ["rescuer", "admin", "citizen"], localDemoRoles = [], onEntered, compact = false }: Props) {
  const bn = lang === "bn";
  const [busy, setBusy] = useState<EntryRole | null>(null);
  const [slow, setSlow] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // The free server sleeps when unused; its first answer can take up to a minute.
  useEffect(() => {
    if (!busy) return setSlow(false);
    const t = window.setTimeout(() => setSlow(true), 4000);
    return () => window.clearTimeout(t);
  }, [busy]);

  const enter = async (role: EntryRole) => {
    setProblem(null);
    if (role === "citizen") return onEntered(null, role);
    if (localDemoRoles.includes(role)) {
      onEntered({
        id: "local-demo-moderator",
        name: "Demo Moderator",
        email: "moderator@local-demo.rokkha.app",
        role: "admin",
        team: null,
        location: null,
        location_label: null,
        district: null,
        location_updated_at: null,
        created_at: new Date().toISOString(),
        status: "active",
      }, role);
      return;
    }
    setBusy(role);
    try {
      onEntered(await demoLogin(role === "rescue" ? "admin" : role), role);
    } catch (error) {
      setProblem(
        error instanceof AuthError && error.status === 404
          ? bn
            ? "এই সার্ভারে এক-ক্লিক প্রবেশের সুবিধাটি এখনও পাওয়া যাচ্ছে না। নিচে ইমেইল দিয়ে লগ ইন করুন।"
            : "One-click entry is not available on this server yet. Sign in with email below."
          : localError((error as Error).message, lang)
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2.5">
      {roles.map((role) => {
        const t = TEXT[role];
        const isBusy = busy === role;
        return (
          <button
            key={role}
            type="button"
            disabled={!!busy}
            onClick={() => enter(role)}
            className={`group flex w-full items-center gap-3.5 rounded-2xl border-2 border-rk-line bg-white text-left shadow-xs transition hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rk-brand disabled:cursor-wait disabled:opacity-70 ${
              compact ? "px-3.5 py-3" : "px-4 py-3.5"
            }`}
            style={{ borderColor: isBusy ? t.color : undefined }}
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white" style={{ background: t.color }}>
              {isBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <t.Icon className="h-5 w-5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-extrabold text-rk-forest">{bn ? t.bn : t.en}</span>
              <span className="block text-[13px] leading-snug text-rk-muted">{bn ? t.subBn : t.subEn}</span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-rk-muted transition group-hover:translate-x-0.5 group-hover:text-rk-forest" />
          </button>
        );
      })}
      {busy && slow && (
        <p role="status" className="text-center text-xs text-rk-muted">
          {bn ? "সার্ভার চালু হচ্ছে, প্রথমবার এক মিনিট পর্যন্ত লাগতে পারে…" : "Waking the server up — the first time can take up to a minute…"}
        </p>
      )}
      {problem && (
        <div role="alert" className="rounded-xl border border-rk-danger-accent/40 bg-rk-danger-soft px-3.5 py-2.5 text-sm font-semibold text-rk-danger">
          {problem}
        </div>
      )}
    </div>
  );
}
