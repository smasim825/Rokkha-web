# DRAFT, not sent: data request to BWDB (Hydrology)

To: Bangladesh Water Development Board, Hydrology Division (via the BWDB hydrology data portal, Online Data Request /
Data Application Form: hims.bwdb.gov.bd)
From: [name], [role], [organisation / project]
Date: [date]

Subject: Request for historical water-level and discharge data and official station metadata, for a flood early-warning
and rescue-coordination project

Dear Sir or Madam,

We are building Rokkha, a flood-intelligence and rescue-coordination tool for Bangladesh ([short description,
organisation, status, e.g. non-commercial / pilot]). It shows district flood risk and helps rescue teams. Today our
river information comes from modelled global data (GloFAS) and from the public FFWC daily table, which has no station
identifiers, no coordinates and no history. We would like to use official BWDB data so that our warnings rest on real
observations.

We request:
1. **Station metadata** for all BWDB water-level and discharge stations (in particular those in the FFWC network):
   official station ID, name, river, coordinates (with datum), gauge zero / datum (PWD or mMSL), danger level and
   highest recorded level.
2. **Historical daily water level** (and discharge where measured) for those stations, 2000 to the present (or as
   long as available), with the observation time, the unit, and the quality flag you use for missing or estimated values.
3. **Meaning of recorded 0.00** in the FFWC public table: is it a measured zero, or no reading?
4. **A routine way to receive the daily data** (API, file feed or scheduled download) and the terms for it.
5. The **licence / terms of use**, and whether we may show derived values (maps, warnings) publicly, with attribution.

Intended use: [flood warning display and research on forecast skill]. We will credit BWDB/FFWC, will not resell the
data, and will share results if useful. We can sign a data-use agreement.

Contact: [name, email, phone]

Thank you.

---
Additional points to add to the request (from the TASK 05 package audit; not sent):

6. **Station mapping.** A table that maps the FFWC bulletin station names (the 127 in the River Situation bulletin; list attached) to BWDB station IDs, with coordinates. Today the only link is name equality (86-90 names match, 4 are ambiguous: Kazipur is SW205 and SW49A, Islampur is SW332 and SW96).
7. **Gauge list errors.** Station `SW55.1` (Rathandanga, Chitra river) appears twice in the published list with datum remarks `SOB = PWD + 1.33 m` and `SOB = PWD - 1.33 m` (both for dates before 01/01/2023). Which is correct?
8. **Datum changes.** For stations whose list remark says "SOB effective date ...", the effective date and the offset to PWD and to mMSL, so that levels before and after the change can be put on one zero.
9. **Sample files.** The public samples (SW273 Bhairab Bazar, SW90 Hardinge Bridge) show the format we would like; please confirm the price and the research / non-commercial terms for the full daily series of the stations in the main river systems.
