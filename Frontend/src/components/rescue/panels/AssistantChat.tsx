"use client";

import React, { useRef, useState } from "react";
import { Loader2, RefreshCw, Send } from "lucide-react";
import { askAssistant, type AskReason, type AskResult } from "@/services/assistant";
import { BTN_SOFT, makeTr } from "./ccShared";

// A coordinator's question, answered by Groq from records the SERVER collects. Kept visibly apart from the rule-built
// briefing above it: this part is written by a language model, is advisory, and says what it was based on.

const SUGGESTIONS: { en: string; bn: string }[] = [
  { en: "Which district needs the most attention?", bn: "কোন জেলায় সবচেয়ে বেশি নজর দরকার?" },
  { en: "Which requests are still unassigned?", bn: "কোন অনুরোধে এখনো দল দেওয়া হয়নি?" },
  { en: "Why is the most urgent request critical?", bn: "সবচেয়ে জরুরি অনুরোধটি কেন সংকটাপন্ন?" },
  { en: "Which rescue teams are available?", bn: "কোন উদ্ধার দল খালি আছে?" },
  { en: "What information is missing?", bn: "কোন তথ্য অনুপস্থিত?" },
  { en: "Summarise the current situation.", bn: "বর্তমান পরিস্থিতির সারসংক্ষেপ দিন।" },
  { en: "What should I investigate next?", bn: "এরপর আমার কী খতিয়ে দেখা উচিত?" },
];

const REASON: Record<Exclude<AskReason, "ok">, { en: string; bn: string; retry: boolean }> = {
  not_configured: { en: "The AI is not set up on this server. The briefing above still works.", bn: "এই সার্ভারে এআই চালু নেই। ওপরের সারসংক্ষেপ কাজ করছে।", retry: false },
  timeout: { en: "The AI took too long to answer.", bn: "এআই উত্তর দিতে বেশি সময় নিয়েছে।", retry: true },
  unavailable: { en: "The AI service could not be reached.", bn: "এআই সেবায় পৌঁছানো যায়নি।", retry: true },
  rejected: { en: "The AI's answer was not shown because it did not match the records. Try asking in another way.", bn: "এআইয়ের উত্তর রেকর্ডের সঙ্গে মেলেনি, তাই দেখানো হয়নি। অন্যভাবে জিজ্ঞাসা করুন।", retry: true },
  rate_limited: { en: "Too many questions in a short time. Wait a minute and try again.", bn: "অল্প সময়ে অনেক প্রশ্ন। এক মিনিট পরে আবার চেষ্টা করুন।", retry: true },
  forbidden: { en: "Only a coordinator account can ask the assistant. Sign in again if your session ended.", bn: "শুধু সমন্বয়কারীর অ্যাকাউন্ট সহকারীকে প্রশ্ন করতে পারে। সেশন শেষ হলে আবার লগইন করুন।", retry: false },
  network: { en: "No connection to the server.", bn: "সার্ভারের সঙ্গে সংযোগ নেই।", retry: true },
};

const KIND: Record<string, { en: string; bn: string }> = {
  observed: { en: "live reports", bn: "লাইভ রিপোর্ট" },
  model_estimate: { en: "model estimate", bn: "মডেলের অনুমান" },
  simulated: { en: "simulated", bn: "সিমুলেটেড" },
};

interface Turn { id: number; question: string; result: AskResult | null }

export function AssistantChat({ bn }: { bn: boolean }) {
  const tr = makeTr(bn);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const ask = async (question: string, replaceId?: number) => {
    const q = question.trim();
    if (q.length < 2 || busy) return;
    const id = replaceId ?? ++seq.current;
    setBusy(true);
    setText("");
    setTurns((t) => (replaceId ? t.map((x) => (x.id === id ? { ...x, result: null } : x)) : [...t, { id, question: q, result: null }]));
    const result = await askAssistant(q, bn);
    setTurns((t) => t.map((x) => (x.id === id ? { ...x, result } : x)));
    setBusy(false);
  };

  const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString(bn ? "bn-BD" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }) : null);

  return (
    <section data-testid="assistant-chat" aria-label={tr("Ask Rokkha", "রক্ষাকে জিজ্ঞাসা করুন")} className="mb-3 rounded-xl border border-rk-line bg-white p-3">
      <h3 className={`text-xs font-extrabold text-rk-forest ${bn ? "" : "uppercase tracking-wide"}`}>{tr("Ask Rokkha", "রক্ষাকে জিজ্ঞাসা করুন")}</h3>
      <p className={`mt-1 text-rk-muted ${bn ? "text-xs leading-relaxed" : "text-[11px]"}`}>
        {tr("Answers are written by an AI from the current records on the server (no names or phone numbers). It only advises: it cannot assign a team or change anything.", "উত্তর লেখে একটি এআই, সার্ভারের বর্তমান রেকর্ড থেকে (কারও নাম বা ফোন নম্বর ছাড়া)। এটি শুধু পরামর্শ দেয়: দল দিতে বা কিছু বদলাতে পারে না।")}
      </p>

      {turns.length === 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={tr("Suggested questions", "প্রস্তাবিত প্রশ্ন")}>
          {SUGGESTIONS.map((s) => (
            <li key={s.en}>
              <button type="button" disabled={busy} onClick={() => void ask(bn ? s.bn : s.en)} className={`rounded-full border border-rk-line bg-rk-soft/40 px-2.5 py-1 text-left font-semibold text-rk-forest hover:bg-rk-soft disabled:opacity-60 ${bn ? "text-xs" : "text-[11px]"}`}>
                {bn ? s.bn : s.en}
              </button>
            </li>
          ))}
        </ul>
      )}

      {turns.length > 0 && (
        <ol className="mt-2 space-y-2.5" aria-live="polite">
          {turns.map((t) => {
            const r = t.result;
            const why = r && r.source !== "ai" ? REASON[(r.reason === "ok" ? "unavailable" : r.reason) as Exclude<AskReason, "ok">] : null;
            return (
              <li key={t.id} data-testid="chat-turn">
                <p className={`rounded-lg bg-rk-soft/60 px-2.5 py-1.5 font-semibold text-rk-forest ${bn ? "text-[13px]" : "text-xs"}`}>{t.question}</p>
                {!r && (
                  <p role="status" className={`mt-1.5 flex items-center gap-1.5 text-rk-muted ${bn ? "text-xs" : "text-[11px]"}`}>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{tr("Reading the current records…", "বর্তমান রেকর্ড পড়া হচ্ছে…")}
                  </p>
                )}
                {r?.source === "ai" && (
                  <div data-testid="chat-answer" className="mt-1.5 rounded-lg border border-rk-line border-l-4 border-l-rk-brand bg-white px-2.5 py-2">
                    <p className={`mb-1 font-bold text-rk-brand ${bn ? "text-xs" : "text-[10.5px] uppercase tracking-wide"}`}>{tr("AI explanation · advisory", "এআইয়ের ব্যাখ্যা · শুধু পরামর্শ")}</p>
                    <p className={`whitespace-pre-line text-rk-ink ${bn ? "text-[13px] leading-relaxed" : "text-xs leading-snug"}`}>{r.text}</p>
                    <p data-testid="chat-basis" className={`mt-1.5 border-t border-rk-line pt-1.5 text-rk-muted ${bn ? "text-xs leading-relaxed" : "text-[10.5px]"}`}>
                      {tr("Based on: ", "ভিত্তি: ")}
                      {r.sections.map((s) => `${bn ? labelBn(s.label) : s.label} (${(KIND[s.kind] ?? KIND.observed)[bn ? "bn" : "en"]})`).join(", ")}
                      {clock(r.generated_at) ? tr(` · read at ${clock(r.generated_at)}`, ` · পড়া হয়েছে ${clock(r.generated_at)}-এ`) : ""}
                      {tr(". Check it against the lists.", "। তালিকার সঙ্গে মিলিয়ে নিন।")}
                    </p>
                  </div>
                )}
                {why && (
                  <div role="alert" data-testid="chat-error" className={`mt-1.5 rounded-lg bg-rk-warning-soft px-2.5 py-2 text-rk-warning ${bn ? "text-xs leading-relaxed" : "text-[11px]"}`}>
                    {bn ? why.bn : why.en}
                    {why.retry && (
                      <button type="button" disabled={busy} onClick={() => void ask(t.question, t.id)} className="ml-2 inline-flex items-center gap-1 font-bold underline">
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />{tr("Try again", "আবার চেষ্টা করুন")}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <form onSubmit={(e) => { e.preventDefault(); void ask(text); }} className="mt-2.5 flex items-center gap-1.5">
        <label className="sr-only" htmlFor="assistant-question">{tr("Your question", "আপনার প্রশ্ন")}</label>
        <input id="assistant-question" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder={tr("Ask about districts, requests or teams", "জেলা, অনুরোধ বা দল নিয়ে জিজ্ঞাসা করুন")} className={`h-10 min-w-0 flex-1 rounded-xl border border-rk-line bg-white px-3 text-rk-ink placeholder:text-rk-muted focus:outline-none focus:ring-2 focus:ring-rk-brand/40 ${bn ? "text-[13px]" : "text-xs"}`} />
        <button type="submit" disabled={busy || text.trim().length < 2} aria-label={tr("Send question", "প্রশ্ন পাঠান")} className={`${BTN_SOFT} h-10 w-10 shrink-0 !px-0`}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
        </button>
      </form>
      {turns.length > 0 && <button type="button" onClick={() => setTurns([])} className={`mt-1.5 text-rk-muted underline ${bn ? "text-xs" : "text-[11px]"}`}>{tr("Clear the conversation", "কথোপকথন মুছুন")}</button>}
    </section>
  );
}

function labelBn(label: string): string {
  return label === "District flood estimates" ? "জেলার বন্যার অনুমান" : label === "Emergency requests" ? "জরুরি অনুরোধ" : label === "Rescue teams" ? "উদ্ধার দল" : label;
}
