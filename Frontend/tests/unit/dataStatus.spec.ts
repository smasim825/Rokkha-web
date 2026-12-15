import { test, expect } from "@playwright/test";
import { chanceSentence, chanceText, dataStatusOf, freshnessText, scopeNote } from "../../src/lib/dataStatus";

test("status: saved beats simulated, nothing loaded means no status, simulated is never 'model'", () => {
  expect(dataStatusOf(null)).toBeNull();
  expect(dataStatusOf({ simulated: true })).toBe("simulated");
  expect(dataStatusOf({ simulated: true, saved: true })).toBe("saved");
  expect(dataStatusOf({ simulated: false, saved: true })).toBe("saved");
  expect(dataStatusOf({ simulated: false })).toBe("model");
});

test("chanceText never invents a number and stops at 'more than 95%'", () => {
  expect(chanceText(null, false)).toBeNull();
  expect(chanceText(undefined, true)).toBeNull();
  expect(chanceText(0.81, false)).toBe("81%");
  expect(chanceText(0.81, true)).toBe("৮১%");
  expect(chanceText(0.99, false)).toBe("more than 95%");
  expect(chanceText(0.99, true)).toBe("৯৫% এর বেশি");
  expect(chanceText(0, false)).toBe("0%"); // a real zero is a number; a missing value is null
});

test("chance sentence says what the number is, in English and Bangla", () => {
  const en = chanceSentence({ chance: "81%", place: "Sylhet district", date: "15 Dec 2026", bn: false });
  expect(en).toContain("81%");
  expect(en).toContain("satellite pass will observe unusual flooding");
  expect(en).not.toMatch(/chance of flooding/i);
  const bn = chanceSentence({ chance: "৮১%", place: "সিলেট জেলায়", date: "১৫ ডিসেম্বর", bn: true });
  expect(bn).toContain("৮১%");
  expect(bn).toContain("স্যাটেলাইটের ছবিতে অস্বাভাবিক বন্যা");
});

test("scope note rules out house/road level, exact onset, guaranteed warning and official status", () => {
  const en = scopeNote(false);
  for (const w of ["house or road", "exact start time", "guarantee of early warning", "not an official warning"]) expect(en).toContain(w);
  const bn = scopeNote(true);
  for (const w of ["বাড়ি বা রাস্তা", "সঠিক শুরুর সময়", "নিশ্চয়তা", "সরকারি সতর্কবার্তাও নয়"]) expect(bn).toContain(w);
});

test("freshness: saved copy shows its real issue date, never a moved time; missing inputs say so", () => {
  const saved = freshnessText({ simulated: true, saved: true, issued_at: "2026-12-15T06:00:00+06:00", saved_issued_at: "2026-07-14T06:00:00+06:00" }, "2026-12-14", false);
  expect(saved).toContain("Saved copy of a simulated scenario");
  expect(saved).toContain("14 Jul 2026");
  expect(saved).not.toContain("15 Dec"); // the moved issue time must not appear
  const live = freshnessText({ simulated: false, issued_at: "2026-12-15T06:00:00+06:00" }, null, false);
  expect(live).toContain("Issued 15 Dec");
  expect(live).toContain("inputs through not available");
  const none = freshnessText({ simulated: false, issued_at: null }, "2026-12-14", false);
  expect(none).toContain("Issued not available");
  expect(freshnessText(null, null, false)).toBe("Loading…");
  expect(freshnessText({ simulated: true, saved: true, saved_issued_at: "2026-07-14T06:00:00+06:00" }, null, true)).toContain("সংরক্ষিত কপি");
});
