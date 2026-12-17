"use client";

import { useEffect, useState } from "react";
import { findNearestAssets } from "@/services/api";

type Result = NonNullable<Awaited<ReturnType<typeof findNearestAssets>>>;

const TYPE: Record<string, { en: string; bn: string }> = {
  flood_shelter: { en: "Shelter", bn: "আশ্রয়কেন্দ্র" },
  hospital: { en: "Hospital", bn: "হাসপাতাল" },
  clinic: { en: "Clinic", bn: "ক্লিনিক" },
};

/** Places the backend really holds near a checked point. No status, capacity or route: there is no source for those. */
export function MappedPlacesNear({ lat, lng, bn }: { lat: number; lng: number; bn: boolean }) {
  const [state, setState] = useState<Result | null | "loading">("loading");
  useEffect(() => {
    let alive = true;
    setState("loading");
    findNearestAssets(lng, lat).then((r) => alive && setState(r));
    return () => {
      alive = false;
    };
  }, [lat, lng]);
  const tr = (en: string, b: string) => (bn ? b : en);
  const places = Array.isArray(state) ? state.filter((r) => r.asset.asset_type in TYPE).slice(0, 5) : [];
  return (
    <div data-testid="mapped-places" className="mt-3 rounded-xl border border-rk-line bg-rk-surface p-3 text-[13px] text-rk-ink">
      <h4 className="font-bold text-rk-forest">{tr("Mapped shelters and clinics nearby", "কাছের মানচিত্রভুক্ত আশ্রয়কেন্দ্র ও ক্লিনিক")}</h4>
      {state === "loading" ? (
        <p className="mt-1 text-rk-muted" role="status">{tr("Loading…", "আনা হচ্ছে…")}</p>
      ) : state === null ? (
        <p className="mt-1">{tr("Place information could not be loaded right now.", "এখন স্থানের তথ্য আনা যাচ্ছে না।")}</p>
      ) : places.length === 0 ? (
        <p className="mt-1">{tr("No mapped shelter or clinic within 25 km in Rokkha's data.", "রক্ষার তথ্যে ২৫ কিমির মধ্যে কোনো আশ্রয়কেন্দ্র বা ক্লিনিক নেই।")}</p>
      ) : (
        <>
          <ul className="mt-1 divide-y divide-rk-line">
            {places.map((r) => (
              <li key={r.asset.id} className="flex items-baseline justify-between gap-2 py-1.5">
                <span className="min-w-0">
                  <span className="font-semibold text-rk-forest">{r.asset.name}</span>
                  <span className="ml-1.5 text-rk-muted">{TYPE[r.asset.asset_type][bn ? "bn" : "en"]}</span>
                </span>
                <span className="shrink-0 font-mono">
                  {r.distance_kilometers.toLocaleString(bn ? "bn-BD" : "en-GB", { maximumFractionDigits: 1 })} {tr("km", "কিমি")}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-rk-muted">
            {tr(
              "From OpenStreetMap, not checked on the ground. Straight-line distance. Rokkha does not know if a place is open or if the road is passable.",
              "ওপেনস্ট্রিটম্যাপ থেকে, সরেজমিনে যাচাই করা হয়নি। সোজা রেখায় দূরত্ব। জায়গাটি খোলা কি না বা রাস্তা চলাচলযোগ্য কি না রক্ষা জানে না।"
            )}
          </p>
        </>
      )}
      <p className="mt-2">
        {tr("Ask before you travel: ", "রওনা দেওয়ার আগে জেনে নিন: ")}
        <a href="tel:1090" className="font-semibold text-rk-brand-strong underline">{tr("1090 flood information", "১০৯০ বন্যার তথ্য")}</a>
        {" · "}
        <a href="tel:999" className="font-semibold text-rk-danger underline">{tr("999 in danger", "৯৯৯ বিপদে")}</a>
      </p>
    </div>
  );
}
