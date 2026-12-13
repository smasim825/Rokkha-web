import { test, expect } from "@playwright/test";
import { decimateRoute, positionAlong, teamPositionAt } from "../../src/lib/opsGeo";
import type { OpsTeam } from "../../src/services/operations";

const START = Date.parse("2026-12-07T10:00:00Z");

function team(over: Partial<OpsTeam>): OpsTeam {
  return {
    id: "t1", name: "T", organization: "O", color: null, capabilities: [], base: null, status: "available",
    position: null, order: null, demo: false, rev: 0, progress: null, eta_at: null, ...over,
  } as OpsTeam;
}

function order(over: object = {}) {
  return {
    target: { kind: "point", lng: 2, lat: 0, label: null }, route: [[0, 0], [2, 0]] as [number, number][],
    distance_m: 1000, eta_s: 100, started_at: "2026-12-07T10:00:00Z", by: null, leg: "out", estimated: false, ...over,
  };
}

test("positionAlong: halfway, clamped, single point, distance-weighted", () => {
  const route: [number, number][] = [[0, 0], [2, 0]];
  expect(positionAlong(route, 0.5)[0]).toBeCloseTo(1, 6);
  expect(positionAlong(route, -1)).toEqual([0, 0]);
  expect(positionAlong(route, 5)).toEqual([2, 0]);
  expect(positionAlong([[3, 4]], 0.7)).toEqual([3, 4]);
  // legs of 1 and 3 degrees: 50% is at 2 degrees, i.e. inside the second leg
  expect(positionAlong([[0, 0], [1, 0], [4, 0]], 0.5)[0]).toBeCloseTo(2, 6);
  expect(positionAlong([[1, 1], [1, 1]], 0.5)).toEqual([1, 1]);
});

test("teamPositionAt: base when available, stored position, null without either", () => {
  expect(teamPositionAt(team({ base: { lng: 90, lat: 23 } }), START)).toEqual([90, 23]);
  expect(teamPositionAt(team({ base: { lng: 90, lat: 23 }, position: { lng: 91, lat: 24 } }), START)).toEqual([91, 24]);
  expect(teamPositionAt(team({}), START)).toBeNull();
});

test("teamPositionAt: interpolates en route, clamps to the end, returning ends at base", () => {
  const t = team({ status: "en_route", base: { lng: 90, lat: 23 }, order: order() as any });
  expect(teamPositionAt(t, START + 50_000)![0]).toBeCloseTo(1, 6);
  expect(teamPositionAt(t, START - 5_000)).toEqual([0, 0]);
  expect(teamPositionAt(t, START + 500_000)).toEqual([2, 0]);
  const back = team({ status: "returning", base: { lng: 90, lat: 23 }, order: order({ leg: "back" }) as any });
  expect(teamPositionAt(back, START + 500_000)).toEqual([90, 23]);
  // no usable route: stored position, else base
  const noRoute = team({ status: "en_route", base: { lng: 90, lat: 23 }, position: { lng: 5, lat: 6 }, order: order({ route: [] }) as any });
  expect(teamPositionAt(noRoute, START)).toEqual([5, 6]);
});

test("decimateRoute: keeps short routes, thins long ones to the limit keeping both ends", () => {
  const short: [number, number][] = [[0, 0], [1, 1]];
  expect(decimateRoute(short)).toEqual(short);
  const long: [number, number][] = Array.from({ length: 5001 }, (_, i) => [i, 0]);
  const out = decimateRoute(long);
  expect(out).toHaveLength(2000);
  expect(out[0]).toEqual([0, 0]);
  expect(out[1999]).toEqual([5000, 0]);
  expect(out[1][0]).toBeGreaterThan(0);
});
