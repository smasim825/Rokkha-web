import { test, expect } from "@playwright/test";
import { areaFeatures, districtOf, geometryBounds, initials, remainingRoute, routeWaypoints, teamFraction } from "../../src/components/rescue/commandMapLayers";
import type { OpsTeam } from "../../src/services/operations";

test("initials take the first letters of the first two words", () => {
  expect(initials("Haor Relief Squad")).toBe("HR");
  expect(initials("BDRCS")).toBe("BD");
  expect(initials("jaago-volunteers")).toBe("JV");
  expect(initials("  ")).toBe("?");
});

test("remainingRoute starts at the point reached and keeps the rest", () => {
  const route: [number, number][] = [[90, 24], [90, 24.1], [90, 24.2]];
  expect(remainingRoute(route, 0)).toEqual(route);
  const half = remainingRoute(route, 0.5);
  expect(half.length).toBe(2);
  expect(half[0][1]).toBeCloseTo(24.1, 6);
  const quarter = remainingRoute(route, 0.25);
  expect(quarter.length).toBe(3);
  expect(quarter[0][1]).toBeCloseTo(24.05, 6);
  expect(remainingRoute(route, 1)).toEqual([]);
  expect(remainingRoute([[90, 24]], 0.2)).toEqual([]);
});

test("teamFraction follows the clock while moving and is null otherwise", () => {
  const start = Date.parse("2026-12-07T10:00:00Z");
  const t = {
    id: "t", name: "T", status: "en_route", position: null, base: null,
    order: { route: [[90, 24], [90, 24.1]], eta_s: 100, started_at: "2026-12-07T10:00:00Z" },
  } as unknown as OpsTeam;
  expect(teamFraction(t, start + 50_000)).toBeCloseTo(0.5, 6);
  expect(teamFraction(t, start + 500_000)).toBe(1);
  expect(teamFraction({ ...t, status: "on_site" } as OpsTeam, start)).toBeNull();
  expect(teamFraction({ ...t, order: null } as OpsTeam, start)).toBeNull();
});

test("areaFeatures prefers a real area over a demo one with the same pcode and skips missing shapes", () => {
  const sq: GeoJSON.Geometry = { type: "Polygon", coordinates: [[[90, 24], [91, 24], [91, 25], [90, 24]]] };
  const shapes = new Map([["BD1", sq]]);
  const fc = areaFeatures(
    [
      { pcode: "BD1", name: "A", state: "red", waiting: 3, demo: true },
      { pcode: "BD1", name: "A", state: "green", waiting: 0, demo: false },
      { pcode: "BD2", name: "B", state: "red", waiting: 1, demo: true },
    ],
    shapes
  );
  expect(fc.features.length).toBe(1);
  expect(fc.features[0].properties).toMatchObject({ pcode: "BD1", state: "green", demo: false });
  expect(geometryBounds(sq)).toEqual([90, 24, 91, 25]);
});

test("routeWaypoints skip the ends and space dots along the line", () => {
  const coords: [number, number][] = Array.from({ length: 11 }, (_, i) => [90, 24 + i * 0.01]);
  const pts = routeWaypoints(coords, 4);
  expect(pts.length).toBe(4);
  expect(pts[0][1]).toBeGreaterThan(24);
  expect(pts[pts.length - 1][1]).toBeLessThan(24.1);
  expect(routeWaypoints([[90, 24], [90, 25]], 7)).toEqual([]);
});

test("districtOf falls back to the first six characters of the upazila pcode", () => {
  expect(districtOf({ pcode: "BD45890037" })).toBe("BD4589");
  expect(districtOf({ pcode: "BD45890037", district_pcode: "BD9999" })).toBe("BD9999");
});
