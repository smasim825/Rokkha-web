import { test, expect } from "@playwright/test";
import { CHANCE_RAMP, LEVELS, THRESHOLDS, chanceColor, levelFromAlert, levelFromChance } from "../../src/lib/levels";
import { distKm, etaMin, kmText, minText } from "../../src/lib/geo";

test("three levels follow the model's cut-offs and low risk is never 'safe'", () => {
  expect(levelFromChance(null)).toBe("no_data");
  expect(levelFromChance(0.05)).toBe("low");
  expect(levelFromChance(THRESHOLDS.watch)).toBe("get_ready");
  expect(levelFromChance(THRESHOLDS.alert - 0.001)).toBe("get_ready");
  expect(levelFromChance(THRESHOLDS.alert)).toBe("danger");
  expect(levelFromAlert("none")).toBe("low");
  expect(levelFromAlert("watch")).toBe("get_ready");
  expect(levelFromAlert("alert")).toBe("danger");
  expect(levelFromAlert(null)).toBe("no_data");
  expect(JSON.stringify(LEVELS).toLowerCase()).not.toContain("safe");
});

test("the map colour blends smoothly between the level colours", () => {
  expect(chanceColor(null)).toBe(LEVELS.no_data.color);
  expect(chanceColor(THRESHOLDS.watch).toLowerCase()).toBe(LEVELS.get_ready.color.toLowerCase());
  expect(chanceColor(THRESHOLDS.alert).toLowerCase()).toBe(LEVELS.danger.color.toLowerCase());
  // Half way between two stops is neither end colour.
  const mid = chanceColor((THRESHOLDS.watch + THRESHOLDS.alert) / 2);
  expect(mid).not.toBe(LEVELS.get_ready.color);
  expect(mid).not.toBe(LEVELS.danger.color);
  expect(CHANCE_RAMP.map(([x]) => x)).toEqual([...CHANCE_RAMP.map(([x]) => x)].sort((a, b) => a - b));
});

test("distance, travel time and their words come from one place", () => {
  expect(distKm([90.4, 23.8], [90.4, 23.8])).toBe(0);
  expect(distKm([90, 23], [91, 23])).toBeCloseTo(102.4, 0);
  expect(kmText(3.21, false)).toBe("3.2 km");
  expect(kmText(12.6, true)).toBe("১৩ কিমি");
  expect(minText(etaMin(5), false)).toBe("26 min");
  expect(minText(65, false)).toBe("1 h 5 min");
});
