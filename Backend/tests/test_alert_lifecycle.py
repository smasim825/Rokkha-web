"""Alert lifecycle: season eligibility, expiry, change audit trail, provenance, and the model review endpoint."""
import json
from datetime import date, datetime, timezone

import pytest

from app.modules.alerts import history, policy
from app.modules.prediction import repository
from tests.test_api_rescue import database


def pred(pcode="BD6090", level="watch", target="2024-07-10", probability=0.3, **extra):
    return {"pcode": pcode, "name": "Sunamganj", "target_date": target, "alert_level": level, "probability": probability,
            "status": "predicted", "model_version": "v1", **extra}


NOW = datetime(2024, 7, 10, 3, 0, tzinfo=timezone.utc)  # 09:00 in Dhaka


def test_only_april_to_november_is_the_tested_season():
    assert [m for m in range(1, 13) if policy.in_validated_season(date(2024, m, 1))] == [4, 5, 6, 7, 8, 9, 10, 11]


def test_an_in_season_alert_for_today_is_active_and_lasts_the_dhaka_day():
    result = policy.evaluate(pred(), NOW)
    assert result["status"] == "active" and result["publishable"] and result["reasons"] == []
    assert result["valid_from"].isoformat() == "2024-07-09T18:00:00+00:00"   # midnight in Dhaka
    assert result["valid_until"].isoformat() == "2024-07-10T18:00:00+00:00"


def test_an_alert_outside_the_tested_season_is_withheld_not_hidden():
    result = policy.evaluate(pred(target="2026-12-20"), datetime(2026, 12, 20, 3, tzinfo=timezone.utc))
    assert result["status"] == "withheld" and not result["publishable"] and result["reasons"] == ["outside_tested_season"]


def test_an_alert_for_a_finished_day_is_expired():
    result = policy.evaluate(pred(), datetime(2024, 7, 11, 3, tzinfo=timezone.utc))
    assert result["status"] == "expired" and "expired" in result["reasons"] and not result["publishable"]


def test_a_missing_prediction_is_never_publishable():
    assert "no_prediction" in policy.evaluate(pred(probability=None, level=None), NOW)["reasons"]
    assert "no_prediction" in policy.evaluate(pred(status="inputs_missing"), NOW)["reasons"]


def test_many_gfs_filled_days_are_a_caveat_not_a_block():
    result = policy.evaluate(pred(recent_rain_days=9), NOW)
    assert result["publishable"] and result["caveats"] == ["recent_rain_from_gfs_analysis"]


@pytest.mark.parametrize("before,after,kind", [
    (None, "watch", "created"), (None, "alert", "created"), ("watch", "alert", "escalated"),
    ("alert", "watch", "de_escalated"), ("watch", None, "resolved"), ("alert", None, "resolved"),
    ("watch", "watch", None), (None, None, None), ("none", "watch", "created"), ("alert", "none", "resolved"), ("none", None, None),
])
def test_change_kinds(before, after, kind):
    assert policy.change_kind(before, after) == kind


def test_events_record_only_real_changes():
    before = [pred("BD1", "watch"), pred("BD2", "alert"), pred("BD3", None), pred("BD4", "watch")]
    after = [pred("BD1", "alert"), pred("BD2", "alert"), pred("BD3", "watch"), pred("BD4", None)]
    events = history.events_between(before, after, NOW)
    assert {e["pcode"]: e["change"] for e in events} == {"BD1": "escalated", "BD3": "created", "BD4": "resolved"}
    assert history.events_between(after, after, NOW) == []     # issuing the same result twice adds nothing


def test_events_are_stored_and_read_back_in_order(client):
    client.portal.call(history.record, [pred("BD1", "watch")], [pred("BD1", "alert")], NOW)
    client.portal.call(history.record, [pred("BD1", "alert")], [pred("BD1", "alert")], NOW)
    body = client.get("/api/v1/alerts/history", params={"target_date": "2024-07-10"}).json()
    assert body["count"] == 1 and body["events"][0]["change"] == "escalated"
    assert body["events"][0]["from_level"] == "watch" and body["events"][0]["to_level"] == "alert"


def test_the_review_endpoint_reports_whether_it_still_applies_to_the_model(client, monkeypatch, tmp_path):
    body = client.get("/api/v1/predictions/model/review")
    assert body.status_code == 200
    review = body.json()
    assert review["applies_to_current_model"] is True
    assert review["validated_months"] == [4, 5, 6, 7, 8, 9, 10, 11]
    assert review["threshold_audit"]["watch_threshold"] == 0.1818

    other = tmp_path / "other.json"
    other.write_bytes(b"a different model")
    monkeypatch.setattr(repository, "MODEL_FILE", other)
    changed = client.get("/api/v1/predictions/model/review").json()
    assert changed["applies_to_current_model"] is False


def test_the_day_facts_tell_no_alerts_apart_from_nothing_to_say():
    winter = policy.evaluate_day(date(2026, 12, 10), datetime(2026, 12, 10, 3, tzinfo=timezone.utc))
    assert winter["in_tested_season"] is False and winter["reasons"] == ["outside_tested_season"] and winter["expired"] is False
    past = policy.evaluate_day(date(2024, 8, 21), datetime(2026, 12, 10, tzinfo=timezone.utc))
    assert past["in_tested_season"] and past["expired"] and past["reasons"] == ["expired"]


def test_review_reports_the_river_input_experiment_without_promoting_it(client):
    river = client.get("/api/v1/predictions/model/review").json()["river_inputs"]
    assert river["applies_to_current_model"] is True
    assert sum(river["link_classes"].values()) == 64
    names = [c["name"] for c in river["candidates"]]
    assert any(n.startswith("A.") for n in names) and any("not_local" in n for n in names)
    assert river["decision"].startswith("No promotion")


def test_review_shows_the_m03_candidate_as_experimental_and_never_promoted(client):
    exp = client.get("/api/v1/predictions/model/review").json()["experimental_candidate"]
    assert exp["status"] == "experimental"
    assert exp["applies_to_current_model"] is True
    assert exp["production_model_sha256"].startswith("dc6e76c9db88e0dd")
    assert set(exp["removed_features"]) == {"last_flooded_share", "days_since_last_observation", "max_flooded_share_14d"}
    assert not set(exp["candidate"]["features"]) & set(exp["removed_features"])
    assert exp["qualifies"] is False and exp["decision"].startswith("Candidate does not meet")
    assert set(exp["criteria"]) == {"1_skill", "2_probability_quality", "3_operating_cost", "4_spatial"}
    for period in ("validation_2022", "test_2023_2024", "check_2025"):
        models = exp["periods"][period]["models"]
        assert len(models) == 5
        assert models["A production (delivered)"]["watch_cutoff"] == 0.1818   # production threshold untouched
    assert exp["matched_false_alarm_check"]["status"].startswith("post-hoc")
    # The serving model itself is unchanged by the experiment.
    assert client.get("/api/v1/predictions/model/review").json()["threshold_audit"]["watch_threshold"] == 0.1818


def test_review_shows_the_m04_lead_time_study_as_research_only(client):
    study = client.get("/api/v1/predictions/model/review").json()["lead_time_research"]
    assert study["status"] == "experimental" and study["applies_to_current_model"] is True
    assert study["primary_lead_days"] == 3 and sorted(study["leads"], key=int) == ["1", "3", "5", "7"]
    assert study["qualifies"] is False and "Production is unchanged" in study["decision"]
    for lead in study["leads"].values():
        assert set(lead["criteria"]) == {"1_skill", "2_probability_quality", "3_operating_cost", "4_spatial"}
        for period in lead["periods"].values():
            assert len(period["models"]) == 5
            assert period["new_since_issue"] + period["visible_at_issue"] == period["floods"]


def test_review_shows_the_m05_forecast_rain_study_as_research_only(client):
    review = client.get("/api/v1/predictions/model/review").json()
    study = review["forecast_rain_research"]
    assert study["status"] == "research" and study["applies_to_current_model"] is True
    assert study["outcome"] in {"A", "B", "C", "D"} and study["primary_lead_days"] == 3
    assert study["archive"]["initialisation_time_available"] is False and study["archive"]["operational_backtest_possible"] is False
    assert sorted(study["leads"], key=int) == ["1", "3", "5"] and "previous_day8" in study["lead_7"]
    assert set(study["criteria"]) == {"1_skill", "2_probability_quality", "3_operating_cost", "4_replication"}
    assert study["limitations"] and "EXPLORATORY" in study["classification"]
    for lead in study["leads"].values():
        for side in (lead["test_2025"], lead["test_2024"]):
            assert set(side["models"]) == {"L", "A", "D", "B0", "B1", "C_fc", "ceiling_not_a_forecast"}
            assert side["new_since_issue"] <= side["floods"]
    # the study never claims success for a candidate that failed its criteria, and never touches the production model
    if study["outcome"] != "A":
        assert not all(study["criteria"].values())
    assert review["model_version"] == "xgb-2026-11-11-60d30b1a"


def test_alerts_are_ordered_by_level_then_chance_then_name(monkeypatch):
    """Synthetic predictions (not real districts): equal chances must keep one stable order, and a danger always precedes a get-ready."""
    import asyncio
    from app.modules.alerts import service

    def p(pcode, name, level, prob):
        return {"pcode": pcode, "name": name, "division": "D", "target_date": "2024-08-22", "alert_level": level, "probability": prob,
                "issued_at": "2024-08-21T00:00:00Z", "model_version": "m", "status": "predicted", "recent_rain_days": 0}

    stored = {"target_date": "2024-08-22", "model_version": "m", "issued_at": "2024-08-21T00:00:00Z", "count_predicted": 5, "alert_thresholds": {},
              "predictions": [p("2", "Zeta", "watch", 0.30), p("3", "Beta", "alert", 0.40), p("4", "Alpha", "alert", 0.40), p("1", "Gamma", "watch", 0.30), p("5", "Quiet", "none", 0.01)]}

    async def fake_stored(_target):
        return stored

    async def fake_exposure(**_kw):
        return {"summary": {"total": {"assets": 0}, "with_observed_flooding": {}, "with_modelled_hazard_10yr": {}}, "assets": []}

    monkeypatch.setattr(service, "stored_predictions", fake_stored)
    monkeypatch.setattr(service, "exposure_report", fake_exposure)
    out = asyncio.run(service.alerts_for(date(2024, 8, 22), "watch"))
    assert [a["district"]["name"] for a in out["alerts"]] == ["Alpha", "Beta", "Gamma", "Zeta"]
