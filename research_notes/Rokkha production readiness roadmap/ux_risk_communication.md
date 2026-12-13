# UX/UI and Risk-Communication Best Practices for Rokkha (Flood Early-Warning Web/PWA)

Scope: design patterns from leading hazard products, risk-communication research (WMO, CAP, probability wording, colour), Bangla localization and low-literacy reach, WCAG 2.2 AA for maps, mobile-first emergency patterns. Researched 2026-11-17. Some primary documents (WMO-No. 1150 full text, OASIS CAP v1.2 spec text, NN/g originals) were not retrieved directly; secondary summaries are flagged as such.

Rokkha problems listed in the brief: two nav menus with different page names; map below the fold; duplicate date pickers; decorative home map whose legend looks like real data; alerts page shows "0 / no forecast" while loading; phone layout is a squeezed desktop; 39 axe violations; "Get Started" leads to a login wall.

---

## 1. How leading hazard products design their flood UX

### Takeaway
The best products open on a map. They show a small, fixed set of colour-coded severity levels, translate abstract numbers (river rises, gauge readings) into a visual of extent and depth, and pair every alert with what to do and where to go (shelters). They also admit uncertainty openly, using "unknown" states and "virtual/unverified" gauge labels. In Bangladesh, the products that work combine an app with voice calls and human relays.

### Cited Findings
- **Google Flood Hub / Search / Maps.** Flood levels appear as coloured pins, with red for severe flooding. Alerts show inundation maps (extent and depth) on top of Google Maps. Google's reasoning is that "most global flood alerts only provide information on how much a river will rise (e.g. 30 cm), which doesn't always mean people can know what that would mean for them and their village"; the Flood Hub shows the same depth and extent "in a more visual format." — [Google blog: expanding ML flood forecasting](https://blog.google/technology/ai/expanding-our-ml-based-flood-forecasting/); [Android Central](https://www.androidcentral.com/apps-software/google-flood-hub-expanding-to-80-countries)
- Flood Hub severity tiers are Warning, Danger and Extreme. In India, Bangladesh and Brazil, the official government agency sets the warning and danger levels; elsewhere, "warning" is roughly a 2-year return-period flood and "danger" roughly a 5-year flood. — [Google: Flood Hub expert mode / virtual gauges](https://sites.research.google/gr/floodforecasting/flood-hub-expert-mode)
- The Flood Hub API has an explicit `UNKNOWN` severity: "we don't have enough information to determine the severity." — [Google Flood Forecasting API floodStatus](https://developers.google.com/flood-forecasting/rest/v1/floodStatus)
- "Virtual gauges" are locations where quality assessment was not possible, and the UI labels them separately. Flood Hub states that it covers only riverine floods, not flash floods. — [Google Flood Hub expert mode](https://sites.research.google/gr/floodforecasting/flood-hub-expert-mode)
- A 2025 expert update added inundation-history maps, which show flood-risk areas even when no flood is active, and a layers panel for toggling layers independently. — [Google blog: Advanced Flood Hub features](https://blog.google/innovation-and-ai/products/advanced-flood-hub-features-for-aid-organizations-and-governments/)
- Google says it is "hyper-focused on making alerts more local, accessible, actionable and accurate." Training in Bangladesh covered how to read the alerts and flood maps and "how to act and notify others." Barriers found: lack of smartphones and lack of trust in technological warnings. Respondents preferred warnings from local leaders, loudspeakers and phone calls. Google uses volunteers (SEEDS) and the Bangladesh Red Crescent to reach people without phones. — [Financial Express BD, 2020](https://thefinancialexpress.com.bd/views/doing-it-with-google-across-whole-bangladesh-1599242191); [Google blog: India & Bangladesh](https://blog.google/innovation-and-ai/products/flood-forecasts-india-bangladesh/)
- Google-cited survey results: 65% of people who received a warning before flooding took protective action. A Yale-partnered study found 70% of alert recipients got the alert before the water arrived. The underlying methodology was not found. — [Financial Express BD](https://thefinancialexpress.com.bd/views/doing-it-with-google-across-whole-bangladesh-1599242191)
- **FFWC Bangladesh (BWDB).** It publishes bulletins over about 127 water-level stations, using two thresholds: "warning level" and "danger level." Bulletins name rivers and stations that may cross the danger level "within the next 24 to 48 hours," and list districts at risk "in next 72 hours." — [Financial Express](https://thefinancialexpress.com.bd/national/water-levels-in-7-rivers-above-danger-level-flooding-persists-in-netrokona-habiganj); [Dhaka Tribune](https://www.dhakatribune.com/amp/bangladesh/416574/ffwc-5-northern-districts-at-risk-of-flooding-in); [TBS](https://www.tbsnews.net/bangladesh/short-term-flood-warning-issued-rangpur-sylhet-regions-1468861)
- **Disaster Alert for BD** (Practical Action with MoDMR, launched 2020): multi-hazard warnings (flood, cyclone, heatwave); users add their location and receive updates **by phone call**; weather updates, preparedness guidance, and links to volunteers and government responders. English and Bengali. Its promo claims "AI-generated voice alerts in Bangla" (marketing claim, unverified). — [TBS](https://www.tbsnews.net/node/722414); [App Store](https://apps.apple.com/us/app/-/id6743391177); [PreventionWeb](https://www.preventionweb.net/news/building-community-resilience-through-digital-innovations-bangladesh)
- **FEMA app:** real-time weather alerts for up to five locations, an open-shelter map (shelter data from the American Red Cross), safety tips, an emergency kit checklist, meeting locations, and sharing alerts with loved ones. — [FEMA Mobile Products](https://www.fema.gov/about/news-multimedia/mobile-products); [archived FEMA mobile app page](https://webarchive.library.unt.edu/web/20201218015456mp_/https://www.fema.gov/mobile-app)
- **American Red Cross "Emergency" app:** customisable alerts (including flood), maps and radar, an interactive open-shelter map, and a dynamic preparedness to-do list. The Red Cross First Aid app keeps its content on-device so it works without internet. A noted weakness is reliance on connectivity during a crisis. — [App Store: Emergency](https://apps.apple.com/us/app/id954783878); [The Survival Mom](https://thesurvivalmom.com/smartphone-alerts-emergency-apps/)
- **GDACS:** three alert levels (green, orange, red) that combine hazard with exposure and vulnerability, so the same physical event can be green in an empty area and red in a dense, vulnerable one. The Alerts page filters by level. — [GDACS Guidelines 2014](https://un-spider.org/sites/default/files/GDACS%20Guidelines%202014_-_FINAL.PDF); [GDACS earthquake model](https://gdacs.org/Knowledge/models_EQ.aspx); [GDACS Alerts](https://www.gdacs.org/Alerts)

### Inferences
- Rokkha's home screen should *be* the live district map, with a single plain-language status sentence ("3 districts on Alert, 9 on Watch today") above it, not a decorative map. Google's "what does a 30 cm rise mean for my village" reasoning supports putting the hazard-zone depth layer and the "my place" answer front and centre.
- Use a Flood Hub-style layers panel (forecast probability / satellite-observed / hazard depth / facilities) in place of a stack of controls above the map. That fixes "map below the fold."
- Show "No data / Unknown" as its own visible state, separate from "No risk," following Google's `UNKNOWN`. This directly fixes the "0 / no forecast" flash.
- Label Rokkha's ML probabilities as model output, separate from FFWC's official warning and danger levels. Flood Hub defers to government thresholds in Bangladesh, and doing the same builds trust. Show a "source: FFWC / Rokkha model / Sentinel-1" badge on each layer.
- Pair alerts with nearest shelters and hospitals and a checklist, as FEMA and Red Cross do. Rokkha already has the OSM data.
- Make the core content work offline (a PWA cache of the last forecast, shelters and checklist), following Red Cross First Aid.

### Gaps
- No published UI spec or usability study for Flood Hub's interface was found.
- The ffwc.gov.bd site UX, the 1090 IVR flow, and Windy, Zoom Earth and MyRadar layer-switcher patterns were not documented by any retrieved source. Descriptions of these would rest on general knowledge and are omitted.

---

## 2. Risk communication: alert levels, wording, uncertainty, colour

### Takeaway
Use few, fixed, named levels. Each level carries severity, likelihood, timing, area, a source, and a concrete instruction ("what to do"), following the CAP fields. Give probabilities as defined numbers paired with a verbal label, because words like "possible" and "likely" are read inconsistently. Encode levels with lightness, label and icon, not hue alone, and avoid red/green contrasts and rainbow scales. Never present "low" as "safe."

### Cited Findings
- WMO-No. 1150 (2015) gives a roadmap from weather forecasts to impact-based forecast and warning services. Part II, "Putting Multi-Hazard IBFWS into Practice," launched 9 Dec 2021 as an adjunct, and the original remains current. — [WMO PR 2015](https://extranet.wmo.int/edistrib_exped/grp_tc_caem/grp_prs/_en/2015/2015_06/2015-06-12-PR-6852-WDS-PWS-WMO-No-1150_en.pdf); [WMO 2022 notice](https://extranet.wmo.int/edistrib_exped/grp_has/_en/Archives%202011_2022/Archives%202022/04232-2022-S-DPS-IBFWS16_en.pdf)
- WMO impact-based forecasting uses a risk matrix that crosses likelihood (uncertainty about where and how severe) with impact (vulnerability and exposure). — [WMO ETRP IBF material](https://etrp.wmo.int/mod/resource/view.php?id=10058); [Typhoon Committee IBF training](https://www.typhooncommittee.org/SSOP/Training/DAY%201%20PDF/3_c_3Impact%20based%20forecasting.pdf); the UK Met Office applies the same impact-by-likelihood matrix to its yellow, amber and red warnings — [Met Office: How are weather warnings categorised?](https://www.metoffice.gov.uk/blog/2025/how-are-weather-warnings-categorised)
- WMO's expert team lists "standardizing IBF messaging protocols and formats, such as colour-coding, language, icons" as ongoing work, so no single mandated global palette exists. WMO material lists "What should people do?" as a question every warning must answer. — [WMO PWS expert team page](https://old.wmo.int/extranet/pages/prog/amp/pwsp/pws-etimpact_en.html); [WMO: Communicating for Life-saving Action](https://wmo.int/node/25535)
- WMO uncertainty guidance: "Important to precisely define probability, and educate users accordingly. The public can learn that 10% chance of rain means 10% chance within the forecast area during the forecast period." Icons handle uncertainty poorly, so one approach is to superimpose the probability on the icon. Badly communicated uncertainty loses its benefit. — [Gill, WMO PWS presentation](https://old.wmo.int/extranet/pages/prog/amp/pwsp/documents/Gill.pdf)
- **CAP v1.2** (OASIS Standard, 1 July 2010) requires `urgency` (Immediate / Expected / Future / Past / Unknown), `severity` (Extreme / Severe / Moderate / Minor / Unknown) and `certainty` (Observed / Likely / Possible / Unlikely / Unknown). `instruction` (recommended actions) is optional in the spec, but Google Public Alerts "strongly recommends" it and discourages "Unknown" severity or certainty. — [Google Public Alerts CAP requirements](https://developers.google.com/public-alerts/guides/cap-requirements/entities/info?hl=en); [CAP-NZ technical standard](https://www.civildefence.govt.nz/assets/Uploads/documents/publications/guidelines/technical-standards/Common-Alerting-Protocol-CAP-NZ-Technical-Standard-TS04-18-FINAL.pdf); [Nixle CAP field summary](https://supportcenter.nixle.com/hc/en-us/articles/19077455034907-Nixle-Alert-Message-CAP-Fields-IPAWS); canonical spec: docs.oasis-open.org/emergency/cap/v1.2/ (not fetched)
- UK Environment Agency review: vague terms like "possible" or "small chance" are weakly defined, and percentages or frequencies convey the forecaster's meaning best. People do understand clear statements like "30% chance of rain." Evidence on public response to probabilistic flood warnings specifically is thin. — [EA summary: communication of probabilistic flood warnings](https://assets.publishing.service.gov.uk/media/602e8f28d3bf7f7214adbde9/Communication_and_dissemination_of_probabilistic_flood_warnings_summary.pdf); [EA lit review](https://assets.publishing.service.gov.uk/media/602e90f88fa8f54325716423/Communication_and_Dissemination_of_Probabilistic_Flood_Forecasts_-lit_review_3.pdf)
- An Australian flash-flood study (AJEM, April 2026) found "likely" and "possible" were interpreted inconsistently, and recommends defined numerical probabilities paired with verbal terms. — [AIDR AJEM April 2026](https://knowledge.aidr.org.au/resources/ajem-april-2026-flash-flood-knowledge-and-uncertainty-communication-in-warnings-an-australian-study/)
- NOAA-hosted hurricane research: the public prefers receiving both words and numbers. — [NOAA repository](https://repository.library.noaa.gov/view/noaa/47654/noaa_47654_DS1.pdf)
- Bangladesh: "it is not adequate to just provide communities with the warning message, it is vital to also provide them with actionable information." CARE's SUFAL project sent "to-do advisories" with warnings, and CARE reports that 93% of people who received an early flood forecast took proactive measures (NGO-reported). — [Practical Action / PreventionWeb](https://www.preventionweb.net/quick/102137); [CARE](https://www.care.org/news-and-stories/before-the-floods-how-an-early-warning-is-saving-lives-in-bangladesh/)
- **Colour:** red–green is the most common colour-vision deficiency, so avoid red and green together. Rainbow scales distort data and confuse colour-blind readers. Viridis-family maps are perceptually uniform and colour-blind safe. Add redundant encoding (shape, label, texture) so the map still works in greyscale. Test with Coblis and use ColorBrewer's colour-blind-safe filter. — [NCEAS colorblind-safe schemes](https://nceas.ucsb.edu/sites/default/files/2022-06/Colorblind%20Safe%20Color%20Schemes.pdf); [Nature: colour in science](https://media.nature.com/original/magazine-assets/d41586-021-02696-z/d41586-021-02696-z.pdf); [viridis vignette](https://packages.oit.ncsu.edu/cran/web/packages/viridis/vignettes/intro-to-viridis.html); [Atlas GIS colour theory](https://atlas.co/courses/gis-basics/color-theory-in-cartography/)
- WCAG 1.4.1 Use of Color: colour must not be the only visual means of conveying information. — [W3C Understanding 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)

### Inferences (concrete for Rokkha)
- **Level model.** Keep the thresholds, but give each level a fixed name, colour, icon, CAP mapping and instruction:
  - *Low / নিম্ন* (<18%): neutral grey-blue, never green. Copy: "Low chance today — not zero. Keep checking." This avoids false reassurance.
  - *Watch / সতর্কতা* (18–37.5%): yellow-amber with a dark outline, plus an eye or exclamation icon. CAP: severity Moderate, certainty Possible, urgency Future/Expected. Instruction: prepare (documents in plastic bags, charge phones, know your shelter).
  - *Alert / বিপদ* (≥37.5%): dark red or magenta with a white icon. CAP: severity Severe, certainty Likely, urgency Expected. Instruction: move valuables and livestock up, follow local announcements, be ready to go to a shelter.
  - *Observed flood* (satellite): a distinct hatched pattern, not just another colour, and CAP certainty "Observed".
  - *No data*: a grey hatch with the label "No forecast available", never shown as 0%.
- **Wording template** (each alert card): headline (level + district + day), then "Chance of flooding: 42% (about 4 in 10)", then the verbal label, then *What to do* (three bullets), then *Where to go* (nearest shelter link), then validity time and source ("Rokkha model, updated 06:00 BST; official FFWC warning: none/active"), then a "How sure are we?" link explaining what 42% means (WMO's "define probability precisely").
- Because a 37.5% "Alert" means it will often *not* flood, explain this once in onboarding and in the alert footer. This protects trust after false alarms.
- Expose a CAP v1.2 XML/JSON feed per district so other channels (SMS gateways, Google Public Alerts, NGOs) can reuse the alerts. This also signals judge-level rigour.
- Rokkha's ML Watch/Alert labels must not be confused with FFWC's "warning level / danger level" river terms. Use different Bangla words, or add "(Rokkha forecast)."

### Gaps
- WMO-No. 1150's specific text on per-level "what to do" wording and colours was not retrieved.
- No study tests Bangla verbal-probability terms (e.g. সম্ভাবনা আছে vs. প্রবল সম্ভাবনা). Rokkha would need its own user testing.
- No source tested a specific colour-blind-safe red/amber/yellow hazard triplet. The lightness-plus-icon recommendation is inference from general colour guidance.

---

## 3. Bangla localization, literacy, and how Bangladeshis receive warnings

### Takeaway
Many recipients have low literacy and no smartphone, and they trust people over apps. The web UI should be icon- and colour-redundant, written in plain Bangla first, and able to read alerts aloud or hand off to voice and IVR. It should also be easy to share (WhatsApp, SMS text, a printable card) so volunteers and imams can relay it. For type, use a UI-grade Bengali font with generous line height.

### Cited Findings
- CARE/SUFAL (northern districts, 2020): warnings and to-do advisories spread via pre-recorded mobile voice messages, mosque and religious-centre broadcasts, and loudspeakers on boats for char areas, which "have no access to other forms of mass communication." Recipients asked for **written messages in Bangla and an easy option to listen on request**. — [CARE Climate Change](https://careclimatechange.org/?p=19274); [CARE](https://care.org/?p=37585)
- InfoClim action research (2019–2025, Char Rajibpur and Saghata, 180 families) sent localized warnings by **voice SMS**. — [GDN Working Paper 105, Jan 2026](https://www.gdn.int/sites/default/files/WORKING%20PAPER%20no.105.pdf)
- Practical Action combines localized voice messages, digital weather boards, the Disaster Alert app and local resilience agents. A snippet suggests 63% of recipients understood the message (context unclear). — [Practical Action infohub](https://infohub.practicalaction.org/items/dcf7f63c-31ce-42a4-bc4d-f45fb8ba343c)
- A BRAC University thesis recommends a government flood-warning broadcasting system with **IVR**. — [BRACU dspace](https://dspace.bracu.ac.bd/bitstreams/e4883441-a3a0-4833-b849-a78e26c39003/download)
- Cyclone Preparedness Programme: residents of Nijhum Island had "very poor understanding" of flag signals (number and severity) despite training, linked to reluctance to seek shelter. The simplified three-flag scheme reads: 1 = something might happen; 2 = getting serious, prepare to move; 3 = go to shelter now. CPP uses pictorial flashcards. Flags are now mainly for alerting volunteers, who relay the message. Warnings often reach men first because women have less phone access. — [AGU 2015 abstract](https://agu.confex.com/agu/fm15/webprogram/Paper62256.html); [ReliefWeb CXB multimedia](https://reliefweb.int/report/bangladesh/cxb-multimedia-explaining-cyclone-warning-signals-0); [PreventionWeb illustrated book](https://www.preventionweb.net/publication/educational-materials/cyclone-warning-signals-illustrated-learning-book-children-and); [PreventionWeb CPP Cox's Bazar](https://www.preventionweb.net/resource/support-bangladesh-cyclone-preparedness-programme-coxs-bazar)
- A University of Dhaka system turns forecasts into plain language, voice and sign language for people with low literacy and disabilities. — [UNDRR](https://www.undrr.org/quick/99186)
- Google found a lack of smartphones and of trust in tech warnings, with people preferring local leaders, loudspeakers and calls. — [Financial Express BD](https://thefinancialexpress.com.bd/views/doing-it-with-google-across-whole-bangladesh-1599242191)
- **Typography.** Hind Siliguri was designed for UI use; its open apertures make it "very legible," it has 820 glyphs per style including many conjuncts, and it is OFL-licensed. Noto Sans Bengali keeps heights and weights consistent with Latin, which suits mixed text. Noto is not installed by default on desktop OSes, so it must be loaded as a web font. Bengali needs extra line height to avoid clipping. A developer guide suggests about 1.7–1.8 for Indic body text (blog-level source). The W3C Bengali gap analysis notes engines differ on conjunct and vowel-sign handling. — [Adobe Fonts: Hind Siliguri](https://fonts.adobe.com/fonts/hind-siliguri); [Thottingal: Web Typography](https://docs.thottingal.in/web-typography); [W3C Bengali Gap Analysis](https://www.w3.org/TR/2021/WD-beng-gap-20210525/); [Indic layout guide](https://placeholdertext-org.pages.dev/blog/devanagari-script-testing-a-developers-guide-to-hindi-and-bengali-layouts/)
- Leaflet's built-in control labels are English by default. Use the map's `translate` option on non-English sites. — [Leaflet accessibility guide](https://leafletjs.com/examples/accessibility/)

### Inferences (concrete for Rokkha)
- Make Bangla the default language for Bangladeshi locales and IPs, with `lang="bn"` on the root and `lang="en"` on English fragments so screen readers switch voice. Load Hind Siliguri or Noto Sans Bengali via `next/font` with the `bengali` subset, using `display: swap`. Set body text to at least 16–18px and line-height 1.6–1.8, and never truncate Bangla with fixed-height boxes, since conjuncts and vowel signs clip.
- Numerals: use Bangla digits (০-৯) in Bangla mode via `Intl.NumberFormat('bn-BD')`, including percentages and dates (`Intl.DateTimeFormat('bn-BD')`). Keep one consistent rule; don't mix digit systems on a screen.
- Icon-first level badges (eye = Watch, raised hand or wave = Alert, house-with-water = observed flood) that work without reading. Mirror CPP's "prepare / move now" two-step language, which people already know.
- Add a "Listen / শুনুন" button on each alert using the Web Speech API (`speechSynthesis` with a `bn-BD` voice where available) or pre-generated Bangla audio, answering CARE's "listen on request" finding. Show the 1090 government hotline and the FFWC IVR number prominently as a non-smartphone fallback.
- Add a "Share warning" button that produces a short Bangla text (fits in an SMS or WhatsApp message) plus a printable or poster card for imams, CPP volunteers and union parishad members. Relay, not the app itself, is the proven last mile.
- Explicitly design for women and elderly relatives: "send to family" sharing, and the voice option.

### Gaps
- Exact current IVR numbers and menus for FFWC/BWDB and DDM 1090 were not verified in this pass.
- No controlled readability study compares Noto Sans Bengali and Hind Siliguri.
- Browser support for Bangla text-to-speech voices on Android Chrome was not verified.

---

## 4. WCAG 2.2 AA for Rokkha (maps, targets, focus, colour, motion)

### Takeaway
Most of Rokkha's 39 axe violations map to a few fixes. Give every interactive map feature an accessible name, or provide an equivalent data list. Label all inputs. Remove the decorative map from the accessibility tree with `inert`. Then meet 24×24px targets, visible and unobscured focus, colour-not-alone, and reduced motion.

### Cited Findings
- Leaflet: the map, markers and controls are keyboard operable by default, so don't break those defaults. Document keyboard shortcuts near the map ("Nothing on the map tells users that these keys exist"); `ariaKeyShortcuts` can expose them. Give every marker a unique, descriptive `alt` or `title`. Label DivIcons with HTML. Translate control text. Hide decorative maps from assistive technology with **`inert`** ("should be hidden from ATs, and have no focusable descendants"). Offer fullscreen, which is "especially helpful to keyboard and screen reader users." Test with a keyboard only and with a screen reader, and retest after each plugin. Stay on the latest Leaflet. The guide does **not** cover polygons or contrast. — [Leaflet accessibility guide](https://leafletjs.com/examples/accessibility/)
- `role="application"` can suppress screen-reader browse mode, so use it sparingly. JAWS and NVDA read markers differently under it. — [Leaflet issue discussion via lightrun](https://lightrun.com/answers/leaflet-leaflet-accessibility-improvements); [Leaflet GitHub #3210](https://www.github.com/Leaflet/Leaflet/issues/3210)
- Practitioners on WebAIM disagree on whether each map feature must be keyboard-reachable or whether a linked keyboard-operable panel or list is enough. — [WebAIM list](https://webaim.org/discussion/mail_message?id=50893)
- NPS NPMap keeps Leaflet tab indexing and requires a text description for each map, which works like alt text. — [NPS web map accessibility](https://www.nps.gov/maps/web/accessibility)
- Maps must work at 200% zoom, have sufficient contrast, and avoid keyboard traps (WCAG 2.1.1, 2.1.2). — [BOIA](https://boia.org/blog/interactive-maps-and-accessibility-4-tips)
- WCAG 2.2 **2.5.8 Target Size (Minimum, AA)**: at least 24×24 CSS px, unless spacing, an equivalent control, or essential exceptions apply. 44×44 is AAA (2.5.5). **2.4.11 Focus Not Obscured (Minimum, AA)**: a focused element must not be entirely hidden by author content such as sticky headers or bottom bars. — [W3C What's New in WCAG 2.2](https://w3.org/WAI/standards-guidelines/wcag/new-in-22/); [Deque](https://dequeuniversity.com/resources/wcag-2.2); [TetraLogical](https://tetralogical.com/blog/2023/10/05/whats-new-wcag-2.2)
- Relevant standing criteria (W3C Understanding docs): 1.1.1 Non-text Content, 1.3.1 Info and Relationships, 1.4.1 Use of Color, 1.4.3/1.4.11 contrast (4.5:1 text, 3:1 UI and graphics), 2.4.7 Focus Visible, 3.3.2 Labels or Instructions, 4.1.2 Name, Role, Value, 4.1.3 Status Messages, 2.3.3 Animation from Interactions (AAA, reduced motion). — [WCAG 2.2 Understanding index](https://www.w3.org/WAI/WCAG22/Understanding/)

### Inferences (concrete for Rokkha)
- **District polygons (unnamed-polygon violations):** either make each polygon path focusable with `aria-label="Sirajganj — Alert, 42% chance of flooding today"` (in the active language), or set the polygon layer `interactive: false` / `aria-hidden` and give it an adjacent **"List view / তালিকা"**: a sortable `<table>` of 64 districts (name, level, %, trend, observed flood yes/no) that is the keyboard and screen-reader equivalent and also helps everyone on a phone. Recommend doing both: the list for AT, and labelled polygons for sighted keyboard users. A map/list toggle is also a strong mobile pattern.
- Home decorative map: add `inert` and `aria-hidden`, **remove the fake risk legend** or replace it with the real current data. A legend that looks like data but isn't is a trust and misinformation risk.
- Label every input (date picker, district search, layer toggles) with a visible `<label>`. Collapse the duplicate date pickers into one global "Forecast for: Today ▾" control.
- Announce asynchronous updates ("Forecast loaded: 3 districts on Alert") via an `aria-live="polite"` region (4.1.3). Announce new Alert-level warnings with `role="alert"` only when they are genuinely urgent.
- Bottom nav and floating SOS: add `scroll-padding-bottom` and `scroll-margin` equal to the bar height so focused items aren't hidden (2.4.11). Make all map controls and rail icons at least 44×44 (exceeding the 24px AA minimum).
- `@media (prefers-reduced-motion: reduce)`: disable animated `flyTo` and zoom transitions in Leaflet (`zoomAnimation`, `fadeAnimation`, `markerZoomAnimation` false) and pulsing alert badges.
- Set the Leaflet `translate` option for Bangla control labels. Add a visible "Keyboard: arrows pan, +/- zoom" hint.
- Run axe in CI (`@axe-core/playwright`) on home, map, alerts, district and my-place pages in both languages, and fail the build on new violations.

### Gaps
- No authoritative W3C document specific to accessible choropleth maps was retrieved. The polygon-labelling pattern is inference from Leaflet marker guidance plus WCAG 1.1.1 and 4.1.2.

---

## 5. Mobile-first emergency patterns: navigation, SOS, "my area", loading states

### Takeaway
On phones, use a bottom tab bar of 3–5 named destinations (one nav model everywhere), a full-height map with a draggable bottom sheet, a persistent but guarded SOS, and a no-login "my area" answer screen. Show skeletons, never a false "0", while loading. Let people see risk before asking them to sign in.

### Cited Findings
- NN/g hamburger study, via secondary summaries: hidden navigation lowers discoverability and raises task time and perceived difficulty. On mobile, hidden nav was used in 57% of cases vs 86% for combo (visible plus hamburger). Exact headline figures differ between summaries. — [NN/g: Hamburger Menus](https://www.nngroup.com/articles/hamburger-menus/); [Smart Insights summary](https://www.smartinsights.com/digital-marketing-strategy/are-hamburger-menus-hidden-navigation-good-for-ux/)
- Bottom-navigation guidance (Apple and Android): 3–5 destinations, with an overflow drawer as a complement. Bottom zones are easier to reach with a thumb. — [Smashing Magazine: bottom navigation on mobile web](https://uxdesign.smashingmagazine.com/2019/08/bottom-navigation-pattern-mobile-web-pages); [Storyly](https://www.storyly.io/post/basic-patterns-for-mobile-navigation-and-the-best-practices). The specific 96% vs 61% tap-accuracy figure appears only in an unverified secondary summary.
- Loading: indicators, skeletons included, improve satisfaction and perceived speed. Skeletons suit full-page loads of about 2–10 s. Loading and empty states "must look different, or new users read 'loading' as 'nothing here'". Empty states should explain why and offer a next action. These are secondary or practitioner sources; NN/g originals were not retrieved. — [Carbon Design System loading pattern](https://carbondesignsystem.com/patterns/loading-pattern); [uxdesign.cc](https://uxdesign.cc/loading-progress-indicators-ui-components-series-f4b1fc35339a); [Kompassify loading-state guide](https://kompassify.com/blog/loading-state-ux-guide)
- Workday Canvas: use indeterminate loaders only when progress is unknown, and respect reduced motion. — [Workday Canvas loading](https://canvas.workday.com/v9/patterns/loading)
- FEMA and Red Cross put alerts for saved locations, shelter maps and checklists at the core of the app. — [FEMA](https://www.fema.gov/about/news-multimedia/mobile-products); [Red Cross Emergency](https://apps.apple.com/us/app/id954783878)

### Inferences (concrete for Rokkha)
- **One information architecture.** Merge the two menus into a single route map with identical names in the header (desktop) and the bottom bar (mobile). Suggested 4 tabs plus SOS: **Map (মানচিত্র) · Alerts (সতর্কতা) · My Place (আমার এলাকা) · Help/Shelters (আশ্রয়)**, with SOS as a distinct red button. Rivers, rain, about and settings go in a "More" sheet. Replace the icon-only side rail on phones; icons get text labels.
- **Map-first phone layout:** the map fills the viewport under a compact header (status sentence plus a single date control). Controls collapse into a floating "Layers" button and a bottom sheet (peek → half → full) showing the selected district's card: level, %, what to do, nearest shelter, and "See river & rain charts."
- **"My Place" without login:** ask for location (geolocation, or pick district/upazila) and answer with one big card: "Your area: WATCH — 24% chance of flooding today. What to do…". Store the choice in `localStorage`. Login is needed only for saved alerts, notifications and SOS profile. Change "Get Started" to "Check my area" so it leads to value, not a wall.
- **SOS:** keep it visible but guard against accidental taps (press-and-hold for about 2 s, or a confirm sheet with a countdown and cancel). Show what will happen (who is contacted, what location is shared), and always show emergency numbers (999, 1090) as plain `tel:` links that work without an account or data.
- **Loading states:** the alerts page and district counts show skeleton rows and an "Updating forecast…" live region. Use explicit states: `loading` → skeleton; `error` → "Couldn't load today's forecast. Showing yesterday's (date). Retry"; `empty-real` → "No district is on Watch or Alert today (updated 06:00)". Never render `0` until data has loaded. Always show "last updated" timestamps (trust and staleness).
- **Resilience and battery:** a PWA service worker caches the last forecast JSON, district boundaries (simplified GeoJSON), shelters list and checklist. Show an offline banner with the data age. Offer an optional dark or low-power theme via `prefers-color-scheme`. Lazy-load heavy layers (hazard depth tiles) only on demand, and keep the first-load JS small for 3G.
- Large type: body 16–18px (Bangla 18px), level labels at least 20px, contrast at least 4.5:1, and white text on hazard colours only where it passes 4.5:1.

### Gaps
- No primary NN/g article on skeleton screens or bottom tab bars was retrieved, and the thresholds are secondary. No evidence was found on press-and-hold SOS error rates.

---

## 6. Good disaster dashboards and what users and judges praise

### Takeaway
Praise goes to products that are local, visual, actionable and honest about limits (Google), that reach the last mile through people and voice (CARE, Practical Action), and that show measurable action outcomes (65–93% took protective action). For a competition, judges look for impact evidence, official-source alignment, accessibility and inclusion, and interoperability (CAP).

### Cited Findings
- Google frames Flood Hub success as "local, accessible, actionable and accurate," with impact stats (65% of warned people took action; 70% received the alert before the water). — [Financial Express BD](https://thefinancialexpress.com.bd/views/doing-it-with-google-across-whole-bangladesh-1599242191); [Google blog](https://blog.google/innovation-and-ai/products/flood-forecasts-india-bangladesh/)
- CARE reports 93% of early-forecast recipients acted, and attributes this to voice, mosque and boat relay plus to-do advisories. — [CARE](https://www.care.org/news-and-stories/before-the-floods-how-an-early-warning-is-saving-lives-in-bangladesh/)
- GDACS pairs alert levels with exposure and vulnerability (impact-based) and offers level filters plus open data feeds (API, RSS/CAP), which humanitarian users rely on. — [GDACS Guidelines](https://un-spider.org/sites/default/files/GDACS%20Guidelines%202014_-_FINAL.PDF); [GDACS API quickstart](https://data.gdacs.org/Documents/2025/GDACS_API_quickstart_v1.pdf)
- Daily Star roundtable on the effectiveness of flood EWS in Bangladesh (practitioner perspective on gaps such as last-mile reach and actionability). — [The Daily Star](https://www.thedailystar.net/round-tables/news/effectiveness-flood-early-warning-system-building-climate-resilience-3169671)

### Inferences
- A "trust panel" per forecast would make Rokkha stand out: model skill (hit rate and false-alarm rate for past seasons), data sources with timestamps, an "official FFWC status" alongside it, and a plain-language "what this forecast can't do" note (e.g. flash floods, local drainage). Google's virtual-gauge and riverine-only disclosures show how.
- Demo story for judges: open on the phone, "Check my area," get a Bangla answer with icon, %, what to do and the nearest shelter, then Listen, then Share to WhatsApp. Then the desktop map with list view, then the CAP feed, then the axe score at 0 violations.

### Gaps
- No published judging rubrics or user reviews comparing flood dashboards (e.g. Windy, Zoom Earth, MyRadar store reviews) were retrieved in this pass.
