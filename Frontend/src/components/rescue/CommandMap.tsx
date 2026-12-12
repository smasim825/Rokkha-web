"use client";

// The Command centre map (spec 6.2 / 6.3). It opens on the whole of
// Bangladesh, coloured by division with district borders and names. Click a
// district and the map flies there and darkens everything else, so only that
// district is in view (its upazilas are drawn and named); Esc or "All
// Bangladesh" goes back. On top: upazilas tinted by coverage, team badges
// gliding along their road routes, the people asking for help (clustered
// when zoomed out), simulated flood zones from the forecast with every route
// coloured safe / risky / blocked, and a line from each waiting person to
// the nearest team that may go. Public mode shows no people.
// Data comes from the shared live store (useOpsState); colours, geometry and
// marker elements live in commandMapLayers.ts and commandMapExtras.ts.

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ChevronRight, Home, Maximize2, Minus, Plus, Ruler, ShieldAlert, X } from "lucide-react";
import { teamPositionAt } from "@/lib/opsGeo";
import { distKm, kmText } from "@/lib/geo";
import { classifyRoute, segmentsAhead, zoneRing, SAFETY_COLOR, SAFETY_TEXT, type RouteSafety } from "@/lib/routeSafety";
import type { OpsPerson, OpsTeam, PublicState } from "@/services/operations";
import { roadRoutes, type RoadRoute } from "@/services/routing";
import { getScenarioShelters, type ScenarioShelter } from "@/services/scenario";
import { DIVISIONS_BN, toBnNum } from "@/lib/translations";
import { BANGLADESH_BBOX, loadDistricts, loadDivisions, loadIndex, loadMask, loadUpazilas, placeName, type Place } from "../map/geoData";
import { POLL_MS, useOpsState, type OpsMode } from "./useOpsState";
import { useHazards } from "./useHazards";
import { CommandMapLegend } from "./CommandMapLegend";
import {
  AREA_FILL_PAINT, AREA_LINE_PAINT, BASE_STYLE, DASH_STEPS, EMPTY_FC, STATE_COLOR, STATE_TEXT, TEAM_FALLBACK_COLOR,
  areaFeatures, areaTip, clusterBubble, districtOf, ensureStyles, geometryBounds, initials, paintTeamBadge, peopleFeatures, teamLabel,
  personPin, remainingRoute, teamFraction, type AreaLike, type Selection,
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
  /** A route being considered (the send card): drawn with its safe / risky / blocked stretches. */
  preview?: [number, number][] | null;
  /** The district or team to light up (set by the map's own hover and by the side lists). */
  hot?: Hover | null;
  /** Told when the mouse moves onto or off a district or team on the map. */
  onHover?: (h: Hover | null) => void;
  /** Side panels hold the controls: fitted views only keep clear of the map's own buttons. */
  clean?: boolean;
}

type AnyTeam = OpsTeam | PublicState["teams"][number];
type Glide = { from: [number, number]; to: [number, number]; t0: number };
type TeamMarker = { marker: maplibregl.Marker; el: HTMLButtonElement; look: string; shown: boolean };
type DistrictFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, { pcode: string; name: string; division: string; division_pcode: string }>;

const isFull = (t: AnyTeam): t is OpsTeam => "order" in t;
const motionOk = () => typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
// Wide enough that a wide screen can still show the whole country (the mask hides everything outside it).
const MAX_BOUNDS: [[number, number], [number, number]] = [[83.5, 18.6], [97.2, 28.4]];
const FOCUS_PADDING = { top: 120, bottom: 130, left: 70, right: 80 };
const pad = (clean: boolean | undefined, overlay: { top: number; bottom: number; left: number; right: number }) => (clean ? CLEAN_PAD : overlay);

export const CommandMap = forwardRef<CommandMapHandle, Props>(function CommandMap(
  { mode, selected, onSelect, onPickPoint, bn, onFocusChange, externalFocusBar, preview, hot, onHover, clean },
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
  const index = useRef<Place[]>([]);
  const labelMarkers = useRef<{ marker: maplibregl.Marker; level: number; pcode: string }[]>([]);
  const upazilaLabels = useRef<maplibregl.Marker[]>([]);
  const linkLabels = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLElement }>());
  const routeCard = useRef<maplibregl.Marker | null>(null);
  const safetyCache = useRef(new Map<string, RouteSafety>());
  const [mapType, setMapType] = useState<"map" | "satellite">("map");
  const [altRoutes, setAltRoutes] = useState<{ route: RoadRoute; safety: RouteSafety; teamName: string }[]>([]);
  const [activeRouteIdx, setActiveRouteIdx] = useState(0);
  const [autoRerouted, setAutoRerouted] = useState(false);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const focusRef = useRef<{ info: MapFocus; inside: (lng: number, lat: number) => boolean } | null>(null);
  const [showLinks, setShowLinks] = useState(false);
  const [showSafety, setShowSafety] = useState(true);
  const [geoReady, setGeoReady] = useState(false);

  const teams: AnyTeam[] = useMemo(() => state?.teams ?? [], [state]);
  const people: OpsPerson[] = useMemo(() => (mode !== "public" && state && "people" in state ? state.people : []), [state, mode]);
  const areas: AreaLike[] = useMemo(() => state?.areas ?? [], [state]);
  teamsRef.current = teams;
  const zonesKey = useMemo(() => zones.map((z) => z.id).join("|"), [zones]);

  // Latest props and data for handlers bound once.
  const live = useRef({ selected, onSelect, onPickPoint, bn, areas, people, onFocusChange, showLinks, showSafety, zones, zonesKey, forecast, hot, onHover, clean, mapHover: null as string | null });
  live.current = { ...live.current, selected, onSelect, onPickPoint, bn, areas, people, onFocusChange, showLinks, showSafety, zones, zonesKey, forecast, hot, onHover, clean };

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
    if (!map || !map.getSource("focus")) return;
    const wrap = wrapRef.current;
    clearUpazilaLabels();
    if (!pcode) {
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
    if (!f) return;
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
      .catch(() => {});
  }, []);

  // ---------- the map, once ----------
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    ensureStyles();
    ensureExtraStyles();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: BASE_STYLE,
        bounds: BANGLADESH_BBOX,
        fitBoundsOptions: { padding: 24 },
        maxBounds: MAX_BOUNDS,
        minZoom: 5.6,
        maxZoom: 17,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: false,
      });
    } catch {
      setMapError(true);
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.scrollZoom.setWheelZoomRate(1 / 300); // a little quicker than the default, still smooth
    map.scrollZoom.setZoomRate(1 / 70); // trackpads
    map.addControl(new maplibregl.ScaleControl({ unit: "metric", maxWidth: 100 }), "bottom-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "Boundaries © BBS & UN OCHA · Elevation © Copernicus DEM" }), "bottom-right");
    mapRef.current = map;
    const teamsOnMap = teamMarkers.current;
    const peopleOnMap = peopleMarkers.current;
    const linksOnMap = linkLabels.current;
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: "rk-cm-tip" });
    let hoveredArea: string | null = null;
    let hoveredDistrict: string | null = null;

    const setBand = () => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const band = zoomBand(map.getZoom());
      for (let i = 0; i < 3; i++) wrap.classList.toggle(`rk-band-${i}`, i === band);
    };

    map.on("load", () => {
      // Relief: pre-rendered colour relief + hillshade (zoom 6-9), fading out as streets take over.
      map.addSource("terrain", { type: "raster", tiles: ["/geo/terrain/{z}/{x}/{y}.png"], tileSize: 256, minzoom: 6, maxzoom: 9, bounds: [88.0, 20.5, 92.75, 26.7] });
      map.addLayer({ id: "terrain", type: "raster", source: "terrain", paint: { "raster-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.14, 8, 0.05, 9, 0] } });
      map.addSource("divisions", { type: "geojson", data: EMPTY_FC, promoteId: "pcode" });
      map.addSource("districts", { type: "geojson", data: EMPTY_FC, promoteId: "pcode" });
      map.addLayer({ id: "division-tint", type: "fill", source: "divisions", paint: { "fill-color": divisionTintExpr as never, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.06, 8, 0.02, 9, 0] } });
      map.addLayer({
        id: "district-hover", type: "fill", source: "districts",
        paint: { "fill-color": "#0f766e", "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.16, 0], "fill-opacity-transition": { duration: 150 } } as never,
      });
      map.addSource("areas", { type: "geojson", data: EMPTY_FC, promoteId: "pcode" });
      map.addLayer({ id: "area-fill", type: "fill", source: "areas", paint: AREA_FILL_PAINT as never });
      map.addLayer({ id: "area-line", type: "line", source: "areas", paint: AREA_LINE_PAINT as never });
      map.addLayer({ id: "area-sel", type: "line", source: "areas", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#0f172a", "line-width": 3.5 } });
      // Simulated flood zones (route safety).
      map.addSource("hazards", { type: "geojson", data: EMPTY_FC });
      map.addLayer({
        id: "hazard-fill", type: "fill", source: "hazards",
        paint: { "fill-color": ["match", ["get", "level"], "blocked", SAFETY_COLOR.blocked, SAFETY_COLOR.risky], "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.35, 9, 0.22, 13, 0.14] },
      });
      map.addLayer({
        id: "hazard-line", type: "line", source: "hazards", minzoom: 7.5,
        paint: { "line-color": ["match", ["get", "level"], "blocked", SAFETY_COLOR.blocked, SAFETY_COLOR.risky], "line-width": 1.4, "line-dasharray": [2, 1.5], "line-opacity": 0.9 },
      });
      map.addLayer({
        id: "district-line", type: "line", source: "districts",
        paint: { "line-color": "#475569", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 10, 1.4], "line-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.35, 9, 0.6] },
      });
      // Lit up while the mouse (or the side list) is on a district.
      map.addLayer({ id: "district-hot", type: "fill", source: "districts", paint: { "fill-color": "#0f766e", "fill-opacity": ["case", ["boolean", ["feature-state", "hot"], false], 0.3, 0] } as never });
      map.addLayer({ id: "district-hot-line", type: "line", source: "districts", paint: { "line-color": "#0f766e", "line-width": ["case", ["boolean", ["feature-state", "hot"], false], 3.5, 0] } as never });
      map.addLayer({
        id: "division-line", type: "line", source: "divisions", layout: { "line-join": "round" },
        paint: { "line-color": "#14532d", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.3, 10, 2.6], "line-opacity": 0.7 },
      });
      // Focus: everything but the chosen district is darkened.
      map.addSource("focus", { type: "geojson", data: EMPTY_FC });
      map.addLayer({ id: "focus-dim", type: "fill", source: "focus", paint: { "fill-color": "#0b1324", "fill-opacity": 0.5 } });
      map.addSource("upazilas", { type: "geojson", data: EMPTY_FC });
      map.addLayer({ id: "upazila-line", type: "line", source: "upazilas", paint: { "line-color": "#0f172a", "line-width": 1, "line-opacity": 0.45, "line-dasharray": [3, 2] } });
      map.addLayer({ id: "focus-glow", type: "line", source: "districts", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#ffffff", "line-width": 9, "line-opacity": 0.75, "line-blur": 2 } });
      map.addLayer({ id: "focus-line", type: "line", source: "districts", filter: ["==", ["get", "pcode"], ""], paint: { "line-color": "#0f766e", "line-width": 3.5 } });
      // Nearest-team lines.
      map.addSource("links", { type: "geojson", data: EMPTY_FC });
      map.addLayer({ id: "links", type: "line", source: "links", layout: { "line-cap": "round" }, paint: { "line-color": "#1e293b", "line-width": 1.6, "line-opacity": 0.7, "line-dasharray": [1, 2] } });
      // Alternative routes (up to 6 paths) underneath the selected primary route
      map.addSource("altroutes", { type: "geojson", data: EMPTY_FC });
      map.addLayer({ id: "altroutes-casing", type: "line", source: "altroutes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 8, "line-opacity": 0.9 } });
      map.addLayer({ id: "altroutes-line", type: "line", source: "altroutes", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#94A3B8", "line-width": 4.5, "line-opacity": 0.85, "line-dasharray": [2, 1.5] } });
      // Each team to the group it is assigned to, in the team's colour (dashed until the team accepts).
      map.addSource("asg-links", { type: "geojson", data: EMPTY_FC });
      map.addLayer({ id: "asg-links-casing", type: "line", source: "asg-links", layout: { "line-cap": "round" }, paint: { "line-color": "#fff", "line-width": 5, "line-opacity": 0.8 } });
      map.addLayer({ id: "asg-links", type: "line", source: "asg-links", layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.4, "line-dasharray": [2, 1.5] } });
      // A selected person's road route from the nearest team, and the send card's route: safe / risky / blocked stretches.
      for (const id of ["selroute", "preview"]) {
        map.addSource(id, { type: "geojson", data: EMPTY_FC });
        map.addLayer({ id: `${id}-casing`, type: "line", source: id, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 10, "line-opacity": 0.95 } });
        map.addLayer({ id: `${id}-line`, type: "line", source: id, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 5.5 } });
      }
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
      // Invisible: keeps the clustered tiles loaded so the HTML pins and bubbles can be read from it.
      // Demo shelters near the rescue areas (GET /scenario/shelters), drawn under the people pins.
      map.addSource("shelters", { type: "geojson", data: EMPTY_FC });
      map.addLayer({ id: "shelters", type: "circle", source: "shelters", minzoom: 7.5, paint: { "circle-color": "#247A5B", "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 4, 12, 7], "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
      getScenarioShelters().then((list) => {
        if (!map.getStyle()) return;
        (map.getSource("shelters") as maplibregl.GeoJSONSource).setData({
          type: "FeatureCollection",
          features: list.map((s) => ({ type: "Feature", geometry: { type: "Point", coordinates: [s.lng, s.lat] }, properties: { ...s } })),
        });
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
        })
        .catch(() => {});
      loadMask()
        .then((mask) => {
          if (!map.getStyle()) return;
          map.addSource("mask", { type: "geojson", data: mask });
          map.addLayer({ id: "mask-fill", type: "fill", source: "mask", paint: { "fill-color": "#EEF1EC", "fill-opacity": 1 } }, "focus-dim");
          map.addLayer({ id: "mask-line", type: "line", source: "mask", paint: { "line-color": "#14532d", "line-width": 1.8, "line-opacity": 0.75 } }, "focus-dim");
        })
        .catch(() => {});
      // The container may have been sized after the map was made: open on the whole country.
      map.resize();
      map.fitBounds(BANGLADESH_BBOX, { padding: 24, duration: 0 });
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
        map.getCanvas().style.cursor = "";
        popup.setLngLat(e.lngLat).setDOMContent(shelterTip(shelter.properties as unknown as ScenarioShelter, live.current.bn)).addTo(map);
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

    function shelterTip(sh: ScenarioShelter, b: boolean): HTMLElement {
      const box = document.createElement("div");
      box.style.cssText = "font:600 12px/1.4 var(--font-inter),var(--font-noto-bengali),sans-serif;color:#0f172a;min-width:150px";
      const tag = document.createElement("div");
      tag.style.cssText = "font-size:11px;font-weight:800;color:#247A5B";
      tag.textContent = b ? "আশ্রয়কেন্দ্র" : "Shelter";
      const title = document.createElement("div");
      title.style.cssText = "font-weight:800;font-size:13.5px";
      title.textContent = b ? sh.name_bn : sh.name_en;
      const sub = document.createElement("div");
      sub.style.cssText = "color:#64748b;font-size:11px";
      sub.textContent = b ? `ধারণক্ষমতা ${toBnNum(String(sh.capacity))} জন` : `Room for ${sh.capacity} people`;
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
      const inD = live.current.areas.filter((a) => districtOf(a) === p.pcode);
      const waiting = inD.reduce((s, a) => s + a.waiting, 0);
      const red = inD.filter((a) => a.state === "red").length;
      if (waiting > 0) {
        const w = document.createElement("div");
        w.style.cssText = "margin-top:2px;color:#b91c1c;font-weight:700";
        w.textContent = b ? `${toBnNum(String(waiting))} জন অপেক্ষায় · ${toBnNum(String(red))}টি এলাকায় সাহায্য দরকার` : `${waiting} waiting · ${red} area${red === 1 ? "" : "s"} need help`;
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

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && focusRef.current && !live.current.onPickPoint) focusDistrict(null);
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      popup.remove();
      teamsOnMap.forEach((m) => m.marker.remove());
      teamsOnMap.clear();
      peopleOnMap.forEach((m) => m.remove());
      peopleOnMap.clear();
      linksOnMap.forEach((m) => m.marker.remove());
      linksOnMap.clear();
      map.remove();
      mapRef.current = null;
    };
  }, [focusDistrict]);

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
  }, [ready, geoReady, bn, forecast]);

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
    (mapRef.current?.getSource("areas") as maplibregl.GeoJSONSource | undefined)?.setData(areaFeatures(areas, shapes.current));
  }, [ready, areas, shapesVersion]);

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
            .catch(() => {});
        });
      } else {
        el = personPin(p as never, sel?.kind === "person" && sel.id === p.id, b, motionOk());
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
  }, []);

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
      const look = `${t.name}|${t.color}|${t.status}|${t.demo}|${"assignment" in t ? t.assignment?.status : ""}|${isSel}|${bn}`;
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
        paintTeamBadge(m.el, t, isSel, bn);
        m.look = look;
      }
      m.el.classList.toggle("is-hot", hot?.kind === "team" && hot.id === t.id);
      // A team with no known position stays off the map. addTo re-inserts the element, so only once.
      if (pos && !m.shown) {
        m.marker.setLngLat(pos).addTo(map);
        m.el.setAttribute("aria-label", teamLabel(t, bn)); // addTo puts MapLibre's generic label back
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
  }, [ready, teams, selected, bn, teamPos, hot]);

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

  // ---------- a selected person: the road route from the nearest team that may go ----------
  useEffect(() => {
    const map = mapRef.current;
    const clear = () => {
      // The map may already be removed (unmount): then there is nothing to clear.
      if (map && map.getStyle()) {
        (map.getSource("selroute") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
        (map.getSource("altroutes") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
      }
      setAltRoutes([]);
      setAutoRerouted(false);
      routeCard.current?.remove();
      routeCard.current = null;
    };
    if (!ready || !map || mode === "public" || selected?.kind !== "person" || preview) return clear();
    const p = people.find((x) => x.id === selected.id);
    if (!p) return clear();
    const now = Date.now();
    let best: { t: OpsTeam; at: [number, number]; d: number } | null = null;
    for (const t of teamsRef.current) {
      if (!isFull(t) || !canServe(t, p)) continue;
      const at = teamPos(t, now);
      if (!at) continue;
      const d = distKm(at, [p.lng, p.lat]);
      if (!best || d < best.d) best = { t, at, d };
    }
    if (!best) return clear();
    const from = best;
    const ctrl = new AbortController();
    roadRoutes({ lng: from.at[0], lat: from.at[1] }, { lng: p.lng, lat: p.lat }, 6, ctrl.signal)
      .then((routes) => {
        if (ctrl.signal.aborted || !routes.length) return;
        const evaluated = routes.map((route) => ({
          route,
          safety: classifyRoute(route.coords, live.current.zones),
          teamName: from.t.name,
        }));
        // Automatically pick the safest available path if the primary/shortest path is blocked or broken
        const rankWorst = (w: RouteSafety["worst"]) => (w === "safe" ? 0 : w === "risky" ? 1 : 2);
        let bestIdx = 0;
        for (let i = 1; i < evaluated.length; i++) {
          if (rankWorst(evaluated[i].safety.worst) < rankWorst(evaluated[bestIdx].safety.worst)) {
            bestIdx = i;
          }
        }
        setAltRoutes(evaluated);
        setActiveRouteIdx(bestIdx);
        setAutoRerouted(bestIdx > 0 && evaluated[0].safety.worst === "blocked");

        const bounds = new maplibregl.LngLatBounds();
        evaluated.forEach((e) => e.route.coords.forEach((c) => bounds.extend(c as [number, number])));
        map.fitBounds(bounds, { padding: pad(live.current.clean, { top: 120, bottom: 160, left: 420, right: 90 }), maxZoom: 14, duration: 900 });
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      clear();
    };
    // zonesKey: recolour when the zones change; people/teams polls must not refetch the route
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, mode, selected?.kind, selected?.id, !!preview, zonesKey, bn]);

  // Draw the active route + up to 5 alternative routes whenever activeRouteIdx or altRoutes changes
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !altRoutes.length) return;
    const chosen = altRoutes[activeRouteIdx] ?? altRoutes[0];
    const others = altRoutes.filter((_, i) => i !== activeRouteIdx);

    (map.getSource("altroutes") as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: others.map((o) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: o.route.coords } })),
    });
    (map.getSource("selroute") as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: chosen.safety.segments.map((sg) => ({
        type: "Feature",
        properties: { color: sg.safety === "safe" ? "#1A73E8" : SAFETY_COLOR[sg.safety] },
        geometry: { type: "LineString", coordinates: sg.coords },
      })),
    });

    const mid = chosen.route.coords[Math.floor(chosen.route.coords.length / 2)];
    const el = document.createElement("div");
    el.className = "rk-route-card";
    el.style.setProperty("--c", chosen.safety.worst === "safe" ? "#1A73E8" : SAFETY_COLOR[chosen.safety.worst]);
    const b = live.current.bn;
    const mins = Math.max(1, Math.round(chosen.route.min));
    el.innerHTML = `<b></b><br/><span></span>`;
    el.querySelector("b")!.textContent = `${chosen.teamName} · ${kmText(chosen.route.km, b)} · ${b ? toBnNum(String(mins)) : mins} ${b ? "মিনিট" : "min"}`;
    el.querySelector("span")!.textContent = autoRerouted
      ? (b ? "বিকল্প নিরাপদ পথ নির্বাচিত" : "Auto-rerouted · Blocked path avoided")
      : (b ? SAFETY_TEXT[chosen.safety.worst].bn : SAFETY_TEXT[chosen.safety.worst].en);
    routeCard.current?.remove();
    routeCard.current = new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -10] }).setLngLat(mid).addTo(map);
  }, [ready, altRoutes, activeRouteIdx, autoRerouted, bn]);

  // Toggle Map / Satellite base layer
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (map.getLayer("osm")) map.setLayoutProperty("osm", "visibility", mapType === "map" ? "visible" : "none");
    if (map.getLayer("satellite")) map.setLayoutProperty("satellite", "visibility", mapType === "satellite" ? "visible" : "none");
  }, [ready, mapType]);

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
    else map.fitBounds(b, { padding: pad(live.current.clean, { top: 110, bottom: 120, left: 70, right: 80 }), maxZoom: 13, duration: 1100 });
  }, [people, areas, teamPos]);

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
        map.flyTo({ ...opts, center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 13) });
      }
    } else {
      const g = shapes.current.get(s.id);
      const a = areas.find((x) => x.pcode === s.id) as (AreaLike & { center?: { lng: number; lat: number } }) | undefined;
      if (a?.center) goTo(a.center.lng, a.center.lat);
      if (g) map.fitBounds(geometryBounds(g), { padding: 80, maxZoom: 12.5, duration: 1200 });
      else if (a?.center) map.flyTo({ ...opts, center: [a.center.lng, a.center.lat], zoom: 11 });
    }
  }, [people, areas, teamPos]);

  useImperativeHandle(ref, () => ({ flyTo, fitAll, focusDistrict }), [flyTo, fitAll, focusDistrict]);

  const zoomBy = (d: number) => mapRef.current?.easeTo({ zoom: (mapRef.current?.getZoom() ?? 7) + d, duration: 350 });
  const t2 = (en: string, bnText: string) => (bn ? bnText : en);
  const focusStats = useMemo(() => {
    if (!focus) return null;
    const inD = areas.filter((a) => districtOf(a) === focus.pcode);
    return { waiting: inD.reduce((s, a) => s + a.waiting, 0), red: inD.filter((a) => a.state === "red").length };
  }, [focus, areas]);

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />
      {mapError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#FAF8F2] p-6 text-center text-sm text-rk-muted">
          {t2("Interactive map unavailable in this browser (WebGL disabled).", "এই ব্রাউজারে মানচিত্র দেখানো যাচ্ছে না (WebGL বন্ধ)।")}
        </div>
      )}
      <div className="absolute left-3 top-3 z-10 flex flex-col gap-1.5" role="toolbar" aria-label={t2("Map controls", "মানচিত্র নিয়ন্ত্রণ")}>
        <div className="flex flex-col overflow-hidden rounded-xl bg-white shadow-md ring-1 ring-black/5">
          <MapButton label={t2("Zoom in", "কাছে আনুন")} onClick={() => zoomBy(1)}><Plus className="h-4 w-4" /></MapButton>
          <MapButton label={t2("Zoom out", "দূরে নিন")} onClick={() => zoomBy(-1)} divider><Minus className="h-4 w-4" /></MapButton>
        </div>
        <div className="flex flex-col overflow-hidden rounded-xl bg-white shadow-md ring-1 ring-black/5">
          <MapButton label={t2("Whole of Bangladesh", "পুরো বাংলাদেশ")} onClick={() => focusDistrict(null)}><Home className="h-4 w-4" /></MapButton>
          <MapButton label={t2("Show all activity here", "এখানের সব কার্যক্রম দেখুন")} onClick={fitAll} divider><Maximize2 className="h-4 w-4" /></MapButton>
        </div>
        <div className="flex flex-col overflow-hidden rounded-xl bg-white shadow-md ring-1 ring-black/5">
          {mode !== "public" && (
            <MapButton label={t2("Distance from each person to the nearest team", "প্রত্যেকের থেকে নিকটতম দলের দূরত্ব")} pressed={showLinks} onClick={() => setShowLinks((v) => !v)}>
              <Ruler className="h-4 w-4" />
            </MapButton>
          )}
          <MapButton label={t2("Route safety: flooded roads from the forecast", "পথের নিরাপত্তা: পূর্বাভাস অনুযায়ী প্লাবিত রাস্তা")} pressed={showSafety} onClick={() => setShowSafety((v) => !v)} divider={mode !== "public"}>
            <ShieldAlert className="h-4 w-4" />
          </MapButton>
        </div>
      </div>
      {/* Google Maps-style Map / Satellite Toggle (top-right matching reference) */}
      <div className="pointer-events-auto absolute right-3 top-3 z-10 inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shadow-md">
        {(["map", "satellite"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setMapType(t)}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${mapType === t ? "bg-[#165B43] text-white shadow-xs" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {t === "map" ? (bn ? "মানচিত্র" : "Map") : (bn ? "স্যাটেলাইট" : "Satellite")}
          </button>
        ))}
      </div>

      {/* Multi-Route Selector Pills (up to 6 paths) */}
      {altRoutes.length > 0 && (
        <div className="pointer-events-auto absolute left-3 bottom-12 z-10 flex max-w-[calc(100%-120px)] flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200 bg-white/95 p-2 shadow-lg backdrop-blur">
          <span className="text-[11px] font-bold text-slate-500 mr-1">
            {bn ? `সম্ভাব্য পথ (${toBnNum(String(altRoutes.length))}):` : `Routes (${altRoutes.length}/6):`}
          </span>
          {altRoutes.map((item, idx) => {
            const isSel = idx === activeRouteIdx;
            const mins = Math.max(1, Math.round(item.route.min));
            const isBlocked = item.safety.worst === "blocked";
            return (
              <button
                key={idx}
                type="button"
                onClick={() => setActiveRouteIdx(idx)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-bold transition ${
                  isSel
                    ? "border-[#1A73E8] bg-[#EEF4FF] text-[#1A73E8]"
                    : isBlocked
                      ? "border-[#F5B7B1] bg-[#FEF6F6] text-[#B91C1C]"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ background: isBlocked ? "#DC2626" : isSel ? "#1A73E8" : "#94A3B8" }}
                  aria-hidden="true"
                />
                <span>{bn ? `পথ ${toBnNum(String(idx + 1))}` : `Route ${idx + 1}`}</span>
                <span className="font-mono text-[10.5px] opacity-80">
                  {kmText(item.route.km, bn)} · {bn ? toBnNum(String(mins)) : mins}m
                </span>
              </button>
            );
          })}
        </div>
      )}

      {!externalFocusBar && (!clean || focus) && (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-14">
          <FocusBar focus={focus} bn={bn} waiting={focusStats?.waiting ?? 0} red={focusStats?.red ?? 0} onExit={() => focusDistrict(null)} />
        </div>
      )}
      <CommandMapLegend mode={mode} bn={bn} />
      {!state && (
        <div className="absolute left-1/2 top-14 z-10 -translate-x-1/2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-bold text-slate-700 shadow animate-pulse">
          {bn ? "লাইভ তথ্য আসছে…" : "Loading the live picture…"}
        </div>
      )}
    </div>
  );
});

function MapButton({ label, onClick, children, pressed, divider }: { label: string; onClick: () => void; children: React.ReactNode; pressed?: boolean; divider?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={`flex h-9 w-9 items-center justify-center transition ${divider ? "border-t border-slate-200" : ""} ${
        pressed === undefined ? "text-slate-700 hover:bg-slate-100" : pressed ? "bg-rk-forest text-white hover:bg-rk-brand-strong" : "text-slate-500 hover:bg-slate-100"
      }`}
    >
      {children}
    </button>
  );
}

/** Where the map is: "Bangladesh" with a hint, or "Bangladesh › Sylhet › Sunamganj" with the counts and a way back. */
export function FocusBar({ focus, bn, waiting, red, onExit }: { focus: MapFocus | null; bn: boolean; waiting: number; red: number; onExit: () => void }) {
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
          {t2(`${waiting} waiting · ${red} ${red === 1 ? "area needs" : "areas need"} help`, `${toBnNum(String(waiting))} জন অপেক্ষায় · ${toBnNum(String(red))}টি এলাকায় ${STATE_TEXT.red.bn}`)}
        </span>
      )}
      <button type="button" onClick={onExit} className="ml-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 font-bold hover:bg-white/25" aria-label={t2("Back to all of Bangladesh", "পুরো বাংলাদেশে ফিরুন")}>
        <X className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">{t2("All Bangladesh", "পুরো বাংলাদেশ")}</span>
      </button>
    </div>
  );
}
