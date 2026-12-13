# Rokkha design system (Earth & Emerald)

The one reference for how Rokkha looks and speaks. Code: tokens in `Frontend/src/app/globals.css` (`--rk-*`),
Tailwind names in `Frontend/tailwind.config.ts` (`rk-*`), shared components in `Frontend/src/components/rk/`.
New code uses only these. Checked by `Frontend/tests/unit/contrast.spec.ts`.

## 1. Rules that do not bend

- No new brand colours, no dark mode, no purple, no glass, no new gradients, no new UI library.
  The one exception is the flood map fill, which blends with the chance of flooding (decision of 2026-12-08); its
  key is `ChanceLegend`.
- Colour never carries meaning alone: a level is always icon + word + colour (`LevelBadge`).
- Every user-facing string exists in English and Bangla.
- Simulated data is always labelled. Real and demo numbers are never added together.
- Rokkha is not an official warning: 999 and 1090 stay visible (`DemoBanner`, the footer, Get help).
- Low risk is never called "safe".

## 2. Colour

| Token | Hex | Use |
| --- | --- | --- |
| `rk-page` | #F4F0E6 | Warm ivory page |
| `rk-surface` | #FFFFFF | Cards, forms, panels |
| `rk-secondary` | #EFE7D8 | Quiet sections, hover, skeletons |
| `rk-line` | #E0D8C8 | Borders |
| `rk-forest` | #173D32 | Headings, numbers |
| `rk-ink` | #344B45 | Body text |
| `rk-muted` | #4F5F53 | Second lines, labels |
| `rk-brand` / `-strong` / `-soft` | #247A5B / #1B6249 / #EAF3EE | Primary action / hover / selected row |
| `rk-danger` / `-accent` / `-soft` | #A63D32 / #B3392D / #F8E9E5 | Get help, destructive, critical |
| `rk-warning` / `-accent` / `-soft` | #85540F / #E9B949 / #FBF1DC | Demo banner, could-not-load |
| `rk-success`, `rk-info` (+ `-soft`) | | Messages (`Notice`) |

Flood levels have their own colours in `Frontend/src/lib/levels.ts` (one place, mirrored by
`Backend/app/modules/scenario/levels.py`): Low risk #CFD9CC, Get ready #E9B949, Danger #B3392D, No data #C9C5BA.
Rescue coverage colours (red / amber / green areas) live in `components/rescue/commandMapLayers.ts`.

Contrast checked (WCAG AA, ≥ 4.5:1): ink, muted and forest on page and surface; white on brand and danger;
warning and ink on warning-soft; forest and muted on brand-soft; each level word on its level colour.

## 3. Type: five sizes

| Class | Size / line | Use |
| --- | --- | --- |
| `text-rk-display` | 32 / 40, 800 | One per page at most: the Home promise |
| `text-rk-title` | 24 / 32, 800 | Page title (`PageHeader`), big numbers (`StatTile`) |
| `text-rk-heading` | 18 / 26, 700 | Card and section titles, numbers in rows |
| `text-rk-body` | 16 / 24 | Reading text, buttons, row titles |
| `text-rk-small` | 14 / 20 | Second lines, labels, badges, legends |

Nothing a citizen must read is smaller than 14 px. Headings use `font-display` (Manrope), text uses Inter, Bangla
uses Noto Sans Bengali (already in the font stacks). The old `text-[11px]`-style sizes (about 380 of them,
mostly in the rescue panel and the flood map) are replaced screen by screen in Phase 4; do not add new ones.

## 4. Space, shape, motion

- Spacing on Tailwind's 4 px steps; cards `p-4`, rows `px-3 py-2`, gaps `gap-2` / `gap-3`.
- Radius: `rounded-xl` for controls and cards, `rounded-2xl` for floating panels, `rounded-full` for badges.
- Shadow: `shadow-card` at rest, `var(--rk-shadow-float)` for things over the map.
- Touch targets at least 48 px tall for main actions (`BigAction`, `ListRow`), 40 px for small controls.
- Motion: 150–300 ms colour/opacity only; the map tweens its fill. Respect `prefers-reduced-motion`.

## 5. Components (`Frontend/src/components/rk/`)

| Component | What it is | Used in |
| --- | --- | --- |
| `LevelBadge` | Flood level as icon + word on its colour | Warnings, rescue district list, map |
| `ChanceLegend` | Gradient bar of flood chance with the three level words where each starts, plus No data | Flood map (forecast layer) |
| `DemoBanner` | One line under the header in demo mode: "Demo day: 14 Jul 2026 (simulated)", not official, 999 · 1090 | Every page (app shell) |
| `PageHeader` | `h1` title, one line of help, the page's controls | Shelters |
| `StatTile` | One number, what it counts, an optional colour mark and a quiet note ("+12 demo") | Rescue side stats |
| `BigAction` | The main thing to do: ≥ 48 px, icon + words; `primary`, `danger`, `quiet` | Home |
| `ListRow` | A row you pick: lead mark, title, second line, right side; `selected` and `hot` states | Rescue district list |
| `Skeleton`, `EmptyState`, `ErrorState` | Loading, nothing to show, could not load. Empty and error always say it does not mean "no risk" | Home forecast card |
| `Notice`, `StatusBadge` | Messages with a tone | Across the portal |

Coming with the screens that need them (no abstraction before its first use): `StatusCard` (the map's answer
card), `BottomSheet` (phone map and rescue queue) in Phase 4, `MapShell` / `RokkhaMap` in Phase 5.

### States every interactive component has

Default, hover, keyboard focus (2 px emerald ring), selected/pressed (`aria-pressed` / `aria-current`), disabled
(60 % opacity, no pointer), loading (spinner inside, label kept).

## 6. Words

- Three levels: **Low risk**, **Get ready**, **Danger** (কম ঝুঁকি, প্রস্তুত থাকুন, বিপদ), plus **No data**.
- Count people, not requests: "875 people waiting".
- One question per suggestion: "Sunamganj Sadar: 18 people, no team. Send Jaago Boat 1 (66.4 km, has food and water)?"
- Say which day: "Across Bangladesh today · 14 Jul 2026"; in demo, "(simulated)".
- Plain verbs on buttons: "Open the flood map", "Get help now", "Send", "Skip".
