"use client";

// Where this district's river, rain and ground evidence comes from and how far it can be trusted.
// Reads GET /geospatial/spatial-evidence/{pcode}. Four blocks, each labelled with what kind of evidence it is:
// modelled river flow (never a gauge), the physical gauge position (unavailable, and why), the one rain cell, and static terrain.
// Static facts are always called static. Nothing here changes a forecast or an alert.

import React, { useCallback, useEffect, useState } from "react";
import { Droplets, Gauge, Mountain, Waves, type LucideIcon } from "lucide-react";
import { getSpatialEvidence, type SpatialEvidence } from "@/services/spatialEvidence";
import { LINK_LABEL, LINK_TONE, linkSentence } from "@/lib/riverLinkText";
import { KIND_LABEL, STRENGTH_LABEL, STRENGTH_MEANING, STRENGTH_TONE, km, metres, mm, num, pct, rainCoverageSentence } from "@/lib/spatialText";
import { ErrorState, Skeleton } from "../rk/States";

interface Props {
  pcode: string;
  bn: boolean;
  /** Smaller headings when it sits inside another panel. */
  compact?: boolean;
}

const chip = "rounded-full px-2 py-0.5 text-[11.5px] font-bold";

function Block({ id, icon: Icon, title, kind, children, testid }: { id: string; icon: LucideIcon; title: string; kind: string; children: React.ReactNode; testid: string }) {
  return (
    <section aria-labelledby={id} data-testid={testid} className="rounded-2xl border border-rk-line bg-white p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h4 id={id} className="flex min-w-0 items-center gap-1.5 text-[15px] font-extrabold text-rk-forest"><Icon className="h-4 w-4 shrink-0 text-rk-brand" aria-hidden="true" />{title}</h4>
        <span className={`${chip} bg-rk-secondary text-rk-forest`}>{kind}</span>
      </div>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div><dt className="font-bold text-rk-forest">{label}</dt><dd className="text-rk-ink">{value}</dd></div>;
}

export function SpatialFacts({ pcode, bn, compact }: Props) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const lang = bn ? "bn" : "en";
  const [res, setRes] = useState<SpatialEvidence | null | undefined>(undefined);

  const load = useCallback(() => {
    setRes(undefined);
    getSpatialEvidence(pcode).then(setRes);
  }, [pcode]);
  useEffect(() => { load(); }, [load]);

  if (res === undefined) return <div aria-busy="true" data-testid="spatial-loading" className="space-y-2"><Skeleton className="h-5 w-40" label={tr("Loading geography", "ভূগোলের তথ্য লোড হচ্ছে")} /><Skeleton className="h-24 w-full" /></div>;
  if (res === null) return <div data-testid="spatial-error"><ErrorState title={tr("The geography evidence could not be loaded.", "ভূগোলের প্রমাণ লোড করা যায়নি।")} onRetry={load} retryLabel={tr("Try again", "আবার চেষ্টা করুন")}>{tr("This is not the same as no evidence.", "এর মানে এই নয় যে প্রমাণ নেই।")}</ErrorState></div>;

  const { river, gauge, rain, terrain } = res;
  const link = river.status === "available" && river.link_class
    ? { pcode, name: res.name, class: river.link_class, direction: river.direction ?? null, reasons: [], site_id: river.river_site?.id ?? null, site_name: river.river_site?.name ?? null, distance_km: river.straight_distance_km ?? null, inside_district: !!river.point_inside_district }
    : null;
  const strength = river.evidence_strength ?? "none";
  const alt = river.better_evidenced_alternative;
  const H = compact ? "text-[14px]" : "text-[16px]";

  return (
    <div className="space-y-2.5" data-testid="spatial-facts">
      <h3 className={`${H} font-extrabold text-rk-forest`}>{tr("Geography behind this district", "এই জেলার ভূগোল-প্রমাণ")}</h3>

      {/* River */}
      <Block id={`rk-sp-r-${pcode}`} icon={Waves} title={tr("River", "নদী")} kind={KIND_LABEL[river.kind][lang]} testid="spatial-river">
        {river.status !== "available" || !link ? (
          <p className="mt-1.5 text-[13.5px] text-rk-muted">{river.reason ?? tr("River-link information is not available.", "নদী-সংযোগের তথ্য পাওয়া যায়নি।")}</p>
        ) : (
          <>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span data-testid="spatial-river-class" className={`${chip} ${LINK_TONE[link.class]}`}>{LINK_LABEL[link.class][lang]}</span>
              {(link.class === "verified_local" || link.class === "verified_catchment") && (
                <span data-testid="spatial-river-strength" title={STRENGTH_MEANING[strength][lang]} className={`${chip} ${STRENGTH_TONE[strength]}`}>{STRENGTH_LABEL[strength][lang]}</span>
              )}
              {(link.class === "verified_local" || link.class === "verified_catchment") && river.expert_review && river.expert_review.length > 0 && <span data-testid="spatial-river-review" className={`${chip} bg-rk-warning-soft text-rk-warning`}>{tr("Awaiting expert review", "বিশেষজ্ঞের পর্যালোচনা বাকি")}</span>}
            </div>
            <p className="mt-1.5 text-[13.5px] text-rk-ink">{linkSentence(link, bn)}</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px] sm:grid-cols-4">
              <Row label={tr("Straight distance", "সরল দূরত্ব")} value={km(river.straight_distance_km, bn)} />
              <Row label={tr("Along the river", "নদী ধরে")} value={km(river.river_path_km, bn)} />
              <Row label={tr("Shared sub-basin", "একই উপ-অববাহিকা")} value={pct(river.subbasin_overlap_share, bn, 1)} />
              <Row label={tr("Direction", "দিক")} value={river.network_relation ? (river.network_relation === "upstream" ? tr("Upstream", "উজানে") : tr("Downstream", "ভাটিতে")) : tr("None", "নেই")} />
            </dl>
            {alt && (
              <p data-testid="spatial-river-alt" className="mt-2 rounded-xl bg-rk-page px-2.5 py-2 text-[12.5px] text-rk-ink">
                <span className="font-bold text-rk-forest">{tr("Advisory only: ", "শুধু পরামর্শ: ")}</span>
                {bn
                  ? `${alt.site_name ?? alt.site_id} এই জেলার সঙ্গে নদী-নেটওয়ার্কে ভালোভাবে যুক্ত (নদী ধরে ${km(alt.river_path_km, bn)}, ${STRENGTH_LABEL[alt.evidence_strength].bn})। পূর্বাভাস এটি ব্যবহার করে না; হাইড্রোলজিস্টের পর্যালোচনা দরকার।`
                  : `${alt.site_name ?? alt.site_id} is better connected to this district by the river network (${km(alt.river_path_km, bn)} along the river, ${STRENGTH_LABEL[alt.evidence_strength].en.toLowerCase()}). The forecast does not use it; a hydrologist should review it.`}
              </p>
            )}
            <p className="mt-2 text-[12px] text-rk-muted">{tr("Modelled river flow (GloFAS), not a gauge reading.", "মডেল-করা নদী-প্রবাহ (গ্লোফাস), গেজ রিডিং নয়।")}</p>
          </>
        )}
      </Block>

      {/* Gauge */}
      <Block id={`rk-sp-g-${pcode}`} icon={Gauge} title={tr("Physical gauge", "প্রকৃত গেজ")} kind={KIND_LABEL.physical_gauge[lang]} testid="spatial-gauge">
        <p className="mt-1.5 text-[13.5px] font-semibold text-rk-ink" data-testid="spatial-gauge-status">{tr("No gauge is linked to this district.", "এই জেলার সঙ্গে কোনো গেজ যুক্ত নেই।")}</p>
        <p className="mt-1 text-[12.5px] text-rk-muted">{bn
          ? `এফএফডব্লিউসির প্রকাশিত তালিকায় স্টেশনের নাম ও পানির স্তর আছে, কিন্তু অবস্থানের স্থানাঙ্ক বা সরকারি আইডি নেই। রক্ষা নাম থেকে অবস্থান অনুমান করে না, তাই কোনো গেজকে জেলার উজানে, ভাটিতে বা ভেতরে বসানো যায়নি।${gauge.named_stations != null ? ` নামে জানা স্টেশন: ${num(gauge.named_stations, true)}টি; স্থানাঙ্কসহ: ${num(gauge.stations_with_coordinates ?? 0, true)}টি।` : ""}`
          : gauge.reason + (gauge.named_stations != null ? ` Stations known by name: ${gauge.named_stations}; with coordinates: ${gauge.stations_with_coordinates ?? 0}.` : "")}</p>
      </Block>

      {/* Rain */}
      <Block id={`rk-sp-p-${pcode}`} icon={Droplets} title={tr("Rain sampling", "বৃষ্টির নমুনা")} kind={KIND_LABEL.spatial_rain[lang]} testid="spatial-rain">
        {rain.status !== "available" ? (
          <p className="mt-1.5 text-[13.5px] text-rk-muted">{tr("The rain-cell coverage has not been built for this district.", "এই জেলার বৃষ্টি-ঘরের তথ্য তৈরি হয়নি।")}</p>
        ) : (
          <>
            <p className="mt-1.5 text-[13.5px] text-rk-ink" data-testid="spatial-rain-coverage">{rainCoverageSentence(rain.point_cell_share_of_area, rain.cells_covering_district, bn)}</p>
            {rain.measured ? (
              <>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px] sm:grid-cols-4" data-testid="spatial-rain-measured">
                  <Row label={tr("Daily match", "দৈনিক মিল")} value={num(rain.measured.correlation_daily, bn, 2)} />
                  <Row label={tr("Daily error", "দৈনিক ভুল")} value={mm(rain.measured.mae_daily_mm, bn)} />
                  <Row label={tr("3-day error", "৩ দিনের ভুল")} value={mm(rain.measured.mae_3day_mm, bn)} />
                  <Row label={tr("Heavy days (50 mm) reached", "ভারী দিন (৫০ মিমি) ধরা")} value={rain.measured.heavy_50 && rain.measured.heavy_50.district_mean_days > 0 ? `${num(rain.measured.heavy_50.point_also_reached, bn)}/${num(rain.measured.heavy_50.district_mean_days, bn)}` : tr("No such day", "এমন দিন ছিল না")} />
                </dl>
                <p className="mt-1.5 text-[12px] text-rk-muted">{tr(`Compared with the average of all the district's cells over one monsoon season (${rain.measured.season[0]} to ${rain.measured.season[1]}). Descriptive only; the forecast input is unchanged.`, "জেলার সব ঘরের গড়ের সঙ্গে এক বর্ষা-মৌসুমের তুলনা। শুধু বর্ণনামূলক; পূর্বাভাসের ইনপুট বদলায়নি।")}</p>
              </>
            ) : <p className="mt-1.5 text-[12.5px] text-rk-muted">{tr("How well the one cell matches the district average has not been measured.", "একটি ঘর জেলার গড়ের সঙ্গে কতটা মেলে তা মাপা হয়নি।")}</p>}
          </>
        )}
      </Block>

      {/* Terrain */}
      <Block id={`rk-sp-t-${pcode}`} icon={Mountain} title={tr("Ground and past flooding", "ভূমি ও অতীতের বন্যা")} kind={KIND_LABEL.static_susceptibility[lang]} testid="spatial-terrain">
        {terrain.status !== "available" || !terrain.elevation_m ? (
          <p className="mt-1.5 text-[13.5px] text-rk-muted" data-testid="spatial-terrain-unavailable">{tr("Ground facts are not available for this district.", "এই জেলার ভূমির তথ্য পাওয়া যায়নি।")}</p>
        ) : (
          <>
            <p className="mt-1.5 text-[13px] font-semibold text-rk-clay-text" data-testid="spatial-terrain-static">{tr("Static geography. It shows where flooding is more likely over the years, not whether it is flooding today.", "স্থির ভূগোল। এটি বছরের পর বছর কোথায় বন্যার সম্ভাবনা বেশি তা দেখায়, আজ বন্যা হচ্ছে কি না তা নয়।")}</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px] sm:grid-cols-4">
              <Row label={tr("Typical height", "সাধারণ উচ্চতা")} value={metres(terrain.elevation_m.median, bn)} />
              <Row label={tr("Land at or below 5 m", "৫ মিটার বা নিচু জমি")} value={pct(terrain.share_at_or_below_m?.["5"], bn)} />
              <Row label={tr("Median distance to a river", "নদী থেকে মধ্য দূরত্ব")} value={km(terrain.river_distance_km?.median_any_reach, bn)} />
              <Row label={tr("Lower than surroundings by 2 m+", "আশপাশের চেয়ে ২ মি+ নিচু")} value={pct(terrain.relative_to_5km_surroundings_m?.share_2m_or_more_below, bn)} />
              <Row label={tr("Seen flooded in past satellite analyses", "অতীতের স্যাটেলাইট বিশ্লেষণে বন্যা দেখা")} value={terrain.observed_flooding?.share_of_observed_land_ever_flooded == null ? tr("Not enough coverage", "যথেষ্ট কভারেজ নেই") : pct(terrain.observed_flooding.share_of_observed_land_ever_flooded, bn)} />
              <Row label={tr("In the 10-year flood zone (model)", "১০ বছরের বন্যা-অঞ্চলে (মডেল)")} value={pct(terrain.modelled_hazard?.["10yr_any_depth"], bn)} />
              <Row label={tr("In the 100-year flood zone (model)", "১০০ বছরের বন্যা-অঞ্চলে (মডেল)")} value={pct(terrain.modelled_hazard?.["100yr_any_depth"], bn)} />
              <Row label={tr("Permanent water", "স্থায়ী পানি")} value={pct(terrain.permanent_water_share, bn, 1)} />
            </dl>
            <p className="mt-1.5 text-[12px] text-rk-muted">{tr("Height comes from a 90 m surface model with an error of several metres. A place never seen by a satellite analysis is unknown, not dry.", "উচ্চতা ৯০ মিটারের সারফেস মডেল থেকে, যার ভুল কয়েক মিটার। যে জায়গা কোনো স্যাটেলাইট বিশ্লেষণে দেখা যায়নি তা অজানা, শুকনো নয়।")}</p>
          </>
        )}
      </Block>
    </div>
  );
}
