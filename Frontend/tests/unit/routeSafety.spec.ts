import { test, expect } from "@playwright/test";
import { classifyRoute, districtRisk, hazardZones, segmentsAhead, zoneRing, type HazardZone } from "../../src/lib/routeSafety";
import { canServe, focusMask, nearestLinks, padBox, zoomBand } from "../../src/components/rescue/commandMapExtras";
import type { OpsPerson, OpsTeam } from "../../src/services/operations";

const square = (w: number, s: number, e: number, n: number) => ({
  properties: { pcode: "BD9999" },
  geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
});

test("districtRisk uses the probability, else the alert level, and people waiting lift it", () => {
  expect(districtRisk(undefined, false)).toBeCloseTo(0.15);
  expect(districtRisk({ pcode: "x", probability: 0.82, alert_level: "alert" }, false)).toBeCloseTo(0.82);
  expect(districtRisk({ pcode: "x", probability: null, alert_level: "watch" }, false)).toBeCloseTo(0.5);
  expect(districtRisk({ pcode: "x", probability: 0.1, alert_level: "none" }, true)).toBeCloseTo(0.55);
});

test("hazardZones are the same for the same day and lie inside their district", () => {
  const districts = { features: [square(90, 24, 90.5, 24.5)] };
  const forecast = new Map([["BD9999", { pcode: "BD9999", probability: 0.9, alert_level: "alert" as const }]]);
  const a = hazardZones(districts, forecast, [], "2026-12-08");
  const b = hazardZones(districts, forecast, [], "2026-12-08");
  expect(a).toEqual(b);
  expect(a.length).toBe(3);
  for (const z of a) {
    expect(z.center[0]).toBeGreaterThan(90);
    expect(z.center[0]).toBeLessThan(90.5);
  }
  // Low risk and nobody waiting: no zones.
  expect(hazardZones(districts, new Map(), [], "2026-12-08")).toEqual([]);
  // People waiting add one zone near them.
  const spots = hazardZones(districts, new Map(), [{ id: "BD99990001", district: "BD9999", lng: 90.2, lat: 24.2, waiting: 12 }], "2026-12-08");
  expect(spots.some((z) => z.id === "spot:BD99990001")).toBe(true);
});

test("classifyRoute marks the stretch through a zone and keeps the length", () => {
  const blocked: HazardZone = { id: "z", center: [90.05, 24], radiusM: 1500, level: "blocked", district: "d", risk: 0.9 };
  const route: [number, number][] = [[90, 24], [90.1, 24]];
  const r = classifyRoute(route, [blocked]);
  expect(r.worst).toBe("blocked");
  expect(r.blockedM).toBeGreaterThan(2500);
  expect(r.blockedM).toBeLessThan(3500);
  expect(r.segments.map((s) => s.safety)).toEqual(["safe", "blocked", "safe"]);
  expect(r.totalM).toBeGreaterThan(10000);
  const safe = classifyRoute([[91, 23], [91.1, 23]], [blocked]);
  expect(safe.worst).toBe("safe");
  expect(safe.segments.length).toBe(1);
});

test("segmentsAhead drops what is done and cuts the stretch in progress", () => {
  const r = classifyRoute([[90, 24], [90.1, 24]], []);
  const half = segmentsAhead(r.segments, r.totalM / 2);
  expect(half.length).toBe(1);
  expect(half[0].coords[0][0]).toBeCloseTo(90.05, 3);
  expect(segmentsAhead(r.segments, r.totalM + 1)).toEqual([]);
});

test("zoneRing is closed", () => {
  const ring = zoneRing({ id: "z", center: [90, 24], radiusM: 1000, level: "risky", district: "d", risk: 0.5 }, 12);
  expect(ring.length).toBe(13);
  expect(ring[0][0]).toBeCloseTo(ring[12][0], 9);
});

test("focus mask, padding and zoom bands", () => {
  const fc = focusMask({ type: "Polygon", coordinates: [[[90, 24], [91, 24], [91, 25], [90, 24]]] });
  expect((fc.features[0].geometry as GeoJSON.Polygon).coordinates.length).toBe(2); // world + one hole
  expect(padBox([90, 24, 91, 25], 0.5)).toEqual([[89.5, 23.5], [91.5, 25.5]]);
  expect([zoomBand(6.5), zoomBand(8), zoomBand(11)]).toEqual([0, 1, 2]);
});

test("nearestLinks picks the nearest team that may go", () => {
  const team = (id: string, demo: boolean, status = "available") => ({ id, name: id, demo, status, order: null }) as unknown as OpsTeam;
  const person = (id: string, kind: "sos" | "demo", lng: number, teamId: string | null = null) =>
    ({ id, kind, lng, lat: 24, team_id: teamId }) as unknown as OpsPerson;
  const teams = [
    { team: team("near-demo", true), at: [90.01, 24] as [number, number] },
    { team: team("far-real", false), at: [90.3, 24] as [number, number] },
    { team: team("busy", false, "en_route"), at: [90.0, 24] as [number, number] },
  ];
  const links = nearestLinks([person("a", "demo", 90), person("b", "sos", 90), person("c", "demo", 90, "x")], teams, null);
  expect(links.find((l) => l.personId === "a")?.teamId).toBe("near-demo");
  expect(links.find((l) => l.personId === "b")?.teamId).toBe("far-real"); // demo teams never serve real SOS
  expect(links.some((l) => l.personId === "c")).toBe(false); // already has a team
  expect(canServe(team("busy", false, "en_route"), { id: "p", kind: "demo" })).toBe(false);
});
