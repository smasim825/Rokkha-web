import { Bot, ListChecks } from "lucide-react";
import { ANSWER_LABEL, QUICK } from "../../lib/sosQuick";
import type { SosRequest } from "../../services/rescue";

/**
 * What the sender answered, exactly as given, and — kept visibly apart — a machine-written summary.
 * The summary is a reading aid. It never sets priority, assigns a team or rejects anything.
 */
export default function RequestAnswers({ request, bn }: { request: Pick<SosRequest, "quick_answers" | "ai_summary">; bn: boolean }) {
  const tr = (en: string, b: string) => (bn ? b : en);
  const answers = request.quick_answers;
  const summary = request.ai_summary;
  if (!answers && !summary) return null;
  // Worked out from the answers themselves, never by the model.
  const missing = QUICK.filter((q) => !answers?.[q.id]);

  return (
    <div className="space-y-2">
      {answers && (
        <section aria-label={tr("Sender's answers", "প্রেরকের উত্তর")} className="rounded-lg border border-rk-line bg-rk-page px-3 py-2">
          <h4 className="flex items-center gap-1.5 text-xs font-bold text-rk-muted">
            <ListChecks className="w-3.5 h-3.5" aria-hidden />
            {tr("Sender's answers (original)", "প্রেরকের উত্তর (মূল)")}
          </h4>
          <ul className="mt-1 space-y-0.5 text-sm">
            {QUICK.map((q) => {
              const value = answers[q.id];
              return (
                <li key={q.id} className="flex flex-wrap justify-between gap-x-3">
                  <span className={value ? "" : "text-rk-muted"}>{tr(q.shortEn, q.shortBn)}</span>
                  <b className={value === "yes" ? "text-rk-danger" : value ? "" : "font-normal text-rk-muted"}>
                    {value ? tr(ANSWER_LABEL[value].en, ANSWER_LABEL[value].bn) : tr("Not answered", "উত্তর দেননি")}
                  </b>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {summary && (
        <section aria-label={tr("AI summary", "এআই সারাংশ")} className="rounded-lg border border-dashed border-rk-line px-3 py-2">
          <h4 className="flex items-center gap-1.5 text-xs font-bold text-rk-muted">
            <Bot className="w-3.5 h-3.5" aria-hidden />
            {tr("AI-written summary (not a decision)", "এআই-লেখা সারাংশ (সিদ্ধান্ত নয়)")}
          </h4>
          {summary.status === "ready" && summary.text ? (
            <p className="mt-1 text-sm">{summary.text}</p>
          ) : (
            <p className="mt-1 text-sm text-rk-muted">
              {tr("No AI summary could be made. The original answers above are complete.", "এআই সারাংশ তৈরি করা যায়নি। ওপরের মূল উত্তরই সম্পূর্ণ।")}
            </p>
          )}
          {missing.length > 0 && (
            <p className="mt-1.5 text-xs text-rk-muted" data-testid="briefing-missing">
              <b>{tr("Not reported:", "জানানো হয়নি:")}</b> {missing.map((q) => tr(q.shortEn, q.shortBn)).join(", ")}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
