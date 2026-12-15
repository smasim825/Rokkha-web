import { test, expect } from "@playwright/test";
import { countView, realFirst, realScope } from "../../src/lib/opsCounts";

test("a real viewer sees the real number, demo apart; the demo moderator sees the demo world", () => {
  expect(countView({ real: 3, demo: 40 })).toEqual({ main: 3, demoExtra: 40 });
  expect(countView({ real: 0, demo: 40 })).toEqual({ main: 0, demoExtra: 40 }); // zero real is shown as zero, never as 40
  expect(countView({ real: 3, demo: 40 }, true)).toEqual({ main: 40, demoExtra: 0 });
  expect(countView(undefined)).toEqual({ main: 0, demoExtra: 0 });
});

test("scope keeps real items for real viewers, everything for the demo moderator, and puts real first", () => {
  const items = [{ id: "d1", demo: true }, { id: "r1", demo: false }, { id: "d2", demo: true }, { id: "r2" }];
  expect(realScope(items).map((i) => i.id)).toEqual(["r1", "r2"]);
  expect(realScope(items, true)).toHaveLength(4);
  expect(realFirst(items).map((i) => i.id)).toEqual(["r1", "r2", "d1", "d2"]);
});
