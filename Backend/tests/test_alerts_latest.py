"""
GET /alerts/latest: where to look when the chosen day has nothing stored (M08, Current warnings).
Dates only, from what is stored; null when there is nothing.

Run from the Backend folder:  python -m pytest tests/test_alerts_latest.py -v
"""

from pymongo import MongoClient

from tests.test_api_rescue import TEST_DATABASE, TEST_MONGODB_URI

LATEST = "/api/v1/alerts/latest"


def store(rows):
    with MongoClient(TEST_MONGODB_URI) as mongo:
        mongo[TEST_DATABASE]["flood_predictions"].insert_many(
            [{"target_date": day, "pcode": pcode, "status": "predicted", "alert_level": level} for day, pcode, level in rows]
        )


def test_nothing_stored_gives_nulls(client):

    answer = client.get(LATEST)

    assert answer.status_code == 200
    assert answer.json() == {"latest_stored_day": None, "latest_day_with_alerts": None}


def test_latest_day_and_latest_day_that_raised_a_warning(client):

    store([
        ("2024-08-22", "BD6090", "alert"),
        ("2024-08-23", "BD6090", "watch"),
        ("2026-12-15", "BD6090", None),   # newest day, nothing raised
        ("2026-12-15", "BD6091", None),
    ])

    assert client.get(LATEST).json() == {"latest_stored_day": "2026-12-15", "latest_day_with_alerts": "2024-08-23"}


def test_no_warning_ever_raised(client):

    store([("2026-12-15", "BD6090", None)])

    assert client.get(LATEST).json() == {"latest_stored_day": "2026-12-15", "latest_day_with_alerts": None}
