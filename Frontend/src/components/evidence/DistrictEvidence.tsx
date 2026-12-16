"use client";

// Everything Rokkha knows about one district on one day, with where each piece comes from: the stored forecast, the alert
// decision, the environmental evidence and how far the data can be trusted. It reads GET /evidence/districts/{pcode}, whose
// forecast and alert parts are the same stored records the Alerts page shows. Nothing is simulated or filled in.

import React, { useCallback, useEffect, useState } from "react";
import { CircleAlert, History, ShieldAlert } from "lucide-react";
import { getDistrictEvidence, type DistrictEvidence as Evidence, type EvidenceItem } from "@/services/evidence";
import type { Loaded } from "@/services/alerts";
import { EVENT_WORD, NOT_OFFICIAL, STATUS_WORD, eventSentence, levelName, reasonText } from "@/lib/alertText";
import { ITEM_TITLE, KIND_LABEL, SOURCE_NAME, SOURCE_STATUS, STATUS_LABEL, STATUS_TONE, ageText, forecastLine, itemLimits, itemSummary, noteText, relevanceText, trustAsOf, trustSummary } from "@/lib/evidenceText";
import { LINK_LABEL, linkSentence } from "@/lib/riverLinkText";
import { formatDay } from "@/lib/dates";
import { LEVELS, levelFromAlert } from "@/lib/levels";
import { toBnNum } from "@/lib/translations";
import { EmptyState, ErrorState, Skeleton } from "../rk/States";
import { SpatialFacts } from "./SpatialFacts";

interface Props {
  pcode: string;
  /** The forecast day, YYYY-MM-DD (Bangladesh time). */
  date: string;
  bn: boolean;
  /** Called with what the panel loaded, for tests and parents that want the ids. */
  onLoaded?: (e: Evidence) => void;
}

const dhakaTime = (iso: string, bn: boolean) => {
  const s = new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Dhaka" });
  return bn ? toBnNum(s) : s;
};

export function DistrictEvidence({ pcode, date, bn, onLoaded }: Props) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const lang = bn ? "bn" : "en";
  const [res, setRes] = useState<Loaded<Evidence> | null>(null);

  const load = useCallback(() => {
    setRes(null);
    getDistrictEvidence(pcode, date).then((r) => { setRes(r); if (r.kind === "ok") onLoaded?.(r.data); });
  }, [pcode, date, onLoaded]);
  useEffect(() => { load(); }, [load]);

  if (res === null) return <div className="space-y-2" aria-busy="true" data-testid="evidence-loading"><Skeleton className="h-5 w-48" label={tr("Loading evidence", "প্রমাণ লোড হচ্ছে")} /><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div>;
  if (res.kind === "error") return <div data-testid="evidence-error"><ErrorState title={tr("The evidence could not be loaded.", "প্রমাণ লোড করা যায়নি।")} onRetry={load} retryLabel={tr("Try again", "আবার চেষ্টা করুন")}>{tr("This does not mean there is no risk. In danger call 999.", "এর মানে ঝুঁকি নেই তা নয়। বিপদে ৯৯৯ নম্বরে ফোন করুন।")}</ErrorState></div>;
  if (res.kind === "none") return <div data-testid="evidence-unknown"><EmptyState title={tr("This district was not found.", "এই জেলা খুঁজে পাওয়া যায়নি।")} /></div>;

  const e = res.data;
  const f = e.forecast;
  const a = e.alert;
  const lv = f.level === "alert" || f.level === "watch" ? LEVELS[levelFromAlert(f.level)] : null;
  const readiness = e.data_trust.readiness;
  const notes = f.input_quality?.notes ?? [];

  const itemCard = (it: EvidenceItem) => {
    const limits = itemLimits(it, bn);
    const link = it.technical.link ?? null;
    return (
      <li key={it.id} data-testid={`evidence-${it.id}`} className="rounded-2xl border border-rk-line bg-white p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <h4 className="min-w-0 text-[15px] font-extrabold text-rk-forest">{ITEM_TITLE[it.id][lang]}</h4>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full bg-rk-secondary px-2 py-0.5 text-[11.5px] font-bold text-rk-forest">{KIND_LABEL[it.kind][lang]}</span>
            <span data-testid={`evidence-${it.id}-status`} className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold ${STATUS_TONE[it.status]}`}>{STATUS_LABEL[it.status][lang]}</span>
          </div>
        </div>
        <p className="mt-1.5 text-[14px] text-rk-ink">{itemSummary(it, bn)}</p>
        {it.id === "river" && it.status !== "missing" && (
          <p className="mt-1 text-[13px] text-rk-muted">
            <span className="mr-1.5 rounded-full bg-rk-warning-soft px-2 py-0.5 text-[11px] font-bold text-rk-warning">{LINK_LABEL[link?.class ?? "unavailable"][lang]}</span>
            {linkSentence(link, bn)}
          </p>
        )}
        <details className="group mt-2">
          <summary className="cursor-pointer text-[13px] font-bold text-rk-brand-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("Source and limits", "সূত্র ও সীমাবদ্ধতা")}</summary>
          <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 text-[12.5px] text-rk-ink sm:grid-cols-2">
            <div><dt className="font-bold text-rk-forest">{tr("Applies to", "প্রযোজ্য")}</dt><dd>{relevanceText(it, bn)}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Describes", "যে দিনের")}</dt><dd>{it.observed_at ? <>{formatDay(it.observed_at.slice(0, 10), lang)}{typeof it.freshness?.age_days_at_target === "number" ? ` · ${ageText(it.freshness.age_days_at_target, bn)}` : ""}</> : tr("not dated", "তারিখ নেই")}</dd></div>
            <div className="sm:col-span-2"><dt className="font-bold text-rk-forest">{tr("Source", "সূত্র")}</dt><dd className="break-words">{it.source}</dd></div>
            <div className="sm:col-span-2"><dt className="font-bold text-rk-forest">{tr("Keep in mind", "মনে রাখুন")}</dt><dd><ul className="list-disc space-y-0.5 pl-4">{limits.map((l) => <li key={l}>{l}</li>)}</ul></dd></div>
            {it.technical.data_class && <div><dt className="font-bold text-rk-forest">{tr("Data class", "তথ্যের ধরন")}</dt><dd className="break-all font-mono text-[12px]">{it.technical.data_class}</dd></div>}
            <div><dt className="font-bold text-rk-forest">{tr("Used by the forecast", "পূর্বাভাসে ব্যবহৃত")}</dt><dd>{it.technical.used_in_forecast ? tr("Yes", "হ্যাঁ") : tr("No, shown for context", "না, প্রেক্ষাপটের জন্য")}</dd></div>
          </dl>
        </details>
      </li>
    );
  };

  return (
    <div className="space-y-3" data-testid="district-evidence">
      <p className="text-[13px] font-semibold text-rk-forest">{NOT_OFFICIAL[lang]}</p>

      {/* 1. Forecast */}
      <section aria-labelledby={`rk-ev-f-${pcode}`} data-testid="evidence-forecast" className="rounded-2xl border border-rk-line bg-white p-3.5" style={lv ? { borderLeft: `6px solid ${lv.color}` } : undefined}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`rk-ev-f-${pcode}`} className="text-[16px] font-extrabold text-rk-forest">{tr("Forecast", "পূর্বাভাস")} · {formatDay(f.target_date, lang)}</h3>
          {f.status === "available" && f.level && <span className="rounded-full px-2.5 py-0.5 text-[12px] font-bold" style={lv ? { background: lv.soft, color: lv.ink } : undefined}>{levelName(f.level)[lang]}</span>}
          {f.status !== "available" && <span className="rounded-full bg-rk-secondary px-2.5 py-0.5 text-[12px] font-bold text-rk-muted" data-testid="evidence-forecast-none">{tr("No forecast", "পূর্বাভাস নেই")}</span>}
        </div>
        <p className="mt-1.5 text-[14px] text-rk-ink">{forecastLine(f, bn)}</p>
        {f.status === "available" && (
          <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px] text-rk-ink sm:grid-cols-4">
            <div><dt className="font-bold text-rk-forest">{tr("Issued", "প্রকাশ")}</dt><dd>{f.issued_at ? dhakaTime(f.issued_at, bn) : "—"}</dd></div>
            <div><dt className="font-bold text-rk-forest">{tr("Data through", "তথ্য যতদিন পর্যন্ত")}</dt><dd>{f.data_through ? formatDay(f.data_through, lang) : "—"}</dd></div>
            <div className="col-span-2 sm:col-span-1"><dt className="font-bold text-rk-forest">{tr("Model", "মডেল")}</dt><dd className="break-all">{f.model_version}</dd></div>
            <div className="col-span-2 sm:col-span-1"><dt className="font-bold text-rk-forest">{tr("Forecast ID", "পূর্বাভাস আইডি")}</dt><dd className="break-all font-mono text-[12px]" data-testid="evidence-prediction-id">{f.prediction_id}</dd></div>
          </dl>
        )}
        {notes.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-[13px] text-rk-muted" data-testid="evidence-input-notes">
            {notes.map((n) => <li key={n} className="flex gap-1.5"><CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{noteText(n, bn)}</li>)}
          </ul>
        )}
      </section>

      {/* 2. Alert decision */}
      <section aria-labelledby={`rk-ev-a-${pcode}`} data-testid="evidence-alert" className="rounded-2xl border border-rk-line bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`rk-ev-a-${pcode}`} className="text-[16px] font-extrabold text-rk-forest">{tr("Alert decision", "সতর্কতার সিদ্ধান্ত")}</h3>
          <span data-testid="evidence-alert-status" className={`rounded-full px-2.5 py-0.5 text-[12px] font-bold ${a.status === "active" ? "bg-rk-brand-soft text-rk-brand-strong" : "bg-rk-secondary text-rk-clay-text"}`}>
            {a.status === "none" ? tr("No alert", "কোনো সতর্কতা নেই") : a.status === "unavailable" ? tr("No decision", "সিদ্ধান্ত নেই") : STATUS_WORD[a.status][lang]}
          </span>
        </div>
        <p className="mt-1.5 text-[14px] text-rk-ink">
          {a.status === "none" ? tr("The forecast is below the Get ready line, so no alert was issued.", "পূর্বাভাস “প্রস্তুত থাকুন” রেখার নিচে, তাই কোনো সতর্কতা জারি হয়নি।")
            : a.status === "unavailable" ? tr("Without a forecast there is no alert decision for this day. That is not the same as no risk.", "পূর্বাভাস না থাকায় এই দিনের জন্য সতর্কতার সিদ্ধান্ত নেই। এটি ঝুঁকি না থাকার সমান নয়।")
            : tr(`Alert level: ${levelName(a.level)[lang]}. Its ID is below.`, `সতর্কতার স্তর: ${levelName(a.level)[lang]}। আইডি নিচে।`)}
        </p>
        {a.lifecycle && !a.lifecycle.publishable && (
          <ul className="mt-1.5 space-y-1" data-testid="evidence-alert-reasons">
            {a.lifecycle.reasons.map((r) => <li key={r} className="flex gap-1.5 text-[13.5px] font-semibold text-rk-clay-text"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{reasonText(r, bn)}</li>)}
          </ul>
        )}
        {a.alert_id && <p className="mt-1.5 break-all text-[12.5px] text-rk-ink"><span className="font-bold text-rk-forest">{tr("Alert ID", "সতর্কতা আইডি")}: </span><span className="font-mono text-[12px]" data-testid="evidence-alert-id">{a.alert_id}</span></p>}
        {a.history.length > 0 && (
          <ol className="mt-2 space-y-1.5" data-testid="evidence-alert-history" aria-label={tr("Changes to this alert", "এই সতর্কতার পরিবর্তন")}>
            {a.history.map((h) => (
              <li key={`${h.at}|${h.change}`} className="flex flex-wrap items-baseline gap-x-2.5 border-l-4 border-rk-brand/70 pl-2.5 text-[13px]">
                <History className="h-3.5 w-3.5 self-center text-rk-muted" aria-hidden="true" />
                <span className="font-bold text-rk-forest">{EVENT_WORD[h.change][lang]}</span>
                <span className="text-rk-ink">{eventSentence(h, bn)}</span>
                <time dateTime={h.at} className="text-rk-muted">{dhakaTime(h.at, bn)}</time>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* 3. Environmental evidence */}
      <section aria-labelledby={`rk-ev-e-${pcode}`}>
        <h3 id={`rk-ev-e-${pcode}`} className="mb-1.5 text-[16px] font-extrabold text-rk-forest">{tr("Evidence from the environment", "পরিবেশের প্রমাণ")}</h3>
        {e.evidence.length === 0 ? <EmptyState title={tr("No evidence is available for this district.", "এই জেলার জন্য কোনো প্রমাণ নেই।")} /> : <ul className="space-y-2.5">{e.evidence.map(itemCard)}</ul>}
        {e.missing.length > 0 && <p className="mt-2 text-[13px] text-rk-muted" data-testid="evidence-missing">{tr("Not available for this day: ", "এই দিনের জন্য নেই: ")}{e.missing.map((m) => ITEM_TITLE[m as EvidenceItem["id"]]?.[lang] ?? m).join(", ")}{tr(". Missing is not zero.", "। অনুপস্থিত মানে শূন্য নয়।")}</p>}
      </section>

      {/* 4. Geography: river link strength, the one rain cell, terrain */}
      <section aria-label={tr("Geography", "ভূগোল")} data-testid="evidence-geography"><SpatialFacts pcode={pcode} bn={bn} compact /></section>

      {/* 5. Data trust */}
      <section aria-labelledby={`rk-ev-t-${pcode}`} data-testid="evidence-trust" className="rounded-2xl border border-rk-line bg-rk-surface p-3.5">
        <h3 id={`rk-ev-t-${pcode}`} className="text-[16px] font-extrabold text-rk-forest">{tr("How far the data can be trusted", "তথ্য কতটা নির্ভরযোগ্য")}</h3>
        <p className="mt-1 text-[14px] text-rk-ink" data-testid="evidence-trust-summary">{trustSummary(readiness, bn)}</p>
        {trustAsOf(readiness.target_date, e.target_date, bn) && <p className="mt-1 text-[13px] text-rk-muted" data-testid="evidence-trust-asof">{trustAsOf(readiness.target_date, e.target_date, bn)}</p>}
        <details className="mt-2">
          <summary className="cursor-pointer text-[13px] font-bold text-rk-brand-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-rk-brand">{tr("Each data source", "প্রতিটি তথ্যসূত্র")}</summary>
          <ul className="mt-2 space-y-1.5">
            {e.data_trust.sources.map((s) => (
              <li key={s.source_id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px]">
                <span className="font-bold text-rk-forest">{SOURCE_NAME[s.source_id]?.[lang] ?? s.label}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-bold ${s.status === "fresh" ? "bg-rk-success-soft text-rk-success" : s.status === "stale" ? "bg-rk-warning-soft text-rk-warning" : "bg-rk-secondary text-rk-muted"}`}>{SOURCE_STATUS[s.status][lang]}</span>
                {s.age_days != null && <span className="text-rk-muted">{ageText(s.age_days, bn)}</span>}
                {s.last_error?.after_last_success && <span className="text-rk-warning">{tr("last update failed", "সর্বশেষ হালনাগাদ ব্যর্থ")}</span>}
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}
