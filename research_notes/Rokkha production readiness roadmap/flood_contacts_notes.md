# Flood contacts: verification notes (checked 2026-11-18)

Companion to `flood_contacts_verified.json`. That file has 13 verified-official entries and 1 unverified entry (16163, marked DO NOT PUBLISH).

Main source: the national portal "জরুরি হটলাইন" page, https://bangladesh.gov.bd/site/page/aaebba14-f52a-4a3d-98fd-a3f8b911d3d9 (content updated 28 Jul 2026). It describes 999, 102, 333, 1090 and 16111 in its own words. modmr.gov.bd, police.gov.bd, dghs.gov.bd and bdrcs.org were used too.

## Caveats before publishing
- **National portal footer error.** The footer widget on bangladesh.gov.bd shows "১০২ — দুর্যোগের আগাম বার্তা". This is wrong: 102 is the Fire Service hotline. The detailed page and MoDMR both say the disaster early-warning line is **1090**. Don't copy the footer list.
- **1090 gives information, not rescue.** It plays pre-recorded IVR messages. Press 5 for flood and river-level information. Label it clearly.
- **333.gov.bd looks compromised.** On 2026-11-18 the page carried dozens of injected gambling links. Cite and link the national portal instead. The 333 numbers come from bangladesh.gov.bd.
- **Some official sites could not be read.** These sites failed TLS verification (expired or incomplete certificate): www.999.gov.bd, fireservice.gov.bd, ddm.gov.bd, coastguard.gov.bd and fireservice.joypurhat.gov.bd. ddm.portal.gov.bd showed "Domain is not available". The numbers for these organisations come from other gov.bd pages, and I did not bypass any certificate checks.
- **Costs are often not stated.** Officially toll-free: 999, 1090, 102 (per police.gov.bd) and BDRCS 16226. For 333, 16263 and 16111 the cost is not stated. 09666 numbers are usually charged.
- **Recheck before each flood season.** The BDRCS 16226 post is dated March 2024.

## Rejected or not included
| Candidate | Why |
|---|---|
| Fire Service 16163 | Only on news sites. News says it was discontinued after 31 Dec 2024 and replaced by 102. Kept in the JSON as `unverified` only. |
| Fire Service mobiles (01730336699, 01713038181/82, etc.) | Only on news sites, dates unclear. Not recorded. |
| Old IVR number 10941 | Pre-2015 predecessor of 1090, per secondary sources. Obsolete. |
| "1090 then press 5" flood shortcut | Now covered by the official text on the national portal (the 1090 entry). |
| DDM control room / DDM hotline | ddm.gov.bd could not be read (TLS failure) and no number was found on another official page. The NDRCC (MoDMR) numbers are included instead. |
| FFWC (BWDB) phone | No phone number on ffwc.gov.bd (a JS app) or any official page found. The only official contact is `api.support@bwdb.gov.bd`, which is for API support and isn't useful to the public. Point users to 1090 (press 5) and the ffwc.gov.bd website. |
| Ansar & VDP national hotline | No national public disaster hotline found. ansarvdp.gov.bd only repeats the 333/999/102 footer. District office numbers exist but aren't disaster lines. |
| Armed Forces (Army) flood toll-free numbers | Only temporary, event-specific numbers (e.g. Sylhet 2022) reported in news. No standing official line. |
| Coast Guard satellite long code (+880 9610916111) | Official, but meant for commercial ships on satellite phones. Not for the public. |
| BIWTA 16113 (inland water transport hotline) | Official (national portal), but it is for passenger and waterway service enquiries, not flood help. Could be added later as optional. |
| BRAC | Only general office numbers on brac.net/contact-us, with no disaster or relief contact. Skipped as instructed. |
| Friendship (01730046644) | Appears as a "Hotline" in the donation / Zakat section of friendship.ngo, not as a disaster or relief contact. Skipped. |
| Practical Action | No disaster or relief public contact found. Skipped. |
| BDRCS disaster-operations / emergency line | None published on bdrcs.org. Only the HQ landlines and toll-free 16226 are included. |
| NDRCC fax numbers | Fax, so not useful to the public. |

## Suggested presentation order for the website
1. 999: life-threatening emergency, people trapped (rescue)
2. 102: Fire Service rescue
3. 16111: Coast Guard, for coastal areas and waterways only
4. 333: request government relief through the DC/UNO
5. 16263: medical advice
6. 1090: recorded flood and weather warnings (information only)
7. BDRCS 16226 (9am–5pm) and the NDRCC / BDRCS office lines: secondary
