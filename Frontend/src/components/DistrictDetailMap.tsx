"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// The same simplified boundaries the Flood Map fetches (/geo/districts.json, 288 KB, cached once for both),
// instead of a 967 KB copy bundled into this chunk (M07.6 F-11).
import { loadDistricts } from "./map/geoData";
import { toBnNum } from "../lib/translations";

// Names come from OpenStreetMap and the admin panel: escape them before they go into popup HTML.
const esc = (v: string) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const TYPE_LABEL: Record<string, [string, string]> = {
  flood_shelter: ["Flood shelter", "বন্যা আশ্রয়কেন্দ্র"],
  hospital: ["Hospital", "হাসপাতাল"],
  clinic: ["Clinic", "ক্লিনিক"],
  school: ["School", "বিদ্যালয়"],
};
const typeLabel = (t: string, bn: boolean) => (TYPE_LABEL[t] ? TYPE_LABEL[t][bn ? 1 : 0] : t.replace(/_/g, " "));
import { AssetNearResult } from "../types/api";

interface DistrictDetailMapProps {
  pcode: string;
  districtName: string;
  lat: number;
  lng: number;
  assets?: AssetNearResult[];
  isBn?: boolean;
}

export const DistrictDetailMap: React.FC<DistrictDetailMapProps> = ({
  pcode,
  districtName,
  lat,
  lng,
  assets = [],
  isBn = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapError, setMapError] = useState(false);

  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        center: [lng, lat],
        zoom: 12,
        minZoom: 9,
        maxZoom: 18,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        style: {
          version: 8,
          sources: {
            osm: {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
              maxzoom: 19,
              attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
            },
          },
          layers: [{ id: "osm", type: "raster", source: "osm" }],
        },
      });
    } catch {
      setMapError(true);
      return;
    }
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");

    map.on("load", async () => {
      // Find and draw the district boundary (no boundary: the map still centres on the district below)
      const features = ((await loadDistricts().catch(() => null)) as any)?.features || [];
      if ((map as any)._removed) return; // closed while the boundaries loaded
      const districtFeature = features.find(
        (f: any) =>
          f.properties?.pcode === pcode ||
          f.properties?.ADM2_PCODE === pcode ||
          f.properties?.name?.toLowerCase() === districtName.toLowerCase()
      );

      let framed = false;
      if (districtFeature) {
        map.addSource("district-boundary", { type: "geojson", data: districtFeature });
        map.addLayer({
          id: "district-boundary-fill",
          type: "fill",
          source: "district-boundary",
          paint: { "fill-color": "#DCEBE5", "fill-opacity": 0.35 },
        });
        map.addLayer({
          id: "district-boundary-line",
          type: "line",
          source: "district-boundary",
          paint: { "line-color": "#173D32", "line-width": 3, "line-dasharray": [3, 3] },
        });
        try {
          const coords: [number, number][] = [];
          const collect = (geom: any) => {
            if (geom.type === "Polygon") geom.coordinates.forEach((ring: any) => ring.forEach((c: any) => coords.push(c)));
            else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly: any) => poly.forEach((ring: any) => ring.forEach((c: any) => coords.push(c))));
          };
          collect(districtFeature.geometry);
          if (coords.length) {
            const bounds = coords.reduce(
              (b, c) => b.extend(c as [number, number]),
              new maplibregl.LngLatBounds(coords[0] as [number, number], coords[0] as [number, number])
            );
            map.fitBounds(bounds, { padding: 8, maxZoom: 12.5 });
            framed = true;
            if (map.getZoom() < 11) map.setZoom(11.5);
          }
        } catch {
          // fall through to the default view below
        }
      }
      if (!framed) map.setCenter([lng, lat]);

      // Add prominent center pin marker with district badge
      const centerEl = document.createElement("div");
      centerEl.style.cssText = "display:flex;flex-direction:column;align-items:center;pointer-events:none;";
      centerEl.innerHTML = `
        <div style="background:#173D32;color:#FFFFFF;font-weight:800;font-size:11px;padding:3px 9px;border-radius:12px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.35);margin-bottom:3px;letter-spacing:0.3px;">
          ${esc(districtName)}
        </div>
        <div style="width:18px;height:18px;background:#247A5B;border:3px solid #FFFFFF;border-radius:50%;box-shadow:0 2px 8px rgba(23,61,50,0.45);"></div>
      `;
      new maplibregl.Marker({ element: centerEl, anchor: "bottom" }).setLngLat([lng, lat]).addTo(map);

      // Add nearby shelters & medical facilities
      assets.slice(0, 6).forEach((item) => {
        const asset = item.asset;
        const aLat = asset.location.coordinates[1];
        const aLng = asset.location.coordinates[0];
        const isMedical =
          asset.asset_type.toLowerCase().includes("hospital") ||
          asset.asset_type.toLowerCase().includes("clinic") ||
          asset.asset_type.toLowerCase().includes("health");
        const iconSymbol = isMedical
          ? '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M5 1h4v4h4v4H9v4H5V9H1V5h4z" fill="#FFF"/></svg>'
          : '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M1 7 7 1.5 13 7M3 6v6h8V6" fill="none" stroke="#FFF" stroke-width="2" stroke-linejoin="round"/></svg>';
        const pinColor = isMedical ? "#8E5434" : "#2C6573";

        const el = document.createElement("div");
        el.style.cssText = `width:26px;height:26px;background:${pinColor};color:#FFF;border:2px solid #FFF;border-radius:7px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 5px rgba(0,0,0,0.3);cursor:pointer;`;
        el.innerHTML = iconSymbol;
        el.title = asset.name;

        const distKm = item.distance_kilometers.toFixed(1);
        const popup = new maplibregl.Popup({ offset: 16, closeButton: false }).setHTML(
          `<div style="font-family:sans-serif;font-size:12px;line-height:1.4;">
            <strong style="color:#173D32;">${esc(asset.name)}</strong><br/>
            <span style="color:#4F5F53;">${esc(typeLabel(asset.asset_type, isBn))}</span><br/>
            <span style="color:#2C6573;font-weight:600;">${isBn ? toBnNum(distKm) : distKm} ${isBn ? "কিমি দূরে" : "km away"}</span>
          </div>`
        );
        new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([aLng, aLat]).setPopup(popup).addTo(map);
      });
    });

    mapRef.current = map;

    // Resize to handle modal transition
    const t1 = setTimeout(() => map.resize(), 150);
    const t2 = setTimeout(() => map.resize(), 400);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      map.remove();
      mapRef.current = null;
    };
  }, [pcode, districtName, lat, lng, assets, isBn]);

  return (
    <div className="relative w-full h-[135px] sm:h-[155px] rounded-2xl overflow-hidden border border-rk-line shadow-inner bg-rk-page">
      <div ref={mapContainerRef} className="w-full h-full" />
      {mapError && (
        <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-xs text-rk-muted">
          {isBn ? "এই ব্রাউজারে মানচিত্র দেখানো যাচ্ছে না (WebGL বন্ধ)।" : "Map preview unavailable (WebGL disabled)."}
        </div>
      )}
      <div className="absolute top-2 right-2 z-10 bg-white/95 backdrop-blur-xs px-2 py-0.5 rounded-lg border border-rk-line text-[10px] font-bold text-rk-brand shadow-xs flex items-center gap-1.5">
        <span className="flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-rk-danger"></span>
          {isBn ? "জেলার কেন্দ্র" : "District centre"}
        </span>
        <span className="flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-sm bg-rk-info"></span>
          {isBn ? "আশ্রয়/হাসপাতাল" : "Shelters & Medical"}
        </span>
      </div>
    </div>
  );
};
