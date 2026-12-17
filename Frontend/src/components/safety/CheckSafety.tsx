"use client";

// Check your safety: choose a district (or use your location), get one plain statement and what to do.
// The statement is derived by lib/safetyResult.ts from GET /evidence/districts/{pcode}, the same record the Alerts page reads, so this
// page can never contradict an alert. "No significant risk detected" is never "safe", and missing data is never low risk.
// The position stays in the browser: it is matched to a district with the boundary file already in the page, and never sent anywhere.

import React, { useCallback, useEffect, useState } from "react";
import { LocateFixed, ShieldAlert, Phone, Briefcase, Route, PhoneCall, Droplets, Search, Newspaper, AlertOctagon, AlertTriangle, Waves, Clock, CheckCircle2, HelpCircle, CircleSlash, type LucideIcon } from "lucide-react";
import type { Language } from "@/lib/translations";
import { toBnNum } from "@/lib/translations";
import { dhakaToday, formatDay } from "@/lib/dates";
import { ALL_DISTRICTS, findDistrictByPoint } from "@/lib/districts";
import { getDistrictEvidence, type DistrictEvidence as Evidence } from "@/services/evidence";
import type { Loaded } from "@/services/alerts";
import { ACTIONS, DOUBT, HEADLINE, MEANING, TONE, safetyResult } from "@/lib/safetyResult";
import type { ActionIcon, SafetyKind } from "@/lib/safetyResult";
import { EVENT_WORD, NOT_OFFICIAL, STATUS_WORD, levelName } from "@/lib/alertText";
import { DistrictEvidence } from "../evidence/DistrictEvidence";
import type { NavAction } from "../site/SiteNavigation";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";

const dhakaTime = (iso: string, bn: boolean) => {
  const s = new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Dhaka" });
  return bn ? toBnNum(s) : s;
};

type Where = { state: "idle" } | { state: "locating" } | { state: "denied" } | { state: "unsupported" } | { state: "outside" } | { state: "error" };

const KIND_ICON: Record<SafetyKind, { Icon: LucideIcon; color: string }> = {
  danger: { Icon: AlertOctagon, color: "text-rk-risk-alert" },
  get_ready: { Icon: AlertTriangle, color: "text-rk-clay-text" },
  observed_flooding: { Icon: Waves, color: "text-rk-clay-text" },
  forecast_not_current: { Icon: Clock, color: "text-rk-muted" },
  no_significant_risk: { Icon: CheckCircle2, color: "text-rk-forest" },
  uncertain: { Icon: HelpCircle, color: "text-rk-clay-text" },
  cannot_say: { Icon: CircleSlash, color: "text-rk-muted" },
};

const ACTION_ICON: Record<ActionIcon, LucideIcon> = { bag: Briefcase, route: Route, call: PhoneCall, water: Droplets, evidence: Search, bulletin: Newspaper };

export function CheckSafety({ lang, onAction }: { lang: Language; onAction: (a: NavAction) => void }) {
  const bn = lang === "bn";
  const tr = (en: string, b: string) => (bn ? b : en);
  const l = bn ? "bn" : "en";
  const initial = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const [pcode, setPcode] = useState(() => (initial?.get("district") ?? "").toUpperCase());
  const [day, setDay] = useState(() => { const d = initial?.get("date"); return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : dhakaToday(); });
  const [res, setRes] = useState<Loaded<Evidence> | null | "idle">("idle");
  const [where, setWhere] = useState<Where>({ state: "idle" });

  const load = useCallback(() => {
    if (!pcode) { setRes("idle"); return; }
    setRes(null);
    getDistrictEvidence(pcode, day).then(setRes);
  }, [pcode, day]);
  useEffect(load, [load]);

  // Keep the choice in the address so a result can be shared or reloaded. Nothing personal goes in it: only a district and a day.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (pcode) url.searchParams.set("district", pcode); else url.searchParams.delete("district");
    if (day === dhakaToday()) url.searchParams.delete("date"); else url.searchParams.set("date", day);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [pcode, day]);

  const useMyLocation = () => {
    if (!("geolocation" in navigator)) { setWhere({ state: "unsupported" }); return; }
    setWhere({ state: "locating" });
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const found = await findDistrictByPoint(pos.coords.longitude, pos.coords.latitude);
          if (!found?.pcode) { setWhere({ state: "outside" }); return; }
          setPcode(found.pcode);
          setWhere({ state: "idle" });
        } catch { setWhere({ state: "error" }); }
      },
      (err) => setWhere({ state: err.code === err.PERMISSION_DENIED ? "denied" : "error" }),
      { timeout: 15000, maximumAge: 60000 },
    );
  };

  const whereMessage: Record<Exclude<Where["state"], "idle" | "locating">, string> = {
    denied: tr("Location access was not allowed. Choose your district from the list instead.", "অবস্থান ব্যবহারের অনুমতি দেওয়া হয়নি। তালিকা থেকে আপনার জেলা বেছে নিন।"),
    unsupported: tr("This browser cannot share a location. Choose your district from the list.", "এই ব্রাউজার অবস্থান জানাতে পারে না। তালিকা থেকে জেলা বেছে নিন।"),
    outside: tr("Your location is not inside a Bangladesh district Rokkha covers. Choose a district from the list.", "আপনার অবস্থান রক্ষার জেলাগুলোর মধ্যে নেই। তালিকা থেকে জেলা বেছে নিন।"),
    error: tr("Your location could not be found. Choose your district from the list.", "আপনার অবস্থান পাওয়া যায়নি। তালিকা থেকে জেলা বেছে নিন।"),
  };

  const e = res !== "idle" && res !== null && res.kind === "ok" ? res.data : null;
  const r = e ? safetyResult(e) : null;
  const name = ALL_DISTRICTS.find((d) => d.pcode === pcode)?.name ?? e?.district.name ?? "";

  return (
    <div className="mx-auto max-w-[900px] space-y-5 px-4 py-6 md:px-6 md:py-10" data-testid="check-safety">
      <header>
        <h1 className="text-[28px] font-extrabold leading-tight text-rk-forest md:text-[36px]">{tr("Check your safety", "আপনার এলাকার ঝুঁকি দেখুন")}</h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-rk-ink">
          {tr("Choose your district to see what Rokkha's forecast and satellite information say today, how old that information is, and what you can do. It is a district-level estimate and not an official warning.",
              "আপনার জেলা বেছে নিন, আজ রক্ষার পূর্বাভাস ও স্যাটেলাইট তথ্য কী বলছে, সেই তথ্য কত পুরনো এবং আপনি কী করতে পারেন তা দেখুন। এটি জেলা-স্তরের অনুমান, সরকারি সতর্কতা নয়।")}
        </p>
      </header>

      <section aria-labelledby="cs-where" className="rounded-2xl border border-rk-line bg-white p-4">
        <h2 id="cs-where" className="text-[17px] font-extrabold text-rk-forest">{tr("Where are you?", "আপনি কোথায়?")}</h2>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex min-w-[14rem] flex-1 flex-col text-[13px] font-bold text-rk-forest">
            {tr("District", "জেলা")}
            <select data-testid="cs-district" value={pcode} onChange={(x) => { setPcode(x.target.value); setWhere({ state: "idle" }); }} className="mt-1 min-h-[44px] rounded-xl border border-rk-line bg-white px-3 text-[15px] font-medium text-rk-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">
              <option value="">{tr("Choose a district", "একটি জেলা বেছে নিন")}</option>
              {ALL_DISTRICTS.map((d) => <option key={d.pcode} value={d.pcode}>{d.name} ({d.division})</option>)}
            </select>
          </label>
          <button type="button" data-testid="cs-locate" onClick={useMyLocation} disabled={where.state === "locating"} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-rk-line bg-rk-secondary px-4 text-[14px] font-bold text-rk-forest hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand disabled:opacity-60">
            <LocateFixed className="h-4 w-4" aria-hidden="true" />{where.state === "locating" ? tr("Finding you…", "আপনাকে খোঁজা হচ্ছে…") : tr("Use my location", "আমার অবস্থান ব্যবহার করুন")}
          </button>
          <label className="flex flex-col text-[13px] font-bold text-rk-forest">
            {tr("Day", "দিন")}
            <input data-testid="cs-day" type="date" value={day} onChange={(x) => x.target.value && setDay(x.target.value)} className="mt-1 min-h-[44px] rounded-xl border border-rk-line bg-white px-3 text-[14px] font-medium text-rk-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand" />
          </label>
        </div>
        <p className="mt-2 text-[12.5px] text-rk-muted">{tr("Your location stays in your browser. It is matched to a district on this page and is not sent to Rokkha.", "আপনার অবস্থান আপনার ব্রাউজারেই থাকে। এই পাতাতেই জেলার সঙ্গে মেলানো হয়, রক্ষার সার্ভারে পাঠানো হয় না।")}</p>
        {(where.state === "denied" || where.state === "unsupported" || where.state === "outside" || where.state === "error") && (
          <p role="status" data-testid="cs-where-note" className="mt-2 rounded-xl bg-rk-warning-soft px-3 py-2 text-[13.5px] text-rk-ink">{whereMessage[where.state]}</p>
        )}
      </section>

      {res === "idle" && <EmptyState title={tr("Choose a district to begin.", "শুরু করতে একটি জেলা বেছে নিন।")}>{tr("Rokkha will not show a result until it knows where you are.", "আপনি কোথায় তা না জানা পর্যন্ত রক্ষা কোনো ফল দেখাবে না।")}</EmptyState>}
      {res === null && <div aria-busy="true" data-testid="cs-loading" className="space-y-2"><Skeleton className="h-8 w-72 max-w-full" label={tr("Checking", "যাচাই হচ্ছে")} /><Skeleton className="h-28 w-full" /></div>}
      {res !== "idle" && res !== null && res.kind === "error" && (
        <div data-testid="cs-error"><ErrorState title={tr("The result could not be loaded.", "ফল লোড করা যায়নি।")} onRetry={load} retryLabel={tr("Try again", "আবার চেষ্টা করুন")}>
          {tr("This is not the same as no risk. Follow official bulletins and local conditions. In danger call 999.", "এর মানে ঝুঁকি নেই তা নয়। সরকারি বুলেটিন ও স্থানীয় অবস্থা অনুসরণ করুন। বিপদে ৯৯৯-এ ফোন করুন।")}
        </ErrorState></div>
      )}
      {res !== "idle" && res !== null && res.kind === "none" && <EmptyState title={tr("This district was not found.", "এই জেলা খুঁজে পাওয়া যায়নি।")} />}

      {e && r && (
        <>
          <section aria-labelledby="cs-result" data-testid="cs-result" data-kind={r.kind} className={`rounded-2xl border-2 p-5 ${TONE[r.kind].band}`}>
            <p className="text-[13px] font-bold text-rk-forest">{name}{tr(" district · ", " জেলা · ")}{formatDay(e.target_date, l)}</p>
            <div className="mt-1 flex items-start gap-3">
              {(() => { const { Icon, color } = KIND_ICON[r.kind]; return <Icon data-testid="cs-kind-icon" className={`mt-0.5 h-8 w-8 shrink-0 md:h-9 md:w-9 ${color}`} aria-hidden="true" strokeWidth={2.25} />; })()}
              <h2 id="cs-result" data-testid="cs-headline" className="text-[22px] font-extrabold leading-snug text-rk-forest md:text-[26px]">{HEADLINE[r.kind][l]}</h2>
            </div>
            <p className="mt-2 text-[15px] leading-relaxed text-rk-ink" data-testid="cs-meaning">{MEANING[r.kind][l]}</p>
            {r.doubts.length > 0 && (
              <ul className="mt-3 space-y-1" data-testid="cs-doubts">
                {r.doubts.map((d) => <li key={d} className="flex gap-1.5 text-[13.5px] font-semibold text-rk-clay-text"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{DOUBT[d][l]}</li>)}
              </ul>
            )}
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px] text-rk-ink sm:grid-cols-4" data-testid="cs-basis">
              <div><dt className="font-bold text-rk-forest">{tr("Based on", "ভিত্তি")}</dt><dd>{r.basis.length === 0 ? tr("Nothing usable", "ব্যবহারযোগ্য কিছু নেই") : r.basis.map((b) => b === "forecast" ? tr("Model forecast", "মডেল পূর্বাভাস") : tr("Satellite pass", "স্যাটেলাইট পাস")).join(" + ")}</dd></div>
              <div><dt className="font-bold text-rk-forest">{tr("Forecast issued", "পূর্বাভাস প্রকাশ")}</dt><dd>{e.forecast.issued_at ? dhakaTime(e.forecast.issued_at, bn) : "—"}</dd></div>
              <div><dt className="font-bold text-rk-forest">{tr("Data through", "তথ্য যতদিন পর্যন্ত")}</dt><dd>{e.forecast.data_through ? formatDay(e.forecast.data_through, l) : "—"}</dd></div>
              <div><dt className="font-bold text-rk-forest">{tr("Latest satellite pass", "সর্বশেষ স্যাটেলাইট পাস")}</dt><dd>{r.satellite?.date ? `${formatDay(r.satellite.date, l)}${r.satellite.seen ? tr(" · flood water seen", " · বন্যার পানি দেখা গেছে") : tr(" · no flood water counted", " · বন্যার পানি গণ্য হয়নি")}` : tr("None recent", "সাম্প্রতিক নেই")}</dd></div>
            </dl>
            <p className="mt-3 text-[13px] font-semibold text-rk-forest">{NOT_OFFICIAL[l]}</p>
          </section>

          <section aria-labelledby="cs-do" className="rounded-2xl border border-rk-line bg-white p-4" data-testid="cs-actions">
            <h2 id="cs-do" className="text-[17px] font-extrabold text-rk-forest">{tr("What you can do", "আপনি কী করতে পারেন")}</h2>
            <ul className={`mt-3 grid gap-2.5 ${ACTIONS[r.kind].length >= 3 ? "sm:grid-cols-2 lg:grid-cols-3" : ACTIONS[r.kind].length === 2 ? "sm:grid-cols-2" : ""}`}>
              {ACTIONS[r.kind].map((a) => {
                const Icon = ACTION_ICON[a.icon];
                return (
                  <li key={a.en} className="flex items-start gap-3 rounded-xl border border-rk-line bg-rk-page p-3 text-[14px] leading-snug text-rk-ink">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rk-brand-soft text-rk-brand-strong">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="pt-0.5">{a[l]}</span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] font-bold text-rk-forest"><Phone className="h-4 w-4" aria-hidden="true" />{tr("Emergency 999", "জরুরি সেবা ৯৯৯")}<span>{tr("Recorded flood warnings 1090", "রেকর্ড করা বন্যার সতর্কবার্তা ১০৯০")}</span></p>
          </section>

          {e.alert.status !== "none" && e.alert.status !== "unavailable" && (
            <section aria-labelledby="cs-alert" className="rounded-2xl border border-rk-line bg-white p-4" data-testid="cs-alert">
              <h2 id="cs-alert" className="text-[17px] font-extrabold text-rk-forest">{tr("The alert for this district", "এই জেলার সতর্কবার্তা")}</h2>
              <p className="mt-1 text-[14.5px] text-rk-ink">
                <span className="mr-2 rounded-full bg-rk-secondary px-2.5 py-0.5 text-[12px] font-bold text-rk-forest">{levelName(e.alert.level)[l]}</span>
                <span className="rounded-full bg-rk-secondary px-2.5 py-0.5 text-[12px] font-bold text-rk-forest">{STATUS_WORD[e.alert.status as "active" | "withheld" | "expired"][l]}</span>
              </p>
              {e.alert.history.length > 0 && <p className="mt-2 text-[13px] text-rk-muted">{EVENT_WORD[e.alert.history[e.alert.history.length - 1].change][l]} · {dhakaTime(e.alert.history[e.alert.history.length - 1].at, bn)}</p>}
              <a href={`/alerts?adate=${e.target_date}`} className="mt-2 inline-block text-[14px] font-bold text-rk-brand-strong underline">{tr("Open all alerts for this day", "এই দিনের সব সতর্কবার্তা খুলুন")}</a>
            </section>
          )}

          <section aria-labelledby="cs-more" className="rounded-2xl border border-rk-line bg-white p-4">
            <h2 id="cs-more" className="text-[17px] font-extrabold text-rk-forest">{tr("More from Rokkha", "রক্ষার আরও তথ্য")}</h2>
            <div className="mt-2 flex flex-wrap gap-2 text-[14px] font-bold">
              <button type="button" onClick={() => onAction({ kind: "view", view: "shelters" })} className="rounded-xl bg-rk-secondary px-3.5 py-2.5 text-rk-forest hover:bg-rk-page focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("Shelters near you", "কাছের আশ্রয়কেন্দ্র")}</button>
              <button type="button" onClick={() => onAction({ kind: "check" })} className="rounded-xl bg-rk-secondary px-3.5 py-2.5 text-rk-forest hover:bg-rk-page focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("Check an exact spot on the map", "মানচিত্রে নির্দিষ্ট স্থান দেখুন")}</button>
              <button type="button" onClick={() => onAction({ kind: "help" })} className="rounded-xl bg-rk-secondary px-3.5 py-2.5 text-rk-forest hover:bg-rk-page focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("Request help", "সাহায্য চান")}</button>
            </div>
            <p className="mt-2 text-[12.5px] text-rk-muted">{tr("Places here are from OpenStreetMap volunteers and have not been verified. Government shelter records are on the Shelters page. Rokkha does not know if a shelter is open or has space.", "আশ্রয়কেন্দ্রের তথ্য ওপেনস্ট্রিটম্যাপের স্বেচ্ছাসেবীদের দেওয়া, যাচাই করা হয়নি। কোনো আশ্রয়কেন্দ্র খোলা আছে কি না বা জায়গা আছে কি না তা রক্ষা জানে না।")}</p>
          </section>

          <details className="rounded-2xl border border-rk-line bg-white" data-testid="cs-evidence">
            <summary className="cursor-pointer px-4 py-3 text-[15px] font-bold text-rk-forest focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("See the evidence behind this result", "এই ফলের পেছনের প্রমাণ দেখুন")}</summary>
            <div className="px-4 pb-4"><DistrictEvidence pcode={pcode} date={day} bn={bn} /></div>
          </details>
        </>
      )}
    </div>
  );
}
