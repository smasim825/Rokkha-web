# Station master data design

Code: `app/modules/hydro_archive/station_master.py`, builder `scripts/archive/build_station_master.py`,
tests `tests/test_archive_foundation.py`. Output (local, git-ignored): `data/archive/station_master/`.
**Not imported into any database.**

## Rules

1. One record per (source, source station). Two sources describing one gauge are two records.
2. They are joined by a **link**. A link is `CANDIDATE` when it comes from name equality; the code refuses to create a link
   as anything but a candidate.
3. `VERIFIED` needs evidence of an allowed type, each item with a document name, a retrieval date and the document's sha256, plus
   who verified and when. Name equality, proximity, same river, same district and model output are rejected as evidence.
   `verify_link` returns a new record; the candidate is not edited.
4. Nothing is invented. Unknown ID, coordinate, datum, danger level and period stay `null`. A coordinate must carry its source and a status.
5. Official coordinates are applied only from an official document that states the same official ID (`apply_coordinate_evidence`).

## Record (`source_station`)

| Field | Meaning |
|---|---|
| `_id` | `<source>|<source station id or name:slug>[|rowN]` stable. `rowN` only when the source repeats an ID. |
| `record_class` | `physical_gauge` or `third_party_unverified`. Modelled GloFAS cells are never in this list. |
| `source`, `source_station_id` | the list the record came from and its own key. |
| `official_station_id` | set only when the source is the issuing agency (BWDB `SWnn`). FFWC and NLRC records have none. |
| `name_as_published`, `alt_names` | exactly as printed; alternative spellings are added, not substituted. |
| `river_as_published`, `district`, `upazila` | as published (river names are not harmonised). |
| `lat`, `lon`, `coordinate_source`, `coordinate_status` | `OFFICIAL`, `THIRD_PARTY_UNVERIFIED` or `MISSING`. |
| `gauge_datum` | the source's own remark text (e.g. "SOB = PWD - 1.089 m, effective 01.06.2018"); not converted. |
| `danger_levels[]` | `{value, unit mMSL, source, source_date, effective_from, effective_to}`; periods are `null` when unknown, never "forever". |
| `observation_source` | where readings come from (FFWC public table, BWDB on request). |
| `verification_status`, `verification_evidence[]`, `last_verified_date` | `UNVERIFIED` until evidence; evidence list. |
| `provenance` | source file, its sha256 and the row. |

## Link (`candidate_links`)

`{_id: link|a|b (order independent), a, b, basis, status, evidence[], last_verified_date, note}`. A name shared by several IDs is
marked `AMBIGUOUS` on each link, never resolved.

## Result on the real package (2026-12-15)

| | Count |
|---|---|
| BWDB source records | 363 (362 IDs; `SW55.1` kept twice) |
| FFWC records | 127 (121 with a danger level, 6 with `-`) |
| NLRC/510 records | 98, all coordinates `THIRD_PARTY_UNVERIFIED` |
| Official coordinates | **2** (SW273, SW90: ID, name, district and upazila in the sample PDF match the list row) |
| Candidate links (name equality) | 223 across FFWC-BWDB, NLRC-BWDB, NLRC-FFWC; 4 ambiguous |
| **Verified links** | **0** |
| Conflicts | `SW55.1` repeated (datum remark differs), Islampur and Kazipur each under two BWDB IDs |

## Danger level periods

FFWC bulletins give a danger level but not when it took effect. Only the source date is stored. BWDB remarks give datum change
dates (e.g. SW90 "SOB effective 01/11/2022"); levels measured before a datum change may be on a different zero. This must be
resolved by BWDB before historical levels from before those dates are combined. Not done here.

## What would raise a station to verified

For an FFWC name and a BWDB ID to be `VERIFIED`: an official document (BWDB/FFWC table, registry entry or letter) that lists
both identifiers for the same site, saved with its sha256. The BWDB data request asks for exactly this mapping.
