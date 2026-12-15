// Why a request has its priority, in words. The server sends reason codes (Backend operations/demo_world.py
// priority_reasons: the same rules as the priority itself); nothing here decides a priority.

const WHY: Record<string, { en: string; bn: string; critical?: boolean }> = {
  serious_injury: { en: "Serious injury reported", bn: "গুরুতর আঘাতের কথা জানানো হয়েছে", critical: true },
  pregnant_medical: { en: "Pregnant person who needs medical help", bn: "গর্ভবতী, চিকিৎসা দরকার", critical: true },
  house_danger_water_rising: { en: "Home in danger and the water is rising", bn: "ঘর ঝুঁকিতে, পানি বাড়ছে", critical: true },
  vulnerable: { en: "Children, elderly, disabled or pregnant people are there", bn: "শিশু, বয়স্ক, প্রতিবন্ধী বা গর্ভবতী আছেন" },
  water_rising: { en: "Water is rising", bn: "পানি বাড়ছে" },
  waited_3h: { en: "Waiting 3 hours or more", bn: "৩ ঘণ্টা বা বেশি অপেক্ষায়" },
};

export function priorityWhy(codes: readonly string[] | undefined | null, bn: boolean): string[] {
  return (codes ?? []).filter((c) => WHY[c]).map((c) => (bn ? WHY[c].bn : WHY[c].en));
}

const digits = (v: number | string, bn: boolean) => (bn ? String(v).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]) : String(v));

/** "Waiting 2 h 10 min"; null when the server did not say (never a guessed time). */
export function waitText(minutes: number | null | undefined, bn: boolean): string | null {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return null;
  const m = Math.round(minutes);
  if (m < 1) return bn ? "এইমাত্র এসেছে" : "Just received";
  const h = Math.floor(m / 60);
  const rest = m % 60;
  const t = h === 0 ? `${digits(m, bn)} ${bn ? "মিনিট" : "min"}` : `${digits(h, bn)} ${bn ? "ঘণ্টা" : "h"}${rest ? ` ${digits(rest, bn)} ${bn ? "মিনিট" : "min"}` : ""}`;
  return bn ? `${t} ধরে অপেক্ষায়` : `Waiting ${t}`;
}

/** What a coordinator should know is NOT known about a request (never filled in with a guess). */
export function missingInfo(p: { approximate?: boolean; area_pcode?: string | null; waiting_min?: number | null; priority_why?: string[] | null; demo?: boolean }, bn: boolean): string[] {
  const out: string[] = [];
  if (p.approximate) out.push(bn ? "অবস্থান আনুমানিক, ঠিক জায়গা নিশ্চিত নয়" : "Location is approximate, not exact");
  if (!p.area_pcode) out.push(bn ? "কোন এলাকা তা জানা নেই" : "Area is unknown");
  if (!p.demo && p.waiting_min == null) out.push(bn ? "অপেক্ষার সময় জানা নেই" : "Waiting time is not known");
  if (!p.demo && (!p.priority_why || p.priority_why.length === 0)) out.push(bn ? "অগ্রাধিকারের কারণ জানানো হয়নি" : "No reason for the priority was sent");
  return out;
}

/** "Connection lost. Showing the picture from 14:32; it may be out of date." (time is when the data was last received). */
export function staleOpsText(lastUpdated: number | null | undefined, bn: boolean): string {
  const at = lastUpdated ? new Date(lastUpdated).toLocaleTimeString(bn ? "bn-BD" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }) : null;
  return bn
    ? `সংযোগ নেই। ${at ? `${at}-এর` : "আগের"} তথ্য দেখানো হচ্ছে; এটি পুরনো হতে পারে।`
    : `Connection lost. Showing the picture from ${at ?? "an earlier time"}; it may be out of date.`;
}
