"""
The one definition of a flood level, used by every screen.

Three levels plus "no data". They match the model's own alert levels exactly:
  none  -> low        (never called "safe")
  watch -> get_ready
  alert -> danger
"""

LOW, GET_READY, DANGER, NO_DATA = "low", "get_ready", "danger", "no_data"
ORDER = [LOW, GET_READY, DANGER]  # least to most serious

BY_ALERT = {"none": LOW, "watch": GET_READY, "alert": DANGER}
TO_ALERT = {LOW: "none", GET_READY: "watch", DANGER: "alert"}

WORDS = {
    LOW: {"en": "Low risk", "bn": "কম ঝুঁকি"},
    GET_READY: {"en": "Get ready", "bn": "প্রস্তুত থাকুন"},
    DANGER: {"en": "Danger", "bn": "বিপদ"},
    NO_DATA: {"en": "No data", "bn": "তথ্য নেই"},
}


def from_probability(probability: float | None, thresholds: dict) -> str:

    if probability is None:
        return NO_DATA

    if probability >= thresholds["alert"]:
        return DANGER

    if probability >= thresholds["watch"]:
        return GET_READY

    return LOW


def from_prediction(prediction: dict) -> str:

    # A stored or simulated prediction row; anything without a level has no data.
    return BY_ALERT.get(prediction.get("alert_level") or "", NO_DATA)


def counts(rows: list[dict]) -> dict:

    out = {LOW: 0, GET_READY: 0, DANGER: 0, NO_DATA: 0}
    for row in rows:
        out[row["level"]] += 1

    return out
