/**
 * The scenario every screen reads: GET /scenario (the week), /scenario/day and /scenario/rivers.
 *
 * Demo mode = a fixed, labelled simulated monsoon day; live mode = the real model's stored forecast.
 * The server decides (one switch). When the server cannot be reached, a saved copy of the scenario
 * (written by scripts/build_snapshot.py) is used and marked as such.
 */

import { API_BASE, timedFetch } from "./common/client";
import type { AlertItem, DistrictPrediction } from "../types/api";
import type { RainForecastRow, SatelliteLatest } from "../components/map/mapLayers";
import type { FloodLevel } from "../lib/levels";

export type ScenarioMode = "demo" | "live";
export type LevelCounts = Record<FloodLevel, number>;
export type ScenarioPrediction = DistrictPrediction & { level: FloodLevel };

export interface ScenarioDay {
  date: string;
  /** Days from the scenario's today (negative = past). */
  offset: number;
  predictions: ScenarioPrediction[];
  counts: LevelCounts;
}

export interface ScenarioWeek {
  mode: ScenarioMode;
  /** True in demo mode: every number is simulated and must be labelled so. */
  simulated: boolean;
  today: string;
  start: string;
  end: string;
  issued_at: string | null;
  thresholds: { watch: number; alert: number };
  disclaimer: { en: string; bn: string };
  days: ScenarioDay[];
  /** The day before `start` (for "change since yesterday" on the first day). */
  before: ScenarioDay;
  /** Set when this came from the saved copy because the server was unreachable. */
  saved?: boolean;
  /** Saved copy only: when the copy was really issued (its other dates are moved to today). */
  saved_issued_at?: string | null;
}

export interface Facilities {
  total: number;
  in_zone: number;
  at_risk: number;
  shelters: number;
}

export interface ScenarioDayView extends ScenarioDay {
  mode: ScenarioMode;
  simulated: boolean;
  alerts: (AlertItem & { simulated?: boolean })[];
  /** Demo only (null in live mode: those layers come from their own endpoints). */
  satellite: SatelliteLatest[] | null;
  rain: RainForecastRow[] | null;
  facilities: Record<string, Facilities> | null;
  /** Set when this day came from the saved copy because the server was unreachable. */
  saved?: boolean;
}

export interface RiverSeries {
  site_id: string;
  name: string;
  river: string | null;
  district_pcode: string;
  lng: number;
  lat: number;
  series: { date: string; value: number; forecast: boolean }[];
}

interface Saved {
  week: ScenarioWeek;
  days: Record<string, Omit<ScenarioDayView, keyof ScenarioDay | "mode" | "simulated">>;
  rivers: RiverSeries[];
  /** When the copy was really issued, before its dates were moved to today. */
  issuedAt?: string | null;
}

let savedCopy: Promise<Saved> | null = null;
// The copy was written for one day; move every date in it so that day is today in Bangladesh.
function toToday(copy: Saved): Saved {
  const today = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
  const delta = Date.parse(today) - Date.parse(copy.week.today);
  const moved: Saved = JSON.parse(JSON.stringify(copy).replace(/\d{4}-\d{2}-\d{2}/g, (d) => new Date(Date.parse(d) + delta).toISOString().slice(0, 10)));
  return { ...moved, issuedAt: copy.week.issued_at };
}
const saved = () => (savedCopy ??= import("../data/scenario_snapshot.json").then((m) => toToday(m.default as unknown as Saved)));

async function getJson<T>(path: string): Promise<T> {
  const res = await timedFetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

let week: Promise<ScenarioWeek> | null = null;

export function getScenarioWeek(): Promise<ScenarioWeek> {
  week ??= getJson<ScenarioWeek>("/scenario").catch(async () => {
    const copy = await saved();
    return { ...copy.week, saved: true, saved_issued_at: copy.issuedAt ?? null };
  });
  return week;
}

const days = new Map<string, Promise<ScenarioDayView>>();

export function getScenarioDay(day: string): Promise<ScenarioDayView> {
  let found = days.get(day);
  if (!found) {
    found = getJson<ScenarioDayView>(`/scenario/day?day=${day}`).catch(async () => {
      const copy = await saved();
      const base = copy.week.days.find((d) => d.date === day) ?? { date: day, offset: 0, predictions: [], counts: { low: 0, get_ready: 0, danger: 0, no_data: 0 } };
      const extra = copy.days[day] ?? { alerts: [], satellite: null, rain: null, facilities: null };
      return { ...base, ...extra, mode: copy.week.mode, simulated: copy.week.simulated, saved: true };
    });
    found.catch(() => days.delete(day));
    days.set(day, found);
  }
  return found;
}

let rivers: Promise<RiverSeries[]> | null = null;

export function getScenarioRivers(): Promise<RiverSeries[]> {
  rivers ??= getJson<{ stations: RiverSeries[] }>("/scenario/rivers")
    .then((r) => r.stations)
    .catch(async () => (await saved()).rivers);
  return rivers;
}

export interface ScenarioShelter {
  id: string;
  area_id: string;
  district_pcode: string;
  name_en: string;
  name_bn: string;
  kind: string;
  capacity: number;
  status: "open" | "filling" | "almost" | "full";
  lng: number;
  lat: number;
  /** Always true today: only the demo world has shelters; they are labelled "Demo shelter". */
  demo: boolean;
}

let shelters: Promise<ScenarioShelter[]> | null = null;

/** Shelters near the rescue areas (demo only; empty in live mode). */
export function getScenarioShelters(): Promise<ScenarioShelter[]> {
  shelters ??= getJson<{ shelters: ScenarioShelter[] }>("/scenario/shelters")
    .then((r) => r.shelters)
    .catch(() => {
      shelters = null;
      return [];
    });
  return shelters;
}
