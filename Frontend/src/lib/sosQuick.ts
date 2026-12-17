import type { Need } from "../services/rescue";

/** Same names the server stores, so what the person ticks is what the moderator reads. */
export type QuickId = "water_entering" | "water_rising" | "trapped" | "injured" | "needs_evacuation_help";
export type QuickAnswer = "yes" | "no" | "unsure";
export const ANSWER_LABEL: Record<QuickAnswer, { en: string; bn: string }> = {
  yes: { en: "Yes", bn: "হ্যাঁ" },
  no: { en: "No", bn: "না" },
  unsure: { en: "Not sure", bn: "নিশ্চিত নই" },
};
/** The five quick questions. `suggests` is the kind of help a "Yes" ticks for the person (they can untick it). */
export const QUICK: { id: QuickId; en: string; bn: string; helpEn: string; helpBn: string; shortEn: string; shortBn: string; suggests?: Need }[] = [
  { id: "water_entering", en: "Is floodwater already entering your home or building?", bn: "বন্যার পানি কি আপনার ঘর বা ভবনে ঢুকছে?", helpEn: "Inside the house, even a little.", helpBn: "ঘরের ভেতরে, অল্প হলেও।", shortEn: "Water entering the building", shortBn: "ঘরে পানি ঢুকছে", suggests: "house_danger" },
  { id: "water_rising", en: "Is the water rising quickly around you?", bn: "আপনার চারপাশে পানি কি দ্রুত বাড়ছে?", helpEn: "It is clearly higher than an hour ago.", helpBn: "এক ঘণ্টা আগের চেয়ে স্পষ্টভাবে বেশি।", shortEn: "Water rising quickly", shortBn: "পানি দ্রুত বাড়ছে" },
  { id: "trapped", en: "Is anyone trapped or unable to reach a safe place?", bn: "কেউ কি আটকা পড়েছেন বা নিরাপদ জায়গায় যেতে পারছেন না?", helpEn: "For example cut off by water or unable to walk out.", helpBn: "যেমন পানিতে ঘেরা বা হেঁটে বের হতে অক্ষম।", shortEn: "Someone trapped", shortBn: "কেউ আটকা", suggests: "evacuation" },
  { id: "injured", en: "Is anyone injured, unconscious or in need of urgent medical help?", bn: "কেউ কি আহত, অজ্ঞান বা জরুরি চিকিৎসা দরকার?", helpEn: "Also anyone seriously ill.", helpBn: "গুরুতর অসুস্থ কেউ থাকলেও।", shortEn: "Injured or needs urgent medical help", shortBn: "আহত বা জরুরি চিকিৎসা দরকার", suggests: "medical" },
  { id: "needs_evacuation_help", en: "Do children, elderly people, pregnant women or people with disabilities need help to leave?", bn: "শিশু, বয়স্ক, অন্তঃসত্ত্বা নারী বা প্রতিবন্ধী কারও সরে যেতে সাহায্য লাগবে?", helpEn: "Pick who below if you can.", helpBn: "পারলে নিচে কারা তা বেছে নিন।", shortEn: "Vulnerable people need help to leave", shortBn: "ঝুঁকিপূর্ণ কারও সরে যেতে সাহায্য লাগবে" },
];

/** What goes to the server: only the questions that were answered, or null. Unanswered is never guessed. */
export function toQuickAnswers(answers: Partial<Record<QuickId, QuickAnswer>>): Partial<Record<QuickId, QuickAnswer>> | null {
  const given = Object.fromEntries(QUICK.filter((q) => answers[q.id]).map((q) => [q.id, answers[q.id]]));
  return Object.keys(given).length ? (given as Partial<Record<QuickId, QuickAnswer>>) : null;
}

/** One readable line, for the review step and the SMS fallback (a text message cannot carry structured fields). */
export function describeAnswers(answers: Partial<Record<QuickId, QuickAnswer>> | null | undefined, bn: boolean): string {
  if (!answers) return "";
  const lines = QUICK.filter((q) => answers[q.id]).map((q) => `${bn ? q.shortBn : q.shortEn}: ${bn ? ANSWER_LABEL[answers[q.id]!].bn : ANSWER_LABEL[answers[q.id]!].en}`);
  return lines.length ? lines.join("; ") + (bn ? "।" : ".") : "";
}
