import { test, expect } from "@playwright/test";
import { ACTIONS, HEADLINE, MEANING, safetyResult } from "../../src/lib/safetyResult";
import type { DistrictEvidence, EvidenceItem } from "../../src/services/evidence";

// Synthetic evidence records, built only for these rules (not data about any real district).
const sat = (over: Partial<EvidenceItem> = {}): EvidenceItem => ({
  id: "satellite", kind: "observed", title: "Satellite", source: "s", status: "available", observed_at: "2026-06-10T00:00:00Z", describes: null, relevance: "district-wide",
  freshness: { age_days_at_target: 2 }, facts: { counted_as_flooded: false, flooded_share: 0.01 }, limitations: [], technical: {}, ...over,
});
const ev = (o: { level?: "none" | "watch" | "alert" | null; fstatus?: DistrictEvidence["forecast"]["status"]; astatus?: DistrictEvidence["alert"]["status"]; season?: boolean; expired?: boolean; can?: boolean; problems?: string[]; reduced?: string[]; notes?: string[]; satellite?: EvidenceItem | null }): DistrictEvidence => ({
  district: { pcode: "BDX", name: "Test", division: "D", forecast_supported: true },
  target_date: "2026-06-12", generated_at: "2026-06-12T00:00:00Z",
  forecast: { status: o.fstatus ?? "available", target_date: "2026-06-12", prediction_id: "p", level: o.level === undefined ? "none" : o.level, probability: 0.05, reason: null, message: null, official: false, input_quality: { rain: { last_day: null, days_filled_from_gfs: 0 }, river: { last_day: null, days_behind: 0 }, satellite: { last_pass_day: null, days_since_last_pass: 2 }, notes: o.notes ?? [] } },
  alert: { status: o.astatus ?? "none", alert_id: null, level: null, lifecycle: null, day: { in_tested_season: o.season ?? true, expired: o.expired ?? false, reasons: [] }, history: [], message: null },
  evidence: o.satellite === null ? [] : [o.satellite ?? sat()], missing: [],
  data_trust: { readiness: { target_date: "2026-06-12", can_forecast: o.can ?? true, summary: "", problems: o.problems ?? [], reduced_inputs: o.reduced ?? [] }, sources: [] },
  source: "x",
});

test("an active alert is danger or get ready, with the forecast as its basis", () => {
  expect(safetyResult(ev({ level: "alert", astatus: "active" })).kind).toBe("danger");
  expect(safetyResult(ev({ level: "watch", astatus: "active" })).kind).toBe("get_ready");
});

test("a low forecast with complete, recent data is 'no significant risk', never 'safe'", () => {
  const r = safetyResult(ev({}));
  expect(r.kind).toBe("no_significant_risk");
  expect(HEADLINE.no_significant_risk.en).not.toMatch(/\bsafe\b/i);
  expect(MEANING.no_significant_risk.en).toContain("does not mean the place is verified safe");
});

test("missing or old data turns a low forecast into 'uncertain', and no forecast into 'cannot say'", () => {
  expect(safetyResult(ev({ can: false, problems: ["rain old"] })).kind).toBe("uncertain");
  expect(safetyResult(ev({ reduced: ["river"] })).kind).toBe("uncertain");
  expect(safetyResult(ev({ notes: ["river_flow_missing"] })).kind).toBe("uncertain");
  expect(safetyResult(ev({ satellite: null })).kind).toBe("uncertain");
  expect(safetyResult(ev({ satellite: sat({ status: "stale" }) })).kind).toBe("uncertain");
  const none = safetyResult(ev({ fstatus: "unavailable", level: null }));
  expect(none.kind).toBe("cannot_say");
  expect(none.doubts).toContain("no_forecast");
  expect(safetyResult(ev({ fstatus: "inputs_missing", level: null })).doubts).toContain("inputs_missing");
});

test("out of season or a finished day is never reassuring", () => {
  expect(safetyResult(ev({ season: false })).kind).toBe("cannot_say");
  expect(safetyResult(ev({ expired: true })).kind).toBe("cannot_say");
});

test("a withheld or expired alert is shown as not current, not as active", () => {
  expect(safetyResult(ev({ level: "alert", astatus: "withheld", season: false })).kind).toBe("forecast_not_current");
  expect(safetyResult(ev({ level: "watch", astatus: "expired", expired: true })).kind).toBe("forecast_not_current");
});

test("a satellite pass that saw flood water is shown even when the forecast is low", () => {
  const r = safetyResult(ev({ satellite: sat({ facts: { counted_as_flooded: true, flooded_share: 0.4 } }) }));
  expect(r.kind).toBe("observed_flooding");
  expect(r.satellite?.seen).toBe(true);
  expect(r.basis).toContain("satellite");
  // an old pass is not reported as a current observation
  expect(safetyResult(ev({ satellite: sat({ status: "stale", facts: { counted_as_flooded: true } }) })).kind).not.toBe("observed_flooding");
});

test("every result has a headline, a meaning that says what it is not, and an action, in both languages", () => {
  for (const k of Object.keys(HEADLINE) as (keyof typeof HEADLINE)[]) {
    expect(HEADLINE[k].en && HEADLINE[k].bn && MEANING[k].en && MEANING[k].bn).toBeTruthy();
    expect(ACTIONS[k].length).toBeGreaterThan(0);
    for (const a of ACTIONS[k]) expect(a.en && a.bn).toBeTruthy();
  }
  for (const k of ["no_significant_risk", "uncertain", "cannot_say"] as const) expect(MEANING[k].en).toMatch(/not|Low is not/i);
});
