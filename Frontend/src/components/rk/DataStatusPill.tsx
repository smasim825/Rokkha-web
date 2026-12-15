"use client";

import React from "react";
import { useScenario } from "@/state/scenario";
import { STATUS, STATUS_TONE, dataStatusOf, freshnessText } from "@/lib/dataStatus";

/**
 * Says where the risk picture on this screen comes from: Simulated scenario, Saved copy · not live, or Model
 * forecast. Renders nothing until the scenario has loaded (the screen's own loading state covers that).
 * Design system: a small pill (MASTER.md §5), same shape as the map's.
 */
export function DataStatusPill({ bn, className = "" }: { bn: boolean; className?: string }) {
  const { week } = useScenario();
  const status = dataStatusOf(week);
  if (!status) return null;
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE[status]} ${className}`}
      title={bn ? STATUS[status].whyBn : STATUS[status].whyEn}
    >
      {bn ? STATUS[status].bn : STATUS[status].en}
    </span>
  );
}

/** The pill plus when the picture was made. `dataThrough` is the model's last input date for the shown day. */
export function DataFreshness({ bn, dataThrough, className = "" }: { bn: boolean; dataThrough?: string | null; className?: string }) {
  const { week } = useScenario();
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 ${className}`}>
      <DataStatusPill bn={bn} />
      <span>{freshnessText(week, dataThrough, bn)}</span>
    </span>
  );
}
