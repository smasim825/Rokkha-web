"use client";

// Rokkha's Bangladesh flood-intelligence map (docs/MAPPING_ARCHITECTURE.md).
//
// MapLibre GL (WebGL) + official COD-AB v03 boundaries (public/geo). Interaction:
// Bangladesh → division → district → upazila → point. One district-level data layer at a time, coloured
// with feature-state (no data re-upload per change).
//
// DATA SOURCES. Two layers read real server data: "Observed" (latest Sentinel-1 pass per district) and
// "Rain forecast" (GFS 72 h total per district). Both show "Not available" when the server has nothing and
// "Saved copy" when the app is in sample-data mode. Forecast, river and station values still come from a
// deterministic simulated 5-day flood scenario generated in this file (seeded by district pcode + date); that
// is NOT a real forecast and NOT an official warning, and is labelled "Simulated scenario". The flood history
// and modelled hazard shares (src/data/district_flood_history.json), district list and model coverage are
// static records. Other network use: map tiles and static files under /geo.

import { MappedPlacesNear } from "@/components/map/MappedPlacesNear";
import { getAllOfficialShelters, SHELTER_CATEGORY, type ShelterCategory } from "@/services/official";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { type MapGeoJSONFeature } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Crosshair,
  Droplets,
  FileText,
  Home,
  Info,
  Layers,
  Loader2,
  MapPin,
  Minus,
  Pause,
  Phone,
  Play,
  RotateCcw,
  Satellite,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Search,
  Waves,
  X,
  Menu,
  Map as MapIcon,
  Bot,
} from "lucide-react";
import type { DistrictPrediction, PointFloodCheck } from "../../types/api";
import { Language, depthLabel, toBnNum } from "../../lib/translations";
import { formatDay } from "../../lib/dates";
import { districtAtPoint } from "@/lib/districts";
import { distKm } from "@/lib/geo";
import { ACTIONS, TONE } from "@/lib/safetyResult";
import { LEVELS as LEVEL_STYLE, LEVEL_ORDER, THRESHOLDS, chanceColor } from "@/lib/levels";
import { useScenario } from "@/state/scenario";
import { getLatestDays } from "@/services/alerts";
import { getRealPredictions as timedRealPredictions } from "@/services/api";
import { STATUS, STATUS_TONE, dataStatusOf, freshnessText, scopeNote as scopeNoteText } from "@/lib/dataStatus";
import { getScenarioRivers, type RiverSeries, type ScenarioDay, type ScenarioWeek } from "@/services/scenario";
import { readGpsPosition } from "../../services/auth";
import { getLatestSatelliteObservations, getRainForecastSummary } from "../../services/api";
import { useSampleParts } from "../../services/dataSource";
import historyJson from "@/data/district_flood_history.json";
import districtListJson from "@/data/district_list.json";
import riversJson from "@/data/bangladesh_rivers.json";
import { Hydrograph } from "./Hydrograph";
import { ChanceLegend } from "../rk/ChanceLegend";
import { loadFfwcData } from "@/lib/ffwc/data";
import { buildFfwcFeatureCollection, FfwcLegend, FfwcYearSelect, StationDetailPanel, FFWC_DEFAULT_YEAR } from "../history/HistoryPanel";
import { AreaPanel } from "../history/AreaPanel";
import { FloodReportChat, type MapFacts } from "../history/FloodReportChat";
import type { LngLat } from "@/lib/geo";
import { CalendarDatePicker } from "../ui/CalendarDatePicker";
import { STATION_STATUS, Station, type FlowPoint, type FlowStatus } from "./riverStations";
import {
  BANGLADESH_BBOX,
  GEO_ATTRIBUTION,
  LEVEL_LABEL,
  Place,
  loadDistricts,
  loadDivisions,
  loadIndex,
  loadMask,
  loadUpazilas,
  loadRivers,
  loadMinorRivers,
  loadRiverLabels,
  loadPlaces,
  loadTerrainStats,
  loadUpazilaNamesBn,
  hasUpazilaBn,
  OSM_ATTRIBUTION,
  DEM_ATTRIBUTION,
  RiverLabel,
  HqPlace,
  TerrainStat,
  placeName,
  searchPlaces,
} from "./geoData";
import {
  GROUP_LABEL,
  KIND_LABEL,
  LAYERS,
  LayerGroup,
  LayerData,
  LayerDef,
  LayerId,
  UNAVAILABLE_LAYERS,
  HistoryRow,
  RainForecastRow,
  SatelliteLatest,
  classColor,
  isNodata,
  layerById,
} from "./mapLayers";

interface Props {
  lang: Language;
  onOpenDistrictReport: (pcode: string, name: string) => void;
  /** Changes when the visitor chose "Check a place": start pick-a-place mode. */
  checkRequest?: number;
  /** Opens the help-request form (phone status card). */
  onRequestHelp?: () => void;
}

type Selection = { division?: Place; district?: Place; upazila?: Place };
type PointSource = "map" | "gps" | "coords" | "demo";
type PointState = { lng: number; lat: number; source: PointSource; accuracy?: number | null };
/** Where a checked point is, found locally from the boundary files (no reverse-geocoding request). */
type DemoPlace = { district: { pcode: string; name: string; division: string }; upazila?: string; upazila_pcode?: string };
type PointResult = { loading: boolean; check: PointFloodCheck | null; place: DemoPlace | null; failed: boolean };

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
// Wide enough that the country can sit between the desktop panels with neighbours faintly in view.
const MAX_BOUNDS: [[number, number], [number, number]] = [[80.5, 16.0], [100.5, 31.0]];
/** Room the floating panels take on a desktop map, so "fit Bangladesh" keeps the country clear of them. */
function mapPadding(el: HTMLElement | null): maplibregl.PaddingOptions | number {
  if (typeof window === "undefined" || window.innerWidth < 1024) return 24;
  const w = el?.clientWidth ?? window.innerWidth;
  const side = Math.max(0, Math.min(430, (w - 420) / 2));
  return { top: 24, bottom: 24, left: side, right: Math.max(0, Math.min(340, side - 70)) };
}
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const eventName = (id: string) => {
  const m = id.match(/^(\d{4})-(\d{2})-(.+)$/);
  if (!m) return id;
  const month = new Date(Date.UTC(+m[1], +m[2] - 1, 1)).toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  return `${month} ${m[1]} (${m[3].replace(/-/g, " ")})`;
};

// ======================================================================================================
// THE SHARED SCENARIO — the week comes from GET /scenario (Backend/app/modules/scenario), the same picture
// every screen shows. In demo mode it is a fixed simulated monsoon week (labelled as such everywhere).
// ======================================================================================================

/** 0 Low risk · 1 Get ready · 2 Danger: the three levels of lib/levels.ts (the model's none / watch / alert). */
type Level = 0 | 1 | 2;
const LEVELS = LEVEL_ORDER.map((id) => ({ id, ...LEVEL_STYLE[id] }));
const NOT_COVERED_COLOR = LEVEL_STYLE.no_data.color;
const levelOfCls = (cls: string): Level | null => {
  const i = LEVELS.findIndex((l) => l.id === cls);
  return i < 0 ? null : (i as Level);
};
const DISTRICTS = (districtListJson as { districts: { pcode: string; name: string; division: string }[] }).districts;
const HISTORY: Map<string, HistoryRow & { rank?: number }> = new Map(
  (historyJson as { districts: any[] }).districts.map((r) => [
    r.pcode,
    {
      pcode: r.pcode,
      events_observed: r.events_observed,
      events_flooded: r.events_flooded,
      max_flooded_share: r.max_flooded_share ?? null,
      hazard_share_10yr: r.hazard_share_10yr ?? null,
      hazard_share_100yr: r.hazard_share_100yr ?? null,
      rank: r.rank,
    },
  ])
);

/** Seeded random number in [0, 1): FNV-1a hash of the key, then one mulberry32 step. Same key, same number. */
function seeded(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let t = (h >>> 0) + 0x6d2b79f5;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const shiftDay = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** One day of the shared scenario, in the shapes this map draws from. */
interface DemoDay {
  date: string;
  offset: number;
  levels: Map<string, Level>;
  prob: Map<string, number>;
  predictions: DistrictPrediction[];
  /** [Low risk, Get ready, Danger] */
  counts: [number, number, number];
}
interface DemoScenario {
  today: string;
  start: string;
  end: string;
  issuedAt: string | null;
  simulated: boolean;
  days: DemoDay[];
  byDate: Map<string, DemoDay>;
  /** The day before the window (for "change since yesterday" on the first day). */
  before: DemoDay;
  /** Districts the model covers. */
  covered: number;
}

function adaptDay(d: ScenarioDay): DemoDay {
  const levels = new Map<string, Level>();
  const prob = new Map<string, number>();
  for (const p of d.predictions) {
    if (p.level === "no_data" || p.probability == null) continue;
    levels.set(p.pcode, LEVEL_ORDER.indexOf(p.level) as Level);
    prob.set(p.pcode, p.probability);
  }
  return { date: d.date, offset: d.offset, levels, prob, predictions: d.predictions, counts: [d.counts.low, d.counts.get_ready, d.counts.danger] };
}

function adaptWeek(w: ScenarioWeek): DemoScenario {
  const days = w.days.map(adaptDay);
  const first = w.days[0];
  return {
    today: w.today,
    start: w.start,
    end: w.end,
    issuedAt: w.issued_at,
    simulated: w.simulated,
    days,
    byDate: new Map(days.map((d) => [d.date, d])),
    before: adaptDay(w.before),
    covered: first ? first.predictions.length - first.counts.no_data : 0,
  };
}

/** A river site as seen on the chosen day: "latest" is that day's value; the outlook is the days after today. */
function stationsAt(all: RiverSeries[], date: string, issuedAt: string | null, simulated: boolean): Station[] {
  return all.map((site) => {
    const series: FlowPoint[] = site.series;
    const latest = series.find((p) => p.date === date) ?? null;
    const window = series.filter((p) => p.date < date && p.date >= shiftDay(date, -30));
    const usual = window.length >= 20 ? window.reduce((a, p) => a + (p.value as number), 0) / window.length : null;
    const before = series.find((p) => p.date === shiftDay(date, -3));
    const change3d = latest && before?.value ? ((latest.value as number) - before.value) / before.value : null;
    const trend = change3d == null ? null : change3d >= 0.05 ? "rising" : change3d <= -0.05 ? "falling" : "steady";
    const ratio = latest && usual ? (latest.value as number) / usual : null;
    const status: FlowStatus = ratio == null ? "unknown" : ratio >= 2 ? "high2" : ratio >= 1.25 ? "high" : ratio >= 0.8 ? "usual" : "low";
    const forecast = series.filter((p) => p.forecast);
    const forecastPeak = forecast.length ? forecast.reduce((a, b) => ((b.value as number) > (a.value as number) ? b : a)) : null;
    return {
      id: site.site_id,
      name: site.name,
      river: site.river ?? null,
      district_pcode: site.district_pcode ?? null,
      lng: site.lng,
      lat: site.lat,
      series,
      latest,
      usual,
      ratio,
      status,
      trend,
      change3d,
      forecast,
      forecastPeak,
      fetchedAt: issuedAt ?? "",
      source: simulated ? "Rokkha river-flow model (site positions from Rokkha's river-site list)" : "Rokkha backend",
      sample: false,
    };
  });
}

/** Find the district (and upazila) under a point from the static boundary files already used by the map. */
async function demoPlaceAt(lng: number, lat: number): Promise<DemoPlace | null> {
  const districts = await loadDistricts();
  const d = districtAtPoint(districts, lng, lat);
  if (!d?.pcode) return null;
  const place: DemoPlace = { district: { pcode: d.pcode, name: d.name, division: d.division } };
  try {
    const ups = await loadUpazilas(d.pcode);
    const u = districtAtPoint({ features: ups.features.filter((f) => !(f.properties as any)?.outline) }, lng, lat);
    if (u?.pcode) {
      place.upazila = u.name;
      place.upazila_pcode = u.pcode;
    }
  } catch {
    // Upazila outline missing: the district is enough.
  }
  return place;
}

// ======================================================================================================
// DEMO SHELTERS AND ROUTES — simulated, no network. Six curated demo spots, authored to read clearly at zoom
// 13–14 (each checked offline: inside its district, > 150 m from mapped river lines, 6 shelters in 4+
// directions, one Full, and one "nearest by air but long detour" case so the shortest ROUTE goes elsewhere).
// Anywhere else, shelters come from a seeded ~5 km grid so the same shelters reappear on nearby clicks.
// ======================================================================================================

type ShelterType = "cyclone" | "primary" | "high" | "college" | "madrasa" | "killa";
type ShelterStatus = "open" | "filling" | "almost" | "full";
/** One authored shelter: bearing (deg) and straight-line km from the spot's anchor, authored route km, and
 *  route waypoints as [fraction along the straight line, sideways offset in km] (smoothed on screen). */
interface DemoShelterSpec { b: number; km: number; route: number; en: string; bn: string; type: ShelterType; cap: number; status: ShelterStatus; wp: [number, number][] }
interface DemoSpot { id: string; en: string; bn: string; anchor: [number, number]; shelters: DemoShelterSpec[] }

const DEMO_SPOTS: DemoSpot[] = [
  {
    id: "sylhet", en: "Sylhet", bn: "সিলেট", anchor: [91.869, 24.895],
    shelters: [
      { b: 40, km: 1.1, route: 1.4, en: "Uttar Para Multipurpose Cyclone Shelter", bn: "উত্তর পাড়া বহুমুখী আশ্রয়কেন্দ্র", type: "cyclone", cap: 1200, status: "open", wp: [[0.35, 0.12], [0.7, -0.08]] },
      { b: 240, km: 0.9, route: 2.3, en: "Dakshin Para Govt. Primary School", bn: "দক্ষিণ পাড়া সরকারি প্রাথমিক বিদ্যালয়", type: "primary", cap: 350, status: "open", wp: [[0.3, -0.45], [0.6, -0.7], [0.85, -0.35]] },
      { b: 110, km: 2.0, route: 2.6, en: "Madhya Para High School", bn: "মধ্য পাড়া উচ্চ বিদ্যালয়", type: "high", cap: 600, status: "filling", wp: [[0.3, 0.2], [0.65, 0.28], [0.85, 0.1]] },
      { b: 290, km: 3.1, route: 4.0, en: "Purba Para Madrasa", bn: "পূর্ব পাড়া মাদ্রাসা", type: "madrasa", cap: 450, status: "open", wp: [[0.25, -0.3], [0.55, 0.25], [0.8, -0.2]] },
      { b: 340, km: 4.4, route: 5.9, en: "Bazar Raised Ground (killa)", bn: "বাজার মাটির কিল্লা", type: "killa", cap: 900, status: "almost", wp: [[0.3, 0.5], [0.6, 0.2], [0.8, 0.6]] },
      { b: 160, km: 6.2, route: 7.8, en: "Paschim Para College Shelter", bn: "পশ্চিম পাড়া কলেজ আশ্রয়কেন্দ্র", type: "college", cap: 1800, status: "full", wp: [[0.3, -0.6], [0.6, -0.3], [0.85, -0.7]] },
    ],
  },
  {
    id: "sunamganj", en: "Sunamganj", bn: "সুনামগঞ্জ", anchor: [91.395, 25.066],
    shelters: [
      { b: 220, km: 1.2, route: 1.6, en: "Haor Para Multipurpose Cyclone Shelter", bn: "হাওর পাড়া বহুমুখী আশ্রয়কেন্দ্র", type: "cyclone", cap: 1500, status: "open", wp: [[0.3, -0.14], [0.65, 0.1], [0.85, -0.05]] },
      { b: 70, km: 0.9, route: 2.4, en: "Ghat Para Govt. Primary School", bn: "ঘাট পাড়া সরকারি প্রাথমিক বিদ্যালয়", type: "primary", cap: 300, status: "open", wp: [[0.3, 0.5], [0.6, 0.75], [0.85, 0.4]] },
      { b: 160, km: 2.1, route: 2.8, en: "Notun Haat High School", bn: "নতুন হাট উচ্চ বিদ্যালয়", type: "high", cap: 700, status: "open", wp: [[0.3, -0.25], [0.6, 0.2], [0.85, -0.1]] },
      { b: 270, km: 3.0, route: 3.9, en: "Beel Dhar Madrasa", bn: "বিল ধার মাদ্রাসা", type: "madrasa", cap: 400, status: "filling", wp: [[0.3, 0.3], [0.6, -0.25], [0.8, 0.2]] },
      { b: 345, km: 4.5, route: 6.0, en: "Kandi Para Raised Ground (killa)", bn: "কান্দি পাড়া মাটির কিল্লা", type: "killa", cap: 1100, status: "almost", wp: [[0.3, -0.5], [0.6, -0.2], [0.8, -0.55]] },
      { b: 130, km: 6.1, route: 7.7, en: "Purano Bazar College Shelter", bn: "পুরাতন বাজার কলেজ আশ্রয়কেন্দ্র", type: "college", cap: 2000, status: "full", wp: [[0.3, 0.6], [0.6, 0.3], [0.85, 0.65]] },
    ],
  },
  {
    id: "kurigram", en: "Kurigram", bn: "কুড়িগ্রাম", anchor: [89.636, 25.805],
    shelters: [
      { b: 20, km: 1.0, route: 1.3, en: "Char Para Multipurpose Cyclone Shelter", bn: "চর পাড়া বহুমুখী আশ্রয়কেন্দ্র", type: "cyclone", cap: 1000, status: "open", wp: [[0.35, -0.12], [0.7, 0.1]] },
      { b: 190, km: 0.85, route: 2.2, en: "Mia Bari Govt. Primary School", bn: "মিয়া বাড়ি সরকারি প্রাথমিক বিদ্যালয়", type: "primary", cap: 250, status: "open", wp: [[0.3, 0.45], [0.6, 0.7], [0.85, 0.35]] },
      { b: 100, km: 2.0, route: 2.7, en: "Station Road High School", bn: "স্টেশন রোড উচ্চ বিদ্যালয়", type: "high", cap: 650, status: "open", wp: [[0.3, 0.22], [0.6, -0.2], [0.85, 0.15]] },
      { b: 280, km: 3.2, route: 4.1, en: "Paschim Para Madrasa", bn: "পশ্চিম পাড়া মাদ্রাসা", type: "madrasa", cap: 500, status: "filling", wp: [[0.25, -0.3], [0.55, 0.3], [0.8, -0.25]] },
      { b: 330, km: 4.3, route: 5.8, en: "Dhar Para Raised Ground (killa)", bn: "ধার পাড়া মাটির কিল্লা", type: "killa", cap: 800, status: "almost", wp: [[0.3, 0.5], [0.6, 0.2], [0.8, 0.55]] },
      { b: 150, km: 6.2, route: 7.9, en: "Uttar Bazar College Shelter", bn: "উত্তর বাজার কলেজ আশ্রয়কেন্দ্র", type: "college", cap: 1600, status: "full", wp: [[0.3, -0.6], [0.6, -0.3], [0.85, -0.65]] },
    ],
  },
  {
    id: "sirajganj", en: "Sirajganj", bn: "সিরাজগঞ্জ", anchor: [89.7, 24.453],
    shelters: [
      { b: 330, km: 1.1, route: 1.5, en: "Bandh Para Multipurpose Cyclone Shelter", bn: "বাঁধ পাড়া বহুমুখী আশ্রয়কেন্দ্র", type: "cyclone", cap: 1400, status: "open", wp: [[0.3, 0.13], [0.6, -0.1], [0.85, 0.06]] },
      { b: 150, km: 0.95, route: 2.4, en: "Kalibari Govt. Primary School", bn: "কালীবাড়ি সরকারি প্রাথমিক বিদ্যালয়", type: "primary", cap: 320, status: "open", wp: [[0.3, -0.45], [0.6, -0.7], [0.85, -0.35]] },
      { b: 60, km: 2.0, route: 2.6, en: "Madhya Para High School", bn: "মধ্য পাড়া উচ্চ বিদ্যালয়", type: "high", cap: 550, status: "filling", wp: [[0.3, 0.2], [0.6, -0.18], [0.85, 0.12]] },
      { b: 200, km: 3.0, route: 3.9, en: "Dakshin Para Madrasa", bn: "দক্ষিণ পাড়া মাদ্রাসা", type: "madrasa", cap: 420, status: "open", wp: [[0.25, 0.3], [0.55, -0.25], [0.8, 0.2]] },
      { b: 20, km: 4.4, route: 5.9, en: "Ghat Para Raised Ground (killa)", bn: "ঘাট পাড়া মাটির কিল্লা", type: "killa", cap: 950, status: "almost", wp: [[0.3, -0.5], [0.6, -0.2], [0.8, -0.55]] },
      { b: 270, km: 6.2, route: 7.8, en: "Purba Para College Shelter", bn: "পূর্ব পাড়া কলেজ আশ্রয়কেন্দ্র", type: "college", cap: 2200, status: "full", wp: [[0.3, 0.6], [0.6, 0.3], [0.85, 0.65]] },
    ],
  },
  {
    id: "dhaka", en: "Dhaka", bn: "ঢাকা", anchor: [90.412, 23.81],
    shelters: [
      { b: 120, km: 1.1, route: 1.5, en: "Notun Para Multipurpose Shelter", bn: "নতুন পাড়া বহুমুখী আশ্রয়কেন্দ্র", type: "cyclone", cap: 2500, status: "open", wp: [[0.3, 0.12], [0.6, -0.1], [0.85, 0.08]] },
      { b: 300, km: 0.9, route: 2.3, en: "Lake Para Govt. Primary School", bn: "লেক পাড়া সরকারি প্রাথমিক বিদ্যালয়", type: "primary", cap: 400, status: "open", wp: [[0.3, 0.45], [0.6, 0.7], [0.85, 0.35]] },
      { b: 30, km: 2.0, route: 2.6, en: "Uttar Para High School", bn: "উত্তর পাড়া উচ্চ বিদ্যালয়", type: "high", cap: 800, status: "filling", wp: [[0.3, -0.2], [0.6, 0.18], [0.85, -0.12]] },
      { b: 210, km: 3.1, route: 4.0, en: "Dakshin Para Madrasa", bn: "দক্ষিণ পাড়া মাদ্রাসা", type: "madrasa", cap: 500, status: "open", wp: [[0.25, 0.3], [0.55, -0.25], [0.8, 0.2]] },
      { b: 350, km: 4.4, route: 5.8, en: "Bazar Para College Shelter", bn: "বাজার পাড়া কলেজ আশ্রয়কেন্দ্র", type: "college", cap: 1500, status: "almost", wp: [[0.3, 0.5], [0.6, 0.2], [0.8, 0.55]] },
      { b: 160, km: 6.2, route: 7.8, en: "Purba Para High School", bn: "পূর্ব পাড়া উচ্চ বিদ্যালয়", type: "high", cap: 900, status: "full", wp: [[0.3, -0.6], [0.6, -0.3], [0.85, -0.65]] },
    ],
  },
  {
    id: "barishal", en: "Barishal", bn: "বরিশাল", anchor: [90.354, 22.701],
    shelters: [
      { b: 60, km: 1.2, route: 1.6, en: "Khal Para Multipurpose Cyclone Shelter", bn: "খাল পাড়া বহুমুখী আশ্রয়কেন্দ্র", type: "cyclone", cap: 1300, status: "open", wp: [[0.3, -0.14], [0.6, 0.12], [0.85, -0.06]] },
      { b: 240, km: 0.9, route: 2.3, en: "Ghat Para Govt. Primary School", bn: "ঘাট পাড়া সরকারি প্রাথমিক বিদ্যালয়", type: "primary", cap: 280, status: "open", wp: [[0.3, -0.45], [0.6, -0.7], [0.85, -0.35]] },
      { b: 150, km: 2.0, route: 2.7, en: "Madhya Para High School", bn: "মধ্য পাড়া উচ্চ বিদ্যালয়", type: "high", cap: 600, status: "open", wp: [[0.3, 0.2], [0.6, -0.2], [0.85, 0.12]] },
      { b: 330, km: 3.1, route: 4.0, en: "Uttar Para Madrasa", bn: "উত্তর পাড়া মাদ্রাসা", type: "madrasa", cap: 450, status: "filling", wp: [[0.25, -0.3], [0.55, 0.25], [0.8, -0.2]] },
      { b: 100, km: 4.4, route: 5.9, en: "Char Para Raised Ground (killa)", bn: "চর পাড়া মাটির কিল্লা", type: "killa", cap: 1000, status: "almost", wp: [[0.3, 0.5], [0.6, 0.2], [0.8, 0.55]] },
      { b: 210, km: 6.2, route: 7.8, en: "Dakshin Para College Shelter", bn: "দক্ষিণ পাড়া কলেজ আশ্রয়কেন্দ্র", type: "college", cap: 1800, status: "full", wp: [[0.3, 0.6], [0.6, 0.3], [0.85, 0.65]] },
    ],
  },
];

const SHELTER_TYPE: Record<ShelterType, { en: string; bn: string }> = {
  cyclone: { en: "Multipurpose cyclone shelter", bn: "বহুমুখী ঘূর্ণিঝড় আশ্রয়কেন্দ্র" },
  primary: { en: "Primary school", bn: "প্রাথমিক বিদ্যালয়" },
  high: { en: "High school", bn: "উচ্চ বিদ্যালয়" },
  college: { en: "College", bn: "কলেজ" },
  madrasa: { en: "Madrasa", bn: "মাদ্রাসা" },
  killa: { en: "Raised ground (killa)", bn: "মাটির কিল্লা" },
};
// `color` is the dot (decorative); `text` is a darker shade of the same hue so the label
// on the tinted pill background still meets WCAG AA contrast (axe-core: color-contrast).
const SHELTER_STATUS: Record<ShelterStatus, { en: string; bn: string; color: string; text: string }> = {
  open: { en: "Open", bn: "খোলা", color: "#247A5B", text: "#1F684D" },
  filling: { en: "Filling up", bn: "ভরছে", color: "#C98A0B", text: "#795307" },
  almost: { en: "Almost full", bn: "প্রায় পূর্ণ", color: "#D4561F", text: "#943C16" },
  full: { en: "Full", bn: "পূর্ণ", color: "#A8A398", text: "#6F6B62" },
};
const WALK_KMH = 4.5;
const walkMinutes = (km: number) => Math.max(1, Math.round((km / WALK_KMH) * 60));

interface Shelter {
  id: string;
  en: string;
  bn: string;
  type: ShelterType;
  cap: number;
  status: ShelterStatus;
  lng: number;
  lat: number;
  /** Straight-line km from the checked point. */
  air: number;
  /** Route km from the checked point (what the ranking uses). */
  routeKm: number;
  /** Smoothed route line [lng, lat][] from the point to the shelter. */
  route: [number, number][];
  /** 1 = shortest route; Full shelters are ranked after all others. */
  rank: number;
}
interface ShelterSet {
  /** The point this set was computed for (the set is shown only while this point is the active one). */
  point: PointState;
  shelters: Shelter[];
  spot: DemoSpot | null;
  /** Shortest route among shelters that are not Full. */
  bestId: string | null;
  /** Nearest by straight line among shelters that are not Full. */
  airId: string | null;
}

/** Point `km` away from (lng, lat) on compass bearing `brg` (great circle). */
function destPoint(lng: number, lat: number, brg: number, km: number): [number, number] {
  const r = Math.PI / 180;
  const d = km / 6371;
  const t = brg * r;
  const p1 = lat * r;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 = lng * r + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [Math.round((l2 / r) * 1e5) / 1e5, Math.round((p2 / r) * 1e5) / 1e5];
}

/** Curated shelter positions, computed once from bearing + distance. */
const SPOT_POSITIONS: Map<string, [number, number][]> = new Map(DEMO_SPOTS.map((s) => [s.id, s.shelters.map((h) => destPoint(s.anchor[0], s.anchor[1], h.b, h.km))]));

/** Route from a to b through waypoints [fraction along a→b, sideways km], smoothed (Chaikin, 3 passes). */
function buildRoute(a: [number, number], b: [number, number], wp: [number, number][]): [number, number][] {
  const kx = 111.32 * Math.cos((a[1] * Math.PI) / 180);
  const ky = 110.57;
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * ky;
  const len = Math.hypot(dx, dy) || 1;
  const nx = dy / len; // unit normal (to the right of travel)
  const ny = -dx / len;
  let pts: [number, number][] = [a, ...wp.map(([f, off]) => [a[0] + (dx * f + nx * off) / kx, a[1] + (dy * f + ny * off) / ky] as [number, number]), b];
  for (let k = 0; k < 3; k++) {
    const next: [number, number][] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [p, q] = [pts[i], pts[i + 1]];
      next.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

/** Flat list of river segments from the local river file (major rivers only: a best-effort check). */
let RIVER_SEGMENTS: [number, number, number, number][] | null = null;
function riverDistanceKm(lng: number, lat: number): number {
  if (!RIVER_SEGMENTS) {
    RIVER_SEGMENTS = [];
    for (const f of (riversJson as { features: any[] }).features) {
      const g = f.geometry;
      const lines: number[][][] = g?.type === "LineString" ? [g.coordinates] : g?.type === "MultiLineString" ? g.coordinates : [];
      for (const l of lines) for (let i = 1; i < l.length; i++) RIVER_SEGMENTS.push([l[i - 1][0], l[i - 1][1], l[i][0], l[i][1]]);
    }
  }
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (const [x1, y1, x2, y2] of RIVER_SEGMENTS) {
    const ax = (x1 - lng) * kx, ay = (y1 - lat) * 110.57, bx = (x2 - lng) * kx, by = (y2 - lat) * 110.57;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

const PLACE_PARTS: [string, string][] = [
  ["Uttar Para", "উত্তর পাড়া"], ["Dakshin Para", "দক্ষিণ পাড়া"], ["Purba Para", "পূর্ব পাড়া"], ["Paschim Para", "পশ্চিম পাড়া"], ["Madhya Para", "মধ্য পাড়া"],
  ["Notun Haat", "নতুন হাট"], ["Char Para", "চর পাড়া"], ["Beel Dhar", "বিল ধার"], ["Ghat Para", "ঘাট পাড়া"], ["Kandi Para", "কান্দি পাড়া"],
  ["Bazar Para", "বাজার পাড়া"], ["Mia Bari", "মিয়া বাড়ি"], ["Khal Para", "খাল পাড়া"], ["Bandh Para", "বাঁধ পাড়া"], ["Purano Haat", "পুরাতন হাট"],
];
const TYPE_SUFFIX: Record<ShelterType, [string, string]> = {
  cyclone: ["Multipurpose Cyclone Shelter", "বহুমুখী আশ্রয়কেন্দ্র"],
  primary: ["Govt. Primary School", "সরকারি প্রাথমিক বিদ্যালয়"],
  high: ["High School", "উচ্চ বিদ্যালয়"],
  college: ["College Shelter", "কলেজ আশ্রয়কেন্দ্র"],
  madrasa: ["Madrasa", "মাদ্রাসা"],
  killa: ["Raised Ground (killa)", "মাটির কিল্লা"],
};
const TYPE_ORDER: ShelterType[] = ["cyclone", "primary", "primary", "high", "madrasa", "killa", "college", "cyclone"];
const GRID = 0.05; // degrees, ~5 km
const FALLBACK_MAX = 8;

/** Rank: shortest route first among shelters that are not Full; Full ones last (still listed). */
function rankShelters(list: Omit<Shelter, "rank">[]): Shelter[] {
  const open = list.filter((s) => s.status !== "full").sort((a, b) => a.routeKm - b.routeKm);
  const full = list.filter((s) => s.status === "full").sort((a, b) => a.routeKm - b.routeKm);
  return [...open, ...full].map((s, i) => ({ ...s, rank: i + 1 }));
}

/** Shelters for a checked point: the curated set within 300 m of a demo anchor, else the seeded grid. */
function buildShelterSet(pt: PointState, districts: GeoJSON.FeatureCollection | null, districtPcode: string | null): ShelterSet {
  const P: [number, number] = [pt.lng, pt.lat];
  const spot = DEMO_SPOTS.find((s) => distKm([pt.lng, pt.lat], [s.anchor[0], s.anchor[1]]) <= 0.3) ?? null;
  let list: Omit<Shelter, "rank">[];
  if (spot) {
    const pos = SPOT_POSITIONS.get(spot.id)!;
    list = spot.shelters.map((h, i) => {
      const at = pos[i];
      const air = distKm([pt.lng, pt.lat], [at[0], at[1]]);
      // Waypoints are authored for the anchor; scale offsets and route length to the actual point.
      const k = air / h.km;
      return { id: `${spot.id}-${i + 1}`, en: h.en, bn: h.bn, type: h.type, cap: h.cap, status: h.status, lng: at[0], lat: at[1], air, routeKm: h.route * k, route: buildRoute(P, at, h.wp.map(([f, off]) => [f, off * k] as [number, number])) };
    });
  } else {
    const cands: (Omit<Shelter, "rank"> & { home: string | null })[] = [];
    const ci0 = Math.floor((pt.lng - 0.11) / GRID), ci1 = Math.floor((pt.lng + 0.11) / GRID);
    const cj0 = Math.floor((pt.lat - 0.095) / GRID), cj1 = Math.floor((pt.lat + 0.095) / GRID);
    for (let ci = ci0; ci <= ci1; ci++) {
      for (let cj = cj0; cj <= cj1; cj++) {
        const cell = `${ci}:${cj}`;
        const count = seeded(`cell|${cell}`) < 0.5 ? 2 : 1;
        for (let k = 0; k < count; k++) {
          const key = `${cell}|${k}`;
          const lng = Math.round((ci + 0.1 + 0.8 * seeded(`${key}|x`)) * GRID * 1e5) / 1e5;
          const lat = Math.round((cj + 0.1 + 0.8 * seeded(`${key}|y`)) * GRID * 1e5) / 1e5;
          const air = distKm([pt.lng, pt.lat], [lng, lat]);
          if (air > 10) continue;
          const home = districts ? (districtAtPoint(districts, lng, lat)?.pcode ?? null) : "?";
          if (!home) continue; // not on land in Bangladesh
          if (riverDistanceKm(lng, lat) < 0.15) continue;
          const type = TYPE_ORDER[Math.floor(seeded(`${key}|t`) * TYPE_ORDER.length)];
          const part = PLACE_PARTS[Math.floor(seeded(`${key}|n`) * PLACE_PARTS.length)];
          const r = seeded(`${key}|s`);
          const status: ShelterStatus = r < 0.62 ? "open" : r < 0.8 ? "filling" : r < 0.92 ? "almost" : "full";
          const cap = 200 + Math.round((2300 * seeded(`${key}|c`)) / 50) * 50;
          const factor = 1.15 + 0.3 * seeded(`${key}|f`);
          const nWp = seeded(`${key}|w`) < 0.5 ? 2 : 3;
          const wp: [number, number][] = Array.from({ length: nWp }, (_, i) => {
            const f = (i + 1) / (nWp + 1) + (seeded(`${key}|wf${i}`) - 0.5) * 0.1;
            const side = (i % 2 === 0 ? 1 : -1) * (seeded(`${key}|side`) < 0.5 ? 1 : -1);
            return [f, side * air * (0.05 + 0.1 * seeded(`${key}|wo${i}`))];
          });
          cands.push({ id: `grid-${key}`, en: `${part[0]} ${TYPE_SUFFIX[type][0]}`, bn: `${part[1]} ${TYPE_SUFFIX[type][1]}`, type, cap, status, lng, lat, air, routeKm: air * factor, route: buildRoute(P, [lng, lat], wp), home });
        }
      }
    }
    // Prefer shelters inside the point's own district; fall back to any land if that leaves too few.
    const same = cands.filter((c) => !districtPcode || c.home === districtPcode || c.home === "?");
    const pool = same.length >= 3 ? same : cands;
    list = pool.sort((a, b) => a.routeKm - b.routeKm).slice(0, FALLBACK_MAX);
  }
  const shelters = rankShelters(list);
  const usable = shelters.filter((s) => s.status !== "full");
  const air = [...usable].sort((a, b) => a.air - b.air)[0];
  return { point: pt, shelters, spot, bestId: usable[0]?.id ?? null, airId: air?.id ?? null };
}

/** Inline SVG icons for the HTML map markers (no icon font or sprite needed). */
const SVG_PERSON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="#fff" aria-hidden="true"><circle cx="12" cy="4.6" r="3"/><path d="M8.4 10.1c0-1.3 1-2.3 2.3-2.3h2.6c1.3 0 2.3 1 2.3 2.3v5.2h-1.8V22h-3.6v-6.7H8.4z"/></svg>';
const SVG_SHELTER = (px: number) =>
  `<svg viewBox="0 0 24 24" width="${px}" height="${px}" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 11.5 12 3.5l9.5 8"/><path d="M5 9.8V20h14V9.8"/><path d="M9.6 20v-5.2h4.8V20" fill="#fff"/></svg>`;
/** Shelter pin: red teardrop, tip at the bottom centre, white inner dot. */
const SVG_PIN = (w: number, h: number) =>
  `<svg viewBox="0 0 24 32" width="${w}" height="${h}" aria-hidden="true"><path d="M12 31C12 31 2 18.6 2 11.5a10 10 0 0 1 20 0C22 18.6 12 31 12 31z" fill="#B3392D" stroke="#fff" stroke-width="1.6"/><circle cx="12" cy="11.5" r="4" fill="#fff"/></svg>`;
const SVG_WALK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><circle cx="13.5" cy="3.8" r="2"/><path d="M9.8 8.9 7 22h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3c1.3 1.5 3.1 2.5 5 2.5v-2c-1.7 0-3.1-.9-3.8-2.1l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 7.6V12h2V8.9z"/></svg>';
const ROUTE_BLUE = "#1A73E8";
const ROUTE_DARK = "#0B47A1";

/** Animated dash steps for the flowing route line (MapLibre "animate a line" technique). */
const FLOW_DASH: number[][] = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5],
];

const lerpHex = (a: string, b: string, t: number) => {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
};

type PlaceSafetyLevel = "loading" | "warning" | "caution" | "safe" | "no-data";
type PlaceSafetySource = "model" | "satellite" | "history";

/** Concrete flood-risk call for a district. Never returns "unclear". */
function assessPlaceSafety(input: {
  forecastLoaded: boolean;
  historyLoaded: boolean;
  forecastCls?: string;
  observedCls?: string;
  eventsObserved?: number | null;
  eventsFlooded?: number | null;
}): { level: PlaceSafetyLevel; source: PlaceSafetySource | null } {
  // The forecast layer's classes are the level ids of lib/levels.ts: danger → warning, get_ready → caution, low → safe.
  if (input.forecastCls === "danger") {
    return { level: "warning", source: "model" };
  }
  if (input.forecastCls === "get_ready") {
    return { level: "caution", source: "model" };
  }
  if (input.observedCls === "flooded" || input.observedCls === "some") {
    return { level: "caution", source: "satellite" };
  }
  if (input.forecastCls === "low") {
    return { level: "safe", source: "model" };
  }
  if (!input.forecastLoaded || !input.historyLoaded) {
    return { level: "loading", source: null };
  }
  const observed = input.eventsObserved ?? 0;
  const flooded = input.eventsFlooded ?? 0;
  const freq = observed > 0 ? flooded / observed : 0;
  if (observed > 0 && (flooded >= 4 || freq >= 0.4)) {
    return { level: "caution", source: "history" };
  }
  // No forecast for the district: unknown, never "safe".
  return { level: "no-data", source: null };
}

/** Waits for the shared scenario week, then draws the map. */
export const FloodMapExplorer: React.FC<Props> = (props) => {
  const { week, failed } = useScenario();
  const bn = props.lang === "bn";
  if (!week) {
    return (
      <div className="flex h-[60vh] items-center justify-center rounded-2xl border border-rk-line bg-rk-surface text-[14px] text-rk-muted" role="status">
        {failed
          ? bn ? "বন্যার তথ্য লোড করা যায়নি। পরে আবার চেষ্টা করুন।" : "The flood picture could not be loaded. Please try again later."
          : bn ? "বন্যার তথ্য লোড হচ্ছে…" : "Loading the flood picture…"}
      </div>
    );
  }
  return <FloodMapView {...props} week={week} />;
};

const FloodMapView: React.FC<Props & { week: ScenarioWeek }> = ({ lang, week, onOpenDistrictReport, checkRequest = 0, onRequestHelp }) => {
  const bn = lang === "bn";
  const tr = (en: string, b: string) => (bn ? b : en);
  const n = (v: string | number) => (bn ? toBnNum(String(v)) : String(v));
  // The day is shared with every screen (state/scenario.tsx) and kept in the address (?day=).
  const shared = useScenario();
  const scenario = useMemo(() => adaptWeek(week), [week]);
  const today = scenario.today;
  const day = shared.day || today;
  const setDay = shared.setDay;
  const dayRef = useRef(day);
  dayRef.current = day;
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setDay(dayRef.current >= scenario.end ? scenario.start : shiftDay(dayRef.current, 1)), 1500);
    return () => window.clearInterval(id);
  }, [playing, scenario, setDay]);
  const dayData = scenario.byDate.get(day) ?? scenario.byDate.get(today)!;
  const prevDayData = dayData.date === scenario.start ? scenario.before : scenario.byDate.get(shiftDay(day, -1)) ?? scenario.before;
  const levels = dayData.levels;

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const pointMarkerRef = useRef<maplibregl.Marker | null>(null);
  const labelsRef = useRef<{ place: Place; marker: maplibregl.Marker; el: HTMLDivElement }[]>([]);
  const upazilaLabelsRef = useRef<{ place: Place; marker: maplibregl.Marker; el: HTMLDivElement }[]>([]);
  const hoverRef = useRef<{ source: string; id: string } | null>(null);

  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [index, setIndex] = useState<Place[] | null>(null);
  // The map opens coloured from real data. The simulated week is one choice in Map layers (and ?layer=forecast).
  const [layerId, setLayerId] = useState<LayerId>(() => {
    const asked = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("layer");
    return LAYERS.some((L) => L.id === asked) ? (asked as LayerId) : "situation";
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    if (layerId === "situation") url.searchParams.delete("layer");
    else url.searchParams.set("layer", layerId);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
    window.dispatchEvent(new CustomEvent("rokkha:map-layer", { detail: layerId }));
  }, [layerId]);
  const [sel, setSel] = useState<Selection>({});
  const [point, setPoint] = useState<PointState | null>(null);
  const [pointResult, setPointResult] = useState<PointResult | null>(null);
  // Demo shelters for the checked point; shown only while that point is still the active one.
  const [shelterSet, setShelterSet] = useState<ShelterSet | null>(null);
  const [selShelter, setSelShelter] = useState<string | null>(null);
  const [gpsIssue, setGpsIssue] = useState<string | null>(null);
  const activeShelters = shelterSet && point && shelterSet.point === point ? shelterSet : null;
  const routeMode = !!activeShelters?.shelters.length;
  // Satellite and rain of the chosen day come with the shared day view; history is the real static record.
  const dayView = shared.view;
  // Once the day has loaded, a missing list means "not available" (empty map → "No data"), not "still loading".
  // The "Observed" and "Rain forecast" layers read REAL server data (Sentinel-1 passes, GFS rain), never the simulated
  // scenario: the same endpoints the Rain & rivers page uses. A day after today has no pass yet, so it shows no data.
  const futureDay = day > today;
  const realDay = futureDay ? today : day;
  const sampleParts = useSampleParts();
  const [realSat, setRealSat] = useState<SatelliteLatest[] | null>(null);
  const [realRain, setRealRain] = useState<RainForecastRow[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    setRealSat(null);
    getLatestSatelliteObservations(realDay).then((rows) => { if (!cancelled) setRealSat(rows as unknown as SatelliteLatest[]); }).catch(() => { if (!cancelled) setRealSat([]); });
    return () => { cancelled = true; };
  }, [realDay]);
  useEffect(() => {
    let cancelled = false;
    getRainForecastSummary(72).then((d) => { if (!cancelled) setRealRain((d?.districts as RainForecastRow[] | undefined) ?? []); }).catch(() => { if (!cancelled) setRealRain([]); });
    return () => { cancelled = true; };
  }, []);
  const satellite = useMemo(() => (futureDay ? new Map<string, SatelliteLatest>() : realSat ? new Map(realSat.map((r) => [r.pcode, r])) : null), [futureDay, realSat]);
  const history: Map<string, HistoryRow> = HISTORY;
  // Stored model forecasts for the "Situation now" colours. Only a recent day counts as "now"; a saved sample never does.
  const [realForecast, setRealForecast] = useState<{ day: string | null; rows: Map<string, DistrictPrediction> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const none = { day: null, rows: new Map<string, DistrictPrediction>() };
    getLatestDays()
      .then(async (res) => {
        const latest = res.kind === "ok" ? res.data.latest_stored_day : null;
        if (!latest || (Date.now() - Date.parse(`${latest}T00:00:00Z`)) / 86_400_000 > 4) return none;
        const real = await timedRealPredictions(latest);
        return real ? { day: latest, rows: new Map(real.map((p) => [p.pcode, p])) } : none;
      })
      .catch(() => none)
      .then((v) => { if (!cancelled) setRealForecast(v); });
    return () => { cancelled = true; };
  }, []);
  const rainForecast = useMemo(() => (realRain ? new Map(realRain.map((r) => [r.district_pcode, r])) : null), [realRain]);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeResult, setActiveResult] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<"status" | "layers">("status");
  // Desktop: which drawer is open beside the icon bar (none by default, so the country stays clear).
  const [drawer, setDrawer] = useState<null | "summary" | "layers" | "divisions">(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  // "Check a place": while picking, the next tap anywhere in Bangladesh checks that exact spot
  // (instead of opening a division or district). Read through a ref by the map's click handler.
  const [picking, setPicking] = useState(checkRequest > 0);
  const pickingRef = useRef(picking);
  pickingRef.current = picking;
  useEffect(() => {
    if (checkRequest > 0) setPicking(true);
  }, [checkRequest]);
  useEffect(() => {
    const canvas = mapRef.current?.getCanvas();
    if (canvas) canvas.style.cursor = picking ? "crosshair" : "";
  }, [picking, ready]);
  const [coordText, setCoordText] = useState("");
  const [coordError, setCoordError] = useState<string | null>(null);
  const [upazilaLoading, setUpazilaLoading] = useState(false);
  // The panel is drawn once: in the side panel (≥ 1024 px) or in the phone bottom sheet.
  const [isDesktop, setIsDesktop] = useState(false);
  const [legendOpen, setLegendOpen] = useState(true);
  // Overlays and the river-flow stations.
  const [showFill, setShowFill] = useState(true);
  const [showDivisions, setShowDivisions] = useState(true);
  const [showDistricts, setShowDistricts] = useState(true);
  const [showUpazilas, setShowUpazilas] = useState(true);
  const [riverFocus, setRiverFocus] = useState<"brahmaputra" | "ganges" | "meghna" | null>(null);
  const [showRivers, setShowRivers] = useState(true);
  const [showAllRivers, setShowAllRivers] = useState(false);
  const [showOfficialShelters, setShowOfficialShelters] = useState(false);
  const [officialShelterNote, setOfficialShelterNote] = useState<string | null>(null);
  const [showStations, setShowStations] = useState(false);
  const [ffwcMode, setFfwcMode] = useState(false);
  const [ffwcYear, setFfwcYear] = useState(FFWC_DEFAULT_YEAR);
  const [ffwcStation, setFfwcStation] = useState<string | null>(null);
  const [ffwcLoaded, setFfwcLoaded] = useState(false);
  const [ffwcError, setFfwcError] = useState(false);
  const [ffwcDistrict, setFfwcDistrict] = useState<{ name: string; point: LngLat } | null>(null);
  const [ffwcChatOpen, setFfwcChatOpen] = useState(false);
  const [showAllDistricts, setShowAllDistricts] = useState(false);
  const [layerOpacity, setLayerOpacity] = useState(85);
  const [stationSeries, setStationSeries] = useState<RiverSeries[] | null>(null);
  useEffect(() => {
    getScenarioRivers().then(setStationSeries).catch(() => setStationSeries([]));
  }, []);
  const stations: Station[] | null = useMemo(
    () => (stationSeries ? stationsAt(stationSeries, day, scenario.issuedAt, scenario.simulated) : null),
    [stationSeries, day, scenario]
  );
  const stationError = false;
  const [selStation, setSelStation] = useState<string | null>(null);
  const stationLabelsRef = useRef<{ st: Station; marker: maplibregl.Marker; el: HTMLDivElement }[]>([]);
  // Geography overlays and context data.
  const [showTerrain, setShowTerrain] = useState(false);
  const [showPlaces, setShowPlaces] = useState(true);
  const [showFacilities, setShowFacilities] = useState(true);
  const [basemap, setBasemap] = useState<"streets" | "plain">("streets");
  const [terrainStats, setTerrainStats] = useState<Record<string, TerrainStat> | null>(null);
  const [rivers, setRivers] = useState<{ key: string; en: string | null; bn: string | null; rank: number; km: number; bbox: [number, number, number, number] }[] | null>(null);
  const [selRiver, setSelRiver] = useState<string | null>(null);
  const [hqPlaces, setHqPlaces] = useState<HqPlace[] | null>(null);
  const [namesReady, setNamesReady] = useState(false);
  const riverLabelsRef = useRef<RiverLabel[]>([]);
  const riverMarkersRef = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLDivElement; l: RiverLabel }>());
  const hqLabelsRef = useRef<{ p: HqPlace; marker: maplibregl.Marker; el: HTMLDivElement }[]>([]);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // The forecast layer, re-drawn with the demo's four levels (the shared layer list has only three).
  // Colours, legend, tooltips and badges all read the real four-level value from `levels`.
  const forecastLayer: LayerDef = useMemo(() => {
    const base = layerById("forecast");
    const W2 = (en: string, b: string) => ({ en, bn: b });
    return {
      ...base,
      label: W2("Flood forecast", "বন্যার পূর্বাভাস"),
      what: W2(
        "The Rokkha model's chance that a Sentinel-1 satellite pass would see unusual flood water in the district on the chosen day. One number for the whole district: not for a house, road or exact time.",
        "বেছে নেওয়া দিনে সেন্টিনেল-১ স্যাটেলাইটের ছবিতে জেলায় অস্বাভাবিক বন্যার পানি দেখা যাওয়ার সম্ভাবনা, রক্ষা মডেল থেকে। পুরো জেলার জন্য একটি সংখ্যা: কোনো বাড়ি, রাস্তা বা নির্দিষ্ট সময়ের জন্য নয়।"
      ),
      source: W2("Rokkha flood model · not an official warning", "রক্ষা বন্যা মডেল · সরকারি সতর্কবার্তা নয়"),
      classes: [
        ...[2, 1, 0].map((i) => ({ id: LEVELS[i].id, color: LEVELS[i].color, label: W2(LEVELS[i].en, LEVELS[i].bn) })),
        { id: "unsupported", color: NOT_COVERED_COLOR, label: W2("Not covered", "আওতার বাইরে"), nodata: true },
      ],
      value: (pcode, d, b) => {
        const p = d.predictions.get(pcode);
        if (!p || p.status === "unsupported" || p.probability == null) return { cls: "unsupported", text: W2("Not covered", "আওতার বাইরে") };
        const lev = levels.get(pcode) ?? 0;
        const pctTxt = p.probability > 0.95 ? (b ? ">৯৫%" : ">95 %") : b ? `${toBnNum(String(Math.round(p.probability * 100)))}%` : `${Math.round(p.probability * 100)} %`;
        // The fill blends with the chance (water "flows" from district to district); the word stays one of three levels.
        return { cls: LEVELS[lev].id, color: chanceColor(p.probability), text: W2(`${LEVELS[lev].en} · ${pctTxt}`, `${LEVELS[lev].bn} · ${pctTxt}`) };
      },
    };
  }, [levels]);
  const getLayer = useCallback((id: LayerId) => (id === "forecast" ? forecastLayer : layerById(id)), [forecastLayer]);
  const layer = getLayer(layerId);
  const predictionMap = useMemo(() => new Map(dayData.predictions.map((p) => [p.pcode, p])), [dayData]);
  const data: LayerData = useMemo(
    () => ({ predictions: predictionMap, forecastLoaded: true, satellite, history, rainForecast, realPredictions: realForecast?.rows ?? null }),
    [predictionMap, satellite, history, rainForecast, realForecast]
  );
  const issuedAt = dayData.predictions.find((p) => p.issued_at)?.issued_at;
  const byPcode = useMemo(() => new Map((index || []).map((p) => [p.pcode, p])), [index]);
  const districtsOf = useCallback((divisionPcode: string) => (index || []).filter((p) => p.level === 2 && p.division_pcode === divisionPcode), [index]);
  const upazilasOf = useCallback((districtPcode: string) => (index || []).filter((p) => p.level === 3 && p.district_pcode === districtPcode), [index]);

  // Latest values for map event handlers (they are registered once).
  const live = useRef({ sel, layer, data, bn, index: byPcode, stations, showStations, selStation, showPlaces, showRivers, ffwcMode, levels, chance: dayData.prob, pins: layerId === "forecast" && !ffwcMode });
  live.current = { sel, layer, data, bn, index: byPcode, stations, showStations, selStation, showPlaces, showRivers, ffwcMode, levels, chance: dayData.prob, pins: layerId === "forecast" && !ffwcMode };
  const pinsRef = useRef<{ place: Place; marker: maplibregl.Marker; el: HTMLDivElement; dot: HTMLSpanElement; name: HTMLSpanElement }[]>([]);
  const selectRef = useRef<(p: Place) => void>(() => undefined);

  // Context data: small files, loaded once.
  useEffect(() => {
    loadUpazilaNamesBn().then(() => setNamesReady(true)).catch(() => undefined);
    loadTerrainStats().then(setTerrainStats).catch(() => undefined);
    loadPlaces().then(setHqPlaces).catch(() => undefined);
    loadRiverLabels().then((l) => (riverLabelsRef.current = l)).catch(() => undefined);
    loadRivers()
      .then((fc) =>
        setRivers(
          fc.features.map((f: any) => {
            const coords: number[][] = f.geometry.type === "LineString" ? f.geometry.coordinates : f.geometry.coordinates.flat();
            const xs = coords.map((c) => c[0]);
            const ys = coords.map((c) => c[1]);
            return { key: f.properties.en || f.properties.bn, en: f.properties.en, bn: f.properties.bn, rank: f.properties.rank, km: f.properties.km, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number] };
          })
        )
      )
      .catch(() => undefined);
  }, []);

  // The place index (search, region lists) loads on its own, so the lists work even if the map cannot start.
  useEffect(() => {
    loadIndex().then(setIndex).catch(() => setNotice("The list of places could not be loaded."));
  }, []);

  // ---------- map set-up (once) ----------
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        bounds: BANGLADESH_BBOX,
        fitBoundsOptions: { padding: mapPadding(containerRef.current) },
        maxBounds: MAX_BOUNDS,
        minZoom: 5.6,
        maxZoom: 15,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: false,
        style: {
          version: 8,
          sources: {
            osm: {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
              maxzoom: 19,
              attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
            },
            terrain: {
              type: "raster",
              tiles: ["/geo/terrain/{z}/{x}/{y}.png"],
              tileSize: 256,
              minzoom: 6,
              maxzoom: 9,
              bounds: [88.0, 20.5, 92.75, 26.7],
              attribution: DEM_ATTRIBUTION,
            },
          },
          layers: [
            { id: "bg", type: "background", paint: { "background-color": "#F2F2EF" } },
            // Pale grey street map: no colour of its own, so only the flood levels carry colour.
            { id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -1, "raster-opacity": 0.6, "raster-contrast": -0.15, "raster-brightness-min": 0.18 } },
            // Copernicus DEM GLO-90 colour relief + hillshade, pre-rendered for zoom 6-9 (Backend/scripts/build_map_context.py).
            { id: "terrain", type: "raster", source: "terrain", layout: { visibility: "none" }, paint: { "raster-opacity": 0.92 } },
          ],
        },
      });
    } catch (e) {
      setMapError((e as Error).message || "WebGL is not available");
      return;
    }
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    // The map stays in place: at the opening zoom it cannot be dragged off Bangladesh, and the further in you
    // zoom the more of the country you can pan across. No sliding on after the finger or mouse lets go.
    {
      const m = map;
      m.dragPan.disable();
      m.dragPan.enable({ maxSpeed: 0 });
      m.scrollZoom.setWheelZoomRate(1 / 180);
      m.scrollZoom.setZoomRate(1 / 45);
      m.keyboard.disableRotation();
      let home: { lng: number; lat: number; zoom: number } | null = null;
      const setHome = () => {
        const cam = m.cameraForBounds(BANGLADESH_BBOX, { padding: mapPadding(m.getContainer()) });
        if (!cam?.center || cam.zoom == null) return;
        const c = maplibregl.LngLat.convert(cam.center);
        home = { lng: c.lng, lat: c.lat, zoom: cam.zoom };
        m.setMinZoom(Math.max(4, cam.zoom - 0.2));
      };
      m.transformCameraUpdate = ({ center, zoom }) => {
        if (!home) return {};
        const free = Math.max(0, 1 - Math.pow(2, home.zoom + 0.05 - zoom));
        const clamp = (v: number, mid: number, half: number) => Math.min(mid + half, Math.max(mid - half, v));
        return { center: new maplibregl.LngLat(clamp(center.lng, home.lng, 3.4 * free), clamp(center.lat, home.lat, 3.8 * free)) };
      };
      m.once("load", setHome);
      m.on("resize", setHome);
    }
    // Bottom to top: attribution, zoom, fullscreen, scale. Phones keep zoom at the top right, clear of the sheet.
    const phone = window.innerWidth < 1024;
    const shell = containerRef.current.closest<HTMLElement>(".rk-map-shell") ?? undefined;
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: GEO_ATTRIBUTION }), "bottom-right");
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), phone ? "top-right" : "bottom-right");
    // Fullscreen takes the whole map shell, so the panels stay with the map.
    map.addControl(new maplibregl.FullscreenControl({ container: shell }), phone ? "top-right" : "bottom-right");
    // North is always up (rotation is switched off), so no compass; a metric scale for the current zoom and latitude.
    map.addControl(new maplibregl.ScaleControl({ unit: "metric", maxWidth: 110 }), "bottom-right");
    map.on("error", (e) => {
      // Tile hiccups are retried by MapLibre; only report a broken data source.
      if ((e as any)?.sourceId && (e as any).sourceId !== "osm") setNotice("Some map data could not be loaded. Try again.");
    });

    map.on("load", async () => {
      try {
        const [districts, divisions, mask, idx] = await Promise.all([loadDistricts(), loadDivisions(), loadMask(), loadIndex()]);
        map.addSource("districts", { type: "geojson", data: districts, promoteId: "pcode" });
        map.addSource("divisions", { type: "geojson", data: divisions, promoteId: "pcode" });
        map.addSource("upazilas", { type: "geojson", data: EMPTY_FC, promoteId: "pcode" });
        map.addSource("mask", { type: "geojson", data: mask });

        const hover = ["boolean", ["feature-state", "hover"], false];
        map.addLayer({
          id: "district-fill",
          type: "fill",
          source: "districts",
          paint: {
            "fill-color": ["to-color", ["coalesce", ["feature-state", "color"], "#C9C5BA"]],
            "fill-opacity": ["case", hover, 0.96, ["boolean", ["feature-state", "dim"], false], 0.4, 0.92],
            "fill-opacity-transition": { duration: 250 },
          } as any,
        });
        map.addLayer({
          id: "upazila-fill",
          type: "fill",
          source: "upazilas",
          filter: ["!=", ["get", "outline"], true],
          paint: { "fill-color": "#FFFFFF", "fill-opacity": ["case", hover, 0.3, 0] } as any,
        });
        map.addLayer({
          id: "district-nodata-line",
          type: "line",
          source: "districts",
          paint: { "line-color": "#6F7F73", "line-width": 1.1, "line-dasharray": [2, 2], "line-opacity": ["case", ["boolean", ["feature-state", "nodata"], false], 0.9, 0] } as any,
        });
        map.addLayer({
          id: "district-line",
          type: "line",
          source: "districts",
          paint: { "line-color": "#4F5F53", "line-opacity": 0.32, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.4, 9, 0.9] },
        });
        // River network: OpenStreetMap rivers, merged by name and ranked by length (1 ≥ 150 km, 2 ≥ 40 km, 3 shorter).
        // Geographic context only, never a flood layer. Unnamed river lines load only when zoomed in.
        map.addSource("rivers", { type: "geojson", data: "/geo/rivers.json" });
        map.addSource("rivers-minor", { type: "geojson", data: EMPTY_FC });
        // Light blue, so rivers read as water and never as a flood level; main rivers are drawn thicker.
        const riverColor = "#7DB6D8";
        map.addLayer({ id: "river-minor", type: "line", source: "rivers-minor", minzoom: 6.8, layout: { "line-cap": "round" }, paint: { "line-color": riverColor, "line-opacity": ["interpolate", ["linear"], ["zoom"], 6.8, 0.35, 9, 0.6], "line-width": ["interpolate", ["linear"], ["zoom"], 6.8, 0.4, 10, 0.9] } as any });
        map.addLayer({ id: "river-small", type: "line", source: "rivers", filter: ["==", ["get", "rank"], 3], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": riverColor, "line-opacity": 0.75, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 10, 1.4] } });
        map.addLayer({ id: "river-medium", type: "line", source: "rivers", filter: ["==", ["get", "rank"], 2], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": riverColor, "line-opacity": 0.85, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.9, 10, 2.2] } });
        map.addLayer({ id: "river-major", type: "line", source: "rivers", filter: ["==", ["get", "rank"], 1], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#5FA4CF", "line-opacity": 0.95, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2, 9, 3.6, 12, 5.5] } });
        map.addLayer({ id: "river-highlight", type: "line", source: "rivers", filter: ["==", ["get", "en"], "__none__"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#1E5A6B", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 3, 10, 5], "line-opacity": 0.9 } });
        map.addLayer({
          id: "upazila-line",
          type: "line",
          source: "upazilas",
          filter: ["!=", ["get", "outline"], true],
          paint: { "line-color": "#173D32", "line-opacity": 0.3, "line-width": 0.7, "line-dasharray": [3, 2] },
        });
        map.addLayer({
          id: "division-line",
          type: "line",
          source: "divisions",
          paint: { "line-color": "#1F2F4F", "line-opacity": 0.4, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.9, 9, 1.8] },
        });
        map.addLayer({
          id: "hover-line",
          type: "line",
          source: "districts",
          paint: { "line-color": "#173D32", "line-width": ["case", hover, 2.4, 0] } as any,
        });
        map.addLayer({
          id: "upazila-hover-line",
          type: "line",
          source: "upazilas",
          filter: ["!=", ["get", "outline"], true],
          paint: { "line-color": "#173D32", "line-width": ["case", hover, 2, 0] } as any,
        });
        map.addLayer({ id: "sel-division", type: "line", source: "divisions", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#173D32", "line-width": 3, "line-opacity": 0.85 } });
        map.addLayer({ id: "sel-district", type: "line", source: "districts", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#173D32", "line-width": 3.2 } });
        map.addLayer({ id: "sel-district-fine", type: "line", source: "upazilas", filter: ["==", ["get", "outline"], true], paint: { "line-color": "#173D32", "line-width": 3.4 } });
        map.addLayer({ id: "sel-upazila", type: "line", source: "upazilas", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#247A5B", "line-width": 3, "line-opacity": 0.95 } });
        // Neighbours stay faintly visible for orientation; Bangladesh is the only area with data.
        map.addLayer({ id: "mask-fill", type: "fill", source: "mask", paint: { "fill-color": "#F2F2EF", "fill-opacity": 0.55 } });
        map.addLayer({ id: "mask-line", type: "line", source: "mask", paint: { "line-color": "#1F2F4F", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.6, 10, 2.6], "line-opacity": 0.95 } as any });
        // River-flow stations: a ring with a centre dot (never mistaken for an area), status colour inside.
        map.addSource("stations", { type: "geojson", data: EMPTY_FC, promoteId: "id" });
        map.addLayer({
          id: "station-halo",
          type: "circle",
          source: "stations",
          paint: {
            "circle-radius": ["case", ["boolean", ["feature-state", "selected"], false], 16, ["boolean", ["feature-state", "hover"], false], 13, 0],
            "circle-color": "#247A5B",
            "circle-opacity": 0.22,
          } as any,
        });
        map.addLayer({
          id: "station-circle",
          type: "circle",
          source: "stations",
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 6, 10, 8.5],
            "circle-color": ["to-color", ["coalesce", ["feature-state", "color"], "#C9C5BA"]],
            "circle-stroke-color": "#173D32",
            "circle-stroke-width": 2.4,
          } as any,
        });
        map.addLayer({ id: "station-core", type: "circle", source: "stations", paint: { "circle-radius": 2, "circle-color": "#173D32" } });
        // FFWC flood-history gauge stations (Phase 1): hidden until history mode is switched on.
        map.addSource("ffwc-stations", { type: "geojson", data: EMPTY_FC, promoteId: "id" });
        map.addLayer({
          id: "ffwc-station-circle",
          type: "circle",
          source: "ffwc-stations",
          minzoom: 5,
          layout: { visibility: "none" },
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 4, 10, 7],
            "circle-color": ["case", ["==", ["get", "status"], "nopeak"], "#FFFFFF", ["get", "color"]],
            "circle-stroke-color": "#173D32",
            "circle-stroke-width": 1.6,
          } as any,
        });
        map.on("click", "ffwc-station-circle", (e) => {
          const f = e.features?.[0];
          if (f) setFfwcStation(String(f.properties?.id));
        });
        map.on("mouseenter", "ffwc-station-circle", () => { map.getCanvas().style.cursor = "pointer"; });
        map.on("mouseleave", "ffwc-station-circle", () => { map.getCanvas().style.cursor = ""; });
        // Flood-history district click (Phase 2): only acts when history mode is on, and only when the click
        // did not land on a gauge station circle (that has its own handler above).
        map.on("click", "district-fill", (e) => {
          if (!live.current.ffwcMode) return;
          const onStation = map.queryRenderedFeatures(e.point, { layers: ["ffwc-station-circle"] }).length > 0;
          if (onStation) return;
          const f = e.features?.[0];
          const name = f?.properties?.en || f?.properties?.name || f?.properties?.bn;
          if (!f || !name) return;
          const ring = (f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.type === "MultiPolygon" ? f.geometry.coordinates[0][0] : null) as number[][] | null;
          if (!ring || !ring.length) return;
          const lng = ring.reduce((s, c) => s + c[0], 0) / ring.length;
          const lat = ring.reduce((s, c) => s + c[1], 0) / ring.length;
          setFfwcDistrict({ name: String(name), point: [lng, lat] });
          setFfwcStation(null);
        });
        // District and division headquarters (COD-AB v03 admin capitals): small squares, so they are not taken for data.
        map.addSource("places", { type: "geojson", data: EMPTY_FC });
        map.addLayer({
          id: "places",
          type: "circle",
          source: "places",
          minzoom: 6.8,
          paint: {
            "circle-radius": ["case", ["<=", ["get", "level"], 1], 4.2, 3],
            "circle-color": "#FFFFFF",
            "circle-stroke-color": "#173D32",
            "circle-stroke-width": ["case", ["<=", ["get", "level"], 1], 2.2, 1.6],
          },
        });
        // Registered facilities of the selected district, coloured by their own flood record (not a damage report).
        map.addSource("facilities", { type: "geojson", data: EMPTY_FC, promoteId: "id" });
        map.addLayer({
          id: "facilities",
          type: "circle",
          source: "facilities",
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 3.5, 12, 6],
            "circle-color": ["match", ["get", "flag"], "observed", "#1F5F8B", "hazard", "#B87955", "#FFFFFF"],
            "circle-stroke-color": "#173D32",
            "circle-stroke-width": 1.2,
          },
        });

        // Demo shelter routes: the previously chosen route (thin grey dashes), and the chosen one as a bright
        // line with a white casing and a slowly flowing dash on top. Shelter markers and labels are HTML.
        map.addSource("shelter-route-prev", { type: "geojson", data: EMPTY_FC });
        map.addSource("shelter-route", { type: "geojson", data: EMPTY_FC });
        const round = { "line-cap": "round", "line-join": "round" } as const;
        map.addLayer({ id: "shelter-route-prev", type: "line", source: "shelter-route-prev", layout: round, paint: { "line-color": "#56645D", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 14, 3.5], "line-dasharray": [1.5, 1.5], "line-opacity": 0, "line-opacity-transition": { duration: 500 } } as any });
        map.addLayer({ id: "shelter-route-halo", type: "line", source: "shelter-route", layout: round, paint: { "line-color": "#FFFFFF", "line-opacity": 0.9, "line-blur": 1, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 9, 14, 18] } });
        map.addLayer({ id: "shelter-route-casing", type: "line", source: "shelter-route", layout: round, paint: { "line-color": ROUTE_DARK, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 6, 14, 11.5] } });
        map.addLayer({ id: "shelter-route-line", type: "line", source: "shelter-route", layout: round, paint: { "line-color": ROUTE_BLUE, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 4, 14, 8] } });
        map.addLayer({ id: "shelter-route-flow", type: "line", source: "shelter-route", layout: round, paint: { "line-color": "#BFDBFF", "line-opacity": 0.85, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.2, 14, 2.4], "line-dasharray": [0, 4, 3] } });
        // Direction chevrons along the route: an icon-only symbol layer (needs no glyphs), drawn on a canvas here.
        try {
          const c = document.createElement("canvas");
          c.width = c.height = 40;
          const g = c.getContext("2d");
          if (g) {
            g.lineCap = "round";
            g.lineJoin = "round";
            g.strokeStyle = "#FFFFFF";
            g.lineWidth = 6;
            g.beginPath();
            g.moveTo(14, 9);
            g.lineTo(26, 20);
            g.lineTo(14, 31);
            g.stroke();
            map.addImage("rk-route-arrow", g.getImageData(0, 0, 40, 40), { pixelRatio: 2 });
            map.addLayer({
              id: "shelter-route-arrows",
              type: "symbol",
              source: "shelter-route",
              layout: {
                "symbol-placement": "line",
                "symbol-spacing": ["interpolate", ["linear"], ["zoom"], 11, 50, 15, 90],
                "icon-image": "rk-route-arrow",
                "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.55, 14, 0.95],
                "icon-allow-overlap": true,
                "icon-ignore-placement": true,
                "icon-rotation-alignment": "map",
              } as any,
            });
          }
        } catch {
          // No canvas: the route still reads from the line and the flowing dash.
        }

        // Labels as HTML (Bangla needs the browser's text shaping; map-glyph fonts cannot shape Bengali).
        labelsRef.current = idx
          .filter((p) => p.level === 1 || p.level === 2)
          .map((p) => {
            const el = document.createElement("div");
            el.className = `rk-map-label ${p.level === 1 ? "rk-map-label--division" : ""}`;
            el.setAttribute("aria-hidden", "true");
            const marker = new maplibregl.Marker({ element: el }).setLngLat(p.label).addTo(map);
            return { place: p, marker, el };
          });
        // District pins: a coloured dot (Danger larger, with "!") and the district name under it.
        pinsRef.current = idx
          .filter((p) => p.level === 2)
          .map((p) => {
            const el = document.createElement("div");
            el.className = "rk-pin";
            el.style.display = "none";
            const dot = document.createElement("span");
            dot.className = "rk-pin__dot";
            const name = document.createElement("span");
            name.className = "rk-pin__name";
            el.append(dot, name);
            el.addEventListener("click", (ev) => {
              ev.stopPropagation();
              selectRef.current(p);
            });
            // Decorative for assistive tech: the Danger list and the search give the same districts as real controls.
            el.setAttribute("aria-hidden", "true");
            const marker = new maplibregl.Marker({ element: el }).setLngLat(p.label).addTo(map);
            el.removeAttribute("aria-label");
            return { place: p, marker, el, dot, name };
          });
        setIndex(idx);
        setReady(true);
      } catch {
        setMapError("The map boundaries could not be loaded.");
      }
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // ---------- colour every district for the active layer (feature-state: no data re-upload) ----------
  // Colours ease from the old to the new value over ~0.5 s when the day or layer changes (instant with
  // reduced motion). MapLibre does not animate feature-state, so the tween is done here per frame.
  const shownColors = useRef(new Map<string, string>());
  const tweenRef = useRef(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !index) return;
    const focus = sel.district?.pcode;
    const focusDivision = sel.division?.pcode;
    const moves: { id: string; from: string; to: string }[] = [];
    for (const p of index) {
      if (p.level !== 2) continue;
      const v = layer.value(p.pcode, data, bn);
      const dim = focus ? p.pcode !== focus : focusDivision ? p.division_pcode !== focusDivision : false;
      const to = showFill ? v.color ?? classColor(layer, v.cls) : "#F4F0E6";
      map.setFeatureState({ source: "districts", id: p.pcode }, { nodata: showFill ? isNodata(layer, v.cls) : false, dim });
      moves.push({ id: p.pcode, from: shownColors.current.get(p.pcode) ?? to, to });
    }
    cancelAnimationFrame(tweenRef.current);
    const paint = (t: number) => {
      for (const m of moves) {
        const c = t >= 1 ? m.to : lerpHex(m.from, m.to, t);
        shownColors.current.set(m.id, c);
        map.setFeatureState({ source: "districts", id: m.id }, { color: c });
      }
    };
    if (prefersReducedMotion() || moves.every((m) => m.from === m.to)) {
      paint(1);
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 500);
      paint(k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
      if (k < 1) tweenRef.current = requestAnimationFrame(step);
    };
    tweenRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(tweenRef.current);
  }, [ready, index, layer, data, bn, sel.district?.pcode, sel.division?.pcode, showFill]);

  // ---------- labels: visibility by zoom and selection, then collision culling ----------
  const updateLabels = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    const { sel: s, bn: b, showStations: showSt, selStation: selSt, pins: pinMode, levels: lv, chance } = live.current;
    const cands: { el: HTMLDivElement; at: [number, number]; pr: number; left?: boolean }[] = [];
    for (const { place, el } of labelsRef.current) {
      let show = false;
      if (pinMode && !s.district) show = false; // the pins carry the names
      else if (place.level === 1) show = !s.division && z < 7.3;
      else if (s.district) show = false;
      else if (s.division) show = place.division_pcode === s.division.pcode;
      else show = z >= 7.3;
      el.style.display = show ? "block" : "none";
      el.textContent = placeName(place, b);
      const [w, so, e, no] = place.bbox;
      if (show) cands.push({ el, at: place.label, pr: (place.level === 1 ? 50 : 20) + (e - w) * (no - so) });
    }
    for (const { place, el } of upazilaLabelsRef.current) {
      const show = z >= 8.4 && s.district?.pcode === place.district_pcode;
      el.style.display = show ? "block" : "none";
      el.textContent = placeName(place, b);
      const [w, so, e, no] = place.bbox;
      if (show) cands.push({ el, at: place.label, pr: 10 + (e - w) * (no - so) * 10 + (s.upazila?.pcode === place.pcode ? 100 : 0) });
    }
    const { showPlaces: showHq, showRivers: showRv } = live.current;
    for (const { p, el } of hqLabelsRef.current) {
      const inDistrict = s.district && (p.pcode === s.district.pcode || p.pcode === s.district.division_pcode || p.level === 0);
      const show = showHq && z >= 9 && (!s.district || inDistrict || z >= 10);
      el.style.display = show ? "block" : "none";
      el.textContent = p.level === 2 && b ? placeName({ level: 2, pcode: p.pcode, name: p.name }, true) : p.name;
      if (show) cands.push({ el, at: p.at, pr: 40 - p.level * 5, left: true });
    }
    // River labels: only for rivers of a size shown at this zoom, and only those inside the view (few DOM nodes).
    const maxRank = z < 7.2 ? 1 : z < 8.8 ? 2 : 3;
    const view = map.getBounds();
    const wanted = new Set<string>();
    if (showRv && !(pinMode && !s.district && z < 8.4)) {
      for (const l of riverLabelsRef.current) {
        if (l.rank > maxRank || !view.contains(l.at as [number, number])) continue;
        const key = `${l.en ?? l.bn}|${l.at[0]}|${l.at[1]}`;
        wanted.add(key);
        let m = riverMarkersRef.current.get(key);
        if (!m) {
          const el = document.createElement("div");
          el.className = "rk-map-label rk-map-label--river";
          el.setAttribute("aria-hidden", "true");
          m = { el, l, marker: new maplibregl.Marker({ element: el }).setLngLat(l.at).addTo(map) };
          riverMarkersRef.current.set(key, m);
        }
        m.el.textContent = (b ? l.bn || l.en : l.en || l.bn) ?? "";
        m.el.style.display = "block";
        cands.push({ el: m.el, at: l.at, pr: 26 - l.rank * 6 });
      }
    }
    riverMarkersRef.current.forEach((m, key) => {
      if (!wanted.has(key)) {
        m.marker.remove();
        riverMarkersRef.current.delete(key);
      }
    });
    for (const { st, el } of stationLabelsRef.current) {
      const show = showSt && (z >= 7.6 || selSt === st.id);
      el.style.display = show ? "block" : "none";
      if (show) cands.push({ el, at: [st.lng, st.lat], pr: selSt === st.id ? 200 : 30, left: true });
    }
    // Greedy placement: most important first; a label overlapping one already placed is hidden.
    const placed: [number, number, number, number][] = [];
    // District pins: the dot is always drawn; only its name is dropped when it would overlap a bigger one.
    const pinNames: { name: HTMLSpanElement; box: [number, number, number, number]; pr: number }[] = [];
    for (const { place, el, dot, name } of pinsRef.current) {
      const inScope = pinMode && !s.district && (!s.division || place.division_pcode === s.division.pcode);
      el.style.display = inScope ? "flex" : "none";
      if (!inScope) continue;
      const lev = lv.get(place.pcode);
      const nm = placeName(place, b);
      const key = `${lev ?? "x"}|${nm}`;
      if (el.dataset.k !== key) {
        el.dataset.k = key;
        el.dataset.level = lev == null ? "none" : String(lev);
        dot.textContent = lev === 2 ? "!" : "";
        name.textContent = nm;
        const pc = chance.get(place.pcode);
        el.title = `${nm}${lev == null ? "" : ` · ${bn ? LEVEL_STYLE[LEVEL_ORDER[lev]].bn : LEVEL_STYLE[LEVEL_ORDER[lev]].en}`}${pc == null ? "" : ` · ${Math.round(pc * 100)}%`}`;
      }
      const pt = map.project(place.label);
      const w = name.offsetWidth;
      const r = lev === 2 ? 13 : 8;
      pinNames.push({ name, box: [pt.x - w / 2 - 3, pt.y + r, pt.x + w / 2 + 3, pt.y + r + 18], pr: lev === 2 ? 1000 : 100 + (place.bbox[2] - place.bbox[0]) * (place.bbox[3] - place.bbox[1]) * 50 });
    }
    cands
      .map((c) => {
        const p = map.project(c.at);
        const w = c.el.offsetWidth;
        const h = c.el.offsetHeight;
        const x0 = c.left ? p.x + 10 : p.x - w / 2;
        return { ...c, box: [x0 - 3, p.y - h / 2 - 2, x0 + w + 3, p.y + h / 2 + 2] as [number, number, number, number] };
      })
      .sort((a, b2) => b2.pr - a.pr)
      .forEach((c) => {
        const hit = placed.some((q) => c.box[0] < q[2] && c.box[2] > q[0] && c.box[1] < q[3] && c.box[3] > q[1]);
        c.el.style.visibility = hit ? "hidden" : "visible";
        if (!hit) placed.push(c.box);
      });
    pinNames
      .sort((a, b2) => b2.pr - a.pr)
      .forEach((c) => {
        const hit = placed.some((q) => c.box[0] < q[2] && c.box[2] > q[0] && c.box[1] < q[3] && c.box[3] > q[1]);
        c.name.style.visibility = hit ? "hidden" : "visible";
        if (!hit) placed.push(c.box);
      });
  }, [bn]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.on("moveend", updateLabels);
    updateLabels();
    return () => {
      map.off("moveend", updateLabels);
    };
  }, [ready, updateLabels, sel, bn, showStations, selStation, stations, levels, layerId, ffwcMode]);

  // ---------- river-flow stations (simulated series): draw once, re-colour by status for the chosen day ----------
  const stationsDrawn = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !stations || !stationsDrawn.current) return;
    stations.forEach((st) => map.setFeatureState({ source: "stations", id: st.id }, { color: STATION_STATUS[st.status].color }));
  }, [ready, stations]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !stationSeries?.length) return;
    const sts = live.current.stations || [];
    stationsDrawn.current = true;
    (map.getSource("stations") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: sts.map((st) => ({ type: "Feature", properties: { id: st.id, name: st.name, river: st.river }, geometry: { type: "Point", coordinates: [st.lng, st.lat] } })),
    });
    sts.forEach((st) => map.setFeatureState({ source: "stations", id: st.id }, { color: STATION_STATUS[st.status].color }));
    stationLabelsRef.current.forEach((l) => l.marker.remove());
    stationLabelsRef.current = sts.map((st) => {
      const el = document.createElement("div");
      el.className = "rk-map-label rk-map-label--station";
      el.setAttribute("aria-hidden", "true");
      el.textContent = st.name;
      return { st, el, marker: new maplibregl.Marker({ element: el, anchor: "left", offset: [10, 0] }).setLngLat([st.lng, st.lat]).addTo(map) };
    });
    updateLabels();
  }, [ready, stationSeries, updateLabels]);

  // Optional layers, fetched only when first switched on.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (!map.getSource("rivers-osm")) {
      if (!showAllRivers) return;
      map.addSource("rivers-osm", { type: "geojson", data: "/geo/rivers-national-osm.json" });
      map.addLayer({ id: "rivers-osm", type: "line", source: "rivers-osm", paint: { "line-color": "#4E97C4", "line-opacity": 0.7, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 11, 1.6] } }, map.getLayer("river-minor") ? "river-minor" : undefined);
    }
    map.setLayoutProperty("rivers-osm", "visibility", showAllRivers ? "visible" : "none");
  }, [ready, showAllRivers]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !showOfficialShelters) return;
    let alive = true;
    let popup: maplibregl.Popup | null = null;
    const click = (e: maplibregl.MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties;
      if (!p) return;
      const el = document.createElement("div");
      el.style.cssText = "font-size:12.5px;color:#173D32";
      const lines = [p.name || (bn ? "নাম নথিভুক্ত নেই" : "Name not recorded"), SHELTER_CATEGORY[p.category as ShelterCategory][bn ? "bn" : "en"], [p.upazila, p.district].filter(Boolean).join(", "), bn ? "ডিডিএমের রেকর্ড। এখন খোলা কি না জানা নেই।" : "DDM record. Not known if it is open now."];
      lines.forEach((text, i) => {
        const line = document.createElement(i === 0 ? "strong" : "div");
        line.style.display = "block";
        line.textContent = text;
        el.appendChild(line);
      });
      popup?.remove();
      popup = new maplibregl.Popup({ maxWidth: "240px" }).setLngLat(e.lngLat).setDOMContent(el).addTo(map);
    };
    getAllOfficialShelters()
      .then((d) => {
        if (!alive) return;
        if (d.status !== "ok") throw new Error(d.status);
        const data: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: d.shelters.map((s) => ({ type: "Feature", properties: { name: s.name ?? "", category: s.category, district: s.district ?? "", upazila: s.upazila ?? "" }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } })) };
        map.addSource("ddm-shelters", { type: "geojson", data });
        map.addLayer({ id: "ddm-shelters", type: "circle", source: "ddm-shelters", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 11, 6], "circle-color": ["match", ["get", "category"], "flood_shelter", "#15803D", "disaster_killa", "#92400E", "#0F766E"], "circle-stroke-color": "#fff", "circle-stroke-width": 1 } });
        map.on("click", "ddm-shelters", click);
        setOfficialShelterNote(bn ? `ডিডিএমের ${d.total.toLocaleString("bn-BD")}টি রেকর্ড। অনেক পিন আনুমানিক; কোনটি এখন খোলা, জানা নেই।` : `${d.total.toLocaleString("en-GB")} DDM records. Many pins are approximate; none says a shelter is open now.`);
      })
      .catch(() => alive && setOfficialShelterNote(bn ? "সরকারি তালিকাটি এখন আনা যায়নি।" : "The government list could not be loaded right now."));
    return () => {
      alive = false;
      popup?.remove();
      try {
        map.off("click", "ddm-shelters", click);
        if (map.getLayer("ddm-shelters")) map.removeLayer("ddm-shelters");
        if (map.getSource("ddm-shelters")) map.removeSource("ddm-shelters");
      } catch {}
      setOfficialShelterNote(null);
    };
  }, [ready, showOfficialShelters, bn]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const vis = (on: boolean) => (on ? "visible" : "none");
    for (const id of ["river-minor", "river-small", "river-medium", "river-major", "river-highlight"]) map.setLayoutProperty(id, "visibility", vis(showRivers));
    for (const id of ["station-halo", "station-circle", "station-core"]) map.setLayoutProperty(id, "visibility", vis(showStations));
    map.setLayoutProperty("terrain", "visibility", vis(showTerrain));
    map.setLayoutProperty("places", "visibility", vis(showPlaces));
    map.setLayoutProperty("facilities", "visibility", vis(showFacilities));
    map.setLayoutProperty("osm", "visibility", vis(basemap === "streets"));
    // With terrain shown, district colours are lighter so the relief reads through them.
    // With a shelter route shown, they are lighter still so the route, you and the shelters read first.
    const k = (showTerrain ? 0.55 : 1) * (routeMode ? 0.3 : 1);
    const hover = ["boolean", ["feature-state", "hover"], false];
    map.setPaintProperty("district-fill", "fill-opacity", ["case", hover, 0.9 * k, ["boolean", ["feature-state", "dim"], false], 0.28 * k, 0.74 * k] as any);
    updateLabels();
  }, [ready, showRivers, showStations, showTerrain, showPlaces, showFacilities, basemap, updateLabels, routeMode]);

  // Layers menu: boundary lines, and one river system on its own (matched on the river's English name).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const vis = (on: boolean) => (on ? "visible" : "none");
    map.setLayoutProperty("division-line", "visibility", vis(showDivisions));
    for (const id of ["district-line", "district-nodata-line"]) map.setLayoutProperty(id, "visibility", vis(showDistricts));
    map.setLayoutProperty("upazila-line", "visibility", vis(showUpazilas));
    const names = riverFocus ? { brahmaputra: ["Brahmaputra", "Jamuna"], ganges: ["Ganges", "Padma"], meghna: ["Meghna"] }[riverFocus] : null;
    ([["river-small", 3], ["river-medium", 2], ["river-major", 1]] as const).forEach(([id, rank]) => {
      const byRank = ["==", ["get", "rank"], rank];
      map.setFilter(id, (names ? ["all", byRank, ["any", ...names.map((x) => [">=", ["index-of", x, ["coalesce", ["get", "en"], ""]], 0])]] : byRank) as any);
    });
    map.setLayoutProperty("river-minor", "visibility", vis(showRivers && !riverFocus));
  }, [ready, showDivisions, showDistricts, showUpazilas, riverFocus, showRivers]);

  // Flood history (FFWC): load data once on first use, then keep the map layer and year in sync.
  useEffect(() => {
    if (!ffwcMode) return;
    setFfwcError(false);
    loadFfwcData()
      .then(() => setFfwcLoaded(true))
      .catch(() => setFfwcError(true));
  }, [ffwcMode]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setLayoutProperty("ffwc-station-circle", "visibility", ffwcMode ? "visible" : "none");
    if (ffwcMode && ffwcLoaded) {
      (map.getSource("ffwc-stations") as maplibregl.GeoJSONSource | undefined)?.setData(buildFfwcFeatureCollection(ffwcYear) as any);
    }
    if (!ffwcMode) setFfwcStation(null);
  }, [ready, ffwcMode, ffwcYear, ffwcLoaded]);

  // Unnamed river lines: downloaded once, when rivers are shown at a zoom that draws them.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let loaded = false;
    const onZoom = () => {
      if (loaded || map.getZoom() < 6.8 || !live.current.showRivers) return;
      loaded = true;
      loadMinorRivers()
        .then((fc) => (map.getSource("rivers-minor") as maplibregl.GeoJSONSource).setData(fc))
        .catch(() => (loaded = false));
    };
    map.on("zoomend", onZoom);
    onZoom();
    return () => {
      map.off("zoomend", onZoom);
    };
  }, [ready, showRivers]);

  // Headquarters: points + labels (labels only when zoomed in).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !hqPlaces) return;
    (map.getSource("places") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: hqPlaces.map((p) => ({ type: "Feature", properties: { name: p.name, level: p.level, pcode: p.pcode }, geometry: { type: "Point", coordinates: p.at } })),
    });
    hqLabelsRef.current.forEach((l) => l.marker.remove());
    hqLabelsRef.current = hqPlaces.map((p) => {
      const el = document.createElement("div");
      el.className = "rk-map-label rk-map-label--hq";
      el.setAttribute("aria-hidden", "true");
      return { p, el, marker: new maplibregl.Marker({ element: el, anchor: "left", offset: [7, 0] }).setLngLat(p.at).addTo(map) };
    });
    updateLabels();
  }, [ready, hqPlaces, updateLabels]);

  // River highlight for a river chosen in search.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.setFilter("river-highlight", selRiver ? ["any", ["==", ["get", "en"], selRiver], ["==", ["get", "bn"], selRiver]] : ["==", ["get", "en"], "__none__"]);
  }, [ready, selRiver]);

  // Registered facility points need real locations, which only the backend has: in the demo the facilities
  // layer stays empty and the district panel shows a clearly labelled demo estimate instead.

  const prevStation = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !stations) return;
    if (prevStation.current) map.setFeatureState({ source: "stations", id: prevStation.current }, { selected: false });
    if (selStation) map.setFeatureState({ source: "stations", id: selStation }, { selected: true });
    prevStation.current = selStation;
  }, [ready, selStation, stations]);

  const openStation = useCallback((id: string) => {
    const map = mapRef.current;
    const st = live.current.stations?.find((x) => x.id === id);
    setSelStation(id);
    setShowStations(true);
    setPoint(null);
    setPointResult(null);
    setSheetOpen(true);
    if (map && st) {
      const mobile = window.innerWidth < 1024;
      map.easeTo({
        center: [st.lng, st.lat],
        zoom: Math.max(map.getZoom(), 8.6),
        padding: mobile ? { top: 70, bottom: Math.round(map.getContainer().clientHeight * 0.62), left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 },
        duration: prefersReducedMotion() ? 0 : 900,
      });
    }
  }, []);

  // ---------- selection → map filters, upazila data, camera ----------
  const fly = useCallback((bbox: [number, number, number, number], maxZoom: number) => {
    const map = mapRef.current;
    if (!map) return;
    const mobile = window.innerWidth < 1024;
    map.fitBounds(bbox, {
      padding: mobile ? { top: 76, bottom: 170, left: 24, right: 24 } : mapPadding(map.getContainer()),
      maxZoom,
      duration: prefersReducedMotion() ? 0 : 1100,
      essential: false,
    });
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.setFilter("sel-division", ["==", ["get", "pcode"], sel.division && !sel.district ? sel.division.pcode : ""]);
    map.setFilter("sel-district", ["==", ["get", "pcode"], sel.district?.pcode ?? ""]);
    map.setFilter("sel-upazila", ["==", ["get", "pcode"], sel.upazila?.pcode ?? ""]);
  }, [ready, sel]);

  const shownDistrict = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const code = sel.district?.pcode ?? null;
    if (shownDistrict.current === code) return;
    shownDistrict.current = code;
    upazilaLabelsRef.current.forEach((l) => l.marker.remove());
    upazilaLabelsRef.current = [];
    const source = map.getSource("upazilas") as maplibregl.GeoJSONSource;
    if (!code) {
      source.setData(EMPTY_FC);
      return;
    }
    setUpazilaLoading(true);
    loadUpazilas(code)
      .then((fc) => {
        if (shownDistrict.current !== code) return;
        source.setData(fc);
        upazilaLabelsRef.current = upazilasOf(code).map((p) => {
          const el = document.createElement("div");
          el.className = "rk-map-label rk-map-label--upazila";
          el.setAttribute("aria-hidden", "true");
          return { place: p, marker: new maplibregl.Marker({ element: el }).setLngLat(p.label).addTo(map), el };
        });
        updateLabels();
      })
      .catch(() => setNotice(tr("Upazila boundaries could not be loaded.", "উপজেলার সীমানা লোড করা যায়নি।")))
      .finally(() => setUpazilaLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, sel.district?.pcode, upazilasOf, updateLabels]);

  const selectPlace = useCallback(
    (p: Place, opts: { fly?: boolean; keepPoint?: boolean } = {}) => {
      const division = p.level === 1 ? p : p.division_pcode ? byPcode.get(p.division_pcode) : undefined;
      const district = p.level === 2 ? p : p.district_pcode ? byPcode.get(p.district_pcode) : undefined;
      const upazila = p.level === 3 ? p : undefined;
      setSel(p.level === 0 ? {} : { division, district, upazila });
      setSelStation(null);
      if (!opts.keepPoint) {
        setPoint(null);
        setPointResult(null);
      }
      setNotice(null);
      if (opts.fly !== false) fly(p.bbox, p.level === 0 ? 7.2 : p.level === 1 ? 8.6 : p.level === 2 ? 10.2 : 11.6);
    },
    [byPcode, fly]
  );

  selectRef.current = (p) => selectPlace(p);

  // Choosing a place, point, river or station opens the summary drawer on desktop so its details are in view.
  useEffect(() => {
    if (sel.division || sel.district || sel.upazila || point || selStation || selRiver) setDrawer((d) => (d === "layers" ? d : "summary"));
  }, [sel.division, sel.district, sel.upazila, point, selStation, selRiver]);

  const resetToBangladesh = useCallback(() => {
    setSel({});
    setSelStation(null);
    setSelRiver(null);
    setPoint(null);
    setPointResult(null);
    setNotice(null);
    fly(BANGLADESH_BBOX, 7.2);
  }, [fly]);

  const goBack = useCallback(() => {
    if (selStation) {
      setSelStation(null);
      return;
    }
    if (selRiver) {
      setSelRiver(null);
      return;
    }
    if (point) {
      setPoint(null);
      setPointResult(null);
      return;
    }
    if (sel.upazila && sel.district) return selectPlace(sel.district);
    if (sel.district && sel.division) return selectPlace(sel.division);
    resetToBangladesh();
  }, [point, sel, selStation, selRiver, selectPlace, resetToBangladesh]);

  // ---------- Point Check ----------
  const checkPoint = useCallback(
    async (pt: PointState, flyTo: boolean) => {
      const map = mapRef.current;
      setPoint(pt);
      setSelStation(null);
      setSheetOpen(true);
      setPointResult({ loading: true, check: null, place: null, failed: false });
      if (map) {
        if (!pointMarkerRef.current) {
          // "You are here": a person in a blue disc (the route's colour), a soft pulse and a name tag.
          const el = document.createElement("div");
          el.className = "rk-person-marker";
          el.style.cssText = "width:40px;height:40px;z-index:6;pointer-events:none;";
          const pulse = document.createElement("div");
          pulse.style.cssText = `position:absolute;inset:-12px;border-radius:9999px;background:${ROUTE_BLUE};opacity:.22;`;
          if (!prefersReducedMotion()) pulse.animate([{ transform: "scale(.55)", opacity: 0.45 }, { transform: "scale(1.35)", opacity: 0 }], { duration: 2000, iterations: Infinity, easing: "ease-out" });
          const disc = document.createElement("div");
          disc.style.cssText = `position:absolute;inset:0;border-radius:9999px;background:${ROUTE_BLUE};border:3px solid #fff;box-shadow:0 3px 10px rgba(11,71,161,.55);display:flex;align-items:center;justify-content:center;`;
          disc.innerHTML = SVG_PERSON;
          const tag = document.createElement("div");
          tag.className = "rk-person-tag";
          tag.style.cssText = `position:absolute;bottom:calc(100% + 6px);left:50%;transform:translateX(-50%);white-space:nowrap;padding:3px 8px;border-radius:9999px;background:${ROUTE_DARK};color:#fff;font:700 11.5px/1.2 var(--font-inter), var(--font-noto-bengali), sans-serif;box-shadow:0 2px 6px rgba(11,71,161,.4);`;
          el.append(pulse, disc, tag);
          pointMarkerRef.current = new maplibregl.Marker({ element: el, anchor: "center" });
        }
        pointMarkerRef.current.setLngLat([pt.lng, pt.lat]).addTo(map);
        // On phones the details sheet covers the lower part: keep the point in the visible part above it.
        const mobile = window.innerWidth < 1024;
        const h = map.getContainer().clientHeight;
        if (flyTo || mobile) map.easeTo({
          center: [pt.lng, pt.lat],
          zoom: flyTo ? Math.max(map.getZoom(), 10.5) : map.getZoom(),
          padding: mobile ? { top: 70, bottom: Math.round(h * 0.62), left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 },
          duration: prefersReducedMotion() ? 0 : 900,
        });
      }
      // Local lookup in the boundary files the map already loaded; the district's real flood record comes
      // from the static history file. No spot-level (~90 m cell) record in the demo.
      const place = await demoPlaceAt(pt.lng, pt.lat).catch(() => null);
      const h = place ? HISTORY.get(place.district.pcode) : undefined;
      const check: PointFloodCheck | null = place
        ? {
            district: { ...place.district, rank: h?.rank, events_observed: h?.events_observed, events_flooded: h?.events_flooded, max_flooded_share: h?.max_flooded_share ?? undefined },
            cell: null,
          }
        : null;
      setPointResult({ loading: false, check, place, failed: false });
      // Simulated shelters and routes exist only for the demo spots. A real point (GPS, tap, coordinates)
      // must never be sent to an invented place: it gets the mapped places from the backend instead.
      if (pt.source === "demo") {
        const districtsFc = await loadDistricts().catch(() => null);
        const set = buildShelterSet(pt, districtsFc, place?.district.pcode ?? null);
        setShelterSet(set);
        setSelShelter(set.bestId ?? set.shelters[0]?.id ?? null);
        // Phones: fold the details sheet down so the route is visible first (the sheet still opens on tap).
        if (set.shelters.length && window.innerWidth < 1024) setSheetOpen(false);
      } else {
        setShelterSet(null);
        setSelShelter(null);
      }
      if (pt.source === "gps") setGpsIssue(place ? null : "outside");
      // Keep the breadcrumb in step with where the point really is.
      const idx = live.current.index;
      const district = place?.district ? idx.get(place.district.pcode) : undefined;
      const upazila = place?.upazila_pcode ? idx.get(place.upazila_pcode) : undefined;
      if (district) {
        setSel({ division: district.division_pcode ? idx.get(district.division_pcode) : undefined, district, upazila });
      }
    },
    []
  );

  useEffect(() => {
    if (!point) pointMarkerRef.current?.remove();
  }, [point]);

  useEffect(() => {
    const tag = pointMarkerRef.current?.getElement().querySelector(".rk-person-tag");
    if (tag) tag.textContent = bn ? "আপনি এখানে" : "You are here";
  }, [bn, point]);

  // ---------- demo shelters: route line (draw-in + flowing dash), previous route, camera ----------
  const routeAnimRef = useRef(0);
  const prevShelterRef = useRef<{ set: ShelterSet | null; id: string | null }>({ set: null, id: null });
  const fittedRef = useRef("");
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const src = map.getSource("shelter-route") as maplibregl.GeoJSONSource;
    const prevSrc = map.getSource("shelter-route-prev") as maplibregl.GeoJSONSource;
    cancelAnimationFrame(routeAnimRef.current);
    const lineFc = (coords: [number, number][]): GeoJSON.FeatureCollection =>
      coords.length > 1 ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }] } : EMPTY_FC;
    const set = activeShelters;
    const chosen = set?.shelters.find((x) => x.id === selShelter);
    // The route shown before this one (same point) stays as a thin grey dashed line.
    const prev = prevShelterRef.current;
    const prevShelter = set && prev.set === set && prev.id && prev.id !== selShelter ? set.shelters.find((x) => x.id === prev.id) : undefined;
    prevSrc.setData(prevShelter ? lineFc(prevShelter.route) : EMPTY_FC);
    map.setPaintProperty("shelter-route-prev", "line-opacity", 0);
    if (prevShelter) requestAnimationFrame(() => map.getLayer("shelter-route-prev") && map.setPaintProperty("shelter-route-prev", "line-opacity", 0.75));
    prevShelterRef.current = { set, id: selShelter };
    if (!set || !chosen) {
      src.setData(EMPTY_FC);
      fittedRef.current = "";
      return;
    }
    // Fit the user and the chosen shelter (not the whole 10 km).
    const key = `${set.point.lng},${set.point.lat}|${chosen.id}`;
    if (fittedRef.current !== key) {
      fittedRef.current = key;
      // The route plus the shelters close around you (incl. the "closer by air, longer by road" one), not all 10 km.
      const near = set.shelters.filter((x) => x.air <= Math.max(2.3, chosen.air * 1.2)).map((x) => [x.lng, x.lat] as [number, number]);
      const xs = [...chosen.route, ...near].map((c) => c[0]);
      const ys = [...chosen.route, ...near].map((c) => c[1]);
      const mobile = window.innerWidth < 1024;
      // The point check's first easeTo leaves a persistent padding (phones: 62 % at the bottom); clear it so
      // only the padding below applies.
      map.stop();
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
      map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], {
        padding: mobile ? { top: 250, bottom: 170, left: 70, right: 80 } : { top: 170, bottom: 160, left: 340, right: 120 },
        maxZoom: 15,
        duration: prefersReducedMotion() ? 0 : 1200,
        essential: true,
      });
    }
    const coords = chosen.route;
    if (prefersReducedMotion()) {
      src.setData(lineFc(coords));
      map.setPaintProperty("shelter-route-flow", "line-dasharray", [2, 2]);
      return;
    }
    // Draw the line in over ~0.8 s, then let a dash flow slowly along it.
    const cum = [0];
    for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]));
    const total = cum[cum.length - 1] || 1;
    const partial = (t: number): [number, number][] => {
      const target = total * t;
      const out: [number, number][] = [coords[0]];
      for (let i = 1; i < coords.length; i++) {
        if (cum[i] <= target) {
          out.push(coords[i]);
          continue;
        }
        const k = (target - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
        out.push([coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * k, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * k]);
        break;
      }
      return out;
    };
    const t0 = performance.now();
    let drawn = false;
    let lastStep = -1;
    const frame = (now: number) => {
      const el = now - t0;
      if (el < 800) {
        const k = el / 800;
        src.setData(lineFc(partial(1 - (1 - k) ** 3)));
      } else {
        if (!drawn) {
          drawn = true;
          src.setData(lineFc(coords));
        }
        const step = Math.floor((el - 800) / 90) % FLOW_DASH.length;
        if (step !== lastStep && map.getLayer("shelter-route-flow")) {
          lastStep = step;
          map.setPaintProperty("shelter-route-flow", "line-dasharray", FLOW_DASH[step]);
        }
      }
      routeAnimRef.current = requestAnimationFrame(frame);
    };
    routeAnimRef.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(routeAnimRef.current);
  }, [ready, activeShelters, selShelter]);

  // ---------- demo shelters: shelter pins + labels (HTML, like the other map labels) ----------
  const shelterMarkersRef = useRef<maplibregl.Marker[]>([]);
  const shelterElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const openShelterRef = useRef<((id: string) => void) | null>(null);
  const [hoverShelter, setHoverShelter] = useState<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    shelterMarkersRef.current.forEach((m) => m.remove());
    shelterMarkersRef.current = [];
    if (!ready || !map || !activeShelters) return;
    const B = bn;
    const num = (v: string | number) => (B ? toBnNum(String(v)) : String(v));
    const kmTxt = (km: number) => `${num(km.toFixed(1))} ${B ? "কিমি" : "km"}`;
    const minTxt = (km: number) => `${num(walkMinutes(km))} ${B ? "মিনিট" : "min"}`;
    const font = "var(--font-inter), var(--font-noto-bengali), sans-serif";
    const chosenId = selShelter;
    // Chosen shelter last, so it is drawn on top.
    const ordered = [...activeShelters.shelters].sort((a, b) => (a.id === chosenId ? 1 : 0) - (b.id === chosenId ? 1 : 0) || b.rank - a.rank);
    shelterElsRef.current = new Map();
    const popup = new maplibregl.Popup({ offset: 30, closeButton: true, maxWidth: "240px" });
    const openPopup = (sh: Shelter) => {
      const name = B ? sh.bn : sh.en;
      const status = B ? SHELTER_STATUS[sh.status].bn : SHELTER_STATUS[sh.status].en;
      const box = document.createElement("div");
      box.style.cssText = `font-family:${font};color:#173D32;`;
      box.innerHTML = `<div style="font:700 13.5px/1.3 ${font};">${esc(name)}</div>
        <div style="margin-top:3px;font:600 12.5px/1.3 ${font};color:#56645D;">${kmTxt(sh.routeKm)} · ~${minTxt(sh.routeKm)} ${B ? "হেঁটে" : "walk"} · ${esc(status)}</div>`;
      const go = document.createElement("button");
      go.type = "button";
      go.textContent = B ? "পথ দেখান" : "Show route";
      go.style.cssText = `margin-top:8px;width:100%;min-height:36px;border-radius:8px;background:${ROUTE_BLUE};color:#fff;font:700 13px/1 ${font};border:0;cursor:pointer;`;
      go.addEventListener("click", () => {
        popup.remove();
        setSelShelter(sh.id);
      });
      box.appendChild(go);
      popup.setLngLat([sh.lng, sh.lat]).setDOMContent(box).addTo(map);
    };
    openShelterRef.current = (id: string) => {
      const sh = activeShelters.shelters.find((x) => x.id === id);
      if (!sh) return;
      map.flyTo({ center: [sh.lng, sh.lat], zoom: Math.max(map.getZoom(), 13), duration: prefersReducedMotion() ? 0 : 700 });
      openPopup(sh);
    };
    for (const sh of ordered) {
      const chosen = sh.id === chosenId;
      const full = sh.status === "full";
      const best = sh.id === activeShelters.bestId;
      const scale = best ? 1.3 : 1;
      const w = Math.round(24 * scale);
      const h = Math.round(32 * scale);
      const name = B ? sh.bn : sh.en;

      // Red teardrop pin, tip on the shelter; the nearest one is larger, on top, with a soft pulse ring.
      const el = document.createElement("div");
      el.className = "rk-shelter-marker";
      el.setAttribute("role", "button");
      el.tabIndex = 0;
      el.title = name;
      el.style.cssText = `width:${w}px;height:${h}px;cursor:pointer;z-index:${best ? 6 : chosen ? 5 : full ? 1 : 3};${full ? "opacity:.55;" : ""}`;
      if (best) {
        const ring = document.createElement("div");
        ring.setAttribute("aria-hidden", "true");
        ring.style.cssText = `position:absolute;left:50%;bottom:-${Math.round(w / 2)}px;width:${w}px;height:${w}px;margin-left:-${Math.round(w / 2)}px;border-radius:50%;background:rgba(179,57,45,.35);pointer-events:none;`;
        if (!prefersReducedMotion()) ring.animate([{ transform: "scale(.4)", opacity: 0.6 }, { transform: "scale(1.8)", opacity: 0 }], { duration: 1800, iterations: Infinity, easing: "ease-out" });
        else ring.style.display = "none";
        el.appendChild(ring);
      }
      const pin = document.createElement("div");
      pin.setAttribute("aria-hidden", "true");
      // Scale the inner pin on hover: MapLibre positions the marker element itself with `transform`.
      pin.style.cssText = "position:absolute;inset:0;filter:drop-shadow(0 2px 3px rgba(23,61,50,.45));transition:transform .15s;transform-origin:50% 100%;";
      pin.innerHTML = SVG_PIN(w, h);
      el.appendChild(pin);
      el.addEventListener("mouseenter", () => setHoverShelter(sh.id));
      el.addEventListener("mouseleave", () => setHoverShelter(null));
      shelterElsRef.current.set(sh.id, pin);

      // Label: the chosen shelter gets a card (name, distance, time); the others a small distance tag.
      const tag = document.createElement("div");
      tag.className = "rk-shelter-tag";
      tag.style.cssText = `position:absolute;left:calc(100% + 8px);top:${Math.round(h / 3)}px;transform:translateY(-50%);pointer-events:none;font-family:${font};`;
      const narrow = map.getContainer().clientWidth < 640;
      if (chosen && narrow) {
        // Phones: the route card at the top already names the shelter, so a small blue side tag is enough.
        tag.textContent = `${best ? (B ? "নিকটতম" : "Nearest") : (B ? "বেছে নেওয়া" : "Chosen")} · ${kmTxt(sh.routeKm)}`;
        tag.style.cssText += `white-space:nowrap;padding:3px 9px;border-radius:9999px;background:${ROUTE_BLUE};border:2px solid #fff;box-shadow:0 2px 8px rgba(11,71,161,.4);color:#fff;font-weight:800;font-size:12px;line-height:1.25;`;
      } else if (chosen) {
        // Above the pin (centred), compact: the route label and the map card carry distance and time too.
        tag.className = "rk-shelter-tag-top";
        tag.style.cssText = `position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%);pointer-events:none;font-family:${font};`;
        tag.innerHTML = `<div style="max-width:190px;width:max-content;padding:5px 9px;border-radius:10px;background:#fff;border:2px solid ${ROUTE_BLUE};box-shadow:0 4px 12px rgba(11,71,161,.28);text-align:center;">
          <div style="font:800 9.5px/1.2 ${font};letter-spacing:.06em;text-transform:uppercase;color:${ROUTE_BLUE};">${best ? (B ? "নিকটতম আশ্রয়কেন্দ্র" : "Nearest shelter") : (B ? "বেছে নেওয়া আশ্রয়কেন্দ্র" : "Chosen shelter")}</div>
          <div style="margin-top:1px;font:700 12.5px/1.25 ${font};color:#173D32;">${esc(name)}</div>
        </div>`;
      } else {
        tag.textContent = full ? `${B ? "পূর্ণ" : "Full"} · ${kmTxt(sh.routeKm)}` : kmTxt(sh.routeKm);
        tag.style.cssText += `white-space:nowrap;padding:2px 7px;border-radius:9999px;background:rgba(255,255,255,.96);border:1px solid ${full ? "#C9C5BA" : "#B3392D"};box-shadow:0 1px 4px rgba(23,61,50,.2);color:${full ? "#7A766C" : "#173D32"};font-weight:700;font-size:11px;line-height:1.3;`;
      }
      el.appendChild(tag);

      const choose = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
        openPopup(sh);
      };
      el.addEventListener("click", choose);
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") choose(ev);
      });
      const marker = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([sh.lng, sh.lat]).addTo(map);
      el.setAttribute("aria-label", `${name}, ${kmTxt(sh.routeKm)}, ${minTxt(sh.routeKm)} ${B ? "হেঁটে" : "walk"}`); // MapLibre sets a generic label
      shelterMarkersRef.current.push(marker);
    }
    // Labels go on the side of the pin facing the middle of the map, so they are never cut off at an edge.
    const placeTags = () => {
      const w = map.getContainer().clientWidth;
      for (const m of shelterMarkersRef.current) {
        const x = map.project(m.getLngLat()).x;
        const top = m.getElement().querySelector<HTMLElement>(".rk-shelter-tag-top");
        if (top) {
          // Centred above the pin, but slid inwards near the left or right edge.
          const shift = x < 110 ? "-18%" : x > w - 110 ? "-82%" : "-50%";
          top.style.transform = `translateX(${shift})`;
        }
        const tag = m.getElement().querySelector<HTMLElement>(".rk-shelter-tag");
        if (!tag) continue;
        const right = x > w * 0.62;
        tag.style.left = right ? "auto" : "calc(100% + 8px)";
        tag.style.right = right ? "calc(100% + 8px)" : "auto";
      }
    };
    // Walking time on the middle of the chosen route (hidden when it would sit on top of a pin).
    const chosen = activeShelters.shelters.find((x) => x.id === chosenId);
    let midMarker: maplibregl.Marker | null = null;
    const placeMid = () => {
      if (!midMarker || !chosen) return;
      const m = map.project(midMarker.getLngLat());
      const ends = [map.project([chosen.lng, chosen.lat]), map.project([activeShelters.point.lng, activeShelters.point.lat])];
      const crowded = ends.some((e) => Math.abs(e.x - m.x) < 85 && Math.abs(e.y - m.y) < 48);
      midMarker.getElement().style.visibility = crowded ? "hidden" : "visible";
    };
    if (chosen && chosen.route.length > 1) {
      const mid = chosen.route[Math.floor(chosen.route.length / 2)];
      const el = document.createElement("div");
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = `${SVG_WALK}<span>${kmTxt(chosen.routeKm)} · ~${minTxt(chosen.routeKm)}</span>`;
      el.style.cssText = `pointer-events:none;display:flex;align-items:center;gap:4px;white-space:nowrap;padding:4px 10px 4px 8px;border-radius:9999px;background:${ROUTE_BLUE};color:#fff;font:700 12.5px/1.2 ${font};box-shadow:0 2px 8px rgba(11,71,161,.45);border:2px solid #fff;z-index:4;`;
      midMarker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(mid).addTo(map);
      shelterMarkersRef.current.push(midMarker);
    }
    placeTags();
    placeMid();
    map.on("moveend", placeTags);
    map.on("zoom", placeMid);
    return () => {
      map.off("moveend", placeTags);
      map.off("zoom", placeMid);
      popup.remove();
      openShelterRef.current = null;
      shelterElsRef.current = new Map();
      shelterMarkersRef.current.forEach((m) => m.remove());
      shelterMarkersRef.current = [];
    };
  }, [ready, activeShelters, selShelter, bn]);

  // Hovering a list row or a pin lifts the pin.
  useEffect(() => {
    shelterElsRef.current.forEach((el, id) => {
      el.style.transform = id === hoverShelter ? "scale(1.18)" : "";
    });
  }, [hoverShelter]);

  // ---------- pointer interaction (registered once) ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    popupRef.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "rk-map-tip", offset: 14, maxWidth: "260px" });

    const pick = (e: maplibregl.MapMouseEvent): MapGeoJSONFeature | undefined => {
      const box: [maplibregl.PointLike, maplibregl.PointLike] = [[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]];
      const st = live.current.showStations ? map.queryRenderedFeatures(box, { layers: ["station-circle"] })[0] : undefined;
      if (st) return st;
      const fac = map.getLayoutProperty("facilities", "visibility") !== "none" ? map.queryRenderedFeatures(box, { layers: ["facilities"] })[0] : undefined;
      if (fac) return fac;
      const fs = map.queryRenderedFeatures(e.point, { layers: ["upazila-fill", "district-fill"] });
      return fs.find((f) => f.layer.id === "upazila-fill") ?? fs.find((f) => f.layer.id === "district-fill");
    };
    const setHover = (next: { source: string; id: string } | null) => {
      const cur = hoverRef.current;
      if (cur && (!next || cur.id !== next.id || cur.source !== next.source)) map.setFeatureState({ source: cur.source, id: cur.id }, { hover: false });
      if (next && (!cur || cur.id !== next.id || cur.source !== next.source)) map.setFeatureState({ source: next.source, id: next.id }, { hover: true });
      hoverRef.current = next;
    };

    let frame = 0;
    const onMove = (e: maplibregl.MapMouseEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if ((e.originalEvent?.target as Element | null)?.closest?.(".rk-shelter-marker")) {
          setHover(null);
          popupRef.current?.remove();
          return;
        }
        const f = pick(e);
        if (!f) {
          setHover(null);
          popupRef.current?.remove();
          map.getCanvas().style.cursor = "";
          return;
        }
        const source = f.layer.id === "station-circle" ? "stations" : f.layer.id === "facilities" ? "facilities" : f.layer.id === "upazila-fill" ? "upazilas" : "districts";
        const id = String(f.id);
        const changed = !hoverRef.current || hoverRef.current.id !== id;
        setHover({ source, id });
        map.getCanvas().style.cursor = "pointer";
        const { layer: L, data: D, bn: B, index: I, stations: S } = live.current;
        if (changed && source === "facilities") {
          const pr = f.properties as any;
          const rec =
            pr.flag === "observed"
              ? B ? "আগে স্যাটেলাইটে এখানে বন্যার পানি দেখা গেছে" : "Flood water seen here before (satellite record)"
              : pr.flag === "hazard"
                ? B ? "মডেলের ১০০ বছরের বন্যা এলাকায়" : "Inside the modelled 100-year flood zone"
                : B ? "এখানে বন্যার কোনো রেকর্ড নেই" : "No flood record at this spot";
          popupRef.current!.setHTML(`<strong>${esc(pr.name)} <span>${esc(pr.type)}</span></strong><em>${esc(rec)}</em>`);
        } else if (changed && source === "stations") {
          const st = S?.find((x) => x.id === id);
          const status = st ? STATION_STATUS[st.status] : null;
          popupRef.current!.setHTML(
            `<strong>${esc(st?.name ?? id)} <span>${B ? "নদী-প্রবাহ স্টেশন" : "River-flow station"}</span></strong><em>${B ? "প্রবাহ" : "Flow"}: ${esc(status ? (B ? status.bn : status.en) : "—")}</em>`
          );
        } else if (changed) {
          const props = f.properties as any;
          const districtCode = source === "upazilas" ? props.district_pcode : id;
          const value = L.value(districtCode, D, B);
          const title = source === "upazilas" ? `${esc(placeName({ level: 3, pcode: id, name: props.name }, B))} <span>${B ? "উপজেলা" : "Upazila"}</span>` : `${esc(placeName(I.get(id) ?? { level: 2, pcode: id, name: props.name }, B))} <span>${esc(B ? "জেলা" : "District")}</span>`;
          const sw = `<i style="display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px;background:${classColor(L, value.cls)};border:1px ${isNodata(L, value.cls) ? "dashed #6F7F73" : "solid rgba(0,0,0,.15)"}"></i>`;
          popupRef.current!.setHTML(`<strong>${title}</strong><em>${sw}${esc(B ? L.short.bn : L.short.en)}${source === "upazilas" ? (B ? " (জেলা)" : " (district)") : ""}: ${esc(B ? value.text.bn : value.text.en)}</em>`);
        }
        popupRef.current!.setLngLat(e.lngLat).addTo(map);
      });
    };
    const onLeave = () => {
      setHover(null);
      popupRef.current?.remove();
    };
    const onClick = (e: maplibregl.MapMouseEvent) => {
      // Shelter markers handle their own clicks (select that shelter); never treat them as a map click.
      if ((e.originalEvent?.target as Element | null)?.closest?.(".rk-shelter-marker")) return;
      const f = pick(e);
      const { sel: s, index: I, bn: B } = live.current;
      if (pickingRef.current && f) {
        setPicking(false);
        checkPoint({ lng: e.lngLat.lng, lat: e.lngLat.lat, source: "map" }, true);
        return;
      }
      if (!f) {
        setNotice(B ? "রক্ষা শুধু বাংলাদেশের তথ্য দেখায়।" : "Rokkha shows Bangladesh only. Choose a place inside the country.");
        return;
      }
      popupRef.current?.remove();
      const props = f.properties as any;
      if (f.layer.id === "station-circle") {
        openStation(String(f.id));
        return;
      }
      if (f.layer.id === "facilities") {
        // A facility: check its exact spot.
        const [lng, lat] = (f.geometry as any).coordinates;
        checkPoint({ lng, lat, source: "map" }, false);
        return;
      }
      if (f.layer.id === "upazila-fill") {
        const u = I.get(String(f.id));
        if (u && s.upazila?.pcode !== u.pcode) {
          // First click inside a district opens the upazila; every click checks the exact spot.
          setSel({ division: s.division, district: s.district, upazila: u });
          if (!s.upazila) fly(u.bbox, 11.6);
        }
        checkPoint({ lng: e.lngLat.lng, lat: e.lngLat.lat, source: "map" }, false);
        return;
      }
      const d = I.get(props.pcode);
      if (d) selectPlace(d);
      setSelRiver(null);
    };

    map.on("mousemove", onMove);
    map.on("mouseout", onLeave);
    map.on("click", onClick);
    return () => {
      map.off("mousemove", onMove);
      map.off("mouseout", onLeave);
      map.off("click", onClick);
      popupRef.current?.remove();
    };
  }, [ready, selectPlace, checkPoint, fly, openStation]);

  // ---------- search ----------
  type RiverItem = NonNullable<typeof rivers>[number];
  type Result = { type: "place"; p: Place } | { type: "station"; s: Station } | { type: "river"; r: RiverItem };
  const results: Result[] = useMemo(() => {
    const places: Result[] = index ? searchPlaces(index, query).map((p) => ({ type: "place" as const, p })) : [];
    const q = query.trim().toLowerCase();
    const sts: Result[] =
      q.length >= 2 && stations
        ? stations.filter((st) => st.name.toLowerCase().includes(q) || (st.river || "").toLowerCase().startsWith(q)).map((st) => ({ type: "station" as const, s: st }))
        : [];
    const rvs: Result[] =
      q.length >= 2 && rivers
        ? rivers
          .filter((r) => (r.en || "").toLowerCase().startsWith(q) || (r.bn || "").startsWith(query.trim()))
          .sort((a, b) => a.rank - b.rank)
          .map((r) => ({ type: "river" as const, r }))
        : [];
    return [...places.slice(0, 6), ...sts.slice(0, 2), ...rvs.slice(0, 3)];
  }, [index, query, stations, rivers]);
  const resultKey = (r: Result) => (r.type === "place" ? r.p.pcode : r.type === "station" ? `st-${r.s.id}` : `rv-${r.r.key}`);
  const chooseResult = (r: Result) => {
    setQuery("");
    setSearchOpen(false);
    if (r.type === "place") selectPlace(r.p);
    else if (r.type === "station") openStation(r.s.id);
    else {
      setSelRiver(r.r.key);
      setShowRivers(true);
      setSelStation(null);
      setSheetOpen(true);
      fly(r.r.bbox, 9.5);
    }
  };

  const locateMe = async () => {
    setLocating(true);
    setNotice(null);
    try {
      const [lng, lat] = await readGpsPosition(bn);
      checkPoint({ lng, lat, source: "gps" }, true);
    } catch (e) {
      setNotice((e as Error).message);
      setGpsIssue((e as Error).message || "unavailable");
    } finally {
      setLocating(false);
    }
  };

  /** A demo chip: check the curated spot's anchor, which runs the whole Point Check + shelter flow. */
  const tryDemoSpot = (spot: DemoSpot) => {
    setPicking(false);
    setGpsIssue(null);
    setNotice(null);
    checkPoint({ lng: spot.anchor[0], lat: spot.anchor[1], source: "demo" }, true);
  };

  const submitCoords = (e: React.FormEvent) => {
    e.preventDefault();
    const m = coordText.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return setCoordError(tr("Write latitude, longitude — for example 24.85, 91.14", "অক্ষাংশ, দ্রাঘিমাংশ লিখুন — যেমন 24.85, 91.14"));
    const lat = +m[1];
    const lng = +m[2];
    const [w, s, ea, no] = BANGLADESH_BBOX;
    if (lat < s || lat > no || lng < w || lng > ea) return setCoordError(tr("That point is outside Bangladesh.", "এই বিন্দু বাংলাদেশের বাইরে।"));
    setCoordError(null);
    checkPoint({ lng, lat, source: "coords" }, true);
  };

  // ---------- derived panel content ----------
  const current: Place | undefined = sel.upazila ?? sel.district ?? sel.division;
  const crumbs: Place[] = [byPcode.get("BD"), sel.division, sel.district, sel.upazila].filter(Boolean) as Place[];
  const valueOf = (pcode: string) => layer.value(pcode, data, bn);
  const counts = useMemo(() => {
    if (!index) return [];
    const scope = index.filter((p) => p.level === 2 && (!sel.division || p.division_pcode === sel.division.pcode));
    return layer.classes
      .map((c) => ({ c, count: scope.filter((p) => layer.value(p.pcode, data, bn).cls === c.id).length }))
      .filter((x) => x.count > 0);
  }, [index, layer, data, bn, sel.division]);
  const formatIssued = (iso?: string) =>
    iso ? n(new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })) : null;
  const dateLabel = n(new Date(`${day}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }));
  const shortDay = (iso: string) => n(new Date(`${iso}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }));
  const offsetLabel = (o: number) => (o === 0 ? tr("Today", "আজ") : o > 0 ? `+${n(o)}` : `−${n(-o)}`);
  // Status and freshness of the risk picture, shown on the day strip, legend and district card.
  const dataStatus = dataStatusOf(week)!;
  const dataStatusPill = () => (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE[dataStatus]}`}
      title={bn ? STATUS[dataStatus].whyBn : STATUS[dataStatus].whyEn}
    >
      {bn ? STATUS[dataStatus].bn : STATUS[dataStatus].en}
    </span>
  );
  const dataThrough = dayData.predictions.find((p) => p.status === "predicted" && p.data_through)?.data_through ?? null;
  const freshness = freshnessText(week, dataThrough, bn);
  const scopeNote = scopeNoteText(bn);
  const forecastDays = scenario.days.filter((d) => d.offset > 0).length;
  const levelName = (lev: Level) => (bn ? LEVELS[lev].bn : LEVELS[lev].en);
  const districtName = (pcode: string) => {
    const p = byPcode.get(pcode);
    if (p) return placeName(p, bn);
    const d = DISTRICTS.find((x) => x.pcode === pcode);
    return d ? placeName({ level: 2, pcode, name: d.name }, bn) : pcode;
  };
  /** "District, Division" in the current language (the demo's place name for a checked point). */
  const pointLabel = (place: DemoPlace | null | undefined) =>
    place ? `${placeName({ level: 2, pcode: place.district.pcode, name: place.district.name }, bn)}, ${placeName({ level: 1, pcode: "", name: place.district.division }, bn)}` : null;
  const chanceText = (p: number | undefined) => (p == null ? "—" : p > 0.95 ? tr(">95%", ">৯৫%") : `${n(Math.round(p * 100))}%`);
  /** Level name always written out next to its colour, never colour alone. */
  const levelBadge = (lev: Level, extra = "") => (
    <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${extra}`} style={{ background: LEVELS[lev].color, color: LEVELS[lev].on }}>
      {levelName(lev)}
    </span>
  );
  const isForecastDay = day > today;
  const kindBadge = (kind: keyof typeof KIND_LABEL) => (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold font-mono uppercase tracking-wide ${kind === "forecast" ? "bg-rk-warning-soft text-rk-warning" : kind === "observed" ? "bg-rk-info-soft text-rk-info" : kind === "historical" || kind === "modelled" ? "bg-rk-secondary text-rk-clay-text" : "bg-rk-brand-soft text-rk-brand-strong"
        }`}
    >
      {bn ? KIND_LABEL[kind].bn : KIND_LABEL[kind].en}
    </span>
  );

  // Where each layer's numbers come from right now. Simulated or saved data is never called live.
  const statusOf = (L: typeof layer): { en: string; bn: string; tone: string } => {
    if (L.id === "situation") return { en: "Real data from the server", bn: "সার্ভারের প্রকৃত তথ্য", tone: "bg-rk-success-soft text-rk-success" };
    if (L.id === "history" || L.id === "hazard") return { en: "Fixed record", bn: "স্থায়ী রেকর্ড", tone: "bg-rk-secondary text-rk-clay-text" };
    if (L.id === "observed" && isForecastDay) return { en: "No pass yet for this day", bn: "এই দিনের ছবি এখনো নেই", tone: "bg-rk-secondary text-rk-muted" };
    if (L.id === "observed" || L.id === "rainfc") {
      const rows = L.id === "observed" ? satellite : rainForecast;
      if (rows === null) return { en: "Loading…", bn: "লোড হচ্ছে…", tone: "bg-rk-secondary text-rk-muted" };
      if (rows.size === 0) return { en: "Not available", bn: "পাওয়া যাচ্ছে না", tone: "border border-dashed border-rk-muted text-rk-muted" };
      if (L.id === "observed" && sampleParts.includes("satellite")) return { ...STATUS.saved, tone: STATUS_TONE.saved };
      return { en: "Real data from the server", bn: "সার্ভারের প্রকৃত তথ্য", tone: "bg-rk-success-soft text-rk-success" };
    }
    if (week.saved) return { ...STATUS.saved, tone: STATUS_TONE.saved };
    if (week.simulated) return { ...STATUS.simulated, tone: STATUS_TONE.simulated };
    return { ...STATUS.model, tone: STATUS_TONE.model };
  };
  const statusBadge = (L: typeof layer) => {
    const st = statusOf(L);
    return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.tone}`}>{bn ? st.bn : st.en}</span>;
  };

  const Legend = ({ compact = false }: { compact?: boolean }) => layerId === "forecast" ? (
    <div>
      <div className="mb-2">{dataStatusPill()}</div>
      <p className="text-[13px] font-bold text-rk-forest flex items-center gap-1.5">
        <Info className="w-3.5 h-3.5 text-rk-forest shrink-0" aria-hidden="true" />
        {tr("Risk levels guide", "ঝুঁকির মাত্রা নির্দেশিকা")}
      </p>
      <ul className="mt-2 space-y-1 text-[12px]">
        <li className="flex items-center justify-between rounded-lg px-2 py-1">
          <span className="inline-flex items-center gap-2 font-medium text-rk-forest">
            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: LEVELS[0].color }} aria-hidden="true" />
            {levelName(0)}
          </span>
          <span className="font-mono text-[11px] text-rk-muted">&lt; 18%</span>
        </li>
        <li className="flex items-center justify-between rounded-lg bg-[#FEF7E6] px-2 py-1">
          <span className="inline-flex items-center gap-2 font-semibold text-[#9A6300]">
            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: LEVELS[1].color }} aria-hidden="true" />
            {levelName(1)}
          </span>
          <span className="font-mono text-[11px] text-[#9A6300]">18% - 38%</span>
        </li>
        <li className="flex items-center justify-between rounded-lg bg-[#FEF2F2] px-2 py-1">
          <span className="inline-flex items-center gap-2 font-semibold text-[#B91C1C]">
            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: LEVELS[2].color }} aria-hidden="true" />
            {levelName(2)}
          </span>
          <span className="font-mono text-[11px] text-[#B91C1C]">&gt; 38%</span>
        </li>
        <li className="flex items-center justify-between rounded-lg px-2 py-1">
          <span className="inline-flex items-center gap-2 font-medium text-rk-muted">
            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: NOT_COVERED_COLOR }} aria-hidden="true" />
            {tr("No data", "তথ্য নেই")}
          </span>
          <span className="font-mono text-[11px] text-rk-muted">—</span>
        </li>
      </ul>
      <p className="mt-2 text-[11px] leading-snug text-rk-muted">{scopeNote}</p>
    </div>
  ) : (
    <div>
      <p className="text-[13px] font-bold text-rk-forest">{bn ? layer.label.bn : layer.label.en}</p>
      <ul className={`mt-2 ${compact ? "grid grid-cols-2 gap-x-3 gap-y-1" : "space-y-1"}`}>
        {layer.classes.map((c) => (
          <li key={c.id} className="flex items-center gap-2 text-[13px] text-rk-ink leading-tight">
            <span aria-hidden="true" className={`h-3.5 w-5 shrink-0 rounded-sm border ${c.nodata ? "border-dashed border-rk-muted" : "border-black/10"}`} style={{ background: c.color }} />
            {bn ? c.label.bn : c.label.en}
          </li>
        ))}
      </ul>
    </div>
  );

  // Safety status card shown in the map legend overlay
  const LegendSafetyCard = () => {
    // Determine target location: point check, or selected district
    const activePointCode = point && pointResult && !pointResult.loading && !pointResult.failed
      ? (pointResult.place?.district?.pcode ?? pointResult.check?.district?.pcode)
      : null;
    const districtCode = activePointCode || sel.district?.pcode;
    const locationName = point && pointResult?.place
      ? pointLabel(pointResult.place)
      : sel.district
        ? placeName(sel.district, bn)
        : null;

    if (point && pointResult?.loading) {
      return (
        <div className="flex items-center gap-2.5 rounded-xl bg-rk-secondary p-3">
          <Loader2 className="w-5 h-5 shrink-0 text-rk-brand animate-spin" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-rk-forest">{tr("Checking this spot…", "যাচাই হচ্ছে…")}</p>
          </div>
        </div>
      );
    }

    if (districtCode) {
      const lev = levels.get(districtCode);
      const prob = dayData.prob.get(districtCode);
      if (lev == null) {
        return (
          <div className="rounded-xl bg-rk-secondary/80 p-3">
            <p className="text-[14px] font-bold text-rk-forest">{tr("Not covered by the forecast", "পূর্বাভাসের আওতার বাইরে")}</p>
            <p className="text-[12px] text-rk-muted mt-0.5 leading-snug">{tr("This district is outside the forecast model's coverage. No signal is not the same as no risk.", "এই জেলা পূর্বাভাস মডেলের আওতার বাইরে। সংকেত নেই মানে ঝুঁকি নেই, তা নয়।")}</p>
            {locationName && (
              <p className="mt-2 text-[11px] font-medium text-rk-muted flex items-center gap-1 truncate">
                <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" /> {locationName}
              </p>
            )}
          </div>
        );
      }
      const L = LEVELS[lev];
      const title = [tr("Low risk", "কম ঝুঁকি"), tr("Get ready", "প্রস্তুত থাকুন"), tr("Danger", "বিপদ")][lev];
      const advice = [
        tr("Low chance of flooding on this day. Low risk is not no risk: keep an eye on the water.", "এই দিনে বন্যার সম্ভাবনা কম। কম ঝুঁকি মানে ঝুঁকি নেই, তা নয়: পানির দিকে নজর রাখুন।"),
        tr("Get prepared: pack essentials, keep your phone charged and watch the water.", "প্রস্তুতি নিন: দরকারি জিনিস গুছিয়ে রাখুন, ফোনে চার্জ রাখুন, পানির দিকে নজর রাখুন।"),
        tr("Be ready to move to a shelter. Follow local official advice. In danger call 999.", "আশ্রয়কেন্দ্রে যাওয়ার জন্য প্রস্তুত থাকুন। স্থানীয় সরকারি নির্দেশনা মানুন। বিপদে ৯৯৯ নম্বরে কল করুন।"),
      ][lev];
      const Icon = lev >= 2 ? AlertTriangle : lev === 1 ? ShieldAlert : CheckCircle2;
      return (
        <div className="rounded-xl border p-3 transition-colors duration-500 motion-reduce:transition-none" style={{ background: L.soft, borderColor: L.color }}>
          <div className="flex items-start gap-2.5">
            <Icon className="w-5 h-5 shrink-0 mt-0.5" style={{ color: L.color }} aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <p className="text-[14px] font-bold" style={{ color: L.ink }}>{title}</p>
                {levelBadge(lev)}
              </div>
              {scenario.simulated ? (
                // A simulated level is never advice: say so and point to the real check for the same district.
                <div data-testid="map-safety-simulated">
                  <p className="text-[12px] mt-1 leading-snug" style={{ color: L.ink }}>
                    {tr(`Simulated scenario, ${dateLabel}: this level is part of the demonstration week, not a real warning for this district.`, `সিমুলেটেড পরিস্থিতি, ${dateLabel}: এই স্তর প্রদর্শনের সপ্তাহের অংশ, এই জেলার জন্য আসল সতর্কতা নয়।`)}
                  </p>
                  <a href={`/safety?district=${districtCode}`} className="mt-1.5 inline-flex min-h-[24px] items-center text-[12px] font-bold underline" style={{ color: L.ink }}>
                    {tr("Check real information for this district", "এই জেলার আসল তথ্য যাচাই করুন")}
                  </a>
                </div>
              ) : (
                <p className="text-[12px] mt-1 leading-snug" style={{ color: L.ink }}>
                  {tr(`Chance a satellite pass sees unusual flooding in this district: ${chanceText(prob)} on ${dateLabel}.`, `${dateLabel}: এই জেলায় স্যাটেলাইটে অস্বাভাবিক বন্যা দেখা যাওয়ার সম্ভাবনা ${chanceText(prob)}।`)} {advice}
                </p>
              )}
              {locationName && (
                <p className="mt-2 text-[11px] font-medium flex items-center gap-1 truncate" style={{ color: L.ink }}>
                  <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" /> {locationName}
                </p>
              )}
            </div>
          </div>
        </div>
      );
    }

    // No point checked — prompt the user
    return (
      <div className="rounded-2xl border border-rk-line bg-white/95 p-3.5 shadow-[var(--rk-shadow-float)] backdrop-blur">
        <div className="flex items-start gap-2.5">
          <div className="h-8 w-8 shrink-0 rounded-xl bg-[#EAF7EF] text-[#165B43] inline-flex items-center justify-center">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[13.5px] font-bold text-rk-forest leading-tight">{scenario.simulated ? tr("Your area in this scenario", "এই পরিস্থিতিতে আপনার এলাকা") : tr("Is your area safe?", "আপনার এলাকা কি নিরাপদ?")}</p>
            <p className="text-[11.5px] text-rk-muted mt-0.5 leading-snug">{scenario.simulated ? tr("Tap a spot to see its simulated level. For real information use Check your safety.", "সিমুলেটেড স্তর দেখতে একটি জায়গায় চাপুন। আসল তথ্যের জন্য “আপনার এলাকার ঝুঁকি দেখুন” ব্যবহার করুন।") : tr("Tap any spot on the map to check flood risk in that area.", "মানচিত্রে যেকোনো জায়গায় চাপুন বা আপনার অবস্থান যাচাই করুন।")}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={locateMe}
          disabled={locating}
          className="mt-3 w-full h-9 px-3 rounded-xl bg-[#165B43] text-white text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#114835] transition-colors shadow-sm"
        >
          {locating ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />}
          {tr("Check my location", "আমার অবস্থান যাচাই করুন")}
        </button>
      </div>
    );
  };

  const FACT_GROUPS: { title: { en: string; bn: string }; ids: LayerId[] }[] = [
    { title: { en: "Conditions now", bn: "এখনকার অবস্থা" }, ids: ["observed"] },
    { title: { en: "Forecast", bn: "পূর্বাভাস" }, ids: ["forecast"] },
    { title: { en: "Rain and rivers", bn: "বৃষ্টি ও নদী" }, ids: ["rain", "rainfc", "river"] },
    { title: { en: "Background", bn: "পটভূমি" }, ids: ["history", "hazard"] },
  ];
const factRow = (id: LayerId, pcode: string) => {
  const L = getLayer(id);
  const v = L.value(pcode, data, bn);
  return (
    <button
      key={L.id}
      type="button"
      onClick={() => setLayerId(L.id)}
      aria-pressed={layerId === L.id}
      title={tr("Show this layer on the map", "মানচিত্রে এই স্তর দেখান")}
      className={`w-full grid grid-cols-[auto_1fr] items-center gap-x-3 px-3 py-2 text-left hover:bg-rk-secondary ${layerId === L.id ? "bg-rk-brand-soft" : ""}`}
    >
      <span aria-hidden="true" className={`h-3 w-3 rounded-sm border ${isNodata(L, v.cls) ? "border-dashed border-rk-muted" : "border-black/10"}`} style={{ background: classColor(L, v.cls) }} />
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-[13px] text-rk-muted">{bn ? L.label.bn : L.label.en}</span>
        <span className="text-[14px] font-semibold text-rk-forest">{bn ? v.text.bn : v.text.en}</span>
      </span>
    </button>
  );
};
// "Why this level": the model's inputs for the district plus the latest satellite pass and rain forecast.
// Only fields the API returns; anything missing says so. Inputs are listed, not weighted: the model gives no breakdown.
const WhyLevel = (pcode: string) => {
  const p = predictionMap.get(pcode);
  const f = p?.status === "predicted" ? p.features : null;
  const sat = satellite?.get(pcode);
  const rf = rainForecast?.get(pcode);
  const mm = (v: number | null | undefined) => (v == null ? "—" : `${n(Math.round(v))} ${tr("mm", "মিমি")}`);
  const na = <span className="font-normal text-rk-muted">{tr("Not available", "পাওয়া যায়নি")}</span>;
  const row = (kind: keyof typeof KIND_LABEL | "weather" | "simulated", label: string, value: React.ReactNode, note?: string | null) => (
    <li className="py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-[13px] text-rk-muted">{label}</span>
        <span className="text-[14px] font-semibold text-rk-forest">{value}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {kind === "simulated" ? (
          <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-rk-warning-soft px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-rk-warning">
            {tr("Simulated", "সিমুলেটেড")}
          </span>
        ) : kind === "weather" ? (
          // A weather model's rain forecast (GFS), not the Rokkha flood model: its own tag.
          <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-rk-warning-soft px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-rk-warning">
            {tr("Weather forecast", "আবহাওয়ার পূর্বাভাস")}
          </span>
        ) : (
          kindBadge(kind)
        )}
        {note && <span className="text-[11px] text-rk-muted">{note}</span>}
      </div>
    </li>
  );
  const obs = sat?.observation;
  const share = obs ? obs.flooded_share * 100 : 0;
  const shareTxt = obs ? `${n(share < 10 ? share.toFixed(1) : String(Math.round(share)))}%` : "";
  return (
    <div>
      <h4 className="mb-1 font-mono text-[11px] uppercase tracking-wider text-rk-muted">{tr("Why this level", "কেন এই স্তর")}</h4>
      <div className="rounded-xl border border-rk-line bg-rk-surface px-3">
        <p className="pt-2 text-[12px] leading-snug text-rk-muted">
          {tr(
            "What the model was given for this district, and what the satellite last saw. These are the inputs, not a breakdown of how much each one counted.",
            "এই জেলার জন্য মডেল যে তথ্য পেয়েছে, আর স্যাটেলাইট সর্বশেষ যা দেখেছে। এগুলো ইনপুট; কোনটি কতটা গুরুত্ব পেয়েছে তার হিসাব নয়।"
          )}
          {week.simulated ? ` ${tr("All values here belong to the simulated scenario.", "এখানের সব মান সিমুলেটেড পরিস্থিতির।")}` : ""}
        </p>
        <ul className="divide-y divide-rk-line">
          {row(
            "model-input",
            tr("Rain, last 1 / 3 / 7 days", "বৃষ্টি, গত ১ / ৩ / ৭ দিন"),
            f && (f.rain_1d != null || f.rain_3d != null || f.rain_7d != null) ? `${mm(f.rain_1d)} · ${mm(f.rain_3d)} · ${mm(f.rain_7d)}` : na,
            p?.data_through ? tr(`Satellite rain estimate up to ${shortDay(p.data_through)}`, `${shortDay(p.data_through)} পর্যন্ত স্যাটেলাইট বৃষ্টি-অনুমান`) : null
          )}
          {row(
            "model-input",
            tr("River flow vs its 30-day average", "নদী-প্রবাহ বনাম ৩০ দিনের গড়"),
            f?.river_vs_30d_mean != null ? `×${n(f.river_vs_30d_mean.toFixed(2))}` : na,
            tr("Modelled flow at the nearest followed river site, not a gauge", "নিকটতম নদী-বিন্দুর মডেল প্রবাহ, গেজ নয়")
          )}
          {row(
            week.simulated ? "simulated" : "observed",
            tr("Latest satellite pass", "সর্বশেষ স্যাটেলাইট ছবি"),
            obs
              ? `${shareTxt} ${tr("flood water", "বন্যার পানি")} · ${shortDay(obs.date)}`
              : sat && !sat.observable
                ? tr("Radar cannot see this district", "রাডারে দেখা যায় না")
                : sat
                  ? tr("No pass in 30 days", "৩০ দিনে ছবি নেই")
                  : na,
            obs ? tr("Sentinel-1 radar, share of visible land. Not a model input.", "সেন্টিনেল-১ রাডার, দেখা জমির অংশ। মডেলের ইনপুট নয়।") : null
          )}
          {row(
            "weather",
            tr("Rain forecast, next 72 h", "বৃষ্টির পূর্বাভাস, পরের ৭২ ঘণ্টা"),
            rf?.total_mm != null ? mm(rf.total_mm) : na,
            rf?.window_start ? tr(`GFS via Open-Meteo, from ${formatIssued(rf.window_start)}. Not a model input.`, `GFS (Open-Meteo), ${formatIssued(rf.window_start)} থেকে। মডেলের ইনপুট নয়।`) : null
          )}
        </ul>
      </div>
    </div>
  );
};
const DistrictFacts = ({ pcode }: { pcode: string }) => {
  const p = predictionMap.get(pcode);
  const lev = levels.get(pcode);
  const was = prevDayData.levels.get(pcode);
  const dName = districtName(pcode);
  return (
    <div className="space-y-2.5">
      {lev != null ? (
        <div className="rounded-xl border-2 bg-rk-surface p-3 transition-colors duration-500 motion-reduce:transition-none" style={{ borderColor: LEVELS[lev].color, background: LEVELS[lev].soft }}>
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[11px] uppercase tracking-wider" style={{ color: LEVELS[lev].ink }}>{tr("Flood level", "বন্যার স্তর")} · {shortDay(day)}</p>
            {levelBadge(lev)}
          </div>
          <p className="mt-1 text-[22px] font-extrabold leading-tight" style={{ color: LEVELS[lev].ink }}>
            {levelName(lev)} <span className="text-[15px] font-bold">· {chanceText(p?.probability ?? undefined)}</span>
          </p>
          {was != null && (
            <p className="mt-0.5 flex items-center gap-1 text-[12px]" style={{ color: LEVELS[lev].ink }}>
              {lev > was ? <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" /> : lev < was ? <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" /> : <Minus className="w-3.5 h-3.5" aria-hidden="true" />}
              {lev === was
                ? tr(`Same level as the day before (${levelName(was)})`, `আগের দিনের মতোই (${levelName(was)})`)
                : tr(`${lev > was ? "Up" : "Down"} from ${levelName(was)} the day before`, `আগের দিনের ${levelName(was)} থেকে ${lev > was ? "বেড়েছে" : "কমেছে"}`)}
            </p>
          )}
          {/* This district across the demo window: one cell per day, level written in the tooltip and for screen readers. */}
          <ol className="mt-2 grid grid-cols-8 gap-1" aria-label={tr(`${dName}: level for each day`, `${dName}: প্রতিদিনের স্তর`)}>
            {scenario.days.map((d) => {
              // A day without a forecast is "No data", never painted as Low.
              const l = d.levels.get(pcode);
              const name = l == null ? tr("No data", "তথ্য নেই") : levelName(l);
              const style = l == null ? LEVEL_STYLE.no_data : LEVELS[l];
              return (
                <li key={d.date}>
                  <button
                    type="button"
                    onClick={() => setDay(d.date)}
                    title={`${shortDay(d.date)} · ${name}`}
                    className={`w-full rounded-md py-1 text-[10px] font-bold leading-none ${d.date === day ? "ring-2 ring-rk-forest ring-offset-1" : ""}`}
                    style={{ background: style.color, color: style.on }}
                  >
                    {offsetLabel(d.offset)}
                    <span className="sr-only"> {name}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      ) : (
        <p className="rounded-xl bg-rk-secondary px-3 py-2 text-[13px] text-rk-ink">{tr("Not covered by the forecast.", "পূর্বাভাসের আওতার বাইরে।")}</p>
      )}
      <button
        type="button"
        onClick={() => onOpenDistrictReport(pcode, DISTRICTS.find((d) => d.pcode === pcode)?.name ?? dName)}
        className="h-10 w-full rounded-xl bg-rk-brand px-3 text-[14px] font-semibold text-white inline-flex items-center justify-center gap-2 hover:bg-rk-brand-strong"
      >
        <FileText className="w-4 h-4" aria-hidden="true" /> {tr("Open district report", "জেলার প্রতিবেদন খুলুন")}
      </button>
      {WhyLevel(pcode)}
      {FACT_GROUPS.map((g) => (
        <div key={g.title.en}>
          <h4 className="mb-1 font-mono text-[11px] uppercase tracking-wider text-rk-muted">{bn ? g.title.bn : g.title.en}</h4>
          <div className="divide-y divide-rk-line rounded-xl border border-rk-line bg-rk-surface overflow-hidden">{g.ids.map((id) => factRow(id, pcode))}</div>
        </div>
      ))}
      <div>
        <h4 className="mb-1 font-mono text-[11px] uppercase tracking-wider text-rk-muted">{tr("Facilities (estimate)", "স্থাপনা (অনুমান)")}</h4>
        <div className="rounded-xl border border-rk-line bg-rk-surface px-3 py-2 text-[14px] text-rk-ink">{exposureBlock(pcode)}</div>
      </div>
      {p?.data_through && p.status === "predicted" && (
        <p className="font-mono text-xs text-rk-muted">
          {tr("Forecast for", "পূর্বাভাস")} {formatDay(p.target_date, bn ? "bn" : "en")} · {tr("inputs through", "তথ্য পর্যন্ত")} {p.data_through ? formatDay(p.data_through, bn ? "bn" : "en") : "—"}
          {p.issued_at && !week.saved ? ` · ${tr("issued", "তৈরি")} ${formatIssued(p.issued_at)}` : ""}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">{dataStatusPill()}</div>
      <p className="text-[11px] leading-snug text-rk-muted">{scopeNote}</p>
    </div>
  );
};

const flowText = (st: Station) => {
  const status = STATION_STATUS[st.status];
  return bn ? status.bn : status.en;
};
const trendView = (st: Station) => {
  if (!st.trend || st.change3d == null) return <span className="text-rk-muted">{tr("Trend not available", "প্রবণতা নেই")}</span>;
  const pctTxt = `${Math.abs(Math.round(st.change3d * 100))} %`;
  const Icon = st.trend === "rising" ? TrendingUp : st.trend === "falling" ? TrendingDown : Minus;
  const word = st.trend === "rising" ? tr("Rising", "বাড়ছে") : st.trend === "falling" ? tr("Falling", "কমছে") : tr("Steady", "স্থির");
  return (
    <span className="block">
      <span className="inline-flex items-center gap-1 font-semibold"><Icon className="w-4 h-4" aria-hidden="true" /> {word}</span>
      {st.trend !== "steady" && <span className="block text-[12px] text-rk-muted">{n(pctTxt)} {tr("in 3 days", "৩ দিনে")}</span>}
    </span>
  );
};
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const daysOld = (iso: string) => Math.round((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${iso}T00:00:00Z`).getTime()) / 86400000);

const TERRAIN_LEGEND: [string, string][] = [
  ["#2E6F78", "< 2 m"], ["#5D9B96", "2–5 m"], ["#97C1A0", "5–10 m"], ["#CCDCAA", "10–20 m"], ["#E5D8A0", "20–50 m"],
  ["#D6B480", "50–100 m"], ["#B88C62", "100–300 m"], ["#967056", "300–800 m"], ["#806252", "> 800 m"],
];
const TerrainLegend = () => (
  <div>
    <div className="flex items-center justify-between gap-2">
      <p className="text-[13px] font-bold text-rk-forest">{tr("Ground height (terrain)", "ভূমির উচ্চতা (ভূপ্রকৃতি)")}</p>
      {kindBadge("reference")}
    </div>
    <ul className="mt-1.5 grid grid-cols-3 gap-x-2 gap-y-1">
      {TERRAIN_LEGEND.map(([c, l]) => (
        <li key={l} className="flex items-center gap-1.5 text-[12px] text-rk-ink"><span aria-hidden="true" className="h-3 w-4 rounded-sm border border-black/10" style={{ background: c }} />{n(l)}</li>
      ))}
    </ul>
    <p className="mt-1.5 text-[11px] text-rk-muted leading-snug">
      {tr(
        "Metres above sea level, with hill shading. Copernicus DEM GLO-90 (90 m, 2011–2015 radar, surface model: trees and buildings add height; errors of a few metres matter in flat land). Shown at up to ~280 m per pixel. Height alone does not predict flooding.",
        "সমুদ্রপৃষ্ঠ থেকে উচ্চতা (মিটার), ছায়াসহ। Copernicus DEM GLO-90 (৯০ মি; গাছ ও ভবনের উচ্চতাও ধরা; সমতলে কয়েক মিটার ভুল গুরুত্বপূর্ণ)। শুধু উচ্চতা দিয়ে বন্যা বলা যায় না।"
      )}
    </p>
  </div>
);
const terrainBlock = (code: string | undefined, label: string) => {
  const t = code && terrainStats ? terrainStats[code] : undefined;
  if (!t) return <p className="text-rk-muted">{tr("Terrain statistics are not available here.", "এখানে ভূপ্রকৃতির তথ্য নেই।")}</p>;
  return (
    <>
      <p>
        {tr(`${label}: typical ground height`, `${label}: সাধারণ ভূমির উচ্চতা`)} <strong>{n(t.median_m)} {tr("m", "মি")}</strong>
        {tr("; land below 5 m: ", "; ৫ মি-এর নিচে জমি: ")}<strong>{n(Math.round(t.below_5m * 100))} %</strong>
        {tr(", below 10 m: ", ", ১০ মি-এর নিচে: ")}<strong>{n(Math.round(t.below_10m * 100))} %</strong>
      </p>
      <p className="text-xs text-rk-muted">{tr("Median of the 90 m elevation cells inside the boundary (Copernicus DEM, a surface model). Low ground is one flood factor, not a forecast.", "সীমানার ভেতরের ৯০ মি উচ্চতা-ঘরের মধ্যমা (Copernicus DEM)। নিচু জমি বন্যার একটি কারণ মাত্র, পূর্বাভাস নয়।")}</p>
    </>
  );
};
const exposureBlock = (pcode: string) => {
  const raw = dayView?.facilities?.[pcode];
  if (!raw) return null;
  const f = { total: raw.total, inZone: raw.in_zone, atRisk: raw.at_risk, shelters: raw.shelters };
  return (
    <>
      <p>
        {tr(`About ${f.total} schools, clinics and other public facilities; `, `প্রায় ${n(f.total)}টি স্কুল, ক্লিনিক ও অন্যান্য সরকারি স্থাপনা; `)}
        <strong>{n(f.atRisk)}</strong> {tr("in areas at risk on this day", "এই দিনে ঝুঁকির এলাকায়")},{" "}
        <strong>{n(f.inZone)}</strong> {tr("inside the modelled 100-year flood zone", "মডেলের ১০০ বছরের বন্যা এলাকায়")}.
      </p>
      <p className="mt-1 text-xs text-rk-muted">{tr("Estimated from mapped facilities and the flood level. Not a facility register; no people count is estimated.", "মানচিত্রের স্থাপনা ও বন্যার স্তর থেকে অনুমান। স্থাপনার তালিকা নয়; মানুষের সংখ্যা অনুমান করা হয়নি।")}</p>
    </>
  );
};
const RiverPanel = () => {
  const r = rivers?.find((x) => x.key === selRiver);
  if (!r) return null;
  const name = bn ? r.bn || r.en : r.en || r.bn;
  const related = (stations || []).filter((st) => r.en && (st.river || "").toLowerCase().includes(r.en.toLowerCase()));
  return (
    <section aria-labelledby="rk-river-title" className="rounded-2xl border-2 border-rk-river/50 bg-rk-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-rk-river-text">{tr("River · map context", "নদী · মানচিত্রের প্রসঙ্গ")}</p>
          <h2 id="rk-river-title" className="mt-0.5 text-lg font-extrabold text-rk-forest">{name}</h2>
          {r.en && r.bn && <p className="text-[13px] text-rk-muted">{bn ? r.en : r.bn}</p>}
        </div>
        <button type="button" onClick={() => setSelRiver(null)} className="h-9 w-9 shrink-0 rounded-lg border border-rk-line inline-flex items-center justify-center text-rk-muted hover:text-rk-forest" aria-label={tr("Close the river", "নদী বন্ধ করুন")}>
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      <p className="mt-2 text-[14px] text-rk-ink">{tr(`About ${r.km} km of mapped river line in and near Bangladesh.`, `বাংলাদেশে ও কাছাকাছি প্রায় ${n(r.km)} কিমি নদীরেখা।`)}</p>
      {related.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {related.map((st) => (
            <li key={st.id}>
              <button type="button" onClick={() => openStation(st.id)} className="text-left text-[14px] font-semibold text-rk-brand-strong underline underline-offset-2">{st.name}</button>
              <span className="text-[13px] text-rk-muted"> · {flowText(st)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[13px] text-rk-muted">{tr("No followed river-flow station is on this river.", "এই নদীতে অনুসৃত কোনো নদী-প্রবাহ স্টেশন নেই।")}</p>
      )}
      <p className="mt-2 text-xs text-rk-muted">{tr("River line and names from OpenStreetMap (community-mapped). Geographic context only — not a flood or water-level layer.", "নদীরেখা ও নাম OpenStreetMap থেকে। কেবল ভৌগোলিক প্রসঙ্গ — বন্যা বা পানির উচ্চতার স্তর নয়।")}</p>
    </section>
  );
};

const StationPanel = () => {
  const st = stations?.find((x) => x.id === selStation);
  if (!st) return null;
  const district = st.district_pcode ? byPcode.get(st.district_pcode) : undefined;
  const age = st.latest ? daysOld(st.latest.date) : null;
  return (
    <section aria-labelledby="rk-station-title" className="rounded-2xl border-2 border-rk-river/60 bg-rk-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-rk-river-text">{tr("River-flow station", "নদী-প্রবাহ স্টেশন")}</p>
          <h2 id="rk-station-title" className="mt-0.5 text-lg font-extrabold text-rk-forest">{st.name}</h2>
          <p className="text-[13px] text-rk-muted">
            {st.river ? `${tr("River", "নদী")} ${st.river}` : ""}
            {district ? ` · ${tr("District", "জেলা")} ${placeName(district, bn)}` : ""}
          </p>
        </div>
        <button type="button" onClick={() => setSelStation(null)} className="h-9 w-9 shrink-0 rounded-lg border border-rk-line inline-flex items-center justify-center text-rk-muted hover:text-rk-forest" aria-label={tr("Close the station", "স্টেশন বন্ধ করুন")}>
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      {st.latest ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-rk-page px-3 py-2">
            <p className="text-[12px] text-rk-muted">{tr("Latest daily flow", "সর্বশেষ দৈনিক প্রবাহ")}</p>
            <p className="text-xl font-extrabold text-rk-forest">{n(Math.round(st.latest.value as number).toLocaleString("en-GB"))} <span className="text-[13px] font-semibold">m³/s</span></p>
            <p className="font-mono text-[11px] text-rk-muted">{shortDate(st.latest.date)}</p>
          </div>
          <div className="rounded-xl bg-rk-page px-3 py-2">
            <p className="text-[12px] text-rk-muted">{tr("Compared with usual", "স্বাভাবিকের তুলনায়")}</p>
            <p className="flex items-center gap-1.5 text-[15px] font-bold text-rk-forest">
              <span aria-hidden="true" className="h-3 w-3 rounded-full border border-rk-forest" style={{ background: STATION_STATUS[st.status].color }} />
              {flowText(st)}
            </p>
            <p className="text-[13px] text-rk-ink">{trendView(st)}</p>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-sm text-rk-muted">{tr("No recent value is stored for this station.", "এই স্টেশনের সাম্প্রতিক কোনো মান সংরক্ষিত নেই।")}</p>
      )}
      {st.forecastPeak ? (
        <p className="mt-2 rounded-lg bg-rk-secondary px-3 py-2 text-[13px] text-rk-ink">
          <span className="mb-1 block">{kindBadge("forecast")}</span>
          {tr("Outlook", "পূর্বাভাস")} {shortDate(st.forecast[0].date)}–{shortDate(st.forecast[st.forecast.length - 1].date)}:{" "}
          {tr("highest", "সর্বোচ্চ")} <strong>{n(Math.round(st.forecastPeak.value as number).toLocaleString("en-GB"))} m³/s</strong> {tr("on", "")} {shortDate(st.forecastPeak.date)}
          {st.usual != null && (
            <span className="text-rk-muted"> · {tr("×", "×")}{n(((st.forecastPeak.value as number) / st.usual).toFixed(2))} {tr("of usual", "স্বাভাবিকের")}</span>
          )}
          <span className="mt-1 block text-[12px] text-rk-muted">{tr("A model forecast of river flow, not of water level or flooding.", "নদী-প্রবাহের মডেল পূর্বাভাস, পানির উচ্চতা বা বন্যার নয়।")}</span>
        </p>
      ) : (
        <p className="mt-2 text-[12px] text-rk-muted">{tr("No river-flow forecast stored for this station yet.", "এই স্টেশনের নদী-প্রবাহ পূর্বাভাস এখনো সংরক্ষিত নেই।")}</p>
      )}
      {age != null && age > 3 && (
        <p className="mt-2 rounded-lg bg-rk-warning-soft px-3 py-1.5 text-[13px] text-rk-warning">{tr(`The latest value is ${age} days old.`, `সর্বশেষ মানটি ${n(age)} দিন আগের।`)}</p>
      )}
      <div className="mt-3">
        <Hydrograph series={st.series} usual={st.usual} bn={bn} />
      </div>
      <p className="mt-2 rounded-lg bg-rk-info-soft px-3 py-2 text-[13px] text-rk-ink">
        {tr(
          "Modelled river flow (discharge), not a gauge water level, so there is no danger level here.",
          "মডেলের নদী-প্রবাহ, গেজের পানির উচ্চতা নয়; তাই এখানে বিপদসীমা নেই।"
        )}
      </p>
      <details className="mt-2 rounded-xl border border-rk-line px-3 py-2">
        <summary className="cursor-pointer text-[13px] font-semibold text-rk-forest">{tr("Source and technical details", "উৎস ও প্রযুক্তিগত বিবরণ")}</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
          <dt className="text-rk-muted">{tr("Station ID", "স্টেশন আইডি")}</dt><dd className="font-mono text-rk-ink">{st.id}</dd>
          <dt className="text-rk-muted">{tr("Location", "অবস্থান")}</dt><dd className="font-mono text-rk-ink">{st.lat.toFixed(4)}° N, {st.lng.toFixed(4)}° E</dd>
          <dt className="text-rk-muted">{tr("Source", "উৎস")}</dt><dd className="text-rk-ink">{st.source || "GloFAS (Copernicus EMS) via Open-Meteo"}</dd>
          {st.fetchedAt && (<><dt className="text-rk-muted">{tr("Generated", "তৈরি")}</dt><dd className="font-mono text-rk-ink">{formatIssued(st.fetchedAt)}</dd></>)}
          {st.usual != null && (<><dt className="text-rk-muted">{tr("Usual", "স্বাভাবিক")}</dt><dd className="font-mono text-rk-ink">{n(Math.round(st.usual))} m³/s {tr("(mean of the 30 days before)", "(আগের ৩০ দিনের গড়)")}</dd></>)}
          <dt className="text-rk-muted">{tr("Status", "অবস্থা")}</dt><dd className="text-rk-ink">{tr("Modelled", "মডেল")}</dd>
        </dl>
        <p className="mt-2 text-[12px] text-rk-muted">{tr("Daily mean flow. Trend compares the chosen day with 3 days earlier (±5 % or more). One of 9 river sites.", "দৈনিক গড় প্রবাহ। প্রবণতা: সর্বশেষ দিন বনাম ৩ দিন আগে (±৫% বা বেশি)। ৯টি নদী-বিন্দুর একটি।")}</p>
      </details>
    </section>
  );
};

// "Try a demo location": six curated spots with authored shelters and routes (works without GPS).
const DemoChips = ({ onMap = false, bare = false }: { onMap?: boolean; bare?: boolean }) => (
  <div className={bare ? "" : onMap ? "flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] whitespace-nowrap rounded-xl border border-rk-line bg-white/95 px-2.5 py-1.5 shadow-[var(--rk-shadow-float)] backdrop-blur" : ""}>
    {!bare && <span className={`shrink-0 text-[12px] font-medium text-rk-muted ${onMap ? "mr-0.5" : "block mb-1.5"}`}>{tr("Try a location:", "একটি স্থান দেখুন:")}</span>}
    <span className={bare ? "flex flex-wrap gap-1.5" : onMap ? "contents" : "flex flex-wrap gap-1.5"}>
      {(onMap ? DEMO_SPOTS.slice(0, 4) : DEMO_SPOTS).map((spot) => {
        const active = activeShelters?.spot?.id === spot.id;
        return (
          <button
            key={spot.id}
            type="button"
            onClick={() => tryDemoSpot(spot)}
            aria-pressed={active}
            className={`shrink-0 h-7 px-3 rounded-full border text-[12.5px] font-semibold transition-colors ${active ? "border-[#165B43] bg-[#165B43] text-white" : "border-rk-line bg-white text-rk-forest hover:border-[#165B43] hover:bg-[#EAF7EF]"}`}
          >
            {bn ? spot.bn : spot.en}
          </button>
        );
      })}
    </span>
  </div>
);

// What the symbols on the shelter map mean (shown instead of the flood legend while a route is up).
const ShelterKey = () => (
  <div>
    <p className="text-[13px] font-bold text-rk-forest">{tr("Shelter map key", "আশ্রয়কেন্দ্র মানচিত্রের চিহ্ন")}</p>
    <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12px] text-rk-ink">
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-full border-2 border-white shadow inline-flex items-center justify-center" style={{ background: ROUTE_BLUE }} dangerouslySetInnerHTML={{ __html: SVG_PERSON.replace('width="22" height="22"', 'width="12" height="12"') }} />
        {tr("You", "আপনি")}
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="relative h-2.5 w-7 shrink-0 rounded-full" style={{ background: ROUTE_BLUE, boxShadow: `0 0 0 2px ${ROUTE_DARK}` }} />
        {tr("Shortest route", "সবচেয়ে ছোট পথ")}
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="inline-flex" dangerouslySetInnerHTML={{ __html: SVG_PIN(15, 20) }} />
        {tr("Shelter", "আশ্রয়কেন্দ্র")}
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="inline-flex" dangerouslySetInnerHTML={{ __html: SVG_PIN(20, 26) }} />
        {tr("Nearest shelter", "নিকটতম আশ্রয়কেন্দ্র")}
      </li>
      <li className="col-span-2 flex items-center gap-2 text-rk-muted">
        <span aria-hidden="true" className="h-0 w-7 shrink-0 border-t-[3px] border-dashed border-[#56645D]" />
        {tr("Route you looked at before", "আগে দেখা পথ")}
      </li>
    </ul>
  </div>
);

// First-glance card on the map: where to go, how far, how long.
const RouteCard = () => {
  const set = activeShelters;
  const sh = set?.shelters.find((x) => x.id === (selShelter ?? set.bestId));
  if (!set || !sh) return null;
  const isBest = sh.id === set.bestId;
  const lev = point && pointResult?.place ? levels.get(pointResult.place.district.pcode) : undefined;
  return (
    <div className="rounded-2xl border-2 bg-rk-surface/97 shadow-[var(--rk-shadow-float)] backdrop-blur px-2.5 py-2 sm:px-3 sm:py-2.5" style={{ borderColor: ROUTE_BLUE }} role="status" aria-live="polite">
      <div className="flex items-center gap-2.5">
        <span aria-hidden="true" className="h-10 w-10 shrink-0 rounded-xl inline-flex items-center justify-center shadow" style={{ background: SHELTER_STATUS[sh.status].color }} dangerouslySetInnerHTML={{ __html: SVG_SHELTER(22) }} />
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] font-extrabold uppercase tracking-wider" style={{ color: ROUTE_BLUE }}>
            {isBest ? tr("Go to the nearest shelter", "নিকটতম আশ্রয়কেন্দ্রে যান") : tr(`Route to shelter #${sh.rank}`, `আশ্রয়কেন্দ্র #${n(sh.rank)}-এর পথ`)}
          </p>
          <p className="truncate text-[14px] font-extrabold text-rk-forest leading-tight">{bn ? sh.bn : sh.en}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] sm:text-[13px] font-bold whitespace-nowrap" style={{ color: ROUTE_DARK }}>
            <span aria-hidden="true" className="inline-flex" dangerouslySetInnerHTML={{ __html: SVG_WALK }} />
            {n(sh.routeKm.toFixed(1))} {tr("km", "কিমি")} · ~{n(walkMinutes(sh.routeKm))} {tr("min walk", "মিনিট হাঁটা")}
            <span className="hidden sm:inline ml-1 rounded-full px-1.5 py-0.5 text-[10.5px] font-bold" style={{ background: `${SHELTER_STATUS[sh.status].color}22`, color: sh.status === "full" ? "#6F6B62" : SHELTER_STATUS[sh.status].color }}>
              {bn ? SHELTER_STATUS[sh.status].bn : SHELTER_STATUS[sh.status].en}
            </span>
          </p>
        </div>
      </div>
      <p className="mt-1.5 text-[11.5px] text-rk-muted leading-snug">
        <strong className="text-rk-danger">{tr("Simulated demo: this shelter and route are not real.", "সিমুলেটেড ডেমো: এই আশ্রয়কেন্দ্র ও পথ আসল নয়।")}</strong>
        {lev != null && lev >= 2 && <strong className="ml-1" style={{ color: LEVELS[lev].ink }}>{tr("Roads may be flooded. Move early.", "রাস্তা প্লাবিত হতে পারে। আগেভাগে রওনা দিন।")}</strong>}
      </p>
    </div>
  );
};

const gpsIssueBox = () =>
  gpsIssue ? (
    <p className="mt-2 rounded-lg bg-rk-warning-soft px-3 py-2 text-[13px] text-rk-ink" role="status">
      {gpsIssue === "outside"
        ? tr("Your location seems to be outside Bangladesh, so there are no shelters to show.", "আপনার অবস্থান বাংলাদেশের বাইরে মনে হচ্ছে, তাই আশ্রয়কেন্দ্র দেখানো যাচ্ছে না।")
        : tr("Your location is not available right now.", "এখন আপনার অবস্থান পাওয়া যাচ্ছে না।")}{" "}
      {tr("Try one of the locations below instead.", "এর বদলে নিচের একটি স্থান চেষ্টা করুন।")}
    </p>
  ) : null;

/** The map's shelter pin in the panel (same red teardrop as on the map). */
const shelterPin = (sh: Shelter, size: number, best: boolean) => (
  <span aria-hidden="true" className="shrink-0 inline-flex" style={{ filter: "drop-shadow(0 2px 3px rgba(23,61,50,.4))", opacity: sh.status === "full" ? 0.55 : 1 }} dangerouslySetInnerHTML={{ __html: SVG_PIN(Math.round(size * (best ? 0.9 : 0.75)), Math.round(size * (best ? 1.2 : 1))) }} />
);

// Shelters for the checked point: the nearest-by-route card, then every shelter by distance.
const ShelterSection = (districtCode: string | undefined) => {
  const set = activeShelters;
  if (!set) return null;
  const kmTxt = (km: number) => `${n(km.toFixed(1))} ${tr("km", "কিমি")}`;
  const minTxt = (km: number) => `~${n(walkMinutes(km))} ${tr("min on foot", "মিনিট হেঁটে")}`;
  const statusPill = (st: ShelterStatus) => (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ background: `${SHELTER_STATUS[st].color}22`, color: SHELTER_STATUS[st].text }}>
      <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: SHELTER_STATUS[st].color }} />
      {bn ? SHELTER_STATUS[st].bn : SHELTER_STATUS[st].en}
    </span>
  );
  const note = (
    <p className="mt-2 text-[11px] text-rk-muted leading-snug">
      <strong>{tr("Simulated demo: these shelters, their status and the routes are not real.", "সিমুলেটেড ডেমো: এই আশ্রয়কেন্দ্র, তাদের অবস্থা ও পথ আসল নয়।")}</strong>{" "}
      <a href="tel:999" className="font-semibold text-rk-danger underline underline-offset-2">{tr("In an emergency call 999.", "জরুরি প্রয়োজনে ৯৯৯-এ ফোন করুন।")}</a>
    </p>
  );
  const best = set.shelters.find((x) => x.id === set.bestId);
  if (!best) {
    return (
      <div className="mt-3 rounded-xl border border-rk-line bg-rk-surface p-3">
        <p className="text-[13px] text-rk-ink">{tr("No shelters were found within 10 km of this spot.", "এই জায়গার ১০ কিমির মধ্যে কোনো আশ্রয়কেন্দ্র পাওয়া যায়নি।")}</p>
        {note}
      </div>
    );
  }
  const air = set.shelters.find((x) => x.id === set.airId);
  const lev = districtCode ? levels.get(districtCode) : undefined;
  const byDistance = [...set.shelters].sort((a, b) => a.routeKm - b.routeKm);
  const spotName = set.spot ? (bn ? set.spot.bn : set.spot.en) : "";
  const area = (sh: Shelter) => {
    const dirs = bn ? ["উত্তর", "উত্তর-পূর্ব", "পূর্ব", "দক্ষিণ-পূর্ব", "দক্ষিণ", "দক্ষিণ-পশ্চিম", "পশ্চিম", "উত্তর-পশ্চিম"] : ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const deg = (Math.atan2(sh.lng - set.point.lng, sh.lat - set.point.lat) * 180) / Math.PI;
    const dir = dirs[Math.round(((deg + 360) % 360) / 45) % 8];
    return spotName ? `${spotName} · ${dir}` : dir;
  };
  const chosenId = selShelter ?? best.id;
  return (
    <div className="mt-3 space-y-2">
      <button
        type="button"
        onClick={() => setSelShelter(best.id)}
        aria-pressed={chosenId === best.id}
        className={`w-full text-left rounded-xl border-2 p-3 transition-colors ${chosenId === best.id ? "border-[#1565D8] bg-[#EEF4FF]" : "border-rk-line bg-rk-surface hover:border-[#1565D8]"}`}
      >
        <span className="flex items-start gap-2.5">
          <span className="mt-1">{shelterPin(best, 36, true)}</span>
          <span className="flex-1 min-w-0">
            <span className="block font-mono text-[11px] uppercase tracking-wider text-[#1565D8]">{tr("Nearest shelter", "নিকটতম আশ্রয়কেন্দ্র")}</span>
            <span className="block text-[15px] font-extrabold text-rk-forest leading-snug">{bn ? best.bn : best.en}</span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[14px] font-bold" style={{ color: ROUTE_DARK }}>
              <span aria-hidden="true" className="inline-flex" dangerouslySetInnerHTML={{ __html: SVG_WALK }} />
              {kmTxt(best.routeKm)} {tr("by road", "পথে")} · {minTxt(best.routeKm)}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-rk-muted">
              {bn ? SHELTER_TYPE[best.type].bn : SHELTER_TYPE[best.type].en} · {tr(`room for ${best.cap.toLocaleString("en-GB")}`, `ধারণক্ষমতা ${n(best.cap)}`)} {statusPill(best.status)}
            </span>
          </span>
        </span>
        {air && air.id !== best.id && (
          <span className="mt-2 block rounded-lg bg-white/80 px-2.5 py-1.5 text-[12px] text-rk-ink">
            {tr(`Closest on the map is #${air.rank}, but the road is ${air.routeKm.toFixed(1)} km.`, `মানচিত্রে সবচেয়ে কাছে #${n(air.rank)}, কিন্তু পথে ${n(air.routeKm.toFixed(1))} কিমি।`)}
          </span>
        )}
        {lev != null && lev >= 2 && (
          <span className="mt-2 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold" style={{ background: LEVELS[lev].soft, color: LEVELS[lev].ink }}>
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {tr("Roads may be flooded. Move early.", "রাস্তা প্লাবিত হতে পারে। আগেভাগে রওনা দিন।")}
          </span>
        )}
      </button>
      <div className="rounded-xl border border-rk-line bg-rk-surface overflow-hidden">
        <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto_auto] gap-2 bg-rk-secondary px-2.5 py-1.5 text-[11px] font-bold text-rk-forest">
          <span>{tr("Shelter", "আশ্রয়কেন্দ্র")}</span>
          <span>{tr("Area", "এলাকা")}</span>
          <span className="text-right">{tr("Distance", "দূরত্ব")}</span>
          <span className="text-right">{tr("Walk", "হাঁটা")}</span>
        </div>
        <ol aria-label={tr("Shelters, nearest first", "আশ্রয়কেন্দ্র, কাছের থেকে দূরে")} className="divide-y divide-rk-line">
          {byDistance.map((sh) => (
            <li key={sh.id}>
              <button
                type="button"
                onClick={() => openShelterRef.current?.(sh.id)}
                onMouseEnter={() => setHoverShelter(sh.id)}
                onMouseLeave={() => setHoverShelter(null)}
                onFocus={() => setHoverShelter(sh.id)}
                onBlur={() => setHoverShelter(null)}
                aria-current={chosenId === sh.id ? "true" : undefined}
                className={`w-full min-h-11 grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto_auto] items-center gap-2 px-2.5 py-2 text-left text-[12.5px] ${sh.id === best.id ? "bg-[#FDE8EA]" : ""} ${hoverShelter === sh.id ? "ring-2 ring-inset ring-[#B3392D]" : ""} hover:bg-rk-secondary`}
              >
                <span className="min-w-0">
                  <span className={`block truncate font-semibold text-rk-forest`}>{bn ? sh.bn : sh.en}</span>
                  <span className="block mt-0.5">{statusPill(sh.status)}</span>
                </span>
                <span className="truncate text-rk-muted">{area(sh)}</span>
                <span className="text-right font-mono font-bold text-rk-ink">{kmTxt(sh.routeKm)}</span>
                <span className="text-right text-rk-muted">~{n(walkMinutes(sh.routeKm))} {tr("min", "মিনিট")}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      {note}
      <details className="lg:hidden rounded-xl border border-rk-line bg-rk-surface px-3 py-2">
        <summary className="cursor-pointer text-[12px] font-semibold text-rk-forest">{tr("What the map symbols mean", "মানচিত্রের চিহ্নের অর্থ")}</summary>
        <div className="mt-2">{ShelterKey()}</div>
      </details>
    </div>
  );
};

const PointPanel = () => {
  if (!point || !pointResult) return null;
  const c = pointResult.check;
  const place = pointResult.place;
  const districtCode = place?.district?.pcode ?? c?.district?.pcode;
  const hazard = (rp: number) => c?.cell?.hazard?.find((h) => h.return_period_years === rp);
  const cellSize = c?.cell?.grid_cell_size_m ?? 90;
  const forecast = districtCode ? getLayer("forecast").value(districtCode, data, bn) : null;
  const observed = districtCode ? getLayer("observed").value(districtCode, data, bn) : null;
  const hist = districtCode ? data.history?.get(districtCode) : undefined;
  const assessed = districtCode
    ? assessPlaceSafety({
        forecastLoaded: data.forecastLoaded,
        historyLoaded: !!data.history,
        forecastCls: forecast?.cls,
        observedCls: observed?.cls,
        eventsObserved: hist?.events_observed ?? c?.district?.events_observed,
        eventsFlooded: hist?.events_flooded ?? c?.district?.events_flooded,
      })
    : null;
  type SafetyLevel = "loading" | "failed" | "no-data" | "warning" | "caution" | "safe";
  const safetyLevel: SafetyLevel = pointResult.loading
    ? "loading"
    : pointResult.failed
      ? "failed"
      : !districtCode
        ? "no-data"
        : assessed?.level ?? "loading";

  const pred = districtCode ? predictionMap.get(districtCode) : undefined;
  const f = pred?.features;
  const nearest = stations
    ? stations.map((st) => ({ st, km: distKm([point.lng, point.lat], [st.lng, st.lat]) })).sort((a, b) => a.km - b.km)[0]
    : null;
  const elevation = districtCode && terrainStats?.[districtCode] ? terrainStats[districtCode].median_m : null;
  const lev = districtCode ? levels.get(districtCode) : undefined;

  return (
    <section aria-labelledby="rk-point-title" className="rounded-2xl border-2 border-rk-brand/40 bg-rk-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-rk-brand-strong">{tr("Point check", "জায়গা যাচাই")}</p>
          <h2 id="rk-point-title" className="mt-0.5 text-lg font-extrabold text-rk-forest">
            {pointResult.loading ? tr("Checking this spot…", "এই জায়গা যাচাই হচ্ছে…") : pointLabel(place) || c?.district?.name || tr("Outside Bangladesh", "বাংলাদেশের বাইরে")}
          </h2>
          {place?.district && (
            <p className="text-[13px] text-rk-muted">
              {place.upazila ? `${tr("Upazila", "উপজেলা")} ${place.upazila_pcode ? placeName({ level: 3, pcode: place.upazila_pcode, name: place.upazila }, bn) : place.upazila} · ` : ""}
              {tr("District", "জেলা")} {placeName({ level: 2, pcode: place.district.pcode, name: place.district.name }, bn)} · {tr("Division", "বিভাগ")}{" "}
              {placeName({ level: 1, pcode: "", name: place.district.division }, bn)}
            </p>
          )}
          {!pointResult.loading && lev != null && (
            <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-rk-ink">
              {levelBadge(lev)}
              <span>{tr(`District chance of unusual flooding seen by satellite ${chanceText(dayData.prob.get(districtCode!))} · ${dateLabel}`, `জেলায় স্যাটেলাইটে অস্বাভাবিক বন্যা দেখার সম্ভাবনা ${chanceText(dayData.prob.get(districtCode!))} · ${dateLabel}`)}</span>
            </p>
          )}
        </div>
        <button type="button" onClick={() => { setPoint(null); setPointResult(null); }} className="h-9 w-9 shrink-0 rounded-lg border border-rk-line inline-flex items-center justify-center text-rk-muted hover:text-rk-forest" aria-label={tr("Clear the point", "বিন্দু মুছুন")}>
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {!pointResult.loading &&
        (point && point.source !== "demo" ? pointResult.place && <MappedPlacesNear lat={point.lat} lng={point.lng} bn={bn} /> : ShelterSection(districtCode))}
      {!pointResult.loading && !districtCode && (
        <div className="mt-3">
          {gpsIssueBox()}
          <div className="mt-2">{DemoChips({})}</div>
        </div>
      )}

      {pointResult.loading && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-rk-line bg-rk-page p-4">
          <Loader2 className="w-6 h-6 animate-spin text-rk-brand shrink-0" aria-hidden="true" />
          <div>
            <p className="text-[14px] font-bold text-rk-forest">{tr("Checking this location…", "এই স্থান যাচাই হচ্ছে…")}</p>
            <p className="text-[12px] text-rk-muted mt-0.5">{tr("Reading the forecast.", "পূর্বাভাস পড়া হচ্ছে।")}</p>
          </div>
        </div>
      )}

      {pointResult.failed && (
        <div className="mt-3 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">
          <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="text-[14px] font-bold">{tr("Check failed", "যাচাই ব্যর্থ")}</p>
            <p className="text-[12px] mt-0.5 opacity-90">{tr("This spot could not be checked. Please tap another spot.", "এই জায়গা যাচাই করা যায়নি। অনুগ্রহ করে অন্য জায়গায় চাপুন।")}</p>
          </div>
        </div>
      )}

      {!pointResult.loading && !pointResult.failed && districtCode && (
        <div className="mt-3 space-y-3">
          {/* Actionable Safety Guidance */}
          {safetyLevel === "warning" && (
            <div className="rounded-xl border border-red-200 bg-red-50/90 p-3.5">
              <div className="flex items-center gap-2 text-red-800">
                <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
                <h3 className="text-[14px] font-bold">{tr("Immediate Safety Actions", "জরুরি করণীয় ও সতর্কতা")}</h3>
                {lev != null ? levelBadge(lev, "ml-auto") : <span className="ml-auto rounded-full bg-red-200/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-red-900">{tr("Action Required", "জরুরি")}</span>}
              </div>
              <ul className="mt-2.5 space-y-1.5 text-[12px] text-red-900/90">
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">🎒</span>
                  <span><strong>{tr("Emergency Go-Bag", "জরুরি ব্যাগ")}:</strong> {tr("Pack drinking water, dry food, oral saline, flashlight, and vital medicines in a waterproof bag.", "নিরাপদ পানি, শুকনো খাবার, স্যালাইন, টর্চ ও ওষুধ ওয়াটারপ্রুফ ব্যাগে রাখুন।")}</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">🏃</span>
                  <span><strong>{tr("Shelter & High Ground", "আশ্রয়কেন্দ্র")}:</strong> {tr("Identify nearest flood shelter or high ground; assist elderly and children first.", "কাছের আশ্রয়কেন্দ্র বা উঁচু স্থান জেনে রাখুন; শিশু ও বৃদ্ধদের অগ্রাধিকার দিন।")}</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">⚡</span>
                  <span><strong>{tr("Power & Phones", "চার্জ ও বিদ্যুৎ")}:</strong> {tr("Fully charge mobile phones and power banks; store essential numbers offline.", "মোবাইল ও পাওয়ার ব্যাংক চার্জ দিন; জরুরি নম্বরগুলো লিখে রাখুন।")}</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">⚠️</span>
                  <span><strong>{tr("Water Safety", "সতর্কতা")}:</strong> {tr("Never walk or drive through flowing floodwaters; stay away from electric poles.", "বন্যার পানিতে নামবেন না; বিদ্যুতের খুঁটি ও তার থেকে দূরে থাকুন।")}</span>
                </li>
              </ul>
            </div>
          )}

          {safetyLevel === "caution" && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3.5">
              <div className="flex items-center gap-2 text-amber-900">
                <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600" aria-hidden="true" />
                <h3 className="text-[14px] font-bold">
                  {assessed?.source === "history"
                    ? tr("Historically flood-prone area", "ঐতিহাসিকভাবে বন্যাপ্রবণ এলাকা")
                    : tr("Precautionary Measures", "সতর্কতামূলক প্রস্তুতি")}
                </h3>
                {lev != null ? levelBadge(lev, "ml-auto") : <span className="ml-auto rounded-full bg-amber-200/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900">{tr("Caution", "সতর্কতা")}</span>}
              </div>
              {assessed?.source === "history" && (
                <p className="mt-2 text-[12px] text-amber-800 leading-snug">
                  {tr(
                    `This district flooded in ${hist?.events_flooded ?? c?.district?.events_flooded ?? "—"} of ${hist?.events_observed ?? c?.district?.events_observed ?? "—"} recorded events (2016–2024). Stay prepared even when there is no live warning today.`,
                    `এই জেলা ${n(hist?.events_observed ?? c?.district?.events_observed ?? "—")}টি রেকর্ডেড ঘটনার ${n(hist?.events_flooded ?? c?.district?.events_flooded ?? "—")}টিতে প্লাবিত হয়েছে (২০১৬–২০২৪)। আজ সতর্কতা না থাকলেও প্রস্তুত থাকুন।`
                  )}
                </p>
              )}
              <ul className="mt-2.5 space-y-1.5 text-[12px] text-amber-900/90">
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">🌊</span>
                  <span><strong>{tr("Monitor Water Levels", "পানি পর্যবেক্ষণ")}:</strong> {tr("Keep a close watch on nearby canals, ditches, and river water levels for any rapid rise.", "কাছের খাল, নালা ও নদীর পানির উচ্চতা নিয়মিত পর্যবেক্ষণ করুন।")}</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">📦</span>
                  <span><strong>{tr("Elevate Belongings", "সম্পদ রক্ষা")}:</strong> {tr("Move food stores, seeds, and electrical appliances onto raised platforms.", "ফসল, বীজ ও বৈদ্যুতিক সরঞ্জাম উঁচুতে তুলে রাখুন।")}</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">📻</span>
                  <span><strong>{tr("Stay Informed", "খবরাখবর রাখুন")}:</strong> {tr("Follow local administration announcements and weather forecasts.", "স্থানীয় প্রশাসন ও আবহাওয়ার খবরাখবর নজরে রাখুন।")}</span>
                </li>
              </ul>
            </div>
          )}

          {safetyLevel === "no-data" && (
            <div className="rounded-xl border border-dashed border-rk-muted bg-rk-secondary/60 p-3.5">
              <p className="text-[14px] font-bold text-rk-forest">{tr("No forecast for this district", "এই জেলার পূর্বাভাস নেই")}</p>
              <p className="mt-1 text-[12px] leading-snug text-rk-muted">
                {tr("The model does not cover this district on this day. No signal is not the same as no risk: follow local official advice.", "এই দিনে মডেল এই জেলা দেখে না। সংকেত নেই মানে ঝুঁকি নেই, তা নয়: স্থানীয় সরকারি নির্দেশনা মানুন।")}
              </p>
            </div>
          )}

          {safetyLevel === "safe" && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 p-3.5">
              <div className="flex items-center gap-2 text-emerald-900">
                <ShieldCheck className="w-5 h-5 shrink-0 text-emerald-600" aria-hidden="true" />
                <h3 className="text-[14px] font-bold">{tr("Preparedness & Local Advice", "পরিস্থিতি ও প্রস্তুতি")}</h3>
                {lev != null ? levelBadge(lev, "ml-auto") : <span className="ml-auto rounded-full bg-emerald-200/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-900">{tr("Normal", "স্বাভাবিক")}</span>}
              </div>
              <ul className="mt-2.5 space-y-1.5 text-[12px] text-emerald-900/90">
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">🟢</span>
                  <span><strong>{tr("Low risk", "কম ঝুঁকি")}:</strong> {tr("The district's model chance is below the Get ready level on this day. Low risk is not no risk, and it is not a check of this exact spot.", "এই দিনে জেলার মডেল-সম্ভাবনা 'প্রস্তুত থাকুন' স্তরের নিচে। কম ঝুঁকি মানে ঝুঁকি নেই, তা নয়; এটি এই নির্দিষ্ট জায়গার যাচাইও নয়।")}</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">🌦</span>
                  <span><strong>{tr("Monsoon Awareness", "বর্ষাকালীন সতর্কতা")}:</strong> {tr("Heavy rainfall upstream can change conditions rapidly; stay alert during storms.", "উজানে ভারী বৃষ্টি হলে পরিস্থিতি বদলাতে পারে; দুর্যোগপূর্ণ আবহাওয়ায় সতর্ক থাকুন।")}</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="shrink-0 mt-0.5">📞</span>
                  <span><strong>{tr("Emergency Contacts", "জরুরি যোগাযোগ")}:</strong> {tr("Keep national emergency numbers saved on your mobile for peace of mind.", "প্রয়োজনে দ্রুত যোগাযোগের জন্য জাতীয় জরুরি নম্বরগুলো ফোনে সেভ রাখুন।")}</span>
                </li>
              </ul>
            </div>
          )}

          {/* Quick Emergency Helplines */}
          <div className="rounded-xl border border-rk-line bg-rk-surface p-3">
            <p className="font-mono text-[11px] uppercase tracking-wider text-rk-muted flex items-center gap-1.5 font-bold">
              <Phone className="w-3.5 h-3.5 text-rk-brand" aria-hidden="true" />
              {tr("24/7 Emergency Helplines", "২৪/৭ জরুরি হটলাইন")}
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <a
                href="tel:999"
                className="flex flex-col items-center justify-center rounded-lg border border-red-200 bg-red-50/80 p-2 text-center hover:bg-red-100 transition-colors"
                title={tr("Call 999 National Emergency", "৯৯৯ জাতীয় জরুরি সেবা")}
              >
                <span className="text-[16px] font-black text-red-700">999</span>
                <span className="text-[10px] font-semibold text-red-800 mt-0.5 leading-tight">{tr("Emergency", "জরুরি সেবা")}</span>
              </a>
              <a
                href="tel:1090"
                className="flex flex-col items-center justify-center rounded-lg border border-amber-200 bg-amber-50/80 p-2 text-center hover:bg-amber-100 transition-colors"
                title={tr("Call 1090 Disaster Warning", "১০৯০ দুর্যোগ তথ্য ও বার্তা")}
              >
                <span className="text-[16px] font-black text-amber-800">1090</span>
                <span className="text-[10px] font-semibold text-amber-800 mt-0.5 leading-tight">{tr("Disaster Info", "দুর্যোগ বার্তা")}</span>
              </a>
              <a
                href="tel:10941"
                className="flex flex-col items-center justify-center rounded-lg border border-blue-200 bg-blue-50/80 p-2 text-center hover:bg-blue-100 transition-colors"
                title={tr("Call 10941 Flood Warning Centre", "১০৯৪১ বন্যা পূর্বাভাস কেন্দ্র")}
              >
                <span className="text-[16px] font-black text-blue-700">10941</span>
                <span className="text-[10px] font-semibold text-blue-800 mt-0.5 leading-tight">{tr("Flood Centre", "বন্যা পূর্বাভাস")}</span>
              </a>
            </div>
          </div>

          {/* Key Environmental Snapshot */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-rk-line bg-rk-surface p-2.5 text-center">
              <p className="text-[10px] font-mono uppercase font-bold tracking-wider text-rk-muted">{tr("Rain (7d)", "বৃষ্টি (৭ দিন)")}</p>
              <p className="mt-0.5 text-[15px] font-extrabold text-rk-forest">{f?.rain_7d != null ? `${n(Math.round(f.rain_7d))} ${tr("mm", "মিমি")}` : "—"}</p>
            </div>
            <div className="rounded-xl border border-rk-line bg-rk-surface p-2.5 text-center">
              <p className="text-[10px] font-mono uppercase font-bold tracking-wider text-rk-muted">{tr("Nearest River", "কাছের নদী")}</p>
              <p className="mt-0.5 text-[12px] font-bold text-rk-forest truncate" title={nearest?.st.name ?? "—"}>{nearest?.st.name ?? "—"}</p>
              {nearest && <p className="text-[10px] text-rk-muted font-mono">{n(Math.round(nearest.km))} {tr("km", "কিমি")}</p>}
            </div>
            <div className="rounded-xl border border-rk-line bg-rk-surface p-2.5 text-center">
              <p className="text-[10px] font-mono uppercase font-bold tracking-wider text-rk-muted">{tr("Elevation", "উচ্চতা")}</p>
              <p className="mt-0.5 text-[15px] font-extrabold text-rk-forest">
                {elevation != null ? `${n(Math.round(elevation))} ${tr("m", "মি")}` : "—"}
              </p>
            </div>
          </div>
        </div>
      )}

      {!pointResult.loading && districtCode && (() => {
        const obsLayer = getLayer("observed");
        const obs = obsLayer.value(districtCode, data, bn);
        const fc = getLayer("forecast").value(districtCode, data, bn);
        const section = (title: string, children: React.ReactNode, badge?: React.ReactNode) => (
          <div className="border-t border-rk-line pt-3">
            <h3 className="flex flex-wrap items-center gap-2 text-[13px] font-bold text-rk-forest">{title} {badge}</h3>
            <div className="mt-1.5 text-[14px] text-rk-ink">{children}</div>
          </div>
        );
        return (
          <details className="mt-3 rounded-xl border border-rk-line px-3 py-2">
            <summary className="cursor-pointer min-h-8 flex items-center gap-2 text-[13px] font-bold text-rk-forest">
              <Info className="w-4 h-4 shrink-0 text-rk-brand" aria-hidden="true" />
              {tr("Technical breakdown (satellite, GloFAS river, return periods)", "প্রযুক্তিগত বিশ্লেষণ (স্যাটেলাইট, নদী-মডেল, অতীতের বন্যা)")}
            </summary>
            <div className="mt-3 space-y-3">
              {section(
                tr("Current flood condition", "বর্তমান বন্যা পরিস্থিতি"),
                <>
                  <p className="flex items-center gap-2">
                    <span aria-hidden="true" className={`h-3 w-3 rounded-sm border ${isNodata(obsLayer, obs.cls) ? "border-dashed border-rk-muted" : "border-black/10"}`} style={{ background: classColor(obsLayer, obs.cls) }} />
                    {bn ? obs.text.bn : obs.text.en}
                  </p>
                  <p className="text-xs text-rk-muted">{tr("Sentinel-1 radar pass over the whole district. No pass exists for a future day.", "পুরো জেলার সেন্টিনেল-১ রাডার ছবি। ভবিষ্যতের দিনের ছবি থাকে না।")}</p>
                  {c?.cell?.permanent_water && <p className="mt-1">{tr("This spot is permanent water (river or lake).", "এই জায়গা স্থায়ী পানি (নদী বা জলাশয়)।")}</p>}
                </>,
                kindBadge("observed")
              )}
              {section(
                tr("Forecast", "পূর্বাভাস"),
                <>
                  <p className="font-semibold">{bn ? fc.text.bn : fc.text.en}</p>
                  <p className="text-xs text-rk-muted">
                    {tr(`For ${dateLabel}, for the whole district — not for this exact spot.`, `${dateLabel}, পুরো জেলার জন্য — এই নির্দিষ্ট জায়গার জন্য নয়।`)}
                    {pred?.issued_at ? ` ${tr("Issued", "তৈরি")} ${formatIssued(pred.issued_at)}.` : ""}
                  </p>
                </>,
                kindBadge("forecast")
              )}

              {section(
                tr("Rainfall", "বৃষ্টি"),
                f && f.rain_7d != null ? (
                  <>
                    <p>
                      {tr("Last 7 days", "গত ৭ দিন")}: <strong>{n(Math.round(f.rain_7d))} {tr("mm", "মিমি")}</strong>
                      {f.rain_1d != null && <> · {tr("last day", "শেষ দিন")}: <strong>{n(Math.round(f.rain_1d))} {tr("mm", "মিমি")}</strong></>}
                    </p>
                    <p className="text-xs text-rk-muted">{tr("Rain at the district's point, up to the day before (satellite estimate, not rain gauges).", "জেলার বিন্দুতে বৃষ্টি, আগের দিন পর্যন্ত (স্যাটেলাইট অনুমান, বৃষ্টিমাপক নয়)।")}</p>
                    {(() => {
                      const rf = rainForecast?.get(districtCode);
                      return rf && rf.total_mm != null ? (
                        <p className="mt-1">
                          {tr("Forecast next", "পরের")} {n(rf.hours_covered)} {tr("h", "ঘণ্টায় পূর্বাভাস")}: <strong>{n(Math.round(rf.total_mm))} {tr("mm", "মিমি")}</strong>{" "}
                          <span className="text-xs text-rk-muted">({tr("from", "শুরু")} {formatIssued(rf.window_start ?? undefined)})</span>
                        </p>
                      ) : (
                        <p className="mt-1 text-xs text-rk-muted">{tr("No rain forecast stored.", "বৃষ্টির পূর্বাভাস সংরক্ষিত নেই।")}</p>
                      );
                    })()}
                  </>
                ) : (
                  <p className="text-rk-muted">{tr("No rain data for this district and day.", "এই জেলা ও দিনের বৃষ্টির তথ্য নেই।")}</p>
                ),
                kindBadge("model-input")
              )}
              {section(
                tr("Nearby river", "কাছের নদী"),
                nearest ? (
                  <>
                    <button type="button" onClick={() => openStation(nearest.st.id)} className="text-left font-semibold text-rk-brand-strong underline underline-offset-2">
                      {nearest.st.name}
                    </button>
                    <span className="text-rk-muted"> · {n(Math.round(nearest.km))} {tr("km", "কিমি")} {tr("away", "দূরে")}</span>
                    <p className="mt-0.5 flex items-center gap-1.5">
                      <span aria-hidden="true" className="h-3 w-3 rounded-full border border-rk-forest" style={{ background: STATION_STATUS[nearest.st.status].color }} />
                      {flowText(nearest.st)}
                      {nearest.st.latest && <span className="text-rk-muted">· {shortDate(nearest.st.latest.date)}</span>}
                    </p>
                    <p className="text-xs text-rk-muted">{tr("Nearest of 9 followed river sites; modelled flow, not a gauge reading. It may be on a different river from this spot.", "অনুসৃত ৯টি নদী-বিন্দুর নিকটতম; মডেলের প্রবাহ, গেজ নয়। এটি অন্য নদীতেও হতে পারে।")}</p>
                  </>
                ) : (
                  <p className="text-rk-muted">{stationError ? tr("River stations could not be loaded.", "নদী-স্টেশন লোড করা যায়নি।") : tr("Loading river stations…", "নদী-স্টেশন লোড হচ্ছে…")}</p>
                ),
                kindBadge("model-input")
              )}
              {section(
                tr(`Flood record at this spot (~${cellSize} m cell)`, `এই জায়গার বন্যার রেকর্ড (~${cellSize} মিটার ঘর)`),
                c?.cell ? (
                  <ul className="space-y-1.5">
                    <li>
                      <span className="mb-0.5 block">{kindBadge("historical")}</span>
                      {c.cell.times_observed > 0
                        ? tr(`Flood water seen here in ${c.cell.times_flooded} of ${c.cell.times_observed} analysed events (UNOSAT, 2016–2024).`, `বিশ্লেষিত ${n(c.cell.times_observed)}টি ঘটনার ${n(c.cell.times_flooded)}টিতে এখানে বন্যার পানি দেখা গেছে (UNOSAT)।`)
                        : tr("No satellite flood analysis covered this spot.", "কোনো স্যাটেলাইট বিশ্লেষণ এই জায়গা দেখেনি।")}
                      {!!c.cell.flooded_event_ids?.length && <span className="block text-xs text-rk-muted">{c.cell.flooded_event_ids.map(eventName).join(" · ")}</span>}
                    </li>
                    <li>
                      <span className="mb-0.5 block">{kindBadge("modelled")}</span>
                      {hazard(100)?.depth_label
                        ? tr(`Modelled depth in a 1-in-100-year river flood: ${hazard(100)!.depth_label}`, `১০০ বছরে একবারের নদী-বন্যায় মডেলের গভীরতা: ${depthLabel(hazard(100)!.depth_label!, "bn")}`)
                        : tr("Outside the modelled river-flood zone (1-in-100-year).", "মডেলের নদী-বন্যা এলাকার বাইরে (১০০ বছরে একবার)।")}
                      {hazard(10)?.depth_label && <span className="block text-xs text-rk-muted">{tr("1-in-10-year flood:", "১০ বছরে একবার:")} {depthLabel(hazard(10)!.depth_label!, bn ? "bn" : "en")}</span>}
                    </li>
                  </ul>
                ) : (
                  <p className="text-rk-muted">{tr("The district flood record is in the district panel.", "জেলার বন্যার রেকর্ড জেলার প্যানেলে আছে।")}</p>
                )
              )}
            </div>
          </details>
        );
      })()}
    </section>
  );
};

const RegionPanel = () => {
  if (!index) return null;
  if (!current) {
    const divisions = index.filter((p) => p.level === 1);
    return (
      <section aria-labelledby="rk-region-title" className="space-y-3">
        <h2 id="rk-region-title" className="sr-only">{tr("Divisions of Bangladesh", "বাংলাদেশের বিভাগ")}</h2>
        <div>
          <h3 className="text-[13px] font-semibold text-rk-muted">{tr("Explore a division", "একটি বিভাগ দেখুন")}</h3>
          <ul className="mt-1.5 grid grid-cols-2 gap-1.5">
            {divisions.map((d) => (
              <li key={d.pcode}>
                <button type="button" onClick={() => selectPlace(d)} className="w-full min-h-11 rounded-lg border border-rk-line bg-rk-surface px-3 text-left text-[14px] font-semibold text-rk-forest hover:border-rk-brand hover:bg-rk-brand-soft">
                  {placeName(d, bn)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  }
  if (current.level === 1) {
    const ds = districtsOf(current.pcode);
    return (
      <section aria-labelledby="rk-region-title" className="space-y-3">
        <h2 id="rk-region-title" className="text-[15px] font-bold text-rk-forest">{tr(`${ds.length} districts`, `${n(ds.length)}টি জেলা`)}</h2>
        <ul className="flex flex-wrap gap-1.5">
          {counts.map(({ c, count }) => (
            <li key={c.id} className="inline-flex items-center gap-1.5 rounded-full border border-rk-line bg-rk-surface px-2.5 py-1 text-[13px]">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ background: c.color }} /> <strong>{n(count)}</strong> {bn ? c.label.bn : c.label.en}
            </li>
          ))}
        </ul>
        <ul className="divide-y divide-rk-line rounded-xl border border-rk-line bg-rk-surface">
          {ds.map((d) => {
            const v = valueOf(d.pcode);
            return (
              <li key={d.pcode}>
                <button type="button" onClick={() => selectPlace(d)} className="w-full min-h-11 px-3 py-2 flex items-center gap-3 text-left hover:bg-rk-secondary">
                  <span aria-hidden="true" className={`h-3 w-3 rounded-sm border ${isNodata(layer, v.cls) ? "border-dashed border-rk-muted" : "border-black/10"}`} style={{ background: classColor(layer, v.cls) }} />
                  <span className="flex-1 text-[14px] font-semibold text-rk-forest">{placeName(d, bn)}</span>
                  <span className="text-[13px] text-rk-muted">{bn ? v.text.bn : v.text.en}</span>
                  <ChevronRight className="w-4 h-4 text-rk-muted" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }
  const district = sel.district!;
  const ups = upazilasOf(district.pcode);
  return (
    <section aria-labelledby="rk-region-title" className="space-y-3">
      <h2 id="rk-region-title" className="sr-only">{tr("District information", "জেলার তথ্য")}</h2>
      {current.level === 3 && (
        <p className="rounded-xl bg-rk-secondary px-3 py-2 text-[13px] text-rk-ink">
          {tr(
            `Rokkha's data is made per district. ${current.name} shows ${placeName(district, false)} district's values; tap a spot to check modelled depth and past flooding there.`,
            `রক্ষার তথ্য জেলা-ভিত্তিক। ${current.name} এ ${placeName(district, true)} জেলার মান দেখানো হচ্ছে; নির্দিষ্ট জায়গার জন্য মানচিত্রে চাপ দিন।`
          )}
        </p>
      )}
      {DistrictFacts({ pcode: district.pcode })}
      {current.level === 2 && ups.length > 0 && (
        <div>
          <h3 className="text-[13px] font-bold text-rk-forest">{tr(`Upazilas in ${placeName(district, false)}`, `${placeName(district, true)} জেলার উপজেলা`)}</h3>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {ups.map((u) => (
              <li key={u.pcode}>
                <button type="button" onClick={() => selectPlace(u)} className="min-h-9 rounded-lg border border-rk-line bg-rk-surface px-2.5 text-[13px] font-semibold text-rk-forest hover:border-rk-brand hover:bg-rk-brand-soft">
                  {placeName(u, bn)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

const TAB_LABELS = {
  status: { en: "Status", bn: "অবস্থা" },
  layers: { en: "Map layers", bn: "মানচিত্রের স্তর" },
};

// Level badges shown next to the forecast layer in the layer list (palette colour + level name).
const alertBadge = (cls: string) => {
  const lev = levelOfCls(cls);
  return lev == null ? null : levelBadge(lev, "ml-auto");
};

// Summary of the chosen day: counts per level, what changed since the day before, District Status Overview, Highest Risk & Donut chart.
const DaySummary = () => {
  const changes = Array.from(levels.entries())
    // A district with no forecast the day before is not "up from Low": it is left out of the comparison.
    .flatMap(([pc, l]) => {
      const was = prevDayData.levels.get(pc);
      return was === undefined ? [] : [{ pc, l, was }];
    })
    .filter((x) => x.l !== x.was);
  const up = changes.filter((x) => x.l > x.was).sort((a, b) => b.l - a.l || (dayData.prob.get(b.pc) ?? 0) - (dayData.prob.get(a.pc) ?? 0));
  const down = changes.filter((x) => x.l < x.was).sort((a, b) => a.l - b.l);
  const noChangeCount = Math.max(0, scenario.covered - up.length - down.length);

  const sortedByProb = Array.from(dayData.prob.entries()).sort((a, b) => b[1] - a[1]);

  const open = (pc: string) => {
    const p = byPcode.get(pc);
    if (p) selectPlace(p);
  };

  const notCovered = Math.max(0, (DISTRICTS.length || 64) - scenario.covered);

  return (
    <section aria-labelledby="rk-day-summary" className="space-y-2.5">
      {/* Today Summary (clean, borderless section matching reference) */}
      <div className="px-0.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h2 id="rk-day-summary" className="text-[14px] font-bold text-rk-forest">
            {offsetLabel(dayData.offset)} · {shortDay(day)}
          </h2>
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-rk-muted">
            {dayData.offset > 0 ? tr("Forecast", "পূর্বাভাস") : dayData.offset === 0 ? tr("Today", "আজ") : tr("Past day", "অতীত দিন")}
          </span>
        </div>

        <p className="mt-1.5 flex items-center gap-1 text-[11.5px] text-rk-muted">
          <span>{tr(`${scenario.covered} districts · ${notCovered} not covered`, `${n(scenario.covered)}টি জেলা · ${n(notCovered)}টি আওতার বাইরে`)}</span>
          <Info className="w-3.5 h-3.5 text-rk-muted/70 shrink-0" aria-hidden="true" />
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-md bg-[#FDECEC] px-2 py-0.5 font-semibold text-[#B91C1C]">
            ▲ {n(up.length)} {tr("went up", "বেড়েছে")}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-[#EAF7EF] px-2 py-0.5 font-semibold text-[#156B3D]">
            ▼ {n(down.length)} {tr("went down", "কমেছে")}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-rk-secondary px-2 py-0.5 font-medium text-rk-muted">
            — {noChangeCount === scenario.covered ? tr("No change", "পরিবর্তন নেই") : `${n(noChangeCount)} ${tr("same", "একই")}`}
          </span>
          <span className="ml-auto text-[10.5px] text-rk-muted">{tr("vs yesterday", "গতকালের তুলনায়")}</span>
        </div>
      </div>

      {/* District Status Overview */}
      <div className="rounded-2xl border border-rk-line bg-white p-3 shadow-sm">
        <h3 className="text-[13px] font-bold text-rk-forest">{tr("District Status Overview", "জেলার অবস্থা বিবরণী")}</h3>
        <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
          {(showAllDistricts ? sortedByProb : sortedByProb.slice(0, 7)).map(([pc]) => {
            const l = levels.get(pc) ?? 0;
            return (
              <button
                key={pc}
                type="button"
                onClick={() => open(pc)}
                className="flex items-center justify-between gap-1.5 rounded-lg px-1 py-0.5 text-left hover:bg-rk-secondary/60 transition-colors min-w-0"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: LEVELS[l].color }} />
                  <span className="truncate text-[12px] font-semibold text-rk-forest">{districtName(pc)}</span>
                </span>
                {levelBadge(l)}
              </button>
            );
          })}
          {!showAllDistricts && (
            <button
              type="button"
              onClick={() => setShowAllDistricts(true)}
              className="flex items-center justify-end text-[11.5px] font-semibold text-[#165B43] hover:underline px-1 py-0.5"
            >
              {tr("View all districts →", "সব জেলা দেখুন →")}
            </button>
          )}
        </div>
        {showAllDistricts && (
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={() => setShowAllDistricts(false)}
              className="text-[11.5px] font-semibold text-[#165B43] hover:underline"
            >
              {tr("Show fewer districts", "কম জেলা দেখুন")}
            </button>
          </div>
        )}
      </div>

    </section>
  );
};

const PanelBody = ({ only }: { only?: "status" | "layers" } = {}) => {
  const statusContent = (
    <div className="space-y-3">
      {selStation && StationPanel()}
      {selRiver && !selStation && RiverPanel()}
      {point && PointPanel()}

      {/* Forecast day picker (clamped to the demo window) */}
      <div className="rounded-2xl border border-rk-line bg-white px-3 py-2.5 shadow-sm">
        <div className="flex items-center gap-2">
          <button type="button" disabled={day <= scenario.start} onClick={() => setDay(addDays(day, -1))} className="h-8 w-8 rounded-lg border border-rk-line bg-rk-page inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary disabled:opacity-40" aria-label={tr("Previous day", "আগের দিন")}>
            <ChevronDown className="w-4 h-4 rotate-90" aria-hidden="true" />
          </button>
          <CalendarDatePicker
            selectedDate={day}
            today={today}
            minDate={scenario.start}
            maxDate={scenario.end}
            onChangeDate={(d) => setDay(d)}
            lang={lang}
          >
            <button
              type="button"
              className="flex-1 text-center py-0.5 px-2 rounded-lg hover:bg-rk-secondary/70 transition-colors cursor-pointer group"
              aria-label={tr("Select forecast date from calendar", "ক্যালেন্ডার থেকে পূর্বাভাসের তারিখ নির্বাচন করুন")}
            >
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-rk-muted inline-flex items-center justify-center gap-1">
                <CalendarIcon className="w-3 h-3 text-rk-brand group-hover:scale-110 transition-transform" aria-hidden="true" />
                <span>{tr("Forecast day", "পূর্বাভাসের দিন")}</span>
              </p>
              <p className="text-[14px] font-bold text-rk-forest leading-tight mt-0.5">
                {dateLabel} · {offsetLabel(dayData.offset)}
              </p>
            </button>
          </CalendarDatePicker>
          <button type="button" disabled={day >= scenario.end} onClick={() => setDay(addDays(day, 1))} className="h-8 w-8 rounded-lg border border-rk-line bg-rk-page inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary disabled:opacity-40" aria-label={tr("Next day", "পরের দিন")}>
            <ChevronDown className="w-4 h-4 -rotate-90" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-[11px] text-rk-muted" aria-live="polite">
          {dataStatusPill()}
          <span>{freshness}</span>
        </div>
      </div>

      {!point && !selStation && !sel.district && DaySummary()}

      {(!only || current) && RegionPanel()}
    </div>
  );

  const LAYER_META: Partial<Record<LayerId, { desc: { en: string; bn: string } }>> = {
    forecast: {
      desc: { en: "District chance a satellite pass sees unusual flooding", bn: "স্যাটেলাইটে জেলায় অস্বাভাবিক বন্যা দেখার সম্ভাবনা" },
    },
    observed: {
      desc: { en: "Sentinel-1 radar: latest pass and its date", bn: "সেন্টিনেল-১ রাডার: সর্বশেষ ছবি ও তার তারিখ" },
    },
    history: {
      desc: { en: "Historical flood inundation archive", bn: "অতীতের বন্যার আর্কাইভ" },
    },
    hazard: {
      desc: { en: "Hydrological floodplain hazard mapping", bn: "নদী-প্লাবনভূমির ঝুঁকি মানচিত্র" },
    },
    rain: {
      desc: { en: "Accumulated rainfall observations", bn: "সঞ্চিত বৃষ্টিপাতের তথ্য" },
    },
    rainfc: {
      desc: { en: "Short-range precipitation forecast", bn: "স্বল্পমেয়াদী বৃষ্টির পূর্বাভাস" },
    },
    river: {
      desc: { en: "Modelled river flow vs its 30-day average", bn: "মডেলের নদী-প্রবাহ বনাম ৩০ দিনের গড়" },
    },
  };

  const layerIcon = (id: LayerId) => {
    if (id === "forecast") return <TrendingUp className="w-4 h-4 text-[#165B43] shrink-0" aria-hidden="true" />;
    if (id === "observed") return <Satellite className="w-4 h-4 text-rk-muted shrink-0" aria-hidden="true" />;
    if (id === "history") return <CalendarIcon className="w-4 h-4 text-rk-muted shrink-0" aria-hidden="true" />;
    if (id === "hazard" || id === "river") return <Waves className="w-4 h-4 text-rk-muted shrink-0" aria-hidden="true" />;
    return <Droplets className="w-4 h-4 text-rk-muted shrink-0" aria-hidden="true" />;
  };

  const layersContent = (
    <div className="space-y-3">
      {(() => {
        const sectionCls = "group overflow-hidden rounded-xl border border-rk-line bg-white";
        const summaryCls = "flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-[13.5px] font-bold text-rk-forest hover:bg-rk-secondary/50 group-open:bg-rk-brand-soft";
        const chevron = <ChevronUp className="h-4 w-4 shrink-0 rotate-180 text-rk-muted transition-transform group-open:rotate-0" aria-hidden="true" />;
        const check = (label: string, on: boolean, set: (v: boolean) => void, type: "checkbox" | "radio" = "checkbox") => (
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-[12.5px] text-rk-ink">
            <input type={type} name={type === "radio" ? "rk-river-system" : undefined} checked={on} onChange={(e) => set(e.target.checked)} className="h-4 w-4 shrink-0 accent-[#165B43]" />
            <span className="leading-tight">{label}</span>
          </label>
        );
        const off = (label: string, why: string) => (
          <label className="flex min-h-9 items-start gap-2 py-1.5 text-[12.5px] text-rk-muted">
            <input type="checkbox" disabled className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="leading-tight">{label}<span className="block text-[11px]">{why}</span></span>
          </label>
        );
        const head = (label: string) => <p className="mb-1 border-b border-rk-line pb-1 text-[11.5px] font-bold text-rk-forest">{label}</p>;
        const radios = (ids: LayerId[]) => LAYERS.filter((L) => ids.includes(L.id)).map((d) => {
          const L = getLayer(d.id); // the forecast row uses the same levels as the map
          const v = sel.district ? L.value(sel.district.pcode, data, bn) : null;
          const isSelected = layerId === L.id && !ffwcMode;
          return (
            <label key={L.id} className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-colors ${isSelected ? "border-[#165B43] bg-[#EAF7EF]/70" : "border-rk-line bg-white hover:bg-rk-secondary/50"}`}>
              <input type="radio" name="rk-layer" value={L.id} checked={isSelected} onChange={() => { setFfwcMode(false); setLayerId(L.id); }} className="h-4 w-4 shrink-0 accent-[#165B43]" />
              {layerIcon(L.id)}
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-bold leading-tight text-rk-forest">{bn ? L.label.bn : L.label.en}</span>
                <span className="mt-1 block">{statusBadge(L)}</span>
                {v && (
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-rk-muted">
                    <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-sm border ${isNodata(L, v.cls) ? "border-dashed" : "border-black/10"}`} style={{ background: classColor(L, v.cls) }} />
                    {bn ? v.text.bn : v.text.en}
                  </span>
                )}
              </span>
              {v ? alertBadge(v.cls) : null}
            </label>
          );
        });
        const system = (id: typeof riverFocus, label: string) => check(label, showRivers && riverFocus === id, () => { setShowRivers(true); setRiverFocus(id); }, "radio");
        return (
          <div className="space-y-2" data-testid="layers-menu">
            <div className="space-y-1.5">{radios(["situation"])}</div>
            <details open className={sectionCls}>
              <summary className={summaryCls}>{tr("Basic layers", "মূল স্তর")}{chevron}</summary>
              <div className="grid grid-cols-2 gap-x-3 gap-y-4 p-3">
                <fieldset>
                  <legend className="w-full">{head(tr("Administrative", "প্রশাসনিক"))}</legend>
                  {check(tr("Divisions", "বিভাগ"), showDivisions, setShowDivisions)}
                  {check(tr("Districts", "জেলা"), showDistricts, setShowDistricts)}
                  {check(tr("Upazilas", "উপজেলা"), showUpazilas, setShowUpazilas)}
                  {!sel.district && showUpazilas && <p className="pl-6 text-[11px] leading-tight text-rk-muted">{tr("Drawn when you pick a district", "জেলা বেছে নিলে আঁকা হয়")}</p>}
                  {off(tr("Unions", "ইউনিয়ন"), tr("Not available", "নেই"))}
                </fieldset>
                <fieldset>
                  <legend className="w-full">{head(tr("Map", "মানচিত্র"))}</legend>
                  {check(tr("River-flow stations", "নদী-প্রবাহ স্টেশন"), showStations, (v) => { setShowStations(v); if (!v) setSelStation(null); })}
                  {check(tr("Place names", "জায়গার নাম"), showPlaces, setShowPlaces)}
                  {check(tr("Terrain", "ভূপ্রকৃতি"), showTerrain, setShowTerrain)}
                  {check(tr("Government shelters (DDM)", "সরকারি আশ্রয়কেন্দ্র (ডিডিএম)"), showOfficialShelters, setShowOfficialShelters)}
                  {showOfficialShelters && <p className="px-1 text-[11.5px] leading-snug text-rk-muted" role="status">{officialShelterNote ?? tr("Loading…", "আনা হচ্ছে…")}</p>}
                  {off(tr("Water-level gauges", "পানির উচ্চতা গেজ"), tr("In Rain & rivers. No station positions for the map yet", "বৃষ্টি ও নদী পাতায় আছে। মানচিত্রের জন্য স্টেশনের অবস্থান নেই"))}
                </fieldset>
                <fieldset>
                  <legend className="w-full">{head(tr("Rivers", "নদী"))}</legend>
                  {check(tr("Show rivers", "নদী দেখান"), showRivers, setShowRivers)}
                  {check(tr("All mapped rivers (OpenStreetMap)", "সব চিহ্নিত নদী (ওপেনস্ট্রিটম্যাপ)"), showAllRivers, setShowAllRivers)}
                  {showAllRivers && <p className="px-1 text-[11.5px] leading-snug text-rk-muted">{tr("Simplified to about 100 m from © OpenStreetMap contributors (ODbL), Dec 2026. Not a survey map.", "© ওপেনস্ট্রিটম্যাপ অবদানকারীদের তথ্য (ODbL), ডিসে ২০২৬, প্রায় ১০০ মিটারে সরল করা। জরিপ মানচিত্র নয়।")}</p>}
                  {system(null, tr("All rivers", "সব নদী"))}
                  {system("brahmaputra", tr("Brahmaputra–Jamuna", "ব্রহ্মপুত্র–যমুনা"))}
                  {system("ganges", tr("Ganges–Padma", "গঙ্গা–পদ্মা"))}
                  {system("meghna", tr("Meghna", "মেঘনা"))}
                </fieldset>
                <fieldset>
                  <legend className="w-full">{head(tr("Basins", "অববাহিকা"))}</legend>
                  {off(tr("Brahmaputra", "ব্রহ্মপুত্র"), tr("Waiting for a data licence", "তথ্যের লাইসেন্সের অপেক্ষায়"))}
                  {off(tr("Ganges", "গঙ্গা"), tr("Waiting for a data licence", "তথ্যের লাইসেন্সের অপেক্ষায়"))}
                  {off(tr("Meghna", "মেঘনা"), tr("Waiting for a data licence", "তথ্যের লাইসেন্সের অপেক্ষায়"))}
                  {off(tr("South-eastern hills", "দক্ষিণ-পূর্ব পাহাড়ি"), tr("Waiting for a data licence", "তথ্যের লাইসেন্সের অপেক্ষায়"))}
                </fieldset>
              </div>
            </details>

            <details open className={sectionCls}>
              <summary className={summaryCls}>{tr("Inundation map", "প্লাবন মানচিত্র")}{chevron}</summary>
              <div className="space-y-1.5 p-2.5">
                {radios(["forecast", "observed", "history", "hazard"])}
                <label className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl border px-2.5 py-2 transition-colors ${ffwcMode ? "border-[#165B43] bg-[#EAF7EF]/70" : "border-rk-line bg-white hover:bg-rk-secondary/50"}`}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <input type="checkbox" checked={ffwcMode} onChange={(e) => setFfwcMode(e.target.checked)} className="h-4 w-4 rounded accent-[#165B43]" />
                    <FileText className="h-4 w-4 shrink-0 text-rk-muted" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-bold leading-tight text-rk-forest">{tr("Flood History", "বন্যার ইতিহাস")}</span>
                      <span className="mt-0.5 block text-[11px] text-rk-muted">{tr("Recorded major floods, by year", "নথিভুক্ত বড় বন্যা, বছর অনুযায়ী")}</span>
                    </span>
                  </span>
                  {ffwcMode && <FfwcYearSelect year={ffwcYear} onChange={setFfwcYear} bn={bn} />}
                </label>
                {UNAVAILABLE_LAYERS.filter((u) => u.group === "flood").map((u) => (
                  <div key={u.label.en} className="rounded-xl border border-dashed border-rk-line bg-rk-page/40 px-2.5 py-2">
                    <p className="text-[12.5px] font-bold text-rk-forest">{bn ? u.label.bn : u.label.en}</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-rk-muted"><Ban className="mr-1 inline h-3 w-3" aria-hidden="true" />{tr("Not available. ", "নেই। ")}{bn ? u.why.bn : u.why.en}</p>
                  </div>
                ))}
              </div>
            </details>

            <details open={layerId === "rain" || layerId === "rainfc"} className={sectionCls}>
              <summary className={summaryCls}>{tr("Rainfall distribution map", "বৃষ্টিপাতের মানচিত্র")}{chevron}</summary>
              <div className="space-y-1.5 p-2.5">{radios(["rain", "rainfc"])}</div>
            </details>

            <details open={layerId === "river"} className={sectionCls}>
              <summary className={summaryCls}>{tr("River flow by district", "জেলাভিত্তিক নদীর প্রবাহ")}{chevron}</summary>
              <div className="space-y-1.5 p-2.5">{radios(["river"])}</div>
            </details>

            <details className={sectionCls}>
              <summary className={summaryCls}>{tr("Watersheds and flowpath", "জলবিভাজিকা ও প্রবাহপথ")}{chevron}</summary>
              <p className="p-3 text-[12px] leading-snug text-rk-muted">{tr("Not available on the public map yet. The basin data we have is waiting for its licence to be cleared.", "পাবলিক মানচিত্রে এখনো নেই। আমাদের অববাহিকার তথ্য লাইসেন্স অনুমোদনের অপেক্ষায় আছে।")}</p>
            </details>

            <details className={sectionCls}>
              <summary className={summaryCls}>{tr("Forecast trends", "পূর্বাভাসের ধারা")}{chevron}</summary>
              <div className="p-3 text-[12px] leading-snug text-rk-muted">
                {tr("See how each district's chance rises and falls over the week.", "সপ্তাহজুড়ে প্রতিটি জেলার সম্ভাবনা কীভাবে ওঠানামা করে দেখুন।")}
                <a href="/alerts" className="mt-2 flex min-h-10 items-center justify-center rounded-xl border border-rk-line bg-white text-[13px] font-bold text-rk-forest hover:bg-rk-secondary">{tr("Open Alerts", "সতর্কতা খুলুন")}</a>
              </div>
            </details>
          </div>
        );
      })()}

      {/* Bottom Layer Opacity & Reset Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rk-line bg-white px-3 py-2 shadow-sm text-[11.5px]">
        <label className="flex items-center gap-2 font-semibold text-rk-forest">
          <span>{tr("Layer Opacity:", "স্বচ্ছতা:")} {n(layerOpacity)}%</span>
          <input
            type="range"
            min={25}
            max={100}
            value={layerOpacity}
            onChange={(e) => {
              const val = Number(e.target.value);
              setLayerOpacity(val);
              const m = mapRef.current;
              if (m && m.getLayer("district-fill")) {
                const op = val / 100;
                const hov = ["boolean", ["feature-state", "hover"], false];
                m.setPaintProperty("district-fill", "fill-opacity", ["case", hov, Math.min(1, op + 0.08), ["boolean", ["feature-state", "dim"], false], op * 0.45, op]);
              }
            }}
            className="w-20 accent-[#165B43] cursor-pointer"
          />
        </label>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setLayerId("situation");
              setFfwcMode(false);
              setShowDivisions(true);
              setShowDistricts(true);
              setShowUpazilas(true);
              setRiverFocus(null);
              setLayerOpacity(85);
              const m = mapRef.current;
              if (m && m.getLayer("district-fill")) {
                const hov = ["boolean", ["feature-state", "hover"], false];
                m.setPaintProperty("district-fill", "fill-opacity", ["case", hov, 0.96, ["boolean", ["feature-state", "dim"], false], 0.4, 0.92]);
              }
            }}
            className="inline-flex items-center gap-1 font-semibold text-rk-forest hover:text-[#165B43]"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            {tr("Reset layers", "রিসেট")}
          </button>
          <button
            type="button"
            onClick={() => (setPanelTab("status"), setDrawer("summary"))}
            className="inline-flex items-center gap-1 font-semibold text-rk-forest hover:text-[#165B43]"
          >
            <Info className="w-3.5 h-3.5" aria-hidden="true" />
            {tr("Layer guide", "নির্দেশিকা")}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col h-full">
      {/* Tabs (phone sheet); the desktop drawers show one part each */}
      {!only && <div className="flex gap-1 p-1 rounded-xl bg-[#F4F1EA] mb-3">
        {(["status", "layers"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setPanelTab(tab)}
            className={`flex-1 h-9 rounded-lg text-[13px] font-semibold transition-colors ${panelTab === tab ? "bg-[#165B43] text-white shadow-sm" : "text-rk-muted hover:text-rk-forest"}`}
          >
            {bn ? TAB_LABELS[tab].bn : TAB_LABELS[tab].en}
          </button>
        ))}
      </div>}
      {(only ?? panelTab) === "status" ? statusContent : layersContent}
    </div>
  );
};

const placeTitle = current ? placeName(current, bn) : tr("Bangladesh", "বাংলাদেশ");

// ---- "Situation now": the default colours, from real data only ----
const isNow = layerId === "situation" && !ffwcMode;
const nowCounts = new Map<string, number>();
if (isNow) for (const d of DISTRICTS) { const c = layer.value(d.pcode, data, bn).cls; nowCounts.set(c, (nowCounts.get(c) ?? 0) + 1); }
const nowLoading = realForecast === null || satellite === null || rainForecast === null;
const dateOnly = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dhaka" });
const passDates = Array.from(satellite?.values() ?? []).map((r) => r.observation?.date).filter((x): x is string => !!x).sort();
const rainAt = Array.from(rainForecast?.values() ?? []).map((r) => r.fetched_at).filter((x): x is string => !!x).sort().pop();
const nowSources = [
  { name: tr("Satellite flood observation", "স্যাটেলাইটে বন্যা পর্যবেক্ষণ"), when: passDates.length ? tr(`Newest pass ${dateOnly(passDates[passDates.length - 1])}`, `সর্বশেষ ছবি ${dateOnly(passDates[passDates.length - 1])}`) : tr("No pass stored", "কোনো ছবি নেই") },
  { name: tr("Model forecast and river flow", "মডেলের পূর্বাভাস ও নদীর প্রবাহ"), when: realForecast?.day ? tr(`For ${dateOnly(realForecast.day)}`, `${dateOnly(realForecast.day)}-এর জন্য`) : tr("No recent forecast stored", "সাম্প্রতিক পূর্বাভাস নেই") },
  { name: tr("Rain forecast, 72 hours", "বৃষ্টির পূর্বাভাস, ৭২ ঘণ্টা"), when: rainAt ? tr(`Updated ${dateOnly(rainAt)}`, `হালনাগাদ ${dateOnly(rainAt)}`) : tr("No forecast stored", "কোনো পূর্বাভাস নেই") },
];
const nowUrgent = (nowCounts.get("flooded") ?? 0) + (nowCounts.get("danger") ?? 0);
const nowWatch = (nowCounts.get("ready") ?? 0) + (nowCounts.get("rain") ?? 0) + (nowCounts.get("river") ?? 0);
const nowHeadline = nowLoading
  ? tr("Loading the latest data…", "সর্বশেষ তথ্য লোড হচ্ছে…")
  : (nowCounts.get("snone") ?? 0) >= (DISTRICTS.length || 64)
    ? tr("No recent data to colour the map", "মানচিত্র রঙ করার মতো সাম্প্রতিক তথ্য নেই")
    : nowUrgent > 0
      ? tr(`${nowUrgent} ${nowUrgent === 1 ? "district needs" : "districts need"} attention now`, `${n(nowUrgent)}টি জেলায় এখন নজর দরকার`)
      : nowWatch > 0
        ? tr(`${nowWatch} ${nowWatch === 1 ? "district" : "districts"} to keep an eye on`, `${n(nowWatch)}টি জেলায় নজর রাখুন`)
        : tr("No flooding signs in the latest data", "সর্বশেষ তথ্যে বন্যার লক্ষণ নেই");

// ---- Headline numbers for the chosen day (all from the same day data as the pins and the legend) ----
const dangerList = Array.from(dayData.prob.entries())
  .filter(([pc]) => levels.get(pc) === 2)
  .sort((a, b) => b[1] - a[1]);
const dangerCount = dayData.counts[2];
const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { weekday: "long", timeZone: "UTC" });
const peakDay = scenario.days
  .filter((d) => d.date > day)
  .reduce<DemoDay | null>((best, d) => (d.counts[2] > dangerCount && (!best || d.counts[2] > best.counts[2]) ? d : best), null);
const isTodayChosen = day === today;
const hasForecast = dayData.prob.size > 0;
const headline = !hasForecast
  ? tr("No forecast was issued for this day", "এই দিনের জন্য কোনো পূর্বাভাস দেওয়া হয়নি")
  : dangerCount === 0
    ? isTodayChosen ? tr("No district is in danger today", "আজ কোনো জেলা বিপদে নেই") : tr(`No district is in danger on ${shortDay(day)}`, `${shortDay(day)} কোনো জেলা বিপদে নেই`)
    : isTodayChosen
      ? tr(`${dangerCount} ${dangerCount === 1 ? "district is" : "districts are"} in danger today`, `আজ ${n(dangerCount)}টি জেলা বিপদে আছে`)
      : tr(`${dangerCount} ${dangerCount === 1 ? "district is" : "districts are"} in danger on ${shortDay(day)}`, `${shortDay(day)} ${n(dangerCount)}টি জেলা বিপদে`);
const peakLine = !hasForecast
  ? null
  : peakDay
    ? tr(`It could reach ${peakDay.counts[2]} by ${weekdayOf(peakDay.date)}.`, `${weekdayOf(peakDay.date)} নাগাদ এটি ${n(peakDay.counts[2])}-এ পৌঁছাতে পারে।`)
    : scenario.days.some((d) => d.date > day)
      ? tr("No later day in this forecast is higher.", "এই পূর্বাভাসে পরের কোনো দিন এর চেয়ে বেশি নয়।")
      : null;
const botFacts: MapFacts = {
  dayLabel: shortDay(day),
  isToday: isTodayChosen,
  danger: dangerList.map(([pc, p]) => ({ name: districtName(pc), chance: p })),
  getReady: dayData.counts[1],
  peak: peakDay ? { weekday: weekdayOf(peakDay.date), count: peakDay.counts[2] } : null,
  daysAhead: scenario.days.filter((d) => d.date > day).length,
  simulated: week.simulated,
  covered: hasForecast,
};
const maxDanger = Math.max(1, ...scenario.days.map((d) => d.counts[2]));
const upCount = Array.from(levels.entries()).filter(([pc, l]) => { const was = prevDayData.levels.get(pc); return was !== undefined && l > was; }).length;
const downCount = Array.from(levels.entries()).filter(([pc, l]) => { const was = prevDayData.levels.get(pc); return was !== undefined && l < was; }).length;
const sinceYesterday = !hasForecast
  ? null
  : upCount === 0 && downCount === 0
    ? tr("Since yesterday: no district changed level.", "গতকালের পর থেকে: কোনো জেলার মাত্রা বদলায়নি।")
    : tr(
        `Since yesterday: ${upCount} ${upCount === 1 ? "district" : "districts"} went up a level, ${downCount === 0 ? "none" : downCount} went down.`,
        `গতকালের পর থেকে: ${n(upCount)}টি জেলার মাত্রা বেড়েছে, ${downCount === 0 ? "কমেনি কোনোটিরই" : `${n(downCount)}টির কমেছে`}।`
      );
const totalDistricts = DISTRICTS.length || 64;
const pctOf = (x: number) => n(Math.round(x * 100));
const hasSelection = !!(current || point || selStation || selRiver);
const toggleDrawer = (d: "summary" | "layers" | "divisions") => setDrawer((cur) => (cur === d ? null : d));
const barButton = (d: "summary" | "layers" | "divisions", label: string, Icon: typeof Menu) => (
  <button
    type="button"
    onClick={() => toggleDrawer(d)}
    aria-pressed={drawer === d}
    aria-label={label}
    title={label}
    className={`h-11 w-11 rounded-xl inline-flex items-center justify-center transition-colors ${drawer === d ? "bg-rk-brand text-white" : "text-rk-forest hover:bg-rk-secondary"}`}
  >
    <Icon className="w-5 h-5" aria-hidden="true" />
  </button>
);

// The district legend: counts per level with the model's own thresholds (forecast layer); other layers keep their own key.
const LegendCard = () => (
  <div className="rounded-2xl border border-rk-line bg-white p-3.5 shadow-[var(--rk-shadow-float)]">
    {isNow ? (
      <div data-testid="situation-legend">
        <h2 className="text-[15px] font-bold text-rk-forest">{tr("Situation now", "এখনকার পরিস্থিতি")}</h2>
        <ul className="mt-2 space-y-1.5 text-[13.5px]">
          {layer.classes.map((c) => (
            <li key={c.id} className="flex items-center gap-2">
              <span aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 rounded ${c.nodata ? "border border-dashed border-rk-muted" : ""}`} style={{ background: c.color }} />
              <span className="flex-1 leading-tight text-rk-ink">{bn ? c.label.bn : c.label.en}</span>
              <span className="font-bold text-rk-forest">{n(nowCounts.get(c.id) ?? 0)}</span>
            </li>
          ))}
        </ul>
      </div>
    ) : layerId === "forecast" && !ffwcMode ? (
      <>
        <h2 className="text-[15px] font-bold text-rk-forest">{isTodayChosen ? tr("Districts today", "আজ জেলাগুলো") : tr(`Districts on ${shortDay(day)}`, `${shortDay(day)} জেলাগুলো`)}</h2>
        <ul className="mt-2 space-y-1.5 text-[14px]">
          {([
            { l: 2 as Level, range: tr(`over ${pctOf(THRESHOLDS.alert)}%`, `${pctOf(THRESHOLDS.alert)}%-এর বেশি`) },
            { l: 1 as Level, range: `${pctOf(THRESHOLDS.watch)}–${pctOf(THRESHOLDS.alert)}%` },
            { l: 0 as Level, range: tr(`under ${pctOf(THRESHOLDS.watch)}%`, `${pctOf(THRESHOLDS.watch)}%-এর কম`) },
          ]).map(({ l, range }) => (
            <li key={l} className="flex items-center gap-2">
              <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full" style={{ background: LEVELS[l].color }} />
              <span className="flex-1 text-rk-forest"><strong className="font-semibold">{levelName(l)}</strong>, <span className="text-rk-muted">{range}</span></span>
              <span className="font-bold text-rk-forest">{n(dayData.counts[l])}</span>
            </li>
          ))}
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full border border-dashed border-rk-muted" style={{ background: NOT_COVERED_COLOR }} />
            <span className="flex-1 text-rk-muted">{tr("No data", "তথ্য নেই")}</span>
            <span className="font-bold text-rk-forest">{n(Math.max(0, totalDistricts - dayData.counts[0] - dayData.counts[1] - dayData.counts[2]))}</span>
          </li>
        </ul>
      </>
    ) : (
      Legend({ compact: true })
    )}
  </div>
);

const goToMap = () => document.querySelector(".rk-map-shell")?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
function PhoneStatus() {
  if (isNow) return null;
  const pointDistrict = point && pointResult && !pointResult.loading && !pointResult.failed ? (pointResult.place?.district?.pcode ?? pointResult.check?.district?.pcode) : undefined;
  const focus = sel.district?.pcode ?? pointDistrict ?? dangerList[0]?.[0] ?? Array.from(dayData.prob.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  const lev = focus ? levels.get(focus) : undefined;
  if (!focus || lev == null) return null;
  const kind = lev === 2 ? "danger" : lev === 1 ? "get_ready" : "no_significant_risk";
  const name = districtName(focus);
  const title = lev === 2 ? tr(`${name} is in danger`, `${name} বিপদে আছে`) : lev === 1 ? tr(`${name}: get ready`, `${name}: প্রস্তুত থাকুন`) : tr(`${name}: low risk`, `${name}: কম ঝুঁকি`);
  const when = isTodayChosen ? tr("today", "আজ") : tr(`on ${shortDay(day)}`, `${shortDay(day)}`);
  const todo = ACTIONS[kind].slice(0, 3);
  return (
    <section data-testid="phone-status" aria-label={tr("Status for your area", "আপনার এলাকার অবস্থা")} className="lg:hidden space-y-3 px-3 pt-3 pb-4">
      <div className={`rounded-2xl border-2 p-4 ${TONE[kind].band}`}>
        <h2 className="text-[24px] font-extrabold leading-tight text-rk-forest">{title}</h2>
        <p className="mt-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[14px] font-bold" style={{ background: LEVELS[lev].color, color: LEVELS[lev].on }}>
          {LEVELS[lev].en} · {LEVELS[lev].bn}
        </p>
        <p className="mt-2 text-[16px] text-rk-ink">
          {tr(`${chanceText(dayData.prob.get(focus))} chance of unusual flood water ${when}.`, `${when} অস্বাভাবিক বন্যার পানি দেখা যাওয়ার সম্ভাবনা ${chanceText(dayData.prob.get(focus))}।`)}
        </p>
        <p className="mt-1 text-[14px] text-rk-muted">{week.simulated ? tr("Simulated scenario. Not an official warning.", "সিমুলেটেড পরিস্থিতি। সরকারি সতর্কবার্তা নয়।") : tr("Not an official warning.", "সরকারি সতর্কবার্তা নয়।")}</p>
      </div>
      <div className="rounded-2xl border border-rk-line bg-white p-4">
        <h3 className="text-[16px] font-bold text-rk-forest">{tr("Do this now", "এখনই করুন")}</h3>
        <ul className="mt-2 space-y-2">
          {todo.map((a, i) => (
            <li key={i}>
              <label className="flex min-h-11 items-start gap-3 text-[15px] text-rk-ink">
                <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[#165B43]" />
                <span>{bn ? a.bn : a.en}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-2">
        <button type="button" onClick={() => { locateMe(); goToMap(); }} disabled={locating} className="min-h-12 rounded-xl bg-[#165B43] px-4 text-[16px] font-bold text-white hover:bg-[#114835] inline-flex items-center justify-center gap-2">
          <MapPin className="w-5 h-5" aria-hidden="true" /> {tr("Show my nearest shelter", "আমার কাছের আশ্রয়কেন্দ্র দেখান")}
        </button>
        <button type="button" onClick={() => onRequestHelp?.()} className="min-h-12 rounded-xl bg-rk-risk-alert px-4 text-[16px] font-bold text-white inline-flex items-center justify-center gap-2" style={{ background: LEVELS[2].color }}>
          {tr("Get help now", "এখনই সাহায্য চান")}
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={goToMap} className="min-h-12 rounded-xl border border-rk-line bg-white px-3 text-[15px] font-bold text-rk-forest inline-flex items-center justify-center gap-1.5">
            <MapIcon className="w-5 h-5" aria-hidden="true" /> {tr("See the map", "মানচিত্র দেখুন")}
          </button>
          <button type="button" onClick={() => { setFfwcChatOpen(true); goToMap(); }} className="min-h-12 rounded-xl border border-rk-line bg-white px-3 text-[15px] font-bold text-rk-forest inline-flex items-center justify-center gap-1.5">
            <Bot className="w-5 h-5" aria-hidden="true" /> {tr("Ask Rokkha Bot", "রক্ষা বট")}
          </button>
        </div>
      </div>
      <p className="text-center text-[14px] font-semibold text-rk-forest">
        {tr("Life in danger? Call 999. Recorded flood warnings: 1090, press 5.", "জীবন বিপন্ন? ৯৯৯ নম্বরে ফোন করুন। রেকর্ড করা বন্যা সতর্কবার্তা: ১০৯০, ৫ চাপুন।")}
      </p>
    </section>
  );
}

return (
  <div
    className="rk-map-explorer relative"
    // Play stops on any manual interaction except pressing Play/Pause itself.
    onPointerDownCapture={(e) => {
      if (playing && !(e.target as Element).closest?.("[data-rk-play]")) setPlaying(false);
    }}
    onKeyDownCapture={(e) => {
      if (playing && !(e.target as Element).closest?.("[data-rk-play]")) setPlaying(false);
    }}
    onWheelCapture={() => playing && setPlaying(false)}
  >
    {/* Phone: the status first, the map one tap away */}
    {PhoneStatus()}

    {/* MAP: full width under the header; everything else floats on it */}
    <div className="rk-map-shell relative h-[calc(100svh-150px)] min-h-[480px] lg:h-[calc(100svh-140px)] lg:min-h-[620px] overflow-hidden border-y border-rk-line bg-[#F2F2EF]">
      {/* MapLibre's CSS makes its container position:relative, so it sits inside a positioned box. */}
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" role="region" aria-label={tr("Interactive flood map of Bangladesh", "বাংলাদেশের ইন্টারঅ্যাকটিভ বন্যা মানচিত্র")} />
      </div>
      {!ready && !mapError && (
        <div className="absolute inset-0 flex items-center justify-center bg-rk-page/80" role="status">
          <Loader2 className="w-5 h-5 animate-spin text-rk-brand mr-2" aria-hidden="true" /> <span className="text-sm text-rk-muted">{tr("Loading the map of Bangladesh…", "বাংলাদেশের মানচিত্র লোড হচ্ছে…")}</span>
        </div>
      )}
      {ffwcMode && (
        <div className="absolute bottom-3 left-3 lg:left-[72px] z-20 space-y-2">
          {ffwcError && (
            <p role="alert" className="max-w-[260px] rounded-xl border border-rk-line bg-white px-3 py-2 text-[12px] text-rk-ink shadow">
              {tr("The flood history data did not load.", "বন্যার ইতিহাসের তথ্য লোড হয়নি।")}{" "}
              <button type="button" onClick={() => { setFfwcMode(false); setTimeout(() => setFfwcMode(true), 0); }} className="font-semibold text-rk-brand-strong underline">{tr("Try again", "আবার চেষ্টা করুন")}</button>
            </p>
          )}
          <FfwcLegend bn={bn} />
        </div>
      )}
      {ffwcMode && ffwcStation && (
        <StationDetailPanel stationId={ffwcStation} year={ffwcYear} bn={bn} onClose={() => setFfwcStation(null)} onAsk={() => setFfwcChatOpen(true)} />
      )}
      {ffwcMode && !ffwcStation && ffwcDistrict && (
        <AreaPanel districtName={ffwcDistrict.name} point={ffwcDistrict.point} year={ffwcYear} bn={bn} onClose={() => setFfwcDistrict(null)} onOpenChat={() => setFfwcChatOpen(true)} />
      )}
      {ffwcMode && ffwcStation && (
        <StationDetailPanel stationId={ffwcStation} year={ffwcYear} bn={bn} onClose={() => setFfwcStation(null)} onAsk={() => setFfwcChatOpen(true)} />
      )}
      {ffwcMode && !ffwcStation && ffwcDistrict && (
        <AreaPanel districtName={ffwcDistrict.name} point={ffwcDistrict.point} year={ffwcYear} bn={bn} onClose={() => setFfwcDistrict(null)} onOpenChat={() => setFfwcChatOpen(true)} />
      )}
      {ffwcChatOpen && <FloodReportChat bn={bn} facts={isNow ? undefined : botFacts} onClose={() => setFfwcChatOpen(false)} />}
      {mapError && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center" role="alert">
          <p className="max-w-sm text-sm text-rk-ink">{tr("The interactive map could not start on this device", "এই ডিভাইসে মানচিত্র চালু হয়নি")} ({mapError}). {tr("The district list on this page still works.", "এই পাতার জেলার তালিকা তবুও কাজ করে।")}</p>
        </div>
      )}

      {/* Desktop: left icon bar */}
      <nav aria-label={tr("Map tools", "মানচিত্রের সরঞ্জাম")} className="hidden lg:flex absolute left-3 top-3 z-30 flex-col gap-1 rounded-2xl border border-rk-line bg-white p-1.5 shadow-[var(--rk-shadow-float)]">
        {barButton("summary", tr("Summary", "সারাংশ"), Menu)}
        {barButton("layers", tr("Map layers", "মানচিত্রের স্তর"), Layers)}
        {barButton("divisions", tr("Divisions", "বিভাগ"), MapIcon)}
        <button
          type="button"
          onClick={() => {
            resetToBangladesh();
            setDrawer(null);
            setLayerId("forecast");
            setFfwcMode(false);
          }}
          title={tr("Show all of Bangladesh", "পুরো বাংলাদেশ")}
          aria-label={tr("Show all of Bangladesh", "পুরো বাংলাদেশ দেখুন")}
          className="h-11 w-11 rounded-xl inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary"
        >
          <RotateCcw className="w-5 h-5" aria-hidden="true" />
        </button>
      </nav>

      {/* Top left on desktop; on a phone only the search row shows, across the top */}
      <div className="absolute left-3 right-3 top-3 z-20 lg:left-[76px] lg:right-auto lg:w-[372px] lg:rounded-2xl lg:border lg:border-rk-line lg:bg-white lg:p-3.5 lg:shadow-[var(--rk-shadow-float)]">
        <div className="hidden lg:block">
          <h1 className="text-[14px] font-semibold text-rk-muted">{placeTitle}</h1>
          {hasSelection && !drawer && <div className="mt-1 mb-1">{Breadcrumbs()}</div>}
          <p className="mt-1 text-[22px] font-extrabold leading-tight text-rk-forest">{isNow ? nowHeadline : headline}</p>
          {!isNow && peakLine && <p className="mt-0.5 text-[15px] text-rk-ink">{peakLine}</p>}
        </div>
        <div className="flex items-center gap-2 lg:mt-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 w-4 h-4 text-rk-muted" aria-hidden="true" />
          <input
            type="search"
            role="combobox"
            aria-expanded={searchOpen && results.length > 0}
            aria-controls="rk-map-search-list"
            aria-autocomplete="list"
            aria-activedescendant={searchOpen && results[activeResult] ? `rk-res-${resultKey(results[activeResult])}` : undefined}
            aria-label={tr("Search a division, district, upazila or river station", "বিভাগ, জেলা, উপজেলা বা নদী-স্টেশন খুঁজুন")}
            placeholder={tr("District, place or river station", "জেলা, স্থান বা নদী-স্টেশন")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchOpen(true);
              setActiveResult(0);
            }}
            onFocus={() => setSearchOpen(true)}
            onBlur={() => window.setTimeout(() => setSearchOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActiveResult((i) => Math.min(i + 1, results.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActiveResult((i) => Math.max(i - 1, 0)); }
              else if (e.key === "Enter" && results[activeResult]) { e.preventDefault(); chooseResult(results[activeResult]); }
              else if (e.key === "Escape") { setQuery(""); setSearchOpen(false); }
            }}
            className="h-10 w-full rounded-xl border border-rk-line bg-white/95 pl-9 pr-3 text-[13.5px] text-rk-ink shadow-[var(--rk-shadow-float)] backdrop-blur focus:outline-none focus-visible:ring-2 focus-visible:ring-rk-brand"
          />
          {searchOpen && query.trim().length >= 2 && (
            <ul id="rk-map-search-list" role="listbox" className="absolute left-0 right-0 mt-1.5 max-h-[50vh] overflow-auto rounded-xl border border-rk-line bg-white p-1 shadow-[var(--rk-shadow-float)]">
              {results.length === 0 && <li className="px-3 py-2 text-[13px] text-rk-muted">{tr("No division, district, upazila or river station of Bangladesh by that name.", "এই নামে বাংলাদেশের কোনো বিভাগ, জেলা, উপজেলা বা নদী-স্টেশন নেই।")}</li>}
              {results.map((res, i) => (
                <li key={resultKey(res)} id={`rk-res-${resultKey(res)}`} role="option" aria-selected={i === activeResult}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => chooseResult(res)} className={`w-full rounded-lg px-3 py-2 text-left ${i === activeResult ? "bg-rk-brand-soft" : "hover:bg-rk-secondary"}`}>
                    {res.type === "place" ? (
                      <>
                        <span className="block text-[14px] font-semibold text-rk-forest">{placeName(res.p, bn)}</span>
                        <span className="block text-xs text-rk-muted">
                          {bn ? LEVEL_LABEL[res.p.level].bn : LEVEL_LABEL[res.p.level].en}
                          {res.p.district ? ` · ${placeName({ level: 2, pcode: res.p.district_pcode!, name: res.p.district }, bn)}` : ""}
                          {res.p.division && res.p.level > 1 ? ` · ${placeName({ level: 1, pcode: "", name: res.p.division }, bn)}` : ""}
                        </span>
                      </>
                    ) : res.type === "river" ? (
                      <>
                        <span className="block text-[14px] font-semibold text-rk-forest">{bn ? res.r.bn || res.r.en : res.r.en || res.r.bn}</span>
                        <span className="block text-xs text-rk-muted">{tr("River (map context)", "নদী (মানচিত্রের প্রসঙ্গ)")} · ~{n(res.r.km)} {tr("km", "কিমি")}</span>
                      </>
                    ) : (
                      <>
                        <span className="flex items-center gap-1.5 text-[14px] font-semibold text-rk-forest">
                          <Activity className="w-4 h-4 text-rk-river-text" aria-hidden="true" /> {res.s.name}
                        </span>
                        <span className="block text-xs text-rk-muted">{tr("River-flow station", "নদী-প্রবাহ স্টেশন")}{res.s.river ? ` · ${res.s.river}` : ""}</span>
                      </>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
          <button
            type="button"
            onClick={locateMe}
            disabled={locating}
            title={tr("Check my location", "আমার অবস্থান যাচাই")}
            aria-label={tr("Check my location", "আমার অবস্থান যাচাই")}
            className="h-10 w-10 shrink-0 rounded-xl border border-rk-line bg-white/95 shadow-[var(--rk-shadow-float)] lg:shadow-none inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary"
          >
            {locating ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Crosshair className="w-4 h-4" aria-hidden="true" />}
          </button>
        </div>
        {!isNow && <div className="mt-2.5 hidden lg:block">{DemoChips({ bare: true })}</div>}
        <div className={isNow ? "hidden" : "hidden lg:block"}>
          {hasForecast && dangerList.length > 0 && !hasSelection && (
            <div className="mt-3 border-t border-rk-line pt-2.5">
              <h2 className="text-[14px] font-bold text-rk-forest">{tr("Danger", "বিপদ")}</h2>
              <ul className="mt-1">
                {dangerList.slice(0, 4).map(([pc, p]) => (
                  <li key={pc}>
                    <button type="button" onClick={() => { const pl = byPcode.get(pc); if (pl) selectPlace(pl); }} className="flex min-h-9 w-full items-center gap-2 rounded-lg px-1 text-left hover:bg-rk-secondary">
                      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: LEVELS[2].color }} />
                      <span className="flex-1 truncate text-[14px] font-semibold text-rk-forest">{districtName(pc)}</span>
                      <span className="text-[14px] font-bold text-rk-forest">{chanceText(p)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => { setShowAllDistricts(true); setDrawer("summary"); }} className="mt-1 min-h-9 text-[14px] font-semibold text-rk-brand-strong hover:underline">
                {tr(`View all ${totalDistricts} districts`, `সব ${n(totalDistricts)}টি জেলা দেখুন`)}
              </button>
            </div>
          )}
          {hasForecast && (
            <p className="mt-2 text-[13px] leading-snug text-rk-muted">
              {tr("% is the chance a satellite would see unusual flood water.", "% হলো স্যাটেলাইটে অস্বাভাবিক বন্যার পানি দেখা যাওয়ার সম্ভাবনা।")}
            </p>
          )}
        </div>
      </div>

      {routeMode && (
        <div className="absolute left-3 right-12 top-[68px] sm:right-auto sm:w-[340px] z-30 lg:left-[76px] lg:top-3">{RouteCard()}</div>
      )}

      {/* Phone quick actions under the zoom buttons */}
      <div className="lg:hidden absolute right-[10px] top-[132px] z-10 flex flex-col gap-1.5">
        <button type="button" onClick={resetToBangladesh} title={tr("Show all of Bangladesh", "পুরো বাংলাদেশ")} aria-label={tr("Show all of Bangladesh", "পুরো বাংলাদেশ দেখুন")} className="h-[29px] w-[29px] rounded bg-white shadow-[0_0_0_2px_rgba(0,0,0,0.1)] inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary">
          <Home className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Desktop drawers: opened from the icon bar, over the cards (they may cover the country while open) */}
      {drawer && (
        <aside
          className="hidden lg:block absolute left-[76px] top-3 bottom-3 z-30 w-[420px] overflow-y-auto rounded-2xl border border-rk-line bg-rk-page p-3.5 shadow-[var(--rk-shadow-float)]"
          aria-label={tr("Map details", "মানচিত্রের বিবরণ")}
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[16px] font-bold text-rk-forest">{drawer === "summary" ? tr("Summary", "সারাংশ") : drawer === "layers" ? tr("Map layers", "মানচিত্রের স্তর") : tr("Divisions", "বিভাগ")}</h2>
            <button type="button" onClick={() => setDrawer(null)} aria-label={tr("Close", "বন্ধ করুন")} className="h-9 w-9 rounded-lg inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary">
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          {hasSelection && drawer !== "layers" && <div className="mb-3">{Breadcrumbs()}</div>}
          {isDesktop && drawer === "summary" && isNow && !point && !selStation && !selRiver && (
            <div className="space-y-3" data-testid="situation-summary">
              {sel.district ? (
                <div className="rounded-2xl border border-rk-line bg-white p-4">
                  <h3 className="text-[20px] font-extrabold text-rk-forest">{districtName(sel.district.pcode)}</h3>
                  {(() => {
                    const v = layer.value(sel.district!.pcode, data, bn);
                    return (
                      <p className="mt-2 flex items-center gap-2 text-[14.5px] font-bold text-rk-forest">
                        <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded" style={{ background: classColor(layer, v.cls) }} />
                        {bn ? v.text.bn : v.text.en}
                      </p>
                    );
                  })()}
                  <dl className="mt-3 space-y-2.5 text-[13px]">
                    {(["observed", "rainfc"] as LayerId[]).map((id) => {
                      const L = getLayer(id);
                      const v = L.value(sel.district!.pcode, data, bn);
                      return <div key={id}><dt className="font-semibold text-rk-forest">{bn ? L.label.bn : L.label.en}</dt><dd className="text-rk-ink">{bn ? v.text.bn : v.text.en}</dd></div>;
                    })}
                    <div>
                      <dt className="font-semibold text-rk-forest">{tr("River flow vs usual", "নদীর প্রবাহ বনাম স্বাভাবিক")}</dt>
                      <dd className="text-rk-ink">{(() => { const r = realForecast?.rows.get(sel.district!.pcode)?.features?.river_vs_30d_mean; return r == null ? tr("No recent data", "সাম্প্রতিক তথ্য নেই") : tr(`×${r.toFixed(2)} of usual`, `স্বাভাবিকের ×${n(r.toFixed(2))}`); })()}</dd>
                    </div>
                  </dl>
                  <a href={`/safety?district=${sel.district.pcode}`} className="mt-4 flex min-h-11 items-center justify-center rounded-xl bg-[#165B43] text-[14px] font-bold text-white hover:bg-[#114835]">{tr("Check your safety here", "এখানে আপনার ঝুঁকি দেখুন")}</a>
                  <button type="button" onClick={() => onOpenDistrictReport?.(sel.district!.pcode, sel.district!.name)} className="mt-2 flex min-h-11 w-full items-center justify-center rounded-xl border border-rk-line text-[14px] font-bold text-rk-forest hover:bg-rk-secondary">{tr("Flood report", "বন্যার প্রতিবেদন")}</button>
                </div>
              ) : (
                <>
                  {LegendCard()}
                  <p className="text-[13px] text-rk-muted">{tr("Choose a district on the map to see what the data says about it.", "কোনো জেলার তথ্য দেখতে মানচিত্রে জেলাটি বেছে নিন।")}</p>
                </>
              )}
            </div>
          )}
          {isDesktop && drawer === "summary" && (!isNow || point || selStation || selRiver) && (
            <div className="space-y-3">
              <LegendSafetyCard />
              {PanelBody({ only: "status" })}
            </div>
          )}
          {isDesktop && drawer === "layers" && PanelBody({ only: "layers" })}
          {isDesktop && drawer === "divisions" && RegionPanel()}
          <p className="mt-3 text-[12px] text-rk-muted">{GEO_ATTRIBUTION} · © OpenStreetMap contributors</p>
        </aside>
      )}

      {/* Desktop bottom left: legend with counts and thresholds */}
      {!routeMode && !ffwcMode && (
        <div className="hidden lg:block absolute left-[76px] bottom-3 z-10 w-[300px]">{LegendCard()}</div>
      )}

      {/* Desktop top right: days with Play */}
      {isNow && !routeMode && (
        <div data-testid="situation-sources" className="hidden lg:block absolute right-3 top-3 z-20 w-[300px] rounded-2xl border border-rk-line bg-white p-3.5 shadow-[var(--rk-shadow-float)]">
          <h2 className="text-[15px] font-bold text-rk-forest">{tr("Coloured from real data", "প্রকৃত তথ্য থেকে রঙ")}</h2>
          <dl className="mt-2 space-y-2 text-[13px]">
            {nowSources.map((x) => (
              <div key={x.name}>
                <dt className="font-semibold text-rk-forest">{x.name}</dt>
                <dd className="text-rk-muted">{x.when}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[12px] leading-snug text-rk-muted">{tr("Not an official warning. Nothing unusual in the data is not the same as safe.", "সরকারি সতর্কবার্তা নয়। তথ্যে অস্বাভাবিক কিছু নেই মানেই নিরাপদ নয়।")}</p>
          <button type="button" onClick={() => setLayerId("forecast")} className="mt-2.5 min-h-10 w-full rounded-xl border border-rk-line bg-white text-[13.5px] font-bold text-rk-forest hover:bg-rk-secondary">{tr("See the simulated flood week", "সিমুলেটেড বন্যার সপ্তাহ দেখুন")}</button>
        </div>
      )}
      <div className={`${routeMode || isNow ? "hidden" : "hidden lg:block"} absolute right-3 top-3 z-20 w-[320px] rounded-2xl border border-rk-line bg-white p-3.5 shadow-[var(--rk-shadow-float)]`} role="group" aria-label={tr("Choose a forecast day", "পূর্বাভাসের দিন বেছে নিন")}>
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-[15px] font-bold text-rk-forest">{tr("Danger districts by day", "দিন অনুযায়ী বিপদের জেলা")}</h2>
          <button
            type="button"
            data-rk-play
            onClick={() => {
              if (!playing && day >= scenario.end) setDay(scenario.start);
              setPlaying((v) => !v);
            }}
            aria-pressed={playing}
            className="h-9 shrink-0 rounded-lg bg-[#165B43] px-3 text-[14px] font-semibold text-white inline-flex items-center gap-1.5 hover:bg-[#114835]"
          >
            {playing ? <Pause className="w-4 h-4" aria-hidden="true" /> : <Play className="w-4 h-4" aria-hidden="true" />}
            {playing ? tr("Pause", "থামান") : tr("Play", "চালান")}
          </button>
        </div>
        {sinceYesterday && <p className="mt-1.5 text-[14px] leading-snug text-rk-ink">{sinceYesterday}</p>}
        <ol className="mt-2 space-y-1">
          {scenario.days.map((d) => {
            const isSel = d.date === day;
            return (
              <li key={d.date}>
                <button
                  type="button"
                  onClick={() => setDay(d.date)}
                  aria-current={isSel ? "date" : undefined}
                  aria-label={`${offsetLabel(d.offset)}, ${shortDay(d.date)}: ${([0, 1, 2] as Level[]).map((l) => `${n(d.counts[l])} ${levelName(l)}`).join(", ")}`}
                  className={`flex h-8 w-full items-center gap-2 rounded-lg border px-2 text-left transition-colors ${isSel ? "border-[#165B43] bg-[#EAF7EF]" : "border-transparent hover:bg-rk-secondary"}`}
                >
                  <span className={`w-[104px] shrink-0 whitespace-nowrap text-[13px] ${isSel ? "font-bold text-[#165B43]" : "text-rk-ink"}`}>{d.offset === 0 ? tr("Today", "আজ") : `${new Date(`${d.date}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB", { weekday: "short", timeZone: "UTC" })} ${shortDay(d.date)}`}</span>
                  <span aria-hidden="true" className="h-2.5 flex-1 overflow-hidden rounded-full bg-rk-line/60">
                    <span className="block h-full rounded-full" style={{ width: `${(100 * d.counts[2]) / maxDanger}%`, background: LEVELS[2].color }} />
                  </span>
                  <span className="w-7 shrink-0 text-right text-[13px] font-bold text-rk-forest">{n(d.counts[2])}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-rk-muted">
          {dataStatusPill()}
          <span>{freshness}</span>
        </div>
      </div>

      {/* Desktop bottom right: Rokkha Bot (zoom, fullscreen and scale are MapLibre's own controls below it) */}
      {!ffwcChatOpen && (
        <button
          type="button"
          onClick={() => setFfwcChatOpen(true)}
          className="absolute bottom-[212px] right-3 z-20 hidden h-11 items-center gap-2 rounded-full bg-[#165B43] pl-3.5 pr-4 text-[14px] font-semibold text-white shadow-lg hover:bg-[#114835] lg:inline-flex"
        >
          <Bot className="w-5 h-5" aria-hidden="true" />
          {tr("Ask Rokkha Bot", "রক্ষা বটকে জিজ্ঞাসা করুন")}
        </button>
      )}

      {/* Phone: day strip */}
      <div className={`${routeMode || isNow ? "hidden" : ""} lg:hidden absolute left-2 right-2 bottom-[140px] z-10 rounded-2xl border border-rk-line bg-white/95 shadow-[var(--rk-shadow-float)] backdrop-blur px-3 pt-2 pb-2.5`} role="group" aria-label={tr("Choose a forecast day", "পূর্বাভাসের দিন বেছে নিন")}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[12px] font-bold text-rk-forest inline-flex items-center gap-1">
            {tr("Flood risk forecast", "বন্যার ঝুঁকির পূর্বাভাস")}
            <span className="font-normal text-rk-muted">({tr(`next ${forecastDays} days`, `পরবর্তী ${n(forecastDays)} দিন`)})</span>
          </span>
          {dataStatusPill()}
        </div>
        <div className="mt-2 flex items-stretch gap-2">
          <button
            type="button"
            data-rk-play
            onClick={() => {
              if (!playing && day >= scenario.end) setDay(scenario.start);
              setPlaying((v) => !v);
            }}
            aria-pressed={playing}
            className="shrink-0 w-12 rounded-xl bg-[#165B43] text-white inline-flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold hover:bg-[#114835] shadow-sm"
          >
            {playing ? <Pause className="w-4 h-4" aria-hidden="true" /> : <Play className="w-4 h-4" aria-hidden="true" />}
            {playing ? tr("Pause", "থামান") : tr("Play", "চালান")}
          </button>
          <ol className="flex flex-1 min-w-0 gap-1.5 overflow-x-auto">
            {scenario.days.map((d) => {
              const isSel = d.date === day;
              const total = d.counts.reduce((a, b) => a + b, 0) || 1;
              return (
                <li key={d.date} className={`min-w-[60px] flex-1 ${d.offset === 1 ? "ml-1 border-l border-dashed border-rk-line pl-1.5" : ""}`}>
                  <button
                    type="button"
                    onClick={() => setDay(d.date)}
                    aria-current={isSel ? "date" : undefined}
                    aria-label={`${offsetLabel(d.offset)}, ${shortDay(d.date)}: ${([0, 1, 2] as Level[]).map((l) => `${n(d.counts[l])} ${levelName(l)}`).join(", ")}`}
                    className={`w-full rounded-xl border px-1.5 py-1.5 text-center transition-colors ${isSel ? "border-[#165B43] bg-[#EAF7EF]/70 ring-1 ring-[#165B43]" : "border-transparent bg-rk-page/60 hover:bg-rk-secondary"}`}
                  >
                    <span className={`block text-[11px] font-bold leading-tight ${d.offset === 0 ? "text-[#165B43]" : "text-rk-forest"}`}>{offsetLabel(d.offset)}</span>
                    <span className="block text-[10px] text-rk-muted whitespace-nowrap mt-0.5">{shortDay(d.date)}</span>
                    <span aria-hidden="true" className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-rk-line">
                      {([0, 1, 2] as Level[]).map((l) => (
                        <span key={l} style={{ width: `${(100 * d.counts[l]) / total}%`, background: LEVELS[l].color }} />
                      ))}
                    </span>
                    <span aria-hidden="true" className="mt-1 block text-[10px] font-semibold whitespace-nowrap">
                      <span style={{ color: d.counts[2] > 0 ? "#B91C1C" : "var(--rk-muted)" }}>{n(d.counts[2])} {tr("Danger", "বিপদ")}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {picking && (
        <div className="absolute left-1/2 top-[68px] z-20 w-[min(92%,520px)] -translate-x-1/2 rounded-2xl border border-rk-brand/40 bg-rk-surface px-4 py-3 shadow-[var(--rk-shadow-float)]" role="region" aria-label={tr("Check a place", "একটি জায়গা যাচাই")}>
          <p className="flex items-center gap-2 text-[15px] font-bold text-rk-forest">
            <MapPin className="w-4 h-4 text-rk-brand" aria-hidden="true" /> {tr("Tap the place you want to check", "যে জায়গাটি যাচাই করতে চান, মানচিত্রে সেখানে চাপুন")}
          </p>
          <p className="mt-0.5 text-[13px] text-rk-muted">{tr("You will see its flood record, modelled flood depth, the district forecast and nearby help. Or search a place above.", "আপনি দেখবেন সেখানকার বন্যার ইতিহাস, মডেলের গভীরতা, জেলার পূর্বাভাস ও কাছের সহায়তা। অথবা ওপরে জায়গা খুঁজুন।")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => (setPicking(false), locateMe())} disabled={locating} className="h-10 px-3 rounded-lg bg-rk-brand text-white font-semibold inline-flex items-center gap-1.5 hover:bg-rk-brand-strong">
              {locating ? <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" /> : <Crosshair className="w-4 h-4" aria-hidden="true" />} {tr("Use my location", "আমার অবস্থান ব্যবহার করুন")}
            </button>
            <button type="button" onClick={() => setPicking(false)} className="h-10 px-3 rounded-lg border border-rk-line font-semibold text-rk-forest hover:bg-rk-secondary">{tr("Cancel", "বাতিল")}</button>
          </div>
        </div>
      )}

      {notice && !picking && (
        <div className="absolute left-1/2 top-[68px] z-20 -translate-x-1/2 max-w-[90%] rounded-xl bg-rk-forest px-4 py-2 text-[14px] text-white shadow-lg flex items-center gap-2" role="status">
          <Info className="w-4 h-4 shrink-0" aria-hidden="true" /> {notice}
          <button type="button" onClick={() => setNotice(null)} aria-label={tr("Dismiss", "বন্ধ")} className="ml-1 h-7 w-7 inline-flex items-center justify-center rounded hover:bg-white/10"><X className="w-4 h-4" aria-hidden="true" /></button>
        </div>
      )}

      {/* PANEL — phones: bottom sheet over the map */}
      <div className={`lg:hidden absolute inset-x-0 bottom-0 z-20 rounded-t-2xl border-t border-rk-line bg-rk-page shadow-[0_-8px_24px_rgb(23_61_50/0.12)] transition-[max-height] duration-300 ${sheetOpen ? "max-h-[62%]" : "max-h-[132px]"} flex flex-col`}>
        <button type="button" onClick={() => setSheetOpen((v) => !v)} aria-expanded={sheetOpen} aria-controls="rk-sheet-body" className="w-full px-4 pt-2 pb-2 text-left">
          <span aria-hidden="true" className="mx-auto mb-2 block h-1 w-10 rounded-full bg-rk-line" />
          <span className="flex items-center gap-2">
            <span className="flex-1 min-w-0">
              <span className="block truncate text-[17px] font-extrabold text-rk-forest">{selStation ? stations?.find((x) => x.id === selStation)?.name ?? placeTitle : point && pointResult?.place ? pointLabel(pointResult.place) : placeTitle}</span>
              <span className="block truncate text-[13px] text-rk-muted">{bn ? layer.label.bn : layer.label.en} · {dateLabel}</span>
            </span>
            {sheetOpen ? <ChevronDown className="w-5 h-5 text-rk-forest" aria-hidden="true" /> : <ChevronUp className="w-5 h-5 text-rk-forest" aria-hidden="true" />}
            <span className="sr-only">{sheetOpen ? tr("Hide details", "বিবরণ লুকান") : tr("Show details", "বিবরণ দেখুন")}</span>
          </span>
        </button>
        <div className="px-4 pb-2">{Breadcrumbs()}</div>
        <div id="rk-sheet-body" className={`overflow-y-auto px-4 pb-6 ${sheetOpen ? "" : "hidden"}`}>
          {!isDesktop && PanelBody()}
        </div>
      </div>
    </div>
  </div>
);

function Breadcrumbs() {
  // At country level the title already says "Bangladesh"; a one-item trail would only repeat it.
  if (crumbs.length <= 1 && !point && !selStation && !selRiver) {
    return (
      <p className="text-[13px] text-rk-muted">
        {tr("Choose a division or district, search a place, or tap the map for a Point Check.", "একটি বিভাগ বা জেলা বেছে নিন, স্থান খুঁজুন, অথবা কোনো জায়গা যাচাই করতে মানচিত্রে চাপুন।")}
      </p>
    );
  }
  return (
    <nav aria-label={tr("Where you are on the map", "মানচিত্রে আপনি কোথায়")} className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[13px]">
      {(sel.division || point || selStation || selRiver) && (
        <button type="button" onClick={goBack} className="mr-1 h-8 px-2 rounded-lg border border-rk-line bg-rk-surface inline-flex items-center gap-1 font-semibold text-rk-forest hover:bg-rk-secondary">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> {tr("Back", "পেছনে")}
        </button>
      )}
      <ol className="flex flex-wrap items-center gap-x-1">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1 && !point && !selStation && !selRiver;
          return (
            <li key={c.pcode} className="inline-flex items-center gap-1">
              {i > 0 && <span aria-hidden="true" className="text-rk-muted">/</span>}
              {last ? (
                <span aria-current="location" className="font-bold text-rk-forest">{placeName(c, bn)}</span>
              ) : (
                <button type="button" onClick={() => (c.level === 0 ? resetToBangladesh() : selectPlace(c))} className="font-semibold text-rk-brand-strong underline underline-offset-2 decoration-rk-brand/30 hover:decoration-rk-brand">
                  {placeName(c, bn)}
                </button>
              )}
            </li>
          );
        })}
        {point && (
          <li className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="text-rk-muted">/</span>
            <span aria-current="location" className="font-bold text-rk-forest">{tr("Point", "বিন্দু")}</span>
          </li>
        )}
        {selRiver && !selStation && (
          <li className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="text-rk-muted">/</span>
            <span aria-current="location" className="font-bold text-rk-forest">{tr("River", "নদী")}</span>
          </li>
        )}
        {selStation && (
          <li className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="text-rk-muted">/</span>
            <span aria-current="location" className="font-bold text-rk-forest">{tr("River station", "নদী-স্টেশন")}</span>
          </li>
        )}
      </ol>
    </nav>
  );
}
};

export default FloodMapExplorer;
