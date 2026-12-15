import { toBnNum } from "./translations";

const MONTHS_BN = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];

/** "2026-12-15" → "১৫ ডিসেম্বর ২০২৬" in Bangla; the ISO date unchanged in English. Anything that is not a date is returned as it came. */
export function dateText(iso: string, bn: boolean): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!bn || !m) return iso;
  return `${toBnNum(Number(m[3]))} ${MONTHS_BN[Number(m[2]) - 1]} ${toBnNum(m[1])}`;
}
