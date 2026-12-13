# SOS / Rescue Coordination, Offline-first PWA and Alert Delivery for Rokkha (Bangladesh)

Research date: 2026-11-17. Roughly 19 searches and fetches. Prices are approximate and dated, and many come from vendor marketing pages. Verify them before budgeting.

## 1. How real systems handle flood SOS/rescue (Bangladesh, Kerala 2018, Ushahidi/Sahana)

### Takeaway
In real floods, rescue coordination quickly ends up with hotlines plus volunteer groups on WhatsApp, Slack or Facebook, sitting on top of a simple request database. The pieces that matter most are: a call centre or volunteer layer that triages and filters duplicates, district-level routing, a clear "done" status so teams don't overlap, and slow work such as SMS kept out of the request path. Bangladesh's official layer runs on voice (1090 IVR), radio (CPP HF/VHF), army toll-free numbers and Red Crescent hotlines, not apps. Rokkha should feed those channels, not compete with them.

### Cited Findings
**Kerala 2018 (keralarescue.in)**
- Volunteers built keralarescue.in with the Kerala State IT Cell, coordinating on Slack. Reported figures: about 17 million hits, 55,000 registered volunteers, about 50,000 help requests and 1,900+ people in the Slack group. Totals vary widely between sources; one claims "over 1 crore requests" — [ThePrint](https://theprint.in/governance/behind-official-kerala-rescue-website-are-1500-techies-working-for-free/102568), [The News Minute](https://www.thenewsminute.com/amp/story/kerala/want-help-keralas-flood-victims-check-out-keralarescuein-86663)
- The site went live within about 14 hours (11 Aug 2018). Its Heroku free database hit the 10K-row limit the next day. The /data endpoint grew to 51K records and was later removed, and the final count was 1.8 crore+ page requests. The team used neither Ushahidi nor Sahana. — [freeCodeCamp, "At the eye of the flood"](https://www.freecodecamp.org/news/at-the-eye-of-the-flood-5ddec61a87b8)
- Triage and dispatch: call centres used the exported request data to prioritise and hand requests to authorities through IT Mission. IEEE ran WhatsApp groups per district. Each district listed 2–3 coordinators. Marking a need "complete" was the main way to stop volunteers overlapping. — [freeCodeCamp](https://www.freecodecamp.org/news/at-the-eye-of-the-flood-5ddec61a87b8)
- Lessons the developer recorded: keep slow work such as SMS sending out of the request/response cycle (they used Redis Queue); keep the database next to the application; build proper APIs; have a ready-to-deploy solution before the disaster; open source from day one. — [freeCodeCamp](https://www.freecodecamp.org/news/at-the-eye-of-the-flood-5ddec61a87b8)
- Volunteers filtered rescue requests to remove repeats and check severity. By day 4 one team was handling 1,000+ requests a day, including pregnant women, elderly, sick and injured people, and infants. — [DTNext volunteer diaries](https://www.dtnext.in/volunteer-diaries-we-had-calls-regarding-pregnant-women-being-stranded); [Arnav Bansal / freeCodeCamp](https://medium.freecodecamp.org/how-i-used-crowdsourcing-to-help-kerala-floods-rescue-operations-12dc97c9a24b)

**Bangladesh**
- Feni/southeast flood, Aug 2024: once the Bangladesh Red Crescent (BDRCS) hotline opened, calls arrived at about 10–12 per minute, mostly rescue requests. — [IFRC (French)](https://www.ifrc.org/fr/article/la-saison-des-inondations-cetait-terrifiant-mais-les-volontaires-du-Croissant-Rouge-ont-tout-risqu%C3%A9-pour-sauver-des-vies-et-aider-les-gens-a-se-relever)
- Feni 2024: deputy commissioners were told to coordinate with the Army, Navy, BGB, medical teams and student volunteers (Anti-Discrimination Student Movement). Ham radio operators rode on Army rescue boats and relayed updates to the Feni control room every 30 minutes. Officials estimated about 350,000 people trapped in three upazilas. — [Financial Express](https://today.thefinancialexpress.com.bd/print/parts-of-feni-still-cut-off-as-relief-efforts-gather-pace-1724519993); [dxnews ham radio](https://dxnews.com/forum/forum/amateur-radio-news/60646-feni-flood-relief); [BDRCS Sitrep 3](https://bdrcs.org/wp-content/uploads/2024/08/BDRCS-Sitrep-3-Southeastern-Flood-August-2024.pdf)
- Sylhet 2022: volunteers worked in about 40 separate teams doing rescue and relief. A relief worker said "there seems to be no coordination initiated by the government" and asked for central coordination. The Army opened toll-free numbers for evacuation and flood-centre management. The NGO Friendship deployed 490 flood volunteers. Flood victims posted SOS messages on Facebook. — [Financial Express "relief heroes"](https://thefinancialexpress.com.bd/views/the-relief-heroes-of-flood-crisis-1655974056); [UN Bangladesh sitrep](https://bangladesh.un.org/en/download/109248/186873); [Friendship](https://friendship.ngo/flood-in-sylhet-and-rangpur/); [Prothom Alo SOS](https://en.prothomalo.com/bangladesh/local-news/sos-from-flood-victims-of-sylhet-and-sunamganj); [Global Voices](https://globalvoices.org/2022/06/29/climate-change-and-rapid-urbanization-blamed-for-the-worst-flood-in-over-a-century-in-northern-bangladesh)
- The Cyclone Preparedness Programme (CPP) is run jointly by the Government and BDRCS and dates from 1973, after the 1970 Bhola cyclone. It uses an HF/VHF radio network to pass on warnings. Volunteer numbers: Wikipedia gives about 55,000 (undated); an older CDMP document says 33,000. — [Wikipedia CPP](https://en.wikipedia.org/wiki/Cyclone_Preparedness_Programme); [BDRCS CPP page](https://bdrcs.org/cyclone-preparedness-programm-cpp/)
- 1090 is a toll-free IVR from MoDMR/DDM, available on all operators, giving daily weather, rainfall, cyclone, flood and landslide warnings. Pressing 1090 then 5 gives FFWC flood forecasts. During flash-flood alerts FFWC also publishes 01841-002299. — [MoDMR IVR success story](https://modmr.portal.gov.bd/sites/default/files/files/modmr.portal.gov.bd/download/f8584dec_3272_45db_b747_8a226ede8711/ivr%20success%20story.pdf); [FFWC/BWDB PDF](https://file.portal.gov.bd/uploads/6614c9a4-8273-4493-b8a2-79f96c7867a7//647/ed0/295/647ed0295a391344841060.pdf); [UNB](https://www.unb.com.bd/category/Environment/flash-flood-alerts-issued-for-northeastern-districts/134806)
- DDM's current dissemination channels are voice messages, digital display boards, miking (loudspeaker announcements) and community volunteers. — [ITU Digital Impact Unlocked](https://www.itu.int/itu-d/sites/digital-impact-unlocked/bangladeshs-early-warnings-for-all-national-roadmap-to-scale-up-the-countrys-multi-hazard-early-warning-system/)

**Ushahidi / Sahana**
- Ushahidi collects reports by SMS, email or web and shows them on a map or timeline. It has been used in Haiti, Nigeria, Gaza and India. — [OSGeo Ushahidi description](https://dev.svn.osgeo.org/osgeo/livedvd/gisvm/branches/osgeo_4/doc/descriptions/ushahidi_definition.html)

### Inferences
- **Triage fields** (based on Kerala request types and BD hotline practice): people count; vulnerable flags (pregnant, infant, elderly, disabled, injured/sick); water level or "on roof" flag; days without food/water; boat access needed; landmark text (Bangla, since GPS is often poor); union/upazila/district; callback number; free-text note; source channel (web/SMS/IVR/volunteer-entered). Compute a priority score from the vulnerability and danger flags, and let rescuers override it.
- **Status flow:** extend new→acknowledged→team_sent→resolved with `duplicate` (linked to a canonical request), `unreachable`, `cancelled_by_sender`, `referred` (handed to 999, Army or Fire Service) and `false_report`. Kerala's experience shows that a clear "done" state is what stops volunteers overlapping.
- **Deduplication:** flag likely duplicates when phone numbers match, or locations are within about 200 m and submitted within about 6 h. Let a rescuer merge them; never auto-delete. Volunteer filtering of repeats was the main manual job in Kerala.
- **Dispatch model:** district/upazila queues (Kerala used district coordinators and per-district WhatsApp groups), with an "export to CSV/print" button and a "referred to authority" status, because Army, Fire Service and BDRCS control rooms are the actual rescuers.
- **Infrastructure:** don't run on free-tier databases with row limits (Kerala hit Heroku's 10K-row cap on day 2). Load-test at about 10–12 requests per minute per district, the BDRCS hotline rate, and burst well above that.
- **Bridge, don't replace:** show 999, 1090 and the BDRCS hotline numbers on the SOS screen and the offline page. Let a rescuer forward a request as SMS or WhatsApp text to a control room.

### Gaps
- I found no primary source for Sylhet 2022 volunteer coordination through Facebook groups or Google Sheets. Only Facebook SOS posts and the "no government coordination" complaint are sourced.
- I found nothing confirming a Bangladesh Ushahidi flood deployment, and nothing on Sahana Eden's request-management or deduplication specifics.
- Not researched: how 999 and Fire Service & Civil Defence dispatch works, and whether they have any API or data-sharing route.
- The ICMR Kerala case study is paywalled.

## 2. SMS fallback and alerting channels in Bangladesh

### Takeaway
Outbound SMS is cheap: about BDT 0.20–0.40 per SMS non-masking from local BTRC-listed aggregators, with a BTRC wholesale floor of Tk 0.19. Inbound or two-way SMS for SOS is hard. Twilio and standard A2P routes do not support two-way in Bangladesh, so it needs a BTRC-approved short code or keyword from a specialist aggregator, or an Android-phone SIM gateway. Cell broadcast is still only planned (EW4All roadmap approved June 2026), so the government's 1090 IVR remains the official voice channel. WhatsApp utility messages cost about $0.004 each.

### Cited Findings
- **Alpha SMS (sms.net.bd):** about BDT 0.40/SMS at the basic tier down to about 0.23 at higher recharge levels. Minimum recharge BDT 1,500. Its OTP non-masking enterprise tier is BDT 0.33 with a BDT 90,000 minimum recharge. — [sms.net.bd Pricing](https://sms.net.bd/Pricing); [OTP NonMasking](https://sms.net.bd/OTP_NonMasking)
- **Automas:** from BDT 0.24/SMS. — [sms.automas.com.bd](https://sms.automas.com.bd/)
- **ServerBD:** non-masking from BDT 0.15, prepaid bulk from 0.10 (vendor claim). Also advertises two-way short codes and keywords with BTRC approval. — [serverbd.net](https://serverbd.net/sms-server-bangladesh)
- **SMS in BD:** from BDT 0.16 (third-party listing). — [fast2sms help](https://www.fast2sms.com/help/?p=13386)
- **BTRC wholesale floor:** BTRC set a floor of Tk 0.19 per SMS for bulk sales from operators to aggregators. — [SAMENA Council news](https://samenacouncil.org/samena_daily_news?news=83169); [sent.dm BD pricing](https://www.sent.dm/resources/bangladesh-sms-pricing)
- **Aggregator rule:** business SMS in Bangladesh must go through a BTRC-listed aggregator. Standard A2P channels do not support two-way messaging. — [Telerivet blog](https://www.telerivet.com/blog/bangladesh-sms-compliance-btrc-masking); [sent.dm FAQ](https://sent.dm/resources/bd_sms_guidance)
- **Twilio:** its Bangladesh guidelines list two-way SMS as "No". — [Twilio BD SMS guidelines](https://www.twilio.com/en-us/guidelines/bd/sms). I could not retrieve a Twilio Bangladesh per-SMS price; the fetched pricing page only showed US rates.
- **Infobip:** says it offers 2-way SMS with short codes and virtual long numbers in Bangladesh. — [Infobip news](https://www.infobip.com/news/2-way-sms-coverage-expanded-to-bangladesh-and-philippines)
- **Cell broadcast:** BTRC and ITU are working toward a Cell Broadcast Early Warning System under the National Emergency Telecommunication Plan. The EW4All National Roadmap was approved by MoDMR in June 2026. BTRC is Pillar 3 co-lead with DDM and is responsible for bringing operators on board. The national dissemination workshop was on 30 Nov 2025. The BTRC chairman said cell broadcast delivers alerts "without apps or data". I found no launch date, no CAP specification and no operator rollout. — [ITU](https://www.itu.int/itu-d/sites/digital-impact-unlocked/bangladeshs-early-warnings-for-all-national-roadmap-to-scale-up-the-countrys-multi-hazard-early-warning-system/); [UNDRR Bangladesh EW4All](https://www.undrr.org/implementing-sendai-framework/sendai-framework-action/early-warnings-for-all/bangladesh)
- **Telecom shutdowns:** a 2025 telecom ordinance amendment permanently prohibits internet and telecom shutdowns, which bears on SOS reliability. — [TBS News](https://www.tbsnews.net/bangladesh/bangladesh-bans-internet-shutdowns-restores-btrc-autonomy-under-amended-telecom-ordinance)
- **WhatsApp Business Platform:** Meta switched to per-message pricing on 1 July 2025. Bangladesh is in the group with lower utility and authentication rates. A third-party table, effective 1 Oct 2026, gives: marketing $0.08418, utility $0.00426, authentication $0.00426, authentication-international $0.1104, service $0.0037. Not verified against Meta's own table. — [Meta pricing docs](https://developers.facebook.com/docs/whatsapp/pricing); [sent.dm WhatsApp pricing](https://docs.sent.dm/docs/guides/whatsapp-pricing); [Chakra HQ](https://chakrahq.com/article/pricing-updates-for-whatsapp-business-platform-effective-july-2025-onwards/)

### Inferences
- **Outbound alert SMS cost:** at about BDT 0.25 per SMS, a 160-char GSM-7 alert to 100,000 people is about BDT 25,000 (about USD 205 at about 122 BDT/USD; exchange rate not sourced). Bangla text uses UCS-2, which allows only 70 characters per segment, so a two-segment Bangla alert roughly doubles the cost. Keep Bangla alerts to one segment, or send them as voice.
- **Inbound SOS SMS, cheapest workable option:** an Android phone with a local SIM running an SMS-gateway app, forwarding to the API (the architecture Telerivet's title points to). It costs only a SIM and phone, with no short-code approval, but it is a single point of failure that needs power. Best for a pilot. **Production option:** a BTRC-approved shared keyword or short code from an aggregator such as ServerBD or Infobip; get two-way support confirmed in writing for GP, Robi, Banglalink and Teletalk.
- **SOS-by-SMS format:** `SOS <people> <upazila/landmark>`, parsed loosely. Use the sender's MSISDN as the identity and dedup key. Auto-reply with a short ticket ID.
- **Offline client fallback:** when there is no data connection, the PWA can open a prefilled `sms:` link (number plus body with lat/lon and the client_id) so the user just taps send. This works on both iOS and Android without any background API.
- **Rescuer notification:** send SMS to on-duty rescuers for high-priority SOS (cheap, and works without data). Use WhatsApp utility templates (about $0.004) only as an extra channel.
- Don't plan around cell broadcast before 2027. Design alert payloads to be CAP-compatible (CAP 1.2 fields) so Rokkha can feed a national system later.

### Gaps
- Not found: USSD pricing or availability for third parties in Bangladesh, Grameenphone or Robi direct APIs, Twilio's per-SMS Bangladesh price, Telegram bot reach in Bangladesh, SSL Wireless and BulkSMSBD rate cards, or short-code setup cost and lead time.
- I found no third-party API for 1090. It is a government IVR.

## 3. Web push for PWAs

### Takeaway
Web push works on Android Chrome without installing the app. On iOS it works only from iOS/iPadOS 16.4+ when the site is added to the Home Screen and permission is requested from a user tap. FCM is free; OneSignal's free plan gives unlimited web-push subscribers but caps each send at 10,000 subscribers. Treat push as a supplement to SMS, not the main emergency channel.

### Cited Findings
- iOS/iPadOS 16.4 added Web Push for Home Screen web apps only. Permission must be requested in response to a user gesture, and ordinary Safari tabs cannot request it. The same release added the Badging API. — [WebKit blog](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
- FCM: "There's no cost to using Cloud Messaging". It is listed among Firebase's no-cost products. — [Firebase pricing](https://firebase.google.com/pricing)
- OneSignal: unlimited web push subscribers and sends on all plans, but the Free plan can message only 10,000 web push subscribers per send. A 2026 change caps free mobile push and in-app messaging at 1,000 MAU; web push is unaffected. — [OneSignal blog, updated Aug 2025](https://onesignal.com/blog/understanding-onesignals-pricing); [OneSignal billing FAQ](https://documentation.onesignal.com/docs/billing-faq)

### Inferences
- **Self-host:** standard Web Push with VAPID through the `web-push` npm library, sending from a FastAPI or Next.js backend. Browsers route to FCM, APNs or Mozilla push services themselves, so the provider cost is zero. Store subscriptions with upazila/district so alerts can be geo-targeted. The 10K-per-send free cap makes OneSignal a poor fit for district-wide alerts.
- **Emergency practice:**
  - Ask for permission only after an explicit "Get flood alerts for my area" tap.
  - On iOS, show "Add to Home Screen" instructions first.
  - Use `requireInteraction: true`, `tag` per district so alerts replace each other instead of stacking, `renotify` for escalations, and `urgency: high` plus a short TTL on the push message.
  - Write the body in Bangla with the action first.
  - Rescuers get push for new high-priority SOS, with SMS as a backup.
- Expect delivery to fail on Android phones with aggressive battery saving, and when there is no data, which is common in floods. SMS stays the main channel for life-safety messages.

### Gaps
- I didn't fetch MDN or web.dev push best-practice pages directly. Payload size limits (about 4 KB) and `urgency` header behaviour are from general knowledge, not sourced here.
- No data on how many Bangladeshi users have Home-Screen-installed iOS PWAs (iOS share in Bangladesh is likely small; unsourced).

## 4. Offline-first PWA in Next.js 14

### Takeaway
Use Serwist (`@serwist/next`), the maintained successor to next-pwa. Precache the app shell, and cache the latest forecast, shelter list and emergency numbers. Keep an IndexedDB outbox for SOS that replays on `online` and app-open events. Background Sync helps only on Chromium/Android; iOS Safari does not support it.

### Cited Findings
- Serwist is the maintained successor to next-pwa for the App Router. The `@ducanh2912/next-sw` fork is deprecated and points to `@serwist/next`. Since Serwist 9.4, the integration uses an external build step (`@serwist/cli`) instead of wrapping `withSerwist` around the Next.js config. — [npm deprecation](https://npmjs.com/package/@ducanh2912/next-sw); [Serwist docs config](https://serwist.pages.dev/docs/next/config); [Dify PR migrating to Serwist](https://backiee.wasmer.app/https_github_com/langgenius/dify/pull/30808)
- Background Sync is not supported in iOS Safari (caniuse shows it unsupported through iOS 26.5). The Apple developer forums say apps must handle syncing themselves. The WebKit bug has been open since 2019. — [caniuse background-sync](https://caniuse.com/background-sync); [Apple dev forums](https://developer.apple.com/forums/thread/694805); [WebKit bug 201866](https://bugs.webkit.org/show_bug.cgi?id=201866)
- Background Sync is Chromium-only, listed as limited availability. Periodic Background Sync is also Chromium-only. — [web-features explorer](https://web-platform-dx.github.io/web-features-explorer/features/background-sync); [Chrome blog](https://developer.chrome.com/blog/background-sync?hl=en)

### Inferences
- **Recommended setup:**
  - Serwist precaches the shell plus the `/sos` and `/offline` pages.
  - Runtime caching:
    - Forecast API: StaleWhileRevalidate, with the "last updated" time shown in the UI.
    - Shelter list as GeoJSON: CacheFirst with versioning.
    - Map tiles: CacheFirst with a cap of about 200 entries.
  - Use the Serwist BackgroundSyncQueue plugin for `POST /sos` on Chromium.
  - Keep the existing localStorage-plus-retry path, moved to IndexedDB (e.g. `idb-keyval`), for iOS and as a universal fallback, triggered on `online`, `visibilitychange` and app launch.
  - The idempotent `client_id` already makes replays safe.
- **IndexedDB over localStorage:** it is reachable from the service worker (localStorage is not) and handles structured outbox records.
- **2G optimisation:**
  - SOS page JS under about 50 KB.
  - No map on the SOS page by default (send GPS plus a text landmark).
  - Compress shelter data and simplify geometry.
  - Brotli on API responses.
  - Show offline state and queued status ("Saved on your phone, will send when network returns / or tap to send by SMS").
- Call `navigator.storage.persist()` so the cache isn't evicted.

### Gaps
- I didn't verify Serwist's exact current version or its compatibility with Next.js 14 (versus 15 and 16). Check the Serwist docs before installing.
- iOS storage-eviction rules (the 7-day script-writable storage cap for non-installed sites) are not sourced here.

## 5. Data protection: Bangladesh law and humanitarian data responsibility

### Takeaway
Bangladesh now has a Personal Data Protection Act 2026, which replaced the Ordinance of Nov 2025. It requires specific, revocable consent, a notice stating purpose and retention period, and deletion when data is no longer needed. There is an exception for emergency action to protect life or health, and fines reach BDT 25–50 lakh. The OCHA Data Responsibility Guidelines (updated Jan 2025) recommend minimal data plus explicit retention and destruction timelines. Rokkha should publish a retention schedule and auto-purge SOS PII.

### Cited Findings
- **Timeline:** the Personal Data Protection Ordinance 2025 was approved 9 Oct 2025 and gazetted 6 Nov 2025 as Ordinance No. 61/2025, enforced by a National Data Governance Authority. The ordinance was due to take effect 18 months after promulgation. — [Dhaka Tribune](https://www.dhakatribune.com/bangladesh/393590/bangladesh-government-approves-personal-data); [Daily Star](https://www.thedailystar.net/tech-startup/news/bangladeshs-personal-data-protection-ordinance-2025-key-takeaways-4015401)
- **Replacement by Parliament:** Parliament repealed the Ordinance and passed the Personal Data Protection Act 2026 (Law 63 of 2026) in April 2026. An amending ordinance was signed 5 Feb 2026. NHIMG describes it as a "Bill" passed 9 Apr 2026. The commencement date is unclear. — [Securiti](https://securiti.ai/bangladesh-personal-data-protection-act-overview/); [NHIMG](https://nhimg.org/south-and-southeast-asia-emerging-data-laws-guide)
- **Main provisions (per Securiti's summary of the Act):**
  - Mobile number and location data are personal data.
  - Consent must be freely given, specific, unambiguous and revocable.
  - The notice must state purpose, retention period, third-party transfers and how to withdraw consent.
  - Under-18s need parent or guardian consent.
  - Data may not be kept longer than necessary.
  - Processing records must be kept for 5+ years.
  - Processing without consent is allowed for emergency actions addressing risks to the data subject's life or health.
  - Breaches likely to cause significant damage must be reported, with the deadline set by regulation.
  - No general localisation requirement; restrictions cover sensitive identifiers (NID, passport, TIN, biometrics).
  - Fines up to BDT 25 lakh, or 50 lakh for significant data fiduciaries.
  - Source: [Securiti](https://securiti.ai/bangladesh-personal-data-protection-act-overview/)
- **Criticism:** Prothom Alo reported a risk of misuse from unchecked executive powers. — [Prothom Alo](https://en.prothomalo.com/bangladesh/ikh9acxpg5)
- **OCHA guidelines:** the OCHA Data Responsibility Guidelines were agreed Oct 2021 and updated Jan 2025 to align with UN Secretariat policy. The IASC Operational Guidance was endorsed Feb 2021 and revised Apr 2023. — [Centre for Humanitarian Data, 2025 guidelines](https://centre.humdata.org/data-responsibility-guidelines-2025/)
- **OCHA working draft:** has a section 3.10, "Retention and Destruction". A related OCHA tip sheet advises keeping records "accurate but minimal" with clear retention and deletion timelines, documented access controls and retention rules. — [ALNAP PDF](https://library.alnap.org/system/files/content/resource/files/main/dataResponsibility_guidelines.pdf); [HDX tip sheet](https://data.humdata.org/dataset/2048a947-5714-4220-905b-e662cbcd14c8/resource/e9b5094c-bcda-413a-a881-dd2bf86f6e8f/download/tip-sheet-data-responsibility-and-collective-community-feedback-mechanisms.pdf)

### Inferences
- **Proposed retention schedule** (my proposal, not prescribed by law):
  - Exact GPS and phone: delete or redact 30 days after a request is resolved or cancelled.
  - Free-text messages: deleted at the same time.
  - Kept indefinitely for analytics: anonymised aggregates only (union-level counts, response times).
  - Audit log of status changes (who, when, with no PII): 5 years, to match the processing-records rule.
  - Unresolved stale requests: auto-close after 14 days, then purge.
- **Consent text** (bn and en, shown before sending): "Your location and phone number will be shared with registered rescue volunteers and authorities only to reach you. They will be deleted 30 days after your request is closed. You can cancel anytime." The Act's emergency exception covers life-threatening cases even without consent; still show the notice.
- **Access control:**
  - Rescuers see the phone number only for requests they have acknowledged or been assigned.
  - Mask numbers in lists.
  - Log every view of PII.
  - No public map with exact locations; use a coarse grid for public views.
- **Hosting:** keep data in a region you can name, and document cross-border hosting (Vercel/Supabase). The Act does not appear to require localisation for phone or location data, but confirm with counsel.

### Gaps
- I didn't read the official Act text; the effective date is unknown.
- I didn't fetch the full text of OCHA 2025 §3.10.
- I didn't consult the ICRC Handbook on Data Protection in Humanitarian Action (3rd ed.).

## 6. Rescuer UX: real-time updates, maps, assignment, alerts, verification

### Takeaway
On Vercel, keep polling (shortened to 10–15 s while the tab is visible) or use a managed real-time layer (Supabase Realtime, Ably or Pusher). Serverless function duration caps make long-lived SSE or WebSockets fragile. Native Vercel WebSockets are in beta as of mid-2026. Add a clustered map, team assignment, audio and vibration alerts for new high-priority SOS, and light verification (callback check, rate limits, trust score) rather than heavy gates.

### Cited Findings
- **Vercel WebSockets:** Vercel's realtime docs (updated Sep 2026) say Functions can serve WebSocket connections natively, but a connection closes when the function reaches its maximum duration. One third-party source says this went to public beta on 22 Jun 2026 with a 5-minute default cap. Older sources (and an Ably article from May 2026) say WebSockets are unsupported, so sources conflict. — [Vercel realtime docs](https://vercel.com/docs/solutions/realtime); [Ably](https://ably.com/topic/ai-stack/websockets-on-vercel-why-serverless-functions-cant-host-them); [stacknotice](https://stacknotice.com/blog/nextjs-realtime-sse-websockets-2026)
- **SSE on Vercel:** works only within function duration limits. Reported limits are inconsistent (e.g. 300 s Hobby/Pro default, up to 800 s). — [Ably Vercel topic](https://ably.com/topic/vercel); [dev.to SSE vs WebSockets 2026](https://dev.to/stacknotice/sse-vs-websockets-in-nextjs-app-router-real-time-done-right-2026-1lc4)
- **Field radio relay:** Feni 2024 ham operators relayed updates every 30 min, so a 30 s poll is already far faster than field reality. — [dxnews](https://dxnews.com/forum/forum/amateur-radio-news/60646-feni-flood-relief)

### Inferences
- **Real-time:** if the backend is Supabase/Postgres, Supabase Realtime (Postgres changes) is the simplest push to the rescuer dashboard. Otherwise use SSE with auto-reconnect (`EventSource` reconnects natively) plus `Last-Event-ID`, with polling as a fallback. Poll faster (10 s) when visible and back off when hidden.
- **New-SOS alert:**
  - Play an audio cue (Web Audio, after the first user interaction to satisfy autoplay rules) and vibrate.
  - Show a count in the tab title or badge.
  - Send web push plus SMS to on-duty rescuers for priority ≥ high or unacknowledged for 5 min (escalation).
- **Map:** Leaflet/MapLibre with supercluster.
  - Colour by priority and age.
  - Filter by status, upazila and team.
  - Show "nearest team" distance.
  - Offline tile caching for rescuers' own area.
- **Teams and assignment:**
  - `teams` table (name, upazila, boat capacity, contact, on_duty).
  - Assignment to a team, with an "accepted by team" timestamp.
  - Auto-release if not accepted within N minutes.
  - One team per request, plus a "support" flag.
- **Verification against fake SOS:**
  - Keep SOS frictionless; never block a genuine request.
  - Rescuer callback confirmation sets a `verified` state.
  - Per-device and per-phone rate limits (in addition to the 10/h per IP; Bangladeshi mobile carriers use CGNAT, so many users share one IP and per-IP limits can hurt real users).
  - Flag reports whose GPS is outside flood-affected areas.
  - Reputation for senders whose reports were marked `false_report`.
  - Optional OTP for repeat senders only.

### Gaps
- I didn't verify the current exact Vercel function duration limits or the GA status of Vercel WebSockets.
- I found no studies measuring fake-SOS rates in Bangladesh floods.
- The CGNAT claim is unsourced.
