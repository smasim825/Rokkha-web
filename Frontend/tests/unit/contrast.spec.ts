import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { LEVELS } from "../../src/lib/levels";

// Every text/background pair the shared components use (design-system/rokkha/MASTER.md §2) meets WCAG AA.
const css = fs.readFileSync(path.join(__dirname, "../../src/app/globals.css"), "utf8");
const tok = (name: string) => {
  const m = css.match(new RegExp(`--rk-${name}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!m) throw new Error(`token --rk-${name} not found`);
  return m[1];
};
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const PAIRS: [string, string, string][] = [
  ["body text on page", "ink", "page"],
  ["muted on page", "muted", "page"],
  ["muted on surface", "muted", "surface"],
  ["forest on page", "forest", "page"],
  ["white on brand (BigAction)", "surface", "brand"],
  ["white on danger (BigAction danger)", "surface", "danger"],
  ["warning on warning-soft (DemoBanner, ErrorState)", "warning", "warning-soft"],
  ["ink on warning-soft (DemoBanner)", "ink", "warning-soft"],
  ["forest on brand-soft (selected ListRow)", "forest", "brand-soft"],
  ["muted on brand-soft (selected ListRow)", "muted", "brand-soft"],
  ["muted on secondary", "muted", "secondary"],
];

for (const [what, fg, bg] of PAIRS) {
  test(`contrast ≥ 4.5: ${what}`, () => {
    expect(ratio(tok(fg), tok(bg))).toBeGreaterThanOrEqual(4.5);
  });
}

test("level badges: the word on its colour is readable", () => {
  for (const s of Object.values(LEVELS)) expect(ratio(s.on, s.color)).toBeGreaterThanOrEqual(4.5);
});
