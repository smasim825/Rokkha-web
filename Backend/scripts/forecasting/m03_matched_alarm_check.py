"""
Milestone 03, POST-HOC check (written after m03_no_persistence.py had run; not part of the declared protocol, so it
cannot promote anything). The declared secondary hypothesis H2 compares onset recall at each model's own Watch line.
The candidate's 2022 Watch line is low (0.05) and flags about six times as many non-flood days as production, so that
comparison partly measures "flags more". This script asks the fairer question:

  If the candidate may raise no more false alarms than production does (same false-alarm rate on 2022 non-flood days),
  how many onset floods does it catch, and what would "production OR candidate" add?

The candidate's cut-off is fixed on 2022 only and applied unchanged to 2023-24 and 2025. Nothing is tuned on those years.
Reads the saved candidate (data/ml/experiments/m03_candidate) and the production model; writes
data/ml/experiments/m03_matched_alarm_check.json. Read-only otherwise.

Usage (Backend folder):  python scripts/forecasting/m03_matched_alarm_check.py
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import xgboost

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import m03_no_persistence as R  # noqa: E402  (loads train_flood_model and m03_features)

F, train = R.F, R.train
OUT = R.EXP / "m03_matched_alarm_check.json"


def main():
    meta_b = json.loads((R.CAND_DIR / "meta.json").read_text())
    model_b = R.CAND_DIR / "model.json"
    assert hashlib.sha256(model_b.read_bytes()).hexdigest() == meta_b["model_file_sha256"], "candidate file changed"
    prod_file = R.MODEL_DIR / "flood_model.json"
    prod_sha = hashlib.sha256(prod_file.read_bytes()).hexdigest()
    assert prod_sha.startswith("dc6e76c9db88e0dd"), "production model changed: stop"
    meta_a = json.loads((R.MODEL_DIR / "flood_model.meta.json").read_text())

    rows = F.read_rows()
    daily, _ = F.load_daily_rain()
    F.build(rows, daily)
    y = np.array([int(r["label"]) for r in rows])

    a = xgboost.Booster()
    a.load_model(str(prod_file))
    a_cal = train.calibrate(a.predict(R.dm(R.arrays(rows, F.PRODUCTION), F.PRODUCTION)), meta_a["calibration"])
    b = xgboost.Booster()
    b.load_model(str(model_b))
    names = meta_b["features"]
    b_raw = b.predict(R.dm(R.arrays(rows, names), names))   # ranking only: isotonic calibration is monotone

    watch_a = meta_a["alert_thresholds"]["watch"]
    v = R.mask(rows, (2022,))
    far_a_2022 = float((a_cal[v & (y == 0)] >= watch_a).mean())
    cut_b = float(np.quantile(b_raw[v & (y == 0)], 1 - far_a_2022))

    kinds = np.array([k or "" for k in R.onset_kind(rows)])
    flag = {"A production at its Watch line": a_cal >= watch_a,
            "B candidate at production's 2022 false-alarm rate": b_raw >= cut_b}
    flag["A or B (B as an extra onset signal)"] = flag["A production at its Watch line"] | flag["B candidate at production's 2022 false-alarm rate"]

    periods = {}
    for pname, years in R.PERIODS.items():
        pm = R.mask(rows, years)
        per = {"floods": int(y[pm].sum()), "onset_floods": int((pm & (kinds == "onset")).sum()), "non_flood_rows": int((pm & (y == 0)).sum()), "rules": {}}
        for rule, f in flag.items():
            def rec(m):
                n = int(m.sum())
                return {"floods": n, "caught": int(f[m].sum()), "recall": round(float(f[m].mean()), 3) if n else None}
            per["rules"][rule] = {
                "all_floods": rec(pm & (y == 1)),
                "onset_floods": rec(pm & (kinds == "onset")),
                "continuing_floods": rec(pm & (kinds == "continuing")),
                "false_alarms": int(f[pm & (y == 0)].sum()),
                "false_alarm_rate": round(float(f[pm & (y == 0)].mean()), 4),
            }
        periods[pname] = per

    out = {
        "status": "post-hoc check, not part of the declared protocol; cannot promote anything",
        "production_model_sha256": prod_sha,
        "candidate_sha256": meta_b["model_file_sha256"],
        "rule": "candidate cut-off chosen on 2022 so its false-alarm rate on 2022 non-flood rows equals production's at Watch; applied unchanged to later years",
        "production_false_alarm_rate_2022": round(far_a_2022, 4),
        "candidate_raw_cutoff": round(cut_b, 5),
        "periods": periods,
    }
    OUT.write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps(out, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
