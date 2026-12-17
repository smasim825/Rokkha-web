"use client";

// The team member's Mission map: the same shared live data as the moderator's
// Command centre and the SOS board (spec 6.10). Always visible: the map with
// my route and my order card (spec 6.11). One click away: chat.

import React, { useEffect, useRef, useState } from "react";
import { Info, MessageSquare, WifiOff } from "lucide-react";
import { CommandMap, type CommandMapHandle, type Selection } from "./CommandMap";
import { useOpsState } from "./useOpsState";
import { MyTeamCard } from "./MyTeamCard";
import { ChatPanel, chatChannels, useChatUnread } from "./panels/ChatPanel";
import { makeTr, n } from "./panels/ccShared";
import type { OpsState } from "@/services/operations";

interface Props {
  bn: boolean;
  /** One-click demo accounts may only use the demo chat channel. */
  demo: boolean;
}

export function MemberMissions({ bn, demo }: Props) {
  const tr = makeTr(bn);
  const { state, offline } = useOpsState();
  const ops = state && "people" in state ? (state as OpsState) : null;
  const mapRef = useRef<CommandMapHandle>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  // The demo note starts open on wider screens; on phones it folds to one line so the map stays usable.
  const [noteOpen, setNoteOpen] = useState(false);
  useEffect(() => setNoteOpen(window.matchMedia("(min-width: 640px)").matches), []);
  const channels = ops
    ? demo
      ? [{ id: "demo", label: tr("Ops room", "অপারেশন কক্ষ") }]
      : chatChannels("member", ops.teams, ops.viewer.team_id, bn)
    : [];
  const unread = useChatUnread(channels.map((c) => c.id), chatOpen || !ops);

  return (
    <div className="relative h-[calc(100dvh-210px)] min-h-[540px] overflow-hidden rounded-2xl border border-rk-line shadow-sm">
      <CommandMap ref={mapRef} mode="member" selected={selected} onSelect={setSelected} bn={bn} />

      {offline && (
        <div className="absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-full bg-[#fff1d6] px-3 py-1 text-xs font-bold text-[#8a5a00] shadow">
          <WifiOff className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
          {tr("Reconnecting…", "আবার সংযোগ হচ্ছে…")}
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col gap-2 sm:inset-x-auto sm:left-3 sm:w-[360px]">
        {ops && demo && (
          <details
            data-testid="demo-rescuer-note"
            open={noteOpen}
            onToggle={(e) => setNoteOpen((e.currentTarget as HTMLDetailsElement).open)}
            className="pointer-events-auto rounded-2xl border border-rk-warning-accent bg-rk-warning-soft p-3 text-[13px] leading-snug text-rk-ink shadow"
          >
            <summary className="flex min-h-[24px] cursor-pointer list-none items-center gap-1.5 font-bold text-rk-forest">
              <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="flex-1">{tr("Demo rescue team: simulated scenario", "ডেমো উদ্ধারকারী দল: সিমুলেটেড পরিস্থিতি")}</span>
              <span className="text-xs font-semibold text-rk-muted underline">{noteOpen ? tr("Hide", "লুকান") : tr("What can I do?", "কী করতে পারি?")}</span>
            </summary>
            <p className="mt-1">
              {tr(
                "Orders come from the demo moderator. Use the buttons below to report your status. Real help requests show only as anonymous pins: no names or phone numbers, and demo accounts cannot change them.",
                "নির্দেশ আসে ডেমো মডারেটরের কাছ থেকে। নিচের বোতাম দিয়ে আপনার অবস্থা জানান। আসল সাহায্যের অনুরোধ শুধু নামহীন চিহ্ন হিসেবে দেখা যায়: নাম বা ফোন নম্বর নেই, আর ডেমো অ্যাকাউন্ট সেগুলো বদলাতে পারে না।"
              )}
            </p>
            <p className="mt-1 text-rk-muted">
              {tr("To give orders yourself, sign out and choose “Rescue login”.", "নিজে নির্দেশ দিতে চাইলে সাইন আউট করে “উদ্ধার লগ ইন” বেছে নিন।")}
            </p>
          </details>
        )}
        {ops ? (
          <div className="pointer-events-auto">
            <MyTeamCard state={ops} bn={bn} />
          </div>
        ) : (
          <div className="pointer-events-auto rounded-2xl border border-rk-line bg-white p-4 text-sm text-rk-muted shadow-lg">{tr("Loading the live picture…", "লাইভ চিত্র লোড হচ্ছে…")}</div>
        )}
      </div>

      {ops && (
        <div className="absolute left-3 top-3 z-10 flex flex-col items-start gap-2">
          {chatOpen ? (
            <div className="w-[min(340px,calc(100vw-48px))]">
              <ChatPanel channels={channels} bn={bn} onClose={() => setChatOpen(false)} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setChatOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rk-line bg-white px-3 py-2 text-sm font-bold text-rk-forest shadow"
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              {tr("Chat", "চ্যাট")}
              {unread > 0 && <span className="rounded-full bg-[#e5484d] px-1.5 text-xs text-white">{n(unread, bn)}</span>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
