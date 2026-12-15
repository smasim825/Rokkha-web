"""
Station master data: who a station is, according to whom, and how sure we are. Pure functions, no database.

Principles
- One record per (source, source station). Two sources describing the same gauge stay two records, joined only by a LINK.
- A link starts as CANDIDATE (name or distance resemblance). It becomes VERIFIED only with documented evidence of an
  allowed type. Name similarity and proximity are never evidence.
- Nothing is invented: an unknown ID, coordinate, datum or danger level is None / absent, never a default.
- Coordinates carry their source and status (OFFICIAL / THIRD_PARTY_UNVERIFIED / MISSING).
"""

import hashlib
import re
from datetime import date, datetime, timezone

STATUSES = {"UNVERIFIED", "CANDIDATE", "VERIFIED", "REJECTED", "CONFLICT"}
COORDINATE_STATUS = {"OFFICIAL", "THIRD_PARTY_UNVERIFIED", "MISSING"}
RECORD_CLASSES = {"physical_gauge", "third_party_unverified"}

# What can prove two records are the same gauge, or that a coordinate belongs to a gauge.
ALLOWED_EVIDENCE = {
    "official_document_lists_both_ids",       # one official document that names both source IDs for the same site
    "official_document_with_id_and_coordinates",  # official document giving the official ID together with coordinates
    "agency_written_confirmation",            # letter or email from the owning agency
    "official_station_registry_entry",        # entry in an official registry that carries both identifiers
}
FORBIDDEN_AS_EVIDENCE = {"name_similarity", "name_equality", "proximity", "same_river", "same_district", "model_output"}


class EvidenceError(ValueError):
    pass


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (text or "").strip().lower()).strip("-")


def source_uid(source: str, source_station_id: str | None, name: str, discriminator: str = "") -> str:
    """Stable identity of a source record. Uses the source's own ID when it has one, else the published name."""
    base = source_station_id or f"name:{slug(name)}"
    return f"{source}|{base}" + (f"|{discriminator}" if discriminator else "")


def station_record(*, source: str, name: str, record_class: str, source_station_id: str | None = None, official_station_id: str | None = None,
                   alt_names=(), river: str | None = None, district: str | None = None, upazila: str | None = None,
                   lat: float | None = None, lon: float | None = None, coordinate_source: str | None = None,
                   coordinate_status: str | None = None, gauge_datum: str | None = None, danger_levels=(), observation_source: str | None = None,
                   source_file: str | None = None, source_sha256: str | None = None, source_row: int | None = None, discriminator: str = "",
                   extra: dict | None = None) -> dict:
    if record_class not in RECORD_CLASSES:
        raise ValueError(f"record_class must be one of {sorted(RECORD_CLASSES)}")
    if (lat is None) != (lon is None):
        raise ValueError("latitude and longitude come together")
    if lat is not None:
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError("coordinate out of range")
        if coordinate_source is None or coordinate_status not in COORDINATE_STATUS - {"MISSING"}:
            raise ValueError("a coordinate needs its source and a status other than MISSING")
    else:
        coordinate_status, coordinate_source = "MISSING", None
    record = {
        "_id": source_uid(source, source_station_id, name, discriminator), "record_class": record_class, "source": source,
        "source_station_id": source_station_id,
        "official_station_id": official_station_id,                      # only when the source is the issuing agency
        "name_as_published": name, "alt_names": list(alt_names), "river_as_published": river, "district": district, "upazila": upazila,
        "lat": lat, "lon": lon, "coordinate_source": coordinate_source, "coordinate_status": coordinate_status,
        "gauge_datum": gauge_datum,                                      # text as published, e.g. a remark; never converted silently
        "danger_levels": [dict(d) for d in danger_levels],
        "observation_source": observation_source,
        "verification_status": "UNVERIFIED", "verification_evidence": [], "last_verified_date": None,
        "provenance": {"file": source_file, "sha256": source_sha256, "row": source_row},
        "quality_flags": [],
    }
    if extra:
        record.update(extra)
    return record


def danger_level(value_m: float | None, unit: str, source: str, source_date: str, effective_from: str | None = None, effective_to: str | None = None) -> dict:
    """A danger level with the period it is known to apply to. Unknown periods stay None, never 'forever'."""
    if unit != "mMSL":
        raise ValueError("danger levels are stored in mMSL")
    return {"value": value_m, "unit": unit, "source": source, "source_date": source_date,
            "effective_from": effective_from, "effective_to": effective_to}


def candidate_link(a: dict, b: dict, basis: str, note: str | None = None) -> dict:
    """A possible 'same gauge' relation. Always CANDIDATE. Direction is irrelevant, so the id is order independent."""
    if basis in ALLOWED_EVIDENCE:
        raise ValueError("a candidate is made from resemblance; evidence is attached with verify_link")
    ids = sorted([a["_id"], b["_id"]])
    return {"_id": f"link|{ids[0]}|{ids[1]}", "a": ids[0], "b": ids[1], "basis": basis, "status": "CANDIDATE", "evidence": [],
            "last_verified_date": None, "note": note}


def verify_link(link: dict, evidence: list[dict], verified_by: str, on: date | str) -> dict:
    """
    Promote a candidate. Needs at least one evidence item of an allowed type, each with a document name, a retrieval
    date and a checksum of the document. Returns a NEW record; the candidate is not edited.
    """
    if not evidence:
        raise EvidenceError("no evidence given")
    for e in evidence:
        kind = e.get("type")
        if kind in FORBIDDEN_AS_EVIDENCE:
            raise EvidenceError(f"{kind} is a candidate signal, not evidence")
        if kind not in ALLOWED_EVIDENCE:
            raise EvidenceError(f"unknown evidence type {kind!r}")
        for field in ("document", "retrieved_at", "document_sha256"):
            if not e.get(field):
                raise EvidenceError(f"evidence needs {field}")
        if not re.fullmatch(r"[0-9a-f]{64}", e["document_sha256"]):
            raise EvidenceError("document_sha256 must be a sha256 hex digest")
    if not verified_by:
        raise EvidenceError("verified_by is required")
    return {**link, "status": "VERIFIED", "evidence": [dict(e) for e in evidence], "verified_by": verified_by,
            "last_verified_date": str(on), "supersedes_status": link["status"]}


def reject_link(link: dict, reason: str, verified_by: str, on: date | str) -> dict:
    if not reason:
        raise EvidenceError("a rejection needs a reason")
    return {**link, "status": "REJECTED", "reason": reason, "verified_by": verified_by, "last_verified_date": str(on), "supersedes_status": link["status"]}


def apply_coordinate_evidence(record: dict, lat: float, lon: float, evidence: dict) -> dict:
    """Give a station an OFFICIAL coordinate, but only from an official document that also states the official ID."""
    if evidence.get("type") != "official_document_with_id_and_coordinates":
        raise EvidenceError("official coordinates need an official document that states the ID and the coordinates")
    if evidence.get("official_station_id") != record.get("official_station_id") or not record.get("official_station_id"):
        raise EvidenceError("the document's station ID does not match the record's official ID")
    if not evidence.get("document_sha256") or not evidence.get("document"):
        raise EvidenceError("evidence needs the document and its checksum")
    out = dict(record)
    out.update(lat=lat, lon=lon, coordinate_source=evidence["document"], coordinate_status="OFFICIAL", verification_evidence=record["verification_evidence"] + [dict(evidence)])
    return out


def find_conflicts(records: list[dict]) -> list[dict]:
    """Identity problems inside one list: repeated IDs (with their differing fields) and repeated names under different IDs."""
    out = []
    by_id = {}
    for r in records:
        if r["source_station_id"]:
            by_id.setdefault((r["source"], r["source_station_id"]), []).append(r)
    for (source, sid), group in by_id.items():
        if len(group) > 1:
            fields = sorted(k for k in ("name_as_published", "river_as_published", "district", "gauge_datum") if len({str(g[k]) for g in group}) > 1)
            out.append({"code": "SOURCE_ID_REPEATED", "source": source, "source_station_id": sid, "records": len(group), "fields_that_differ": fields})
    by_name = {}
    for r in records:
        by_name.setdefault((r["source"], slug(r["name_as_published"])), set()).add(r["source_station_id"])
    for (source, name), ids in by_name.items():
        if len(ids) > 1:
            out.append({"code": "NAME_UNDER_SEVERAL_IDS", "source": source, "name": name, "ids": sorted(i for i in ids if i)})
    return out


def exact_name_candidates(left: list[dict], right: list[dict]) -> list[dict]:
    """Candidate links between two lists by case-insensitive trimmed name equality. Ambiguity is flagged, never resolved."""
    index = {}
    for r in right:
        index.setdefault(r["name_as_published"].strip().lower(), []).append(r)
    links = []
    for a in left:
        matches = index.get(a["name_as_published"].strip().lower(), [])
        distinct = {m["source_station_id"] for m in matches}
        for m in matches:
            links.append(candidate_link(a, m, "name_equality", "AMBIGUOUS: several IDs share this name" if len(distinct) > 1 else None))
    return links


def checksum(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()
