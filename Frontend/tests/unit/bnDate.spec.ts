import { test, expect } from "@playwright/test";
import { dateText } from "../../src/lib/bnDate";
test("dates read natively in Bangla and stay ISO in English; non-dates are left alone", () => {
  expect(dateText("2026-12-15", true)).toBe("১৫ ডিসেম্বর ২০২৬");
  expect(dateText("2026-01-03", true)).toBe("৩ জানুয়ারি ২০২৬");
  expect(dateText("2026-12-15", false)).toBe("2026-12-15");
  expect(dateText("n/a", true)).toBe("n/a");
});
