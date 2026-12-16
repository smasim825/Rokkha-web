import { test, expect } from "@playwright/test";
import { LINK_LABEL, isLocal, linkSentence, rowLabel } from "../../src/lib/riverLinkText";
import type { RiverLink, RiverLinkClass } from "../../src/services/riverLinks";

const link = (cls: RiverLinkClass, over: Partial<RiverLink> = {}): RiverLink => ({
  pcode: "BD2075", name: "Noakhali", class: cls, direction: null, reasons: ["r"], site_id: "feni-area-river", site_name: "Feni area river", distance_km: 190.6, inside_district: false, ...over,
});

test("only a verified local river is treated as local; everything else is regional wording", () => {
  expect(isLocal(link("verified_local"))).toBe(true);
  for (const c of ["verified_catchment", "nearby_unverified", "not_local", "unavailable"] as const) expect(isLocal(link(c))).toBe(false);
  expect(isLocal(null)).toBe(false);
  expect(rowLabel(link("verified_local"), false)).toBe("River flow vs its 30-day average");
  expect(rowLabel(link("not_local"), false)).toContain("Regional");
  expect(rowLabel(undefined, true)).toContain("আঞ্চলিক");
});

test("a distant point says there is no verified local link, with its distance, in both languages", () => {
  const s = linkSentence(link("not_local"), false);
  expect(s).toContain("No verified local river link available.");
  expect(s).toContain("191 km");
  expect(s).toContain("not a measurement of this district's local rivers");
  const b = linkSentence(link("not_local"), true);
  expect(b).toContain("যাচাই-করা স্থানীয় নদী-সংযোগ নেই");
  expect(b).toContain("১৯১ কিমি");
});

test("a catchment link names its direction and never claims to be a local reading", () => {
  const up = linkSentence(link("verified_catchment", { direction: "upstream", distance_km: 59.3, site_name: "Padma near Goalundo" }), false);
  expect(up).toContain("flows on towards this district");
  expect(up).toContain("not a local measurement");
  expect(linkSentence(link("verified_catchment", { direction: "downstream" }), false)).toContain("flows on past");
});

test("an unverified nearby point is not called the local river", () => {
  expect(linkSentence(link("nearby_unverified", { distance_km: 9.9 }), false)).toContain("Do not read it as the local river");
});

test("a missing link is said to be unavailable, never assumed local", () => {
  expect(linkSentence(null, false)).toContain("not available");
  expect(linkSentence(link("unavailable", { distance_km: null }), true)).toContain("পাওয়া যায়নি");
});

test("every class has an English and a Bangla label", () => {
  for (const c of Object.keys(LINK_LABEL)) { expect(LINK_LABEL[c as RiverLinkClass].en).toBeTruthy(); expect(LINK_LABEL[c as RiverLinkClass].bn).toBeTruthy(); }
});
