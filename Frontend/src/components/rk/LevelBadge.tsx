import React from "react";
import { CircleCheck, CircleHelp, OctagonAlert, TriangleAlert } from "lucide-react";
import { LEVELS, levelFromAlert, type AlertLevel, type FloodLevel } from "@/lib/levels";

const ICONS = { CircleCheck, CircleHelp, OctagonAlert, TriangleAlert };

/** A flood level as icon + word on its colour: the same on every screen (lib/levels.ts). */
export function LevelBadge({ level, alert, bn, className = "" }: { level?: FloodLevel; alert?: AlertLevel | null; bn: boolean; className?: string }) {
  const lev = level ?? levelFromAlert(alert);
  const s = LEVELS[lev];
  const Icon = ICONS[s.icon];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[14px] font-bold ${className}`}
      style={{ background: s.color, color: s.on }}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {bn ? s.bn : s.en}
    </span>
  );
}
