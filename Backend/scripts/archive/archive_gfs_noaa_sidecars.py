"""
Index the GFS run sidecars written by Rokkha_Data/scripts/gfs_fetch.py as provenance records (no GRIB is read).
Read-only on the package. Writes to the file sink only (data/archive/gfs_noaa_runs/) unless a Mongo sink is given.

    python scripts/archive/archive_gfs_noaa_sidecars.py /path/to/aws_noaa_gfs_0p25_pilot [--check]
"""
import argparse
import json
import sys
from pathlib import Path

from _common import add_sink_arguments, make_sink  # noqa: E402

from app.modules.hydro_archive import gfs_noaa  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder")
    ap.add_argument("--check", action="store_true", help="only print findings, archive nothing")
    add_sink_arguments(ap)
    args = ap.parse_args()
    folder = Path(args.folder)
    records, findings = [], {}
    for p in sorted(folder.glob("*.json")):
        record = gfs_noaa.run_record(json.loads(p.read_text()), p.name)
        records.append(record)
        issues = gfs_noaa.check_run(record, folder / p.stem)
        findings[record["init_time"]] = sorted({i["code"] for i in issues})
    print(json.dumps(findings, indent=1))
    if args.check:
        return
    print(json.dumps(gfs_noaa.archive_runs(records, make_sink(args))))


if __name__ == "__main__":
    sys.exit(main())
