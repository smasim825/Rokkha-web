# Low-literacy / non-reader design for Rokkha (flood warning + rescue request, Next.js PWA)

Researched 2026-11-18. Builds on `ux_risk_communication.md` (Bangla-first, icon+colour redundancy, Listen/শুনুন button, CPP two-step wording, Disaster Alert BD, voice SMS studies). This file does not repeat those points.
Notes marked **[UNVERIFIED]** are my inference or come from a single secondary source. Check them before shipping.

---

## 1. Bangla text-to-speech in the browser

### Web Speech API (`speechSynthesis`) on Android
- **Chrome on Android gets its voices from the Android system TTS engine** (Google "Speech Services" / "Speech Recognition & Synthesis", or Samsung TTS). Switching the system engine changes `getVoices()` straight away. Samsung Internet behaves the same way. Many Samsung phones make Samsung/Bixby TTS the active engine. — [Mozilla bug 2043396](https://bugzilla.mozilla.org/show_bug.cgi?id=2043396); [textintoaudio browser-support note (small site, lower trust)](https://textintoaudio-com.pages.dev/browser-support.html)
- **Bengali (Bangladesh) and Bengali (India) are both listed languages of Google's Speech Services.** Each language's voice data is a **separate download**. — [Speech Services (Wikipedia mirror)](https://www.wikiwand.com/en/Speech_Services)
- **Key reliability trap:** Readium's cross-browser audit says Chrome on Android "doesn't return the list of voices available to the users". It returns a list of languages/regions instead, and that list **includes languages whose voice pack is not downloaded**. If you pick one of those, **"Chrome will default to an English voice instead"**. An English voice reading Bangla script gives silence or gibberish. Chrome Android and Samsung also use `bn_BD` (underscore), not `bn-BD`. `default` does not reflect the user's language. — [Readium: SpeechSynthesis in browsers and OSes](https://readium.org/speech/docs/WebSpeech.html)
- `getVoices()` is empty on the first call. Wait for `voiceschanged`, and treat an empty list as a valid final answer (do not spin-wait). — [MDN getVoices](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis/getVoices); [caniuse](https://caniuse.com/mdn-api_speechsynthesis_getvoices)
- **Verdict [UNVERIFIED, needs on-device test]:** you can **use** on-device Bangla TTS only when a `bn` voice exists **and** the pack is installed, and you **cannot detect the second condition reliably** from JavaScript. On budget Samsung/Xiaomi/Walton phones with a non-Google default engine, expect no Bangla voice. So `speechSynthesis` is a **last resort only, for dynamic text**. It must never be the main channel for alerts.
- Chrome's built-in "Listen to this page" supports Bengali, but that is a browser UI feature, not the Web API. — [YourStory](https://yourstory.com/2024/06/google-chrome-text-speech-hindi-bengali)

### Pre-generated audio (recommended main channel). Voice options
| Option | Locale | Quality | Licence / cost | Notes |
|---|---|---|---|---|
| **Microsoft Azure Neural**: `bn-BD-NabanitaNeural` (F), `bn-BD-PradeepNeural` (M); also `bn-IN-TanishaaNeural`, `bn-IN-BashkarNeural` | **bn-BD** (Bangladeshi accent) | Neural, good | Paid API (free tier F0 exists). You own the generated audio for your app under the Azure terms [UNVERIFIED for specific terms] | **Best fit: the only major cloud voice with a Bangladesh locale.** — [MS Learn language support](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=tts) |
| **Google Cloud TTS**: `bn-IN-Standard-A..D`, `bn-IN-Wavenet-A..D`, `bn-IN-Chirp3-HD-*` (about 30 voices) | **bn-IN only, no bn-BD** | Chirp3-HD/WaveNet high | Paid API, free monthly quota | Kolkata accent and vocabulary. Acceptable but slightly "foreign" to rural BD listeners [UNVERIFIED]. — [Google Cloud voices](https://docs.cloud.google.com/text-to-speech/docs/voices) |
| **Piper** `bn_BD-google-medium` (16 speakers, 22.05 kHz) | bn_BD / bn_IN | Medium | Engine MIT. Data **OpenSLR 37 (CC BY-SA 4.0)** + CMU Indic (permissive, keep notice) | Runs offline on CPU. Could even run in-browser via ONNX. Check the CC BY-SA share-alike effect on the audio [UNVERIFIED legal]. — [MODEL_CARD](https://huggingface.co/rhasspy/piper-voices/raw/main/bn/bn_BD/google/medium/MODEL_CARD); [voices.json](https://huggingface.co/rhasspy/piper-voices) |
| **Meta MMS-TTS** `facebook/mms-tts-ben` (VITS) | Bengali | Fair, robotic | **CC-BY-NC 4.0, non-commercial** (confirmed via HF API) | OK for a competition demo, not for a product. A WebGPU port exists: `PRAMSSS/mms-tts-bengali-webgpu`. — [HF model](https://huggingface.co/facebook/mms-tts-ben) |
| Coqui/SYSPIN VITS (`SYSPIN/tts_vits_coquiai_BengaliFemale`), Indic Parler-TTS, AI4Bharat IndicTTS | bn (India-trained) | Variable | Check each card (Coqui XTTS is non-commercial CPML; SYSPIN models are CC BY 4.0 [UNVERIFIED]) | Indian-accent training data. — [HF search](https://huggingface.co/models?search=bengali%20tts) |
| **Human recording** (volunteer / local radio voice) | Local dialect | Best trust | Free | Practical Action and CARE use recorded human voice messages, so listeners already expect a human voice. Use it for the ~20 fixed alert phrases. |

- Rokkha's alert text is mostly **templated** (level × place × action). Pre-render each phrase part to small Opus/MP3 files (each 1-3 s, about 5-15 KB at 24-32 kbps) and **chain them**, for example "[তিস্তা নদী] [বিপৎসীমার উপরে] [এখনই আশ্রয়কেন্দ্রে যান]". Cache them all in the service worker so they play offline. Place names (about 500 upazila names) can be batch-rendered with Azure bn-BD once (a few MB in total).

---

## 2. Design guidelines for low-literacy / non-literate users

**Medhi, Sagar, Toyama, "Text-Free User Interfaces for Illiterate and Semiliterate Users" (ITID 2007)** — [PDF](https://ocw.mit.edu/courses/mas-965-nextlab-i-designing-mobile-technologies-for-the-next-billion-users-fall-2008/8ccecb3eacd514b7ea0255f5158de907_MITMAS_965F08_medhi2007.pdf)
- Users strongly preferred text-free designs over text designs.
- **Numerals can stay in the UI**: subjects "could easily recognize numerals". Non-literate does not mean non-numerate.
- **Semi-abstract cartoons** and photorealistic images were recognised "much better than complex abstract graphics". Users recognised both photos and pure cartoons but generally *preferred* semi-abstract cartoons. Use **photos for specific instances** (a named shelter or hospital) and icons for the general category.
- **Actions need motion cues** (water running, steam). Without them, an icon is read as an object or place, not an action. Animated arrows were *not* understood. Replacing them with small car icons worked.
- **Colour is read literally** ("roads can never be yellow"). Left-to-right time order was misread, so add explicit arrows.
- **A consistent voiced help button** cut task time and gave "constant reassurance". Users went back to it 3-4 times before acting.

**Medhi et al., "Designing Mobile Interfaces for Novice and Low-Literacy Users" (ACM ToCHI 2011)** — [PDF](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/ToCHI2711_Medhi.pdf)
- Mobile banking task: **text UI 0% completion, spoken dialogue 72%, graphical UI with voice 100%**. Voice UI was faster for those who finished.
- In health data entry, a live operator was up to 10× more accurate than text UIs.
- 56/90 participants could not navigate hierarchical menus. **100% of the 40 non-phone-users failed.** People dialled numbers again instead of using call logs.
- 48 did not understand scroll bars, 45 struggled with soft keys.
- **Their 8 recommendations:** (1) graphical cues, (2) voice annotation everywhere, (3) local language text **and** audio, (4) minimise hierarchy, (5) no non-numeric text input, (6) no menus that need scrolling, (7) minimise soft-key mapping, (8) **human mediators** to introduce the system.

**Findlater, Balakrishnan, Toyama (CHI 2009)**: semi-literate users do well with **text + audio**. Fully non-literate users need different designs. Treat them as two separate user groups. — [PDF](https://www.dgp.toronto.edu/public_user/ravin/papers/chi2009_literacy.pdf)

**GSMA (Connected Society)** — [blog](https://www.gsma.com/solutions-and-impact/connectivity-for-good/mobile-for-development/blog/making-mobile-internet-more-accessible-for-people-with-reading-or-writing-difficulties/)
- Voice search and read-aloud "add substantial value as they do not require people to be able to read or write". IVR / audio confirmations need no visual UI at all.
- Icons that do not make sense locally are a common failure. Zambian farmers read icons **literally, not conceptually**, so use real, context-relevant images and test them.
- No single mode works for everyone: combine text, image and voice. Mobile Internet Skills Training Toolkit: [GSMA MISTT](https://www.gsma.com/solutions-and-impact/connectivity-for-good/mobile-for-development/connected-society/mistt/) [link UNVERIFIED].
- I found no formal GSMA "accessibility for low literacy" guideline document. The blog plus MISTT are the closest.

**UNESCO-Pearson Guidelines for Digital Inclusion of Low-skilled and Low-literate People (draft v1.2)**: co-design with users, understandable content, appropriate media, tailored UI. — [PDF](https://webarchive.unesco.org/web/20200601002217/https://en.unesco.org/sites/default/files/unesco-pearson_draft_guidelines_for_digital_inclusion.pdf)

**Disaster-specific pictograph research (Sahana / LIRNEasia / Elrha)**
- Waidyanatha & Frommberger, *Natural Hazards* 2022: complex pictographs tested with illiterate people in Sri Lanka and the Philippines were understood well for **incident type and severity, especially when context objects were shown**. — [IDEAS](https://ideas.repec.org/a/spr/nathaz/v114y2022i1d10.1007_s11069-022-05402-y.html)
- Existing humanitarian icon sets were made for maps and professionals, were **not tested with illiterate users**, and show the incident but **leave out the response action**. — [IFRC CAP workshop 2017 slides](https://preparecenter.org/wp-content/sites/default/files/cap-workshop-2017-pictographs.pdf); [Elrha project](https://www.elrha.org/projects/mobile-pictographs-disaster-communication)
- Roughly 30% of people in Asia and Sub-Saharan Africa have low literacy. — [Elrha blog](https://www.elrha.org/news-blogs/people-with-literacy-challenges-are-left-behind-in-disaster-communication)

**Bangladesh evidence**
- CBM Global study, Khulna 2026: picture-based formats, sign language and clear audio are "rarely used" in Bangladesh's early warning systems, and flood warnings lag behind cyclone warnings. — [PDF](https://preparecenter.org/wp-content/uploads/2026/07/Study-on-Disability-inclusive-and-Gender-responsive-Early-Warning-Systems-in-Khulna-Division-Bangladesh_2026.pdf)
- ITU EW4All: BMD messages are "often too technical for grassroots communities with low disaster literacy". — [ITU](https://www.itu.int/ew4all/?p=332)
- Smartphone ownership (GSMA 2024): **40% of men vs 22% of women**. BBS 2024-25: personal phone ownership is 63% for men and 53% for women, but **99% of households have a phone**. Design for a **shared phone** used by a family member or neighbour. — [Daily Star](https://www.thedailystar.net/business/news/women-still-lag-mobile-ownership-internet-adoption-3613001); [BSS](https://www.bssnews.net/others/386937)

**Synthesis: what works**
- Pictogram + voice on every element. Minimal text, but keep Bangla numerals (০-৯). Semi-abstract icons with action cues. Photos for specific places.
- One task per screen with **no nested menus and no scrolling** on the critical paths (alert, SOS).
- Very large tap targets (≥ 64 px for primary actions; WCAG's 24 px minimum is far too small here).
- Confirm by **sound + vibration + a big visual tick**, not by a toast.
- A persistent voiced help/"?" (শুনুন) button. Human mediators (CPP/union volunteers) for onboarding.

---

## 3. Standard pictograms

- **OCHA Humanitarian Icons** (about 500 in the 2012 set, updated in later versions; SVG/PNG/font): **public domain** according to Noun Project and Global Symbols. They include *Flood*, *Shelter*, *Hospital/Health*, *Water*, *Food*, *Boat*, *People in need*, *Evacuation*. — [Noun Project interview](https://blog.thenounproject.com/how-the-united-nations-uses-icons-to-help-support-humanitarian-efforts-around-the-world/); [Global Symbols set](https://globalsymbols.com/symbolsets/ocha-humanitarian-icons/symbols/40711); [PreventionWeb listing](https://www.preventionweb.net/quick/52634). Latest set: ReliefWeb/OCHA "humanitarian icons v.02" on GitHub [UNVERIFIED URL; check OCHA's page for licence wording]. **Caveat:** they were designed for map-reading professionals, not tested with illiterate users (see §2). Test them, and add action cues.
- **ISO 22578:2025** "Graphical symbols, safety colours and safety signs, Natural disaster safety way guidance system". It covers **floods**, tsunamis, landslides and more, builds on ISO 7010 and ISO 7001, and replaced the 2022 edition and ISO 22578-2:2024. — [ISO 89867](https://www.iso.org/standard/89867.html). It is a paid standard. The symbol artwork is ISO copyright, so check ISO's licensing before copying the exact artwork [UNVERIFIED]. The common grammar is green square = evacuation place / safe building, yellow triangle = hazard (flood waves over a house).
- **ISO 20712 / ISO 7010 water-safety signs**: the tsunami hazard-zone and evacuation-area/building signs came from ISO 20712-1 amendments, and the water safety signs now sit inside ISO 7010. Some draft codes (WSE002) were withdrawn. — [ISO 20712-3 info](https://iteh.es/catalog/standards/iso/474afafa-9090-4737-9e1f-7e39c3b28942/iso-20712-3-2020); [IOC tsunami signage](https://oceanexpert.net/downloadFile/53670)
- **Bangladesh CPP cyclone flags**: the community system escalates **1 flag → 2 flags → 3 flags**. Signals 1-3 (4): one flag, person-to-person and megaphone. Signals 5-7 (danger): two flags. **Signals 8-10 (great danger): three flags, plus megaphone, siren and PA system.** — [SAARC-SDMC Bangladesh deck](https://saarc-sdmc.gujarat.gov.in/sites/default/files/programmes_doc_upload/Participant-Bangladesh.pdf); [Anticipation Hub](https://www.anticipation-hub.org/news/simulating-anticipatory-actions-ahead-of-cyclones-in-bangladesh); [BDRCS CPP](https://bdrcs.org/cyclone-preparedness-programm-cpp/). Flag colour (commonly described as red triangular pennants) is [UNVERIFIED]. **A 1/2/3 count is a well-known, number-based severity code in coastal BD.** Rokkha could show severity as 1-3 filled markers, but only for coastal users, because CPP is cyclone-specific.
- **Flood flags:** there is **no national flood flag convention.** Local projects (e.g. Red Crescent in Gaibandha) installed flood marker pillars and "warning flags at key sites". — [WOCAT approach 650](https://qcat.wocat.net/en/wocat/approaches/view/permalink/650). Char areas use loudspeakers on boats and mosque announcements. — [ICCCAD](https://website.icccad.net/?p=10776)
- **Illustrated BD learning books** (cyclone warning signals; preparing before floods) are useful as a visual vocabulary reference. — [PreventionWeb cyclone](https://www.preventionweb.net/publication/educational-materials/cyclone-warning-signals-illustrated-learning-book-children-and); [floods](https://www.preventionweb.net/quick/100471)

---

## 4. Colour conventions Bangladeshis may already know (FFWC)

- **FFWC river-level bands** (relative to each station's Danger Level, DL), as the FFEWS legend states:
  - **Normal**: more than 50 cm below DL. **Green** (Bootstrap `text-success`)
  - **Warning**: within 50 cm below DL. **Orange `#F39C12`**
  - **Flood**: at or above DL, up to 1 m above. **Magenta `#D32FF0`**
  - **Severe**: more than 1 m above DL. **Red `#EC092B`**
  - — [FFWC Flash Flood EWS page source](http://old.ffwc.gov.bd/flashflood/data_wl.php). The old FFWC home-page legend boxes (`severe-box.jpg` red, `danger-box.jpg` magenta, `warning-box.jpg` yellow-orange, `normal-box.jpg` green) are visually the same. — [old.ffwc.gov.bd](http://old.ffwc.gov.bd/). The new site (ffwc.gov.bd) labels them Severe / Danger / Warning / Normal. Thresholds also appear in the [Daily Star explainer](https://www.thedailystar.net/tech-startup/news/how-track-floods-online-3682756).
  - ⚠ Some secondary summaries say "severe = pink". That is **wrong**: on FFWC, **magenta = above danger, red = severe**.
- **Community test (Sai et al., NHESS 2018, Sirajganj):** FFWC's order is green → yellow → magenta → red. **All 40 focus-group participants found green-yellow-orange-red more intuitive than the FFWC sequence.** 83% strongly agreed that colour codes should be added to warnings, because colour lets people act "without the need of interpreting numbers". Some still preferred the plain voice call, "as colours can be misunderstood". Bulletins and IVR then carried no colours, so the paper suggested **speaking the colour aloud ("Orange code")**. — [NHESS preprint](https://nhess.copernicus.org/preprints/nhess-2018-26/nhess-2018-26.pdf)
- **Implication:** rural people do **not** have strong existing knowledge of FFWC colours (FFWC is a web and bulletin product), so Rokkha is free to use the intuitive **green → yellow → orange → red** ramp. If a screen shows *FFWC's own river status*, keep FFWC's colours and label them, so officials see a familiar legend. Never rely on colour alone (also covered in the existing UX notes).
- **Bangla terms FFWC uses:** **সতর্কসীমা** (Warning Level), **বিপৎসীমা / বিপদসীমা** (Danger Level), "বিপৎসীমার উপর দিয়ে প্রবাহিত" (flowing above danger level). — [BWDB bulletin PDF](https://www.bwdb.gov.bd/archive/pdf/17267.pdf); [bdnews24 Jul 2026](https://bangla.bdnews24.com/bangladesh/87f0845aa9d1)

---

## 5. Familiar Bangla wording

| Meaning | Wording used in the field | Source / status |
|---|---|---|
| Danger level (river) | **বিপৎসীমা** (also spelled বিপদসীমা); "বিপৎসীমার উপর দিয়ে প্রবাহিত হচ্ছে" | FFWC/BWDB bulletins, news ([bdnews24](https://bangla.bdnews24.com/bangladesh/87f0845aa9d1)) |
| Warning level | **সতর্কসীমা** | BWDB bulletin ([PDF](https://www.bwdb.gov.bd/archive/pdf/17267.pdf)) |
| Cyclone signal names | **সতর্ক সংকেত** (1, 3), **হুঁশিয়ারি সংকেত** (2, 4), **বিপদ সংকেত** (5-7), **মহাবিপদ সংকেত** (8-10) | [Prothom/Daily Star Bangla explainer](https://bangla.thedailystar.net/environment/weather/news-584786) |
| Move to safety | "**নিরাপদ আশ্রয়ে সরে যান**" / "নিরাপদ স্থানে যান" | Upazila/district loudspeaker announcements ([jagonews Teesta](https://www.jagonews24.com/m/country/news/889726), [dhakatimes](https://www.dhakatimes24.com/2026/07/06/408429)). The exact imperative form is [UNVERIFIED, inferred from reported speech] |
| Go to shelter | "**আশ্রয়কেন্দ্রে যান**" / "আশ্রয়কেন্দ্রে চলে যান" | CPP/district loudspeaker drives ([Daily Star Bangla](https://bangla.thedailystar.net/environment/climate-change/natural-disasters/news-477981)). Exact CPP script is [UNVERIFIED] |
| Prepare | "**প্রস্তুতি নিন**" / "প্রস্তুত থাকুন" | Common DDM/CPP phrasing [UNVERIFIED; no official script found] |
| Safe | "**নিরাপদ**" / "এখন বিপদ নেই" | [UNVERIFIED] |
| Call 999 | "**৯৯৯-এ ফোন করুন**" (free: police, fire, ambulance) | 999 is toll-free since Dec 2017; ambulances themselves are not free ([Daily Star](https://www.thedailystar.net/country/toll-free-national-help-desk-999-gets-live-1312624)) |
| Flood forecast hotline | "**১০৯০ নম্বরে ফোন করুন**" (toll-free IVR, weather, flood, cyclone) | [MoDMR IVR doc](https://modmr.portal.gov.bd/sites/default/files/files/modmr.portal.gov.bd/download/f8584dec_3272_45db_b747_8a226ede8711/ivr%20success%20story.pdf). The menu key for flood was not confirmed |

- Gap: I found **no public official script** of CPP or BDRCS flood loudspeaker messages. Ask BDRCS/CPP, or the Practical Action Disaster Alert team, for their recorded scripts and reuse them word for word.
- Use **বাংলা numerals** in UI and audio ("৩ জন", "৫০ সেমি").

---

## 6. Rescue request for non-readers

**Patterns and examples**
- **keralarescue.in (2018)**: official Kerala government rescue site built by about 1,500 volunteer developers (IEEE Kerala + Kerala IT department). Requests were deduplicated and triaged by a separate team, and the site offered many Indian languages. Text forms limited reach for non-readers. — [The News Minute](https://www.thenewsminute.com/kerala/these-1500-techies-came-together-manage-keralas-official-rescue-website-free-87069); [GitHub](https://github.com/naharp/rescuekerala). Lesson: **triage/dedup on the backend is essential**, and keep the requester's side to almost zero input.
- **Sahana/LIRNEasia pictograph "ask for help" prototype**: reporting with pictographs was harder to evaluate than alerting. Voice reporting was handled separately. — [Elrha](https://www.elrha.org/news-blogs/testing-prototypical-disaster-pictograph-dictionary-philippines)
- I found no published evaluation of a Kenya/India Red Cross *app* with voice-note SOS [gap].

**Browser capabilities (all available in Android Chrome / Samsung Internet)**
- `MediaRecorder` for voice notes: Chrome/Android gives `audio/webm;codecs=opus` (about 16 kbps, so 30 s ≈ 60 KB). iOS Safari gives `audio/mp4`. Use `MediaRecorder.isTypeSupported()`. — [MDN MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder)
- `navigator.geolocation` needs HTTPS and a permission prompt. Use `enableHighAccuracy`, with timeout and fallback (see the existing GPS notes). — [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API)
- `navigator.vibrate()` works on Chrome Android and **not on iOS Safari**. — [caniuse vibration](https://caniuse.com/vibration)
- Offline: queue the request plus audio blob in IndexedDB. Retry with Background Sync, with SMS/`tel:` fallback (see `sos_offline_alerts.md`).

---

## Concrete recommendations for Rokkha (prioritised)

1. **Pre-recorded audio is the main voice channel. `speechSynthesis` is the fallback.** Generate every fixed alert and UI phrase with **Azure `bn-BD-NabanitaNeural`** (with Pradeep as an alternative), or better, a human volunteer voice. Store them as Opus/MP3 under `/public/audio/bn/` and precache them in the service worker. Only call `speechSynthesis` for free text, and only if a voice with `lang` matching `/^bn[-_]/i` exists. Even then show "শুনতে সমস্যা? ১০৯০-এ ফোন করুন".
2. **Auto-play the alert audio once** when a user opens a Watch or Alert screen (after their first tap, to get past autoplay rules). Keep a giant replay button 🔊 (শুনুন) on every screen. Medhi 2011: graphical UI + voice gave 100% task completion vs 0% for text.
3. **The home screen is one big status card, not a dashboard.** Colour band + a pictogram of water against a house + the Bangla level word + a number of days ("৩ দিনের মধ্যে"), plus one action button. No menus, no scrolling on the critical path (Medhi recs 4 and 6).
4. **Use the green → yellow → orange → red ramp for Rokkha's own risk.** Sirajganj communities found it more intuitive than FFWC's magenta (40/40). **Say the colour aloud** in the audio ("লাল সংকেত"). When showing official FFWC river status, use FFWC's own legend (green / orange / magenta / red) with the words সতর্কসীমা / বিপৎসীমা.
5. **Add a count-based severity marker** (১ / ২ / ৩ filled flags) next to the colour, echoing CPP's 1-2-3 flags. This is a channel that is neither colour nor text and that coastal users already know. Flood-only inland users will learn it from the audio.
6. **Two-step actions with verbs that show motion**, e.g. "প্রস্তুতি নিন" (a picture of packing a bag or lifting goods onto a raised platform) → "এখনই আশ্রয়কেন্দ্রে যান" (a picture of a family walking with an arrow to a building). Use motion cues in the icons (Medhi 2007), not static objects.
7. **SOS screen:** one full-width red button "সাহায্য চাই" with a hold-to-confirm (about 1.5 s progress ring) to avoid pocket taps. GPS is captured automatically on press. After sending: vibrate pattern `[200,100,200]`, a confirmation sound and a big ✓, plus pre-recorded audio "আপনার অনুরোধ পাঠানো হয়েছে".
8. **Voice note instead of typing:** after SOS, a big mic button. Hold to talk (or tap to start and stop), max 30-60 s, with a level meter and playback. Upload with the request, or queue it offline. Never require a text field.
9. **Picture grid for "what do you need"**: 2×3 large tiles: নৌকা (boat), ঔষধ/আহত (medicine/injured), খাবার (food), পানি (water), আশ্রয় (shelter), গবাদি পশু (livestock). Multi-select, and each tile speaks its name on tap. Use OCHA public-domain icons as the base, redrawn semi-abstract and tested.
10. **People count with a person-icon stepper** (big − / + buttons and a row of person icons that fills up) with a Bangla numeral shown and spoken ("৫ জন"). Add optional quick toggles: child, elderly, pregnant, disabled (pictograms).
11. **Location fallback for weak GPS:** if accuracy is over 500 m or times out, send anyway and show "আপনার গ্রামের নাম বলুন" with a voice prompt. The voice note covers it. Do not block on a map picker.
12. **Big `tel:` buttons with pictograms**: 999 (a picture of police, fire, ambulance) and 1090 (a picture of an ear and a radio wave, "বন্যার খবর"). These work on any phone and need no reading. Show Bangla numerals large.
13. **Shelter finder = photo + distance + direction.** For each nearby shelter, a real photo of the building, the distance in numerals ("১.২ কিমি"), and one "পথ দেখান" button that opens the Google Maps walking route. No list of names to read.
14. **Shared-phone and mediator design:** one-tap "অন্যের জন্য সাহায্য চাই" (request for someone else). A printable/WhatsApp-able poster with a QR code and pictures for CPP/union volunteers. A 60-second voiced onboarding (Medhi rec 8: human mediators).
15. **Icon test before launch:** run a 10-person comprehension test per icon in one char village (show the icon, ask "what is this?" and "what should you do?"). Aim for 85% or more correct, per ISO 9186 practice [UNVERIFIED threshold for this setting]. Redraw anything below that. Document the results in the repo.
16. **Large tap targets and simple type:** primary buttons at least 64 px tall, Noto Sans Bengali at 20 px or more for the few text labels, and AAA contrast on the status card. Do not hide functions behind icons-only hamburger menus or long-press.

### Open questions / to verify on device
- Test `speechSynthesis` on Samsung A-series, Xiaomi Redmi and Walton phones with default engines. Does any `bn` voice speak Bangla out of the box?
- Get the official CPP/BDRCS/Practical Action Bangla loudspeaker and voice-SMS scripts so the wording matches word for word.
- Check the OCHA icon licence wording on OCHA's own download page, and the ISO 22578 artwork reuse terms.
