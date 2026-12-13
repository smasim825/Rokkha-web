"use client";

/**
 * One shared day and district for every screen, kept in the URL (?day=YYYY-MM-DD&district=BD4572),
 * so Home, the flood map, Warnings, the district report and the rescue panel always show the same
 * picture, and a link opens on the same day and place.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getScenarioDay, getScenarioWeek, type ScenarioDay, type ScenarioDayView, type ScenarioWeek } from "@/services/scenario";

interface ScenarioState {
  week: ScenarioWeek | null;
  /** The chosen day (the scenario's today until someone picks another). Empty until the week loads. */
  day: string;
  setDay: (day: string) => void;
  /** The chosen district pcode, or null. */
  district: string | null;
  setDistrict: (pcode: string | null) => void;
  /** Levels and counts of the chosen day (from the week; no extra request). */
  dayData: ScenarioDay | null;
  /** Alerts, satellite, rain and facility estimates of the chosen day (loads after the week). */
  view: ScenarioDayView | null;
  /** True when the week could not be loaded at all. */
  failed: boolean;
}

const Ctx = createContext<ScenarioState | null>(null);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PCODE_RE = /^BD\d{4}$/;

function readUrl(): { day: string | null; district: string | null } {
  if (typeof window === "undefined") return { day: null, district: null };
  const q = new URLSearchParams(window.location.search);
  const day = q.get("day");
  const district = q.get("district");
  return { day: day && DAY_RE.test(day) ? day : null, district: district && PCODE_RE.test(district) ? district : null };
}

function writeUrl(day: string | null, district: string | null, today: string | null) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  // The scenario's today is the default: keep the address short when nothing else is chosen.
  if (day && day !== today) url.searchParams.set("day", day);
  else url.searchParams.delete("day");
  if (district) url.searchParams.set("district", district);
  else url.searchParams.delete("district");
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
}

export function ScenarioProvider({ children }: { children: React.ReactNode }) {
  const [week, setWeek] = useState<ScenarioWeek | null>(null);
  const [failed, setFailed] = useState(false);
  const [day, setDayRaw] = useState("");
  const [district, setDistrictRaw] = useState<string | null>(null);
  const [view, setView] = useState<ScenarioDayView | null>(null);

  const clamp = useCallback((d: string, w: ScenarioWeek) => (d < w.start || d > w.end ? w.today : d), []);

  useEffect(() => {
    let alive = true;
    getScenarioWeek()
      .then((w) => {
        if (!alive) return;
        const fromUrl = readUrl();
        setWeek(w);
        setDayRaw(fromUrl.day ? clamp(fromUrl.day, w) : w.today);
        setDistrictRaw(fromUrl.district);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [clamp]);

  // Back / forward and links that change the address.
  useEffect(() => {
    const onPop = () => {
      if (!week) return;
      const fromUrl = readUrl();
      setDayRaw(fromUrl.day ? clamp(fromUrl.day, week) : week.today);
      setDistrictRaw(fromUrl.district);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [week, clamp]);

  useEffect(() => {
    if (week && day) writeUrl(day, district, week.today);
  }, [week, day, district]);

  useEffect(() => {
    if (!day) return;
    let alive = true;
    getScenarioDay(day)
      .then((v) => alive && setView(v))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day]);

  const setDay = useCallback((d: string) => setDayRaw((cur) => (week ? clamp(d, week) : cur)), [week, clamp]);
  const setDistrict = useCallback((p: string | null) => setDistrictRaw(p), []);

  const dayData = useMemo(() => week?.days.find((d) => d.date === day) ?? null, [week, day]);
  const value = useMemo<ScenarioState>(
    () => ({ week, day, setDay, district, setDistrict, dayData, view: view && view.date === day ? view : null, failed }),
    [week, day, setDay, district, setDistrict, dayData, view, failed]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useScenario(): ScenarioState {
  const found = useContext(Ctx);
  if (!found) throw new Error("useScenario needs <ScenarioProvider> (app/providers.tsx).");
  return found;
}
