"""
M07.6 F-12: the public write guard is secure by default. A missing or unreadable PUBLIC_READ_ONLY never
opens writes on a server that is not clearly a developer's machine.

Run from the Backend folder:  python -m pytest tests/test_read_only_defaults.py -v
"""

import pytest

from app.core.config import Settings

LOCAL = "mongodb://127.0.0.1:27018"
ATLAS = "mongodb+srv://user:secret@cluster0.example.net/db"


def make(monkeypatch, uri, read_only=None, render=None):
    monkeypatch.setenv("MONGODB_URI", uri)
    for name, value in (("PUBLIC_READ_ONLY", read_only), ("RENDER", render)):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)
    return Settings(_env_file=None)


@pytest.mark.parametrize("uri,render,expected", [
    (LOCAL, None, False),                                  # a developer's machine and the test suite
    ("mongodb://localhost:27017,127.0.0.1:27018/x", None, False),
    (ATLAS, None, True),                                   # a production-like server, setting forgotten
    ("mongodb://db.internal.example:27017", None, True),
    (LOCAL, "true", True),                                 # on Render, even with a local-looking database
    ("not a uri", None, True),
])
def test_missing_setting(monkeypatch, uri, render, expected):
    settings = make(monkeypatch, uri, render=render)
    assert settings.PUBLIC_READ_ONLY is expected
    assert settings.PUBLIC_READ_ONLY_SOURCE.startswith("not set")


@pytest.mark.parametrize("value", ["maybe", "ture", "2", "enabled"])
@pytest.mark.parametrize("uri", [LOCAL, ATLAS])
def test_invalid_value_fails_closed(monkeypatch, uri, value):
    settings = make(monkeypatch, uri, read_only=value)
    assert settings.PUBLIC_READ_ONLY is True
    assert settings.PUBLIC_READ_ONLY_SOURCE == "invalid value: read-only"


@pytest.mark.parametrize("value,expected", [("true", True), ("TRUE", True), ("1", True), ("false", False), ("0", False)])
def test_explicit_value_is_honoured(monkeypatch, value, expected):
    settings = make(monkeypatch, ATLAS, read_only=value)
    assert settings.PUBLIC_READ_ONLY is expected
    assert settings.PUBLIC_READ_ONLY_SOURCE == "set explicitly"


def test_empty_value_counts_as_missing(monkeypatch):
    assert make(monkeypatch, ATLAS, read_only="").PUBLIC_READ_ONLY is True


def test_the_source_never_contains_the_database_address(monkeypatch):
    settings = make(monkeypatch, ATLAS)
    assert "secret" not in settings.PUBLIC_READ_ONLY_SOURCE and "example.net" not in settings.PUBLIC_READ_ONLY_SOURCE
