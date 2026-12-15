"""
Daily archive run: FFWC table, then GFS forecast vintages. Each step is independent: one failing never blocks or
damages the other, and neither can modify earlier archive files.

    python scripts/archive/run_daily_archive.py --env /path/to/.env [--sink-uri ... --sink-database ... --allow-remote]

The GFS step runs only when a source is given (--env or --source-uri). Exit code 1 if any step failed (the scheduler
shows it), 0 otherwise. This script is not scheduled by default.
"""

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main():
    passthrough = sys.argv[1:]
    has_source = any(a in passthrough for a in ("--env", "--source-uri", "--source-uri-env"))
    steps = [("ffwc", ["collect_ffwc_daily.py"], [a for a in _strip(passthrough, ("--env", "--source-uri", "--source-uri-env", "--source-database"))])]
    if has_source:
        steps.append(("gfs", ["archive_gfs_vintages.py"], passthrough))
    failed = []
    for name, script, args in steps:
        code = subprocess.run([sys.executable, str(HERE / script[0]), *args]).returncode
        print(f"[{name}] exit {code}", flush=True)
        if code != 0:
            failed.append(name)
    if failed:
        print("failed steps:", ", ".join(failed))
    sys.exit(1 if failed else 0)


def _strip(args, names):
    out, skip = [], False
    for a in args:
        if skip:
            skip = False
        elif a in names:
            skip = True
        else:
            out.append(a)
    return out


if __name__ == "__main__":
    main()
