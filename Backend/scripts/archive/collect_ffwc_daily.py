"""
Collect today's public FFWC observed water-level table into the append-only archive.

Reads one public page (no login, no key). Saves the raw page, then the readings with flags. Repeating the run
never duplicates and never overwrites. A failure writes a log line and leaves earlier archive files untouched.

    python scripts/archive/collect_ffwc_daily.py            collect now (file sink: data/archive/)
    python scripts/archive/collect_ffwc_daily.py --status   availability and freshness report

Exit code: 0 = archived (or already archived), 1 = the source failed or the page did not pass quality checks.
Not scheduled by anything: see data/archive/README.md for activation.
"""

import argparse
import json
import sys

import httpx

from _common import add_sink_arguments, make_sink  # noqa: E402

from app.modules.hydro_archive import ffwc  # noqa: E402


def fetch(url):
    headers = {"User-Agent": "rokkha-source-archive/1.0 (daily, read-only)"}
    with httpx.Client(timeout=30, headers=headers, follow_redirects=True) as client:
        r = client.get(url)
        return r.status_code, r.content


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    add_sink_arguments(parser)
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--source-url", default=ffwc.SOURCE_URL, help="page to read (default: the public FFWC page; a local copy for rehearsals)")
    parser.add_argument("--replay", action="store_true", help="recovery: re-read every stored page and add what an interrupted run missed")
    parser.add_argument("--gaps", action="store_true", help="report missing days and record the ones the live page can no longer provide")
    args = parser.parse_args()
    sink = make_sink(args)
    if args.status:
        print(json.dumps(ffwc.status_report(sink), indent=1, default=str))
        return
    if args.replay:
        print(json.dumps(ffwc.replay_raw_pages(sink), default=str))
        return
    if args.gaps:
        print(json.dumps(ffwc.record_gaps(sink), default=str))
        return
    result = ffwc.collect(fetch, sink, source_url=args.source_url)
    print(json.dumps({k: v for k, v in result.items() if k != "quality"}, default=str))
    if result.get("quality"):
        codes = {}
        for i in result["quality"]["issues"]:
            codes[i["code"]] = codes.get(i["code"], 0) + 1
        print("quality:", result["quality"]["freshness"], codes)
    sys.exit(0 if result["status"] == "ok" else 1)


if __name__ == "__main__":
    main()
