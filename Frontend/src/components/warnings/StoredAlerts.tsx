"use client";

// Alerts from the server's stored forecasts (GET /alerts, GET /alerts/history): the real thing, with its lifecycle.
// Never falls back to the simulated scenario; "no forecast stored" and "could not load" are shown as exactly that.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, CircleSlash, History, OctagonAlert, ShieldAlert, TriangleAlert } from "lucide-react";
import { getAlertHistory, getLatestDays, getStoredAlerts, type AlertHistory, type LatestDays, type Loaded, type StoredAlert, type StoredAlertList } from "@/services/alerts";
import { CAVEAT, EVENT_WORD, NOT_OFFICIAL, NOT_PUBLISHED_SEASON, STATUS_WORD, dayState, eventSentence, hoursSince, isStale, levelName, reasonText } from "@/lib/alertText";
import { addDays, dhakaToday, formatDay } from "@/lib/dates";
import { chanceText } from "@/lib/dataStatus";
import { LEVELS, levelFromAlert } from "@/lib/levels";
import { ACTIONS } from "@/lib/safetyResult";
import { toBnNum } from "@/lib/translations";
import { getEvidenceDistricts, type EvidenceDistrict } from "@/services/evidence";
import { DistrictEvidence } from "../evidence/DistrictEvidence";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";

interface Props {
  bn: boolean;
  onOpenReport: (pcode: string, name: string) => void;
  /** Switches the page to the labelled simulated scenario. */
  onUseScenario: () => void;
}

const dhakaTime = (iso: string, bn: boolean) => {
  const s = new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Dhaka" });
  return bn ? toBnNum(s) : s;
};

/** "Evidence behind this alert": the panel loads only when the reader opens it. */
function EvidenceDisclosure({ pcode, date, bn }: { pcode: string; date: string; bn: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-3 rounded-xl border border-rk-line bg-rk-page" data-testid={`evidence-disclosure-${pcode}`} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer px-3 py-2 text-[13.5px] font-bold text-rk-forest focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{bn ? "এই সতর্কতার পেছনের প্রমাণ" : "Evidence behind this alert"}</summary>
      <div className="px-3 pb-3 pt-1">{open && <DistrictEvidence pcode={pcode} date={date} bn={bn} />}</div>
    </details>
  );
}

/** Look up any district for the day on screen, including ones with no alert, no forecast, or no model coverage. */
function DistrictLookup({ date, bn, initial }: { date: string; bn: boolean; initial?: string }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const [districts, setDistricts] = useState<EvidenceDistrict[] | "error" | null>(null);
  const [pcode, setPcode] = useState(initial ?? "");
  useEffect(() => { getEvidenceDistricts().then((r) => setDistricts(r.kind === "ok" ? r.data.districts : "error")); }, []);
  return (
    <section aria-labelledby="rk-sa-lookup" className="space-y-2 rounded-2xl border border-rk-line bg-white p-4" data-testid="district-lookup">
      <h2 id="rk-sa-lookup" className="text-[18px] font-extrabold text-rk-forest">{tr("Check any district", "যেকোনো জেলা দেখুন")}</h2>
      <p className="text-[13.5px] text-rk-muted">{tr("See the forecast, the alert decision and the evidence behind them for this day, including districts with no alert.", "এই দিনের পূর্বাভাস, সতর্কতার সিদ্ধান্ত ও তার পেছনের প্রমাণ দেখুন, যেসব জেলায় সতর্কতা নেই সেগুলোও।")}</p>
      {districts === null && <Skeleton className="h-9 w-64 max-w-full" label={tr("Loading districts", "জেলার তালিকা লোড হচ্ছে")} />}
      {districts === "error" && <ErrorState title={tr("The district list could not be loaded.", "জেলার তালিকা লোড করা যায়নি।")} />}
      {Array.isArray(districts) && (
        <label className="block text-[13.5px] font-bold text-rk-forest">
          {tr("District", "জেলা")}
          <select value={pcode} onChange={(e) => setPcode(e.target.value)} className="mt-1 block w-full max-w-xs rounded-xl border border-rk-line bg-white px-3 py-2 text-[14px] font-medium text-rk-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand" data-testid="district-lookup-select">
            <option value="">{tr("Choose a district", "একটি জেলা বেছে নিন")}</option>
            {districts.map((d) => <option key={d.pcode} value={d.pcode}>{d.name}{d.forecast_supported ? "" : tr(" (no model forecast)", " (মডেল পূর্বাভাস নেই)")}</option>)}
          </select>
        </label>
      )}
      {pcode && <div className="pt-1"><DistrictEvidence key={`${pcode}|${date}`} pcode={pcode} date={date} bn={bn} /></div>}
    </section>
  );
}

export function StoredAlerts({ bn, onOpenReport, onUseScenario }: Props) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const num = (v: number | string) => (bn ? toBnNum(String(v)) : String(v));
  const lang = bn ? "bn" : "en";
  const [day, setDay] = useState(() => {
    const q = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("adate") : null;
    return q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : dhakaToday();
  });
  const [list, setList] = useState<Loaded<StoredAlertList> | null>(null);
  const [hist, setHist] = useState<Loaded<AlertHistory> | null>(null);
  const [now] = useState(() => Date.now());

  const load = useCallback((d: string) => {
    setList(null);
    setHist(null);
    getStoredAlerts(d).then(setList);
    getAlertHistory(d).then(setHist);
  }, []);
  useEffect(() => load(day), [day, load]);
  // Where to look when a day has nothing stored (dates only, from GET /alerts/latest; nothing on failure).
  const [latest, setLatest] = useState<LatestDays | null>(null);
  useEffect(() => { getLatestDays().then((r) => r.kind === "ok" && setLatest(r.data)); }, []);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (day === dhakaToday()) url.searchParams.delete("adate"); else url.searchParams.set("adate", day);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [day]);

  const data = list?.kind === "ok" ? list.data : null;
  const state = data ? dayState(data) : null;
  const published = useMemo(() => (data?.alerts ?? []).filter((a) => a.lifecycle?.publishable), [data]);
  const unpublished = useMemo(() => (data?.alerts ?? []).filter((a) => !a.lifecycle?.publishable), [data]);

  const card = (a: StoredAlert) => {
    const lv = LEVELS[levelFromAlert(a.level === "alert" ? "alert" : "watch")];
    const life = a.lifecycle;
    const status = life ? STATUS_WORD[life.status] : null;
    const chance = chanceText(a.probability, bn);
    const assets = a.assets_at_risk?.total?.assets ?? 0;
    // History is loaded separately: when it is not (yet) there, nothing about changes is claimed.
    const events = hist?.kind === "ok" ? hist.data.events.filter((e) => e.alert_id === a.alert_id) : null;
    const last = events && events.length > 0 ? events[events.length - 1] : null;
    const actions = life?.publishable ? ACTIONS[a.level === "alert" ? "danger" : "get_ready"] : null;
    return (
      <li key={a.alert_id} id={`alert-${a.district.pcode}`} className="scroll-mt-24 rounded-2xl border border-rk-line bg-white p-4" style={life?.publishable ? { borderLeft: `6px solid ${lv.color}` } : undefined}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[17px] font-extrabold text-rk-forest">{a.district.name}<span className="ml-2 text-[13px] font-medium text-rk-muted">{a.district.division}</span></h3>
            <p className="text-[13px] text-rk-ink">{tr("For ", "তারিখ: ")}{formatDay(a.target_date, lang)}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full px-2.5 py-0.5 text-[12px] font-bold" style={{ background: lv.soft, color: lv.ink }}>{levelName(a.level)[lang]}</span>
            {status && <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-bold ${life?.publishable ? "bg-rk-brand-soft text-rk-brand-strong" : "bg-rk-secondary text-rk-clay-text"}`}>{status[lang]}</span>}
          </div>
        </div>
        {chance && <p className="mt-2 text-[14px] text-rk-ink">{tr(`The model puts the chance that a satellite pass sees unusual flooding in this district at ${chance}. `, `মডেলের অনুমান: এই জেলায় স্যাটেলাইটের ছবিতে অস্বাভাবিক বন্যা দেখা যাওয়ার সম্ভাবনা ${chance}। `)}<span className="text-rk-muted">{tr("A district-level estimate, not for a house or road.", "জেলাভিত্তিক অনুমান; কোনো বাড়ি বা রাস্তার জন্য নয়।")}</span></p>}
        {life && !life.publishable && (
          <ul className="mt-2 space-y-1">
            {life.reasons.map((r) => <li key={r} className="flex gap-1.5 text-[13.5px] font-semibold text-rk-clay-text"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{reasonText(r, bn)}</li>)}
          </ul>
        )}
        {life?.caveats.map((c) => <p key={c} className="mt-2 text-[13px] text-rk-muted">{CAVEAT[c]?.[lang] ?? c}</p>)}
        <p className="mt-2 text-[13px] font-semibold text-rk-forest">{a.official ? "" : NOT_OFFICIAL[lang]}</p>
        <div className="mt-2 flex flex-wrap gap-1.5" data-testid={`alert-basis-${a.district.pcode}`}>
          <span className="rounded-full bg-rk-secondary px-2.5 py-0.5 text-[12px] font-bold text-rk-forest">{tr("Forecast, not an observation", "পূর্বাভাস, পর্যবেক্ষণ নয়")}</span>
          <span className="rounded-full bg-rk-secondary px-2.5 py-0.5 text-[12px] font-bold text-rk-forest">{tr("Model estimate, district-wide", "মডেলের অনুমান, পুরো জেলার")}</span>
          {last && (last.change === "escalated" || last.change === "created") && <span className="rounded-full bg-rk-warning-soft px-2.5 py-0.5 text-[12px] font-bold text-rk-warning" data-testid={`alert-change-${a.district.pcode}`}>{EVENT_WORD[last.change][lang]} · {dhakaTime(last.at, bn)}</span>}
          {last && last.change === "de_escalated" && <span className="rounded-full bg-rk-secondary px-2.5 py-0.5 text-[12px] font-bold text-rk-forest" data-testid={`alert-change-${a.district.pcode}`}>{EVENT_WORD[last.change][lang]} · {dhakaTime(last.at, bn)}</span>}
        </div>
        <p className="mt-2 text-[13.5px] text-rk-ink" data-testid={`alert-why-${a.district.pcode}`}>
          <span className="font-bold text-rk-forest">{tr("Why it matters: ", "কেন গুরুত্বপূর্ণ: ")}</span>
          {assets > 0
            ? tr(`${assets} registered ${assets === 1 ? "place is" : "places are"} in this district (shelters, clinics, schools and similar). The estimate is for the whole district, not for any one of them.`, `এই জেলায় ${num(assets)}টি নিবন্ধিত স্থান আছে (আশ্রয়কেন্দ্র, ক্লিনিক, স্কুল ইত্যাদি)। অনুমান পুরো জেলার জন্য, এদের কোনো একটির জন্য নয়।`)
            : tr("No registered place in this district is listed here. That does not mean none exist.", "এই জেলার কোনো নিবন্ধিত স্থান এখানে নেই। এর মানে এই নয় যে কিছু নেই।")}
        </p>
        {actions && (
          <div className="mt-2" data-testid={`alert-actions-${a.district.pcode}`}>
            <p className="text-[13.5px] font-bold text-rk-forest">{tr("What you can do", "আপনি কী করতে পারেন")}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13.5px] text-rk-ink">{actions.map((x) => <li key={x.en}>{x[lang]}</li>)}</ul>
          </div>
        )}
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px] text-rk-ink sm:grid-cols-4">
          {life && <div><dt className="font-bold text-rk-forest">{tr("Valid", "প্রযোজ্য")}</dt><dd>{tr("whole day, Bangladesh time", "পুরো দিন, বাংলাদেশ সময়")}</dd></div>}
          <div><dt className="font-bold text-rk-forest">{tr("Issued", "প্রকাশ")}</dt><dd>{dhakaTime(a.issued_at, bn)}</dd></div>
          <div><dt className="font-bold text-rk-forest">{tr("Last changed", "সর্বশেষ পরিবর্তন")}</dt><dd data-testid={`alert-updated-${a.district.pcode}`}>{events === null ? tr("Loading…", "লোড হচ্ছে…") : last ? dhakaTime(last.at, bn) : tr("Not changed since issued", "প্রকাশের পর বদলায়নি")}</dd></div>
          <div><dt className="font-bold text-rk-forest">{tr("Registered assets", "নিবন্ধিত সম্পদ")}</dt><dd>{num(assets)}</dd></div>
          <div className="col-span-2 sm:col-span-1"><dt className="font-bold text-rk-forest">{tr("Source", "সূত্র")}</dt><dd>{a.source} · {a.model_version}</dd></div>
        </dl>
        <button type="button" onClick={() => onOpenReport(a.district.pcode, a.district.name)} className="mt-3 text-[13.5px] font-bold text-rk-brand-strong underline">{tr("Open district report", "জেলার প্রতিবেদন খুলুন")}</button>
        <EvidenceDisclosure pcode={a.district.pcode} date={a.target_date} bn={bn} />
      </li>
    );
  };

  const stale = data && isStale(data, now);

  return (
    <div className="space-y-4" data-testid="stored-alerts">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-rk-heading text-rk-forest">{tr("Real stored forecasts", "আসল সংরক্ষিত পূর্বাভাস")}</h2>
          <p className="mt-0.5 text-rk-small text-rk-muted">{tr("From the forecasts the server has stored. Nothing here is simulated.", "সার্ভারে সংরক্ষিত পূর্বাভাস থেকে। এখানে কিছুই সিমুলেটেড নয়।")}</p>
        </div>
        <div className="inline-flex items-center gap-1 rounded-xl border border-rk-line bg-white px-1.5 py-1" role="group" aria-label={tr("Forecast day", "পূর্বাভাসের দিন")}>
          <button type="button" className="rounded-lg p-1.5 text-rk-forest hover:bg-rk-secondary" onClick={() => setDay(addDays(day, -1))} aria-label={tr("Previous day", "আগের দিন")}><ChevronLeft className="h-4 w-4" /></button>
          <label className="inline-flex items-center gap-1.5 px-1 text-[13px] font-bold text-rk-forest">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">{tr("Day", "দিন")}</span>
            <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="bg-transparent text-[13px] font-bold text-rk-forest" />
          </label>
          <button type="button" className="rounded-lg p-1.5 text-rk-forest hover:bg-rk-secondary" onClick={() => setDay(addDays(day, 1))} aria-label={tr("Next day", "পরের দিন")}><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>

      <p className="rounded-2xl border border-rk-line bg-rk-surface px-4 py-2.5 text-[13.5px] font-semibold text-rk-forest">{NOT_OFFICIAL[lang]} {tr("For official warnings follow the Flood Forecasting and Warning Centre (FFWC) and local announcements.", "সরকারি সতর্কতার জন্য বন্যা পূর্বাভাস ও সতর্কীকরণ কেন্দ্র (এফএফডব্লিউসি) ও স্থানীয় ঘোষণা অনুসরণ করুন।")}</p>

      {list === null && <div className="space-y-3" aria-busy="true"><Skeleton className="h-6 w-64" label={tr("Loading alerts", "সতর্কবার্তা লোড হচ্ছে")} /><Skeleton className="h-32 w-full" /><Skeleton className="h-32 w-full" /></div>}

      {list?.kind === "error" && (
        <ErrorState title={tr("Alerts could not be loaded.", "সতর্কবার্তা লোড করা যায়নি।")} onRetry={() => load(day)} retryLabel={tr("Try again", "আবার চেষ্টা করুন")}>
          {tr("This does not mean there is no risk, and no saved or simulated data is shown in its place. In danger call 999.", "এর মানে ঝুঁকি নেই তা নয়, আর এর বদলে কোনো সংরক্ষিত বা সিমুলেটেড তথ্য দেখানো হচ্ছে না। বিপদে ৯৯৯ নম্বরে ফোন করুন।")}
        </ErrorState>
      )}

      {list?.kind === "none" && (
        <EmptyState
          title={tr(`No forecast is stored for ${formatDay(day, lang)}.`, `${formatDay(day, lang)} তারিখের কোনো পূর্বাভাস সংরক্ষিত নেই।`)}
          action={
            <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {latest?.latest_day_with_alerts && latest.latest_day_with_alerts !== day && (
                <button type="button" data-testid="latest-alert-day" onClick={() => setDay(latest.latest_day_with_alerts!)} className="inline-flex min-h-[40px] items-center rounded-xl bg-rk-brand px-3 font-bold text-white hover:bg-rk-brand-strong">
                  {tr(`Show the latest day with real warnings (${formatDay(latest.latest_day_with_alerts, lang)})`, `আসল সতর্কতা থাকা সর্বশেষ দিন দেখুন (${formatDay(latest.latest_day_with_alerts, lang)})`)}
                </button>
              )}
              <button type="button" onClick={onUseScenario} className="font-bold text-rk-brand-strong underline">{tr("View the simulated scenario instead (not real conditions)", "এর বদলে সিমুলেটেড পরিস্থিতি দেখুন (বাস্তব অবস্থা নয়)")}</button>
            </span>
          }
        >
          {tr("That is missing information, not low risk. Try another day, or follow official warnings.", "এটি তথ্যের অভাব, কম ঝুঁকি নয়। অন্য দিন দেখুন, অথবা সরকারি সতর্কতা অনুসরণ করুন।")}
        </EmptyState>
      )}

      {data && state && (
        <>
          {state.kind === "withheld_day" && (
            <div role="note" className="flex gap-2 rounded-2xl border border-rk-warning-accent bg-rk-warning-soft px-4 py-3 text-[14px] text-rk-ink">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rk-warning" aria-hidden="true" />
              <p><strong className="font-bold text-rk-forest">{NOT_PUBLISHED_SEASON[lang]}</strong> {tr("The model was tested on April to November only, so its output for this day is shown for information and is not published as a warning.", "মডেল শুধু এপ্রিল থেকে নভেম্বরের ওপর পরীক্ষিত, তাই এই দিনের ফল তথ্য হিসেবে দেখানো হচ্ছে, সতর্কতা হিসেবে প্রকাশ করা হচ্ছে না।")}</p>
            </div>
          )}
          {state.kind === "past_day" && <p role="note" className="rounded-2xl border border-rk-line bg-rk-page px-4 py-3 text-[14px] text-rk-ink">{tr("This day is over. These forecasts are shown as a record, not as current alerts.", "এই দিনটি শেষ। এই পূর্বাভাস রেকর্ড হিসেবে দেখানো হচ্ছে, চলমান সতর্কতা হিসেবে নয়।")}</p>}
          {stale && <p role="note" className="rounded-2xl border border-rk-warning-accent bg-rk-warning-soft px-4 py-3 text-[14px] text-rk-ink">{tr(`These forecasts were issued ${hoursSince(data.issued_at, now)} hours ago and may be out of date.`, `এই পূর্বাভাস ${num(hoursSince(data.issued_at, now) ?? 0)} ঘণ্টা আগে প্রকাশিত, তাই পুরোনো হতে পারে।`)}</p>}

          <dl className="grid grid-cols-2 gap-x-5 gap-y-2 rounded-2xl border border-rk-line bg-white px-4 py-3 text-[13px] lg:grid-cols-4">
            <div><dt className="font-bold text-rk-forest">{tr("Forecast for", "পূর্বাভাস")}</dt><dd>{formatDay(data.target_date, lang)}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Issued", "প্রকাশ")}</dt><dd>{data.issued_at ? dhakaTime(data.issued_at, bn) : "—"}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Built from data through", "তথ্য যতদিন পর্যন্ত")}</dt><dd>{data.data_through ? formatDay(data.data_through, lang) : "—"}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Model", "মডেল")}</dt><dd className="break-all">{data.model_version}</dd></div>
          </dl>

          {data.count > 0 && (() => {
            const danger = published.filter((a) => a.level === "alert");
            const ready = published.filter((a) => a.level !== "alert");
            const tiles = [
              { key: "danger", n: danger.length, Icon: OctagonAlert, color: LEVELS.danger.color, soft: LEVELS.danger.soft, ink: LEVELS.danger.ink, en: "Danger", bn: "বিপদ" },
              { key: "ready", n: ready.length, Icon: TriangleAlert, color: LEVELS.get_ready.color, soft: LEVELS.get_ready.soft, ink: LEVELS.get_ready.ink, en: "Get ready", bn: "প্রস্তুত থাকুন" },
              { key: "held", n: unpublished.length, Icon: CircleSlash, color: "#6B7A70", soft: "#F1EFE8", ink: "#4F5F53", en: "Not published", bn: "প্রকাশিত নয়" },
            ];
            const chips = [...danger, ...ready, ...unpublished];
            return (
              <section aria-label={tr("This day at a glance", "এই দিন এক নজরে")} data-testid="alerts-glance" className="rounded-2xl border border-rk-line bg-white p-4">
                <ul className="grid grid-cols-3 gap-2.5">
                  {tiles.map(({ key, n, Icon, color, soft, ink, en, bn: b }) => (
                    <li key={key} className="flex items-center gap-3 rounded-xl p-3" style={{ background: soft }} data-testid={`glance-${key}`}>
                      <Icon className="hidden h-8 w-8 shrink-0 sm:block" style={{ color }} aria-hidden="true" />
                      <div>
                        <p className="font-display text-[26px] font-extrabold leading-none" style={{ color: ink }}>{num(n)}</p>
                        <p className="mt-1 text-[12.5px] font-bold" style={{ color: ink }}>{bn ? b : en}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-[12.5px] font-bold text-rk-muted">
                  {tr("Jump to a district", "জেলায় যান")}
                  {unpublished.length > 0 && <span className="font-medium">{tr(" · dashed: forecast level, not published", " · ড্যাশ দাগ: পূর্বাভাসের স্তর, প্রকাশিত নয়")}</span>}
                </p>
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {chips.map((a) => {
                    const pub = !!a.lifecycle?.publishable;
                    const lv = LEVELS[a.level === "alert" ? "danger" : "get_ready"];
                    const Icon = a.level === "alert" ? OctagonAlert : TriangleAlert;
                    return (
                      <li key={a.alert_id}>
                        <a href={`#alert-${a.district.pcode}`} className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 text-[13px] font-bold hover:shadow-sm" style={pub ? { borderColor: lv.color, background: lv.soft, color: lv.ink } : { borderColor: lv.color, borderStyle: "dashed", color: "#4F5F53" }}>
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          {a.district.name}
                          <span className="sr-only">{` (${levelName(a.level)[lang]}${pub ? "" : tr(", not published", ", প্রকাশিত নয়")})`}</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })()}

          {data.count === 0 ? (
            <EmptyState title={tr("No district reached Get ready in this forecast.", "এই পূর্বাভাসে কোনো জেলা “প্রস্তুত থাকুন” স্তরে পৌঁছায়নি।")}>
              {tr(`The model covers ${data.districts_predicted} of 64 districts. The other ${64 - data.districts_predicted} are not covered, and that is not the same as low risk.`, `মডেল ৬৪টির মধ্যে ${num(data.districts_predicted)}টি জেলা কভার করে। বাকি ${num(64 - data.districts_predicted)}টি কভার করে না, এবং তার মানে কম ঝুঁকি নয়।`)}
            </EmptyState>
          ) : null}

          {published.length > 0 && (
            <section aria-labelledby="rk-sa-pub">
              <h2 id="rk-sa-pub" className="mb-2 text-[18px] font-extrabold text-rk-forest">{tr(`Active alerts (${published.length})`, `চলমান সতর্কবার্তা (${num(published.length)})`)}</h2>
              <ul className="space-y-3">{published.map(card)}</ul>
            </section>
          )}
          {unpublished.length > 0 && (
            <section aria-labelledby="rk-sa-unpub">
              <h2 id="rk-sa-unpub" className="mb-2 text-[18px] font-extrabold text-rk-forest">{tr(`Not published (${unpublished.length})`, `প্রকাশিত নয় (${num(unpublished.length)})`)}</h2>
              <ul className="space-y-3">{unpublished.map(card)}</ul>
            </section>
          )}
        </>
      )}

      {(list?.kind === "ok" || list?.kind === "none") && <DistrictLookup date={day} bn={bn} />}

      {list?.kind === "ok" && (
        <details className="rounded-2xl border border-rk-line bg-white" data-testid="alert-history">
          <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-[15px] font-bold text-rk-forest focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand"><History className="h-4 w-4" aria-hidden="true" />{tr("How these alerts changed", "এই সতর্কবার্তা কীভাবে বদলেছে")}</summary>
          <div className="px-4 pb-4">
            {hist === null && <Skeleton className="h-10 w-full" label={tr("Loading history", "ইতিহাস লোড হচ্ছে")} />}
            {hist?.kind === "error" && <ErrorState title={tr("The history could not be loaded.", "ইতিহাস লোড করা যায়নি।")} />}
            {hist?.kind === "none" && <EmptyState title={tr("No history is stored for this day.", "এই দিনের কোনো ইতিহাস সংরক্ষিত নেই।")} />}
            {hist?.kind === "ok" && hist.data.events.length === 0 && (
              <EmptyState title={tr("No changes recorded.", "কোনো পরিবর্তন নথিভুক্ত নেই।")}>
                {hist.data.predictions_stored ? tr("The forecasts for this day have not changed level since they were first issued.", "এই দিনের পূর্বাভাসের স্তর প্রথম প্রকাশের পর বদলায়নি।") : tr("No forecast was stored for this day.", "এই দিনের কোনো পূর্বাভাস সংরক্ষিত ছিল না।")}
              </EmptyState>
            )}
            {hist?.kind === "ok" && hist.data.events.length > 0 && (
              <ol className="space-y-2">
                {hist.data.events.map((e) => (
                  <li key={`${e.alert_id}|${e.at}|${e.change}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-l-4 border-rk-brand/70 pl-3 text-[13.5px]">
                    <span className="font-bold text-rk-forest">{EVENT_WORD[e.change][lang]}</span>
                    <span className="text-rk-ink">{eventSentence(e, bn)}</span>
                    <time dateTime={e.at} className="text-rk-muted">{dhakaTime(e.at, bn)}</time>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
