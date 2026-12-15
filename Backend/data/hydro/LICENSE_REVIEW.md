# HydroSHEDS licence review (technical assessment, not legal advice)

Reviewed 2026-12-15. Status: **complete agreement text read; legal clearance NOT established.** Several points are
unclear and need an answer from the licensor before geometry or derived data is served publicly.

## 1. What was read

| Document | Where | Notes |
|---|---|---|
| HydroSHEDS Version 1 – License Agreement (Appendix A, with Exhibits A and B) | `https://data.hydrosheds.org/file/technical-documentation/HydroSHEDS_TechDoc_v1_4.pdf` (sha256 `66d20ae9365c9c4a410a5af4bd27954ae6a736dce8f45f2fd1475f0fdfa407e4`; downloaded 2026-12-15) | The full agreement text. Licensor named: World Wildlife Fund, Inc. ("WWF"). |
| HydroRIVERS Technical Documentation v1.0, section 4 | `…/HydroRIVERS_TechDoc_v10.pdf` (inside the download) | "covered by the same License Agreement as the HydroSHEDS database". |
| HydroBASINS Technical Documentation v1.c, section 4 | `…/HydroBASINS_TechDoc_v1c.pdf` (inside the download) | Same wording. |
| Product pages | hydrosheds.org/products/hydrorivers and /hydrobasins | "freely available for scientific, educational and commercial use … distributed under the same license agreement as the HydroSHEDS core products". |
| Site Terms of Use (last updated May 2026) | `https://www.hydrosheds.org/terms-of-use` | Says data licences are "specific License terms for each product … on each of the product pages" and in the technical documentation; the website's own content is for personal, non-commercial use. |

Only one agreement text exists for these products; there are no separate HydroRIVERS or HydroBASINS agreements.
No signed agreement, "Effective Date" or named Licensee appears in the text (it reads as a template).

## 2. Key wording (exact)

* Commercial use: "All core data of HydroSHEDS version 1 … are free for non-commercial and commercial use." (TechDoc 7.1)
* 2.1.1 Development: "A worldwide, nonexclusive, non-transferable, paid up right and license to (i) use, reproduce, display, and perform the Licensed Materials to the extent necessary to integrate the Licensed Materials with Derivative Works".
* 2.1.2 Distribution: right to "market and distribute the Licensed Materials incorporated into any Derivative Works to End Users, subject to the terms and conditions of an end user license agreement with terms that are at least as protective of the Licensed Materials as are the terms of this License. In no event shall Licensee license or distribute the Licensed Materials as a stand-alone product."
* 1.2 End Users: "parties to whom Licensee or an authorized distributor has licensed the Licensed Materials integrated with the Licensee Programs pursuant to a written license agreement for such party's use and not for redistribution."
* 2.1.3: no decompiling or reverse engineering; "Licensee shall protect against unauthorized copying and/or distribution of Licensed Materials … with the same degree of care that it protects its Licensee confidential information."
* 2.2 and Exhibit B: attribution "must be displayed with, attached to or embodied in (in a reasonably prominent manner) the documentation or metadata of any Licensee Product or Program provided to an End User" (text in section 4 below).
* 3 Ownership: WWF "shall own and retain all Intellectual Property Rights in the Licensed Materials and any modifications, extensions, or improvements of the Licensed Materials however developed."
* 4.2: Licensee shall not "make any representation or warranty whatsoever on behalf of WWF concerning the quality, performance or other characteristics of the Licensed Materials".
* 5.2: Licensee indemnifies WWF for claims from use by the Licensee or End Users, distribution, and "any changes made to the Licensed Materials".
* 7.1: the licence terminates "automatically upon any breach".
* 8.1: no publicity using WWF's name or marks without written consent.
* 10.7: Licensee must keep records "including … the identity and address of each End User" for at least two years, open to WWF inspection.
* 10.8: export control (United States law). 10.1: District of Columbia law.
* 1.4 / Exhibit A: Licensed Materials are "HydroSHEDS version 1 data" layers: DEM, CON, DIR, ACC/ACA, LUP/LDN, MSK, "River network (RIV) 1.0 Vector 15 sec, 30 sec", "Drainage basins (BAS) 1.0 Vector 15 sec, 30 sec". HydroRIVERS and HydroBASINS are not named in Exhibit A.

## 3. Decision per intended use

| # | Use | Result | Basis and conditions |
|---|---|---|---|
| 1 | Commercial use of the downloaded datasets | **PERMITTED WITH CONDITIONS** | "free for non-commercial and commercial use" (7.1, product pages). Conditions: attribution (2.2, Exhibit B), no warranty claims (4.2), indemnity (5), terminates on breach (7.1). |
| 2 | Internal processing and transformation | **PERMITTED** | 2.1.1 allows use and reproduction "to the extent necessary to integrate the Licensed Materials with Derivative Works". Subcontractors allowed with Licensee responsible. |
| 3 | Creating derived river-network and catchment datasets | **PERMITTED WITH CONDITIONS** | Derived data stays covered: WWF owns "modifications, extensions, or improvements" (3). Exhibit B says WWF has not evaluated the data "as altered". |
| 4 | Storing derived data in MongoDB | **PERMITTED WITH CONDITIONS** | Internal storage is within 2.1.1. The database must be protected against unauthorized copying with confidential-information care (2.1.3). |
| 5 | Distributing derived datasets to users | **UNCLEAR — REQUIRES CLARIFICATION** | Only to "End Users" under a written licence at least as protective, "for such party's use and not for redistribution", and never "as a stand-alone product". A public download of the network would likely be a stand-alone product. 10.7 also requires End User identity and address records. |
| 6 | Public API access to river and catchment attributes (ids, discharge, order, topology) | **UNCLEAR — REQUIRES CLARIFICATION** | These are the Licensed Materials' attributes. An anonymous public API has no End User agreement. Possibly acceptable only as part of the product (not stand-alone) with an end-user licence and the Exhibit B notice. |
| 7 | Public API access to original or processed geometry | **NOT PERMITTED (as currently set up)** | No End User agreement, no protection against copying (2.1.3), and geometry is the stand-alone-product risk. Kept off: `HYDRO_GEOMETRY_PUBLIC=false`; the geometry parameter returns 403. |
| 8 | Showing derived geography on public maps | **UNCLEAR — REQUIRES CLARIFICATION** | A rendered map is "display" (2.1.1) but also shows the geometry to everyone. Needs an answer on whether display without download counts as distribution to End Users. |
| 9 | Redistributing the raw source files | **NOT PERMITTED** | Only integrated into Derivative Works for End Users, never stand-alone (2.1.2). Raw files stay in the git-ignored `raw/` folder. |
| 10 | Use in commercial forecasting and other downstream applications | **PERMITTED WITH CONDITIONS** | Commercial use is expressly free. Each downstream product that reaches users needs the Exhibit B notice and an end-user licence; the data may not be the product itself. |

## 4. Required attribution (Exhibit B, exact)

"This product [insert Licensee Derivative Product name] incorporates data from the HydroSHEDS version 1 database which is © World Wildlife Fund, Inc. (2006-2022) and has been used herein under license. WWF has not evaluated the data as altered and incorporated within [insert Licensee Derivative Product name], and therefore gives no warranty regarding its accuracy, completeness, currency or suitability for any particular purpose. Portions of the HydroSHEDS v1 database incorporate data which are the intellectual property rights of © USGS (2006-2008), NASA (2000-2005), ESRI (1992-1998), CIAT (2004-2006), UNEP-WCMC (1993), WWF (2004), Commonwealth of Australia (2007), and Her Royal Majesty and the British Crown and are used under license. The HydroSHEDS v1 database and more information are available at https://www.hydrosheds.org."

Citation for HydroRIVERS and HydroBASINS: Lehner, B., Grill G. (2013): Global river hydrography and network routing: baseline data and new approaches to study the world's large river systems. Hydrological Processes, 27(15): 2171–2186. Data is available at www.hydrosheds.org.
Citation for HydroSHEDS v1: Lehner, B., Verdin, K., Jarvis, A. (2008): New global hydrography derived from spaceborne elevation data. Eos, Transactions, AGU, 89(10): 93-94.

* UI: the agreement requires the notice in "the documentation or metadata of any Licensee Product … provided to an End User". It does not say it must appear on every map. Rokkha shows it in the API status/district responses and should show it in an About/Data sources page.
* API responses: not required by wording; added to `/hydro/status` and `/hydro/districts/{pcode}` as the safest reading.
* Source notices with downloaded files: the zips contain the TechDoc PDFs with the agreement; keep them with any copy.
* Modifications: no clause requires disclosing them, but the notice says WWF has not evaluated altered data and 3 gives WWF ownership of modifications.
* "Kindly ask" citation in scientific publications is a request, not a licence condition.

## 5. Questions for the licensor (HydroSHEDS team / WWF)

1. Do HydroRIVERS v1.0 and HydroBASINS v1c fall under the "Licensed Materials" of the HydroSHEDS Version 1 agreement? Exhibit A lists only RIV/BAS v1.0 vector layers, not these products by name.
2. The agreement names WWF, Inc. (© 2006–2022) while the site now states © HydroSHEDS 2026 (Terms last updated May 2026). Who is the current licensor, and is the agreement in TechDoc v1.4 still the operative text?
3. Is a signed agreement or registration needed, since the text has no named Licensee or Effective Date, or does download constitute acceptance (TechDoc: "By downloading and using the data the user agrees")?
4. May an online service show the river network on a public map (rendered tiles or vector lines) without distributing the files? Does that make viewers "End Users"?
5. May a public API return attributes (ids, discharge, order, up/downstream ids) and derived relationships (district–reach links) without an end-user signature? Is click-through acceptance a "written license agreement"?
6. Are derived relationships that contain no geometry (district-to-reach id lists, evidence labels) Licensed Materials at all?
7. Does 10.7 (records of End User identity and address) apply to anonymous web users?

## 6. Current implementation, left as is

* Raw and processed data are git-ignored; nothing is committed.
* `HYDRO_GEOMETRY_PUBLIC` is false: `GET /hydro/reaches/{id}?geometry=true` returns 403. Attributes and topology endpoints remain and carry the Exhibit B notice. They are **not yet cleared** (use 6): they should not be deployed publicly before question 5 is answered.
* Nothing was imported into the live database.
