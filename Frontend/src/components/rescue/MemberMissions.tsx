"use client";

// The team member's Mission map: the same shared live data as the moderator's
// Command centre and the SOS board (spec 6.10). Always visible: the map with
// my route and my order card (spec 6.11). One click away: chat.

import React, { useRef, useState } from "react";
import { MessageSquare, WifiOff } from "lucide-react";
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
