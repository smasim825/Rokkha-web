// Flood history chat: a small panel over the map that answers from the FFWC reports only (no LLM). Phase 2.
import { useEffect, useRef, useState } from "react";
import { answerQuestion, loadNarratives, type ChatAnswer } from "@/lib/ffwc/chat";
import { FFWC_CREDIT } from "@/lib/ffwc/data";
import { explainFacts } from "@/services/assistant";

type Msg = { role: "user" | "bot"; answer?: ChatAnswer; text?: string; ai?: string };

/** What the map is showing right now. The quick answers are written from this and from official guidance, never by a language model. */
export interface MapFacts {
  /** Chosen day, e.g. "Today" / "Wed 15 Jul". */
  dayLabel: string;
  isToday: boolean;
  /** Districts at Danger on that day, highest chance first, chance as 0..1. */
  danger: { name: string; chance: number }[];
  getReady: number;
  /** Highest later day with more districts in Danger than the chosen day, if any. */
  peak: { weekday: string; count: number } | null;
  /** Days of forecast after the chosen day. */
  daysAhead: number;
  /** The scenario is simulated (demonstration mode). */
  simulated: boolean;
  covered: boolean;
}

const GUIDANCE = {
  en: [
    "Move papers, medicine, phone and valuables up high, and keep them in a bag you can grab.",
    "Charge your phone and keep a torch and drinking water ready.",
    "Know your route to the nearest shelter before water rises. Do not walk or drive through floodwater.",
    "Follow your local authority and the Flood Forecasting and Warning Centre. Life in danger? Call 999. Recorded flood warnings: 1090.",
  ],
  bn: [
    "কাগজপত্র, ওষুধ, ফোন ও দামি জিনিস উঁচুতে রাখুন এবং হাতের কাছে একটি ব্যাগে রাখুন।",
    "ফোনে চার্জ দিন; টর্চ ও খাবার পানি প্রস্তুত রাখুন।",
    "পানি বাড়ার আগেই কাছের আশ্রয়কেন্দ্রের পথ জেনে রাখুন। বন্যার পানিতে হাঁটবেন না, গাড়ি চালাবেন না।",
    "স্থানীয় প্রশাসন ও বন্যা পূর্বাভাস ও সতর্কীকরণ কেন্দ্রের নির্দেশ মানুন। জীবন বিপন্ন? ৯৯৯। রেকর্ড করা বন্যা সতর্কবার্তা: ১০৯০।",
  ],
};

const QUICK = [
  { id: "who", en: "Who is in danger today?", bn: "আজ কারা বিপদে আছে?" },
  { id: "peak", en: "When is the peak?", bn: "সর্বোচ্চ অবস্থা কবে?" },
  { id: "what", en: "What should I do?", bn: "আমার কী করা উচিত?" },
] as const;

function quickAnswer(id: (typeof QUICK)[number]["id"], f: MapFacts, bn: boolean): string {
  const num = (v: number | string) => (bn ? String(v).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]) : String(v));
  const pct = (c: number) => `${num(Math.round(c * 100))}%`;
  const label = f.simulated ? (bn ? " (পরীক্ষামূলক দৃশ্যপট; সরকারি সতর্কবার্তা নয়)" : " (simulated scenario; not an official warning)") : bn ? " (সরকারি সতর্কবার্তা নয়)" : " (not an official warning)";
  if (id === "what") return GUIDANCE[bn ? "bn" : "en"].map((x) => `• ${x}`).join("\n");
  if (!f.covered) return bn ? "এই দিনের জন্য কোনো পূর্বাভাস নেই, তাই কিছু বলা যাচ্ছে না। অনুপস্থিত তথ্য মানে ঝুঁকি শূন্য নয়।" : "There is no forecast for this day, so nothing can be said. Missing data does not mean no risk.";
  if (id === "who") {
    const day = f.isToday ? (bn ? "আজ" : "today") : f.dayLabel;
    if (f.danger.length === 0)
      return (bn ? `${day} কোনো জেলা বিপদ মাত্রায় নেই। ${num(f.getReady)}টি জেলা “প্রস্তুত থাকুন”। “কম ঝুঁকি” মানে নিরাপদ নয়।` : `No district is at Danger level ${day}. ${f.getReady} district${f.getReady === 1 ? " is" : "s are"} at Get ready. Low risk does not mean safe.`) + label;
    const list = f.danger.slice(0, 8).map((d) => `• ${d.name} ${pct(d.chance)}`).join("\n");
    const more = f.danger.length > 8 ? (bn ? `\n…আরও ${num(f.danger.length - 8)}টি` : `\n…and ${f.danger.length - 8} more`) : "";
    return (bn ? `${day} ${num(f.danger.length)}টি জেলা বিপদে আছে (সংখ্যাটি স্যাটেলাইটে অস্বাভাবিক বন্যার পানি দেখা যাওয়ার সম্ভাবনা):` : `${f.danger.length} district${f.danger.length === 1 ? " is" : "s are"} in danger ${day} (the number is the chance a satellite would see unusual flood water):`) + `\n${list}${more}` + label;
  }
  if (!f.peak) return (bn ? `পরবর্তী ${num(f.daysAhead)} দিনে বিপদে থাকা জেলার সংখ্যা এই দিনের চেয়ে বাড়ার পূর্বাভাস নেই।` : `No day in the next ${f.daysAhead} days has more districts in danger than ${f.isToday ? "today" : f.dayLabel}.`) + label;
  return (bn ? `পূর্বাভাসে ${f.peak.weekday} সবচেয়ে বেশি, প্রায় ${num(f.peak.count)}টি জেলা বিপদে থাকতে পারে।` : `The forecast is highest on ${f.peak.weekday}, when about ${f.peak.count} districts could be in danger.`) + label;
}

export function FloodReportChat({ bn, onClose, initialQuestion, facts }: { bn: boolean; onClose: () => void; initialQuestion?: string; facts?: MapFacts }) {
  const [msgs, setMsgs] = useState<Msg[]>([{ role: "bot", text: bn ? "প্রতিবেদন থেকে জিজ্ঞাসা করুন (ইংরেজিতে), যেমন “Kurigram 2021 peak”।" : "Ask about the annual reports (in English), e.g. “Kurigram 2021 peak”." }]);
  const [input, setInput] = useState(initialQuestion ?? "");
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadNarratives()
      .then(() => setReady(true))
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [msgs]);

  const askQuick = (id: (typeof QUICK)[number]["id"]) => {
    const q = QUICK.find((x) => x.id === id)!;
    setMsgs((m) => [...m, { role: "user", text: bn ? q.bn : q.en }, { role: "bot", text: quickAnswer(id, facts!, bn) }]);
  };

  const ask = (q: string) => {
    if (!q.trim()) return;
    const answer = answerQuestion(q);
    setMsgs((m) => [...m, { role: "user", text: q }, { role: "bot", answer }]);
    setInput("");
    // Only answers backed by report rows get a plain-language version; the report answer stays on screen.
    if (answer.citations.length > 0) {
      explainFacts(q, answer.text.split("\n"), bn).then((ai) => {
        if (ai) setMsgs((m) => m.map((x) => (x.answer === answer ? { ...x, ai } : x)));
      });
    }
  };

  return (
    <div className="absolute inset-x-3 bottom-3 z-30 flex max-h-[70vh] flex-col rounded-2xl border border-rk-line bg-white shadow-lg sm:inset-x-auto sm:right-3 sm:w-[340px]">
      <div className="flex items-center justify-between border-b border-rk-line px-3.5 py-2.5">
        <span className="flex items-center gap-2">
          <span className="text-[14px] font-bold text-rk-forest">{bn ? "রক্ষা বট" : "Rokkha Bot"}</span>
        </span>
        <button type="button" onClick={onClose} aria-label={bn ? "বন্ধ করুন" : "Close"} className="rounded-full p-1 text-rk-muted hover:bg-rk-secondary">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </div>
      {facts && (
        <div className="flex flex-wrap gap-1.5 border-b border-rk-line px-3.5 py-2" role="group" aria-label={bn ? "দ্রুত প্রশ্ন" : "Quick questions"}>
          {QUICK.map((q) => (
            <button key={q.id} type="button" onClick={() => askQuick(q.id)} className="min-h-9 rounded-full border border-rk-line bg-rk-surface px-3 text-[13px] font-semibold text-rk-forest hover:border-rk-brand hover:bg-rk-brand-soft">
              {bn ? q.bn : q.en}
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-3.5 py-2.5">
        {msgs.map((m, i) => (
          <div key={i} className={`mb-2 text-[13px] ${m.role === "user" ? "text-right" : ""}`}>
            <div className={`inline-block max-w-[90%] rounded-xl px-2.5 py-1.5 whitespace-pre-line ${m.role === "user" ? "bg-rk-brand text-white" : "bg-rk-secondary text-rk-forest"}`}>
              {m.text ?? m.answer!.text}
            </div>
            {m.ai && (
              <div className="mt-1 max-w-[90%] rounded-xl border border-rk-line px-2.5 py-1.5 text-[12px] text-rk-forest">
                <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-rk-muted">
                  {bn ? "সহজ ভাষায় (এআই লিখেছে, উপরের প্রতিবেদন থেকে)" : "In plain words (AI-written from the report text above)"}
                </span>
                {m.ai}
              </div>
            )}
            {m.answer && m.answer.citations.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {m.answer.citations.map((c, j) => (
                  <span key={j} className="rounded-full bg-rk-secondary px-1.5 py-0.5 text-[10px] font-semibold text-rk-muted">
                    FFWC {c.year} · p.{c.pdf_page}
                    {c.draft ? " · draft" : ""}
                    {c.url && (
                      <>
                        {" "}
                        <a href={c.url} target="_blank" rel="noreferrer" className="underline">PDF</a>
                      </>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
        {failed && (
          <p role="alert" className="mb-2 text-[13px] text-rk-ink">
            {bn ? "প্রতিবেদনগুলো লোড হয়নি। সংযোগ দেখে প্যানেলটি আবার খুলুন।" : "The reports did not load. Check your connection, then close and reopen this panel."}
          </p>
        )}
        <div ref={bottomRef} />
      </div>
      <form
        className="flex gap-2 border-t border-rk-line p-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={ready ? (bn ? "যেমন: Dalia 2021 peak" : "e.g. Dalia 2021 peak") : failed ? (bn ? "লোড হয়নি" : "Not loaded") : bn ? "লোড হচ্ছে…" : "Loading…"}
          aria-label={bn ? "প্রশ্ন" : "Question"}
          disabled={!ready}
          className="flex-1 rounded-lg border border-rk-line px-2.5 py-1.5 text-[13px]"
        />
        <button type="submit" disabled={!ready} className="rounded-lg bg-rk-brand px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50">
          {bn ? "পাঠান" : "Ask"}
        </button>
      </form>
      <div className="px-3.5 pb-2 text-[10px] text-rk-muted/80">{FFWC_CREDIT}</div>
    </div>
  );
}
