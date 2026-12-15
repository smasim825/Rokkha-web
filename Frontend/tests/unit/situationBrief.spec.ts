import { test, expect } from "@playwright/test";
import { buildBrief } from "../../src/lib/situationBrief";

const pred = (pcode: string, name: string, p: number | null, over: Record<string, unknown> = {}) =>
  ({ pcode, name, division: "D", target_date: "2026-12-15", status: p == null ? "inputs_missing" : "predicted", probability: p, alert_level: p == null ? null : p >= 0.375 ? "alert" : p >= 0.18 ? "watch" : "none", reason: null, level: "x", data_through: "2026-12-14", ...over }) as never;
const person = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, kind: "sos", demo: false, area_pcode: "BD909901", status: "available", priority: "critical", needs: [], people: 4, vulnerable: [], assignment: null, waiting_min: 90, priority_why: ["serious_injury"], ...over }) as never;
const team = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, demo: false, status: "available", assignment: null, position: { lng: 1, lat: 1 }, ...over }) as never;
const stateOf = (people: unknown[], teams: unknown[], demo_world = false) => ({ people, teams, areas: [{ pcode: "BD909901", name: "Tahirpur", district_pcode: "BD9099", demo: false }], demo_world }) as never;
const all = (b: ReturnType<typeof buildBrief>) => [...b.attention, ...b.requests, ...b.teams, ...b.missing, ...b.actions].map((l) => l.en).join("\n");

test("states what it knows and says the flood information is district-level and unofficial", () => {
  const b = buildBrief({ status: "model", today: "2026-12-15", predictions: [pred("BD9099", "Sunamganj", 0.6)], state: stateOf([person("a")], [team("t1")]) });
  expect(b.attention[0].en).toContain("Sunamganj: Danger, model chance 60%");
  expect(b.attention[0].kind).toBe("model_estimate");
  expect(all(b)).toContain("no official warning is included");
  expect(b.requests[0].en).toContain("1 real request(s) are open: 1 without a team, 1 critical");
});

test("demo groups and demo teams never enter a number; the demo world is only mentioned", () => {
  const b = buildBrief({ status: "model", today: "2026-12-15", predictions: [], state: stateOf([person("a"), person("d1", { demo: true, kind: "demo" }), person("d2", { demo: true, kind: "demo" })], [team("t1"), team("demoT", { demo: true })], true) });
  expect(b.requests[0].en).toContain("1 real request(s)");
  expect(b.teams[0].en).toBe("1 real team(s) free, 0 busy.");
  expect(all(b)).toContain("2 demo groups exist");
});

test("missing and stale information is reported; no estimate is never 'safe'; simulated is labelled", () => {
  const b = buildBrief({ status: "simulated", today: "2026-12-15", predictions: [pred("BD1", "A", 0.5, { data_through: "2026-12-01" }), pred("BD2", "B", null)], state: null });
  const text = all(b);
  expect(text).toContain("1 district(s) have no estimate today. They are not shown as safe.");
  expect(text).toContain("older than 3 days");
  expect(text).toContain("simulated scenario");
  expect(text).toContain("Emergency requests and teams are not loaded");
  expect(b.attention[0].kind).toBe("simulated");
});

test("it only suggests: critical with a free team says the coordinator assigns; none free says so", () => {
  const free = buildBrief({ status: "model", today: "2026-12-15", predictions: [], state: stateOf([person("a")], [team("t1")]) });
  expect(free.actions[0].en).toContain("You make the assignment");
  const none = buildBrief({ status: "model", today: "2026-12-15", predictions: [], state: stateOf([person("a")], [team("t1", { status: "en_route" })]) });
  expect(none.actions[0].en).toContain("no real team is free");
  const noBase = buildBrief({ status: "model", today: "2026-12-15", predictions: [], state: stateOf([], [team("t1", { position: null })]) });
  expect(noBase.teams[1].en).toContain("cannot be recommended");
});

test("a risky district with no request is not read as no need, and facts carry no person data", () => {
  const b = buildBrief({ status: "model", today: "2026-12-15", predictions: [pred("BD7777", "Haor", 0.5)], state: stateOf([], []) });
  expect(b.actions.map((a) => a.en).join(" ")).toContain("No request does not mean no need");
  const withPeople = buildBrief({ status: "model", today: "2026-12-15", predictions: [], state: stateOf([person("a", { name: "Rahima", phone: "+880 1700", note: "boat" })], [team("t1")]) });
  expect(withPeople.facts.join(" ")).not.toMatch(/Rahima|1700|boat/);
  expect(withPeople.facts.length).toBeLessThanOrEqual(6);
});

test("when the live picture could not be refreshed, the briefing says so and gives the time of the last update", () => {
  const at = new Date("2026-12-15T14:32:00").getTime();
  const b = buildBrief({ status: "model", today: "2026-12-15", predictions: [], state: stateOf([person("a")], [team("t1")]), staleSince: at });
  expect(b.missing[0].en).toMatch(/Connection lost\. Showing the picture from \d{2}:\d{2}; it may be out of date\./);
  expect(b.facts.join(" ")).toContain("could not be refreshed");
  const fresh = buildBrief({ status: "model", today: "2026-12-15", predictions: [], state: stateOf([person("a")], [team("t1")]) });
  expect(all(fresh)).not.toContain("Connection lost");
});
