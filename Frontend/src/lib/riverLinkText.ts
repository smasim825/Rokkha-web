/**
 * What a district's river link means, in plain words (English and Bangla). Pure, so it can be tested.
 * Rules: a link that is not verified local is never described as "the district's river"; the distance is always shown;
 * an unknown link says it is unknown.
 */

import type { RiverLink, RiverLinkClass } from "@/services/riverLinks";
import { toBnNum } from "./translations";

type Pair = { en: string; bn: string };

export const LINK_LABEL: Record<RiverLinkClass, Pair> = {
  verified_local: { en: "Local river", bn: "স্থানীয় নদী" },
  verified_catchment: { en: "Same river system", bn: "একই নদী-ব্যবস্থা" },
  nearby_unverified: { en: "Nearby, unverified", bn: "কাছে, যাচাই হয়নি" },
  not_local: { en: "No verified local river", bn: "যাচাই-করা স্থানীয় নদী নেই" },
  unavailable: { en: "Not available", bn: "পাওয়া যায়নি" },
};

/** Tone: only the two verified classes are positive; the rest read as caution, never as an error. */
export const LINK_TONE: Record<RiverLinkClass, string> = {
  verified_local: "bg-rk-success-soft text-rk-success",
  verified_catchment: "bg-rk-secondary text-rk-forest",
  nearby_unverified: "bg-rk-warning-soft text-rk-warning",
  not_local: "bg-rk-warning-soft text-rk-warning",
  unavailable: "bg-rk-secondary text-rk-muted",
};

const km = (v: number, bn: boolean) => (bn ? `${toBnNum(String(Math.round(v)))} কিমি` : `${Math.round(v)} km`);

/** Is this river-flow figure a reading of this district's own river? Only for verified_local. */
export const isLocal = (link: RiverLink | null | undefined) => link?.class === "verified_local";
export const riverLinkIsLocal = isLocal;

/** The row label: regional wording unless the river is verified local. */
export function rowLabel(link: RiverLink | null | undefined, bn: boolean): string {
  return isLocal(link)
    ? bn ? "নদী-প্রবাহ বনাম ৩০ দিনের গড়" : "River flow vs its 30-day average"
    : bn ? "আঞ্চলিক নদী-প্রবাহ বনাম ৩০ দিনের গড়" : "Regional river flow vs its 30-day average";
}

/** One or two sentences for under the river row. */
export function linkSentence(link: RiverLink | null | undefined, bn: boolean): string {
  if (!link || link.class === "unavailable" || link.distance_km == null) {
    return bn ? "এই জেলার নদী-সংযোগের তথ্য পাওয়া যায়নি, তাই এই মান স্থানীয় নদীর বলে ধরা যাবে না।" : "River-link information is not available for this district, so this value cannot be treated as local.";
  }
  const d = km(link.distance_km, bn);
  const site = link.site_name ?? link.site_id ?? "";
  switch (link.class) {
    case "verified_local":
      return bn ? `মডেলের নদী-বিন্দু (${site}) এই জেলার ভেতরে, এবং জেলার ওপর দিয়ে যাওয়া একটি নদীর সঙ্গে মেলে। এটি মডেলের হিসাব, গেজ রিডিং নয়।` : `The model's river point (${site}) is inside this district, on a river that crosses it. It is a model estimate, not a gauge reading.`;
    case "verified_catchment":
      return link.direction === "upstream"
        ? bn ? `নদী-ব্যবস্থার মাধ্যমে যুক্ত: ${site} (${d} দূরে) থেকে পানি এই জেলার দিকে বয়ে আসে। এটি আঞ্চলিক প্রেক্ষাপট, স্থানীয় মাপ নয়।` : `Linked through the river network: water at ${site} (${d} away) flows on towards this district. Regional context, not a local measurement.`
        : bn ? `নদী-ব্যবস্থার মাধ্যমে যুক্ত: এই জেলার নদীর পানি ${site} (${d} দূরে) পেরিয়ে বয়ে যায়। এটি আঞ্চলিক প্রেক্ষাপট, স্থানীয় মাপ নয়।` : `Linked through the river network: water from this district flows on past ${site} (${d} away). Regional context, not a local measurement.`;
    case "nearby_unverified":
      return bn ? `কাছের নদী-বিন্দু ${site} (${d} দূরে) জেলার সঙ্গে যুক্ত বলে প্রমাণিত নয়। এটি স্থানীয় নদীর মাপ বলে ধরবেন না।` : `The nearby river point ${site} (${d} away) is not shown to be connected to this district. Do not read it as the local river.`;
    default:
      return bn ? `যাচাই-করা স্থানীয় নদী-সংযোগ নেই। মডেলের সবচেয়ে কাছের বিন্দু ${site}, ${d} দূরে; এটি এই জেলার স্থানীয় নদীর মাপ নয়।` : `No verified local river link available. The nearest model point is ${site}, ${d} away; it is not a measurement of this district's local rivers.`;
  }
}
