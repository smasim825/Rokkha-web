import { test, expect } from "@playwright/test";
import { CLASS_RANK, KIND_LABEL, KIND_ORDER, STRENGTH_LABEL, STRENGTH_RANK, dash, km, metres, mm, num, pct, rainCoverageSentence } from "../../src/lib/spatialText";

test("a missing number is a dash, never zero", () => {
  for (const f of [num, pct, km, metres, mm]) {
    expect(f(null, false)).toBe(dash);
    expect(f(undefined, true)).toBe(dash);
    expect(f(NaN, false)).toBe(dash);
  }
  expect(pct(0, false)).toBe("0 %");     // a real zero is still shown as zero
  expect(km(0, false)).toBe("0 km");
});

test("numbers are formatted in both languages", () => {
  expect(km(12.4, false)).toBe("12 km");
  expect(km(12.4, true)).toBe("১২ কিমি");
  expect(pct(0.266, false)).toBe("27 %");
  expect(pct(0.0188, false, 1)).toBe("1.9 %");
  expect(metres(3.6, true)).toBe("৪ মি");
  expect(mm(1.7, false)).toBe("1.7 mm");
});

test("the rain sentence says the cell covers part of the district, and says so when not built", () => {
  const s = rainCoverageSentence(0.266, 5, false);
  expect(s).toContain("one grid cell");
  expect(s).toContain("27 %");
  expect(s).toContain("5 cells");
  expect(rainCoverageSentence(0.266, 5, true)).toContain("২৭");
  expect(rainCoverageSentence(null, null, false)).toContain("has not been built");
});

test("every evidence kind has a label in both languages, and the physical gauge is never called modelled", () => {
  for (const k of KIND_ORDER) {
    expect(KIND_LABEL[k].en.length).toBeGreaterThan(0);
    expect(KIND_LABEL[k].bn.length).toBeGreaterThan(0);
  }
  expect(KIND_LABEL.physical_gauge.en).not.toMatch(/model/i);
  expect(KIND_LABEL.static_susceptibility.en).toMatch(/static/i);
});

test("strength and class orderings put the best evidence first", () => {
  expect(CLASS_RANK.verified_local).toBeLessThan(CLASS_RANK.verified_catchment);
  expect(CLASS_RANK.verified_catchment).toBeLessThan(CLASS_RANK.not_local);
  expect(STRENGTH_RANK.strong).toBeLessThan(STRENGTH_RANK.weak);
  expect(STRENGTH_LABEL.weak.en).toBe("Weak link");
});
