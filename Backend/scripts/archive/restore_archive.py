"""
Restore a backup into an EMPTY database, then verify it. Never restores over existing data.

    python scripts/archive/restore_archive.py --backup /path/backup --database NEW_EMPTY_DB   (URI from ARCHIVE_RESTORE_URI)

Exit 0 only if the restore completed and every verification check passed.
"""
import argparse
import json
import os
import sys
from pathlib import Path

from _common import BACKEND  # noqa: E402,F401

from app.modules.hydro_archive import backup as B  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--backup", required=True)
    ap.add_argument("--database", required=True)
    ap.add_argument("--uri")
    ap.add_argument("--uri-env", default="ARCHIVE_RESTORE_URI")
    ap.add_argument("--allow-remote", action="store_true")
    ap.add_argument("--check-only", action="store_true", help="only verify the backup files")
    args = ap.parse_args()
    try:
        if args.check_only:
            m = B.check_backup(Path(args.backup))
            print(json.dumps({"backup_ok": True, "collections": {k: v["records"] for k, v in m["collections"].items()}}))
            return
        uri = args.uri or os.environ.get(args.uri_env)
        if not uri:
            sys.exit(f"give --uri or set {args.uri_env}")
        result = B.restore(Path(args.backup), uri, args.database, args.allow_remote)
        problems = B.verify_restore(Path(args.backup), uri, args.database)
    except (B.BackupError, Exception) as error:
        sys.exit(f"Restore stopped: {type(error).__name__}: {error}")
    print(json.dumps({**result, "problems": problems}, default=str))
    sys.exit(0 if not problems else 1)


if __name__ == "__main__":
    main()
