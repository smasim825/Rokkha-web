"""
Restricted archive account (TASK 06, priority 5), tested against a DISPOSABLE MongoDB container started by this test with
authentication on, on a free local port, and removed afterwards. No production or Atlas credential is used or created.
Passwords are random per run, passed through environment variables, and never printed (they are `Secret` strings).
Skipped if Docker is not available.
"""
import os
import secrets
import shutil
import socket
import subprocess
import time
import uuid
from datetime import timedelta

import pytest
from pymongo import MongoClient
from pymongo.errors import OperationFailure

from app.modules.hydro_archive import ffwc, gfs
from app.modules.hydro_archive.sinks import MongoSink, verify_manifests
from scripts.archive import provision_archive_access as P
from tests.test_archive import NOW, fetcher, page

pytestmark = pytest.mark.skipif(shutil.which("docker") is None, reason="docker not available")

ARCHIVE_DB, SOURCE_DB = "rokkha_archive_t", "climate_shield_t"


class Secret(str):
    def __repr__(self):
        return "<secret>"

    __str__ = __repr__


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def server():
    name = f"rokkha-task06-auth-{uuid.uuid4().hex[:8]}"
    port, admin_pw = free_port(), secrets.token_urlsafe(18)
    env = {**os.environ, "MONGO_INITDB_ROOT_USERNAME": "root", "MONGO_INITDB_ROOT_PASSWORD": admin_pw}
    started = subprocess.run(["docker", "run", "-d", "--rm", "--name", name, "-p", f"127.0.0.1:{port}:27017", "-e", "MONGO_INITDB_ROOT_USERNAME", "-e", "MONGO_INITDB_ROOT_PASSWORD", "mongo:8.2", "--auth"],
                             env=env, capture_output=True, text=True)
    if started.returncode != 0:
        pytest.skip("could not start a disposable mongo container")
    try:
        admin_uri = Secret(f"mongodb://root:{admin_pw}@127.0.0.1:{port}/?authSource=admin")
        for _ in range(60):
            try:
                MongoClient(admin_uri, serverSelectionTimeoutMS=1000).admin.command("ping")
                break
            except Exception:
                time.sleep(1)
        else:
            pytest.skip("disposable mongo did not become ready")
        writer_pw, reader_pw = secrets.token_urlsafe(18), secrets.token_urlsafe(18)
        admin = MongoClient(admin_uri)
        admin[SOURCE_DB]["rain_forecast_hourly"].insert_many([{"_id": i, "site_id": "d1"} for i in range(3)])
        admin[SOURCE_DB]["predictions"].insert_one({"_id": "p1", "v": 1})            # an unrelated application collection
        admin[ARCHIVE_DB]["not_an_archive_collection"].insert_one({"_id": "x"})
        P.provision(admin, ARCHIVE_DB, SOURCE_DB, "rain_forecast_hourly", writer_pw, reader_pw)
        yield {"port": port, "admin": admin, "writer": Secret(f"mongodb://archive_writer:{writer_pw}@127.0.0.1:{port}/?authSource=admin"),
               "reader": Secret(f"mongodb://archive_source_reader:{reader_pw}@127.0.0.1:{port}/?authSource=admin")}
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)


def denied(fn):
    with pytest.raises(OperationFailure) as e:
        fn()
    assert e.value.code == 13, "expected an authorization failure"


@pytest.fixture
def writer(server):
    return MongoClient(server["writer"], serverSelectionTimeoutMS=5000)[ARCHIVE_DB]


def test_the_collector_works_end_to_end_with_the_restricted_account(server):
    sink = MongoSink(server["writer"], ARCHIVE_DB, allow_remote=False)
    first = ffwc.collect(fetcher(page()), sink, NOW)
    assert first["status"] == "ok" and first["new"] == 6 and first["logged"]
    again = ffwc.collect(fetcher(page()), sink, NOW + timedelta(hours=1))
    assert again["status"] == "ok" and again["new"] == 0
    revised = page(rows=[("Testriver", "Alpha", "10.50", ["7.25", "9.99"]), ("Testriver", "Beta", "5.00", ["0.00", "-0.20"]), ("Other", "Gamma", "3.00", ["-", "2.10"])])
    assert ffwc.collect(fetcher(revised), sink, NOW + timedelta(hours=5))["revisions"] == 1
    assert gfs.archive_vintages([{"site_id": "d", "fetched_at": NOW, "valid_time": NOW + timedelta(hours=2), "precipitation_mm": 0.5}], sink, NOW)["new"] == 1
    assert verify_manifests(sink, ffwc.STREAM) == []


def test_status_report_works_with_find_only(server):
    sink = MongoSink(server["writer"], ARCHIVE_DB)
    assert ffwc.status_report(sink, NOW + timedelta(hours=1), fallback_dir="/tmp/none-here")["archived_records"] >= 6


def test_the_account_cannot_update_or_delete_or_drop(server, writer):
    obs = writer["archive_ffwc_observations"]
    one = obs.find_one({})
    assert one is not None
    denied(lambda: obs.update_one({"_id": one["_id"]}, {"$set": {"value": 0}}))
    denied(lambda: obs.replace_one({"_id": one["_id"]}, {"x": 1}))
    denied(lambda: obs.delete_one({"_id": one["_id"]}))
    denied(lambda: obs.delete_many({}))
    denied(lambda: obs.drop())
    denied(lambda: writer["archive_ffwc_observations_batches"].update_many({}, {"$set": {"state": "completed"}}))
    denied(lambda: writer["archive_ffwc_observations_batches"].delete_many({}))
    denied(lambda: writer["archive_ffwc_observations_log"].delete_many({}))
    assert obs.find_one({"_id": one["_id"]}) == one                      # unchanged


def test_the_account_cannot_change_structure(server, writer):
    denied(lambda: writer["archive_ffwc_observations"].create_index([("anything", 1)]))
    denied(lambda: writer["archive_ffwc_observations"].drop_indexes())
    denied(lambda: writer.create_collection("a_new_collection"))
    denied(lambda: writer.client.drop_database(ARCHIVE_DB))
    denied(lambda: writer["archive_new_unlisted"].insert_one({"_id": 1}))


def test_the_account_cannot_reach_unrelated_collections(server, writer):
    denied(lambda: writer["not_an_archive_collection"].find_one({}))
    denied(lambda: writer["not_an_archive_collection"].insert_one({"_id": "y"}))
    app = MongoClient(server["writer"])[SOURCE_DB]
    denied(lambda: app["predictions"].find_one({}))
    denied(lambda: app["predictions"].insert_one({"_id": "p2"}))
    denied(lambda: app["rain_forecast_hourly"].find_one({}))             # the writer cannot even read the source
    denied(lambda: MongoClient(server["writer"])["admin"]["system.users"].find_one({}))


def test_the_source_reader_can_only_read_one_collection(server):
    src = MongoClient(server["reader"])[SOURCE_DB]
    assert src["rain_forecast_hourly"].count_documents({}) == 3
    denied(lambda: src["rain_forecast_hourly"].insert_one({"_id": 99}))
    denied(lambda: src["rain_forecast_hourly"].update_one({"_id": 0}, {"$set": {"x": 1}}))
    denied(lambda: src["rain_forecast_hourly"].delete_one({"_id": 0}))
    denied(lambda: src["predictions"].find_one({}))
    denied(lambda: MongoClient(server["reader"])[ARCHIVE_DB]["archive_ffwc_observations"].find_one({}))


def test_indexes_and_collections_made_by_the_administrator_exist(server):
    admin_db = server["admin"][ARCHIVE_DB]
    names = {i["name"] for i in admin_db["archive_ffwc_observations"].list_indexes()}
    assert any("station_key" in n for n in names)
    assert "archive_ffwc_observations_batches" in admin_db.list_collection_names()


def test_provisioning_is_repeatable(server):
    P.provision(server["admin"], ARCHIVE_DB, SOURCE_DB, "rain_forecast_hourly", "pw-" + secrets.token_urlsafe(12), "pw-" + secrets.token_urlsafe(12))
    # passwords were rotated by the repeat; the old URI no longer authenticates
    with pytest.raises(OperationFailure):
        MongoClient(server["writer"], serverSelectionTimeoutMS=3000)[ARCHIVE_DB]["archive_ffwc_observations"].find_one({})
