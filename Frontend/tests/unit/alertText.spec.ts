import { test, expect } from "@playwright/test";
import { CAVEAT, NOT_OFFICIAL, NOT_PUBLISHED_SEASON, dayState, eventSentence, isStale, reasonText } from "../../src/lib/alertText";
import type { AlertEvent, StoredAlertList } from "../../src/services/alerts";

const base = (over: Partial<StoredAlertList> = {}): StoredAlertList => ({
  target_date: "2024-08-22", model_version: "m", issued_at: "2024-08-22T02:00:00Z", data_through: "2024-08-21",
  day: { in_tested_season: true, expired: false, reasons: [], valid_from: "", valid_until: "" },
  count: 1, publishable_count: 1, validated_months: [4, 5, 6, 7, 8, 9, 10, 11], alerts: [], districts_predicted: 56, ...over,
});

test("the exact safety sentences, in both languages", () => {
  expect(NOT_OFFICIAL.en).toBe("Rokkha model signal — not an official government warning.");
  expect(NOT_PUBLISHED_SEASON.en).toBe("Not published: outside the model's tested season.");
  expect(NOT_OFFICIAL.bn).toContain("সরকারি সতর্কতা নয়");
  expect(NOT_PUBLISHED_SEASON.bn).toContain("প্রকাশিত নয়");
});

test("out of season beats everything: nothing for that day is published", () => {
  const winter = base({ count: 3, day: { in_tested_season: false, expired: false, reasons: ["outside_tested_season"], valid_from: "", valid_until: "" } });
  expect(dayState(winter).kind).toBe("withheld_day");
  expect(dayState(base({ day: { in_tested_season: false, expired: true, reasons: [], valid_from: "", valid_until: "" } })).kind).toBe("withheld_day");
});

test("a finished in-season day is a record, a quiet day says no alerts, otherwise alerts", () => {
  expect(dayState(base({ day: { in_tested_season: true, expired: true, reasons: ["expired"], valid_from: "", valid_until: "" } })).kind).toBe("past_day");
  expect(dayState(base({ count: 0 })).kind).toBe("no_alerts");
  expect(dayState(base()).kind).toBe("alerts");
});

test("a reason code is translated, and an unknown code is shown rather than dropped", () => {
  expect(reasonText("outside_tested_season", false)).toBe(NOT_PUBLISHED_SEASON.en);
  expect(reasonText("expired", true)).toContain("শেষ");
  expect(reasonText("something_new", false)).toBe("something_new");
  expect(Object.keys(CAVEAT)).toContain("recent_rain_from_gfs_analysis");
});

test("history sentences use real levels in both languages", () => {
  const e: AlertEvent = { alert_id: "BD1|2024-08-22", pcode: "BD1", name: "Feni", target_date: "2024-08-22", change: "escalated", from_level: "watch", to_level: "alert", probability: 0.6, model_version: "m", at: "2024-08-22T02:00:00Z" };
  expect(eventSentence(e, false)).toBe("Feni rose from Get ready to Danger.");
  expect(eventSentence(e, true)).toContain("বিপদ");
  expect(eventSentence({ ...e, change: "resolved", from_level: "alert", to_level: "none" }, false)).toBe("Feni is no longer at Danger.");
});

test("stale only for a day that is not over and was issued more than a day ago", () => {
  const now = Date.parse("2024-08-22T10:00:00Z");
  expect(isStale(base({ issued_at: "2024-08-20T10:00:00Z" }), now)).toBe(true);
  expect(isStale(base({ issued_at: "2024-08-22T02:00:00Z" }), now)).toBe(false);
  expect(isStale(base({ issued_at: "2024-08-20T10:00:00Z", day: { in_tested_season: true, expired: true, reasons: [], valid_from: "", valid_until: "" } }), now)).toBe(false);
  expect(isStale(base({ issued_at: null }), now)).toBe(false);
});
