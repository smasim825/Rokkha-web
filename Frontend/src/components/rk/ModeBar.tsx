"use client";

import React from "react";
import { FlaskConical } from "lucide-react";
import { useScenario } from "@/state/scenario";
import { dataStatusOf } from "@/lib/dataStatus";

/**
 * A strip under the site header, shown only when the server could not be reached and a saved copy is on screen.
 * The simulated week has no site-wide strip: the pages that show it label it themselves.
 */
export function ModeBar({ bn }: { bn: boolean }) {
  const { week } = useScenario();
  if (dataStatusOf(week) !== "saved") return null;

  return (
    <div data-testid="mode-bar" data-mode="saved" role="note" className="border-b border-rk-warning-accent bg-rk-warning-soft">
      <div className="mx-auto flex max-w-[1360px] items-start gap-2 px-3 py-1.5 text-[13px] leading-snug text-rk-ink sm:px-6 md:px-8">
        <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-rk-warning" aria-hidden="true" />
        <p className="min-w-0 font-bold text-rk-warning">
          {bn ? "সংরক্ষিত নমুনা, লাইভ নয়: সার্ভারে পৌঁছানো যায়নি।" : "Saved sample, not live: the server could not be reached."}
        </p>
      </div>
    </div>
  );
}
