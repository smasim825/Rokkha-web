"use client";

// "Speak your request": one big button, the person says what is happening in
// Bangla or English, and the words fill in the help form (needs, people, who
// needs extra care, serious injury). Nothing is sent from here.

import React, { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { Understood, createRecognizer, speechSupported, understand } from "@/lib/voiceSos";
import { NEED_LABEL, VULNERABLE_LABEL } from "@/lib/rescueLabels";
import { toBnNum } from "@/lib/translations";

interface Props {
  isBn: boolean;
  onResult: (text: string, found: Understood) => void;
}

export function VoiceSos({ isBn, onResult }: Props) {
  const tr = (en: string, bn: string) => (isBn ? bn : en);
  const [supported, setSupported] = useState(true);
  const [speechLang, setSpeechLang] = useState<"bn-BD" | "en-US">(isBn ? "bn-BD" : "en-US");
  const [listening, setListening] = useState(false);
  const [text, setText] = useState("");
  const [found, setFound] = useState<Understood | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const recRef = useRef<ReturnType<typeof createRecognizer>>(null);
  const finalRef = useRef("");

  useEffect(() => setSupported(speechSupported()), []);
  useEffect(() => setSpeechLang(isBn ? "bn-BD" : "en-US"), [isBn]);
  useEffect(() => () => recRef.current?.abort?.(), []);

  const finish = () => {
    const said = finalRef.current.trim();
    setListening(false);
    if (!said) return;
    const result = understand(said);
    setFound(result);
    onResult(said, result);
  };

  const start = () => {
    setProblem(null);
    setFound(null);
    setText("");
    finalRef.current = "";
    const rec = createRecognizer(speechLang);
    if (!rec) return setSupported(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (e: any) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const chunk = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalRef.current += `${chunk} `;
        else interim += chunk;
      }
      setText(`${finalRef.current}${interim}`);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onerror = (e: any) => {
      setProblem(
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? tr("Microphone permission was refused. Allow it in the browser, or fill in the form below.", "মাইক্রোফোনের অনুমতি দেওয়া হয়নি। ব্রাউজারে অনুমতি দিন, বা নিচের ফর্ম পূরণ করুন।")
          : e.error === "no-speech"
            ? tr("Nothing was heard. Tap and speak again.", "কিছু শোনা যায়নি। আবার চাপুন ও বলুন।")
            : e.error === "network"
              ? tr("Voice needs an internet connection. Fill in the form below instead.", "ভয়েসের জন্য ইন্টারনেট দরকার। নিচের ফর্ম পূরণ করুন।")
              : tr("Voice input stopped. Fill in the form below.", "ভয়েস বন্ধ হয়ে গেছে। নিচের ফর্ম পূরণ করুন।")
      );
    };
    rec.onend = finish;
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setProblem(tr("Voice input could not start.", "ভয়েস চালু করা যায়নি।"));
    }
  };

  const stop = () => recRef.current?.stop?.();

  if (!supported) {
    return (
      <p className="rounded-xl border border-rk-line bg-rk-page px-3 py-2 text-xs text-rk-muted">
        {tr(
          "Voice input is not available in this browser. Tip: use the microphone key on your phone's keyboard in the note box.",
          "এই ব্রাউজারে ভয়েস ইনপুট নেই। পরামর্শ: নোটের ঘরে ফোনের কীবোর্ডের মাইক্রোফোন বোতাম ব্যবহার করুন।"
        )}
      </p>
    );
  }

  const chips = found
    ? [
        ...found.needs.map((n) => tr(NEED_LABEL[n].en, NEED_LABEL[n].bn)),
        ...(found.people ? [tr(`${found.people} people`, `${toBnNum(String(found.people))} জন`)] : []),
        ...found.vulnerable.map((v) => tr(VULNERABLE_LABEL[v].en, VULNERABLE_LABEL[v].bn)),
        ...(found.seriousInjury ? [tr("Seriously ill or injured", "গুরুতর অসুস্থ বা আহত")] : []),
      ]
    : [];

  return (
    <div className="rounded-2xl border-2 border-rk-danger-accent/30 bg-gradient-to-br from-[#FFF5F3] to-white p-3.5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={listening ? stop : start}
          aria-pressed={listening}
          aria-label={listening ? tr("Stop recording", "রেকর্ড বন্ধ করুন") : tr("Speak your request", "আপনার অনুরোধ বলুন")}
          className={`relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-white shadow-lg transition active:scale-95 ${listening ? "bg-rk-danger" : "bg-rk-danger-accent hover:bg-rk-danger"}`}
        >
          {listening && <span className="absolute inset-0 animate-ping rounded-full bg-rk-danger/40 motion-reduce:animate-none" aria-hidden="true" />}
          {listening ? <Square className="relative h-5 w-5 fill-current" /> : <Mic className="relative h-6 w-6" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-extrabold text-rk-ink">
            {listening ? tr("Listening… tap to stop", "শুনছি… থামাতে চাপুন") : tr("Speak your request", "মুখে বলুন কী হয়েছে")}
          </div>
          <div className="text-xs text-rk-muted">
            {tr("Say what happened, how many people, and who needs care. The form fills itself.", "কী হয়েছে, কতজন আছেন, কার যত্ন দরকার বলুন। ফর্ম নিজে পূরণ হবে।")}
          </div>
        </div>
        <div className="flex shrink-0 overflow-hidden rounded-lg border border-rk-line text-[11px] font-bold" role="group" aria-label={tr("Speech language", "কথার ভাষা")}>
          {(["bn-BD", "en-US"] as const).map((l) => (
            <button
              key={l}
              type="button"
              disabled={listening}
              onClick={() => setSpeechLang(l)}
              aria-pressed={speechLang === l}
              className={`px-2 py-1 ${speechLang === l ? "bg-rk-forest text-white" : "bg-white text-rk-muted"}`}
            >
              {l === "bn-BD" ? "বাংলা" : "EN"}
            </button>
          ))}
        </div>
      </div>
      {(text || listening) && (
        <p className="mt-2.5 min-h-[1.5rem] rounded-lg bg-white px-3 py-2 text-sm text-rk-ink" aria-live="polite">
          {text || <span className="text-rk-muted">…</span>}
        </p>
      )}
      {found && (
        <div className="mt-2 text-xs text-rk-muted">
          {chips.length ? (
            <>
              <span className="font-bold text-rk-success">{tr("Filled in from what you said:", "আপনার কথা থেকে পূরণ হয়েছে:")}</span>{" "}
              {chips.map((c) => (
                <span key={c} className="mr-1 mt-1 inline-block rounded-md bg-rk-success-soft px-1.5 py-0.5 font-bold text-rk-success">
                  {c}
                </span>
              ))}
              <span className="block">{tr("Check the form below before sending.", "পাঠানোর আগে নিচের ফর্মটি দেখে নিন।")}</span>
            </>
          ) : (
            tr("Your words were added to the note. Please tick what help you need below.", "আপনার কথা নোটে যোগ হয়েছে। নিচে কী সাহায্য দরকার তা বেছে নিন।")
          )}
        </div>
      )}
      {problem && (
        <p role="alert" className="mt-2 text-xs font-semibold text-rk-danger">
          {problem}
        </p>
      )}
    </div>
  );
}
