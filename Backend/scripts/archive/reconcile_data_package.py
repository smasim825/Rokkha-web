"""
Read-only reconciliation of the Rokkha_Data package: catalog claims vs manifest vs files on disk vs checksums.
Writes nothing into the package. Prints JSON (use --out to save it elsewhere). Standard library only.

    python scripts/archive/reconcile_data_package.py /path/to/Rokkha_Data [--out report.json]
"""
import argparse, csv, hashlib, json, re, sys, zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_xlsx(path):
    """First sheet of an .xlsx as a list of rows (strings). No openpyxl needed."""
    with zipfile.ZipFile(path) as z:
        strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
                strings.append("".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])))
        sheet = sorted(n for n in z.namelist() if n.startswith("xl/worksheets/sheet"))[0]
        rows = []
        for r in ET.fromstring(z.read(sheet)).iter("{%s}row" % NS["m"]):
            cells = {}
            for c in r.findall("m:c", NS):
                col = re.match(r"[A-Z]+", c.get("r")).group()
                v = c.find("m:v", NS)
                if v is None:
                    t = c.find("m:is", NS)
                    val = "".join(x.text or "" for x in t.iter("{%s}t" % NS["m"])) if t is not None else ""
                else:
                    val = strings[int(v.text)] if c.get("t") == "s" else v.text
                cells[col] = val
            if cells:
                width = max(ord(k[-1]) - 64 for k in cells)
                rows.append([cells.get(chr(65 + i), "") for i in range(width)])
        return rows


def norm(name):
    return re.sub(r"[^a-z0-9]", "", name.lower())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("root")
    ap.add_argument("--out")
    root = Path(ap.parse_args().root)
    args = ap.parse_args()
    out = {"root": str(root)}

    # --- files vs SHA256SUMS ---
    sums = {}
    for line in (root / "metadata/checksums/SHA256SUMS.txt").read_text().splitlines():
        if line.strip():
            digest, path = line.split(None, 1)
            sums[path.strip().lstrip("*")] = digest
    present = {str(p.relative_to(root)): p for p in root.rglob("*") if p.is_file()}
    mismatch = [p for p, d in sums.items() if p in present and sha(present[p]) != d]
    out["checksums"] = {
        "listed": len(sums), "files_on_disk": len(present),
        "listed_but_absent": sorted(p for p in sums if p not in present),
        "on_disk_but_unlisted": sorted(p for p in present if p not in sums),
        "digest_mismatch": mismatch,
        "verified_equal": sum(1 for p, d in sums.items() if p in present and sha(present[p]) == d),
    }

    # --- manifest ---
    manifest = list(csv.DictReader(open(root / "dataset_manifest.csv", encoding="utf-8")))
    m = {"rows": len(manifest), "path_missing": [], "digest_vs_sums": [], "digest_vs_disk": [], "no_path": [],
         "bad_digest_format": []}
    for r in manifest:
        lp, d = r["local_path"].strip(), r["sha256"].strip()
        if d and not re.fullmatch(r"[0-9a-f]{64}", d):
            m["bad_digest_format"].append({"dataset_id": r["dataset_id"], "sha256": d, "length": len(d)})
        if not lp:
            m["no_path"].append(r["dataset_id"])
            continue
        if lp not in present:
            m["path_missing"].append({"dataset_id": r["dataset_id"], "path": lp, "status": r["collection_status"]})
            continue
        if d and sums.get(lp) and d != sums[lp]:
            m["digest_vs_sums"].append({"dataset_id": r["dataset_id"], "manifest": d, "sums": sums[lp]})
        if d and sha(present[lp]) != d:
            m["digest_vs_disk"].append({"dataset_id": r["dataset_id"], "manifest": d, "disk": sha(present[lp])})
    out["manifest"] = m

    # --- download log vs sums ---
    log = list(csv.DictReader(open(root / "metadata/collection_logs/download_log.csv", encoding="utf-8")))
    bad = []
    for r in log:
        rel = r["local_path"].replace("/home/claude/Rokkha_Data/", "")
        if rel in sums and r["sha256"] and r["sha256"] != sums[rel]:
            bad.append({"path": rel, "log": r["sha256"], "sums": sums[rel]})
    out["download_log"] = {"rows": len(log), "digest_differs_from_sums": bad,
                           "non_200": [r["dataset_id"] for r in log if r["http_status"] != "200"]}

    # --- BWDB station list ---
    rows = read_xlsx(root / "bangladesh/bwdb/bwdb_wl_gauge_station_msl_list_file_id_2610187232.xlsx")
    header_i = next(i for i, r in enumerate(rows) if any("station" in c.lower() and "id" in c.lower() for c in r))
    head = [c.strip() for c in rows[header_i]]
    id_col = next(i for i, c in enumerate(head) if "id" in c.lower() and "station" in c.lower())
    name_col = next(i for i, c in enumerate(head) if "name" in c.lower() and "station" in c.lower())
    data = [r for r in rows[header_i + 1:] if len(r) > id_col and r[id_col].strip()]
    ids = [r[id_col].strip() for r in data]
    dup = sorted({i for i in ids if ids.count(i) > 1})
    out["bwdb_stations"] = {
        "header": head, "records": len(data), "unique_ids": len(set(ids)), "duplicate_ids": dup,
        "duplicate_rows": [r for r in data if r[id_col].strip() in dup],
        "has_coordinate_columns": [c for c in head if re.search(r"lat|lon|coord", c, re.I)],
        "districts": len({r[0] for r in data if r and r[0]}), "rivers_distinct_raw": len({r[head.index(next(c for c in head if "river" in c.lower()))] for r in data}),
    }
    bwdb_names = {}
    for r in data:
        bwdb_names.setdefault(norm(r[name_col]), []).append(r[id_col].strip())

    # --- FFWC inventory ---
    ffwc = list(csv.DictReader(open(root / "bangladesh/ffwc/ffwc_station_inventory_from_bulletin_2026-06-02.csv", encoding="utf-8")))
    exact = {}
    for r in ffwc:
        k = norm(r["station_original"])
        if k in bwdb_names:
            exact[r["station_original"]] = bwdb_names[k]
    names = [norm(r["station_original"]) for r in ffwc]
    out["ffwc_inventory"] = {
        "records": len(ffwc), "duplicate_names": sorted({r["station_original"] for r in ffwc if names.count(norm(r["station_original"])) > 1}),
        "with_official_id": sum(1 for r in ffwc if r["official_station_id"]), "with_coordinates": sum(1 for r in ffwc if r["latitude"]),
        "dash_values": {"rhwl": sum(1 for r in ffwc if r["rhwl_m_msl_raw"].strip() == "-"), "danger_level": sum(1 for r in ffwc if r["danger_level_m_msl_raw"].strip() == "-")},
        "exact_name_matches_with_bwdb": len(exact),
        "exact_matches_resolving_to_more_than_one_bwdb_id": {k: v for k, v in exact.items() if len(v) > 1},
        "note": "name equality (letters and digits only, case-insensitive) is a CANDIDATE link, never proof",
    }

    # --- NLRC/510 ---
    nl = read_xlsx(root / "global/satellite/nlrc510_bgd_flood_2017-08/geolocations_stations.xlsx")
    out["nlrc510"] = {"header": nl[0] if nl else None, "rows_after_header": len(nl) - 1, "sample": nl[1:3]}

    # --- GFS runs ---
    side = sorted((root / "global/gfs/aws_noaa_gfs_0p25_pilot").glob("*.json"))
    runs = []
    for p in side:
        d = json.load(open(p))
        grib = p.with_suffix("")
        msgs = d.get("messages", [])
        apcp = [x["idx_line"] for x in msgs if ":APCP:" in x["idx_line"]]
        windows = {}
        for l in apcp:
            windows.setdefault((l.split(":")[4] if False else l.split(":")[5] if len(l.split(":")) > 5 else ""), 0)
        init = re.search(r":d=(\d{10}):", msgs[0]["idx_line"]).group(1) if msgs else None
        runs.append({
            "sidecar": p.name, "issue_time_utc": d.get("forecast_issue_time_utc"), "idx_init": init,
            "init_matches_sidecar": bool(init) and d["forecast_issue_time_utc"].replace("-", "").replace("T", "").replace(":", "")[:10] == init,
            "grib_present": grib.exists(), "grib_sha256_claimed": d.get("sha256"), "size_claimed": d.get("size_bytes"),
            "messages": len(msgs), "apcp_messages": len(apcp), "retrieval_started_utc": d.get("retrieval_started_utc"),
            "s3_last_modified_examples": sorted({x["s3_last_modified"] for x in msgs})[:2],
            "duplicate_idx_lines": len(apcp) - len(set(apcp)),
        })
    out["gfs"] = {"sidecars": len(side), "gribs_present": sum(r["grib_present"] for r in runs), "runs": runs,
                  "script": "scripts/gfs_fetch.py"}

    # --- WFP rainfall ---
    for fn in ("bgd-rainfall-subnat-full.csv", "bgd-rainfall-subnat-5ytd.csv"):
        rows = list(csv.DictReader(open(root / "bangladesh/rainfall_wfp_subnational" / fn, encoding="utf-8")))
        dates = sorted(r["date"] for r in rows)
        out.setdefault("wfp", {})[fn] = {"rows": len(rows), "first": dates[0], "last": dates[-1], "columns": list(rows[0]),
                                          "levels": sorted({r["adm_level"] for r in rows}), "versions": sorted({r["version"] for r in rows}),
                                          "empty_rfh": sum(1 for r in rows if r["rfh"] == "")}

    # --- licences ---
    lic = {}
    for p in sorted((root / "documentation/licences/hdx").glob("*.json")):
        d = json.load(open(p))
        res = d.get("result", d)
        lic[p.name] = {"license_title": res.get("license_title"), "license_id": res.get("license_id"), "dataset_source": res.get("dataset_source")}
    out["hdx_licences"] = lic

    text = json.dumps(out, indent=1, default=str)
    if args.out:
        Path(args.out).write_text(text)
    else:
        print(text)


if __name__ == "__main__":
    main()
