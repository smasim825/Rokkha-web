import { test, expect } from "@playwright/test";
import { buildDistrictIntel, daysBetween, type IntelInput } from "../../src/lib/districtIntel";

const base = (over: Partial<IntelInput> = {}): IntelInput => ({
  pcode: "BD9099", today: "2026-12-15", prediction: null, satellite: null, rain: null, facilities: null, people: [], areas: [], teams: [], ...over,
});
const predicted = (over: Record<string, unknown> = {}) =>
  ({ pcode: "BD9099", name: "X", division: "Y", target_date: "2026-12-15", status: "predicted", probability: 0.5, alert_level: "alert", reason: null, level: "danger",
    features: { rain_1d: 10, rain_3d: 40, rain_7d: 90, river_vs_30d_mean: 1.5 }, data_through: "2026-12-14", ...over }) as never;
const person = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, kind: "sos", demo: false, area_pcode: "BD909901", status: "available", priority: "critical", needs: [], people: 3, vulnerable: [], assignment: null, waiting_min: 30, ...over }) as never;

test("no prediction is 'no data', never low risk, and says so", () => {
  const r = buildDistrictIntel(base());
  expect(r.level).toBe("no_data");
  expect(r.chance).toBeNull();
  expect(r.missing[0].en).toContain('not "safe"');
  expect(r.next.some((n) => n.en.includes("FFWC"))).toBeTruthy();
});

test("a prediction becomes a level, evidence with dates, and always states the district-level limit", () => {
  const r = buildDistrictIntel(base({ prediction: predicted() }));
  expect(r.level).toBe("danger");
  expect(r.evidence.find((e) => e.id === "rain")).toMatchObject({ value: "10 mm · 40 mm · 90 mm", date: "2026-12-14", stale: false, kind: "model_input" });
  expect(r.evidence.find((e) => e.id === "river")?.value).toBe("×1.50");
  expect(r.missing.at(-1)?.en).toContain("district-level");
});

test("missing and stale inputs are reported, not hidden or turned into zero", () => {
  const r = buildDistrictIntel(base({ prediction: predicted({ features: {}, data_through: "2026-12-01" }) }));
  expect(r.evidence.find((e) => e.id === "rain")?.value).toBeNull();
  expect(r.evidence.find((e) => e.id === "chance")?.stale).toBeTruthy();
  expect(r.missing.map((m) => m.en).join(" ")).toMatch(/rain totals are not available/);
  expect(r.missing.map((m) => m.en).join(" ")).toMatch(/14 days old/);
  expect(daysBetween("2026-12-01", "2026-12-15")).toBe(14);
});

test("radar-blind districts and absent passes are told apart; an old pass is stale", () => {
  const blind = buildDistrictIntel(base({ prediction: predicted(), satellite: { pcode: "BD9099", observable: false, observation: null, days_ago: null } as never }));
  expect(blind.missing.map((m) => m.en).join(" ")).toMatch(/Radar cannot see/);
  const old = buildDistrictIntel(base({ prediction: predicted(), satellite: { pcode: "BD9099", observable: true, days_ago: 20, observation: { date: "2026-11-25", flooded_share: 0.2, observed_share: 0.9, flooded: true } } as never }));
  expect(old.evidence.find((e) => e.id === "satellite")).toMatchObject({ value: "20%", date: "2026-11-25", stale: true, kind: "observed" });
});

test("operations count REAL requests only; demo groups are counted apart", () => {
  const r = buildDistrictIntel(base({
    prediction: predicted(),
    people: [person("a", { waiting_min: 50 }), person("b", { priority: "standard", waiting_min: 200 }), person("c", { assignment: { id: "m" } }), person("d", { demo: true, kind: "demo" }), person("e", { area_pcode: "BD100401" })],
  }));
  expect(r.ops.real).toMatchObject({ total: 3, waiting: 2, assigned: 1, criticalWaiting: 1, longestWaitMin: 200 });
  expect(r.ops.demoGroups).toBe(1);
  expect(r.next[0].action).toBe("sos");
  expect(r.next.some((n) => n.action === "teams")).toBeTruthy(); // waiting, and no team on site or coming
});

test("a risky district without SOS is not read as 'nobody needs help'", () => {
  const r = buildDistrictIntel(base({ prediction: predicted() }));
  expect(r.next.map((n) => n.en).join(" ")).toMatch(/does not mean no one needs help/);
});
