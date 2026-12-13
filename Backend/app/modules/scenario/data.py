"""Static inputs of the scenario, read once from the backend's own data folder."""

import json
from functools import lru_cache
from pathlib import Path

DATA = Path(__file__).resolve().parents[3] / "data"


def _read(*parts: str) -> dict:

    return json.loads((DATA.joinpath(*parts)).read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def districts() -> list[dict]:

    # Every district, sorted by name; spelling from the boundary file (e.g. "Netrakona").
    features = _read("boundaries", "bangladesh_districts.geojson")["features"]
    rows = [{"pcode": f["properties"]["pcode"], "name": f["properties"]["name"], "division": f["properties"]["parent_name"]}
            for f in features]

    return sorted(rows, key=lambda r: r["name"])


@lru_cache(maxsize=1)
def model_meta() -> dict:

    return _read("models", "flood_model.meta.json")


def thresholds() -> dict:

    meta = model_meta()["alert_thresholds"]

    return {"watch": meta["watch"], "alert": meta["alert"]}


@lru_cache(maxsize=1)
def supported() -> frozenset[str]:

    return frozenset(model_meta()["supported_pcodes"])


@lru_cache(maxsize=1)
def sites() -> list[dict]:

    return _read("ingestion", "sites.json")["sites"]


@lru_cache(maxsize=1)
def centres() -> dict[str, tuple[float, float]]:

    # One point per district (its rain site), used to place demo people and shelters.
    return {s["district_pcode"]: tuple(s["location"]["coordinates"]) for s in sites() if s["kind"] == "district"}


@lru_cache(maxsize=1)
def history() -> dict[str, dict]:

    return {d["pcode"]: d for d in _read("flood", "district_flood_history.json")["districts"]}
