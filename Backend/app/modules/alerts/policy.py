"""When a model-made alert may be shown, how long it lasts, and what counts as a change.

Pure functions, no I/O. These are Rokkha's own rules for its model output. They are not
official warning criteria and never replace FFWC or any government warning.
"""
from datetime import date, datetime, timedelta, timezone

# The model learned from satellite labels of April to November only (data/ml/training_table.csv).
# Outside those months its output is an extrapolation: with the calendar month alone changed to
# January the same weather scores about 70% higher on average (data/ml/experiments/experiments.json).
VALIDATED_MONTHS = tuple(range(4, 12))

DHAKA = timezone(timedelta(hours=6))

# Rain for the most recent days comes from the GFS analysis, not the ERA5 the model learned from.
MANY_GFS_RAIN_DAYS = 7

SOURCE = "Rokkha flood model (district-level estimate)"
RANK = {None: 0, "none": 0, "watch": 1, "alert": 2}   # predictions store "none" for a quiet district


def in_validated_season(target: date) -> bool:

    return target.month in VALIDATED_MONTHS


def validity(target: date) -> dict:
    """An alert is about one day: the whole target day, Bangladesh time."""

    start = datetime(target.year, target.month, target.day, tzinfo=DHAKA)

    return {"valid_from": start.astimezone(timezone.utc), "valid_until": (start + timedelta(days=1)).astimezone(timezone.utc)}


def evaluate(prediction: dict, now: datetime) -> dict:
    """Is this alert fit to publish, and what must the reader be told?

    publishable is False when the model's evidence is outside what it was tested on.
    The alert is still returned (nothing is hidden); the reasons say why it should not be shown as current."""

    target = date.fromisoformat(prediction["target_date"])
    window = validity(target)
    reasons, caveats = [], []

    if not in_validated_season(target):
        reasons.append("outside_tested_season")
    if now >= window["valid_until"]:
        reasons.append("expired")
    if prediction.get("probability") is None or prediction.get("status", "predicted") != "predicted":
        reasons.append("no_prediction")

    if (prediction.get("recent_rain_days") or 0) > MANY_GFS_RAIN_DAYS:
        caveats.append("recent_rain_from_gfs_analysis")

    return {
        "status": "expired" if "expired" in reasons else "withheld" if reasons else "active",
        "publishable": not reasons,
        "reasons": reasons,
        "caveats": caveats,
        "valid_from": window["valid_from"],
        "valid_until": window["valid_until"],
    }


def evaluate_day(target: date, now: datetime) -> dict:
    """The day-level part of evaluate(): can anything be published for this day at all?"""

    window = validity(target)
    reasons = (["outside_tested_season"] if not in_validated_season(target) else []) + (["expired"] if now >= window["valid_until"] else [])

    return {"in_tested_season": in_validated_season(target), "expired": "expired" in reasons, "reasons": reasons, **window}


def change_kind(before: str | None, after: str | None) -> str | None:
    """What a re-issued prediction did to one district's level, or None when nothing changed."""

    before_rank, after_rank = RANK.get(before, 0), RANK.get(after, 0)
    if before_rank == after_rank:
        return None
    if after_rank == 0:
        return "resolved"
    if before_rank == 0:
        return "created"
    return "escalated" if after_rank > before_rank else "de_escalated"
