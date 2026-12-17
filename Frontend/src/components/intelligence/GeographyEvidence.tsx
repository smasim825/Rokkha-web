"use client";

// Geography: for every district, how well its river, rain and ground evidence is tied to the place.
// Reads GET /geospatial/spatial-evidence (all 64 districts). Descriptive: nothing here changes a forecast, an alert or a model input.

import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { getSpatialOverview, type SpatialOverview, type SpatialRow } from "@/services/spatialEvidence";
import type { RiverLinkClass } from "@/services/riverLinks";
import { LINK_LABEL, LINK_TONE } from "@/lib/riverLinkText";
import { CLASS_RANK, KIND_LABEL, KIND_MEANING, KIND_ORDER, STRENGTH_LABEL, STRENGTH_MEANING, STRENGTH_RANK, STRENGTH_TONE, km, metres, num, pct } from "@/lib/spatialText";
import { SpatialFacts } from "../evidence/SpatialFacts";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";

type T = (en: string, bn: string) => string;
type SortKey = "name" | "river" | "path" | "rain" | "height" | "flooded";

const CLASSES: RiverLinkClass[] = ["verified_local", "verified_catchment", "nearby_unverified", "not_local", "unavailable"];

export function GeographyEvidence({ tr, bn }: { tr: T; bn: boolean }) {
  const lang = bn ? "bn" : "en";
  const [ov, setOv] = useState<SpatialOverview | null | undefined>(undefined);
  const [cls, setCls] = useState<RiverLinkClass | "all">("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("river");
  const [open, setOpen] = useState<string | null>(null);

  const load = () => { setOv(undefined); getSpatialOverview().then(setOv); };
  useEffect(load, []);

  const rows = useMemo(() => {
    if (!ov) return [];
    const needle = q.trim().toLowerCase();
    const cmpNum = (a: number | null, b: number | null, dir = 1) => (a == null ? 1 : b == null ? -1 : (a - b) * dir); // missing always last
    const list = ov.districts.filter((r) => (cls === "all" || r.link_class === cls) && (!needle || r.name.toLowerCase().includes(needle) || (r.division ?? "").toLowerCase().includes(needle)));
    const by: Record<SortKey, (a: SpatialRow, b: SpatialRow) => number> = {
      name: (a, b) => a.name.localeCompare(b.name),
      river: (a, b) => (CLASS_RANK[a.link_class ?? "unavailable"] - CLASS_RANK[b.link_class ?? "unavailable"]) || (STRENGTH_RANK[a.evidence_strength ?? "none"] - STRENGTH_RANK[b.evidence_strength ?? "none"]) || a.name.localeCompare(b.name),
      path: (a, b) => cmpNum(a.river_path_km, b.river_path_km),
      rain: (a, b) => cmpNum(a.rain_point_cell_share, b.rain_point_cell_share),
      height: (a, b) => cmpNum(a.elevation_median_m, b.elevation_median_m),
      flooded: (a, b) => cmpNum(a.ever_flooded_share, b.ever_flooded_share, -1),
    };
    return [...list].sort(by[sort]);
  }, [ov, cls, q, sort]);

  if (ov === undefined) return <div className="mt-8 space-y-3" aria-busy="true" data-testid="geo-loading"><Skeleton className="h-7 w-64" label={tr("Loading geography", "ভূগোলের তথ্য লোড হচ্ছে")} /><Skeleton className="h-40 w-full" /></div>;
  if (ov === null) return <div className="mt-8" data-testid="geo-error"><ErrorState title={tr("The geography evidence could not be loaded.", "ভূগোলের প্রমাণ লোড করা যায়নি।")} onRetry={load} retryLabel={tr("Try again", "আবার চেষ্টা করুন")}>{tr("This is not the same as no evidence.", "এর মানে এই নয় যে প্রমাণ নেই।")}</ErrorState></div>;

  const river = ov.river;
  const rain = ov.rain;
  const terrain = ov.terrain;
  const missed = rain?.overall ? Math.round((1 - rain.overall.pooled_heavy_50.share) * 100) : 0;
  const counts = river?.counts_current ?? {};
  const strength = river?.strength_counts ?? {};
  const SORTS: { id: SortKey; en: string; bn: string }[] = [
    { id: "river", en: "River evidence, best first", bn: "নদীর প্রমাণ, ভালো আগে" },
    { id: "name", en: "Name", bn: "নাম" },
    { id: "path", en: "Distance along the river", bn: "নদী ধরে দূরত্ব" },
    { id: "rain", en: "Rain cell coverage", bn: "বৃষ্টি-ঘরের কভারেজ" },
    { id: "height", en: "Height, lowest first", bn: "উচ্চতা, নিচু আগে" },
    { id: "flooded", en: "Past flooding, most first", bn: "অতীতের বন্যা, বেশি আগে" },
  ];
  const sel = "min-h-[44px] rounded-xl border border-rk-line bg-white px-3 text-[14px] text-rk-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand";

  return (
    <div data-testid="geography" className="mt-8 space-y-8">
      <p className="max-w-3xl text-[14.5px] text-rk-ink">
        {tr(
          "Rokkha's river, rain and ground numbers are only as good as their tie to the place. This page shows, for each district, which river point it is linked to and how strongly, how much of the district the rain cell covers, and the ground facts that do not change from day to day. It explains the evidence. It does not change a forecast or an alert.",
          "রক্ষার নদী, বৃষ্টি ও ভূমির সংখ্যা জায়গার সঙ্গে কতটা বাঁধা তার ওপর নির্ভর করে। এই পাতা প্রতিটি জেলার জন্য দেখায় কোন নদী-বিন্দুর সঙ্গে সেটি কতটা জোরালোভাবে যুক্ত, বৃষ্টির ঘর জেলার কতটা ঢাকে, এবং দিনে দিনে না-বদলানো ভূমির তথ্য। এটি প্রমাণ ব্যাখ্যা করে; পূর্বাভাস বা সতর্কতা বদলায় না।",
        )}
      </p>

      {/* What each kind of evidence is */}
      <section aria-labelledby="geo-kinds" data-testid="geo-kinds">
        <h3 id="geo-kinds" className="text-[17px] font-extrabold text-rk-forest">{tr("Kinds of evidence, never mixed", "প্রমাণের ধরন, কখনো মেশানো হয় না")}</h3>
        <dl className="mt-3 grid gap-2 sm:grid-cols-2">
          {KIND_ORDER.map((k) => (
            <div key={k} className="rounded-xl border border-rk-line bg-white px-3 py-2">
              <dt className="text-[13.5px] font-bold text-rk-forest">{KIND_LABEL[k][lang]}</dt>
              <dd className="text-[12.5px] text-rk-muted">{KIND_MEANING[k][lang]}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Three summaries */}
      <div className="grid gap-4 lg:grid-cols-3">
        <section aria-labelledby="geo-river" data-testid="geo-river" className="rounded-2xl border border-rk-line bg-white p-4">
          <h3 id="geo-river" className="text-[16px] font-extrabold text-rk-forest">{tr("River links", "নদী-সংযোগ")}</h3>
          {river ? (
            <>
              <ul className="mt-2 space-y-1.5">
                {CLASSES.map((c) => (
                  <li key={c} className="flex items-center justify-between gap-2 text-[13.5px]">
                    <span className={`rounded-full px-2 py-0.5 text-[12px] font-bold ${LINK_TONE[c]}`}>{LINK_LABEL[c][lang]}</span>
                    <span className="font-bold text-rk-forest" data-testid={`geo-count-${c}`}>{num(counts[c] ?? 0, bn)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[12.5px] text-rk-muted">
                {tr(
                  `Of the ${num((counts.verified_local ?? 0) + (counts.verified_catchment ?? 0), false)} linked districts, ${num(strength.strong ?? 0, false)} are strong, ${num(strength.moderate ?? 0, false)} moderate and ${num(strength.weak ?? 0, false)} weak. All are awaiting a hydrologist's review.`,
                  `${num((counts.verified_local ?? 0) + (counts.verified_catchment ?? 0), true)}টি যুক্ত জেলার মধ্যে ${num(strength.strong ?? 0, true)}টি জোরালো, ${num(strength.moderate ?? 0, true)}টি মাঝারি ও ${num(strength.weak ?? 0, true)}টি দুর্বল। সবই হাইড্রোলজিস্টের পর্যালোচনার অপেক্ষায়।`,
                )}
              </p>
              <p className="mt-1.5 text-[12.5px] text-rk-muted">
                {tr(
                  `${num(river.districts_with_a_better_evidenced_alternative, false)} districts have a better-connected river point than the one they use. This is advisory; the forecast does not use it.`,
                  `${num(river.districts_with_a_better_evidenced_alternative, true)}টি জেলার এমন নদী-বিন্দু আছে যা বর্তমানটির চেয়ে ভালোভাবে যুক্ত। এটি শুধু পরামর্শ; পূর্বাভাস এটি ব্যবহার করে না।`,
                )}
              </p>
            </>
          ) : <p className="mt-2 text-[13px] text-rk-muted">{tr("Not built.", "তৈরি হয়নি।")}</p>}
        </section>

        <section aria-labelledby="geo-rain" data-testid="geo-rain" className="rounded-2xl border border-rk-line bg-white p-4">
          <h3 id="geo-rain" className="text-[16px] font-extrabold text-rk-forest">{tr("Rain sampling", "বৃষ্টির নমুনা")}</h3>
          {rain?.overall ? (
            <>
              <p className="mt-2 text-[13.5px] text-rk-ink">{tr("Each district's rain comes from one grid cell. That cell covers a minority of most districts.", "প্রতিটি জেলার বৃষ্টি একটি গ্রিড-ঘর থেকে আসে। বেশিরভাগ জেলার সামান্য অংশই সেই ঘর ঢাকে।")}</p>
              <dl className="mt-2 space-y-1.5 text-[13px]">
                <div className="flex justify-between gap-2"><dt className="text-rk-muted">{tr("Daily match with the district average", "জেলার গড়ের সঙ্গে দৈনিক মিল")}</dt><dd className="font-bold text-rk-forest">{num(rain.overall.median_district_correlation, bn, 2)}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-rk-muted">{tr("Heavy days (50 mm) the cell reached", "ভারী দিন (৫০ মিমি) যা ঘর ধরেছে")}</dt><dd className="font-bold text-rk-forest">{pct(rain.overall.pooled_heavy_50.share, bn)} ({num(rain.overall.pooled_heavy_50.point_also_reached, bn)}/{num(rain.overall.pooled_heavy_50.district_mean_days, bn)})</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-rk-muted">{tr("Days the district's cells differ by 20 mm+", "যেসব দিন জেলার ঘরগুলো ২০ মিমি+ আলাদা")}</dt><dd className="font-bold text-rk-forest">{pct(rain.overall.share_of_district_days_with_cell_spread_over_20mm, bn)}</dd></div>
              </dl>
              <p className="mt-2 text-[12px] text-rk-muted">{tr(`One monsoon season, ${rain.season[0]} to ${rain.season[1]}. The one cell missed ${missed}% of heavy-rain days. The forecast input is unchanged.`, `এক বর্ষা-মৌসুম, ${rain.season[0]} থেকে ${rain.season[1]}। একটি ঘর ${num(missed, true)}% ভারী বৃষ্টির দিন ধরতে পারেনি। পূর্বাভাসের ইনপুট বদলায়নি।`)}</p>
            </>
          ) : <p className="mt-2 text-[13px] text-rk-muted">{tr("Not built.", "তৈরি হয়নি।")}</p>}
        </section>

        <section aria-labelledby="geo-terrain" data-testid="geo-terrain" className="rounded-2xl border border-rk-line bg-white p-4">
          <h3 id="geo-terrain" className="text-[16px] font-extrabold text-rk-forest">{tr("Ground and past flooding", "ভূমি ও অতীতের বন্যা")}</h3>
          {terrain ? (
            <>
              <p className="mt-2 text-[13.5px] text-rk-ink">{tr(`Height, distance to rivers and flooding seen in ten past satellite analyses, for ${num(terrain.usable_districts, false)} districts. Static; never a current flood.`, `${num(terrain.usable_districts, true)}টি জেলার উচ্চতা, নদী থেকে দূরত্ব ও অতীতের দশটি স্যাটেলাইট বিশ্লেষণে দেখা বন্যা। স্থির; কখনোই বর্তমান বন্যা নয়।`)}</p>
              <TerrainEvidence terrain={terrain} tr={tr} bn={bn} />
            </>
          ) : <p className="mt-2 text-[13px] text-rk-muted" data-testid="geo-terrain-unavailable">{tr("Ground facts have not been built.", "ভূমির তথ্য তৈরি হয়নি।")}</p>}
        </section>
      </div>

      {/* Gauge, said once */}
      <p className="rounded-2xl border border-rk-line bg-rk-surface px-4 py-3 text-[13.5px] text-rk-ink" data-testid="geo-gauge">
        <span className="font-bold text-rk-forest">{tr("Physical gauges: ", "প্রকৃত গেজ: ")}</span>
        {tr(
          `${ov.gauge.named_stations ?? "—"} FFWC stations are known by name, ${ov.gauge.stations_with_coordinates ?? 0} with a position. Without coordinates a gauge cannot honestly be placed in, upstream of or downstream of a district, so none is linked yet.`,
          `নামে জানা এফএফডব্লিউসি স্টেশন ${num(ov.gauge.named_stations, true)}টি, অবস্থানসহ ${num(ov.gauge.stations_with_coordinates ?? 0, true)}টি। স্থানাঙ্ক ছাড়া কোনো গেজকে জেলার ভেতরে, উজানে বা ভাটিতে সততার সঙ্গে বসানো যায় না, তাই এখনও কোনোটি যুক্ত নয়।`,
        )}
      </p>

      {/* District explorer */}
      <section aria-labelledby="geo-districts" data-testid="geo-districts">
        <h3 id="geo-districts" className="text-[17px] font-extrabold text-rk-forest">{tr("District by district", "জেলা ধরে ধরে")}</h3>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex min-w-0 flex-1 basis-48 flex-col text-[12.5px] font-bold text-rk-forest">
            {tr("Find a district", "জেলা খুঁজুন")}
            <span className="relative mt-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-rk-muted" aria-hidden="true" /><input data-testid="geo-search" value={q} onChange={(e) => setQ(e.target.value)} type="search" className={`${sel} w-full pl-9`} placeholder={tr("Name or division", "নাম বা বিভাগ")} /></span>
          </label>
          <label className="flex flex-col text-[12.5px] font-bold text-rk-forest">
            {tr("River link", "নদী-সংযোগ")}
            <select data-testid="geo-class" value={cls} onChange={(e) => setCls(e.target.value as RiverLinkClass | "all")} className={`${sel} mt-1`}>
              <option value="all">{tr("All districts", "সব জেলা")}</option>
              {CLASSES.map((c) => <option key={c} value={c}>{LINK_LABEL[c][lang]}</option>)}
            </select>
          </label>
          <label className="flex flex-col text-[12.5px] font-bold text-rk-forest">
            {tr("Sort by", "সাজান")}
            <select data-testid="geo-sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={`${sel} mt-1`}>
              {SORTS.map((s) => <option key={s.id} value={s.id}>{bn ? s.bn : s.en}</option>)}
            </select>
          </label>
        </div>
        <p className="mt-2 text-[12.5px] text-rk-muted" role="status" data-testid="geo-count">{tr(`${rows.length} of ${ov.districts.length} districts`, `${num(ov.districts.length, true)}টির মধ্যে ${num(rows.length, true)}টি জেলা`)}</p>

        {rows.length === 0 ? (
          <div className="mt-3" data-testid="geo-empty"><EmptyState title={tr("No district matches.", "কোনো জেলা মেলেনি।")}>{tr("Clear the search or choose All districts.", "সার্চ মুছুন বা “সব জেলা” বেছে নিন।")}</EmptyState></div>
        ) : (
          <ul className="mt-3 divide-y divide-rk-line overflow-hidden rounded-2xl border border-rk-line bg-white" data-testid="geo-list">
            {rows.map((r) => {
              const isOpen = open === r.pcode;
              const c = r.link_class ?? "unavailable";
              const linked = c === "verified_local" || c === "verified_catchment";
              return (
                <li key={r.pcode} data-testid={`geo-row-${r.pcode}`}>
                  <button type="button" aria-expanded={isOpen} aria-controls={`geo-detail-${r.pcode}`} onClick={() => setOpen(isOpen ? null : r.pcode)} className="flex w-full min-h-[48px] items-center gap-3 px-3.5 py-2.5 text-left hover:bg-rk-page focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-bold text-rk-forest">{r.name}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold ${LINK_TONE[c]}`}>{LINK_LABEL[c][lang]}</span>
                        {linked && r.evidence_strength && <span title={STRENGTH_MEANING[r.evidence_strength][lang]} className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold ${STRENGTH_TONE[r.evidence_strength]}`}>{STRENGTH_LABEL[r.evidence_strength][lang]}</span>}
                        {r.has_better_alternative && <span className="rounded-full bg-rk-page px-2 py-0.5 text-[11.5px] font-bold text-rk-clay-text">{tr("Better point exists (advisory)", "ভালো বিন্দু আছে (পরামর্শ)")}</span>}
                      </span>
                    </span>
                    <span className="hidden shrink-0 grid-cols-4 gap-4 text-right text-[12.5px] text-rk-ink md:grid">
                      <Cell label={tr("Along river", "নদী ধরে")} value={km(r.river_path_km, bn)} />
                      <Cell label={tr("Rain cell covers", "বৃষ্টি-ঘর ঢাকে")} value={pct(r.rain_point_cell_share, bn)} />
                      <Cell label={tr("Height", "উচ্চতা")} value={metres(r.elevation_median_m, bn)} />
                      <Cell label={tr("Seen flooded", "বন্যা দেখা")} value={pct(r.ever_flooded_share, bn)} />
                    </span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-rk-muted transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                  </button>
                  {isOpen && <div id={`geo-detail-${r.pcode}`} className="border-t border-rk-line bg-rk-page px-3.5 py-3"><SpatialFacts pcode={r.pcode} bn={bn} compact /></div>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Where it comes from, and what it cannot say */}
      <section aria-labelledby="geo-sources" data-testid="geo-sources">
        <h3 id="geo-sources" className="text-[17px] font-extrabold text-rk-forest">{tr("Sources and limits", "সূত্র ও সীমাবদ্ধতা")}</h3>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {ov.provenance.map((p) => (
            <li key={p.id} className="rounded-xl border border-rk-line bg-white px-3 py-2 text-[12.5px]">
              <p className="font-bold text-rk-forest">{p.name}{p.static ? <span className="ml-1.5 rounded-full bg-rk-secondary px-1.5 py-0.5 text-[11px] font-bold text-rk-muted">{tr("static", "স্থির")}</span> : null}</p>
              <p className="text-rk-ink">{p.source}</p>
              <p className="text-rk-muted">{p.note}</p>
            </li>
          ))}
        </ul>
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] font-bold text-rk-brand-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("What this does not tell you", "যা এটি বলে না")}</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[12.5px] text-rk-ink">
            {[...(river?.limits ?? []), ...(rain?.limits ?? []), ...(terrain?.limits ?? [])].map((l) => <li key={l}>{l}</li>)}
          </ul>
        </details>
      </section>
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return <span className="block min-w-[4.5rem]"><span className="block text-[11px] text-rk-muted">{label}</span><span className="block font-bold text-rk-forest">{value}</span></span>;
}

const SET_LABEL: Record<string, { en: string; bn: string }> = {
  hazard_only: { en: "Modelled flood zones only", bn: "শুধু মডেল-করা বন্যা-অঞ্চল" },
  hazard_and_prior_flooding: { en: "Flood zones + flooding seen before 2024", bn: "বন্যা-অঞ্চল + ২০২৪-এর আগে দেখা বন্যা" },
  plus_elevation: { en: "…and height", bn: "…ও উচ্চতা" },
  plus_elevation_and_river_distance: { en: "…and height and distance to a river", bn: "…ও উচ্চতা ও নদী থেকে দূরত্ব" },
  terrain_only: { en: "Height, river distance and relative height only", bn: "শুধু উচ্চতা, নদী থেকে দূরত্ব ও আপেক্ষিক উচ্চতা" },
};

/** What the held-out test of the ground facts found. Filled from the server's own numbers; nothing is invented here. */
function TerrainEvidence({ terrain, tr, bn }: { terrain: NonNullable<SpatialOverview["terrain"]>; tr: T; bn: boolean }) {
  const ev = terrain.evidence_held_out_2024;
  const sets = Object.entries(ev?.leave_one_division_out ?? {});
  if (!ev || sets.length === 0) return null;
  return (
    <div className="mt-3" data-testid="geo-terrain-evidence">
      <p className="text-[12.5px] font-bold text-rk-forest">{tr("Does height help find the places that flooded in 2024?", "উচ্চতা কি ২০২৪-এ যেখানে বন্যা হয়েছিল তা খুঁজে পেতে সাহায্য করে?")}</p>
      <p className="mt-1 text-[12px] text-rk-muted">{tr("Each row is tested on a division it was not fitted on, using the three 2024 floods, which were left out when choosing anything.", "প্রতিটি সারি এমন বিভাগে পরীক্ষা করা যার ওপর তা তৈরি হয়নি, ২০২৪-এর তিনটি বন্যা দিয়ে, যা কিছু বাছাইয়ের সময় বাদ রাখা হয়েছিল।")}</p>
      <ul className="mt-1.5 space-y-1 text-[12.5px]" data-testid="geo-terrain-sets">
        {sets.map(([k, v]) => <li key={k} className="flex justify-between gap-2"><span className="text-rk-ink">{SET_LABEL[k]?.[bn ? "bn" : "en"] ?? k}</span><span className="font-bold text-rk-forest">{num(v.roc_auc, bn, 3)}</span></li>)}
      </ul>
      <p className="mt-1.5 text-[12px] text-rk-muted">{tr("Score is ROC-AUC: 0.5 is no better than chance, 1.0 is perfect. Research on past floods only; it changes no forecast, alert or model input.", "স্কোর আরওসি-এইউসি: ০.৫ মানে আন্দাজের সমান, ১.০ মানে নিখুঁত। শুধু অতীতের বন্যার ওপর গবেষণা; কোনো পূর্বাভাস, সতর্কতা বা মডেল-ইনপুট বদলায় না।")}</p>
    </div>
  );
}
