"""
A private, disposable MongoDB for the archive tests. They create many collections and indexes, and the shared test server
(rokkha-test-mongo, open-file limit 1024, hundreds of files already) crashed under them, so they get their own container,
started once per pytest process on a free local port with a high file limit, and removed when the process exits.
Falls back to the shared test server (TEST_MONGODB_URI) only if Docker is unavailable. Override with ARCHIVE_TEST_MONGODB_URI.
"""
import atexit
import os
import shutil
import socket
import subprocess
import time
import uuid

_state = {}


def uri() -> str:
    if "uri" in _state:
        return _state["uri"]
    explicit = os.environ.get("ARCHIVE_TEST_MONGODB_URI")
    if explicit:
        _state["uri"] = explicit
    elif shutil.which("docker"):
        name = f"rokkha-task06-scratch-{uuid.uuid4().hex[:8]}"
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        run = subprocess.run(["docker", "run", "-d", "--rm", "--name", name, "--ulimit", "nofile=65536:65536", "-p", f"127.0.0.1:{port}:27017", "mongo:8.2"], capture_output=True, text=True)
        if run.returncode == 0:
            atexit.register(lambda: subprocess.run(["docker", "rm", "-f", name], capture_output=True))
            from pymongo import MongoClient
            for _ in range(60):
                try:
                    MongoClient(f"mongodb://127.0.0.1:{port}", serverSelectionTimeoutMS=1000).admin.command("ping")
                    break
                except Exception:
                    time.sleep(1)
            _state["uri"] = f"mongodb://127.0.0.1:{port}"
    _state.setdefault("uri", os.environ.get("TEST_MONGODB_URI", "mongodb://127.0.0.1:27018"))
    if "mongodb.net" in _state["uri"] or _state["uri"].startswith("mongodb+srv"):
        raise RuntimeError("archive tests never run against a remote database")
    return _state["uri"]
