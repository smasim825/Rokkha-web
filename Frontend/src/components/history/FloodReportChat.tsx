// Flood history chat: a small panel over the map that answers from the FFWC reports only (no LLM). Phase 2.
import { useEffect, useRef, useState } from "react";
import { answerQuestion, loadNarratives, type ChatAnswer } from "@/lib/ffwc/chat";
import { FFWC_CREDIT } from "@/lib/ffwc/data";
import { explainFacts } from "@/services/assistant";

type Msg = { role: "user" | "bot"; answer?: ChatAnswer; text?: string; ai?: string };

export function FloodReportChat({ bn, onClose, initialQuestion }: { bn: boolean; onClose: () => void; initialQuestion?: string }) {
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
          <span className="text-[14px] font-bold text-rk-forest">{bn ? "বন্যা প্রতিবেদন প্রশ্নোত্তর" : "Flood report Q&A"}</span>
        </span>
        <button type="button" onClick={onClose} aria-label={bn ? "বন্ধ করুন" : "Close"} className="rounded-full p-1 text-rk-muted hover:bg-rk-secondary">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </div>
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
