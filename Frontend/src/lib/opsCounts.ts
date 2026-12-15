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
