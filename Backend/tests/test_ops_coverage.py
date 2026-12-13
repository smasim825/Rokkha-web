from datetime import datetime, timedelta, timezone

from app.modules.operations import coverage, geo

NOW = datetime(2026, 12, 7, 6, 0, tzinfo=timezone.utc)
SUNAM = (91.3995, 25.0682)
SYLHET = (91.8687, 24.8949)


def person(pt=SUNAM, **kw):
    base = {"id": "p", "lng": pt[0], "lat": pt[1], "people": 1, "needs": ["food_water"], "vulnerable": [],
            "serious_injury": False, "water_rising": False, "waited_min": 0, "demo": False}
    return {**base, **kw}


def team(tid, status="available", pt=SYLHET, target=SUNAM, caps=("boat", "food_water"), demo=False, eta_min=None, name=None):
    order = {"target": {"kind": "sos", "ref": "x", "lng": target[0], "lat": target[1], "label": "x"}} if status in ("on_site", "en_route") else None
    return {"id": tid, "name": name or tid, "status": status, "position": {"lng": pt[0], "lat": pt[1]}, "order": order,
            "capabilities": list(caps), "demo": demo, "eta_at": NOW + timedelta(minutes=eta_min) if eta_min is not None else None}


def one(people, teams, risk=None):
    (a,) = coverage.areas(people, teams, risk or {}, NOW)
    return a


def test_priority_matches_triage():
    assert coverage.priority(person(serious_injury=True)) == "critical"
    assert coverage.priority(person(vulnerable=["elderly"])) == "urgent"
    assert coverage.priority(person()) == "standard"


def test_need_weights_and_vulnerability_bonus():
    a = one([person(serious_injury=True), person(vulnerable=["children"])], [])
    assert a["need"] == 9.5


def test_risk_scales_need():
    a = geo.area_of(*SUNAM)
    assert one([person()], [], {a["district_pcode"]: 0.5})["need"] == 1.5


def test_area_with_waiting_people_and_no_team_is_red():
    a = one([person(people=18)], [])
    assert a["state"] == "red" and a["waiting"] == 18 and a["by_need"] == {"food_water": 18}


def test_three_teams_on_a_small_need_is_over_served():
    teams = [team(f"t{i}", "on_site") for i in range(3)]
    assert one([person()], teams)["state"] == "over"


def test_en_route_help_counts_less_than_on_site():
    # need 20 (4 standard? use 20 standard people records)
    people = [person() for _ in range(20)]
    on = one(people, [team("a", "on_site")])
    en = one(people, [team("a", "en_route", eta_min=60)])
    assert on["help"] == 1.0 and en["help"] == 0.3
    assert on["state"] == "amber" and en["state"] == "red"
    assert one(people, [team("a", "en_route", eta_min=120)])["help"] == 0.18


def test_demo_teams_never_cover_real_people():
    a = one([person()], [team("d", "on_site", demo=True)])
    assert a["state"] == "red" and a["teams_on_site"] == []


def test_team_that_cannot_help_is_not_counted():
    a = one([person(needs=["medical"])], [team("b", "on_site", caps=("food_water",))])
    assert a["state"] == "red"


def test_person_outside_any_upazila_is_skipped():
    assert coverage.areas([person((0.0, 0.0))], [], {}) == []


def test_suggestions_pick_the_nearest_capable_available_team_max_three():
    people = [person(), person(SYLHET, needs=["medical"]), person((91.0, 25.0), needs=["food_water"])]
    near = team("near", pt=(91.40, 25.07))
    far = team("far", pt=SYLHET)
    wrong = team("wrong", pt=(91.40, 25.06), caps=("medical",))
    demo = team("demo", pt=(91.40, 25.07), demo=True)
    out = coverage.suggest(coverage.areas(people, [near, far, wrong, demo], {}, NOW), [near, far, wrong, demo], NOW)
    assert 1 <= len(out) <= 3
    sun = next(s for s in out if s["area_pcode"] == geo.area_of(*SUNAM)["pcode"])
    assert sun["team_id"] == "near" and sun["demo"] is False
    assert all(s["team_id"] != "demo" for s in out)


def test_over_served_team_can_be_pulled():
    teams = [team(f"t{i}", "on_site", target=SYLHET) for i in range(3)]
    ar = coverage.areas([person(SYLHET), person(SUNAM)], teams, {})
    out = coverage.suggest(ar, teams, NOW)
    assert out and out[0]["area_pcode"] == geo.area_of(*SUNAM)["pcode"]


def test_suggestion_reason_names_the_place_and_asks_one_question():
    t = team("jb", name="Jaago Boat 1", caps=("boat",))
    (s,) = coverage.suggest(coverage.areas([person(people=18, needs=["evacuation"])], [t], {}), [t], NOW)
    assert s["reason_en"].startswith("Sunamganj Sadar: 18 people, no team. Send Jaago Boat 1 (")
    assert s["reason_en"].endswith(" km, has a boat)?")
    assert "১৮" in s["reason_bn"] and "সুনাম" not in s["reason_en"] and s["distance_m"] > 0


def test_people_with_a_team_coming_are_not_counted_as_waiting():
    a = one([person(id="a", people=4, status="available"), person(id="b", people=6, status="en_route")], [])
    assert a["waiting"] == 4 and a["being_helped"] == 6


def test_demo_team_on_an_automatic_round_can_be_suggested_but_not_one_a_moderator_sent():
    # The demo world keeps its teams on automatic rounds (orders with no `by`), so none is "available".
    people = [person(demo=True)]
    auto = team("auto", "en_route", pt=(91.40, 25.07), target=SYLHET, demo=True)
    sent = team("sent", "en_route", pt=(91.40, 25.07), target=SYLHET, demo=True)
    sent["order"]["by"] = {"id": "m", "name": "Moderator"}
    real_busy = team("real", "en_route", pt=(91.40, 25.07), target=SYLHET)
    ar = coverage.areas(people, [auto, sent, real_busy], {}, NOW)
    out = coverage.suggest(ar, [auto, sent, real_busy], NOW)
    assert [s["team_id"] for s in out] == ["auto"] and out[0]["demo"] is True
    assert coverage.suggest(ar, [sent, real_busy], NOW) == []
