"use client";

// Phone-only bottom bar: the five places people go most, one thumb away.
// Hidden on wider screens (the header has the same links) and on full-screen map pages.

import React, { useEffect } from "react";
import { Bell, Home, Map as MapIcon, Phone, ShieldCheck } from "lucide-react";
import type { CitizenView } from "../SideDashboard";
import type { NavAction } from "./SiteNavigation";

const ITEMS: { view: CitizenView; icon: React.ElementType; en: string; bn: string }[] = [
  { view: "overview", icon: Home, en: "Home", bn: "হোম" },
  { view: "safety", icon: ShieldCheck, en: "My safety", bn: "আমার ঝুঁকি" },
  { view: "map", icon: MapIcon, en: "Map", bn: "মানচিত্র" },
  { view: "alerts", icon: Bell, en: "Alerts", bn: "সতর্কতা" },
  { view: "contacts", icon: Phone, en: "Contacts", bn: "যোগাযোগ" },
];

export function BottomNav({ activeView, bn, onAction }: { activeView: CitizenView; bn: boolean; onAction: (a: NavAction) => void }) {
  // Reserve room at the bottom of the page on phones so the bar never covers content.
  useEffect(() => {
    document.documentElement.classList.add("rk-has-bottom-nav");
    return () => document.documentElement.classList.remove("rk-has-bottom-nav");
  }, []);

  return (
    <nav
      aria-label={bn ? "দ্রুত যাওয়ার পথ" : "Quick navigation"}
      data-testid="bottom-nav"
      className="fixed inset-x-0 bottom-0 z-[850] border-t border-rk-line bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur md:hidden"
    >
      <ul className="grid grid-cols-5">
        {ITEMS.map(({ view, icon: Icon, en, bn: b }) => {
          const on = activeView === view;
          return (
            <li key={view}>
              <button
                type="button"
                aria-current={on ? "page" : undefined}
                onClick={() => onAction({ kind: "view", view })}
                className={`flex h-16 w-full flex-col items-center justify-center gap-1 text-[11.5px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rk-brand ${on ? "text-rk-brand-strong" : "text-rk-muted"}`}
              >
                <span className={`flex h-7 w-12 items-center justify-center rounded-full ${on ? "bg-rk-brand-soft" : ""}`}>
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                {bn ? b : en}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
