import { test, expect } from "@playwright/test";
import { areaTotals } from "../../src/lib/opsCounts";
import { buildDistrictIntel } from "../../src/lib/districtIntel";

const area = (pcode: string, waiting: number, over: Record<string, unknown> = {}) => ({ pcode, district_pcode: "BD9099", state: "red", waiting, demo: false, ...over });
const areas = [area("BD909901", 3), area("BD909902", 1, { state: "amber" }), area("BD909903", 170, { demo: true }), area("BD909904", 40, { demo: true, state: "amber" }), area("BD5555", 9, { district_pcode: "BD5500" })];

test("demo areas never add to real waiting or need-help counts", () => {
  const t = areaTotals(areas, "BD9099");
  expect(t).toEqual({ waiting: 4, red: 1, demoWaiting: 210 });
});

test("per-district and whole-country totals are separate; other districts are not mixed in", () => {
  expect(areaTotals(areas, "BD5500").waiting).toBe(9);
  expect(areaTotals(areas, null).waiting).toBe(13);
  expect(areaTotals([], "BD9099")).toEqual({ waiting: 0, red: 0, demoWaiting: 0 });
});

test("the demo moderator's own world is its main number, with nothing real mixed in", () => {
  const t = areaTotals(areas, "BD9099", true);
  expect(t.waiting).toBe(210);
  expect(t.demoWaiting).toBe(0);
});

test("the map's district count equals the district panel's headcount for the same real requests", () => {
  const people = [
    { id: "a", demo: false, area_pcode: "BD909901", status: "available", priority: "critical", people: 3, assignment: null, waiting_min: 5, needs: [], vulnerable: [] },
    { id: "b", demo: false, area_pcode: "BD909902", status: "available", priority: "standard", people: 1, assignment: null, waiting_min: 1, needs: [], vulnerable: [] },
    { id: "d", demo: true, area_pcode: "BD909903", status: "available", priority: "critical", people: 170, assignment: null, waiting_min: 1, needs: [], vulnerable: [] },
  ];
  const intel = buildDistrictIntel({ pcode: "BD9099", name: "X", week: null, prediction: null, satellite: [], rain: [], facility: null, people, areas, teams: [], loaded: true, failed: false } as never);
  expect(intel.ops.real.waitingPeople).toBe(areaTotals(areas, "BD9099").waiting);
  expect(intel.ops.real.waiting).toBe(2);
  expect(intel.ops.demoGroups).toBe(1);
});
