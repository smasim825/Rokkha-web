// Real requests and demo-world groups are counted apart on every screen. The server already keeps them
// apart (`counts.*.real` / `.demo`); this is the one place that decides what a screen shows as its number.
//   - a real moderator or rescuer: the REAL number, and the demo number separately ("+N demo") when there is one;
//   - the demo moderator: the demo world's numbers, which are all there is for them.

export interface RealDemoCount {
  real: number;
  demo: number;
}

export interface CountView {
  /** The number to show big. */
  main: number;
  /** Demo-world number to show next to it as "+N demo"; 0 when nothing to show. */
  demoExtra: number;
}

export function countView(value: RealDemoCount | undefined | null, demoOnly = false): CountView {
  const real = value?.real ?? 0;
  const demo = value?.demo ?? 0;
  return demoOnly ? { main: demo, demoExtra: 0 } : { main: real, demoExtra: demo };
}

/** Items that count on a screen: real ones, or everything for the demo moderator. */
export function realScope<T extends { demo?: boolean }>(items: readonly T[], demoOnly = false): T[] {
  return demoOnly ? [...items] : items.filter((item) => !item.demo);
}

/** Real requests first, demo groups after them (stable inside each kind). */
export function realFirst<T extends { demo?: boolean }>(items: readonly T[]): T[] {
  return [...items.filter((i) => !i.demo), ...items.filter((i) => i.demo)];
}

export interface AreaCountsInput {
  demo?: boolean;
  state: string;
  waiting: number;
  district_pcode?: string | null;
  pcode: string;
}

export interface AreaTotals {
  /** People nobody is helping yet. */
  waiting: number;
  /** Coverage areas in the red state ("need help"). */
  red: number;
  /** Demo-world people waiting, kept apart: never added to `waiting`. */
  demoWaiting: number;
}

/** The district a coverage area belongs to (same rule everywhere on the map). */
export const areaDistrict = (a: { district_pcode?: string | null; pcode: string }) => a.district_pcode || a.pcode.slice(0, 6);

/**
 * Totals for one district (or all areas when `district` is null), from the same /ops areas every screen reads.
 * Demo-world areas never add to the real numbers; they are only reported in `demoWaiting`.
 * The demo moderator's own world is all there is for them, so for them the demo areas are the main number.
 */
export function areaTotals(areas: readonly AreaCountsInput[], district: string | null, demoOnly = false): AreaTotals {
  const inD = district ? areas.filter((a) => areaDistrict(a) === district) : [...areas];
  const main = inD.filter((a) => (demoOnly ? !!a.demo : !a.demo));
  const other = demoOnly ? [] : inD.filter((a) => !!a.demo);
  return {
    waiting: main.reduce((s, a) => s + a.waiting, 0),
    red: main.filter((a) => a.state === "red").length,
    demoWaiting: other.reduce((s, a) => s + a.waiting, 0),
  };
}
