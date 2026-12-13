# Frontend production readiness: Rokkha portal (Next.js 14 + React 18 + Tailwind + Leaflet on Vercel)

Research date: 2026-11-17. Scope: public web portal (Next.js 14.2.35 App Router, React 18, TS, Tailwind 3, Leaflet 1.9, framer-motion, lucide-react, EN/BN, Vercel). Effort estimates are my inferences for a 2–4 person student team, not sourced.

## 1. Next.js 14 → 15 → 16 upgrade and the security advisories affecting 14.x

### Takeaway
Next.js 14 is out of support (EOL ~Oct 2025, last patch 14.2.35 in Dec 2025) and 2026 advisories (May 2026 batch, AVIF image-optimizer RCE, Windows cache path traversal) are explicitly unpatched on 14.x; the fix is to move to 16.4.5 (Active LTS) or at minimum 15.5.29 (Maintenance LTS, itself near/at EOL ~Oct 2026). Because Rokkha has no middleware, no server actions and image optimization disabled, its real exposure is lower than `npm audit` suggests, but staying on an EOL major is not defensible for a public alert portal. Recommended path: jump straight to 16.x using the official codemods (one PR, ~1–3 days).

### Cited Findings
**Support status**
- Next.js policy: each major gets Active LTS then Maintenance LTS; Maintenance LTS lasts 2 years from initial release; patches outside LTS are "rare… depending on severity" — [Next.js Support Policy](https://nextjs.org/support-policy) (as summarised in search; page not fetched in full)
- Next.js 14 EOL commonly given as 26 Oct 2025; final 14.x patch 14.2.35 on 11 Dec 2025; Next.js 15 EOL ~21 Oct 2026 (derived from 2-year rule, not printed on policy page) — [HeroDevs EOL timeline](https://www.herodevs.com/blog-posts/nextjs-eol-dates-version-support-timeline), [endoflife.ai Next 15](https://endoflife.ai/nextjs/15). Conflict: a May 2026 HeroDevs post calls everything before 15.5.x EOL — [HeroDevs CVE post](https://www.herodevs.com/blog-posts/cve-2026-44573-cve-2026-44577-cve-2026-44572-three-next-js-vulnerabilities-affecting-eol-versions)
- Paid backports for EOL Next versions exist (HeroDevs NES, TuxCare ELS) — not budget-appropriate for a student team — [HeroDevs NES](https://www.herodevs.com/support/next-js-nes), [TuxCare](https://tuxcare.com/blog/next-js-eol/)

**Advisories (14.x relevance)**
- CVE-2025-29927 (middleware authorization bypass via `x-middleware-subrequest`): affects versions before 14.2.25 / 15.2.3 → 14.2.35 is past the fix; also irrelevant to Rokkha (no middleware) — [Wiz CVE-2025-29927](https://www.wiz.io/vulnerability-database/cve/cve-2025-29927), [OSV](https://osv.dev/vulnerability/CVE-2025-29927), [Vercel postmortem](https://vercel.com/blog/postmortem-on-next-js-middleware-bypass)
- CVE-2025-55182 (React) / CVE-2025-66478 (Next) "React2Shell": unauthenticated RCE (CVSS 10.0) in the RSC Flight protocol, exploited in the wild. Next.js 13.x, **14.x stable**, Pages Router and Edge runtime NOT affected; only 14.3.0-canary.77+ canaries. Fixed in 15.0.5, 15.1.9, 15.2.6, 15.3.6, 15.4.8, 15.5.7, 16.0.7 — [Vercel changelog CVE-2025-55182](https://vercel.com/changelog/cve-2025-55182), [Oligo](https://www.oligo.security/blog/critical-react-next-js-rce-vulnerability-cve-2025-55182-cve-2025-66478-what-you-need-to-know), [GuardLayer](https://www.guardlayer.io/blog/react2shell-nextjs-cve-2025-55182). Conflict: a Dynatrace table lists 14.2.35 as the 14.x "fix" — [Dynatrace](https://www.dynatrace.com/news/blog/cve-2025-55182-react2shell-critical-vulnerability-what-it-is-and-what-to-do/) (likely conflating with the Dec-11 DoS fix below)
- CVE-2025-55184 (RSC DoS, infinite loop via crafted request to a Server Function endpoint) + CVE-2025-67779 (incomplete-fix follow-up) + CVE-2025-55183 (Server Function source code exposure): 14.x fix is **14.2.35** (covers 13.3+) — [Vercel bulletin](https://vercel.com/kb/bulletin/security-bulletin-cve-2025-55184-and-cve-2025-55183), [Next.js security update 2025-12-11](https://nextjs.org/blog/security-update-2025-12-11), [Tenable plugin "13.3.0 < 14.2.35"](https://www.tenable.com/plugins/was/115764)
- 2026 advisories (per a third-party roundup, verify against GitHub advisories): May 2026 batch of 13 (auth/middleware bypass, SSRF via WebSocket upgrades, RSC DoS, cache poisoning, XSS; incl. React CVE-2026-23870) states **13.x and 14.x affected, no 14.x fix**, fixed in 15.5.18 / 16.2.6; GHSA-2xp9-vwfh-vxw4 AVIF image-optimizer RCE (CVSS 9.5; self-hosted with `image/avif` in `images.formats`) affects 10.0.0–15.5.23, fixed 15.5.24 / 16.3.3; CVE-2026-75604 incremental-cache path traversal (Windows servers only) affects 13.4+, fixed 15.5.24 / 16.3.3; CVE-2026-27980 `/_next/image` disk-cache DoS fixed 15.5.14 / 16.1.7; CVE-2026-96889 SVG image RCE (glibc; workaround sharp ≥0.35.5) fixed 15.5.28 / 16.4.1; Sep 30 batch (CVE-2026-94483 image SSRF with `remotePatterns`) fixed 15.5.27 / 16.3.8; Nov 3 2026 batch of 7 (mostly `use cache` / Edge cookie leakage) fixed 15.5.29 / 16.4.5. Recommended safe versions: **16.4.5 or 15.5.29**; "14.x has no patched release" — [CentralCSP 2026 roundup](https://centralcsp.com/en/blog/nextjs-vulnerabilities-2026), [HeroDevs CVE-2026-27980](https://www.herodevs.com/blog-posts/cve-2026-29057-and-cve-2026-27980-two-new-vulnerabilities-affecting-end-of-life-next-js)

**What changes 14 → 15**
- React 19 minimum for App Router; `useFormState` → `useActionState`; upgrade `@types/react(-dom)` — [Next 15 upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-15)
- Async Request APIs: `cookies()`, `headers()`, `draftMode()`, `params`, `searchParams` become Promises (sync access temporarily allowed with warnings); client pages use `React.use(props.params)` — same source
- Caching defaults flipped: `fetch` no longer cached by default; Route Handler `GET` no longer cached; client router cache no longer reuses page segments (`staleTimes` to opt in) — same source
- `@next/font` removed; `serverComponentsExternalPackages` → `serverExternalPackages`; Speed Insights auto-instrumentation removed (must add `@vercel/speed-insights` manually); `NextRequest.geo/ip` removed — same source
- Codemod: `npx @next/codemod@canary upgrade latest` — same source

**What changes 15 → 16**
- Node ≥20.9, TS ≥5.1, browsers Chrome/Edge/Firefox 111+, Safari 16.4+ — [Next 16 upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-16)
- Turbopack default for `next dev` and `next build`; builds **fail** if a custom `webpack` config exists (use `--webpack` to opt out) — same source
- Synchronous Request API access fully removed; run `npx @next/codemod@canary next-async-request-api .` (the `upgrade` codemod doesn't do it); `npx next typegen` gives `PageProps<'/route'>` helpers — same source
- `middleware.ts` → `proxy.ts` (export `proxy`), Node runtime only (edge not supported in proxy); config flags renamed (e.g. `skipProxyUrlNormalize`) — same source
- `next/image` defaults: `minimumCacheTTL` 60s → 4h, `qualities` only `[75]`, 16 removed from `imageSizes`, local-IP optimization blocked, max 3 redirects, local images with query strings need `localPatterns.search`; `images.domains` deprecated — same source
- Removed: AMP, `next lint` (use ESLint CLI; codemod `next-lint-to-eslint-cli`), `serverRuntimeConfig`/`publicRuntimeConfig`, `experimental.dynamicIO/useCache` (→ `cacheComponents`), experimental PPR flag; `revalidateTag` needs a 2nd `cacheLife` arg; parallel route slots need `default.js`; `next build` no longer prints First Load JS sizes; React 19.2 (View Transitions, `useEffectEvent`, `<Activity>`); React Compiler support stable but opt-in (`reactCompiler: true`) — same source
- Agent-assisted path: `npx next@canary upgrade --agent=latest`; `npx @next/codemod@canary agents-md` — same source

### Inferences
- Rokkha-specific exposure today: no middleware (CVE-2025-29927 N/A), stable 14 (React2Shell N/A), image optimizer disabled (`unoptimized`) removes the AVIF/SVG/SSRF/disk-DoS image-optimizer class, no server actions reduces RSC/Server-Action DoS risk. Remaining risk = the unpatched May 2026 batch (some issues are in RSC/routing, not features you can switch off) + any future advisory. Upgrade is still P0 because "no fix will ever ship for 14".
- Recommended path: single upgrade 14.2.35 → 16.4.x (skip parking on 15 since 15's maintenance window is ending). Steps: (1) `npx @next/codemod@canary upgrade latest` (2) `next-async-request-api` codemod (3) bump `@types/react`, check framer-motion/react-leaflet/lucide peer deps for React 19 (framer-motion is now published as `motion`; react-leaflet v5 targets React 19 — verify) (4) replace `next lint` with ESLint flat config (5) add explicit `@vercel/speed-insights` if used (6) keep `images.unoptimized` (or self-host images as static). Effort: 1–3 days incl. regression testing; much easier once Playwright smoke tests exist (do §6 tests first or in parallel).
- After upgrading, add Dependabot/Renovate for `next`, `react`, `react-dom` patch releases — Next ships security fixes as patch/minor of the LTS line.

### Gaps
- Could not verify the 2026 CVE IDs/GHSA numbers directly on GitHub's advisory DB (only via a third-party roundup); report writer should treat exact IDs as "per CentralCSP".
- Did not confirm React 19 compatibility of framer-motion/react-leaflet versions currently pinned in the portal.

## 2. Security headers on Vercel and auth token storage

### Takeaway
Ship a static header set in `next.config` `headers()` now (HSTS, CSP without nonces, `frame-ancestors 'none'`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), because nonce CSP forces every page to dynamic rendering and kills CDN caching—bad for a low-bandwidth public portal. Move auth tokens out of localStorage into httpOnly+Secure+SameSite cookies set by the backend or a Next Route Handler BFF.

### Cited Findings
- Nonce-based CSP in Next.js requires proxy/middleware generating a per-request nonce and **all pages must be dynamically rendered**: static optimization and ISR disabled, no CDN caching by default, PPR incompatible, higher cost — [Next.js CSP guide](https://nextjs.org/docs/app/guides/content-security-policy)
- Non-nonce alternative: set CSP in `next.config.js` `headers()` with `script-src 'self' 'unsafe-inline'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `upgrade-insecure-requests` — same source
- Experimental SRI (`experimental.sri.algorithm: 'sha256'`) allows a hash-based strict CSP while keeping static generation; App Router only; experimental — same source
- `'unsafe-eval'` only needed in development (React debugging), not production — same source
- OWASP: "Do not store session identifiers in local storage as the data is always accessible by JavaScript" — [OWASP HTML5 Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html)
- OWASP WSTG lists JWTs/auth tokens in localStorage/sessionStorage as an XSS-reachable risk — [OWASP WSTG Testing Browser Storage](https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/11-Client-side_Testing/12-Testing_Browser_Storage)
- Cookie attributes recommendation (HttpOnly, Secure, SameSite=Strict/Lax) — [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- Note on Next 16 Nov-2026 advisory GHSA-f3mh-rxg3-f5g2: HttpOnly cookies can leak in `x-middleware-set-cookie` on Edge routes (needs attacker JS on same origin) — fixed 16.4.5 — [CentralCSP](https://centralcsp.com/en/blog/nextjs-vulnerabilities-2026)

### Inferences
- Concrete header set (in `next.config` `headers()` for `/(.*)`): `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` (Vercel already serves HTTPS; HSTS preload only once custom domain is final), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (must NOT be `no-referrer` because the OSM tile policy requires an accurate Referer — see §3), `Permissions-Policy: camera=(), microphone=(), geolocation=(self)` (keep geolocation if "near me" alerts exist), CSP with `connect-src 'self' <backend API origin>`, `img-src 'self' data: blob: <tile hosts>`, `font-src 'self'` (next/font self-hosts), `frame-ancestors 'none'`. Start as `Content-Security-Policy-Report-Only` for a week. Effort: 0.5–1 day.
- Token storage: since backend is separate (FastAPI-style API), best option is backend sets `HttpOnly; Secure; SameSite=Lax` cookie on a shared parent domain, or a Next Route Handler BFF (`app/api/auth/*`) that exchanges credentials and sets the cookie, then proxies API calls. Cross-site cookies (vercel.app ↔ separate API domain) are third-party cookies and increasingly blocked by browsers, so a same-site custom domain (portal.example + api.example) or BFF proxy is needed. Add CSRF protection (SameSite + CSRF token or Origin check) once cookies are used. Effort: 2–4 days across frontend+backend.
- Until migration: shorten token lifetime, keep strict CSP, avoid `dangerouslySetInnerHTML` (XSS is what makes localStorage tokens dangerous).

### Gaps
- Did not verify browser behaviour of third-party cookies in late 2026 (Chrome's plans changed several times).
- No Vercel-specific doc fetched on `vercel.json` headers vs `next.config` headers precedence.

## 3. Map performance and UX (Leaflet vs MapLibre vs deck.gl, tiles, simplification, offline, a11y)

### Takeaway
For 64 district polygons, Leaflet is fine if the GeoJSON is simplified/quantized (mapshaper/TopoJSON) and rendered with the Canvas renderer; MapLibre GL becomes worthwhile only if you add upazila-level (~500) polygons, vector basemaps, or offline/PMTiles. The bigger production risk is tile licensing: the public OSM tile server forbids offline/prefetch and can block heavy users; MapTiler and Stadia free tiers are non-commercial only. A self-hosted Protomaps PMTiles basemap is the cheapest durable option.

### Cited Findings
- OSM tile policy: no SLA, may block without notice; clear attribution required; accurate Referer required, don't set a Referrer-Policy that strips it; honour caching headers (≥7 days); **no prefetch/bulk download, no "download for offline", no .mbtiles archives**; HTTPS `https://tile.openstreetmap.org/{z}/{x}/{y}.png` only; recommends making tile URL configurable — [OSMF Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/)
- MapTiler free plan limited to non-commercial use and R&D; exceeding limits can suspend service — [MapTiler Cloud terms](https://www.maptiler.com/cloud/terms/), [MapTiler pricing](https://www.maptiler.com/cloud/pricing/); quota figures conflict (third-party says 5,000 sessions/100k requests per month) — [frontdeskreview](https://frontdeskreview.com/software/maps-api/maptiler/)
- Stadia Maps free plan: 200,000 credits/month shared across APIs; commercial use not permitted; no overage (hard stop); non-commercial academic use permitted — [Stadia "what does a free map API cost"](https://stadiamaps.com/learn/what-does-a-free-map-api-cost/)
- Protomaps: free world basemap as a single static `.pmtiles` file; MapLibre reads byte ranges via HTTP range requests; any static host with range + CORS works (recommends Cloudflare R2); noncommercial use free, commercial → GitHub Sponsor; style.json can be generated at build time — [Protomaps](https://protomaps.com/), [Protomaps intro](https://protomaps.com/intro)
- PMTiles works with both MapLibre GL and Leaflet — [Supabase: self-host maps with Protomaps](https://supabase.com/blog/self-host-maps-storage-protomaps)
- Newsrooms use PMTiles to make self-hosted maps that "cost next to nothing" and can work offline — [MuckRock](https://www.muckrock.com/news/archives/2024/feb/13/release-notes-how-to-make-self-hosted-maps-that-work-everywhere-cost-next-to-nothing-and-might-even-work-in-airplane-mode/), [NPR apps blog](https://blog.apps.npr.org/2024/11/26/slippy-maps.html)

### Inferences
- Keep Leaflet for now (lower risk; you already have it working). Quick wins (≈1 day): run district GeoJSON through `mapshaper -simplify 10% keep-shapes -o precision=0.0001` or convert to TopoJSON (shared borders deduped) — typical 64-district country boundary files shrink from MBs to <200 KB; serve as a static file from `/public` with long cache; use `L.canvas()` renderer (`preferCanvas: true`) instead of SVG; lazy-load the map component with `next/dynamic({ ssr: false })` and show a skeleton.
- Tiles: make the tile URL an env var; use CARTO/OSM raster with correct attribution for the competition demo; for production move to a Protomaps PMTiles extract of Bangladesh (small file) hosted on Cloudflare R2 (free egress tier) → no third-party quota, and offline caching via service worker becomes legal (it's your own file). Effort: 1–2 days.
- MapLibre GL JS (WebGL, vector tiles, data-driven `fill-color` expressions with feature-state) is the upgrade path if you add finer admin levels, smooth hover at scale, or vector basemaps; deck.gl is overkill for 64 polygons (it shines for 100k+ points/heatmaps). Migration effort: 3–5 days. Caveat: WebGL on very low-end Android may be slower than Leaflet raster — test on a real budget device.
- Map accessibility: the map is not usable by screen readers or keyboard alone; provide a parallel accessible table/list of districts with risk level (sortable, in both languages), a text legend that doesn't rely only on colour (colour-blind safe sequential palette + pattern/labels), keyboard focusable district list that pans the map, and `aria-label` on map container. Effort: 1–2 days.

### Gaps
- CARTO basemap free usage limits not found (search returned nothing); verify CARTO's attribution/terms for non-commercial vs public-service use.
- No sourced benchmark comparing Leaflet vs MapLibre for choropleths; recommendation is reasoning, not measured.
- Did not verify Vercel's support for HTTP range requests on large static files (hence R2 suggestion).

## 4. Performance (Core Web Vitals, bundle, code-splitting, Bangla fonts, low bandwidth)

### Takeaway
Target "good" Core Web Vitals at p75 on mobile (LCP ≤2.5s, INP ≤200ms, CLS ≤0.1). The biggest wins for Rokkha are splitting the ~1,800-line client page into server components + lazily loaded client islands (map, charts, framer-motion), self-hosting a subsetted Bangla font via next/font, and budgeting JS for 3G.

### Cited Findings
- Good thresholds: LCP ≤2.5s, INP ≤200ms, CLS ≤0.1, assessed at the 75th percentile of page loads; same thresholds for mobile and desktop; INP replaced FID in March 2024 — [web.dev: defining CWV thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds), [corewebvitals.io](https://corewebvitals.io/core-web-vitals)
- Needs-improvement bands: LCP 4.0s, INP 500ms, CLS 0.25 (secondary table) — [specification.website](https://www.specification.website/spec/performance/core-web-vitals/)
- Next 16 removed "First Load JS" metrics from `next build`; Next recommends Lighthouse or Vercel Analytics for real route performance — [Next 16 upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-16)
- React Compiler is stable in Next 16 (opt-in), auto-memoizes components; increases build time — same source

### Inferences
- Refactor plan for the 1,800-line `page.tsx` (2–4 days): make `page.tsx` a Server Component that fetches data and passes props; extract sections into `components/<feature>/*`; mark only interactive leaves `'use client'`; load map, charts and modals with `next/dynamic` (`ssr:false` for Leaflet); replace framer-motion page-wide animations with CSS transitions or `LazyMotion` + `m` components to cut bundle; respect `prefers-reduced-motion`.
- Bundle analysis: `@next/bundle-analyzer` (webpack) or Turbopack's analyzer in Next 16; set a JS budget (e.g. <170 KB gzipped initial JS on the home route is a common web.dev-style budget for slow 3G — my estimate, not sourced here).
- Fonts: `next/font/google` with `Noto_Sans_Bengali` or `Hind_Siliguri` using `subsets: ['bengali','latin']`, `display: 'swap'`, 1–2 weights only; next/font self-hosts so CSP `font-src 'self'` works and no Google request leaks user IPs.
- Low bandwidth (BD 3G/2G): pre-render static shells (avoid nonce CSP — §2), serve district GeoJSON as cached static asset, compress API JSON (gzip/brotli on backend), use `stale-while-revalidate` caching (SWR/TanStack Query) so last known alerts show offline, consider a PWA service worker (Serwist) caching the shell + latest alerts + PMTiles for offline viewing; add a "lite mode" without map/animations. Test with Lighthouse "Slow 4G" and Chrome DevTools "3G" throttling and on a real low-end Android.
- Effort: font + dynamic imports 0.5 day; page refactor 2–4 days; PWA/offline 2–3 days.

### Gaps
- No sourced Bangladesh-specific network stats (median mobile speed) gathered here.
- next/font Bengali subset availability not verified against current Google Fonts metadata.

## 5. Design system and i18n

### Takeaway
Adopt shadcn/ui (copy-in components built on Radix primitives + Tailwind) with CSS-variable design tokens to get accessible dialogs/menus/tabs and a consistent dark mode, plus shared Skeleton/Empty/Error components. Replace the big TS translation file with next-intl (App Router-native, ICU messages, `[locale]` routing, `Intl` formatting for `bn-BD`).

### Cited Findings
- next-intl App Router setup with i18n routing (`app/[locale]/`, `routing.locales`, `generateStaticParams` per locale, `setRequestLocale` for static rendering) — [next-intl docs: with i18n routing](https://next-intl.dev/docs/getting-started/app-router/with-i18n-routing)
- Newer next-intl supports static rendering with locale routing without `setRequestLocale` via Next root params — [next-intl blog: root params](https://next-intl.dev/blog/nextjs-root-params) (requires `next/root-params`, which Next 16 supports per [Next 16 upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-16))
- Pitfall: forgetting `setRequestLocale` silently makes pages dynamic; with v4+ some report pages rendering default-locale text — [skills.sh write-up](https://skills.sh/hubeiqiao/skills/next-intl-setrequestlocale-ssg-fix) (low-authority source)

### Inferences
- shadcn/ui: `npx shadcn@latest init` (supports Tailwind 3 and 4); add Button, Dialog, Sheet, Tabs, Tooltip, Skeleton, Alert, Toast/Sonner; tokens as CSS vars (`--background`, `--primary`, risk-level colours `--risk-low…--risk-extreme`) mapped in `tailwind.config`; dark mode via `next-themes` + `class` strategy. Radix gives focus management/ARIA for free. Effort: 2–4 days incremental adoption.
- Storybook: useful but optional for a student team; a cheaper alternative is a `/dev/components` route used by Playwright visual snapshots. If used, Storybook 8/9 with `@storybook/nextjs` + a11y addon. Effort 1 day setup.
- Standard states: every data widget gets `loading.tsx`/Skeleton, `EmptyState`, `ErrorState` with retry, plus App Router `error.tsx` and `not-found.tsx` per segment.
- i18n: next-intl over i18next because it is built for RSC/App Router (messages read on server, not shipped wholesale to client). Use `/en` and `/bn` locale prefixes (good for SEO + shareable alert links), `hreflang` alternates, `<html lang>` set per locale. Split messages into JSON per namespace (`messages/bn/alerts.json`). Formatting: `useFormatter()` / `Intl.NumberFormat('bn-BD')` renders Bengali digits (০-৯) and `Intl.DateTimeFormat('bn-BD', {timeZone:'Asia/Dhaka'})`; decide per-surface whether to use Bengali or Latin digits (`numberingSystem: 'latn'`) for data tables. Effort: 2–3 days migration.

### Gaps
- Did not fetch shadcn/ui or Radix docs directly this session (no tool budget); claims about shadcn init/Tailwind support are from prior knowledge, should be checked at https://ui.shadcn.com/docs.
- No bn-specific next-intl issues found.

## 6. Testing/QA, CI and Vercel deployment for non-owner teammates

### Takeaway
Add a GitHub Actions pipeline: typecheck + lint + Vitest/RTL unit tests + Playwright E2E smoke (EN and BN) with `@axe-core/playwright` a11y checks + Lighthouse CI budgets. The teammate-commit deploy problem is a Vercel Hobby limitation (only the owner can trigger deployments on private repos); the free workaround is a GitHub Actions workflow deploying with the owner's Vercel token via `vercel build` + `vercel deploy --prebuilt`, though there are community reports that the commit-author check can still block CLI deploys.

### Cited Findings
- Vercel: for a private repo connected to a team project, the committer must be a Pro team member or the Hobby team owner; on Hobby only the account owner can trigger deployments; fixes: upgrade to Pro or have the owner deploy — [Vercel KB: commits not triggering deployments](https://vercel.com/kb/guide/why-aren-t-commits-triggering-deployments-on-vercel), [Vercel KB](https://vercel.com/kb/guide/commits-not-triggering-deployments)
- Community: "The Hobby Plan does not support collaboration for private repositories"; staff/community answer = upgrade to Pro or make repo public — [Vercel community: Hobby private repo collaborators](https://community.vercel.com/t/hobby-account-private-repo-collaborators-deployment-blocked/1030), [community thread 36192](https://community.vercel.com/t/vercel-deployment-blocked-because-commit-author-does-not-have-contributing-access-on-hobby-plan/36192/1)
- A user was blocked even on `vercel --prod` CLI deploys from a private repo because the commit author didn't match; suggested fix: make commit email match the Vercel account; no confirmed resolution — [Vercel community 42775](https://community.vercel.com/t/title-deployment-blocked-on-hobby-plan-private-repo-from-cli/42775)
- Official GitHub Actions recipe: secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`; `vercel pull --environment=preview|production`, `vercel build [--prod]`, `vercel deploy --prebuilt [--prod]`; disable native git deploys with `"git": {"deploymentEnabled": false}` in `vercel.json`; build-time system env vars not available with `--prebuilt`; can use GitHub environment protection for prod — [Vercel KB: GitHub Actions with Vercel](https://vercel.com/kb/guide/how-can-i-use-github-actions-with-vercel)

### Inferences
- Testing stack (all free): Vitest + @testing-library/react + jsdom for utils/hooks/components (formatters, risk-colour mapping, translation completeness test that every `en` key exists in `bn`); Playwright for E2E smoke of 5–8 critical journeys (home loads, map renders 64 districts, district detail, language switch, SOS/alert subscribe form validation, login) on Chromium + mobile viewport; `@axe-core/playwright` `AxeBuilder().withTags(['wcag2a','wcag2aa'])` assertion per page; Lighthouse CI (`@lhci/cli`) with assertions (performance ≥0.8, a11y ≥0.95) against the preview URL; visual regression via Playwright `toHaveScreenshot()` (free) rather than Chromatic/Percy. Effort: 2–3 days initial, CI wiring 0.5 day.
- Deployment options ranked for the team: (a) teammate who owns the Vercel project keeps it but switches to the GitHub Actions + `--prebuilt` workflow with his token stored as a repo secret, so anyone's merged PR deploys (free; test whether commit-author check still triggers — use a bot/owner identity for the deploy commit if needed); (b) make the portal repo public (Hobby then deploys collaborator commits per community answers; acceptable for an open public-service project, but audit for secrets first); (c) Vercel Pro ($20/user/month) — likely not worth it; (d) Cloudflare Pages/Netlify free tiers allow team builds but would change hosting. Note Hobby is for non-commercial personal use per Vercel's fair-use terms.
- Branch protection: require CI green + 1 review on `production` branch; preview deploys per PR give reviewers a URL.

### Gaps
- Could not confirm from an official Vercel source whether public repos on Hobby accept non-owner collaborator commits (only community replies).
- Did not fetch Playwright/axe docs this session; API names are from prior knowledge (https://playwright.dev/docs/accessibility-testing).
- Vercel Pro per-seat price not re-verified in 2026.

## 7. Analytics and monitoring

### Takeaway
Free tiers are enough: Vercel Web Analytics (50k events/month on Hobby) + Speed Insights free tier (10k events/30 days) for real-user CWV, and Sentry Developer (5k errors/month, 1 user) for frontend errors; Umami self-hosted is the privacy-friendly option if you outgrow Vercel's quota.

### Cited Findings
- Vercel Web Analytics on Hobby: 50,000 events/month included; collection pauses after grace period — [Vercel Analytics limits and pricing](https://vercel.com/docs/analytics/limits-and-pricing)
- Speed Insights free tier: available on every plan, any number of projects, 10,000 events per team per 30 days (Aug 2026 changelog); older docs said Hobby limited to one project — [Vercel changelog: Speed Insights free tier](https://vercel.com/changelog/speed-insights-free-tier), [Speed Insights limits](https://vercel.com/docs/speed-insights/limits-and-pricing), [Hobby plan](https://vercel.com/docs/plans/hobby)
- Next 15+ removed Speed Insights auto-instrumentation; add it manually per quickstart — [Next 15 upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-15)
- Sentry Developer plan: free forever, 1 user, ~5,000 errors/month, 50 replays, 1 uptime monitor; Team plan $26/mo (annual) with 50k errors, unlimited users; span/retention numbers conflict across sources — [Sentry pricing](https://sentry.io/pricing/), [costbench Sentry free plan](https://costbench.com/software/developer-tools/sentry/free-plan/), [last9 Sentry pricing](https://last9.io/blog/sentry-pricing/)

### Inferences
- Use `@sentry/nextjs` with low `tracesSampleRate` (0.05–0.1), `replaysSessionSampleRate: 0`, `replaysOnErrorSampleRate` small, and `beforeSend` to strip tokens/phone numbers; tunnel route (`tunnelRoute`) avoids ad-blockers and fits CSP `connect-src 'self'`. 1 user limit means one shared team login or apply for Sentry's sponsored/education programs. Effort: 0.5 day.
- Privacy: Vercel Web Analytics is cookieless; Umami (open-source, self-hostable on free Postgres e.g. Supabase/Neon) or Plausible (paid, cloud) are cookie-free alternatives — no consent banner needed under most regimes. Add uptime check (Sentry uptime monitor or UptimeRobot free) on the portal and API.

### Gaps
- Umami Cloud free tier and Plausible pricing were not retrieved (search returned only Sentry); verify at https://umami.is/pricing and https://plausible.io/#pricing.

## Prioritized upgrade list (inference; effort for 2–4 student devs)

| Pri | Item | Why | Effort |
|---|---|---|---|
| P0 | CI on GitHub Actions: `tsc --noEmit`, ESLint, `next build` on every PR | No CI today; catches broken builds before Vercel | 0.5 d |
| P0 | Playwright smoke tests (EN/BN, map renders, forms) + axe checks | Safety net for the upgrade and refactor | 2 d |
| P0 | Upgrade Next 14.2.35 → 16.4.x + React 19 via codemods | 14 is EOL; 2026 advisories unpatched on 14 | 1–3 d |
| P0 | Static security headers (HSTS, CSP report-only→enforce, frame-ancestors, nosniff, Referrer-Policy keeping Referer, Permissions-Policy) | Cheap XSS/clickjacking hardening without losing static caching | 0.5–1 d |
| P1 | Move tokens from localStorage to httpOnly cookies (backend or Route Handler BFF) + CSRF | OWASP guidance; XSS can steal localStorage tokens | 2–4 d |
| P1 | Fix deploy flow: GH Actions `vercel deploy --prebuilt` with owner token (or public repo) | Teammates' commits don't deploy on Hobby | 0.5–1 d |
| P1 | Split 1,800-line page into RSC + client islands; `next/dynamic` for map/charts; LazyMotion | INP/LCP on low-end phones | 2–4 d |
| P1 | Simplify district GeoJSON (mapshaper/TopoJSON), Canvas renderer, static cached file | Payload size on 3G | 0.5–1 d |
| P1 | Tile provider compliance: configurable URL, attribution, no prefetch; plan PMTiles self-host | OSM policy can block; MapTiler/Stadia free = non-commercial | 0.5 d now / 1–2 d PMTiles |
| P1 | next/font Bangla subset, `lang` per locale | CLS/LCP + correct Bangla shaping | 0.5 d |
| P2 | next-intl migration with `/en` `/bn` routes, `bn-BD` number/date formatting | Maintainable translations, SEO, smaller client bundle | 2–3 d |
| P2 | shadcn/ui + tokens + dark mode + Skeleton/Empty/Error components | Accessibility + consistency | 2–4 d |
| P2 | Accessible district table alternative to map; colour-blind safe palette | Map is inaccessible to screen readers | 1–2 d |
| P2 | Sentry + Speed Insights + Vercel Analytics | Know about errors and real CWV | 0.5 d |
| P2 | Lighthouse CI budgets + Playwright visual snapshots | Prevent regressions | 1 d |
| P3 | PWA/offline (service worker, cached last alerts + own PMTiles) | Connectivity drops during disasters | 2–3 d |
| P3 | MapLibre GL migration (only if adding upazila-level layers/vector basemap) | Scale/smoothness | 3–5 d |
| P3 | Storybook | Nice-to-have for a small team | 1 d |
| P3 | Nonce CSP or experimental SRI strict CSP | Strongest CSP, but nonce forces dynamic rendering | 1–2 d |
