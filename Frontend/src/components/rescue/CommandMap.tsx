"use client";

// The Command centre map (spec 6.2 / 6.3). Vector OpenStreetMap streets are the
// basemap (no country-shaped mask). It opens on a live incident or team when
// available; the Bangladesh district overview is an explicit map mode. Click a district to fly there;
// Esc or "All Bangladesh" goes back. On top: coverage tints, team badges on
// their road routes, clustered SOS pins, flood zones, OSRM evacuation paths
// (red / blue / grey), shelter home pins, and nearest-team links. Public mode
// shows no people. Data from useOpsState; style helpers in commandMapLayers.ts.

import { areaTotals } from "@/lib/opsCounts";
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ChevronDown, ChevronRight, Home, Layers, LocateFixed, Maximize2, Minus, Plus, Route, Ruler, ShieldAlert, X } from "lucide-react";
import { teamPositionAt } from "@/lib/opsGeo";
import { distKm, kmText, minText } from "@/lib/geo";
import { NEED_TEXT, PRIORITY_STYLE, VULNERABLE_TEXT } from "@/lib/rescueLabels";
import { classifyRoute, segmentsAhead, zoneRing, SAFETY_COLOR, type RouteSafety } from "@/lib/routeSafety";
import type { OpsPerson, OpsTeam, PublicState } from "@/services/operations";
import { roadRoutes, type RoadRoute } from "@/services/routing";
import { getNearestAssets, getRegisteredAssets } from "@/services/api";
import { readGpsPosition } from "@/services/auth";
import { getScenarioShelters, type ScenarioShelter } from "@/services/scenario";
import type { AssetNearResult, RegisteredAsset } from "@/types/api";
import { DIVISIONS_BN, toBnNum } from "@/lib/translations";
import { BANGLADESH_BBOX, loadDistricts, loadDivisions, loadIndex, loadUpazilas, placeName, type Place } from "../map/geoData";
import { POLL_MS, useOpsState, type OpsMode } from "./useOpsState";
import { useHazards } from "./useHazards";
import { CommandMapLegend } from "./CommandMapLegend";
import { placeText } from "./panels/ccShared";
import {
  AREA_FILL_PAINT, AREA_LINE_PAINT, DASH_STEPS, EMPTY_FC, SATELLITE_SOURCE, STATE_COLOR, STATE_TEXT, TEAM_FALLBACK_COLOR,
  areaFeatures, areaTip, clusterBubble, districtOf, ensureStyles, geometryBounds, initials, loadVectorBaseStyle,
  paintMissionTeamMarker, missionPersonPin, paintTeamBadge, peopleFeatures, routeWaypoints, teamLabel, personPin, remainingRoute, teamFraction, type AreaLike, type MissionTeamState, type Selection,
} from "./commandMapLayers";
import {
  CLEAN_PAD, canServe, divisionTintExpr, ensureExtraStyles, focusMask, insideFeature, linkFeatures, nearestLinks, padBox, placeLabel,
  zoomBand, type Hover, type MapFocus,
} from "./commandMapExtras";

export type { Selection } from "./commandMapLayers";
export type { Hover, MapFocus } from "./commandMapExtras";

export interface CommandMapHandle {
  /** Smoothly bring a team, person or area into view. */
  flyTo(selection: Selection): void;
  /** Show everything that is going on. */
  fitAll(): void;
  /** Focus one district (null: back to the whole country). */
  focusDistrict(pcode: string | null): void;
}

export interface PlanOverlay {
  point: { lng: number; lat: number };
  teams: { name: string; color: string; label: string; position: { lng: number; lat: number }; route: [number, number][] | null; alternative: [number, number][] | null }[];
}

interface Props {
  mode: OpsMode;
  selected: Selection | null;
  onSelect: (s: Selection) => void;
  /** While set, a click on the map picks that point (areas do not take the click). */
  onPickPoint?: (lngLat: { lng: number; lat: number }) => void;
  bn: boolean;
  /** Told when the focused district changes. */
  onFocusChange?: (focus: MapFocus | null) => void;
  /** The parent shows the FocusBar itself (so it never sits under its own panels). */
  externalFocusBar?: boolean;
  /** Where the map's own controls start (px from the top). The parent raises it when its overlay (numbers, focus bar) is taller than one row, so the controls are never under it. */
  controlsTop?: number;
  /** The demo moderator's world is all demo: its areas are then the main numbers. Everyone else sees real counts only. */
  demoOnly?: boolean;
  /** A route being considered (the send card): drawn with its safe / risky / blocked stretches. */
  preview?: [number, number][] | null;
  /** A rescue plan being compared (not yet dispatched): its teams and proposed routes. */
  plan?: PlanOverlay | null;
  /** The district or team to light up (set by the map's own hover and by the side lists). */
  hot?: Hover | null;
  /** Told when the mouse moves onto or off a district or team on the map. */
  onHover?: (h: Hover | null) => void;
  /** Restrict visible team markers to the ids presented in the adjacent list. */
  teamIds?: ReadonlySet<string>;
  /** Side panels hold the controls: fitted views only keep clear of the map's own buttons. */
  clean?: boolean;
  /** Single-mission presentation for the full-screen Live Missions Map. */
  missionView?: boolean;
}

type AnyTeam = OpsTeam | PublicState["teams"][number];
type Glide = { from: [number, number]; to: [number, number]; t0: number };
type TeamMarker = { marker: maplibregl.Marker; el: HTMLButtonElement; look: string; shown: boolean };
type DistrictFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, { pcode: string; name: string; division: string; division_pcode: string }>;

interface MapShelter {
  id: string;
  name_en: string;
  name_bn: string;
  kind: string;
  capacity: number | null;
  status: "open" | "filling" | "almost" | "full" | "registered";
  lng: number;
  lat: number;
  district_pcode?: string;
  demo: boolean;
}

const SHELTER_TYPES = new Set(["flood_shelter", "school", "hospital", "clinic"]);

function fromScenarioShelter(s: ScenarioShelter): MapShelter {
  return {
    id: s.id,
    name_en: s.name_en,
    name_bn: s.name_bn,
    kind: s.kind,
    capacity: s.capacity,
    status: s.status,
    lng: s.lng,
    lat: s.lat,
    district_pcode: s.district_pcode,
    demo: s.demo,
  };
}

function fromAssetShelter(a: RegisteredAsset | AssetNearResult["asset"], districtPcode?: string): MapShelter {
  return {
    id: a.id,
    name_en: a.name,
    name_bn: a.name,
    kind: a.asset_type,
    capacity: a.occupancy ?? null,
    status: "registered",
    lng: a.location.coordinates[0],
    lat: a.location.coordinates[1],
    district_pcode: districtPcode ?? ("district" in a ? a.district?.pcode : undefined),
    demo: false,
  };
}

function mergeShelters(current: MapShelter[], incoming: MapShelter[]): MapShelter[] {
  const byId = new Map<string, MapShelter>();
  for (const s of current) byId.set(s.id, s);
  for (const s of incoming) {
    if (byId.has(s.id)) continue;
    const dup = Array.from(byId.values()).some((ex) => distKm([ex.lng, ex.lat], [s.lng, s.lat]) < 0.03 && ex.name_en === s.name_en);
    if (!dup) byId.set(s.id, s);
  }
  return Array.from(byId.values());
}

/** Formats route distance cleanly: 2 decimals under 2 km (e.g. 1.93 km), 1 decimal under 10 km, integer above. */
function fmtRouteKm(km: number, bn: boolean): string {
  const s = km < 2 ? km.toFixed(2) : km < 10 ? km.toFixed(1) : String(Math.round(km));
  return `${bn ? toBnNum(s) : s} ${bn ? "কিমি" : "km"}`;
}

const isFull = (t: AnyTeam): t is OpsTeam => "order" in t;
const motionOk = () => typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function missionTeamState(t: AnyTeam, now: number): { state: MissionTeamState; etaMinutes: number | null } {
  if (t.status === "on_site") return { state: "on_site", etaMinutes: null };
  if (t.status === "delayed") return { state: "delayed", etaMinutes: null };
  if (t.status === "en_route" && isFull(t) && t.order) {
    const etaAt = t.eta_at ? Date.parse(t.eta_at) : Date.parse(t.order.started_at) + t.order.eta_s * 1000;
    const etaMinutes = Number.isFinite(etaAt) && etaAt > now ? Math.max(1, Math.ceil((etaAt - now) / 60000)) : null;
    return { state: "en_route", etaMinutes };
  }
  if (t.status === "en_route") return { state: "en_route", etaMinutes: null };
  if (t.status === "returning") return { state: "returning", etaMinutes: null };
  return { state: "available", etaMinutes: null };
}
// Wide enough that a wide screen can still show the whole country (the mask hides everything outside it).
const MAX_BOUNDS: [[number, number], [number, number]] = [[83.5, 18.6], [97.2, 28.4]];
const FOCUS_PADDING = { top: 120, bottom: 130, left: 70, right: 80 };
const pad = (clean: boolean | undefined, overlay: { top: number; bottom: number; left: number; right: number }) => (clean ? CLEAN_PAD : overlay);

export const CommandMap = forwardRef<CommandMapHandle, Props>(function CommandMap(
  { mode, selected, onSelect, onPickPoint, bn, onFocusChange, externalFocusBar, controlsTop = 12, demoOnly = false, preview, plan, hot, onHover, teamIds, clean, missionView = false },
  ref
) {
  const { state } = useOpsState();
  const { zones, forecast } = useHazards();
  const containerRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const shapes = useRef(new Map<string, GeoJSON.Geometry>());
  const asked = useRef(new Set<string>());
  const [shapesVersion, setShapesVersion] = useState(0);
  const teamMarkers = useRef(new Map<string, TeamMarker>());
  const glides = useRef(new Map<string, Glide>());
  const teamsRef = useRef<AnyTeam[]>([]);
  const peopleMarkers = useRef(new Map<string, maplibregl.Marker>());
  const districts = useRef(new Map<string, DistrictFeature>());
  const pendingDistrictFocus = useRef<string | null | undefined>(undefined);
  const index = useRef<Place[]>([]);
  const labelMarkers = useRef<{ marker: maplibregl.Marker; level: number; pcode: string }[]>([]);
  const upazilaLabels = useRef<maplibregl.Marker[]>([]);
  const linkLabels = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLElement }>());
  const routeLabelMarkers = useRef<maplibregl.Marker[]>([]);
  const shelterMarkers = useRef<maplibregl.Marker[]>([]);
  const sheltersRef = useRef<MapShelter[]>([]);
  const [sheltersVersion, setSheltersVersion] = useState(0);
  const victimPopupRef = useRef<maplibregl.Popup | null>(null);
  const userLocMarkerRef = useRef<maplibregl.Marker | null>(null);
  const safetyCache = useRef(new Map<string, RouteSafety>());
  const basemapLayerIds = useRef<string[]>([]);
  const fittedLive = useRef(false);
  const [mapType, setMapType] = useState<"map" | "satellite">("map");
  const [evacRoutes, setEvacRoutes] = useState<{ route: RoadRoute; safety: RouteSafety; originLabel: string }[]>([]);
  const [activeRouteIdx, setActiveRouteIdx] = useState(0);
  const [targetShelterId, setTargetShelterId] = useState<string | null>(null);
  const [activeTargetShelter, setActiveTargetShelter] = useState<MapShelter | null>(null);
  const [routeUnavailable, setRouteUnavailable] = useState(false);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const focusRef = useRef<{ info: MapFocus; inside: (lng: number, lat: number) => boolean } | null>(null);
  const [showLinks, setShowLinks] = useState(false);
  const [showSafety, setShowSafety] = useState(!missionView);
  const [showEvacRoutes, setShowEvacRoutes] = useState(true);
  const [showShelters, setShowShelters] = useState(true);
  const [showBoundaries, setShowBoundaries] = useState(!missionView);
  const [layersOpen, setLayersOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [userLoc, setUserLoc] = useState<{ lng: number; lat: number } | null>(null);
  const [locNotice, setLocNotice] = useState<string | null>(null);
  const [tileTrouble, setTileTrouble] = useState(false);
  const [roadGap, setRoadGap] = useState(false);
  const [geoReady, setGeoReady] = useState(false);

  const teams: AnyTeam[] = useMemo(
    () => (state?.teams ?? []).filter((team) => !teamIds || teamIds.has(team.id)),
    [state, teamIds]
  );
  const people: OpsPerson[] = useMemo(() => (mode !== "public" && state && "people" in state ? state.people : []), [state, mode]);
  const areas: AreaLike[] = useMemo(() => state?.areas ?? [], [state]);
  teamsRef.current = teams;
  const zonesKey = useMemo(() => zones.map((z) => z.id).join("|"), [zones]);

  // Latest props and data for handlers bound once.
  const live = useRef({ demoOnly, selected, onSelect, onPickPoint, bn, areas, people, onFocusChange, showLinks, showSafety, showEvacRoutes, showShelters, showBoundaries, zones, zonesKey, forecast, hot, onHover, clean, mapHover: null as string | null });
  live.current = { ...live.current, demoOnly, selected, onSelect, onPickPoint, bn, areas, people, onFocusChange, showLinks, showSafety, showEvacRoutes, showShelters, showBoundaries, zones, zonesKey, forecast, hot, onHover, clean };

  /** Where a team is drawn now: along its route (full state) or gliding between two polls (public). */
  const teamPos = useCallback((t: AnyTeam, now: number): [number, number] | null => {
    if (isFull(t)) return teamPositionAt(t, now);
    const g = glides.current.get(t.id);
    if (!g) return t.position ? [t.position.lng, t.position.lat] : null;
    const k = Math.min(1, (now - g.t0) / POLL_MS);
    return [g.from[0] + (g.to[0] - g.from[0]) * k, g.from[1] + (g.to[1] - g.from[1]) * k];
  }, []);

  // ---------- focus on one district ----------
  const clearUpazilaLabels = () => {
    upazilaLabels.current.forEach((m) => m.remove());
    upazilaLabels.current = [];
  };

  const focusDistrict = useCallback((pcode: string | null) => {
    const map = mapRef.current;
    if (!map || !map.getSource("focus")) {
      pendingDistrictFocus.current = pcode;
      return;
    }
    const wrap = wrapRef.current;
    clearUpazilaLabels();
    if (!pcode) {
      pendingDistrictFocus.current = undefined;
      focusRef.current = null;
      setFocus(null);
      live.current.onFocusChange?.(null);
      wrap?.classList.remove("rk-focus");
      (map.getSource("focus") as maplibregl.GeoJSONSource).setData(EMPTY_FC);
      (map.getSource("upazilas") as maplibregl.GeoJSONSource).setData(EMPTY_FC);
      map.setFilter("focus-line", ["==", ["get", "pcode"], ""]);
      map.setFilter("focus-glow", ["==", ["get", "pcode"], ""]);
      map.setMaxBounds(MAX_BOUNDS);
      map.fitBounds(BANGLADESH_BBOX, { padding: 24, duration: 1000 });
      return;
    }
    const f = districts.current.get(pcode);
    if (!f) {
      pendingDistrictFocus.current = pcode;
      return;
    }
    pendingDistrictFocus.current = undefined;
    const b = geometryBounds(f.geometry);
    const info: MapFocus = { pcode, name: f.properties.name, division: f.properties.division, bbox: b };
    focusRef.current = { info, inside: insideFeature(f)! };
    setFocus(info);
    live.current.onFocusChange?.(info);
    wrap?.classList.add("rk-focus");
    (map.getSource("focus") as maplibregl.GeoJSONSource).setData(focusMask(f.geometry));
    map.setFilter("focus-line", ["==", ["get", "pcode"], pcode]);
    map.setFilter("focus-glow", ["==", ["get", "pcode"], pcode]);
    map.setMaxBounds(MAX_BOUNDS);
    map.fitBounds(b, { padding: pad(live.current.clean, FOCUS_PADDING), duration: 1100, essential: true });
    // Keep the view near the district once there: easy to stay on it, Esc to leave.
    map.once("moveend", () => {
      if (focusRef.current?.info.pcode === pcode) map.setMaxBounds(padBox(b, 0.9));
    });
    loadUpazilas(pcode)
      .then((fc) => {
        if (focusRef.current?.info.pcode !== pcode) return;
        const parts = fc.features.filter((x) => !(x.properties as { outline?: boolean } | null)?.outline);
        (map.getSource("upazilas") as maplibregl.GeoJSONSource).setData({ type: "FeatureCollection", features: parts });
        clearUpazilaLabels();
        for (const p of index.current) {
          if (p.level !== 3 || p.district_pcode !== pcode) continue;
          const el = placeLabel(placeName(p, live.current.bn), 3);
          upazilaLabels.current.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(p.label).addTo(map));
        }
      })
      .catch(() => { });
    getRegisteredAssets(pcode)
      .then((assets) => {
        const added = assets.filter((a) => SHELTER_TYPES.has(a.asset_type)).map((a) => fromAssetShelter(a, pcode));
        if (!added.length) return;
        sheltersRef.current = mergeShelters(sheltersRef.current, added);
        setSheltersVersion((v) => v + 1);
      })
      .catch(() => { });
  }, []);

  // ---------- the map, once ----------
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    ensureStyles();
    ensureExtraStyles();
    // WebGL availability check (from production) — fast-fail before the async style load
    try {
      const probe = document.createElement("canvas");
      if (!probe.getContext("webgl") && !probe.getContext("webgl2")) throw new Error("no webgl");
    } catch {
      setMapError(true);
      return;
    }
    let alive = true;
    let mapInstance: maplibregl.Map | null = null;
    const teamsOnMap = teamMarkers.current;
    const peopleOnMap = peopleMarkers.current;
    const linksOnMap = linkLabels.current;
    const sheltersOnMap = shelterMarkers.current;
    const routeLabelsOnMap = routeLabelMarkers.current;
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: "rk-cm-tip" });
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && focusRef.current && !live.current.onPickPoint) focusDistrict(null);
    };
    window.addEventListener("keydown", onKey);

    loadVectorBaseStyle().then((style) => {
      if (!alive || !containerRef.current || mapRef.current) return;
      const map = new maplibregl.Map({
        container: containerRef.current,
        style,
        center: [90.4, 23.8],
        zoom: missionView ? 12.2 : 6,
        maxBounds: MAX_BOUNDS,
        minZoom: 4.5,
        maxZoom: 18,
        fadeDuration: 300,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: false,
      });
      if (missionView) map.getContainer().classList.add("rk-mission-map");
      mapInstance = map;
      map.touchZoomRotate.disableRotation();
      map.scrollZoom.setWheelZoomRate(1 / 300); // a little quicker than the default, still smooth
      map.scrollZoom.setZoomRate(1 / 70); // trackpads
      map.addControl(new maplibregl.ScaleControl({ unit: "metric", maxWidth: missionView ? 140 : 100 }), "bottom-right");
      map.addControl(new maplibregl.AttributionControl({
        compact: true,
        customAttribution: missionView ? undefined : "Boundaries © BBS & UN OCHA · Elevation © Copernicus DEM",
      }), "bottom-right");
      mapRef.current = map;
      // Tiles that fail to load leave holes: say so instead of letting a blank area look like "no roads here".
      // Rural Bangladesh is thinly mapped. When a close-up view shows no road at all, say so rather than imply there is none.
      const checkRoads = () => {
        if (map.getZoom() < 11 || map.isMoving()) return setRoadGap(false);
        const layers = (map.getStyle().layers ?? []).filter((l) => l.id.startsWith("highway-") || l.id.startsWith("road")).map((l) => l.id);
        setRoadGap(layers.length > 0 && map.queryRenderedFeatures({ layers }).length === 0);
      };
      map.on("idle", checkRoads);
      map.on("movestart", () => setRoadGap(false));
      let tileErrors = 0;
      let tileOk = 0;
      map.on("error", (e) => {
        if ((e as { tile?: unknown }).tile && ++tileErrors >= 3) {
          tileOk = 0;
          setTileTrouble(true);
        }
      });
      map.on("sourcedata", (e) => {
        if ((e as { tile?: unknown }).tile && (e as { isSourceLoaded?: boolean }).isSourceLoaded && ++tileOk >= 3) {
          tileErrors = 0;
          setTileTrouble(false);
        }
      });
      let hoveredArea: string | null = null;
      let hoveredDistrict: string | null = null;

      const setBand = () => {
        const wrap = wrapRef.current;
        if (!wrap) return;
        const band = zoomBand(map.getZoom());
        for (let i = 0; i < 3; i++) wrap.classList.toggle(`rk-band-${i}`, i === band);
      };

      map.on("load", () => {
        const styleLayers = map.getStyle()?.layers ?? [];
        basemapLayerIds.current = styleLayers.map((l) => l.id).filter((id) => id !== "satellite");
        if (missionView) {
          for (const layer of styleLayers) {
            if (/^boundary(?:_|$)/.test(layer.id)) map.setLayoutProperty(layer.id, "visibility", "none");
          }
        }
        const firstSymbol = styleLayers.find((l) => l.type === "symbol")?.id;
        if (!map.getSource("satellite")) map.addSource("satellite", SATELLITE_SOURCE);
        if (!map.getLayer("satellite")) {
          map.addLayer(
            { id: "satellite", type: "raster", source: "satellite", layout: { visibility: "none" }, paint: { "raster-opacity": 1 } },
            firstSymbol && map.getLayer(firstSymbol) ? firstSymbol : undefined
          );
        }
        const underLabels = firstSymbol && map.getLayer(firstSymbol) ? firstSymbol : undefined;
        const addUnder = (layer: maplibregl.LayerSpecification) => {
          if (underLabels && map.getLayer(underLabels)) map.addLayer(layer, underLabels);
          else map.addLayer(layer);
        };

        map.addSource("divisions", { type: "geojson", data: EMPTY_FC, promoteId: "pcode" });
        map.addSource("districts", { type: "geojson", data: EMPTY_FC, promoteId: "pcode" });
        addUnder({ id: "division-tint", type: "fill", source: "divisions", paint: { "fill-color": divisionTintExpr as never, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.05, 8, 0.02, 9.5, 0] } });
        addUnder({
          id: "district-hover", type: "fill", source: "districts",
          paint: { "fill-color": "#0f766e", "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.16, 0], "fill-opacity-transition": { duration: 150 } } as never,
        });
        map.addSource("areas", { type: "geojson", data: EMPTY_FC, promoteId: "pcode" });
        addUnder({ id: "area-fill", type: "fill", source: "areas", paint: AREA_FILL_PAINT as never });
        addUnder({ id: "area-line", type: "line", source: "areas", paint: AREA_LINE_PAINT as never });
        // Colour alone must not carry the state: areas that need help also get a dashed dark outline.
        addUnder({ id: "area-line-red", type: "line", source: "areas", filter: ["==", ["get", "state"], "red"], paint: { "line-color": "#7f1d1d", "line-width": 1.4, "line-dasharray": [2, 2], "line-opacity": 0.85 } });
        addUnder({ id: "area-sel", type: "line", source: "areas", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#0f172a", "line-width": 3.5 } });
        map.addSource("hazards", { type: "geojson", data: EMPTY_FC });
        addUnder({
          id: "hazard-fill", type: "fill", source: "hazards",
          paint: { "fill-color": ["match", ["get", "level"], "blocked", SAFETY_COLOR.blocked, SAFETY_COLOR.risky], "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.28, 9, 0.16, 13, 0.1] },
        });
        addUnder({
          id: "hazard-line", type: "line", source: "hazards", minzoom: 7.5,
          paint: { "line-color": ["match", ["get", "level"], "blocked", SAFETY_COLOR.blocked, SAFETY_COLOR.risky], "line-width": 1.4, "line-dasharray": [2, 1.5], "line-opacity": 0.85 },
        });
        addUnder({
          id: "district-line", type: "line", source: "districts",
          paint: { "line-color": "#475569", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 10, 1.2], "line-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.3, 10, 0.35, 13, 0] },
        });
        addUnder({ id: "district-hot", type: "fill", source: "districts", paint: { "fill-color": "#0f766e", "fill-opacity": ["case", ["boolean", ["feature-state", "hot"], false], 0.22, 0] } as never });
        addUnder({ id: "district-hot-line", type: "line", source: "districts", paint: { "line-color": "#0f766e", "line-width": ["case", ["boolean", ["feature-state", "hot"], false], 3, 0] } as never });
        addUnder({
          id: "division-line", type: "line", source: "divisions", layout: { "line-join": "round" },
          paint: { "line-color": "#14532d", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.2, 10, 2], "line-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.55, 11, 0.15, 13, 0] },
        });
        map.addSource("focus", { type: "geojson", data: EMPTY_FC });
        addUnder({ id: "focus-dim", type: "fill", source: "focus", paint: { "fill-color": "#0b1324", "fill-opacity": 0.28 } });
        map.addSource("upazilas", { type: "geojson", data: EMPTY_FC });
        addUnder({ id: "upazila-line", type: "line", source: "upazilas", paint: { "line-color": "#0f172a", "line-width": 1, "line-opacity": 0.4, "line-dasharray": [3, 2] } });
        addUnder({ id: "focus-glow", type: "line", source: "districts", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#ffffff", "line-width": 9, "line-opacity": 0.65, "line-blur": 2 } });
        addUnder({ id: "focus-line", type: "line", source: "districts", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#0f766e", "line-width": 3.5 } });
        map.addSource("links", { type: "geojson", data: EMPTY_FC });
        map.addLayer({ id: "links", type: "line", source: "links", layout: { "line-cap": "round" }, paint: { "line-color": "#1e293b", "line-width": 1.6, "line-opacity": 0.7, "line-dasharray": [1, 2] } });
        map.addSource("evac-routes", { type: "geojson", data: EMPTY_FC });
        map.addLayer({ id: "evac-route-3-casing", type: "line", source: "evac-routes", filter: ["==", ["get", "idx"], 2], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 8, "line-opacity": 0.9 } });
        map.addLayer({
          id: "evac-route-3-line", type: "line", source: "evac-routes", filter: ["==", ["get", "idx"], 2],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: missionView
            ? { "line-color": "#94A3B8", "line-width": 4.5, "line-opacity": 0.92 }
            : { "line-color": "#94A3B8", "line-width": 4.5, "line-opacity": 0.92, "line-dasharray": [2.2, 1.6] },
        });
        map.addLayer({ id: "evac-route-2-casing", type: "line", source: "evac-routes", filter: ["==", ["get", "idx"], 1], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 9, "line-opacity": 0.95 } });
        map.addLayer({ id: "evac-route-2-line", type: "line", source: "evac-routes", filter: ["==", ["get", "idx"], 1], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#3B82F6", "line-width": 5, "line-opacity": 0.95 } });
        map.addLayer({ id: "evac-route-1-casing", type: "line", source: "evac-routes", filter: ["==", ["get", "idx"], 0], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 10, "line-opacity": 0.98 } });
        map.addLayer({ id: "evac-route-1-line", type: "line", source: "evac-routes", filter: ["==", ["get", "idx"], 0], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#EF4444", "line-width": 5.5, "line-opacity": 1 } });
        map.addSource("evac-waypoints", { type: "geojson", data: EMPTY_FC });
        map.addLayer({
          id: "evac-waypoints", type: "circle", source: "evac-waypoints",
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3.2, 14, 4.5],
            "circle-color": "#ffffff",
            "circle-stroke-width": 2,
            "circle-stroke-color": ["match", ["get", "idx"], 0, "#EF4444", 1, "#3B82F6", "#94A3B8"],
            "circle-opacity": 0.95,
          },
        });
        for (const layerId of ["evac-route-1-line", "evac-route-2-line", "evac-route-3-line"]) {
          map.on("mouseenter", layerId, () => { map.getCanvas().style.cursor = "pointer"; });
          map.on("mouseleave", layerId, () => { map.getCanvas().style.cursor = live.current.onPickPoint ? "crosshair" : ""; });
          map.on("click", layerId, (ev) => {
            const idx = Number(ev.features?.[0]?.properties?.idx);
            if (Number.isFinite(idx)) setActiveRouteIdx(idx);
          });
        }
        // Each team to the group it is assigned to, in the team's colour (dashed until the team accepts).
        map.addSource("asg-links", { type: "geojson", data: EMPTY_FC });
        map.addLayer({ id: "asg-links-casing", type: "line", source: "asg-links", layout: { "line-cap": "round" }, paint: { "line-color": "#fff", "line-width": 5, "line-opacity": 0.8 } });
        map.addLayer({ id: "asg-links", type: "line", source: "asg-links", layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.4, "line-dasharray": [2, 1.5] } });
        // Send card preview route: safe / risky / blocked stretches.
        map.addSource("preview", { type: "geojson", data: EMPTY_FC });
        map.addLayer({ id: "preview-casing", type: "line", source: "preview", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 10, "line-opacity": 0.95 } });
        map.addLayer({ id: "preview-line", type: "line", source: "preview", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 5.5 } });
        // A proposed plan: road routes dashed in the team's colour, other roads grey, a thin dotted line where there is no road route.
        map.addSource("plan", { type: "geojson", data: EMPTY_FC });
        map.addLayer({ id: "plan-alt", type: "line", source: "plan", filter: ["==", ["get", "kind"], "alt"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#6F7F73", "line-width": 3.5, "line-opacity": 0.6 } });
        map.addLayer({ id: "plan-casing", type: "line", source: "plan", filter: ["==", ["get", "kind"], "road"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 9, "line-opacity": 0.9 } });
        map.addLayer({ id: "plan-road", type: "line", source: "plan", filter: ["==", ["get", "kind"], "road"], layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 5, "line-dasharray": [1.6, 1] } });
        map.addLayer({ id: "plan-straight", type: "line", source: "plan", filter: ["==", ["get", "kind"], "straight"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.5, "line-dasharray": [0.2, 2.2] } });
        map.addSource("routes", { type: "geojson", data: EMPTY_FC });
        map.addLayer({ id: "route-casing", type: "line", source: "routes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": ["case", ["get", "sel"], 9, 6], "line-opacity": 0.85 } });
        map.addLayer({ id: "route-dash", type: "line", source: "routes", layout: { "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["case", ["get", "sel"], 5, 3.2], "line-dasharray": DASH_STEPS[0] } });
        map.addSource("people", {
          type: "geojson",
          data: EMPTY_FC,
          cluster: true,
          clusterMaxZoom: 10, // individual pins from zoom 11
          clusterRadius: 48,
          clusterProperties: {
            crit: ["+", ["case", ["==", ["get", "priority"], "critical"], 1, 0]],
            urg: ["+", ["case", ["==", ["get", "priority"], "urgent"], 1, 0]],
          },
        });
        // Shelters from backend (GET /scenario/shelters + registered /assets): dots at regional zoom; prominent green home pins when zoomed in.
        map.addSource("shelters", { type: "geojson", data: EMPTY_FC });
        map.addLayer({ id: "shelters", type: "circle", source: "shelters", minzoom: 7.5, maxzoom: 9.5, paint: { "circle-color": "#15803D", "circle-radius": ["interpolate", ["linear"], ["zoom"], 7.5, 4, 9.5, 6], "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
        getScenarioShelters().then((list) => {
          if (!map.getStyle()) return;
          sheltersRef.current = mergeShelters(sheltersRef.current, list.map(fromScenarioShelter));
          setSheltersVersion((v) => v + 1);
        });
        map.addLayer({ id: "people-anchor", type: "circle", source: "people", paint: { "circle-radius": 1, "circle-opacity": 0, "circle-stroke-opacity": 0 } });

        Promise.all([loadDivisions(), loadDistricts(), loadIndex()])
          .then(([divs, dists, idx]) => {
            if (!map.getStyle()) return;
            (map.getSource("divisions") as maplibregl.GeoJSONSource).setData(divs);
            (map.getSource("districts") as maplibregl.GeoJSONSource).setData(dists);
            dists.features.forEach((f) => districts.current.set(String(f.properties?.pcode), f as DistrictFeature));
            index.current = idx;
            setGeoReady(true);
            if (pendingDistrictFocus.current !== undefined) {
              const pcode = pendingDistrictFocus.current;
              pendingDistrictFocus.current = undefined;
              focusDistrict(pcode);
            }
          })
          .catch(() => { });
        map.resize();
        setBand();
        setReady(true);
      });
      map.on("zoom", setBand);

      // Hover: a coverage area shows its card; otherwise the district (name, forecast, people waiting).
      map.on("mousemove", (e) => {
        if (!map.getLayer("district-hover")) return;
        const area = map.queryRenderedFeatures(e.point, { layers: ["area-fill"] })[0];
        const dist = map.queryRenderedFeatures(e.point, { layers: ["district-hover"] })[0];
        const areaKey = area ? String(area.properties.pcode) : null;
        const distKey = dist ? String(dist.properties.pcode) : null;
        if (hoveredArea !== areaKey) {
          if (hoveredArea) map.setFeatureState({ source: "areas", id: hoveredArea }, { hover: false });
          if (areaKey) map.setFeatureState({ source: "areas", id: areaKey }, { hover: true });
          hoveredArea = areaKey;
        }
        const shelter = map.getLayer("shelters") ? map.queryRenderedFeatures(e.point, { layers: ["shelters"] })[0] : undefined;
        if (shelter) {
          map.getCanvas().style.cursor = "pointer";
          popup.setLngLat(e.lngLat).setDOMContent(shelterTip(shelter.properties as unknown as MapShelter, live.current.bn)).addTo(map);
          return;
        }
        const focused = focusRef.current?.info.pcode ?? null;
        // Inside the focused district the district itself needs no highlight.
        const highlight = distKey && distKey !== focused ? distKey : null;
        if (hoveredDistrict !== highlight) {
          if (hoveredDistrict) map.setFeatureState({ source: "districts", id: hoveredDistrict }, { hover: false });
          if (highlight) map.setFeatureState({ source: "districts", id: highlight }, { hover: true });
          hoveredDistrict = highlight;
          live.current.mapHover = highlight;
          live.current.onHover?.(highlight ? { kind: "district", id: highlight } : null);
        }
        const pick = !!live.current.onPickPoint;
        map.getCanvas().style.cursor = pick ? "crosshair" : areaKey || distKey ? "pointer" : "";
        if (areaKey && (!focused || distKey === focused)) {
          popup.setLngLat(e.lngLat).setDOMContent(areaTip(area!.properties as AreaLike, live.current.bn)).addTo(map);
        } else if (distKey && distKey !== focused) {
          popup.setLngLat(e.lngLat).setDOMContent(districtTip(dist!.properties as DistrictFeature["properties"], !!focused)).addTo(map);
        } else popup.remove();
      });
      map.getCanvas().addEventListener("mouseleave", () => {
        if (hoveredArea) map.setFeatureState({ source: "areas", id: hoveredArea }, { hover: false });
        if (hoveredDistrict) map.setFeatureState({ source: "districts", id: hoveredDistrict }, { hover: false });
        hoveredArea = hoveredDistrict = null;
        live.current.mapHover = null;
        live.current.onHover?.(null);
        popup.remove();
      });

      function shelterTip(sh: MapShelter, b: boolean): HTMLElement {
        const box = document.createElement("div");
        box.style.cssText = "font:600 12px/1.4 var(--font-inter),var(--font-noto-bengali),sans-serif;color:#0f172a;min-width:150px";
        const tag = document.createElement("div");
        tag.style.cssText = "font-size:11px;font-weight:800;color:#15803D";
        tag.textContent = b ? "আশ্রয়কেন্দ্র" : "Shelter";
        const title = document.createElement("div");
        title.style.cssText = "font-weight:800;font-size:13.5px";
        title.textContent = b ? sh.name_bn : sh.name_en;
        const sub = document.createElement("div");
        sub.style.cssText = "color:#64748b;font-size:11px";
        sub.textContent = sh.capacity != null
          ? (b ? `ধারণক্ষমতা ${toBnNum(String(sh.capacity))} জন` : `Room for ${sh.capacity} people`)
          : (b ? "নিবন্ধিত আশ্রয়কেন্দ্র" : "Registered shelter");
        box.append(tag, title, sub);
        return box;
      }

      function districtTip(p: DistrictFeature["properties"], switching: boolean): HTMLElement {
        const b = live.current.bn;
        const box = document.createElement("div");
        box.style.cssText = "font:600 12px/1.4 var(--font-inter),var(--font-noto-bengali),sans-serif;color:#0f172a;min-width:150px";
        const title = document.createElement("div");
        title.style.cssText = "font-weight:800;font-size:13.5px";
        title.textContent = placeName({ level: 2, pcode: p.pcode, name: p.name }, b);
        const sub = document.createElement("div");
        sub.style.cssText = "color:#64748b;font-size:11px";
        sub.textContent = b ? `${DIVISIONS_BN[p.division] || p.division} বিভাগ` : `${p.division} division`;
        box.append(title, sub);
        const fc = live.current.forecast.get(p.pcode);
        if (fc && (fc.probability !== null || fc.alert_level)) {
          const line = document.createElement("div");
          line.style.cssText = "margin-top:3px";
          const pct = fc.probability !== null ? Math.round(fc.probability * 100) : null;
          const lvl = fc.alert_level === "alert" ? (b ? "সতর্কতা" : "alert") : fc.alert_level === "watch" ? (b ? "নজরদারি" : "watch") : null;
          line.textContent = b
            ? `বন্যার পূর্বাভাস: ${pct !== null ? `${toBnNum(String(pct))}%` : ""}${lvl ? ` (${lvl})` : ""}`
            : `Flood forecast: ${pct !== null ? `${pct}%` : ""}${lvl ? ` (${lvl})` : ""}`;
          box.append(line);
        }
        const { waiting, red } = areaTotals(live.current.areas, p.pcode, live.current.demoOnly);
        if (waiting > 0) {
          const w = document.createElement("div");
          w.style.cssText = "margin-top:2px;color:#b91c1c;font-weight:700";
          w.textContent = (b ? `${toBnNum(String(waiting))} জন অপেক্ষায় · ${toBnNum(String(red))}টি এলাকায় সাহায্য দরকার` : `${waiting} ${waiting === 1 ? "person" : "people"} waiting · ${red} area${red === 1 ? "" : "s"} need help`)
            + (live.current.demoOnly ? (b ? " (সিমুলেটেড ডেমো)" : " (simulated demo)") : "");
          box.append(w);
        }
        const hint = document.createElement("div");
        hint.style.cssText = "margin-top:4px;color:#0f766e;font-size:11px;font-weight:700";
        hint.textContent = switching ? (b ? "চাপুন: এই জেলায় যান" : "Click to switch to this district") : (b ? "চাপুন: এই জেলায় মনোযোগ দিন" : "Click to focus on this district");
        box.append(hint);
        return box;
      }

      // Click: first the district (focus it), then inside the focused district the coverage areas.
      map.on("click", (e) => {
        const pick = live.current.onPickPoint;
        if (pick) return pick({ lng: e.lngLat.lng, lat: e.lngLat.lat });
        const routeHit = map.queryRenderedFeatures(e.point, { layers: ["evac-route-1-line", "evac-route-2-line", "evac-route-3-line"].filter((id) => map.getLayer(id)) });
        if (routeHit.length) return;
        if (missionView) return;
        if (!map.getLayer("district-hover")) return;
        const dist = map.queryRenderedFeatures(e.point, { layers: ["district-hover"] })[0];
        const area = map.queryRenderedFeatures(e.point, { layers: ["area-fill"] })[0];
        const focused = focusRef.current?.info.pcode ?? null;
        const distKey = dist ? String(dist.properties.pcode) : null;
        if (distKey && distKey !== focused) {
          popup.remove();
          return focusDistrict(distKey);
        }
        if (area) live.current.onSelect({ kind: "area", id: String(area.properties.pcode) });
      });
    });

    return () => {
      alive = false;
      window.removeEventListener("keydown", onKey);
      popup.remove();
      victimPopupRef.current?.remove();
      userLocMarkerRef.current?.remove();
      teamsOnMap.forEach((m) => m.marker.remove());
      teamsOnMap.clear();
      peopleOnMap.forEach((m) => m.remove());
      peopleOnMap.clear();
      linksOnMap.forEach((m) => m.marker.remove());
      linksOnMap.clear();
      sheltersOnMap.forEach((m) => m.remove());
      sheltersOnMap.length = 0;
      routeLabelsOnMap.forEach((m) => m.remove());
      routeLabelsOnMap.length = 0;
      mapInstance?.remove();
      mapRef.current = null;
    };
  }, [focusDistrict, missionView]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) map.getCanvas().style.cursor = onPickPoint ? "crosshair" : "";
  }, [onPickPoint]);

  // ---------- division and district names (forecast dot on districts) ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !geoReady || !map) return;
    labelMarkers.current.forEach((m) => m.marker.remove());
    labelMarkers.current = [];
    if (missionView) return;
    for (const p of index.current) {
      if (p.level !== 1 && p.level !== 2) continue;
      let dot: string | null = null;
      if (p.level === 2) {
        const fc = forecast.get(p.pcode);
        const r = fc ? (fc.probability ?? (fc.alert_level === "alert" ? 0.8 : fc.alert_level === "watch" ? 0.5 : 0)) : 0;
        dot = r >= 0.7 ? SAFETY_COLOR.blocked : r >= 0.45 ? SAFETY_COLOR.risky : null;
      }
      const el = placeLabel(placeName(p, bn), p.level as 1 | 2, dot);
      labelMarkers.current.push({ marker: new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(p.label).addTo(map), level: p.level, pcode: p.pcode });
    }
  }, [ready, geoReady, bn, forecast, missionView]);

  // ---------- upazila shapes: only the districts that have an area ----------
  useEffect(() => {
    const wanted = Array.from(new Set(areas.map(districtOf))).filter((d) => !asked.current.has(d));
    if (!wanted.length) return;
    wanted.forEach((d) => asked.current.add(d));
    Promise.all(
      wanted.map((d) =>
        loadUpazilas(d)
          .then((fc) => fc.features.forEach((f) => f.geometry && shapes.current.set(String(f.properties?.pcode), f.geometry)))
          .catch(() => asked.current.delete(d)) // try again on the next update
      )
    ).then(() => setShapesVersion((v) => v + 1)); // no cancel: the shapes are cached for any later render
  }, [areas]);

  useEffect(() => {
    if (!ready) return;
    (mapRef.current?.getSource("areas") as maplibregl.GeoJSONSource | undefined)?.setData(missionView ? EMPTY_FC : areaFeatures(areas, shapes.current));
  }, [ready, areas, shapesVersion, missionView]);

  useEffect(() => {
    if (!ready) return;
    mapRef.current?.setFilter("area-sel", ["==", ["get", "pcode"], selected?.kind === "area" ? selected.id : ""]);
  }, [ready, selected]);

  // ---------- flood zones ----------
  useEffect(() => {
    if (!ready) return;
    safetyCache.current.clear();
    const data: GeoJSON.FeatureCollection = showSafety
      ? { type: "FeatureCollection", features: zones.map((z) => ({ type: "Feature", properties: { level: z.level }, geometry: { type: "Polygon", coordinates: [zoneRing(z)] } })) }
      : EMPTY_FC;
    (mapRef.current?.getSource("hazards") as maplibregl.GeoJSONSource | undefined)?.setData(data);
  }, [ready, zones, showSafety]);

  // ---------- people: HTML pins and count bubbles read from the clustered source ----------
  const syncPeople = useCallback(() => {
    const map = mapRef.current;
    if (!map || !map.getSource("people")) return;
    const { selected: sel, bn: b } = live.current;
    const f0 = focusRef.current;
    const want = new Map<string, GeoJSON.Feature>();
    for (const f of map.querySourceFeatures("people")) {
      const p = f.properties || {};
      const at = (f.geometry as GeoJSON.Point).coordinates;
      const out = f0 ? !f0.inside(at[0], at[1]) : false;
      const key = p.cluster
        ? `c:${p.cluster_id}:${p.point_count}:${p.crit}:${b}:${out}`
        : `p:${p.id}:${p.priority}:${p.people}:${p.approximate}:${p.asg}:${p.tc}:${sel?.kind === "person" && sel.id === p.id}:${b}:${out}`;
      want.set(key, f);
    }
    peopleMarkers.current.forEach((m, key) => {
      if (!want.has(key)) {
        m.remove();
        peopleMarkers.current.delete(key);
      }
    });
    want.forEach((f, key) => {
      if (peopleMarkers.current.has(key)) return;
      const p = f.properties || {};
      const at = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      let el: HTMLButtonElement;
      if (p.cluster) {
        el = clusterBubble(p.point_count, p.crit || 0, p.urg || 0, b);
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          (map.getSource("people") as maplibregl.GeoJSONSource)
            .getClusterExpansionZoom(p.cluster_id)
            .then((z) => map.easeTo({ center: at, zoom: Math.min(z + 0.4, 16), duration: 650 }))
            .catch(() => { });
        });
      } else {
        el = missionView
          ? missionPersonPin(sel?.kind === "person" && sel.id === p.id, Number(p.people) || 1, p.priority, b)
          : personPin(p as never, sel?.kind === "person" && sel.id === p.id, b, motionOk());
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          live.current.onSelect({ kind: "person", id: String(p.id) });
        });
      }
      if (key.endsWith(":true")) el.classList.add("rk-out");
      const label = el.getAttribute("aria-label");
      const marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(at).addTo(map);
      if (label) el.setAttribute("aria-label", label); // MapLibre puts its own label on markers
      peopleMarkers.current.set(key, marker);
    });
  }, [missionView]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const onData = (e: maplibregl.MapSourceDataEvent) => {
      if (e.sourceId === "people" && e.isSourceLoaded) syncPeople();
    };
    map.on("sourcedata", onData);
    map.on("moveend", syncPeople);
    return () => {
      map.off("sourcedata", onData);
      map.off("moveend", syncPeople);
    };
  }, [ready, syncPeople]);

  useEffect(() => {
    if (!ready) return;
    (mapRef.current?.getSource("people") as maplibregl.GeoJSONSource | undefined)?.setData(peopleFeatures(people));
  }, [ready, people]);

  useEffect(() => {
    if (ready) syncPeople();
  }, [ready, selected, bn, focus, syncPeople]);

  // ---------- team badges: one marker per team, refilled only when its look changes ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const now = Date.now();
    const seen = new Set<string>();
    for (const t of teams) {
      seen.add(t.id);
      if (!isFull(t) && t.position) {
        const to: [number, number] = [t.position.lng, t.position.lat];
        const g = glides.current.get(t.id);
        if (!g) glides.current.set(t.id, { from: to, to, t0: now });
        else if (g.to[0] !== to[0] || g.to[1] !== to[1]) glides.current.set(t.id, { from: teamPos(t, now) ?? to, to, t0: now });
      }
      const pos = teamPos(t, now);
      const isSel = selected?.kind === "team" && selected.id === t.id;
      const presentation = missionView ? missionTeamState(t, now) : null;
      const mapWidth = map.getContainer().clientWidth;
      const labelLeft = !!pos && map.project(pos).x > mapWidth * 0.62;
      const look = `${t.name}|${t.color}|${t.status}|${t.demo}|${"assignment" in t ? t.assignment?.status : ""}|${isSel}|${bn}|${missionView}|${presentation?.state}|${presentation?.etaMinutes}|${labelLeft}`;
      let m = teamMarkers.current.get(t.id);
      if (!m) {
        const el = document.createElement("button");
        el.type = "button";
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          live.current.onSelect({ kind: "team", id: t.id });
        });
        // Hovering a badge lights up its row in the team list (and back to the district under the mouse when it leaves).
        const enter = () => live.current.onHover?.({ kind: "team", id: t.id });
        const leave = () => live.current.onHover?.(live.current.mapHover ? { kind: "district", id: live.current.mapHover } : null);
        el.addEventListener("mouseenter", enter);
        el.addEventListener("mouseleave", leave);
        el.addEventListener("focus", enter);
        el.addEventListener("blur", leave);
        const marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(pos ?? [90.4, 23.8]);
        m = { marker, el, look: "", shown: false };
        teamMarkers.current.set(t.id, m);
      }
      if (m.look !== look) {
        if (missionView && presentation) {
          paintMissionTeamMarker(m.el, t, presentation.state, presentation.etaMinutes, isSel, bn, labelLeft);
        } else {
          paintTeamBadge(m.el, t, isSel, bn);
        }
        m.look = look;
      }
      m.el.classList.toggle("is-hot", hot?.kind === "team" && hot.id === t.id);
      // A team with no known position stays off the map. addTo re-inserts the element, so only once.
      if (pos && !m.shown) {
        m.marker.setLngLat(pos).addTo(map);
        if (missionView && presentation) paintMissionTeamMarker(m.el, t, presentation.state, presentation.etaMinutes, isSel, bn, labelLeft);
        else m.el.setAttribute("aria-label", teamLabel(t, bn)); // addTo puts MapLibre's generic label back
        m.shown = true;
      } else if (!pos && m.shown) {
        m.marker.remove();
        m.shown = false;
      }
    }
    teamMarkers.current.forEach((m, id) => {
      if (!seen.has(id)) {
        m.marker.remove();
        teamMarkers.current.delete(id);
        glides.current.delete(id);
      }
    });
  }, [ready, teams, selected, bn, teamPos, hot, missionView]);

  // ---------- a district lit up from the side list ----------
  const hotDistrict = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !map.getSource("districts")) return;
    const id = hot?.kind === "district" ? hot.id : null;
    if (hotDistrict.current === id) return;
    if (hotDistrict.current) map.setFeatureState({ source: "districts", id: hotDistrict.current }, { hot: false });
    if (id) map.setFeatureState({ source: "districts", id }, { hot: true });
    hotDistrict.current = id;
  }, [ready, hot]);

  // ---------- every frame: glide the badges; a few times a second: routes, dashes, distance lines ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const motion = motionOk();
    let raf = 0;
    let lastRoutes = 0;
    let lastDash = 0;
    let lastLinks = 0;
    let step = 0;
    let drawn = true; // routes on the map: skip the work while no team is moving
    let linksDrawn = true;
    let asgDrawn = true;
    const frame = () => {
      const now = Date.now();
      for (const t of teamsRef.current) {
        const pos = teamPos(t, now);
        if (pos) teamMarkers.current.get(t.id)?.marker.setLngLat(pos);
      }
      if (now - lastRoutes > 250) {
        lastRoutes = now;
        const { selected: sel, showSafety: safe, zones: zs, zonesKey: zk } = live.current;
        const f0 = focusRef.current;
        const features: GeoJSON.Feature[] = [];
        for (const t of teamsRef.current) {
          const m = teamMarkers.current.get(t.id);
          if (m) {
            const pos = teamPos(t, now);
            m.el.classList.toggle("rk-out", !!(f0 && pos && !f0.inside(pos[0], pos[1])));
          }
          if (!isFull(t) || !t.order) continue;
          const fraction = teamFraction(t, now);
          if (fraction === null) continue;
          const isSel = (sel?.kind === "team" && sel.id === t.id) || (live.current.hot?.kind === "team" && live.current.hot.id === t.id);
          if (safe && zs.length) {
            const key = `${t.id}|${t.order.started_at}|${t.order.leg}|${zk}`;
            let cls = safetyCache.current.get(key);
            if (!cls) {
              cls = classifyRoute(t.order.route, zs);
              safetyCache.current.set(key, cls);
            }
            for (const sg of segmentsAhead(cls.segments, fraction * cls.totalM)) {
              if (sg.coords.length < 2) continue;
              features.push({ type: "Feature", geometry: { type: "LineString", coordinates: sg.coords }, properties: { color: SAFETY_COLOR[sg.safety], sel: isSel } });
            }
          } else {
            const rest = remainingRoute(t.order.route, fraction);
            if (rest.length < 2) continue;
            features.push({ type: "Feature", geometry: { type: "LineString", coordinates: rest }, properties: { color: t.color || "#173D32", sel: isSel } });
          }
        }
        if (features.length || drawn) (map.getSource("routes") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
        drawn = features.length > 0;
      }
      if (now - lastLinks > 1000) {
        lastLinks = now;
        // Waiting-for-answer assignments: a dashed line from the team to its group in the team's colour.
        const asgFeatures: GeoJSON.Feature[] = [];
        for (const p of live.current.people) {
          if (p.assignment?.status !== "assigned") continue;
          const team = teamsRef.current.find((t) => t.id === p.assignment?.team_id);
          const at = team ? teamPos(team, now) : null;
          if (at) asgFeatures.push({ type: "Feature", properties: { color: p.assignment.color || TEAM_FALLBACK_COLOR }, geometry: { type: "LineString", coordinates: [at, [p.lng, p.lat]] } });
        }
        if (asgFeatures.length || asgDrawn) (map.getSource("asg-links") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: asgFeatures });
        asgDrawn = asgFeatures.length > 0;
        const { showLinks: on, people: ppl, bn: b } = live.current;
        const f0 = focusRef.current;
        const links = on && ppl.length
          ? nearestLinks(
            ppl,
            teamsRef.current.filter(isFull).map((t) => ({ team: t, at: teamPos(t, now) })).filter((x): x is { team: OpsTeam; at: [number, number] } => !!x.at),
            f0 ? f0.inside : null,
            f0 ? 60 : 40
          )
          : [];
        if (links.length || linksDrawn) (map.getSource("links") as maplibregl.GeoJSONSource | undefined)?.setData(linkFeatures(links));
        linksDrawn = links.length > 0;
        // Labels: team initials and km at the middle of each line.
        const keep = new Set<string>();
        const placed: { x: number; y: number }[] = [];
        for (const l of links.slice(0, f0 ? 60 : 25)) {
          const key = `${l.personId}`;
          const mid: [number, number] = [(l.from[0] + l.to[0]) / 2, (l.from[1] + l.to[1]) / 2];
          // One label per spot: skip a label that would sit on top of another one.
          const px = map.project(mid);
          if (placed.some((q) => Math.abs(q.x - px.x) < 78 && Math.abs(q.y - px.y) < 22)) continue;
          placed.push({ x: px.x, y: px.y });
          keep.add(key);
          const text = `${initials(l.teamName)} · ${kmText(l.km, b)}`;
          const had = linkLabels.current.get(key);
          if (had) {
            had.marker.setLngLat(mid);
            if (had.el.textContent !== text) had.el.textContent = text;
          } else {
            const el = document.createElement("div");
            el.className = "rk-link-lbl";
            el.textContent = text;
            linkLabels.current.set(key, { marker: new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(mid).addTo(map), el });
          }
        }
        linkLabels.current.forEach((v, key) => {
          if (!keep.has(key)) {
            v.marker.remove();
            linkLabels.current.delete(key);
          }
        });
      }
      if (motion && drawn && now - lastDash > 90 && map.getLayer("route-dash")) {
        lastDash = now;
        step = (step + 1) % DASH_STEPS.length;
        map.setPaintProperty("route-dash", "line-dasharray", DASH_STEPS[step]);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ready, teamPos]);

  // Reset manually chosen shelter whenever a different person is selected.
  useEffect(() => {
    setTargetShelterId(null);
  }, [selected?.kind, selected?.id]);

  // ---------- victim-group informative MapLibre Popup ----------
  useEffect(() => {
    const map = mapRef.current;
    victimPopupRef.current?.remove();
    victimPopupRef.current = null;
    if (!ready || !map || mode === "public" || selected?.kind !== "person") return;
    const p = people.find((x) => x.id === selected.id);
    if (!p) return;

    const box = document.createElement("div");
    box.style.cssText = `${missionView ? "min-width:190px;max-width:260px" : "min-width:170px;max-width:230px"};color:#0f172a;line-height:1.35`;

    const row1 = document.createElement("div");
    row1.style.cssText = `display:flex;align-items:center;gap:6px;font-weight:800;font-size:${missionView ? 17 : 13.5}px;color:#0f172a`;
    if (missionView) row1.classList.add("rk-mission-victim-title");
    row1.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#DC2626" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
    const titleSpan = document.createElement("span");
    titleSpan.textContent = bn ? "ভুক্তভোগী দল" : "Victim Group";
    row1.append(titleSpan);

    const row2 = document.createElement("div");
    row2.style.cssText = `display:flex;align-items:center;gap:6px;margin-top:3px;font-weight:700;font-size:${missionView ? 15 : 12.5}px;color:#334155`;
    if (missionView) row2.classList.add("rk-mission-victim-line");
    row2.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#DC2626" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>`;
    const countSpan = document.createElement("span");
    countSpan.textContent = bn ? `(${toBnNum(String(p.people))} জন)` : `(${p.people} ${p.people === 1 ? "person" : "people"})`;
    row2.append(countSpan);

    const row3 = document.createElement("div");
    row3.style.cssText = `display:flex;align-items:center;gap:6px;margin-top:3px;font-weight:700;font-size:${missionView ? 14 : 12}px;color:#64748b`;
    if (missionView) row3.classList.add("rk-mission-victim-line");
    row3.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#DC2626" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
    const condSpan = document.createElement("span");
    const prLabel = PRIORITY_STYLE[p.priority] ? (bn ? PRIORITY_STYLE[p.priority].bn : PRIORITY_STYLE[p.priority].en) : p.priority;
    const isSevereInjury = p.priority === "critical" && (p.needs.includes("medical") || (p.note && /hurt|unconscious|injur|fall|blood|labour/i.test(p.note)));
    const needsWords = p.needs.map((nKey) => (NEED_TEXT[nKey] ? (bn ? NEED_TEXT[nKey].bn : NEED_TEXT[nKey].en) : nKey.replace(/_/g, " "))).join(" · ");
    condSpan.textContent = isSevereInjury
      ? (bn ? "গুরুতর আহত" : "Severely Injured")
      : (needsWords ? `${prLabel} · ${needsWords}` : prLabel);
    row3.append(condSpan);

    box.append(row1, row2, row3);

    const extraParts: string[] = [];
    // "place" is an object (village, area, landmark...) for a real request: written out, never printed as an object.
    const placeLine = placeText(p);
    if (placeLine) extraParts.push(placeLine);
    if (p.vulnerable.length) {
      extraParts.push(p.vulnerable.map((v) => (VULNERABLE_TEXT[v] ? (bn ? VULNERABLE_TEXT[v].bn : VULNERABLE_TEXT[v].en) : v)).join(", "));
    }
    if (p.note && !isSevereInjury) extraParts.push(p.note);
    if (extraParts.length && !missionView) {
      const sub = document.createElement("div");
      sub.style.cssText = "margin-top:4px;padding-top:4px;border-top:1px solid #f1f5f9;font-size:11px;font-weight:600;color:#475569";
      sub.textContent = extraParts.join(" · ");
      box.append(sub);
    }

    const popup = new maplibregl.Popup({
      closeButton: !missionView,
      closeOnClick: false,
      anchor: missionView ? "left" : "bottom-left",
      offset: missionView ? 14 : [8, -32],
      className: missionView ? "rk-victim-popup rk-mission-popup" : "rk-victim-popup",
      maxWidth: "240px",
    })
      .setLngLat([p.lng, p.lat])
      .setDOMContent(box)
      .addTo(map);
    victimPopupRef.current = popup;
    return () => {
      popup.remove();
      if (victimPopupRef.current === popup) victimPopupRef.current = null;
    };
  }, [ready, mode, selected?.kind, selected?.id, people, bn]);

  // ---------- selected victim group: OSRM evacuation routes to nearest backend shelter (fallback: nearest team) ----------
  useEffect(() => {
    const map = mapRef.current;
    const clear = () => {
      if (map && map.getStyle()) {
        (map.getSource("evac-routes") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
        (map.getSource("evac-waypoints") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
      }
      setEvacRoutes([]);
      setActiveTargetShelter(null);
      setRouteUnavailable(false);
      routeLabelMarkers.current.forEach((m) => m.remove());
      routeLabelMarkers.current = [];
    };
    if (!ready || !map || mode === "public" || selected?.kind !== "person" || preview || plan) return clear();
    const p = people.find((x) => x.id === selected.id);
    if (!p) return clear();
    setRouteUnavailable(false);

    const ctrl = new AbortController();
    (async () => {
      // Load registered shelters/facilities near the victim group from backend (/assets/near) alongside loaded scenario shelters.
      let pool = sheltersRef.current;
      try {
        const near = await getNearestAssets(p.lng, p.lat, 25000);
        if (!ctrl.signal.aborted && near.length) {
          const added = near.filter((r) => SHELTER_TYPES.has(r.asset.asset_type)).map((r) => fromAssetShelter(r.asset));
          if (added.length) {
            const merged = mergeShelters(pool, added);
            if (merged.length !== pool.length) {
              pool = merged;
              sheltersRef.current = pool;
              setSheltersVersion((v) => v + 1);
            }
          }
        }
      } catch {
        // Fallback to already-loaded scenario/district shelters.
      }
      if (ctrl.signal.aborted) return;

      let chosenShelter: MapShelter | null = null;
      if (targetShelterId) {
        chosenShelter = pool.find((s) => s.id === targetShelterId) ?? null;
      }
      if (!chosenShelter && pool.length) {
        const candidates = pool
          .map((s) => ({ s, d: distKm([p.lng, p.lat], [s.lng, s.lat]) }))
          .filter((x) => x.d <= 55)
          .sort((a, b) => (a.s.status === "full" ? 1 : 0) - (b.s.status === "full" ? 1 : 0) || a.d - b.d);
        chosenShelter = candidates[0]?.s ?? null;
      }

      let fromPt: { lng: number; lat: number } | null = null;
      let toPt: { lng: number; lat: number } | null = null;
      let originLabel = "";

      if (chosenShelter) {
        fromPt = { lng: p.lng, lat: p.lat };
        toPt = { lng: chosenShelter.lng, lat: chosenShelter.lat };
        originLabel = bn ? chosenShelter.name_bn : chosenShelter.name_en;
      } else {
        const now = Date.now();
        let bestTeam: { t: OpsTeam; at: [number, number]; d: number } | null = null;
        for (const t of teamsRef.current) {
          if (!isFull(t) || !canServe(t, p)) continue;
          const at = teamPos(t, now);
          if (!at) continue;
          const d = distKm(at, [p.lng, p.lat]);
          if (!bestTeam || d < bestTeam.d) bestTeam = { t, at, d };
        }
        if (bestTeam) {
          fromPt = { lng: bestTeam.at[0], lat: bestTeam.at[1] };
          toPt = { lng: p.lng, lat: p.lat };
          originLabel = bestTeam.t.name;
        }
      }

      if (!fromPt || !toPt) {
        clear();
        return;
      }

      const routes = await roadRoutes(fromPt, toPt, 3, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (!routes.length) {
        setActiveTargetShelter(chosenShelter);
        setRouteUnavailable(true);
        return;
      }

      const evaluated = routes.slice(0, 3).map((route) => ({
        route,
        safety: classifyRoute(route.coords, missionView ? [] : live.current.zones),
        originLabel,
      }));
      // Put the safest & fastest route first as Route 1 (Suggested Route).
      const rankWorst = (w: RouteSafety["worst"]) => (w === "safe" ? 0 : w === "risky" ? 1 : 2);
      evaluated.sort((a, b) => rankWorst(a.safety.worst) - rankWorst(b.safety.worst) || a.route.min - b.route.min);

      setActiveTargetShelter(chosenShelter);
      setEvacRoutes(evaluated);
      setActiveRouteIdx(0);

      const bounds = new maplibregl.LngLatBounds([p.lng, p.lat], [p.lng, p.lat]);
      if (chosenShelter) bounds.extend([chosenShelter.lng, chosenShelter.lat]);
      evaluated.forEach((e) => e.route.coords.forEach((c) => bounds.extend(c as [number, number])));
      const assignedTeamId = p.assignment?.team_id ?? p.team_id;
      const now = Date.now();
      for (const team of teamsRef.current) {
        const position = teamPos(team, now);
        if (!position) continue;
        if (team.id === assignedTeamId || distKm(position, [p.lng, p.lat]) <= 3) bounds.extend(position);
      }
      map.fitBounds(bounds, { padding: pad(live.current.clean, { top: 110, bottom: 130, left: 160, right: 160 }), maxZoom: missionView ? 12.2 : 15.5, duration: 950, essential: true });
    })().catch(() => { });

    return () => {
      ctrl.abort();
      clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, mode, selected?.kind, selected?.id, targetShelterId, !!preview, !!plan, zonesKey, bn, missionView, sheltersVersion]);

  // ---------- draw the 3 OSRM route layers (Red / Blue / Grey dashed) + floating route labels ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    routeLabelMarkers.current.forEach((m) => m.remove());
    routeLabelMarkers.current = [];
    const src = map.getSource("evac-routes") as maplibregl.GeoJSONSource | undefined;
    if (!showEvacRoutes || !evacRoutes.length) {
      src?.setData(EMPTY_FC);
      (map.getSource("evac-waypoints") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
      return;
    }

    src?.setData({
      type: "FeatureCollection",
      features: evacRoutes.map((item, idx) => ({
        type: "Feature",
        properties: { idx, active: idx === activeRouteIdx },
        geometry: { type: "LineString", coordinates: item.route.coords },
      })),
    });
    (map.getSource("evac-waypoints") as maplibregl.GeoJSONSource | undefined)?.setData(missionView
      ? EMPTY_FC
      : {
        type: "FeatureCollection",
        features: evacRoutes.flatMap((item, idx) =>
          routeWaypoints(item.route.coords, idx === 0 ? 8 : 6).map((pt) => ({
            type: "Feature" as const,
            properties: { idx },
            geometry: { type: "Point" as const, coordinates: pt },
          }))
        ),
      });

    if (missionView) return;

    const placeRouteLabels = () => {
      routeLabelMarkers.current.forEach((m) => m.remove());
      routeLabelMarkers.current = [];
      const placed: { x: number; y: number }[] = [];
      const selectedPerson = live.current.selected?.kind === "person" ? live.current.people.find((x) => x.id === live.current.selected?.id) : null;
      if (selectedPerson) placed.push(map.project([selectedPerson.lng, selectedPerson.lat]));
      if (activeTargetShelter) placed.push(map.project([activeTargetShelter.lng, activeTargetShelter.lat]));

      const preferredFracs = [
        [0.42, 0.34, 0.56, 0.25, 0.7],
        [0.54, 0.65, 0.36, 0.74, 0.25],
        [0.64, 0.48, 0.76, 0.3, 0.2],
      ];

      evacRoutes.forEach((item, idx) => {
        const coords = item.route.coords;
        if (!coords.length) return;
        const fracs = preferredFracs[idx] ?? [0.5, 0.35, 0.65];
        let chosenPt = coords[Math.floor(coords.length * fracs[0])];
        for (const f of fracs) {
          const candidate = coords[Math.min(coords.length - 1, Math.max(0, Math.floor(coords.length * f)))];
          const px = map.project(candidate);
          if (!placed.some((q) => Math.abs(q.x - px.x) < 110 && Math.abs(q.y - px.y) < 52)) {
            chosenPt = candidate;
            break;
          }
        }
        placed.push(map.project(chosenPt));

        const el = document.createElement("button");
        el.type = "button";
        el.className = `rk-route-pill rk-route-pill--${idx}${idx === activeRouteIdx ? " is-active" : ""}`;
        el.style.zIndex = idx === 0 ? "7" : idx === 1 ? "6" : "5";
        const mins = Math.max(1, Math.round(item.route.min));
        const routeTitle = bn ? `পথ ${toBnNum(String(idx + 1))}` : `Route ${idx + 1}`;
        const etaStr = bn ? `${toBnNum(String(mins))} মিনিট` : `${mins} min`;
        const iconColor = idx === 0 ? "#DC2626" : idx === 1 ? "#2563EB" : "#64748B";

        const top = document.createElement("span");
        top.className = "rp-top";
        top.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="${iconColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/></svg>`;
        const titleNode = document.createElement("span");
        titleNode.textContent = routeTitle;
        top.append(titleNode);

        const sub = document.createElement("span");
        sub.className = "rp-sub";
        sub.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${iconColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>`;
        const distNode = document.createElement("span");
        distNode.textContent = `${fmtRouteKm(item.route.km, bn)} · ${etaStr}`;
        sub.append(distNode);

        el.append(top, sub);
        el.setAttribute("aria-label", `${routeTitle}: ${fmtRouteKm(item.route.km, bn)}, ${etaStr}`);
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          setActiveRouteIdx(idx);
        });

        const marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(chosenPt).addTo(map);
        routeLabelMarkers.current.push(marker);
      });
    };

    placeRouteLabels();
    map.on("zoomend", placeRouteLabels);
    return () => {
      map.off("zoomend", placeRouteLabels);
      routeLabelMarkers.current.forEach((m) => m.remove());
      routeLabelMarkers.current = [];
    };
  }, [ready, evacRoutes, activeRouteIdx, activeTargetShelter, showEvacRoutes, bn, missionView]);

  // ---------- prominent green home-icon shelter markers + backend GeoJSON sync ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;

    const allShelters = sheltersRef.current;
    (map.getSource("shelters") as maplibregl.GeoJSONSource | undefined)?.setData(
      showShelters
        ? {
          type: "FeatureCollection",
          features: allShelters.map((s) => ({ type: "Feature", geometry: { type: "Point", coordinates: [s.lng, s.lat] }, properties: { ...s } })),
        }
        : EMPTY_FC
    );

    const syncShelterMarkers = () => {
      shelterMarkers.current.forEach((m) => m.remove());
      shelterMarkers.current = [];
      if (!showShelters) return;

      const z = map.getZoom();
      const f0 = focusRef.current;
      if (z < 9.5 && !f0 && !activeTargetShelter) return;

      const center = map.getCenter();
      const visible: MapShelter[] = [];
      const selectedMission = missionView && live.current.selected?.kind === "person";
      if (activeTargetShelter) visible.push(activeTargetShelter);
      if (!selectedMission && (z >= 9.5 || f0)) {
        const mapBounds = map.getBounds();
        const others = allShelters
          .filter((s) => s.id !== activeTargetShelter?.id && (mapBounds.contains([s.lng, s.lat]) || (f0 && f0.inside(s.lng, s.lat))))
          .sort((a, b) => distKm([center.lng, center.lat], [a.lng, a.lat]) - distKm([center.lng, center.lat], [b.lng, b.lat]))
          .slice(0, 14);
        visible.push(...others);
      }

      const chosenRoute = evacRoutes[activeRouteIdx] ?? evacRoutes[0];
      const mapWidth = map.getContainer().clientWidth;

      for (const sh of visible) {
        const isTarget = activeTargetShelter?.id === sh.id;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `rk-shelter-marker${missionView ? " rk-mission-shelter" : ""}${isTarget ? " is-target" : ""}`;
        btn.style.zIndex = isTarget ? "8" : "5";
        const name = bn ? sh.name_bn : sh.name_en;
        btn.setAttribute("aria-label", name);

        const pin = document.createElement("span");
        pin.className = "rk-shelter-pin";
        pin.innerHTML = `<svg width="36" height="44" viewBox="0 0 36 44" fill="none" aria-hidden="true">
          <path d="M18 1.5C9.44 1.5 2.5 8.44 2.5 17c0 10.95 13.7 24.08 14.68 25a1.2 1.2 0 0 0 1.64 0C19.8 41.08 33.5 27.95 33.5 17 33.5 8.44 26.56 1.5 18 1.5Z" fill="#15803D" stroke="#FFFFFF" stroke-width="2.4"/>
          <path d="M18 9.2L10.4 15.6h2.1v6.6h4v-4.2h3v4.2h4v-6.6h2.1L18 9.2Z" fill="#FFFFFF"/>
        </svg>`;
        btn.append(pin);

        if (isTarget || (!missionView && z >= 12)) {
          const card = document.createElement("div");
          const px = map.project([sh.lng, sh.lat]);
          card.className = `rk-shelter-card${px.x > mapWidth * 0.65 ? " is-left" : ""}`;
          const nameEl = document.createElement("div");
          nameEl.className = "sh-name";
          nameEl.textContent = name;
          const metaEl = document.createElement("div");
          metaEl.className = "sh-meta";
          if (isTarget && chosenRoute) {
            metaEl.textContent = `(${fmtRouteKm(chosenRoute.route.km, bn)} · ${minText(chosenRoute.route.min, bn)})`;
          } else if (sh.capacity != null) {
            metaEl.textContent = bn ? `ধারণক্ষমতা ${toBnNum(String(sh.capacity))} জন` : `Capacity ${sh.capacity}`;
          } else {
            metaEl.textContent = bn ? "আশ্রয়কেন্দ্র" : "Shelter";
          }
          card.append(nameEl);
          if (!missionView) card.append(metaEl);
          btn.append(card);
        }

        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (live.current.selected?.kind === "person") {
            setTargetShelterId(sh.id);
          }
        });

        const marker = new maplibregl.Marker({ element: btn, anchor: "bottom" }).setLngLat([sh.lng, sh.lat]).addTo(map);
        shelterMarkers.current.push(marker);
      }
    };

    syncShelterMarkers();
    map.on("moveend", syncShelterMarkers);
    return () => {
      map.off("moveend", syncShelterMarkers);
      shelterMarkers.current.forEach((m) => m.remove());
      shelterMarkers.current = [];
    };
  }, [ready, sheltersVersion, showShelters, activeTargetShelter, evacRoutes, activeRouteIdx, focus, userLoc, bn, missionView, selected?.kind, selected?.id]);

  // Toggle Map / Satellite base layer + Layer controls
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const showMap = mapType === "map";
    for (const id of basemapLayerIds.current) {
      if (id === "satellite" || id === "bg" || id === "background") continue;
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", showMap ? "visible" : "none");
    }
    if (map.getLayer("osm")) map.setLayoutProperty("osm", "visibility", showMap ? "visible" : "none");
    if (map.getLayer("satellite")) map.setLayoutProperty("satellite", "visibility", showMap ? "none" : "visible");
  }, [ready, mapType]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const vis = showBoundaries ? "visible" : "none";
    for (const id of ["division-tint", "district-line", "division-line"]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
    }
  }, [ready, showBoundaries]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const vis = showEvacRoutes ? "visible" : "none";
    for (const id of [
      "evac-route-1-casing", "evac-route-1-line",
      "evac-route-2-casing", "evac-route-2-line",
      "evac-route-3-casing", "evac-route-3-line",
      "evac-waypoints",
    ]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
    }
  }, [ready, showEvacRoutes]);

  // Current GPS location action
  const locateMe = useCallback(async () => {
    const map = mapRef.current;
    if (!map || locating) return;
    setLocating(true);
    setLocNotice(null);
    try {
      const [lng, lat] = await readGpsPosition();
      const pt = { lng, lat };
      setUserLoc(pt);
      if (!userLocMarkerRef.current) {
        const dot = document.createElement("div");
        dot.className = "rk-user-loc";
        dot.title = bn ? "আপনার অবস্থান" : "Your location";
        userLocMarkerRef.current = new maplibregl.Marker({ element: dot, anchor: "center" }).setLngLat([pt.lng, pt.lat]).addTo(map);
      } else {
        userLocMarkerRef.current.setLngLat([pt.lng, pt.lat]);
      }
      map.flyTo({ center: [pt.lng, pt.lat], zoom: Math.max(map.getZoom(), 13.5), duration: 1000, essential: true });
    } catch {
      setLocNotice(bn ? "অবস্থান পাওয়া যায়নি। অনুগ্রহ করে লোকেশন অনুমতি দিন।" : "Location unavailable. Please allow browser location access.");
      window.setTimeout(() => setLocNotice(null), 4000);
    } finally {
      setLocating(false);
    }
  }, [locating, bn]);

  // ---------- the send card's route ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const src = map.getSource("preview") as maplibregl.GeoJSONSource | undefined;
    if (!preview || preview.length < 2) return void src?.setData(EMPTY_FC);
    const safety = classifyRoute(preview, zones);
    src?.setData({
      type: "FeatureCollection",
      features: safety.segments.map((sg) => ({ type: "Feature", properties: { color: SAFETY_COLOR[sg.safety] }, geometry: { type: "LineString", coordinates: sg.coords } })),
    });
    const b = new maplibregl.LngLatBounds();
    preview.forEach((c) => b.extend(c as [number, number]));
    map.fitBounds(b, { padding: pad(clean, { top: 120, bottom: 220, left: 420, right: 90 }), maxZoom: 13.5, duration: 900 });
  }, [ready, preview, zones, clean]);

  // ---------- a proposed rescue plan ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const src = map.getSource("plan") as maplibregl.GeoJSONSource | undefined;
    if (!plan) return void src?.setData(EMPTY_FC);
    const features: GeoJSON.Feature[] = [];
    const markers: maplibregl.Marker[] = [];
    const b = new maplibregl.LngLatBounds();
    const end: [number, number] = [plan.point.lng, plan.point.lat];
    b.extend(end);
    const line = (kind: string, color: string, coordinates: [number, number][]) => {
      features.push({ type: "Feature", properties: { kind, color }, geometry: { type: "LineString", coordinates } });
      coordinates.forEach((c) => b.extend(c));
    };
    for (const t of plan.teams) {
      const color = t.color || "#247A5B";
      if (t.alternative) line("alt", color, t.alternative);
      if (t.route) line("road", color, t.route);
      else line("straight", color, [[t.position.lng, t.position.lat], end]);
      const el = document.createElement("div");
      el.dataset.testid = "plan-marker";
      el.style.cssText = "pointer-events:none;max-width:210px;border-radius:999px;background:#fff;padding:4px 10px;font-size:11.5px;font-weight:700;color:#173B2D;box-shadow:0 1px 4px rgba(0,0,0,.18);border:2px dashed";
      el.style.borderColor = color;
      el.textContent = t.label;
      markers.push(new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -20] }).setLngLat([t.position.lng, t.position.lat]).addTo(map));
    }
    src?.setData({ type: "FeatureCollection", features });
    if (plan.teams.length) map.fitBounds(b, { padding: pad(clean, { top: 140, bottom: 220, left: 420, right: 120 }), maxZoom: 12.5, duration: 900 });
    return () => markers.forEach((m) => m.remove());
  }, [ready, plan, clean]);

  // ---------- fly and fit ----------
  const fitAll = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const now = Date.now();
    const f0 = focusRef.current;
    const b = new maplibregl.LngLatBounds();
    const add = (p: [number, number]) => {
      if (!f0 || f0.inside(p[0], p[1])) b.extend(p);
    };
    teamsRef.current.forEach((t) => {
      const p = teamPos(t, now);
      if (p) add(p);
    });
    people.forEach((p) => add([p.lng, p.lat]));
    if (!f0)
      areas.forEach((a) => {
        const g = shapes.current.get(a.pcode);
        if (g) {
          const [w, s, e, n] = geometryBounds(g);
          b.extend([w, s]).extend([e, n]);
        }
      });
    map.resize(); // the container may have changed size since the map was made
    if (b.isEmpty()) map.fitBounds(f0 ? f0.info.bbox : BANGLADESH_BBOX, { padding: f0 ? pad(live.current.clean, FOCUS_PADDING) : 24, duration: 900 });
    else map.fitBounds(b, { padding: pad(live.current.clean, { top: 110, bottom: 120, left: 70, right: 80 }), maxZoom: 14, duration: 1100 });
  }, [people, areas, teamPos]);

  useEffect(() => {
    if (!ready || fittedLive.current) return;
    if (focusRef.current) return;
    // In the standard rescue/command view, keep the full-country overview on initial load.
    // Only auto-fly when an item is explicitly selected by the user, or in mission-view mode.
    if (!missionView && !selected) {
      fittedLive.current = true;
      return;
    }
    if (selected) {
      const map = mapRef.current;
      if (!map) return;
      if (selected.kind === "person") {
        const person = people.find((p) => p.id === selected.id);
        if (person) {
          fittedLive.current = true;
          map.flyTo({ center: [person.lng, person.lat], zoom: missionView ? 12.2 : 14.5, duration: 900, essential: true });
        }
      } else if (selected.kind === "team") {
        const team = teams.find((candidate) => candidate.id === selected.id);
        const position = team ? teamPos(team, Date.now()) : null;
        if (position) {
          fittedLive.current = true;
          map.flyTo({ center: position, zoom: 13.5, duration: 900, essential: true });
        }
      }
      return;
    }
    // missionView only: auto-fly to the most critical active incident or nearest team.
    if (!people.length && !teams.length) return;
    fittedLive.current = true;
    const t = window.setTimeout(() => {
      const map = mapRef.current;
      if (!map) return;
      const incident = [...people]
        .sort((a, b) => {
          const rank = (priority: OpsPerson["priority"]) => priority === "critical" ? 0 : priority === "urgent" ? 1 : 2;
          return rank(a.priority) - rank(b.priority);
        })
        .find((p) => Number.isFinite(p.lng) && Number.isFinite(p.lat));
      if (incident) {
        map.flyTo({ center: [incident.lng, incident.lat], zoom: missionView ? 12.2 : 14.5, duration: 900, essential: true });
        return;
      }
      const team = teams.find((candidate) => teamPos(candidate, Date.now()));
      const position = team ? teamPos(team, Date.now()) : null;
      if (position) map.flyTo({ center: position, zoom: 13.5, duration: 900, essential: true });
    }, 120);
    return () => window.clearTimeout(t);
  }, [ready, people, teams, selected, teamPos, missionView]);

  const flyTo = useCallback((s: Selection) => {
    const map = mapRef.current;
    if (!map) return;
    const opts = { duration: 1200, essential: true, curve: 1.5 };
    // Leaving the focused district for something outside it: drop the focus first.
    const f0 = focusRef.current;
    const goTo = (lng: number, lat: number) => {
      if (f0 && !f0.inside(lng, lat)) {
        focusRef.current = null;
        setFocus(null);
        live.current.onFocusChange?.(null);
        wrapRef.current?.classList.remove("rk-focus");
        (map.getSource("focus") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
        (map.getSource("upazilas") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
        map.setFilter("focus-line", ["==", ["get", "pcode"], ""]);
        map.setFilter("focus-glow", ["==", ["get", "pcode"], ""]);
        upazilaLabels.current.forEach((m) => m.remove());
        upazilaLabels.current = [];
      }
      map.setMaxBounds(MAX_BOUNDS);
    };
    if (s.kind === "team") {
      const t = teamsRef.current.find((x) => x.id === s.id);
      const p = t && teamPos(t, Date.now());
      if (p) {
        goTo(p[0], p[1]);
        map.flyTo({ ...opts, center: p, zoom: Math.max(map.getZoom(), 12.5) });
      }
    } else if (s.kind === "person") {
      const p = people.find((x) => x.id === s.id);
      if (p) {
        goTo(p.lng, p.lat);
        const targetZoom = missionView ? Math.max(12.2, Math.min(15, map.getZoom())) : Math.min(16, Math.max(map.getZoom(), 14.5));
        map.flyTo({ ...opts, center: [p.lng, p.lat], zoom: targetZoom });
      }
    } else {
      const g = shapes.current.get(s.id);
      const a = areas.find((x) => x.pcode === s.id) as (AreaLike & { center?: { lng: number; lat: number } }) | undefined;
      if (a?.center) goTo(a.center.lng, a.center.lat);
      if (g) map.fitBounds(geometryBounds(g), { padding: 80, maxZoom: 12.5, duration: 1200 });
      else if (a?.center) map.flyTo({ ...opts, center: [a.center.lng, a.center.lat], zoom: 11 });
    }
  }, [people, areas, teamPos, missionView]);

  const focusMission = useCallback(() => {
    if (missionView) setShowBoundaries(false);
    if (selected?.kind === "person") {
      const person = people.find((item) => item.id === selected.id);
      if (person && evacRoutes.length) {
        const bounds = new maplibregl.LngLatBounds([person.lng, person.lat], [person.lng, person.lat]);
        if (activeTargetShelter) bounds.extend([activeTargetShelter.lng, activeTargetShelter.lat]);
        evacRoutes.forEach(({ route }) => route.coords.forEach((point) => bounds.extend(point as [number, number])));
        mapRef.current?.fitBounds(bounds, {
          padding: pad(clean, { top: 110, bottom: 130, left: 160, right: 160 }),
          maxZoom: missionView ? 12.2 : 15.5,
          duration: 900,
          essential: true,
        });
      } else {
        flyTo(selected);
      }
    } else if (selected) flyTo(selected);
    else if (!missionView) fitAll();
  }, [selected, people, evacRoutes, activeTargetShelter, clean, flyTo, fitAll, missionView]);

  useImperativeHandle(ref, () => ({ flyTo, fitAll, focusDistrict }), [flyTo, fitAll, focusDistrict]);

  const zoomBy = (d: number) => mapRef.current?.easeTo({ zoom: (mapRef.current?.getZoom() ?? 7) + d, duration: 350 });
  const t2 = (en: string, bnText: string) => (bn ? bnText : en);
  const focusStats = useMemo(() => {
    if (!focus) return null;
    return areaTotals(areas, focus.pcode, demoOnly);
  }, [focus, areas, demoOnly]);

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />
      {mapError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#FAF8F2] p-6 text-center text-sm text-rk-muted">
          {t2("Interactive map unavailable in this browser (WebGL disabled).", "এই ব্রাউজারে মানচিত্র দেখানো যাচ্ছে না (WebGL বন্ধ)।")}
        </div>
      )}
      <div style={missionView ? undefined : { top: controlsTop }} className={`absolute ${missionView ? "right-5 top-6 gap-3" : "left-3 gap-1.5"} z-10 flex flex-col`} role="toolbar" aria-label={t2("Map controls", "মানচিত্র নিয়ন্ত্রণ")}>
        <div className={`flex flex-col overflow-hidden bg-white shadow-md ring-1 ring-black/5 ${missionView ? "rounded-[20px]" : "rounded-xl"}`}>
          <MapButton missionView={missionView} label={t2("Zoom in", "কাছে আনুন")} onClick={() => zoomBy(1)}><Plus className={missionView ? "h-6 w-6" : "h-4 w-4"} /></MapButton>
          <MapButton missionView={missionView} label={t2("Zoom out", "দূরে নিন")} onClick={() => zoomBy(-1)} divider><Minus className={missionView ? "h-6 w-6" : "h-4 w-4"} /></MapButton>
        </div>
        <div className={`flex flex-col overflow-hidden bg-white shadow-md ring-1 ring-black/5 ${missionView ? "rounded-[20px]" : "rounded-xl"}`}>
          {missionView ? (
            <>
              <MapButton missionView label={t2("Focus active mission", "সক্রিয় মিশনে ফিরে যান")} onClick={focusMission}>
                <Home className="h-6 w-6" />
              </MapButton>
              <MapButton missionView label={t2("Toggle routes", "পথ দেখান বা লুকান")} pressed={showEvacRoutes} onClick={() => setShowEvacRoutes((v) => !v)} divider>
                <Route className="h-6 w-6" />
              </MapButton>
            </>
          ) : (
            <>
              <MapButton label={t2("My current location", "আমার বর্তমান অবস্থান")} pressed={!!userLoc} onClick={locateMe}>
                <LocateFixed className={`h-4 w-4 ${locating ? "animate-pulse" : ""}`} />
              </MapButton>
              <MapButton label={t2("Layer controls", "স্তর নিয়ন্ত্রণ")} pressed={layersOpen} onClick={() => setLayersOpen((v) => !v)} divider>
                <Layers className="h-4 w-4" />
              </MapButton>
            </>
          )}
        </div>
        {missionView && (
          <MapButton missionView accent label={t2("Layer controls", "স্তর নিয়ন্ত্রণ")} pressed={layersOpen} onClick={() => setLayersOpen((v) => !v)}>
            <Layers className="h-6 w-6" />
          </MapButton>
        )}
      </div>

      {/* Layer controls popover */}
      {layersOpen && (
        <div
          role="region"
          aria-label={t2("Layer controls", "স্তর নিয়ন্ত্রণ")}
          style={missionView ? undefined : { top: controlsTop }}
          className={`absolute ${missionView ? "right-[92px] top-6" : "left-14"} z-20 w-56 rounded-2xl border border-slate-200 bg-white/95 p-3 text-xs font-semibold text-slate-700 shadow-lg backdrop-blur`}
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-extrabold text-slate-900">{t2("Map Layers", "মানচিত্রের স্তর")}</span>
            <button type="button" onClick={() => setLayersOpen(false)} aria-label={t2("Close", "বন্ধ করুন")} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-1.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-50">
              <span>{t2("Evacuation routes", "উদ্ধার ও আশ্রয় পথ")}</span>
              <input type="checkbox" checked={showEvacRoutes} onChange={(e) => setShowEvacRoutes(e.target.checked)} className="h-3.5 w-3.5 accent-[#165B43]" />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-50">
              <span>{t2("Shelters", "আশ্রয়কেন্দ্র")}</span>
              <input type="checkbox" checked={showShelters} onChange={(e) => setShowShelters(e.target.checked)} className="h-3.5 w-3.5 accent-[#165B43]" />
            </label>
            {!missionView && (
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-50">
                <span className="inline-flex items-center gap-1"><ShieldAlert className="h-3.5 w-3.5 text-amber-600" />{t2("Simulated flood areas", "সিমুলেটেড বন্যা-এলাকা")}</span>
                <input type="checkbox" checked={showSafety} onChange={(e) => setShowSafety(e.target.checked)} className="h-3.5 w-3.5 accent-[#165B43]" />
              </label>
            )}
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-50">
              <span>{t2("District borders", "জেলার সীমানা")}</span>
              <input type="checkbox" checked={showBoundaries} onChange={(e) => setShowBoundaries(e.target.checked)} className="h-3.5 w-3.5 accent-[#165B43]" />
            </label>
            {mode !== "public" && (
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-50">
                <span className="inline-flex items-center gap-1"><Ruler className="h-3.5 w-3.5 text-slate-600" />{t2("Nearest-team links", "নিকটতম দলের দূরত্ব")}</span>
                <input type="checkbox" checked={showLinks} onChange={(e) => setShowLinks(e.target.checked)} className="h-3.5 w-3.5 accent-[#165B43]" />
              </label>
            )}
          </div>
          <div className="mt-2.5 flex gap-1.5 border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={() => { setShowBoundaries(true); focusDistrict(null); setLayersOpen(false); }}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
            >
              <Home className="h-3 w-3" />
              {t2("District overview", "জেলা মানচিত্র")}
            </button>
            <button
              type="button"
              onClick={() => { fitAll(); setLayersOpen(false); }}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
            >
              <Maximize2 className="h-3 w-3" />
              {t2("Fit all", "সব দেখুন")}
            </button>
          </div>
        </div>
      )}

      {roadGap && !tileTrouble && (
        <div role="status" data-testid="map-road-gap" className="absolute inset-x-3 bottom-14 z-20 mx-auto max-w-md rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs font-semibold leading-relaxed text-slate-700 shadow-md">
          {t2("No roads are drawn in this view. Rural roads and paths are often missing from OpenStreetMap. That does not mean the area is unreachable, and nothing here shows a road is passable.", "এই দৃশ্যে কোনো রাস্তা আঁকা নেই। গ্রামের সড়ক ও পথ প্রায়ই ওপেনস্ট্রিটম্যাপে থাকে না। এর মানে এলাকায় যাওয়া যায় না নয়, আর কোনো রাস্তা চলাচলযোগ্য তাও এখানে বলা হচ্ছে না।")}
        </div>
      )}

      {tileTrouble && (
        <div role="status" data-testid="map-tile-trouble" className="absolute inset-x-3 bottom-14 z-20 mx-auto max-w-md rounded-xl border border-amber-200 bg-white/95 px-3 py-2 text-xs font-semibold leading-relaxed text-amber-800 shadow-md">
          {t2("Some map tiles could not load (slow or lost connection). Roads, rivers and labels may be missing in places. A blank area does not mean there is no road there.", "মানচিত্রের কিছু অংশ লোড হয়নি (ধীর বা বিচ্ছিন্ন সংযোগ)। কিছু জায়গায় রাস্তা, নদী ও নাম দেখা নাও যেতে পারে। ফাঁকা অংশ মানে সেখানে রাস্তা নেই নয়।")}
        </div>
      )}

      {locNotice && (
        <div role="status" style={{ top: controlsTop }} className="absolute left-14 z-20 rounded-xl border border-amber-200 bg-white/95 px-3 py-1.5 text-xs font-semibold text-amber-800 shadow-md">
          {locNotice}
        </div>
      )}

      {/* Map / Satellite Toggle */}
      {missionView ? (
        <div className="pointer-events-auto absolute left-5 top-6 z-10 inline-flex h-[58px] items-center rounded-full border border-slate-200 bg-white p-1 shadow-md">
          <button type="button" onClick={() => setMapType("map")} className={`inline-flex h-[50px] items-center gap-2 rounded-full px-6 text-[18px] font-bold text-slate-800 transition ${mapType === "map" ? "border border-slate-200 bg-white shadow-sm" : "hover:bg-slate-50"}`}>
            {t2("Map", "মানচিত্র")}<ChevronDown className="h-5 w-5" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setMapType("satellite")} className={`h-[50px] rounded-full px-6 text-[18px] font-semibold transition ${mapType === "satellite" ? "bg-white text-slate-800 shadow-sm" : "text-slate-600 hover:bg-slate-50"}`}>
            {t2("Satellite", "স্যাটেলাইট")}
          </button>
        </div>
      ) : (
        <div style={{ top: controlsTop }} className="pointer-events-auto absolute right-3 z-10 inline-flex rounded-full border border-slate-200 bg-white p-0.5 shadow-md">
          {(["map", "satellite"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setMapType(t)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${mapType === t ? "bg-[#165B43] text-white shadow-xs" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {t === "map" ? (bn ? "মানচিত্র" : "Map") : (bn ? "স্যাটেলাইট" : "Satellite")}
            </button>
          ))}
        </div>
      )}

      {!externalFocusBar && (!clean || focus) && (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-14">
          <FocusBar focus={focus} bn={bn} waiting={focusStats?.waiting ?? 0} red={focusStats?.red ?? 0} onExit={() => focusDistrict(null)} />
        </div>
      )}
      <CommandMapLegend
        mode={mode}
        bn={bn}
        hasRoutes={showEvacRoutes && evacRoutes.length > 0}
        routeCount={showEvacRoutes ? evacRoutes.length : 0}
        missionView={missionView}
      />
      {!state && (
        <div className="absolute left-1/2 top-14 z-10 -translate-x-1/2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-bold text-slate-700 shadow animate-pulse">
          {bn ? "লাইভ তথ্য আসছে…" : "Loading the live picture…"}
        </div>
      )}
      {routeUnavailable && (
        <div role="status" className="absolute bottom-14 left-1/2 z-10 -translate-x-1/2 rounded-xl border border-amber-200 bg-white/95 px-3 py-2 text-xs font-semibold text-amber-900 shadow">
          {bn ? "OSRM সড়কপথ পাওয়া যায়নি; কোনো সরলরেখা পথ দেখানো হচ্ছে না।" : "No OSRM road route is available; no straight-line route is shown."}
        </div>
      )}
    </div>
  );
});

function MapButton({ label, onClick, children, pressed, divider, missionView, accent }: { label: string; onClick: () => void; children: React.ReactNode; pressed?: boolean; divider?: boolean; missionView?: boolean; accent?: boolean }) {
  const colors = accent
    ? "bg-[#16834c] text-white hover:bg-[#137443]"
    : missionView || pressed === undefined
      ? "text-slate-700 hover:bg-slate-100"
      : pressed
        ? "bg-rk-forest text-white hover:bg-rk-brand-strong"
        : "text-slate-500 hover:bg-slate-100";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={`flex ${missionView ? "h-[58px] w-[58px]" : "h-9 w-9"} items-center justify-center transition ${accent ? "rounded-[20px] shadow-md ring-1 ring-black/5" : ""} ${divider ? "border-t border-slate-200" : ""} ${colors}`}
    >
      {children}
    </button>
  );
}

/** Where the map is: "Bangladesh" with a hint, or "Bangladesh › Sylhet › Sunamganj" with the counts and a way back. */
export function FocusBar({ focus, bn, waiting, red, onExit, demo = false }: { focus: MapFocus | null; bn: boolean; waiting: number; red: number; onExit: () => void; demo?: boolean }) {
  const t2 = (en: string, bnText: string) => (bn ? bnText : en);
  if (!focus) {
    return (
      <div className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-slate-600 shadow-md ring-1 ring-black/5">
        <b className="font-extrabold text-rk-forest">{t2("Bangladesh", "বাংলাদেশ")}</b>
        <span className="hidden truncate sm:inline">{t2("Scroll to zoom · drag to move · click a district to focus on it", "স্ক্রল করে জুম · টেনে সরান · জেলায় চাপ দিয়ে মনোযোগ দিন")}</span>
        <span className="truncate sm:hidden">{t2("Tap a district to focus", "জেলায় চাপ দিন")}</span>
      </div>
    );
  }
  return (
    <div role="status" className="pointer-events-auto inline-flex max-w-full items-center gap-1.5 rounded-full bg-rk-forest py-1 pl-3.5 pr-1 text-xs font-semibold text-white shadow-lg">
      <button type="button" onClick={onExit} className="opacity-80 hover:underline">{t2("Bangladesh", "বাংলাদেশ")}</button>
      <ChevronRight className="h-3 w-3 opacity-60" aria-hidden="true" />
      <span className="hidden opacity-80 sm:inline">{bn ? `${DIVISIONS_BN[focus.division] || focus.division}` : focus.division}</span>
      <ChevronRight className="hidden h-3 w-3 opacity-60 sm:inline" aria-hidden="true" />
      <b className="truncate text-sm font-extrabold">{placeName({ level: 2, pcode: focus.pcode, name: focus.name }, bn)}</b>
      {waiting > 0 && (
        <span className="ml-1 hidden rounded-full px-2 py-0.5 text-[11px] font-bold sm:inline" style={{ background: STATE_COLOR.red }}>
          {t2(`${waiting} ${waiting === 1 ? "person" : "people"} waiting · ${red} ${red === 1 ? "area needs" : "areas need"} help`, `${toBnNum(String(waiting))} জন অপেক্ষায় · ${toBnNum(String(red))}টি এলাকায় ${STATE_TEXT.red.bn}`)}
          {demo && t2(" (simulated demo)", " (সিমুলেটেড ডেমো)")}
        </span>
      )}
      <button type="button" onClick={onExit} className="ml-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 font-bold hover:bg-white/25" aria-label={t2("Back to all of Bangladesh", "পুরো বাংলাদেশে ফিরুন")}>
        <X className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">{t2("All Bangladesh", "পুরো বাংলাদেশ")}</span>
      </button>
    </div>
  );
}
