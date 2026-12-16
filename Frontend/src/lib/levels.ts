/**
 * The one definition of a flood level for every screen (matches Backend/app/modules/scenario/levels.py).
 *
 * Three levels plus "no data": Low risk / Get ready / Danger. They are the model's own none / watch / alert.
 * Low risk is never called "safe". Maps blend the fill smoothly by chance (CHANCE_RAMP) so the water
 * "flows" across districts, but every label still uses one of these three words.
 */

export type FloodLevel = "low" | "get_ready" | "danger" | "no_data";
export type AlertLevel = "none" | "watch" | "alert";

export const LEVEL_ORDER: Exclude<FloodLevel, "no_data">[] = ["low", "get_ready", "danger"];

/** The model's cut-offs (flood_model_meta.json); the scenario API sends the same numbers. */
export const THRESHOLDS = { watch: 0.1818, alert: 0.375 };

interface LevelStyle {
  en: string;
  bn: string;
  /** Map fill and chip background. */
  color: string;
  /** Text on `color`. */
  on: string;
  /** Pale background for cards. */
  soft: string;
  /** Text on `soft`. */
  ink: string;
  /** Short icon name (lucide) so a level never relies on colour alone. */
  icon: "CircleCheck" | "TriangleAlert" | "OctagonAlert" | "CircleHelp";
}

export const LEVELS: Record<FloodLevel, LevelStyle> = {
  low: { en: "Low risk", bn: "কম ঝুঁকি", color: "#1E7A44", on: "#FFFFFF", soft: "#EAF7EF", ink: "#156B3D", icon: "CircleCheck" },
  get_ready: { en: "Get ready", bn: "প্রস্তুত থাকুন", color: "#F5A623", on: "#173D32", soft: "#FEF6E0", ink: "#9A6300", icon: "TriangleAlert" },
  danger: { en: "Danger", bn: "বিপদ", color: "#DC2626", on: "#FFFFFF", soft: "#FDECEC", ink: "#B91C1C", icon: "OctagonAlert" },
  no_data: { en: "No data", bn: "তথ্য নেই", color: "#F0E6D2", on: "#173D32", soft: "#F7F3EA", ink: "#4F5F53", icon: "CircleHelp" },
};

export const levelWord = (level: FloodLevel, bn: boolean) => (bn ? LEVELS[level].bn : LEVELS[level].en);

export function levelFromAlert(alert: AlertLevel | null | undefined): FloodLevel {
  return alert === "alert" ? "danger" : alert === "watch" ? "get_ready" : alert === "none" ? "low" : "no_data";
}

export function levelFromChance(p: number | null | undefined): FloodLevel {
  if (p == null || Number.isNaN(p)) return "no_data";
  return p >= THRESHOLDS.alert ? "danger" : p >= THRESHOLDS.watch ? "get_ready" : "low";
}

/** Rank for sorting (danger first). */
export const LEVEL_RANK: Record<FloodLevel, number> = { danger: 0, get_ready: 1, low: 2, no_data: 3 };

/** Colour stops by chance: warm cream -> yellow -> amber/orange at "Get ready" -> vivid red at "Danger". */
export const CHANCE_RAMP: [number, string][] = [
  [0, "#F5EAD0"],
  [0.1, "#F7DFA0"],
  [THRESHOLDS.watch, "#F5A623"],
  [0.28, "#EC7C24"],
  [THRESHOLDS.alert, "#DC2626"],
  [0.95, "#B91C1C"],
];

/** MapLibre expression: blend the fill by a 0-1 chance (in Lab space, so the mix stays clean). */
export function chanceFillExpression(chance: unknown, noData: string = LEVELS.no_data.color): unknown {
  return [
    "case",
    ["==", chance, null],
    noData,
    ["interpolate-lab", ["linear"], chance, ...CHANCE_RAMP.flat()],
  ];
}

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** The same blend in plain JS (legends, chips). */
export function chanceColor(p: number | null | undefined): string {
  if (p == null) return LEVELS.no_data.color;
  const stops = CHANCE_RAMP;
  if (p <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [x1, c1] = stops[i];
    if (p <= x1) {
      const [x0, c0] = stops[i - 1];
      const t = (p - x0) / (x1 - x0);
      const a = hex(c0);
      const b = hex(c1);
      return `#${a.map((v, k) => Math.round(v + (b[k] - v) * t).toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return stops[stops.length - 1][1];
}

/** CSS gradient for a legend bar showing the same blend. */
export const CHANCE_GRADIENT_CSS = `linear-gradient(90deg, ${CHANCE_RAMP.map(([x, c]) => `${c} ${Math.round((x / 0.95) * 100)}%`).join(", ")})`;
