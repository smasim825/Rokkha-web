// Understanding a spoken help request (Bangla or English): the words the
// phone's speech recognition gives are matched against plain keyword lists to
// pre-fill the SOS form. The person always checks the form before sending, and
// the full transcript goes to the team as the note.

import type { Need, Vulnerable } from "@/services/rescue";

export interface Understood {
  needs: Need[];
  vulnerable: Vulnerable[];
  seriousInjury: boolean;
  people: number | null;
}

const NEED_WORDS: Record<Exclude<Need, "other">, string[]> = {
  medical: [
    "injur", "hurt", "bleed", "sick", "ill", "fever", "unconscious", "doctor", "medicine", "hospital", "labour", "labor", "snake", "breath",
    "আহত", "অসুস্থ", "জ্বর", "রক্ত", "অজ্ঞান", "ডাক্তার", "ওষুধ", "হাসপাতাল", "প্রসব", "চিকিৎসা", "সাপ", "শ্বাস", "ব্যথা",
  ],
  evacuation: [
    "roof", "trapped", "stuck", "boat", "rescue", "evacuat", "can't leave", "cannot leave", "water rising", "water is rising", "drown", "save us", "help us",
    "ছাদ", "আটকে", "নৌকা", "উদ্ধার", "বের হতে পারছি না", "পানি বাড়", "ডুবে", "বাঁচান", "সরিয়ে",
  ],
  food_water: ["food", "hungry", "drinking water", "clean water", "no water", "starv", "milk", "খাবার", "খাদ্য", "ক্ষুধা", "খাওয়ার পানি", "বিশুদ্ধ পানি", "পানি নেই", "দুধ", "না খেয়ে"],
  house_danger: ["collaps", "wall", "crack", "house is falling", "house falling", "breaking", "ঘর ভেঙে", "দেয়াল", "ফাটল", "ধসে", "ভেঙে পড়"],
};

const VULNERABLE_WORDS: Record<Vulnerable, string[]> = {
  children: ["child", "children", "kid", "baby", "babies", "infant", "শিশু", "বাচ্চা", "ছেলেমেয়ে", "সন্তান"],
  elderly: ["old", "elderly", "grandmother", "grandfather", "aged", "বৃদ্ধ", "বয়স্ক", "দাদি", "দাদা", "নানি", "নানা", "বুড়ো", "বুড়ি"],
  pregnant: ["pregnant", "labour", "labor", "গর্ভবতী", "প্রসব", "অন্তঃসত্ত্বা"],
  disability: ["disab", "wheelchair", "cannot walk", "can't walk", "blind", "প্রতিবন্ধী", "হাঁটতে পারে না", "হুইলচেয়ার", "অন্ধ"],
};

const SERIOUS_WORDS = ["serious", "badly", "unconscious", "bleeding", "broken", "dying", "not breathing", "snake", "গুরুতর", "অজ্ঞান", "রক্তক্ষরণ", "ভেঙে গেছে", "মারা যাচ্ছে", "শ্বাস নিতে পারছে না", "সাপ"];

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
const EN_NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const BN_NUMBERS = ["শূন্য", "এক", "দুই", "তিন", "চার", "পাঁচ", "ছয়", "সাত", "আট", "নয়", "দশ", "এগারো", "বারো"];

const toLatinDigits = (text: string) => text.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));

/** "we are 5 people", "৪ জন", "পাঁচজন", "family of six" → the number of people, or null. */
function peopleCount(text: string): number | null {
  const t = toLatinDigits(text.toLowerCase());
  const digit = t.match(/(\d{1,3})\s*(people|persons|person|members|of us|জন|সদস্য)/) || t.match(/(?:family of|we are|there are)\s*(\d{1,3})/);
  if (digit) return Math.min(1000, Math.max(1, parseInt(digit[1], 10)));
  for (let n = EN_NUMBERS.length - 1; n >= 1; n--) {
    if (new RegExp(`\\b${EN_NUMBERS[n]}\\s+(people|persons|members|of us)\\b`).test(t) || new RegExp(`(family of|we are)\\s+${EN_NUMBERS[n]}\\b`).test(t)) return n;
  }
  for (let n = BN_NUMBERS.length - 1; n >= 1; n--) {
    if (t.includes(`${BN_NUMBERS[n]} জন`) || t.includes(`${BN_NUMBERS[n]}জন`)) return n;
  }
  return null;
}

export function understand(text: string): Understood {
  const t = text.toLowerCase();
  // English words must start a word ("ill" must not match "will"); Bangla is matched anywhere.
  const has = (words: string[]) =>
    words.some((w) => (/^[a-z]/.test(w) ? new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(t) : t.includes(w)));
  const needs = (Object.keys(NEED_WORDS) as Exclude<Need, "other">[]).filter((n) => has(NEED_WORDS[n]));
  const vulnerable = (Object.keys(VULNERABLE_WORDS) as Vulnerable[]).filter((v) => has(VULNERABLE_WORDS[v]));
  return { needs, vulnerable, seriousInjury: has(SERIOUS_WORDS), people: peopleCount(text) };
}

// ---------- the browser's speech recognition (Chrome, Edge, Samsung Internet, Safari 14.1+) ----------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Recognition = any;

export function speechSupported(): boolean {
  if (typeof window === "undefined") return false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any;
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function createRecognizer(lang: "bn-BD" | "en-US"): Recognition | null {
  if (!speechSupported()) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any;
  const rec = new (w.SpeechRecognition || w.webkitSpeechRecognition)();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  return rec;
}
