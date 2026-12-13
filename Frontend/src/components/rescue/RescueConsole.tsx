"use client";

// The rescue panel. Only for rescue teams and moderators: everyone else sees
// the Rescue login (one click, no password) instead. Inside, one clear row of
// panels, all reading the same shared live data:
//   Moderator panel   (moderators) the Command centre: teams, needs, chat, AI tips
//   My team           (rescue teams) my order, my route and chat
//   Live missions map every team and mission on one read-only map
//   SOS board         the real requests sent with the SOS button
// "?view=live" opens the Live missions map directly.

import React, { useEffect, useState } from "react";
import { LayoutDashboard, ListChecks, Map as MapIcon, Radar, ShieldCheck } from "lucide-react";
import { AccountUser } from "@/services/auth";
import { Language } from "@/lib/translations";
import { RescuePanel } from "../RescuePanel";
import { QuickEntry } from "../QuickEntry";
import { MemberMissions } from "./MemberMissions";
import { OpsStateProvider } from "./useOpsState";
import { CommandCentre } from "./CommandCentre";
import { PublicLiveMap } from "./PublicLiveMap";
import { LIVE_MISSIONS_EVENT } from "./panels/ccShared";

interface Props {
  user: AccountUser | null;
  lang: Language;
  onEntered: (user: AccountUser) => void;
  onOpenLogin: () => void;
}

type View = "command" | "team" | "live" | "board";

export function RescueConsole({ user, lang, onEntered, onOpenLogin }: Props) {
  const bn = lang === "bn";
  const tr = (en: string, bnText: string) => (bn ? bnText : en);
  const moderator = user?.role === "admin";
  const [view, setView] = useState<View>(() => {
    try {
      if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("view") === "live") return "live";
    } catch {
      // no URL access: keep the default panel
    }
    return moderator ? "command" : "team";
  });
  useEffect(() => {
    setView((v) => (v === "live" || v === "board" ? v : moderator ? "command" : "team"));
  }, [moderator]);
  useEffect(() => {
    const toLive = () => setView("live");
    window.addEventListener(LIVE_MISSIONS_EVENT, toLive);
    return () => window.removeEventListener(LIVE_MISSIONS_EVENT, toLive);
  }, []);

  // A volunteer still waiting for approval (or a rescuer without a team) cannot read the live picture yet (spec 6.1).
  const waiting = user?.role === "rescuer" && (user.status === "pending" || !user.team);
  const allowed = !waiting && (user?.role === "rescuer" || user?.role === "admin");

  if (!allowed) {
    return (
      <div className="mx-auto max-w-lg space-y-4 py-6">
        {waiting ? (
          <p role="status" className="rounded-xl bg-[#fff1d6] px-4 py-3 text-sm font-semibold text-[#8a5a00]">
            {tr(
              "Waiting for approval: a moderator will check your account and put you in a team. The rescue panel opens as soon as that is done.",
              "অনুমোদনের অপেক্ষায়: একজন মডারেটর আপনার অ্যাকাউন্ট যাচাই করে দলে যুক্ত করবেন। তারপরই উদ্ধার প্যানেল খুলবে।"
            )}
          </p>
        ) : (
          <div className="rounded-2xl border border-rk-line bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-rk-brand-soft text-rk-forest">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-lg font-extrabold text-rk-forest">{tr("Rescue teams and moderators only", "শুধু উদ্ধারকারী দল ও মডারেটরদের জন্য")}</h2>
                <p className="text-sm text-rk-muted">{tr("The moderator panel and the live missions map open after login.", "লগ ইনের পর মডারেটর প্যানেল ও লাইভ মিশন মানচিত্র খুলবে।")}</p>
              </div>
            </div>
            {user && <p className="mb-3 text-sm text-rk-muted">{tr("This account is not a rescue account.", "এই অ্যাকাউন্টটি উদ্ধারকারীর নয়।")}</p>}
            <QuickEntry lang={lang} roles={["rescue"]} onEntered={(u) => u && onEntered(u)} />
            <button type="button" onClick={onOpenLogin} className="mt-3 block w-full text-center text-sm font-semibold text-rk-muted underline underline-offset-4 hover:text-rk-forest">
              {tr("Sign in with your own rescue account", "নিজের উদ্ধার অ্যাকাউন্ট দিয়ে লগ ইন করুন")}
            </button>
          </div>
        )}
      </div>
    );
  }

  const opsMode = moderator ? "moderator" : "member";
  const tabs: { id: View; label: string; hint: string; Icon: typeof MapIcon }[] = [
    moderator
      ? { id: "command", label: tr("Moderator panel", "মডারেটর প্যানেল"), hint: tr("Assign teams with AI recommendations and track every mission", "এআই পরামর্শে দল দিন, প্রতিটি মিশন অনুসরণ করুন"), Icon: LayoutDashboard }
      : { id: "team", label: tr("My team", "আমার দল"), hint: tr("Your team's order, route and chat", "আপনার দলের নির্দেশ, পথ ও চ্যাট"), Icon: MapIcon },
    { id: "live", label: tr("Live missions map", "লাইভ মিশন মানচিত্র"), hint: tr("Every team and mission, read-only", "সব দল ও মিশন, শুধু দেখার জন্য"), Icon: Radar },
    { id: "board", label: tr("SOS board", "SOS বোর্ড"), hint: tr("Real requests sent with the SOS button", "SOS বোতামে পাঠানো আসল অনুরোধ"), Icon: ListChecks },
  ];
  // A rescuer who signs in after a moderator must not land on the moderators' panel (and the other way round).
  const shown: View = view === "command" && !moderator ? "team" : view === "team" && moderator ? "command" : view;
  const current = tabs.find((t) => t.id === shown);

  return (
    <OpsStateProvider mode={opsMode}>
      <div className={shown === "live" ? "" : "space-y-2.5"}>
        {shown !== "live" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex max-w-full overflow-x-auto rounded-xl border border-rk-line bg-white p-1 shadow-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label={tr("Rescue panel", "উদ্ধার প্যানেল")}>
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={shown === t.id}
                  onClick={() => setView(t.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-bold transition sm:px-3.5 sm:text-sm ${shown === t.id ? "bg-[#165B43] text-white" : "text-rk-muted hover:bg-rk-page"}`}
                >
                  <t.Icon className="hidden h-4 w-4 sm:block" aria-hidden="true" />
                  {t.label}
                </button>
              ))}
            </div>
            {current && <span className="text-xs text-rk-muted">{current.hint}</span>}
          </div>
        )}
        {shown === "command" ? (
          <div className="h-[calc(100dvh-210px)] min-h-[540px] lg:h-[calc(100dvh-190px)] lg:min-h-[560px]">
            <CommandCentre bn={bn} />
          </div>
        ) : shown === "team" ? (
          <MemberMissions bn={bn} demo={/@(ops|demo)\.rokkha\.app$/i.test(user?.email ?? "")} />
        ) : shown === "live" ? (
          <PublicLiveMap bn={bn} mode={opsMode} fullscreen onExit={() => setView(moderator ? "command" : "team")} />
        ) : (
          <RescuePanel user={user} lang={lang} onOpenLogin={onOpenLogin} />
        )}
      </div>
    </OpsStateProvider>
  );
}
