"""Shared helpers for the archive scripts."""

import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))

from app.modules.hydro_archive.sinks import FileSink, MongoSink, SinkRefused  # noqa: E402

DEFAULT_ARCHIVE = BACKEND / "data" / "archive"


def add_sink_arguments(parser):
    parser.add_argument("--archive-dir", default=str(DEFAULT_ARCHIVE), help="folder for the file sink (default data/archive)")
    parser.add_argument("--sink-uri", help="MongoDB URI for an insert-only archive_* sink (needs approval; default: file sink). Prefer --sink-uri-env.")
    parser.add_argument("--sink-uri-env", help="NAME of an environment variable that holds the sink URI (keeps it off the command line)")
    parser.add_argument("--sink-database", help="database name for --sink-uri")
    parser.add_argument("--ensure-indexes", action="store_true", help="create the read indexes (needs createIndex; normally run once by an administrator)")
    parser.add_argument("--allow-remote", action="store_true", help="allow Atlas as the sink (the owner's decision)")


def uri_from(args, direct: str, env_name_attr: str):
    """A URI given directly, or read from the environment variable whose NAME was given. Never printed."""
    name = getattr(args, env_name_attr, None)
    if name:
        value = os.environ.get(name)
        if not value:
            sys.exit(f"environment variable {name} is not set")
        return value
    return getattr(args, direct, None)


def make_sink(args):
    args.sink_uri = uri_from(args, "sink_uri", "sink_uri_env")
    if args.sink_uri:
        if not args.sink_database:
            sys.exit("--sink-database is required with --sink-uri")
        try:
            sink = MongoSink(args.sink_uri, args.sink_database, args.allow_remote)
            if getattr(args, "ensure_indexes", False):          # an administrator step; the runtime account does not need it
                sink.ensure_indexes()
            return sink
        except SinkRefused as error:
            sys.exit(f"Refused: {error}")
    return FileSink(Path(args.archive_dir))


def read_env(path):
    values = {}
    for line in Path(path).read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            values[k.strip()] = v.strip().strip("\"'")
    return values
