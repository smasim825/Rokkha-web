import { test, expect } from "@playwright/test";
import { monthlyClimate, type DailyValue } from "../../src/lib/climate";

const days = (year: number, month: number, count: number, mm: number): DailyValue[] =>
  Array.from({ length: count }, (_, i) => ({ date: `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}T00:00:00Z`, precipitation_mm: mm, missing: false }));

test("a month with no stored data has no average (null), never zero", () => {
  const out = monthlyClimate([...days(2024, 7, 31, 10)], 2026);
  expect(out.months[0].mean).toBeNull(); // Jan
  expect(out.months[6].mean).toBe(310); // Jul 31 days x 10 mm
});

test("a partial month is not shown as a low total", () => {
  const out = monthlyClimate([...days(2024, 7, 31, 10), ...days(2025, 7, 9, 10)], 2026); // July 2025 has only 9 days
  expect(out.months[6].mean).toBe(310);
  expect(out.months[6].years).toBe(1);
});

test("this year's month appears only when complete, and does not enter the past average", () => {
  const out = monthlyClimate([...days(2024, 6, 30, 5), ...days(2026, 6, 30, 20), ...days(2026, 12, 9, 1)], 2026);
  expect(out.months[5].mean).toBe(150);
  expect(out.months[5].current).toBe(600);
  expect(out.months[11].current).toBeNull(); // December 2026 is partial
  expect(out.months[11].mean).toBeNull();
});

test("missing days are not counted as zero rain", () => {
  const v = days(2024, 7, 31, 10);
  v[3] = { ...v[3], precipitation_mm: null, missing: true };
  const out = monthlyClimate(v, 2026);
  expect(out.months[6].mean).toBeNull(); // 30 of 31 days: incomplete, so no total
});
