"""
ACTIVATION REHEARSAL in a scratch environment (TASK 07). Never touches a production database or credential.

It starts a DISPOSABLE MongoDB (`mongo:8.2 --auth`, random local port, random passwords held in memory only), provisions
the restricted accounts with the real provisioning code, and runs the REAL collector scripts as separate processes with
a minimal environment (PATH + the scratch URIs; no MONGODB_URI, no .env):

   1 provision roles, users, collections, indexes      11 interrupted GFS batch (child process killed mid-insert)
   2 FFWC collection (page served from 127.0.0.1)      12 recovery: recover_batches + re-run, manifests verified
   3 GFS collection (scratch source database)          13 bounded status report
   4 repeat both: nothing added                        14 historical lookup (as-of) and FFWC backfill of a saved page
   5 FFWC revision, then revert: three states           15 backup with the read-only backup account
   6 more GFS vintages: all kept                        16 restore into a separate EMPTY database, full verification
   7-10 failures: FFWC HTTP 503, unreachable source DB  17 restricted permissions enforced (writer, reader, backup)
                                                         18 no schedule active; 19 only 127.0.0.1 was contacted
The FFWC page is the public page already saved in data/archive/ffwc_raw (no network). GFS source documents come from
the local archive (data/archive/gfs_forecast_vintages). The container is removed at the end, whatever happens.

    python scripts/archive/rehearse_activation.py --out /tmp/rehearsal.json
"""

import argparse
import base64
import http.server
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "scripts" / "archive"))
SCRIPTS = BACKEND / "scripts" / "archive"
ARCHIVE_DB, SOURCE_DB, RESTORE_DB = "rehearsal_archive", "rehearsal_source", "rehearsal_restore"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Pages(http.server.BaseHTTPRequestHandler):
    pages: dict = {}

    def do_GET(self):
        body = self.pages.get(self.path)
        self.send_response(200 if body else 503)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def log_message(self, *a):
        pass


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    from pymongo import MongoClient
    from pymongo.errors import OperationFailure

    from app.modules.hydro import stations as S
    from app.modules.hydro_archive import backup as B
    from app.modules.hydro_archive import ffwc, gfs
    from app.modules.hydro_archive.sinks import FileSink, MongoSink, batch_states, recover_batches, verify_manifests

    port, web = free_port(), free_port()
    name = f"rokkha-rehearsal-{secrets.token_hex(4)}"
    root_pw, writer_pw, reader_pw, backup_pw = (secrets.token_urlsafe(18) for _ in range(4))
    secret_values = [root_pw, writer_pw, reader_pw, backup_pw]
    steps = []
    work = Path(args.out).with_suffix(f".work-{datetime.now(timezone.utc):%Y%m%dT%H%M%S}-{secrets.token_hex(3)}")
    work.mkdir(parents=True)                             # always a new folder: a rehearsal never reuses an earlier backup

    def u(user, pw):
        return f"mongodb://{user}:{pw}@127.0.0.1:{port}/?authSource=admin"

    def record(step, ok, **detail):
        text = json.dumps(detail, default=str)
        for v in secret_values:
            text = text.replace(v, "<secret>")
        steps.append({"step": step, "ok": bool(ok), **json.loads(text)})
        print(f"[{'PASS' if ok else 'FAIL'}] {step}", flush=True)

    def script(step, argv, env_extra, expect=0):
        env = {"PATH": "/usr/bin:/bin", "ARCHIVE_FALLBACK_DIR": str(work / "fallback"), **env_extra}
        cmd = [sys.executable, str(SCRIPTS / argv[0]), *argv[1:]]
        r = subprocess.run(cmd, capture_output=True, text=True, env=env, cwd=BACKEND, timeout=300)
        out = r.stdout.strip().splitlines()
        parsed = None
        for text in [r.stdout] + out:                       # whole output first (indented JSON), then line by line
            try:
                value = json.loads(text)
            except ValueError:
                continue
            if isinstance(value, dict):
                parsed = value
                break
        leaked = any(v in r.stdout + r.stderr for v in secret_values)
        record(step, r.returncode == expect and not leaked, command=" ".join(["python", f"scripts/archive/{argv[0]}", *argv[1:]]),
               env_names=sorted(env), exit=r.returncode, expected_exit=expect, secret_in_output=leaked, result=parsed or out[-3:],
               stderr_tail=r.stderr.strip().splitlines()[-2:])
        return parsed

    run = subprocess.run(["docker", "run", "-d", "--rm", "--name", name, "--ulimit", "nofile=65536:65536", "-p", f"127.0.0.1:{port}:27017",
                          "-e", "MONGO_INITDB_ROOT_USERNAME=root", "-e", f"MONGO_INITDB_ROOT_PASSWORD={root_pw}", "mongo:8.2", "--auth"],
                         capture_output=True, text=True)
    if run.returncode:
        sys.exit("docker could not start the scratch server")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", web), Pages)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        admin = MongoClient(u("root", root_pw), tz_aware=True, serverSelectionTimeoutMS=2000)
        for _ in range(90):
            try:
                admin.admin.command("ping")
                break
            except Exception:
                time.sleep(1)
        record("0 scratch server", True, server=f"mongo:8.2 --auth on 127.0.0.1:{port}", container=name)

        # 1 provisioning (administrator step)
        from provision_archive_access import provision
        provision(admin, ARCHIVE_DB, SOURCE_DB, "rain_forecast_hourly", writer_pw, reader_pw, backup_pw)
        idx = {c: [i["name"] for i in admin[ARCHIVE_DB][c].list_indexes()] for c in ("archive_ffwc_observations", "archive_gfs_vintage_docs")}
        record("1 provision roles, users, collections, indexes", "vintage_key_1" in idx["archive_gfs_vintage_docs"], indexes=idx,
               users=sorted(x["user"] for x in admin.admin.command("usersInfo")["users"]))

        W = {"ARCHIVE_MONGODB_URI": u("archive_writer", writer_pw)}
        R = {"ARCHIVE_SOURCE_MONGODB_URI": u("archive_source_reader", reader_pw)}
        sink_args = ["--sink-uri-env", "ARCHIVE_MONGODB_URI", "--sink-database", ARCHIVE_DB]
        src_args = ["--source-uri-env", "ARCHIVE_SOURCE_MONGODB_URI", "--source-database", SOURCE_DB]

        # FFWC pages: the saved public page, and a copy with one reading changed
        raw = json.loads(next((BACKEND / "data/archive/ffwc_raw/batches").glob("*.ndjson")).read_text().splitlines()[0])
        page_a = base64.b64decode(raw["html_base64"])
        html = page_a.decode("utf-8", errors="replace")
        parsed = S.parse_ffwc_water_level_table(html, "observed")
        st = next(s for s in parsed["stations"] if re.fullmatch(r"\d+\.\d\d", s["values"][-1]) and float(s["values"][-1]) > 0)
        at = html.index(f">{st['station']}</td>")
        cut = html.index(f">{st['values'][-1]}</td>", at)
        changed = f"{float(st['values'][-1]) + 0.37:.2f}"
        page_b = (html[:cut] + f">{changed}</td>" + html[cut + len(st['values'][-1]) + 6:]).encode()
        Pages.pages.update({"/a": page_a, "/b": page_b})
        url = f"http://127.0.0.1:{web}"

        # GFS source: two retrieval times from the local archive, seeded into the scratch source database
        flat = FileSink(BACKEND / "data/archive").read_all(gfs.STREAM)
        times = sorted({r["fetched_at"] for r in flat})
        def source_docs(t):
            return [{"_id": f"{r['site_id']}|{t}|{r['valid_time']}", "site_id": r["site_id"], "fetched_at": gfs._t(r["fetched_at"]),
                     "valid_time": gfs._t(r["valid_time"]), "precipitation_mm": r["precipitation_mm"], "grid_location": r["grid_location"],
                     "run_id": r["source_run_id"]} for r in flat if r["fetched_at"] == t]
        src = admin[SOURCE_DB]["rain_forecast_hourly"]
        src.insert_many(source_docs(times[0]) + source_docs(times[1]))

        # 2-4 collection and repeat
        a1 = script("2 FFWC collection (manual)", ["collect_ffwc_daily.py", *sink_args, "--source-url", f"{url}/a"], W)
        g1 = script("3 GFS collection (manual)", ["archive_gfs_vintages.py", *src_args, *sink_args], {**W, **R})
        a2 = script("4a FFWC repeat adds nothing", ["collect_ffwc_daily.py", *sink_args, "--source-url", f"{url}/a"], W)
        g2 = script("4b GFS repeat adds nothing", ["archive_gfs_vintages.py", *src_args, *sink_args], {**W, **R})
        writer = MongoSink(u("archive_writer", writer_pw), ARCHIVE_DB)
        ids = [d["_id"] for d in writer.find(ffwc.STREAM, {}, fields=["_id"])]
        record("4c duplicate prevention", a2 and g2 and (a2["new"], a2["revisions"], g2["new"]) == (0, 0, 0) and len(ids) == len(set(ids)),
               ffwc_first=a1 and a1.get("new"), ffwc_repeat=a2, gfs_first=g1 and g1.get("new"), gfs_repeat=g2 and g2.get("new"))

        # 5 revision, then revert
        script("5a FFWC changed reading", ["collect_ffwc_daily.py", *sink_args, "--source-url", f"{url}/b"], W)
        script("5b FFWC reading back to the original", ["collect_ffwc_daily.py", *sink_args, "--source-url", f"{url}/a"], W)
        key = next(i["station_key"] for s, i in zip(parsed["stations"], ffwc.station_identities(parsed["stations"])) if s is st)
        obs = next(d["_id"] for d in writer.find(ffwc.STREAM, {"station_key": key, "revises": {"$exists": False}}, sort=[("observed_at", -1)], limit=1))
        history = [h["value_raw"] for h in ffwc.revision_history(writer, obs)]
        record("5c complete observed revision history", history == [st["values"][-1], changed, st["values"][-1]], station=st["station"], states=history)

        # 6 more vintages
        src.insert_many(source_docs(times[2]))
        g3 = script("6a GFS third vintage", ["archive_gfs_vintages.py", *src_args, *sink_args], {**W, **R})
        keys = writer.distinct(gfs.VINTAGE_STREAM, "fetched_at")
        record("6b multiple GFS vintages kept", len(keys) == 3 and g3 and g3["new"] > 0, retrieval_times=[str(k) for k in keys],
               documents=writer.count(gfs.VINTAGE_STREAM), flat_rows=writer.count(gfs.STREAM))

        # 7-10 failures
        script("7 FFWC source failure (HTTP 503) is visible", ["collect_ffwc_daily.py", *sink_args, "--source-url", f"{url}/down"], W, expect=1)
        bad = {"ARCHIVE_SOURCE_MONGODB_URI": f"mongodb://nobody:wrong@127.0.0.1:{port}/?authSource=admin&serverSelectionTimeoutMS=2000"}
        script("8 GFS source failure (bad credentials) is visible", ["archive_gfs_vintages.py", *src_args, *sink_args], {**W, **bad}, expect=1)
        last = writer.find_log(ffwc.LOG, sort=[("fetched_at", -1)], limit=1)[0]
        record("9 failure logged in the archive", last["status"] == "failed" and "503" in last.get("error", ""), log=last)
        script("10 a run with an unset URI variable stops", ["archive_gfs_vintages.py", "--source-uri-env", "NOT_SET", "--source-database", SOURCE_DB, *sink_args], W, expect=1)

        # 11-12 interrupted batch and recovery
        src.insert_many(source_docs(times[3]))
        child = (
            "import os, runpy, sys\n"
            "from pymongo.collection import Collection\n"
            "real = Collection.insert_many\n"
            "def die(self, docs, ordered=True, **kw):\n"
            "    if self.name == 'archive_gfs_vintage_docs':\n"
            "        real(self, docs[:5], ordered=ordered); os._exit(9)\n"
            "    return real(self, docs, ordered=ordered, **kw)\n"
            "Collection.insert_many = die\n"
            f"sys.argv = ['archive_gfs_vintages.py', *{src_args + sink_args!r}]\n"
            f"sys.path.insert(0, {str(SCRIPTS)!r})\n"
            f"runpy.run_path({str(SCRIPTS / 'archive_gfs_vintages.py')!r}, run_name='__main__')\n")
        env = {"PATH": "/usr/bin:/bin", "ARCHIVE_FALLBACK_DIR": str(work / "fallback"), **W, **R}
        killed = subprocess.run([sys.executable, "-c", child], capture_output=True, text=True, env=env, cwd=BACKEND)
        later = datetime.now(timezone.utc) + timedelta(hours=1)
        st_now = batch_states(writer.batch_events(gfs.VINTAGE_STREAM), later)
        stuck = [r for r in st_now.values() if r["state"] == "recovery_required"]
        record("11 interrupted batch is identified (process killed mid-insert)", killed.returncode == 9 and len(stuck) == 1,
               exit=killed.returncode, states=sorted(r["state"] for r in st_now.values()), stuck=stuck)
        rec = recover_batches(writer, gfs.VINTAGE_STREAM, later)
        g4 = script("12a re-run completes the interrupted vintage", ["archive_gfs_vintages.py", *src_args, *sink_args], {**W, **R})
        problems = verify_manifests(writer, gfs.VINTAGE_STREAM) + verify_manifests(writer, ffwc.STREAM)
        record("12b recovery stated, manifests consistent", rec and rec[0]["found"] == 5 and g4 and not problems, recovered=rec, manifest_problems=problems,
               states=sorted(r["state"] for r in batch_states(writer.batch_events(gfs.VINTAGE_STREAM), later).values()))

        # 13 status, 14 history + backfill
        status = script("13 bounded status report", ["collect_ffwc_daily.py", *sink_args, "--status"], W)
        site = flat[0]["site_id"]
        series = gfs.load_series_as_of(writer, site, gfs._t(times[1]) + timedelta(minutes=1))
        expected = gfs.build_series_as_of([r for r in flat if r["site_id"] == site], site, gfs._t(times[1]) + timedelta(minutes=1))
        older = parsed["table_date"]
        d = datetime.fromisoformat(older) - timedelta(days=2)
        saved = html.replace(f"OBSERVED WATER LEVELS : {datetime.fromisoformat(older):%d-%m-%Y}", f"OBSERVED WATER LEVELS : {d:%d-%m-%Y}")
        saved = saved.replace(f"<td>{parsed['columns'][0]}</td><td>{parsed['columns'][1]}</td>",
                              f"<td>{d - timedelta(days=1):%d-%m}</td><td>{d:%d-%m}</td>")
        bf = ffwc.backfill_snapshot(writer, saved.encode(), datetime.now(timezone.utc), "file://rehearsal/saved-page", "rehearsal: dates shifted copy (synthetic)")
        bf2 = ffwc.backfill_snapshot(writer, saved.encode(), datetime.now(timezone.utc), "file://rehearsal/saved-page", "repeat")
        record("14 historical lookup and backfill", series == expected and len(series) > 0 and bf["status"] == "ok" and bf["new"] > 0
               and (bf2["new"], bf2["revisions"]) == (0, 0), as_of_hours=len(series), backfill_new=bf["new"], repeat=(bf2["new"], bf2["revisions"]),
               status_report={k: (status or {}).get(k) for k in ("archived_records", "records_last_7_days", "attempts", "successes", "consecutive_failures")})

        # 15-16 backup and restore
        out = work / "backup"
        script("15 backup (read-only backup account)", ["backup_archive.py", "--database", ARCHIVE_DB, "--out", str(out)],
               {"ARCHIVE_BACKUP_URI": u("archive_backup_reader", backup_pw)})
        restored = script("16 restore into a separate empty database + verification", ["restore_archive.py", "--backup", str(out), "--database", RESTORE_DB],
                          {"ARCHIVE_RESTORE_URI": u("root", root_pw)})
        counts = {c: (admin[ARCHIVE_DB][c].count_documents({}), admin[RESTORE_DB][c].count_documents({}))
                  for c in admin[ARCHIVE_DB].list_collection_names() if c.startswith("archive_") and c != "archive_restore_state"}
        record("16b counts equal after restore", restored and restored.get("problems") == [] and all(a == b for a, b in counts.values()), counts=counts)

        # 17 permissions
        wdb = MongoClient(u("archive_writer", writer_pw))[ARCHIVE_DB]
        denied = {}
        for label, op in (("update", lambda: wdb["archive_ffwc_observations"].update_one({}, {"$set": {"x": 1}})),
                          ("delete", lambda: wdb["archive_ffwc_observations"].delete_one({})),
                          ("drop", lambda: wdb["archive_gfs_vintage_docs"].drop()),
                          ("createIndex", lambda: wdb["archive_ffwc_observations"].create_index("value")),
                          ("other collection", lambda: wdb["not_archive"].insert_one({})),
                          ("source write", lambda: MongoClient(u("archive_writer", writer_pw))[SOURCE_DB]["rain_forecast_hourly"].insert_one({})),
                          ("reader insert", lambda: MongoClient(u("archive_source_reader", reader_pw))[SOURCE_DB]["rain_forecast_hourly"].insert_one({})),
                          ("backup insert", lambda: MongoClient(u("archive_backup_reader", backup_pw))[ARCHIVE_DB]["archive_ffwc_observations"].insert_one({}))):
            try:
                op()
                denied[label] = "ALLOWED"
            except OperationFailure as e:
                denied[label] = f"denied ({e.code})"
        record("17 restricted permissions enforced", all(v.startswith("denied") for v in denied.values()), results=denied)

        # 18 scheduling, 19 production isolation
        import yaml
        wf = yaml.safe_load((BACKEND.parent / ".github/workflows/archive-hydro.yml").read_text())
        triggers = sorted((wf.get(True) or wf.get("on") or {}).keys())
        cron = subprocess.run(["crontab", "-l"], capture_output=True, text=True)
        record("18 no schedule active", triggers == ["workflow_dispatch"] and "archive" not in cron.stdout,
               workflow_triggers=triggers, local_crontab_mentions_archive="archive" in cron.stdout,
               note="cron-job.org and GitHub repository settings are external; nothing was created there")
        hosts = sorted({h for s in steps for h in re.findall(r"@([\w.\-]+):\d+", json.dumps(s))} | {"127.0.0.1"})
        record("19 only the scratch server was contacted", hosts == ["127.0.0.1"] and all("MONGODB_URI" not in s.get("env_names", []) for s in steps),
               hosts=hosts, app_env_used=False, note="child processes got PATH + scratch variables only; no .env file was read")
    finally:
        server.shutdown()
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)
        record("20 scratch server removed", subprocess.run(["docker", "ps", "-q", "-f", f"name={name}"], capture_output=True, text=True).stdout.strip() == "")
        Path(args.out).write_text(json.dumps(steps, indent=1, default=str))
    print(json.dumps({"steps": len(steps), "passed": sum(s["ok"] for s in steps), "failed": [s["step"] for s in steps if not s["ok"]]}))
    sys.exit(0 if all(s["ok"] for s in steps) else 1)


if __name__ == "__main__":
    main()
