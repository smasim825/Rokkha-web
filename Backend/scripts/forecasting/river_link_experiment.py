"""ISOLATED experiment: what if river inputs are only used where the district's river link is credible?

The delivered model feeds every district the discharge of its *nearest of nine GloFAS cells* (4 river features, about 12% of
its importance). Many of those links are not credible (data/ml/river_link_credibility.json). This tests, with the same
protocol as scripts/forecasting/experiments.py (fit 2016-2021, choose and calibrate on 2022 only, report 2023-24 and 2025):

  A  production recipe, retrained                      (reference)
  I  river inputs hidden (missing) where the link is not_local
  J  river inputs hidden unless the link is verified_local or verified_catchment
  D  no river inputs at all                           (reference: is the river signal worth anything?)

"Hidden" = set to missing; XGBoost treats it natively. Nothing is promoted: the delivered model, thresholds and any database
are untouched, and a candidate needs a clear win on the 2022 validation year before it could even be proposed.
Writes data/ml/experiments/river_link_candidates.json.   Run: python scripts/forecasting/river_link_experiment.py
"""
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))
spec = importlib.util.spec_from_file_location("experiments", BACKEND / "scripts" / "forecasting" / "experiments.py")
E = importlib.util.module_from_spec(spec)
sys.modules["experiments"] = E
spec.loader.exec_module(E)
T, FEATURE_NAMES, META = E.T, E.FEATURE_NAMES, E.META

RIVER = [n for n in FEATURE_NAMES if n.startswith("river_")]
cls = {d["pcode"]: d["class"] for d in json.loads((BACKEND / "data/ml/river_link_credibility.json").read_text())["districts"]}


def hide(X, pcodes, hidden_classes):
    X = X.copy()
    rows = np.array([cls.get(p) in hidden_classes for p in pcodes])
    for name in RIVER:
        X[rows, FEATURE_NAMES.index(name)] = np.nan
    return X, int(rows.sum())


def main():
    main_t = T.load_table(T.TABLE)
    chk = T.load_table(BACKEND / "data" / "ml" / "check_table_2025.csv")
    tr, va, te = (main_t["split"] == s for s in ("train", "validation", "test"))
    X, y, Xc, yc = main_t["X"], main_t["y"], chk["X"], chk["y"]
    names = META["feature_names"]
    out = {"model_version": META["model_version"],
           "model_file_sha256": hashlib.sha256((BACKEND / "data/models/flood_model.json").read_bytes()).hexdigest(),
           "river_link_assessment_sha256": hashlib.sha256((BACKEND / "data/ml/river_link_credibility.json").read_bytes()).hexdigest()[:16],
           "protocol": "fit 2016-2021; choose and calibrate on 2022 only; report 2023-2024 and 2025",
           "river_features": RIVER, "candidates": {}}

    def run(label, note, Xtr, Xva, Xte, Xchk, feature_names, hidden=None):
        predict = E.xgb_fit(Xtr[tr], y[tr], Xva[va], y[va], feature_names)
        raw_v = predict(Xva[va])
        curve = T.calibration_curve(y[va], raw_v)
        cal = lambda raw: T.calibrate(raw, curve)
        thr = T.choose_thresholds(y[va], cal(raw_v))
        entry = {"note": note, "rows_with_hidden_river_inputs": hidden, "validation_2022": T.scores(y[va], cal(raw_v)),
                 "test_2023_2024": E.summarise(y[te], cal(predict(Xte[te])), thr), "check_2025": E.summarise(yc, cal(predict(Xchk)), thr)}
        out["candidates"][label] = entry
        print(f"{label:44} val {entry['validation_2022']['pr_auc']}  test PR {entry['test_2023_2024']['pr_auc']} Brier {entry['test_2023_2024']['brier']} | 2025 PR {entry['check_2025']['pr_auc']}  hidden rows {hidden}")

    run("A. production recipe, retrained", "reference", X, X, X, Xc, names)
    for label, hidden_classes, note in [
        ("I. hide river inputs where link is not_local", {"not_local"}, "links classified not_local"),
        ("J. hide unless verified_local/verified_catchment", {"not_local", "nearby_unverified", "unavailable"}, "links classified not_local, nearby_unverified or unavailable"),
    ]:
        Xh, n = hide(X, main_t["pcode"], hidden_classes)
        Xch, nc = hide(Xc, chk["pcode"], hidden_classes)
        run(label, note, Xh, Xh, Xh, Xch, names, n)
    no_river = [n for n in names if not n.startswith("river_")]
    run("D. no river inputs at all", "reference", X, X, X, Xc, no_river)

    v = {k: e["validation_2022"]["pr_auc"] for k, e in out["candidates"].items()}
    best = max(v, key=v.get)
    out["decision"] = ("No promotion. " + (f"'{best}' has the highest 2022 validation PR-AUC ({v[best]}) but it is not promoted: this experiment "
                       "changes what the production model would see, so any adoption needs a retrain, the full evaluation and your approval."
                       if not best.startswith("A.") else "Nothing beat the retrained production recipe on the 2022 validation year."))
    (BACKEND / "data/ml/experiments/river_link_candidates.json").write_text(json.dumps(out, indent=1))
    print(out["decision"])


if __name__ == "__main__":
    main()
