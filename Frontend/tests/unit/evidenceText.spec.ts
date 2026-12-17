import { test, expect } from "@playwright/test";
import { trustAsOf, forecastLine, itemLimits, itemSummary, noteText, relevanceText, trustSummary, ITEM_TITLE, KIND_LABEL, STATUS_LABEL, ageText } from "../../src/lib/evidenceText";
import type { EvidenceForecast, EvidenceItem } from "../../src/services/evidence";
import type { RiverLink } from "../../src/services/riverLinks";

const forecast = (o: Partial<EvidenceForecast>): EvidenceForecast => ({ status: "available", target_date: "2024-08-22", prediction_id: "BD6090|2024-08-22", level: "watch", probability: 0.21, reason: null, message: null, official: false, ...o });
const item = (o: Partial<EvidenceItem>): EvidenceItem => ({ id: "rain", kind: "observed_model", title: "", source: "s", status: "available", observed_at: null, describes: null, relevance: "district rain point", freshness: null, facts: {}, limitations: [], technical: {}, ...o });
const link = (cls: RiverLink["class"]): RiverLink => ({ pcode: "BD1", name: "n", class: cls, direction: null, reasons: [], site_id: "x", site_name: "X", distance_km: 10, inside_district: false });

test("a missing, unsupported or input-less forecast says it is not low risk, in both languages", () => {
  for (const status of ["unavailable", "unsupported", "inputs_missing"] as const) {
    expect(forecastLine(forecast({ status, level: null, probability: null }), false)).toContain("does not mean low risk");
    expect(forecastLine(forecast({ status, level: null, probability: null }), true)).toContain("কম ঝুঁকি বোঝায় না");
  }
  expect(forecastLine(forecast({ status: "unavailable", level: null, probability: null }), false)).not.toMatch(/\d+%/);
});

test("an available forecast gives its chance, caps it at 95%, and is never official", () => {
  expect(forecastLine(forecast({ probability: 0.21 }), false)).toContain("21%");
  expect(forecastLine(forecast({ probability: 0.99 }), false)).toContain("more than 95%");
  expect(forecastLine(forecast({ probability: 0.21 }), true)).toContain("২১%");
  expect(forecastLine(forecast({ probability: 0.21 }), false)).toContain("not an official warning");
});

test("hazard is a fixed map, never today's situation", () => {
  const it = item({ id: "hazard", kind: "historical_hazard", status: "static", facts: { inside_10yr_zone: 0.66, inside_100yr_zone: 0.78 } });
  expect(itemSummary(it, false)).toContain("not today's situation");
  expect(itemSummary(it, true)).toContain("আজকের অবস্থা নয়");
  expect(itemLimits(it, false).join(" ")).toContain("does not say flooding is happening now");
  expect(KIND_LABEL.historical_hazard.en).toBe("Past hazard map");
  expect(STATUS_LABEL.static.en).toBe("Fixed map");
});

test("river flow is modelled, never a gauge, and a regional river is not a local reading", () => {
  const facts = { discharge_m3s: 1844.2, versus_30d_mean: 1.17 };
  const regional = item({ id: "river", kind: "modelled", facts, technical: { link: link("not_local") } });
  const local = item({ id: "river", kind: "modelled", facts, technical: { link: link("verified_local") } });
  expect(itemSummary(regional, false)).toContain("Modelled flow about 1844 m³/s");
  expect(itemLimits(regional, false).join(" ")).toContain("not a gauge reading");
  expect(itemLimits(regional, false).join(" ")).toContain("regional river, not a verified local reading");
  expect(itemLimits(local, false).join(" ")).not.toContain("regional river");
  expect(relevanceText(regional, false)).toContain("Regional river");
  expect(relevanceText(local, true)).toBe("স্থানীয় নদী");
  expect(itemLimits(regional, true).join(" ")).toContain("আঞ্চলিক নদী");
});

test("a missing item says missing, never zero", () => {
  for (const id of ["rain", "river", "satellite", "hazard", "rain_forecast"] as const) {
    const s = itemSummary(item({ id, status: "missing" }), false);
    expect(s).not.toMatch(/\b0\b/);
    expect(s.length).toBeGreaterThan(10);
  }
  expect(itemSummary(item({ id: "rain", status: "missing" }), false)).toContain("does not mean the value is zero");
  expect(itemSummary(item({ id: "river", status: "available", facts: { discharge_m3s: null } }), false)).toBe("No river flow was available.");
});

test("satellite wording gives the pass date and age, and warns about radar limits", () => {
  const it = item({ id: "satellite", kind: "observed", observed_at: "2024-08-21", freshness: { age_days_at_target: 1 }, facts: { flooded_share: 0.0313, observed_share: 0.5591 } });
  const s = itemSummary(it, false);
  expect(s).toContain("3% of the visible land");
  expect(s).toContain("(1 day before)");
  expect(itemLimits(it, false).join(" ")).toContain("unobserved, not dry");
  expect(itemSummary(it, true)).toContain("৩%");
});

test("the rain forecast is a forecast, not an input", () => {
  const it = item({ id: "rain_forecast", kind: "forecast", facts: { total_mm: 41.26, hours_covered: 72 } });
  expect(itemSummary(it, false)).toContain("A forecast, not an observation");
  expect(itemLimits(it, false).join(" ")).toContain("not an input to it");
});

test("rain from the weather-model analysis and unrecorded ages are disclosed", () => {
  const it = item({ id: "rain", freshness: { days_from_gfs_analysis: 4, age_recorded: false }, technical: { used_in_forecast: true } });
  const l = itemLimits(it, false).join(" ");
  expect(l).toContain("4 recent days come from a weather-model analysis");
  expect(l).toContain("was not recorded");
});

test("every id has an English and Bangla title and notes fall back to the code", () => {
  for (const id of ["rain", "river", "satellite", "hazard", "rain_forecast"] as const) {
    expect(ITEM_TITLE[id].en.length).toBeGreaterThan(3);
    expect(ITEM_TITLE[id].bn).toMatch(/[ঀ-৿]/);
  }
  expect(noteText("river_flow_missing", true)).toMatch(/[ঀ-৿]/);
  expect(noteText("something_new", false)).toBe("something_new");
});

test("trust summary and age text", () => {
  expect(trustSummary({ can_forecast: false, reduced_inputs: [], problems: ["x"] }, false)).toContain("cannot be built");
  expect(trustSummary({ can_forecast: true, reduced_inputs: ["river"], problems: [] }, false)).toContain("out of date or missing");
  expect(trustSummary({ can_forecast: true, reduced_inputs: [], problems: [] }, true)).toContain("হালনাগাদ");
  expect(ageText(0, false)).toBe("today");
  expect(ageText(3, true)).toBe("৩ দিন আগে");
  expect(ageText(null, false)).toBe("");
});

test("the trust summary says when it describes today rather than the forecast day", () => {
  expect(trustAsOf("2026-12-16", "2026-12-16", false)).toBeNull();
  expect(trustAsOf("2026-12-16", "2024-08-22", false)).toContain("not on the forecast day");
  expect(trustAsOf("2026-12-16", "2024-08-22", true)).toContain("পূর্বাভাসের দিনের নয়");
});
