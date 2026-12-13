"""
The simulated monsoon week: district chance and level per day, rain, river flow and satellite passes.

Ported from the map's old in-browser builder (FloodMapExplorer.buildScenario and the demo* helpers),
so the map, Home, Warnings, the district report and the rescue panel all read one picture.
Everything is a pure function of the scenario's "today": same day in, same numbers out.
"""

from datetime import date, timedelta
from functools import cmp_to_key, lru_cache
from math import exp, floor

from app.modules.scenario import data, levels

OFFSETS = [-2, -1, 0, 1, 2, 3, 4, 5]  # two past days, today, five forecast days
# District counts per day [normal, watch, warning, severe] over the 56 covered districts (-3 is a hidden lead-in).
# Warning and severe are both "danger"; two tiers keep the chance spread wide so the map can blend colours.
QUOTAS = {-3: [50, 5, 1, 0], -2: [48, 6, 2, 0], -1: [43, 9, 4, 0], 0: [38, 11, 6, 1], 1: [32, 13, 8, 3],
          2: [27, 13, 10, 6], 3: [22, 13, 12, 9], 4: [20, 12, 13, 11], 5: [28, 14, 9, 5]}
# Chance band of each tier; it sits inside the model's own cut-offs (watch 0.18, alert 0.375).
BANDS = [(0.03, 0.17), (0.19, 0.36), (0.38, 0.64), (0.66, 0.95)]
NORTH_EAST = {"BD6090", "BD6091", "BD4572", "BD3048", "BD6036", "BD6058"}
# Per covered district: [day the wave peaks there, strength 0-1, how slowly it drains (days)].
WAVE = {
    # North-east haors: rain first, peak early, drain by day +5.
    "BD6090": (1.5, 1.0, 2.9), "BD6091": (1.0, 0.95, 2.9), "BD4572": (2.0, 0.96, 2.8), "BD3048": (2.5, 0.93, 2.8),
    "BD6036": (2.0, 0.86, 2.7), "BD6058": (1.5, 0.8, 2.7),
    # Meghna down to the estuary.
    "BD2012": (3.5, 0.86, 2.6), "BD3068": (3.5, 0.76, 2.6), "BD3067": (4.5, 0.6, 3), "BD3059": (4.5, 0.78, 3.5),
    "BD2013": (4.5, 0.9, 4), "BD2051": (5, 0.76, 4), "BD1009": (5, 0.82, 4), "BD2075": (5, 0.56, 4),
    "BD2019": (4, 0.62, 3), "BD2030": (4, 0.46, 3), "BD3026": (4.5, 0.55, 3), "BD3086": (4.5, 0.86, 4),
    "BD1006": (5, 0.72, 4), "BD1078": (5.5, 0.58, 4), "BD1004": (5.5, 0.46, 4), "BD1042": (5.5, 0.5, 4),
    "BD1079": (5.5, 0.46, 4), "BD3054": (5, 0.72, 4), "BD3035": (5, 0.56, 4),
    # Jamuna (Brahmaputra) and its north-western tributaries.
    "BD5549": (2.5, 0.86, 2.4), "BD5532": (3, 0.86, 2.6), "BD4539": (2.5, 0.9, 2.6), "BD4589": (2, 0.8, 2.2),
    "BD4561": (2.5, 0.7, 2.4), "BD5088": (3.5, 0.9, 3), "BD5010": (3.5, 0.64, 2.6), "BD3093": (4, 0.76, 3),
    "BD3056": (4, 0.8, 3.2), "BD5552": (3, 0.55, 2.4), "BD5585": (3.5, 0.4, 2.4), "BD5573": (3, 0.35, 2.4),
    # Padma.
    "BD3082": (4.5, 0.76, 3.5), "BD3029": (4.5, 0.8, 3.5), "BD5076": (4, 0.55, 3), "BD4050": (4, 0.4, 3),
    "BD5069": (4.5, 0.3, 3), "BD5081": (4.5, 0.25, 3), "BD5070": (4.5, 0.25, 3),
    # Away from the big rivers: little change.
    "BD5527": (3, 0.25, 2), "BD5577": (3, 0.2, 2), "BD5594": (3, 0.2, 2), "BD5038": (3.5, 0.25, 2.4),
    "BD5064": (4, 0.3, 2.4), "BD4018": (4, 0.15, 2), "BD4041": (4.5, 0.2, 2), "BD4044": (4, 0.15, 2),
    "BD4055": (4.5, 0.25, 2.4), "BD4057": (4, 0.1, 2), "BD4065": (5, 0.3, 3), "BD4087": (5, 0.25, 3),
}
UNCOVERED_WAVE = (3, 0.15, 2)
RADAR_BLIND = {"BD2003", "BD2046", "BD2084"}  # hill districts the radar cannot map


def js_round(value: float) -> int:

    return floor(value + 0.5)


def round1(value: float) -> float:

    return js_round(value * 10) / 10


def seeded(key: str) -> float:

    """Seeded number in [0, 1): FNV-1a of the key, then one mulberry32 step (same as the frontend's)."""

    h = 2166136261
    raw = key.encode("utf-16-le")
    for i in range(0, len(raw), 2):  # UTF-16 code units, like JavaScript's charCodeAt
        h ^= raw[i] | (raw[i + 1] << 8)
        h = (h * 16777619) & 0xFFFFFFFF

    def imul(a: int, b: int) -> int:
        return (a * b) & 0xFFFFFFFF

    t = (h + 0x6D2B79F5) & 0xFFFFFFFF
    t = imul(t ^ (t >> 15), t | 1)
    t ^= (t + imul(t ^ (t >> 7), t | 61)) & 0xFFFFFFFF
    return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296


def shift(day: date, n: int) -> date:

    return day + timedelta(days=n)


def wave(pcode: str) -> tuple[float, float, float]:

    return WAVE.get(pcode, UNCOVERED_WAVE)


def bump(x: float, fall: float) -> float:

    # Rises over ~2.4 days, drains over `fall` days.
    return exp(-((x / (2.4 if x < 0 else fall)) ** 2))


def wave_score(pcode: str, offset: int) -> float:

    peak, strength, fall = wave(pcode)

    return strength * bump(offset - peak, fall) + 0.03 * seeded(f"{pcode}|tie")


class World:

    """The simulated week around `today`."""

    def __init__(self, today: date):

        self.today = today
        self.covered = [d["pcode"] for d in data.districts() if d["pcode"] in data.supported()]
        self.tiers = self._tiers()
        self.days = {shift(today, o): self._day(o) for o in [-3] + OFFSETS}

    @property
    def start(self) -> date:
        return shift(self.today, OFFSETS[0])

    @property
    def end(self) -> date:
        return shift(self.today, OFFSETS[-1])

    @property
    def issued_at(self) -> str:
        return f"{self.today.isoformat()}T06:00:00+06:00"

    # ---- inputs -----------------------------------------------------------------------------

    def rain(self, pcode: str, day: date) -> float:

        # Daily rain (mm): leads each district's flood peak by ~1.5 days; far heavier over the north-east.
        o = (day - self.today).days
        peak, strength, _ = wave(pcode)
        amp = strength * (150 if pcode in NORTH_EAST else 55)
        base = 1 + 6 * seeded(f"{pcode}|rainbase")
        day_s = day.isoformat()

        return round1((base + amp * exp(-(((o - (peak - 1.5)) / 1.6) ** 2))) * (0.75 + 0.5 * seeded(f"{pcode}|{day_s}|rain")))

    def river_ratio(self, pcode: str, day: date) -> float:

        # River flow against its usual: rises with the wave, a little ahead of the flooding it causes.
        o = (day - self.today).days
        peak, strength, fall = wave(pcode)

        return js_round((0.95 + 0.1 * seeded(f"{pcode}|{day.isoformat()}|river") + 1.9 * strength * bump(o - (peak - 0.5), fall)) * 100) / 100

    # ---- levels -----------------------------------------------------------------------------

    def _tiers(self) -> dict[int, dict[str, int]]:

        # Day by day: quotas filled by wave score; a district moves at most one tier a day.
        scale = len(self.covered) / 56
        out: dict[int, dict[str, int]] = {}

        for o in range(-3, 6):
            q = [js_round(n * scale) for n in QUOTAS[o]]
            q[0] = len(self.covered) - q[1] - q[2] - q[3]
            prev = out.get(o - 1)
            tiers: dict[str, int] = {}
            score = {p: wave_score(p, o) for p in self.covered}

            def by_score(a: str, b: str) -> float:
                return score[b] - score[a]

            if prev is None:
                for i, p in enumerate(sorted(self.covered, key=cmp_to_key(by_score))):
                    tiers[p] = 3 if i < q[3] else 2 if i < q[3] + q[2] else 1 if i < q[3] + q[2] + q[1] else 0
            else:
                left = list(self.covered)
                for lev in (3, 2, 1):
                    def order(a: str, b: str, lev=lev) -> float:
                        pa, pb = prev.get(a, 0), prev.get(b, 0)
                        forced = (1 if pb - 1 >= lev else 0) - (1 if pa - 1 >= lev else 0)  # would drop two tiers
                        allowed = (1 if pb >= lev - 1 else 0) - (1 if pa >= lev - 1 else 0)  # would jump two tiers
                        return forced or allowed or by_score(a, b)

                    chosen = sorted(left, key=cmp_to_key(order))[: q[lev]]
                    for p in chosen:
                        tiers[p] = lev
                    left = [p for p in left if p not in tiers]
                for p in left:
                    tiers[p] = 0

            out[o] = tiers

        return out

    def _day(self, o: int) -> dict:

        day = shift(self.today, o)
        day_s = day.isoformat()
        tiers = self.tiers[o]
        thresholds = data.thresholds()

        # Chance inside the tier's band: higher wave score, higher in the band; a little seeded jitter.
        prob: dict[str, float] = {}
        for tier in range(4):
            members = sorted((p for p in self.covered if tiers[p] == tier), key=lambda p: -wave_score(p, o))
            lo, hi = BANDS[tier]
            for i, p in enumerate(members):
                frac = 1 - i / (len(members) - 1) if len(members) > 1 else 0.5
                v = lo + (hi - lo) * (0.12 + 0.76 * frac) + (seeded(f"{p}|{day_s}|p") - 0.5) * 0.04
                prob[p] = js_round(min(hi, max(lo, v)) * 1000) / 1000

        issued = self.issued_at if o > 0 else f"{day_s}T06:00:00+06:00"
        through = shift(self.today if o > 0 else day, -1).isoformat()
        rows = []

        for d in data.districts():
            pcode = d["pcode"]
            base = {"pcode": pcode, "name": d["name"], "division": d["division"], "target_date": day_s, "issued_at": issued}

            if pcode not in data.supported():
                rows.append({**base, "status": "unsupported", "probability": None, "alert_level": None,
                             "level": levels.NO_DATA, "reason": "not covered by the model", "features": None,
                             "data_through": through})
                continue

            r1 = self.rain(pcode, shift(day, -1))
            r3 = r1 + self.rain(pcode, shift(day, -2)) + self.rain(pcode, shift(day, -3))
            r7 = r3 + sum(self.rain(pcode, shift(day, -k)) for k in range(4, 8))
            level = levels.from_probability(prob[pcode], thresholds)
            rows.append({**base, "status": "predicted", "probability": prob[pcode], "alert_level": levels.TO_ALERT[level],
                         "level": level, "reason": None, "data_through": through,
                         "features": {"rain_1d": round1(r1), "rain_3d": round1(r3), "rain_7d": round1(r7),
                                      "river_vs_30d_mean": self.river_ratio(pcode, shift(day, -1))}})

        return {"date": day_s, "offset": o, "predictions": rows, "counts": levels.counts(rows)}

    # ---- views ------------------------------------------------------------------------------

    def level_of(self, pcode: str, day: date) -> str:

        found = self.days.get(day)
        row = next((r for r in found["predictions"] if r["pcode"] == pcode), None) if found else None

        return row["level"] if row else levels.NO_DATA

    def satellite(self, day: date) -> list[dict]:

        """
        Radar passes every other day per district. Observations never come from the future: on a
        forecast day the latest pass is still the one seen on or before today, so the observed layer
        does not change while the forecast days are stepped through.
        """

        seen = min(day, self.today)
        epoch = (seen - date(1970, 1, 1)).days
        out = []

        for d in data.districts():
            pcode = d["pcode"]
            if pcode in RADAR_BLIND:
                out.append({"pcode": pcode, "observable": False, "observation": None, "days_ago": None})
                continue

            phase = int(seeded(f"{pcode}|pass") * 2)
            pass_day = shift(seen, -((epoch + phase) % 2))
            pass_s = pass_day.isoformat()
            tier = self.tiers.get((pass_day - self.today).days, {}).get(pcode, 0)
            r = seeded(f"{pcode}|{pass_s}|sat")
            share = [0.004 + 0.012 * r, 0.03 + 0.05 * r, 0.11 + 0.12 * r, 0.27 + 0.25 * r][tier] \
                if pcode in data.supported() else 0.003 + 0.01 * r
            out.append({
                "pcode": pcode, "observable": True, "days_ago": (day - pass_day).days,
                "observation": {"date": pass_s, "observed_share": 0.62 + 0.35 * seeded(f"{pcode}|{pass_s}|obs"),
                                "flooded_share": share, "flooded": share >= 0.1},
            })

        return out

    def rain_forecast(self, day: date) -> list[dict]:

        # Rain over the 72 hours from 06:00 of the chosen day.
        start, end = f"{day.isoformat()}T06:00:00+06:00", f"{shift(day, 3).isoformat()}T06:00:00+06:00"

        return [{"district_pcode": d["pcode"], "fetched_at": self.issued_at, "hours_covered": 72,
                 "window_start": start, "window_end": end,
                 "total_mm": round1(sum(self.rain(d["pcode"], shift(day, k)) for k in range(3)))}
                for d in data.districts()]

    def rivers(self) -> list[dict]:

        # 120 days of daily flow up to the window's end for each followed river site (positions are real).
        out = []
        for site in (s for s in data.sites() if s["kind"] == "river"):
            base = (site.get("verification", {}).get("mean_discharge_m3s") or 1000) * 0.55
            series = []
            for k in range(-120, 6):
                day = shift(self.today, k)
                ratio = 0.92 + 0.16 * seeded(f"{site['site_id']}|{day.isoformat()}|q") if k < -8 \
                    else self.river_ratio(site["district_pcode"], day)
                series.append({"date": day.isoformat(), "value": js_round(base * ratio), "forecast": day > self.today})
            out.append({"site_id": site["site_id"], "name": site["name"], "river": site.get("river"),
                        "district_pcode": site["district_pcode"], "lng": site["location"]["coordinates"][0],
                        "lat": site["location"]["coordinates"][1], "series": series})

        return out

    def facilities(self, pcode: str, day: date) -> dict:

        # Demo-only facility counts for a district, scaled by its simulated tier. Labelled as an estimate.
        total = 60 + js_round(160 * seeded(f"{pcode}|fac"))
        hazard = (data.history().get(pcode) or {}).get("hazard_share_100yr") or 0.2
        tier = self.tiers.get((day - self.today).days, {}).get(pcode)
        at_risk = 0 if tier is None else js_round(total * [0.02, 0.08, 0.2, 0.38][tier] * (0.8 + 0.4 * seeded(f"{pcode}|facr")))

        return {"total": total, "in_zone": js_round(total * min(0.95, hazard)), "at_risk": at_risk,
                "shelters": 3 + js_round(12 * seeded(f"{pcode}|shel"))}


@lru_cache(maxsize=4)
def world(today: date) -> World:

    return World(today)
