"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { AssetNearResult } from "../types/api";
import { findNearestAssets } from "../services/api";
import { Button } from "./ui/button";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "./ui/select";
import {
  Users,
  MapPin,
  RotateCw,
  Copy,
  Crosshair,
  Search,
  Phone,
  Plus,
  Minus,
  Maximize2,
  Info,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { displayName, possibleDuplicates } from "@/lib/facilities";
import { explainFacts } from "@/services/assistant";
import {
  Language,
  UI_TEXT,
  DISTRICTS_BN,
  toBnNum,
} from "../lib/translations";

interface NearestSheltersProps {
  currentCoords: { lat: number; lng: number };
  districtName: string;
  lang?: Language;
  /** Where currentCoords came from, and its readable name, so distances are explained honestly. */
  origin?: { source: "district" | "gps" | "saved"; place: string | null };
  onUseMyLocation?: () => void;
  locating?: boolean;
}

const PAGE_SIZE = 6;

function circleGeoJson(lng: number, lat: number, radiusKm: number): GeoJSON.FeatureCollection {
  const steps = 64;
  const coords: [number, number][] = [];
  const dLat = radiusKm / 110.574;
  const dLng = radiusKm / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    coords.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [coords] } }],
  };
}

export const NearestShelters: React.FC<NearestSheltersProps> = ({
  currentCoords,
  districtName,
  lang = "en",
  origin = { source: "district", place: null },
  onUseMyLocation,
  locating = false,
}) => {
  const t = UI_TEXT[lang] || UI_TEXT.en;
  const isBn = lang === "bn";
  const tr = (en: string, bn: string) => (isBn ? bn : en);
  const displayDistrict = isBn
    ? Object.entries(DISTRICTS_BN).find(([_, name]) => name === districtName)?.[1] || districtName
    : districtName;

  const [assets, setAssets] = useState<AssetNearResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Optional plain-words summary of the nearest results (on request); the list never depends on it.
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiState, setAiState] = useState<"idle" | "loading" | "failed">("idle");
  const [attempt, setAttempt] = useState(0);
  const [filterType, setFilterType] = useState<string>("");
  const [radiusKm, setRadiusKm] = useState<number>(25);
  const [sortBy, setSortBy] = useState<"distance" | "name">("distance");
  const [searchText, setSearchText] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);

  const num = (v: string | number) => (isBn ? toBnNum(v) : String(v));

  const dupIds = useMemo(
    () => possibleDuplicates(assets.map((a) => ({ id: a.asset.id, name: a.asset.name, coordinates: a.asset.location.coordinates }))),
    [assets]
  );

  useEffect(() => {
    let mounted = true;
    setIsLoading(true);
    setPage(1);
    setAiText(null);
    setAiState("idle");

    findNearestAssets(
      currentCoords.lng,
      currentCoords.lat,
      radiusKm * 1000,
      filterType || undefined
    ).then((res) => {
      if (!mounted) return;
      setIsLoading(false);
      setFailed(res === null);
      setAssets(res || []);
    });

    return () => {
      mounted = false;
    };
  }, [currentCoords, radiusKm, filterType, attempt]);

  // Only what the list already shows: type, name, distance and recorded capacity. Nothing else is sent.
  const explainNearest = async () => {
    setAiState("loading");
    const facts = [...assets]
      .sort((a, b) => a.distance_meters - b.distance_meters)
      .slice(0, 5)
      .map((a) => {
        const occ = a.asset.occupancy;
        return `${displayName(a.asset.name)} (${a.asset.asset_type.replace(/_/g, " ")}), ${a.distance_kilometers.toFixed(1)} km away, ${occ != null && occ > 0 ? `capacity ${occ} people` : "capacity not recorded"}.`;
      });
    const text = await explainFacts("Which of these places is closest and what should I know before going?", facts, isBn);
    setAiText(text);
    setAiState(text ? "idle" : "failed");
  };

  const filteredAssets = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = q
      ? assets.filter((item) => displayName(item.asset.name).toLowerCase().includes(q) || item.asset.asset_type.toLowerCase().includes(q))
      : [...assets];
    if (sortBy === "name") {
      list.sort((a, b) => displayName(a.asset.name).localeCompare(displayName(b.asset.name)));
    } else {
      list.sort((a, b) => a.distance_meters - b.distance_meters);
    }
    return list;
  }, [assets, searchText, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [searchText, sortBy, filterType, radiusKm]);

  const totalPages = Math.max(1, Math.ceil(filteredAssets.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredAssets.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // Breakdown counts for left map footer
  const counts = useMemo(() => {
    const c = { hospital: 0, flood_shelter: 0, clinic: 0, school: 0 };
    for (const a of assets) {
      const k = a.asset.asset_type as keyof typeof c;
      if (k in c) c[k]++;
    }
    return c;
  }, [assets]);

  // Initialize mini MapLibre map on the left
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: el,
        center: [currentCoords.lng, currentCoords.lat],
        zoom: 9.8,
        attributionControl: false,
        style: {
          version: 8,
          sources: {
            osm: {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
            },
          },
          layers: [
            { id: "bg", type: "background", paint: { "background-color": "#FAF8F2" } },
            { id: "osm", type: "raster", source: "osm", paint: { "raster-opacity": 0.85, "raster-saturation": -0.25 } },
          ],
        },
      });
    } catch (e) {
      setMapError((e as Error)?.message || "WebGL is not available");
      return;
    }

    map.on("load", () => {
      map.addSource("radius-circle", {
        type: "geojson",
        data: circleGeoJson(currentCoords.lng, currentCoords.lat, radiusKm),
      });
      map.addLayer({
        id: "radius-fill",
        type: "fill",
        source: "radius-circle",
        paint: { "fill-color": "#165B43", "fill-opacity": 0.1 },
      });
      map.addLayer({
        id: "radius-line",
        type: "line",
        source: "radius-circle",
        paint: { "line-color": "#165B43", "line-width": 1.6, "line-opacity": 0.7 },
      });
    });

    mapRef.current = map;
    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update map center, radius circle, and shelter markers when coords/radius/assets change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const zoomForRadius = radiusKm <= 5 ? 11.8 : radiusKm <= 10 ? 10.8 : radiusKm <= 25 ? 9.6 : radiusKm <= 50 ? 8.6 : 7.6;
    map.easeTo({ center: [currentCoords.lng, currentCoords.lat], zoom: zoomForRadius, duration: 400 });

    const src = map.getSource("radius-circle") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(circleGeoJson(currentCoords.lng, currentCoords.lat, radiusKm));

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    // Center pin
    const centerEl = document.createElement("div");
    centerEl.setAttribute("role", "img"); // MapLibre adds an aria-label to its marker: a bare div may not carry one
    centerEl.className = "h-3.5 w-3.5 rounded-full bg-[#165B43] ring-4 ring-[#165B43]/30 border-2 border-white shadow";
    markersRef.current.push(new maplibregl.Marker({ element: centerEl }).setLngLat([currentCoords.lng, currentCoords.lat]).addTo(map));

    // Facility markers (top 18 closest so map stays clean)
    for (const item of filteredAssets.slice(0, 18)) {
      const [lng, lat] = item.asset.location.coordinates;
      const pinEl = document.createElement("button");
      pinEl.type = "button";
      pinEl.title = displayName(item.asset.name);
      const isSel = selectedId === item.asset.id;
      pinEl.className = `h-6 w-6 rounded-full border-2 border-white shadow-md flex items-center justify-center text-[10px] font-bold text-white transition-transform ${
        isSel ? "scale-125 bg-[#DC2626]" : "bg-[#165B43] hover:scale-110"
      }`;
      pinEl.textContent = item.asset.asset_type === "hospital" ? "H" : item.asset.asset_type === "clinic" ? "C" : item.asset.asset_type === "school" ? "S" : "F";
      pinEl.onclick = () => setSelectedId(item.asset.id);
      markersRef.current.push(new maplibregl.Marker({ element: pinEl }).setLngLat([lng, lat]).addTo(map));
    }
  }, [currentCoords, radiusKm, filteredAssets, selectedId]);

  const typeMeta = (type: string) => {
    switch (type) {
      case "flood_shelter":
        return { label: tr("Food & Flood Shelter", "খাদ্য ও বন্যা আশ্রয়কেন্দ্র"), tone: "bg-[#FEF6E0] text-[#9A6300] border-[#F7E2B2]" };
      case "hospital":
        return { label: tr("Hospital", "হাসপাতাল"), tone: "bg-[#EAF7EF] text-[#156B3D] border-[#CBEAD7]" };
      case "clinic":
        return { label: tr("Clinic", "ক্লিনিক"), tone: "bg-[#EEF4FF] text-[#1D4ED8] border-[#DBEAFE]" };
      case "school":
        return { label: tr("School", "বিদ্যালয়"), tone: "bg-[#F3F4F6] text-[#374151] border-[#E5E7EB]" };
      default:
        return { label: type.replace("_", " "), tone: "bg-rk-secondary text-rk-forest border-rk-line" };
    }
  };

  return (
    <div id="shelters" className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-4 items-start">
      {/* LEFT: Interactive Radius & Facility Map Card */}
      <aside className="rounded-2xl border border-rk-line bg-white shadow-sm overflow-hidden flex flex-col">
        <div className="relative h-[380px] lg:h-[430px] w-full bg-[#FAF8F2]">
          <div ref={mapContainerRef} className="h-full w-full" aria-label={tr("Nearby emergency shelters map", "নিকটতম আশ্রয়কেন্দ্রের মানচিত্র")} />
          {mapError && (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-rk-muted">
              {tr("Map preview unavailable in this browser (WebGL disabled).", "এই ব্রাউজারে মানচিত্র প্রিভিউ দেখানো যাচ্ছে না (WebGL বন্ধ)।")}
            </div>
          )}

          {/* Top-right controls */}
          <div className="absolute right-3 top-3 z-10 flex flex-col items-end gap-2">
            <a
              href={`https://www.openstreetmap.org/?mlat=${currentCoords.lat}&mlon=${currentCoords.lng}#map=12/${currentCoords.lat}/${currentCoords.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-rk-line bg-white/95 px-2.5 py-1.5 text-[11.5px] font-bold text-rk-forest shadow-sm hover:bg-rk-secondary"
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              {tr("Full Map View", "পূর্ণ মানচিত্র")}
            </a>

            <div className="flex flex-col rounded-xl border border-rk-line bg-white/95 shadow-sm overflow-hidden">
              <button type="button" onClick={() => mapRef.current?.zoomIn()} className="h-8 w-8 inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary border-b border-rk-line" aria-label={tr("Zoom in", "বড় করুন")}>
                <Plus className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => mapRef.current?.zoomOut()} className="h-8 w-8 inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary border-b border-rk-line" aria-label={tr("Zoom out", "ছোট করুন")}>
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.easeTo({ center: [currentCoords.lng, currentCoords.lat], zoom: 9.6 })}
                className="h-8 w-8 inline-flex items-center justify-center text-rk-forest hover:bg-rk-secondary"
                aria-label={tr("Center map", "মানচিত্র কেন্দ্রে আনুন")}
              >
                <Crosshair className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Bottom-center overlay card */}
          <div className="absolute inset-x-3 bottom-3 z-10 rounded-2xl border border-rk-line bg-white/95 p-3 shadow-sm backdrop-blur space-y-2">
            <p className="text-[12.5px] font-bold text-rk-forest flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#165B43] shrink-0" aria-hidden="true" />
              {tr(`Showing ${num(assets.length)} Facilities within ${num(radiusKm)} km`, `${num(radiusKm)} কিমি-র মধ্যে ${num(assets.length)}টি কেন্দ্র`)}
            </p>
            <div className="flex flex-wrap gap-1.5 text-[10.5px] font-semibold text-rk-forest">
              <span className="rounded-md bg-rk-page px-2 py-0.5 border border-rk-line">{num(counts.hospital)} {tr("Hospitals", "হাসপাতাল")}</span>
              <span className="rounded-md bg-rk-page px-2 py-0.5 border border-rk-line">{num(counts.flood_shelter)} {tr("Flood Shelters", "আশ্রয়কেন্দ্র")}</span>
              <span className="rounded-md bg-rk-page px-2 py-0.5 border border-rk-line">{num(counts.clinic)} {tr("Clinics", "ক্লিনিক")}</span>
              <span className="rounded-md bg-rk-page px-2 py-0.5 border border-rk-line">{num(counts.school)} {tr("Schools", "বিদ্যালয়")}</span>
            </div>
            <p className="pt-1.5 border-t border-rk-line text-[11.5px] font-semibold text-rk-forest flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-[#DC2626] shrink-0" aria-hidden="true" />
              <span>{tr("In an Emergency call", "জরুরি প্রয়োজনে কল করুন")} <a href="tel:999" className="text-[#DC2626] font-bold hover:underline">{num(999)}</a> / <a href="tel:1090" className="text-[#DC2626] font-bold hover:underline">{num(1090)}</a></span>
            </p>
          </div>
        </div>
      </aside>

      {/* RIGHT: Filter Bar + Shelter Cards Grid + Pagination */}
      <section className="rounded-2xl border border-rk-line bg-white p-4 shadow-sm space-y-3 min-w-0">
        {/* Top Filter, Radius, Sort & Search */}
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t.shelters_filter_label}>
              <span className="text-xs font-semibold text-rk-muted mr-0.5">{t.shelters_filter_label}</span>
              {[
                { id: "", label: t.shelters_type_all },
                { id: "flood_shelter", label: t.shelters_type_flood },
                { id: "school", label: t.shelters_type_school },
                { id: "hospital", label: t.shelters_type_hospital },
                { id: "clinic", label: t.shelters_type_clinic },
              ].map((type) => (
                <button
                  key={type.id}
                  type="button"
                  aria-pressed={filterType === type.id}
                  onClick={() => setFilterType(type.id)}
                  className={`h-8 px-3 rounded-lg border text-xs font-semibold transition-colors ${
                    filterType === type.id
                      ? "border-[#165B43] bg-[#165B43] text-white"
                      : "border-rk-line bg-white text-rk-forest hover:bg-rk-secondary"
                  }`}
                >
                  {type.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span id="rk-radius-label" className="text-xs font-semibold text-rk-muted">{t.shelters_radius_label}</span>
                <Select value={String(radiusKm)} onValueChange={(val) => setRadiusKm(Number(val))}>
                  <SelectTrigger className="w-24 h-8 text-xs font-semibold" aria-labelledby="rk-radius-label">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="5">{isBn ? "৫ কিমি" : "5 km"}</SelectItem>
                    <SelectItem value="10">{isBn ? "১০ কিমি" : "10 km"}</SelectItem>
                    <SelectItem value="25">{isBn ? "২৫ কিমি" : "25 km"}</SelectItem>
                    <SelectItem value="50">{isBn ? "৫০ কিমি" : "50 km"}</SelectItem>
                    <SelectItem value="100">{isBn ? "১০০ কিমি" : "100 km"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-rk-muted">{tr("Sort by:", "সাজান:")}</span>
                <Select value={sortBy} onValueChange={(val) => setSortBy(val as "distance" | "name")}>
                  <SelectTrigger aria-label={tr("Sort by", "সাজান")} className="w-36 h-8 text-xs font-semibold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="distance">{tr("Closest distance", "সবচেয়ে কাছে")}</SelectItem>
                    <SelectItem value="name">{tr("Name (A–Z)", "নাম (A–Z)")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Search input */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-rk-muted" aria-hidden="true" />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={tr("Search shelter name, area, or facility...", "আশ্রয়কেন্দ্র বা এলাকার নাম খুঁজুন...")}
              className="h-9 w-full rounded-xl border border-rk-line bg-rk-page/50 pl-9 pr-3 text-xs text-rk-ink focus:border-[#165B43] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {/* Distance notice banner */}
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
            origin.source === "district"
              ? "border-[#F7DF9C] bg-[#FFFBEB] text-[#785300]"
              : "border-[#CBEAD7] bg-[#EAF7EF] text-[#156B3D]"
          }`}
        >
          <p className="inline-flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {origin.source === "gps" ? (
              <span>{tr("Distances measured from your current location", "দূরত্ব মাপা হয়েছে আপনার বর্তমান অবস্থান থেকে")}{origin.place ? <>: <strong>{origin.place}</strong></> : null}.</span>
            ) : origin.source === "saved" ? (
              <span>{tr("Distances measured from your saved place", "দূরত্ব মাপা হয়েছে আপনার সংরক্ষিত স্থান থেকে")}{origin.place ? <>: <strong>{origin.place}</strong></> : null}.</span>
            ) : (
              <span>
                {tr("Distances measured from ", "দূরত্ব মাপা হয়েছে ")}
                <strong>{isBn ? `${displayDistrict} কেন্দ্র` : `${displayDistrict} center`}</strong>
                {tr(", not your current position. ", ", আপনার অবস্থান থেকে নয়। ")}
                {onUseMyLocation && (
                  <button type="button" onClick={onUseMyLocation} disabled={locating} className="font-bold underline hover:opacity-80">
                    {tr("Use my location", "আমার অবস্থান ব্যবহার করুন")}
                  </button>
                )}
                {tr(" for exact directions.", " সঠিক দিকনির্দেশনার জন্য।")}
              </span>
            )}
          </p>
        </div>

        {/* Source & count summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-rk-muted">
          <span>
            {tr("From an OpenStreetMap snapshot (© contributors), not checked on the ground. A hospital, clinic or school is not necessarily an evacuation shelter. Rokkha does not know whether a place is open, how many people are inside, or whether it has space, and has no contact details for it. Emergency:", "ওপেনস্ট্রিটম্যাপের একটি স্ন্যাপশট (© contributors) থেকে, মাঠপর্যায়ে যাচাই হয়নি। হাসপাতাল, ক্লিনিক বা স্কুল মানেই উদ্ধার-আশ্রয়কেন্দ্র নয়। কোনো জায়গা খোলা আছে কি না, ভেতরে কতজন আছে বা জায়গা আছে কি না তা রক্ষা জানে না, এবং কোনো যোগাযোগের তথ্যও নেই। জরুরি:")}{" "}
            <a href="tel:999" className="font-bold text-rk-forest hover:underline">{num(999)}</a>
          </span>
          {filteredAssets.length > 0 && (
            <span>
              {tr(
                `Showing ${num((safePage - 1) * PAGE_SIZE + 1)}–${num(Math.min(safePage * PAGE_SIZE, filteredAssets.length))} of ${num(filteredAssets.length)} emergency facilities`,
                `দেখানো হচ্ছে ${num((safePage - 1) * PAGE_SIZE + 1)}–${num(Math.min(safePage * PAGE_SIZE, filteredAssets.length))} (মোট ${num(filteredAssets.length)}টি)`
              )}
            </span>
          )}
        </div>

        {/* Cards Grid / States */}
        {!isLoading && !failed && assets.length > 0 && (
          <div className="text-[12.5px]">
            {aiText ? (
              <div className="rounded-xl border border-rk-line px-3 py-2 text-rk-forest">
                <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-rk-muted">
                  {tr("In plain words (AI-written from the list below, may be imperfect)", "সহজ ভাষায় (নিচের তালিকা থেকে এআই লিখেছে, ভুল থাকতে পারে)")}
                </span>
                {aiText}
              </div>
            ) : (
              <button type="button" onClick={explainNearest} disabled={aiState === "loading"} className="font-bold text-rk-forest underline disabled:opacity-60">
                {aiState === "loading" ? tr("Writing…", "লেখা হচ্ছে…") : tr("Explain the nearest places in plain words", "কাছের জায়গাগুলো সহজ ভাষায় বলুন")}
              </button>
            )}
            {aiState === "failed" && (
              <span role="status" className="ml-2 text-rk-muted">{tr("Summary unavailable. The list below is unchanged.", "সারাংশ এখন পাওয়া যাচ্ছে না। নিচের তালিকা অপরিবর্তিত।")}</span>
            )}
          </div>
        )}

        {isLoading ? (
          <div role="status" className="py-10 text-center text-sm text-rk-muted motion-safe:animate-pulse">
            {t.shelters_loading}
          </div>
        ) : failed ? (
          <div role="alert" className="p-6 text-center rounded-xl border border-rk-line bg-rk-page space-y-3">
            <p className="font-semibold text-rk-ink">
              {isBn ? "আশ্রয়কেন্দ্রের তালিকা এখন আনা যাচ্ছে না।" : "The list of places could not be loaded right now."}
            </p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((a) => a + 1)} className="gap-1.5">
              <RotateCw className="w-4 h-4" aria-hidden="true" />
              {isBn ? "আবার চেষ্টা করুন" : "Try again"}
            </Button>
          </div>
        ) : pageItems.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pageItems.map((item) => {
              const name = displayName(item.asset.name);
              const dup = dupIds.has(item.asset.id);
              const occ = item.asset.occupancy;
              const meta = typeMeta(item.asset.asset_type);
                            const distText = item.distance_kilometers < 1
                ? `${num(Math.round(item.distance_meters))} ${tr("m", "মি")}`
                : `${num(item.distance_kilometers.toFixed(1))} ${tr("km", "কিমি")}`;

              return (
                <article
                  key={item.asset.id}
                  onClick={() => setSelectedId(item.asset.id)}
                  className={`rounded-2xl border p-3.5 transition-colors cursor-pointer flex flex-col justify-between space-y-2.5 ${
                    selectedId === item.asset.id
                      ? "border-[#165B43] bg-[#EAF7EF]/40 ring-1 ring-[#165B43]"
                      : "border-rk-line bg-white hover:border-[#165B43]/50"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${meta.tone}`}>
                        {meta.label}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-rk-secondary px-2 py-0.5 text-[11px] font-bold text-rk-forest" title={tr("Straight-line distance, not a travel time", "সরলরেখার দূরত্ব, যাতায়াতের সময় নয়")}>
                          {distText} {tr("away", "দূরে")}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-rk-line bg-white px-2 py-0.5 text-[11px] font-bold text-rk-muted" title={tr("This record comes from OpenStreetMap and has not been checked on the ground. Whether it is open or has space is not known.", "এই রেকর্ড ওপেনস্ট্রিটম্যাপ থেকে, মাঠপর্যায়ে যাচাই হয়নি। খোলা আছে কি না বা জায়গা আছে কি না জানা নেই।")}>
                          <span className="h-1.5 w-1.5 rounded-full bg-rk-moss" aria-hidden="true" />
                          {tr("Not verified", "যাচাই হয়নি")}
                        </span>
                      </div>
                    </div>

                    <h2 className="font-bold text-[14.5px] leading-snug text-rk-forest break-words" title={name !== item.asset.name ? item.asset.name : undefined}>
                      {name}
                    </h2>
                  </div>

                  <div className="space-y-1 text-[12px] text-rk-muted">
                    {item.asset.address && <p className="text-rk-ink">{item.asset.address}</p>}
                    <div className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {occ != null && occ > 0
                          ? `${t.shelters_capacity} ${num(occ.toLocaleString())} ${t.shelters_people}`
                          : tr("Capacity: Not recorded", "ধারণক্ষমতা: তথ্য নেই")}
                      </span>
                      {dup && (
                        <span className="ml-auto inline-flex items-center gap-1 text-[10.5px] text-[#9A6300]">
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          {tr("Duplicate", "দুবার")}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-rk-line/60">
                      <a
                        href={`https://www.openstreetmap.org/?mlat=${item.asset.location.coordinates[1]}&mlon=${item.asset.location.coordinates[0]}#map=16/${item.asset.location.coordinates[1]}/${item.asset.location.coordinates[0]}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 font-semibold text-rk-forest hover:text-[#165B43] hover:underline"
                      >
                        <MapPin className="w-3.5 h-3.5 text-[#165B43]" aria-hidden="true" />
                        {tr("Open on map", "মানচিত্রে দেখুন")}
                      </a>
                      <a
                        href="tel:999"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 font-semibold text-rk-muted hover:text-[#DC2626]"
                      >
                        <Phone className="w-3 h-3" aria-hidden="true" />
                        {tr("Call 999", "৯৯৯ কল")}
                      </a>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div role="status" className="p-6 text-center text-sm text-rk-muted bg-rk-page rounded-xl border border-rk-line">
            {t.shelters_empty.replace("{radius}", num(radiusKm))}
          </div>
        )}

        {/* Pagination Footer */}
        {filteredAssets.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-rk-line text-xs">
            <span className="text-rk-muted">
              {tr(
                `Showing ${num((safePage - 1) * PAGE_SIZE + 1)}–${num(Math.min(safePage * PAGE_SIZE, filteredAssets.length))} of ${num(filteredAssets.length)} emergency facilities`,
                `${num((safePage - 1) * PAGE_SIZE + 1)}–${num(Math.min(safePage * PAGE_SIZE, filteredAssets.length))} / ${num(filteredAssets.length)}`
              )}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 px-2.5 rounded-lg border border-rk-line bg-white font-semibold text-rk-forest hover:bg-rk-secondary disabled:opacity-40 inline-flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                {tr("Previous", "আগে")}
              </button>
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => i + 1).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPage(p)}
                  className={`h-8 w-8 rounded-lg border text-xs font-bold ${
                    safePage === p
                      ? "border-[#165B43] bg-[#EAF7EF] text-[#156B3D]"
                      : "border-rk-line bg-white text-rk-forest hover:bg-rk-secondary"
                  }`}
                >
                  {num(p)}
                </button>
              ))}
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-8 px-2.5 rounded-lg border border-rk-line bg-white font-semibold text-rk-forest hover:bg-rk-secondary disabled:opacity-40 inline-flex items-center gap-1"
              >
                {tr("Next", "পরে")}
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
