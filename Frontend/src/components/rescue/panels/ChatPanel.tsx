"use client";

// Team chat (spec 6.2): a channel picker (All teams, each team, Public; the demo
// moderator only Demo), polled every 5 s while open. Sending goes through `act`
// so the shared picture refreshes too. Also used by team members (Task 13).

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Bot, Send, X } from "lucide-react";
import { getChat, postChat, type ChatMessage, type OpsTeam, type ViewerKind } from "@/services/operations";
import { useOpsState } from "../useOpsState";
import { PANEL, errorText, makeTr, readStore, writeStore } from "./ccShared";

export const CHAT_POLL_MS = 5000;
const UNREAD_POLL_MS = 15000;
const SEEN_KEY = "rk.cc.chatSeen";

export interface Channel {
  id: string;
  label: string;
}

export function chatChannels(kind: ViewerKind | undefined, teams: OpsTeam[], ownTeamId: string | null, bn: boolean): Channel[] {
  const tr = makeTr(bn);
  if (kind === "demo_moderator") return [{ id: "demo", label: tr("Ops room", "অপারেশন কক্ষ") }];
  if (kind === "member") {
    const own = teams.find((t) => t.id === ownTeamId);
    return [{ id: "all", label: tr("All teams", "সব দল") }, ...(own ? [{ id: `team:${own.id}`, label: own.name }] : [])];
  }
  return [
    { id: "all", label: tr("All teams", "সব দল") },
    ...teams.filter((t) => !t.demo).map((t) => ({ id: `team:${t.id}`, label: t.name })),
    { id: "public", label: tr("Public (announcement)", "জনসাধারণ (ঘোষণা)") },
  ];
}

/** New messages (from people, not the automatic ones) on any of these channels since the chat was last open. */
export function useChatUnread(channelIds: string[], chatOpen: boolean): number {
  const [unread, setUnread] = useState(0);
  // Public announcements are posted by the moderator; they never count as unread.
  const key = channelIds.filter((c) => c !== "public").join("|");
  useEffect(() => {
    if (chatOpen) {
      writeStore(SEEN_KEY, new Date().toISOString());
      setUnread(0);
      return;
    }
    let alive = true;
    const ids = key ? key.split("|") : [];
    const check = async () => {
      if (document.hidden || !ids.length) return;
      try {
        const seen = readStore<string | null>(SEEN_KEY, null);
        const lists = await Promise.all(ids.map((c) => getChat(c).catch(() => [] as ChatMessage[])));
        const count = lists.flat().filter((m) => !m.auto && (!seen || m.at > seen)).length;
        if (alive) setUnread(count);
      } catch {
        // the chat button just shows no count
      }
    };
    void check();
    const timer = setInterval(check, UNREAD_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
      writeStore(SEEN_KEY, new Date().toISOString());
    };
  }, [key, chatOpen]);
  return unread;
}

interface Props {
  channels: Channel[];
  bn: boolean;
  onClose?: () => void;
  embedded?: boolean;
}

export function ChatPanel({ channels, bn, onClose, embedded }: Props) {
  const tr = makeTr(bn);
  const { act } = useOpsState();
  const [channel, setChannel] = useState(channels[0]?.id ?? "all");
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const current = useRef(channel);
  current.current = channel;

  useEffect(() => {
    if (!channels.some((c) => c.id === channel) && channels[0]) setChannel(channels[0].id);
  }, [channels, channel]);

  const load = useCallback(async (ch: string) => {
    try {
      const msgs = await getChat(ch);
      // A reply for a channel the user has since left must not show under the new one.
      if (ch !== current.current) return;
      setMessages(msgs);
      setProblem(null);
    } catch (error) {
      setProblem(errorText(error, tr));
    }
    // tr only changes with the language
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bn]);

  useEffect(() => {
    setMessages(null);
    void load(channel);
    const timer = setInterval(() => { if (!document.hidden) void load(channel); }, CHAT_POLL_MS);
    return () => clearInterval(timer);
  }, [channel, load]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    try {
      await act(() => postChat(channel, body));
      setText("");
      setProblem(null);
      await load(channel);
    } catch (error) {
      setProblem(errorText(error, tr));
    } finally {
      setBusy(false);
    }
  };

  const time = (at: string) => new Date(at).toLocaleTimeString(bn ? "bn-BD" : "en-GB", { hour: "2-digit", minute: "2-digit" });

  return (
    <section aria-label={tr("Chat", "চ্যাট")} className={embedded ? "flex h-full min-h-0 flex-col" : `${PANEL} pointer-events-auto flex h-[420px] max-h-[60vh] w-[320px] flex-col overflow-hidden`}>
      <div className="flex items-center gap-2 border-b border-rk-line px-3 py-2">
        <select
          aria-label={tr("Channel", "চ্যানেল")}
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-lg border border-rk-line bg-white px-2 text-sm font-bold text-rk-forest"
        >
          {channels.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        {onClose && (
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-rk-muted hover:bg-rk-page" aria-label={tr("Close chat", "চ্যাট বন্ধ করুন")}>
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
        {messages === null && !problem && <p className="animate-pulse text-sm text-rk-muted">{tr("Loading messages…", "বার্তা আসছে…")}</p>}
        {messages?.length === 0 && <p className="text-sm text-rk-muted">{tr("No messages yet. Say hello to the teams.", "এখনো কোনো বার্তা নেই।")}</p>}
        {messages?.map((m) => (
          <div key={m.id} className={`rounded-xl px-2.5 py-1.5 text-sm ${m.auto ? "bg-rk-page text-rk-muted" : m.sender.role_label === "Moderator" ? "bg-rk-brand-soft text-rk-ink" : "bg-white text-rk-ink ring-1 ring-rk-line"}`}>
            <div className="flex items-center gap-1 text-[11px] font-bold text-rk-muted">
              {m.auto && <Bot className="h-3 w-3" aria-hidden="true" />}
              <span className="truncate">{m.sender.team_name || m.sender.name}</span>
              {m.sender.role_label === "Moderator" && <span>· {tr("Moderator", "মডারেটর")}</span>}
              <span className="ml-auto shrink-0 font-normal">{time(m.at)}</span>
            </div>
            <div className="whitespace-pre-wrap break-words">{m.text}</div>
          </div>
        ))}
      </div>
      {problem && <p role="alert" className="mx-3 mb-1 rounded-lg bg-rk-danger-soft px-2 py-1 text-xs font-semibold text-rk-danger">{problem}</p>}
      <form onSubmit={send} className="flex items-center gap-1.5 border-t border-rk-line p-2">
        <input
          aria-label={tr("Message", "বার্তা")}
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
          placeholder={channel === "public" ? tr("Announcement to everyone…", "সবার জন্য ঘোষণা…") : tr("Type a message…", "বার্তা লিখুন…")}
          className="h-9 min-w-0 flex-1 rounded-lg border border-rk-line bg-white px-2.5 text-sm"
        />
        <button type="submit" disabled={busy || !text.trim()} className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-rk-forest text-white disabled:opacity-50" aria-label={tr("Send message", "বার্তা পাঠান")}>
          <Send className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}
