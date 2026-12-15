"""
Build station master records from the Rokkha_Data package (read-only on the package; writes local files only).

    python scripts/archive/build_station_master.py /path/to/Rokkha_Data [--out data/archive/station_master]

Output (NDJSON): source_stations, candidate_links, conflicts, summary.json. Nothing is merged and nothing is verified
automatically: links are CANDIDATE, coordinates are OFFICIAL only for stations whose own official PDF states them.
"""
import argparse
import csv
import json
import re
import subprocess
import sys
from pathlib import Path

from _common import BACKEND  # noqa: E402

from app.modules.hydro_archive import station_master as M  # noqa: E402
from reconcile_data_package import read_xlsx  # noqa: E402


def bwdb_records(root: Path):
    path = root / "bangladesh/bwdb/bwdb_wl_gauge_station_msl_list_file_id_2610187232.xlsx"
    digest = M.checksum(path)
    rows = read_xlsx(path)
    out = []
    for i, r in enumerate(rows[1:], start=2):
        if len(r) < 8 or not r[6].strip():
            continue
        district, upazila, river, _div, _sub, _sec, sid, name = [c.strip() for c in r[:8]]
        remark = r[8].strip() if len(r) > 8 else ""
        out.append((i, M.station_record(
            source="bwdb-gauge-list", name=name, record_class="physical_gauge", source_station_id=sid, official_station_id=sid,
            river=river, district=district, upazila=upazila, gauge_datum=remark or None,
            observation_source="BWDB hydrology (data on request)", source_file=str(path.relative_to(root)), source_sha256=digest, source_row=i,
            discriminator=f"row{i}" if sum(1 for x in rows[1:] if len(x) > 6 and x[6].strip() == sid) > 1 else "",
            extra={"division": r[3].strip(), "subdivision": r[4].strip(), "section": r[5].strip()})))
    return [r for _, r in out]


def pdf_station(pdf: Path):
    text = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], capture_output=True, text=True, check=True).stdout
    g = lambda pat: (re.search(pat, text) or [None, None])[1]
    return {"id": g(r"Station ID:\s*(\S+)"), "name": (g(r"Station Name:\s*(.+?)\s{2,}") or "").strip(),
            "district": g(r"District:\s*(\S+)"), "upazila": g(r"Upazila:\s*(\S+)"),
            "lat": float(g(r"Latitude:\s*([\d.]+)")), "lon": float(g(r"Longitude:\s*([\d.]+)"))}


def apply_official_coordinates(root: Path, bwdb: list[dict]):
    notes = []
    by_id = {r["source_station_id"]: i for i, r in enumerate(bwdb)}
    for fn in ("bangladesh/bwdb/bwdb_sample_water_level_file_id_2605186710.pdf", "bangladesh/bwdb/bwdb_sample_discharge_file_id_2605189401.pdf"):
        pdf = root / fn
        s = pdf_station(pdf)
        i = by_id.get(s["id"])
        if i is None:
            notes.append({"pdf": fn, "result": "ID_NOT_IN_LIST", "id": s["id"]})
            continue
        rec = bwdb[i]
        if rec["name_as_published"] != s["name"] or rec["district"] != s["district"]:
            notes.append({"pdf": fn, "result": "NAME_OR_DISTRICT_DIFFERS", "pdf": s, "list": rec["name_as_published"]})
            continue
        ev = {"type": "official_document_with_id_and_coordinates", "document": fn, "document_sha256": M.checksum(pdf), "official_station_id": s["id"],
              "retrieved_at": "2026-12-15", "note": "BWDB sample data PDF lists ID, name, district, upazila, latitude, longitude; matches the gauge list row"}
        bwdb[i] = M.apply_coordinate_evidence(rec, s["lat"], s["lon"], ev)
        notes.append({"pdf": fn, "result": "OFFICIAL_COORDINATE_APPLIED", "id": s["id"]})
    return notes


def ffwc_records(root: Path):
    path = root / "bangladesh/ffwc/ffwc_station_inventory_from_bulletin_2026-06-02.csv"
    digest = M.checksum(path)
    out = []
    for i, r in enumerate(csv.DictReader(open(path, encoding="utf-8")), start=2):
        def num(v):
            return None if v.strip() in ("", "-") else float(v)
        dl = num(r["danger_level_m_msl_raw"])
        out.append(M.station_record(
            source="ffwc-bulletin-2026-06-02", name=r["station_original"].strip(), record_class="physical_gauge", river=r["river_original"].strip(),
            danger_levels=[M.danger_level(dl, "mMSL", "FFWC River Situation bulletin 02-06-2026 15:00", "2026-06-02")] if dl is not None else [],
            observation_source="FFWC (public observed table, bulletins)", source_file=str(path.relative_to(root)), source_sha256=digest, source_row=i,
            extra={"basin": r["basin"], "record_high_water_level_mmsl": num(r["rhwl_m_msl_raw"]),
                   "note": "the bulletin's third value is the RECORD HIGH level, not a current reading"}))
    return out


def nlrc_records(root: Path):
    path = root / "global/satellite/nlrc510_bgd_flood_2017-08/geolocations_stations.xlsx"
    digest = M.checksum(path)
    rows = read_xlsx(path)
    out = []
    for i, r in enumerate(rows[1:], start=2):
        r = [c.strip() for c in r] + [""] * 13
        if not r[0]:
            continue
        dl = float(r[10]) if r[10] else None
        out.append(M.station_record(
            source="nlrc510-2017", name=r[0], record_class="third_party_unverified", river=r[1], district=r[3], upazila=r[4],
            lat=float(r[12]), lon=float(r[11]), coordinate_source="NLRC/510 geolocations_stations.xlsx (2017, third party)", coordinate_status="THIRD_PARTY_UNVERIFIED",
            danger_levels=[M.danger_level(dl, "mMSL", "NLRC/510 2017 sheet (unit not stated in the sheet; assumed mMSL, UNCONFIRMED)", "2017-08")] if dl is not None else [],
            source_file=str(path.relative_to(root)), source_sha256=digest, source_row=i, extra={"division": r[2], "union": r[5]}))
    return out


def write(out: Path, name: str, rows):
    out.mkdir(parents=True, exist_ok=True)
    (out / name).write_text("".join(json.dumps(r, sort_keys=True, default=str) + "\n" for r in rows), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("root")
    ap.add_argument("--out", default=str(BACKEND / "data/archive/station_master"))
    args = ap.parse_args()
    root = Path(args.root)
    bwdb = bwdb_records(root)
    notes = apply_official_coordinates(root, bwdb)
    ffwc, nlrc = ffwc_records(root), nlrc_records(root)
    links = M.exact_name_candidates(ffwc, bwdb) + M.exact_name_candidates(nlrc, bwdb) + M.exact_name_candidates(nlrc, ffwc)
    conflicts = M.find_conflicts(bwdb) + M.find_conflicts(ffwc) + M.find_conflicts(nlrc)
    out = Path(args.out)
    write(out, "source_stations.ndjson", bwdb + ffwc + nlrc)
    write(out, "candidate_links.ndjson", links)
    write(out, "conflicts.ndjson", conflicts)
    summary = {
        "bwdb_records": len(bwdb), "bwdb_unique_ids": len({r["source_station_id"] for r in bwdb}), "ffwc_records": len(ffwc), "nlrc_records": len(nlrc),
        "official_coordinates": sum(1 for r in bwdb if r["coordinate_status"] == "OFFICIAL"), "third_party_coordinates": len(nlrc),
        "candidate_links": {b: sum(1 for l in links if l["basis"] == b) for b in {l["basis"] for l in links}},
        "candidate_links_ambiguous": sum(1 for l in links if l["note"]), "verified_links": 0, "conflicts": conflicts, "coordinate_notes": notes,
        "ffwc_with_dash_danger_level": sum(1 for r in ffwc if not r["danger_levels"]),
    }
    (out / "summary.json").write_text(json.dumps(summary, indent=1, default=str))
    print(json.dumps(summary, indent=1, default=str))


if __name__ == "__main__":
    sys.exit(main())
