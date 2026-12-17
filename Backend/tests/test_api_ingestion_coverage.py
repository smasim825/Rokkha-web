"""GET /ingestion/coverage: what the archive holds and what is missing. Read-only, counts and dates only."""
from datetime import date, datetime, timezone

from app.modules.ingestion import coverage
from tests.test_api_rescue import database

URL = "/api/v1/ingestion/coverage"


def day(text):
    return datetime.fromisoformat(text).replace(tzinfo=timezone.utc)


def test_gaps_are_the_runs_of_missing_days_and_nothing_is_filled_in():
    days = [date(2024, 1, 1), date(2024, 1, 2), date(2024, 1, 5), date(2024, 1, 6), date(2024, 1, 9)]
    assert coverage.gaps(days) == [
        {"from": "2024-01-03", "to": "2024-01-04", "days": 2},
        {"from": "2024-01-07", "to": "2024-01-08", "days": 2},
    ]
    assert coverage.gaps([date(2024, 1, 1), date(2024, 1, 2)]) == []


def test_an_empty_archive_says_so_instead_of_inventing_a_range(client):
    coverage._cache.update(at=None, value=None, db=None)
    body = client.get(URL).json()
    era5 = next(d for d in body["datasets"] if d["id"] == "era5_rain")

    assert era5["days_stored"] == 0 and era5["first_date"] is None and era5["gaps"] == []
    assert next(d for d in body["datasets"] if d["id"] == "gfs_forecast")["latest_fetched_at"] is None


def test_stored_days_dates_sites_and_gaps_are_reported(client):
    coverage._cache.update(at=None, value=None, db=None)
    rows = [{"site_id": s, "date": day(d), "precipitation_mm": 1.0} for s in ("district-BD6091", "district-BD3015") for d in ("2024-03-01", "2024-03-02", "2024-03-05")]
    database()["rain_daily"].insert_many(rows)

    era5 = next(d for d in client.get(URL).json()["datasets"] if d["id"] == "era5_rain")

    assert (era5["first_date"], era5["last_date"], era5["days_stored"], era5["sites"]) == ("2024-03-01", "2024-03-05", 3, 2)
    assert era5["missing_days"] == 2 and era5["gaps"] == [{"from": "2024-03-03", "to": "2024-03-04", "days": 2}]


def test_the_satellite_summary_is_real_and_exposes_no_paths_or_coordinates(client):
    coverage._cache.update(at=None, value=None, db=None)
    body = client.get(URL)
    sat = next(d for d in body.json()["datasets"] if d["id"] == "sentinel1")

    assert sat["districts"] == 64 and sat["first_date"] <= sat["last_date"] and sat["passes_days"] > 100
    text = body.text
    assert "/home/" not in text and "mongodb" not in text.lower() and "coordinates" not in text


def test_the_forecast_entry_states_that_history_is_not_kept(client):
    coverage._cache.update(at=None, value=None, db=None)
    forecast = next(d for d in client.get(URL).json()["datasets"] if d["id"] == "gfs_forecast")

    assert forecast["history_kept"] is False
