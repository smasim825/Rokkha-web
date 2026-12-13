"use client";

// Bangladesh's 64 districts as a plain SVG, coloured by each district's chance of flooding. Light enough to draw
// eight at once (one per forecast day) and sharp at any size. The outlines load once and are shared.

import React, { useEffect, useMemo, useState } from "react";
import { loadDistricts } from "../map/geoData";
import { LEVELS, chanceColor } from "@/lib/levels";

export interface DistrictShape {
  pcode: string;
  name: string;
  division: string;
  /** SVG path in the shared view box. */
  d: string;
  /** Label point in the view box. */
  at: [number, number];
}

const W = 1000;
// Bangladesh's bounding box; x is scaled by cos(latitude) so shapes are not stretched.
const [LON0, LAT0, LON1, LAT1] = [88.0, 20.55, 92.7, 26.65];
const K = Math.cos((23.6 * Math.PI) / 180);
const SCALE = W / ((LON1 - LON0) * K);
export const VIEW_H = Math.round((LAT1 - LAT0) * SCALE);
export const VIEW_BOX = `0 0 ${W} ${VIEW_H}`;

const px = ([lon, lat]: number[]): [number, number] => [(lon - LON0) * K * SCALE, (LAT1 - lat) * SCALE];

function ringPath(ring: number[][], step: number): string {
  let out = "";
  let last = "";
  ring.forEach((c, i) => {
    if (i % step && i !== ring.length - 1) return;
    const [x, y] = px(c);
    const p = `${Math.round(x * 2) / 2},${Math.round(y * 2) / 2}`;
    if (p === last) return;
    out += (out ? "L" : "M") + p;
    last = p;
  });
  return out + "Z";
}

let shapes: Promise<DistrictShape[]> | null = null;

/** The district outlines, simplified, projected once. */
export function loadShapes(): Promise<DistrictShape[]> {
  shapes ??= loadDistricts().then((fc) =>
    fc.features.map((f) => {
      const g = f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
      const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      let d = "";
      let best: number[][] = polys[0][0];
      for (const poly of polys) {
        if (poly[0].length > best.length) best = poly[0];
        for (const ring of poly) if (ring.length > 8) d += ringPath(ring, ring.length > 400 ? 3 : 1);
      }
      // Label at the middle of the largest ring's box (good enough for district-sized shapes).
      const xs = best.map((c) => px(c)[0]);
      const ys = best.map((c) => px(c)[1]);
      const p = f.properties as { pcode: string; name: string; division: string };
      return { pcode: p.pcode, name: p.name, division: p.division, d, at: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] as [number, number] };
    })
  );
  return shapes;
}

export function useShapes(): DistrictShape[] | null {
  const [s, setS] = useState<DistrictShape[] | null>(null);
  useEffect(() => {
    let live = true;
    loadShapes().then((v) => live && setS(v)).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return s;
}

export const fillFor = (p: number | null | undefined) => (p === null || p === undefined ? LEVELS.no_data.color : chanceColor(p));

/** A small, non-interactive map for one day. */
export function DistrictMiniMap({ shapes, chance, className = "" }: { shapes: DistrictShape[]; chance: Map<string, number | null>; className?: string }) {
  const paths = useMemo(
    () => shapes.map((s) => <path key={s.pcode} d={s.d} fill={fillFor(chance.get(s.pcode))} stroke="#ffffff" strokeWidth={2.5} strokeLinejoin="round" />),
    [shapes, chance]
  );
  return (
    <svg viewBox={VIEW_BOX} className={className} aria-hidden="true">
      {paths}
    </svg>
  );
}
