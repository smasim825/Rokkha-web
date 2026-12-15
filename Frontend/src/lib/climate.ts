// Monthly rainfall from daily values. Rules: a month counts only if EVERY day of it is stored (a partial month is
// never shown as a low total); a month with no complete past year has no average (null, drawn as missing, never zero);
// the current year's month is shown only when complete.

export interface DailyValue { date: string; precipitation_mm: number | null; missing: boolean }
export interface ClimateMonth { label: string; mean: number | null; current: number | null; years: number }

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthlyClimate(values: DailyValue[], thisYear: number): { months: ClimateMonth[]; first: string; last: string; daysStored: number } {
  const byKey = new Map<string, { sum: number; days: number }>();
  for (const v of values) {
    if (v.missing || v.precipitation_mm == null) continue;
    const k = v.date.slice(0, 7);
    const e = byKey.get(k) ?? { sum: 0, days: 0 };
    e.sum += v.precipitation_mm; e.days += 1; byKey.set(k, e);
  }
  const complete = (k: string, e: { days: number }) => { const [y, m] = k.split("-").map(Number); return e.days >= new Date(Date.UTC(y, m, 0)).getUTCDate(); };
  const months: ClimateMonth[] = MONTHS.map((label, mi) => {
    const past: number[] = []; let current: number | null = null;
    for (const [k, e] of Array.from(byKey.entries())) {
      const [y, m] = k.split("-").map(Number);
      if (m !== mi + 1 || !complete(k, e)) continue;
      if (y === thisYear) current = Math.round(e.sum); else past.push(e.sum);
    }
    return { label, mean: past.length ? Math.round(past.reduce((a, b) => a + b, 0) / past.length) : null, current, years: past.length };
  });
  const dated = values.filter((v) => !v.missing && v.precipitation_mm != null);
  return { months, first: dated[0]?.date.slice(0, 10) ?? "", last: dated[dated.length - 1]?.date.slice(0, 10) ?? "", daysStored: dated.length };
}

