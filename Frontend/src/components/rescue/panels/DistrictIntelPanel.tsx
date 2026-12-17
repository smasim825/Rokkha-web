"use client";

// What a coordinator needs to know about one district, in the order they ask it:
// What is happening? Why does Rokkha think so? What is missing? What should I do next?
// Built by lib/districtIntel from the shared day's data and the live operations picture; nothing is estimated here.

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CircleHelp, Loader2, MapPin, X } from "lucide-react";
import { useScenario } from "@/state/scenario";
import { getRiverLinks, type RiverLink } from "@/services/riverLinks";
import { LINK_LABEL, LINK_TONE, linkSentence, rowLabel } from "@/lib/riverLinkText";
import { STRENGTH_LABEL, STRENGTH_TONE } from "@/lib/spatialText";
import { LEVELS, levelWord } from "@/lib/levels";
import { chanceText, STATUS, STATUS_TONE, dataStatusOf, freshnessText } from "@/lib/dataStatus";
import { buildDistrictIntel, type Evidence, type EvidenceKind } from "@/lib/districtIntel";
import { dateText } from "@/lib/bnDate";
import { placeName } from "@/components/map/geoData";
import { DIVISIONS_BN } from "@/lib/translations";
import { staleOpsText, waitText } from "@/lib/priorityWhy";
import type { OpsState } from "@/services/operations";
import type { MapFocus } from "../CommandMap";
import { BTN_SOFT, LINK, makeTr, n } from "./ccShared";

const KIND: Record<EvidenceKind, { en: string; bn: string; tone: string }> = {
  model_estimate: { en: "Model estimate", bn: "মডেলের অনুমান", tone: "bg-rk-secondary text-rk-forest" },
  model_input: { en: "Model input", bn: "মডেলের ইনপুট", tone: "bg-rk-secondary text-rk-forest" },
  observed: { en: "Observed", bn: "পর্যবেক্ষণ", tone: "bg-rk-success-soft text-rk-success" },
  weather_forecast: { en: "Weather forecast", bn: "আবহাওয়ার পূর্বাভাস", tone: "bg-rk-warning-soft text-rk-warning" },
};

const LABEL: Record<Evidence["id"], { en: string; bn: string; note: { en: string; bn: string } }> = {
  chance: {
    en: "Chance a satellite pass sees unusual flooding",
    bn: "স্যাটেলাইটে অস্বাভাবিক বন্যা দেখা যাওয়ার সম্ভাবনা",
    note: { en: "District-level estimate, not an official warning.", bn: "জেলা-ভিত্তিক অনুমান, সরকারি সতর্কবার্তা নয়।" },
  },
  rain: { en: "Rain, last 1 / 3 / 7 days", bn: "বৃষ্টি, গত ১ / ৩ / ৭ দিন", note: { en: "Satellite rain estimate for the district.", bn: "জেলার স্যাটেলাইট বৃষ্টি-অনুমান।" } },
  river: { en: "River flow vs its 30-day average", bn: "নদী-প্রবাহ বনাম ৩০ দিনের গড়", note: { en: "Modelled flow at the nearest followed river site, not a gauge reading.", bn: "নিকটতম নদী-বিন্দুর মডেল প্রবাহ, গেজ নয়।" } },
  satellite: { en: "Latest satellite pass: flood water", bn: "সর্বশেষ স্যাটেলাইট ছবি: বন্যার পানি", note: { en: "Sentinel-1 radar, share of the land it could see.", bn: "সেন্টিনেল-১ রাডার, যতটা জমি দেখা গেছে তার অংশ।" } },
  rain_forecast: { en: "Rain forecast, next 72 h", bn: "বৃষ্টির পূর্বাভাস, পরের ৭২ ঘণ্টা", note: { en: "Weather model (GFS), not the flood model.", bn: "আবহাওয়া মডেল (জিএফএস), বন্যার মডেল নয়।" } },
};

interface Props {
  focus: MapFocus;
  bn: boolean;
  state: OpsState | null;
  onClose: () => void;
  onOpenSos: () => void;
  onOpenTeams: () => void;
  /** Set while the live picture could not be refreshed: what is shown is the last one received, at this time. */
  staleSince?: number | null;
}

export function DistrictIntelPanel({ focus, bn, state, onClose, onOpenSos, onOpenTeams, staleSince }: Props) {
  const tr = makeTr(bn);
  // Small print is a little larger in Bangla: its glyphs are smaller and denser than Latin at the same size.
  const SMALL = bn ? "text-xs leading-relaxed text-rk-muted" : "text-[11px] leading-snug text-rk-muted";
  const { week, view, dayData, failed } = useScenario();
  const status = dataStatusOf(week);

  // How far the river figure can be trusted as this district's own river (null until known or when the server cannot say).
  const [riverLink, setRiverLink] = useState<RiverLink | null | undefined>(undefined); // undefined = still checking
  useEffect(() => {
    let alive = true;
    setRiverLink(undefined);
    getRiverLinks().then((m) => alive && setRiverLink(m?.get(focus.pcode) ?? null));
    return () => { alive = false; };
  }, [focus.pcode]);

  const intel = useMemo(() => {
    if (!week) return null;
    const list = view?.predictions ?? dayData?.predictions ?? [];
    return buildDistrictIntel({
      pcode: focus.pcode,
      today: week.today,
      prediction: list.find((p) => p.pcode === focus.pcode),
      satellite: view?.satellite?.find((s) => s.pcode === focus.pcode) ?? null,
      rain: view?.rain?.find((r) => r.district_pcode === focus.pcode) ?? null,
      facilities: view?.facilities?.[focus.pcode] ?? null,
      people: state?.people ?? [],
      areas: state?.areas ?? [],
      teams: state?.teams ?? [],
    });
  }, [week, view, dayData, state, focus.pcode]);

  const header = (
    <div className="flex items-start gap-2">
      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-rk-brand" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-extrabold text-rk-forest">{placeName({ level: 2, pcode: focus.pcode, name: focus.name }, bn)}</h3>
        <p className={SMALL}>{bn ? (DIVISIONS_BN[focus.division] || focus.division) + " বিভাগ" : focus.division} · {tr("District-level information", "জেলা-পর্যায়ের তথ্য")}</p>
      </div>
      <button type="button" onClick={onClose} className={LINK} aria-label={tr("Close district details", "জেলার বিবরণ বন্ধ")}><X className="h-4 w-4" aria-hidden="true" /></button>
    </div>
  );

  if (failed || !intel) {
    return (
      <section aria-label={tr("District details", "জেলার বিবরণ")} className="mx-3 mb-3 rounded-xl border border-rk-line bg-white p-3" data-testid="district-intel">
        {header}
        <p role={failed ? "alert" : "status"} className="mt-2 flex items-center gap-1.5 text-xs text-rk-muted">
          {failed
            ? <><AlertTriangle className="h-3.5 w-3.5 text-rk-danger" aria-hidden="true" />{tr("The flood information could not be loaded. This is not an all-clear. Try again, or check the official flood bulletin.", "বন্যার তথ্য লোড করা যায়নি। এটি নিরাপদ থাকার খবর নয়। আবার চেষ্টা করুন বা সরকারি বন্যা বুলেটিন দেখুন।")}</>
            : <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{tr("Loading…", "লোড হচ্ছে…")}</>}
        </p>
      </section>
    );
  }

  const L = LEVELS[intel.level];
  const chance = chanceText(intel.chance, bn);
  const pred = (view?.predictions ?? dayData?.predictions ?? []).find((p) => p.pcode === focus.pcode);
  const { real, demoGroups, teamsOnSite, teamsComing } = intel.ops;

  return (
    <section aria-label={tr("District details", "জেলার বিবরণ")} className="mx-3 mb-3 space-y-3 rounded-xl border border-rk-line bg-white p-3" data-testid="district-intel">
      {header}

      <div className="flex flex-wrap items-center gap-1.5">
        {status && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE[status]}`} title={bn ? STATUS[status].whyBn : STATUS[status].whyEn}>{bn ? STATUS[status].bn : STATUS[status].en}</span>}
        <span className="rounded-full px-2.5 py-0.5 text-xs font-extrabold" style={{ background: L.soft, color: L.ink }}>
          {levelWord(intel.level, bn)}{chance ? ` · ${chance}` : ""}
        </span>
      </div>
      <p className={`-mt-1 ${SMALL}`}>{freshnessText(week, pred?.data_through, bn)}</p>

      {/* 1. What is happening */}
      <div>
        <h4 className={`text-[11px] font-bold text-rk-muted ${bn ? "text-xs" : "uppercase tracking-wide"}`}>{tr("What is happening", "কী ঘটছে")}</h4>
        <p className="mt-1 text-sm text-rk-ink">
          {intel.level === "no_data"
            ? tr("There is no flood estimate for this district. That is not the same as safe.", "এই জেলার বন্যার অনুমান নেই। এর মানে নিরাপদ নয়।")
            : intel.level === "danger"
              ? tr("The model sees a high chance of flooding here.", "মডেল এখানে বন্যার উচ্চ সম্ভাবনা দেখছে।")
              : intel.level === "get_ready"
                ? tr("The model sees a raised chance of flooding here: get ready.", "মডেল এখানে বন্যার বাড়তি সম্ভাবনা দেখছে: প্রস্তুত থাকুন।")
                : tr("The model sees a low chance of flooding here. Low is not zero.", "মডেল এখানে বন্যার কম সম্ভাবনা দেখছে। কম মানে শূন্য নয়।")}
        </p>
        {state && staleSince !== undefined && (
          <p role="status" data-testid="district-stale" className={`mt-1 rounded-lg bg-rk-warning-soft px-2 py-1 font-bold text-rk-warning ${bn ? "text-xs leading-relaxed" : "text-[11px]"}`}>{staleOpsText(staleSince, bn)}</p>
        )}
        <p className="mt-1 text-xs text-rk-ink">
          {state
            ? real.total === 0
              ? tr("No real SOS request from this district.", "এই জেলা থেকে কোনো বাস্তব এসওএস অনুরোধ নেই।")
              : tr(
                  `${real.total} real request${real.total === 1 ? "" : "s"}: ${real.waiting} waiting (${real.waitingPeople} ${real.waitingPeople === 1 ? "person" : "people"}${real.criticalWaiting ? `, ${real.criticalWaiting} critical` : ""}), ${real.assigned} with a team.${waitText(real.longestWaitMin, false) ? ` Longest: ${waitText(real.longestWaitMin, false)?.replace("Waiting ", "")}.` : ""}`,
                  `${n(real.total, bn)}টি বাস্তব অনুরোধ: ${n(real.waiting, bn)}টি অপেক্ষায় (${n(real.waitingPeople, bn)} জন${real.criticalWaiting ? `, ${n(real.criticalWaiting, bn)}টি সংকটাপন্ন` : ""}), ${n(real.assigned, bn)}টিতে দল আছে।`
                )
            : tr("Request and team information is not loaded.", "অনুরোধ ও দলের তথ্য লোড হয়নি।")}
          {state && (teamsOnSite.length > 0 || teamsComing.length > 0) && (
            <span className="block text-rk-muted">
              {teamsOnSite.length > 0 && `${tr("On site", "ঘটনাস্থলে")}: ${teamsOnSite.join(", ")}. `}
              {teamsComing.length > 0 && `${tr("On the way", "পথে")}: ${teamsComing.join(", ")}.`}
            </span>
          )}
          {state && demoGroups > 0 && <span className="block text-rk-muted">{tr(`+${demoGroups} demo groups (not real, not counted).`, `+${n(demoGroups, bn)}টি ডেমো গ্রুপ (বাস্তব নয়, গণনায় নেই)।`)}</span>}
        </p>
        {intel.shelters && (
          <p className="mt-1 text-xs text-rk-muted">
            {tr(`${intel.shelters.count} shelters are mapped in OpenStreetMap for this district (volunteer-mapped, not verified, no capacity recorded).`, `ওপেনস্ট্রিটম্যাপে এই জেলায় ${n(intel.shelters.count, bn)}টি আশ্রয়কেন্দ্র আছে (স্বেচ্ছাসেবীদের আঁকা, যাচাই করা নয়, ধারণক্ষমতা জানা নেই)।`)}
          </p>
        )}
      </div>

      {/* 2. Why */}
      <div>
        <h4 className={`text-[11px] font-bold text-rk-muted ${bn ? "text-xs" : "uppercase tracking-wide"}`}>{tr("Why Rokkha thinks this", "রক্ষা কেন এমন মনে করছে")}</h4>
        <ul className="mt-1 divide-y divide-rk-line rounded-lg border border-rk-line">
          {intel.evidence.map((e) => {
            const k = KIND[e.kind];
            return (
              <li key={e.id} className="px-2.5 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="text-xs text-rk-muted">{e.id === "river" ? rowLabel(riverLink, bn) : bn ? LABEL[e.id].bn : LABEL[e.id].en}</span>
                  <span className="text-sm font-semibold text-rk-forest">
                    {e.value ? (bn ? e.value.replace(/\d+/g, (d) => n(d, bn)).replace(/ mm\b/g, " মিমি") : e.value) : <span className="font-normal text-rk-muted">{tr("Not available", "পাওয়া যায়নি")}</span>}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${k.tone}`}>{bn ? k.bn : k.en}</span>
                  {e.date && <span className={SMALL}>{dateText(e.date, bn)}</span>}
                  {e.stale && <span className="rounded-full bg-rk-warning-soft px-2 py-0.5 text-[10.5px] font-bold text-rk-warning">{tr("Old", "পুরনো")}</span>}
                  {e.id === "river" ? (
                    <>
                      {riverLink === undefined ? <span className={SMALL}>{tr("Checking the river link…", "নদী-সংযোগ যাচাই হচ্ছে…")}</span> : <><span data-testid="river-link-class" className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${LINK_TONE[riverLink?.class ?? "unavailable"]}`}>{LINK_LABEL[riverLink?.class ?? "unavailable"][bn ? "bn" : "en"]}</span>{riverLink && (riverLink.class === "verified_local" || riverLink.class === "verified_catchment") && riverLink.evidence_strength && <span data-testid="river-link-strength" className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${STRENGTH_TONE[riverLink.evidence_strength]}`}>{STRENGTH_LABEL[riverLink.evidence_strength][bn ? "bn" : "en"]}</span>}
                      <span data-testid="river-link-note" className={`basis-full ${SMALL}`}>{linkSentence(riverLink, bn)}</span></>}
                    </>
                  ) : <span className={SMALL}>{bn ? LABEL[e.id].note.bn : LABEL[e.id].note.en}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* 3. Missing */}
      <div>
        <h4 className={`flex items-center gap-1 text-[11px] font-bold text-rk-muted ${bn ? "text-xs" : "uppercase tracking-wide"}`}><CircleHelp className="h-3.5 w-3.5" aria-hidden="true" />{tr("What is missing", "কী নেই")}</h4>
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-rk-ink" data-testid="district-missing">
          {intel.missing.map((m) => <li key={m.en}>{bn ? m.bn : m.en}</li>)}
        </ul>
      </div>

      {/* 4. Next */}
      <div>
        <h4 className={`text-[11px] font-bold text-rk-muted ${bn ? "text-xs" : "uppercase tracking-wide"}`}>{tr("What to do next", "এরপর কী করবেন")}</h4>
        <ul className="mt-1 space-y-1.5">
          {intel.next.map((s) => (
            <li key={s.en} className="rounded-lg bg-rk-page px-2.5 py-2 text-xs text-rk-ink">
              {bn ? s.bn : s.en}
              {s.action && (
                <button type="button" className={`${BTN_SOFT} ml-2 px-2.5 py-1 text-xs`} onClick={s.action === "sos" ? onOpenSos : onOpenTeams}>
                  {s.action === "sos" ? tr("Open SOS requests", "এসওএস অনুরোধ খুলুন") : tr("Open teams", "দল দেখুন")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <p className={`border-t border-rk-line pt-2 ${SMALL}`}>
        {tr("Rokkha shows model estimates and satellite observations. It is not an official warning. For official flood warnings use the Flood Forecasting and Warning Centre (FFWC) and the Bangladesh Meteorological Department.", "রক্ষা মডেলের অনুমান ও স্যাটেলাইট পর্যবেক্ষণ দেখায়। এটি সরকারি সতর্কবার্তা নয়। সরকারি বন্যা সতর্কতার জন্য বন্যা পূর্বাভাস ও সতর্কীকরণ কেন্দ্র (এফএফডব্লিউসি) ও আবহাওয়া অধিদপ্তর দেখুন।")}
      </p>
    </section>
  );
}
