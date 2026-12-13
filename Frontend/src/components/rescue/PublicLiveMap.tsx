"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Map as MapIcon, RefreshCw } from "lucide-react";
import { type OpsMode } from "./useOpsState";
import { CommandMap, type CommandMapHandle, type Selection } from "./CommandMap";
import { useOpsState } from "./useOpsState";
import type { OpsPerson, OpsState } from "@/services/operations";

interface Props {
  bn: boolean;
  mode?: OpsMode;
  fullscreen?: boolean;
  onExit?: () => void;
}

const PRIORITY_RANK: Record<OpsPerson["priority"], number> = {
  critical: 0,
  urgent: 1,
  standard: 2,
};
const CLOSED_STATUSES = new Set(["rescued", "resolved", "closed", "cancelled", "done"]);

function activeMission(full: OpsState | null): OpsPerson | null {
  if (!full) return null;
  return full.people
    .filter((person) => !CLOSED_STATUSES.has(person.status.toLowerCase()))
    .sort((a, b) => {
      const activeAssignment = (person: OpsPerson) => person.assignment && ["assigned", "accepted"].includes(person.assignment.status) ? 0 : 1;
      return Number(a.demo) - Number(b.demo)
        || activeAssignment(a) - activeAssignment(b)
        || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    })[0] ?? null;
}

export function PublicLiveMap({ bn, mode = "public", fullscreen = false, onExit }: Props) {
  const { state, offline, lastUpdated, refresh } = useOpsState();
  const full = state && "people" in state ? state as OpsState : null;
  const mapRef = useRef<CommandMapHandle>(null);
  const autoSelected = useRef(false);
  const [portalReady, setPortalReady] = useState(false);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const mission = useMemo(() => activeMission(full), [full]);
  const tr = (en: string, bnText: string) => bn ? bnText : en;
  const liveTime = lastUpdated
    ? new Date(lastUpdated).toLocaleTimeString(bn ? "bn-BD" : "en-US", { hour: "numeric", minute: "2-digit" })
    : null;

  useEffect(() => {
    if (!mission || autoSelected.current || selected) return;
    autoSelected.current = true;
    const selection: Selection = { kind: "person", id: mission.id };
    setSelected(selection);
    mapRef.current?.flyTo(selection);
  }, [mission, selected]);

  const pick = (selection: Selection) => {
    setSelected(selection);
    mapRef.current?.flyTo(selection);
  };

  const refreshMap = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    if (!fullscreen || !onExit) return;
    const leaveMap = (event: KeyboardEvent) => {
      if (event.key === "Escape") onExit();
    };
    window.addEventListener("keydown", leaveMap);
    return () => window.removeEventListener("keydown", leaveMap);
  }, [fullscreen, onExit]);

  const frame = (
    <section
      aria-label={tr("Live missions map", "লাইভ মিশন মানচিত্র")}
      className={`flex flex-col overflow-hidden border border-[#d7ddd4] bg-white shadow-sm ${fullscreen ? "h-full rounded-[28px]" : "h-[calc(100dvh-210px)] min-h-[540px] rounded-2xl lg:h-[calc(100dvh-190px)]"}`}
    >
      <header className={`flex shrink-0 items-center justify-between gap-3 border-b border-[#e2e7e0] bg-white ${fullscreen ? "min-h-[82px] px-4 sm:px-6" : "min-h-11 px-3.5 py-2"}`}>
        <button
          type="button"
          onClick={fullscreen ? onExit : undefined}
          aria-label={fullscreen ? tr("Back to rescue panel", "উদ্ধার প্যানেলে ফিরুন") : undefined}
          title={fullscreen ? tr("Back to rescue panel", "উদ্ধার প্যানেলে ফিরুন") : undefined}
          className={`inline-flex min-w-0 items-center gap-3 text-left font-extrabold text-rk-forest ${fullscreen ? "text-[24px] sm:text-[27px]" : "text-sm"}`}
        >
          <MapIcon className={`shrink-0 text-[#165B43] ${fullscreen ? "h-8 w-8" : "h-4 w-4"}`} aria-hidden="true" />
          <span className="truncate">{tr("Live Missions Map", "লাইভ মিশন মানচিত্র")}</span>
        </button>
        <div className="flex shrink-0 items-center gap-3 sm:gap-5">
          {liveTime && (
            <span className={`inline-flex shrink-0 items-center gap-2 rounded-full border border-[#cbead7] bg-[#eff8f1] font-semibold text-[#173d32] ${fullscreen ? "px-4 py-2 text-[16px] sm:px-5 sm:text-[18px]" : "px-2.5 py-0.5 text-[11px]"}`}>
              <span className={`shrink-0 rounded-full bg-[#2e9e5b] ${fullscreen ? "h-3.5 w-3.5" : "h-1.5 w-1.5"}`} aria-hidden="true" />
              {offline ? tr("Reconnecting", "পুনঃসংযোগ হচ্ছে") : tr("Live", "লাইভ")} · {liveTime}
            </span>
          )}
          {offline && !liveTime && <span role="status" className="text-xs font-semibold text-amber-700">{tr("Offline", "অফলাইন")}</span>}
          <button
            type="button"
            onClick={() => void refreshMap()}
            aria-label={tr("Refresh live map", "লাইভ মানচিত্র রিফ্রেশ")}
            title={tr("Refresh live map", "লাইভ মানচিত্র রিফ্রেশ")}
            className={`inline-flex shrink-0 items-center justify-center rounded-xl border border-transparent bg-white text-[#173d32] hover:bg-[#f1f5f0] ${fullscreen ? "h-[50px] w-[50px]" : "h-8 w-8 rounded-lg border-rk-line text-rk-muted"}`}
          >
            <RefreshCw className={`${refreshing ? "animate-spin" : ""} ${fullscreen ? "h-7 w-7" : "h-3.5 w-3.5"}`} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="relative min-h-0 flex-1">
        <CommandMap ref={mapRef} mode={mode} selected={selected} onSelect={pick} bn={bn} clean missionView />
      </div>
    </section>
  );

  if (!fullscreen) return frame;
  const overlay = <div className="fixed inset-0 z-[1000] bg-[#f7f8f1] px-2 pb-2 pt-1.5 sm:px-5 sm:pb-2.5 sm:pt-1.5">{frame}</div>;
  return portalReady ? createPortal(overlay, document.body) : overlay;
}
