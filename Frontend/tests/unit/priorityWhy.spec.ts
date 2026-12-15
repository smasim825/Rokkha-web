import { test, expect } from "@playwright/test";
import { priorityWhy, waitText } from "../../src/lib/priorityWhy";

test("reason codes become plain sentences; unknown codes are dropped, never invented", () => {
  expect(priorityWhy(["serious_injury", "waited_3h"], false)).toEqual(["Serious injury reported", "Waiting 3 hours or more"]);
  expect(priorityWhy(["nonsense"], false)).toEqual([]);
  expect(priorityWhy(undefined, true)).toEqual([]);
  expect(priorityWhy(["water_rising"], true)[0]).toContain("পানি");
});

test("waiting time is exact, and absent when the server gave none", () => {
  expect(waitText(0, false)).toBe("Just received");
  expect(waitText(45, false)).toBe("Waiting 45 min");
  expect(waitText(130, false)).toBe("Waiting 2 h 10 min");
  expect(waitText(120, false)).toBe("Waiting 2 h");
  expect(waitText(null, false)).toBeNull();
  expect(waitText(-5, false)).toBeNull();
  expect(waitText(65, true)).toBe("১ ঘণ্টা ৫ মিনিট ধরে অপেক্ষায়");
});

import { missingInfo } from "../../src/lib/priorityWhy";
test("missing information is listed, never guessed; demo groups are not asked for a wait time", () => {
  expect(missingInfo({ approximate: true, area_pcode: null, waiting_min: null, priority_why: [] }, false)).toEqual([
    "Location is approximate, not exact", "Area is unknown", "Waiting time is not known", "No reason for the priority was sent",
  ]);
  expect(missingInfo({ approximate: false, area_pcode: "BD1", waiting_min: 5, priority_why: ["water_rising"] }, false)).toEqual([]);
  expect(missingInfo({ area_pcode: "BD1", demo: true }, true)).toEqual([]);
});
