"""Checks for the OpenAQ city median.

Run from the repository root:
    python aqi-forecast/test_fetch_openaq.py
"""

import importlib.util
import os
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("fetch_openaq", HERE / "fetch_openaq.py")
openaq = importlib.util.module_from_spec(spec)
spec.loader.exec_module(openaq)

NOW = datetime(2026, 12, 9, 12, 0, tzinfo=timezone.utc)
DELHI = {"name": "Delhi", "lat": 28.6139, "lon": 77.2090, "areas": []}


def station(name, pm25, pm10, lat=28.62, lon=77.21, hours_ago=1):
    return {
        "name": name,
        "lat": lat,
        "lon": lon,
        "pm25": pm25,
        "pm10": pm10,
        "updated": NOW - timedelta(hours=hours_ago),
    }


class OpenAQTests(unittest.TestCase):
    def test_median_uses_every_station_in_range(self):
        stations = [station(str(index), float(index), float(index) * 2) for index in range(1, 9)]
        chosen = openaq.nearest_measured(stations, DELHI["lat"], DELHI["lon"], openaq.CITY_RADIUS_KM)
        self.assertEqual(len(chosen), 8)
        row = openaq.row_from(chosen, chosen[0]["name"])
        self.assertEqual(row["stations_used"], 8)
        self.assertEqual(row["pm25"], 4.5)
        self.assertEqual(row["pm10"], 9.0)

    def test_old_reading_does_not_replace_a_newer_one(self):
        sensors = {7: ("pm25", "µg/m³"), 8: ("pm10", "µg/m³"), 9: ("no2", "µg/m³")}
        rows = [
            {"value": 200, "sensorsId": 7, "datetime": {"utc": "2026-12-09T11:00:00Z"}},
            {"value": 40, "sensorsId": 7, "datetime": {"utc": "2026-12-09T08:00:00Z"}},
            {"value": 80, "sensorsId": 7, "datetime": {"utc": "2026-12-09T10:00:00Z"}},
            {"value": 90, "sensorsId": 8, "datetime": {"utc": "2026-12-09T11:30:00Z"}},
            {"value": 15, "sensorsId": 9, "datetime": {"utc": "2026-12-09T11:30:00Z"}},
            {"value": 12, "sensorsId": 99, "datetime": {"utc": "2026-12-09T11:30:00Z"}},
        ]
        reading, non_pm, unknown = openaq.readings_from_latest(rows, sensors, NOW)
        self.assertEqual(reading["pm25"], 200)
        self.assertEqual(reading["pm10"], 90)
        self.assertEqual(non_pm, 1)
        self.assertEqual(unknown, 1)

    def test_reading_older_than_three_hours_is_dropped(self):
        rows = [{"value": 40, "sensorsId": 7, "datetime": {"utc": "2026-12-09T08:30:00Z"}}]
        reading, _non_pm, _unknown = openaq.readings_from_latest(rows, {7: ("pm25", "µg/m³")}, NOW)
        self.assertIsNone(reading)
        sensors = [
            {"parameter": {"name": "pm25", "units": "µg/m³"}, "latest": {"value": 10, "datetime": {"utc": "2026-12-09T08:00:00Z"}}},
            {"parameter": {"name": "pm25", "units": "µg/m³"}, "latest": {"value": 220, "datetime": {"utc": "2026-12-09T11:30:00Z"}}},
            {"parameter": {"name": "pm10", "units": "µg/m³"}, "latest": {"value": 400, "datetime": {"utc": "2026-12-09T11:00:00Z"}}},
        ]
        found, complete = openaq.readings_from_sensors(sensors, NOW)
        self.assertTrue(complete)
        self.assertEqual(found["pm25"], 220)
        self.assertEqual(found["pm10"], 400)

    def test_sensors_without_latest_fall_back(self):
        reading, complete = openaq.readings_from_sensors([{"parameter": {"name": "pm25", "units": "µg/m³"}}], NOW)
        self.assertIsNone(reading)
        self.assertFalse(complete)

    def test_spike_and_impossible_values_are_removed_before_the_median(self):
        stations = [
            station("a", 10, 40),
            station("b", 12, 42),
            station("c", 11, 41),
            station("d", 13, 0),
            station("e", 400, 39),
            station("f", 700, 38),
        ]
        cleaned, dropped = openaq.clean_stations(stations)
        values = sorted(item["pm25"] for item in cleaned if item.get("pm25") is not None)
        self.assertEqual(values, [10, 11, 12, 13])
        self.assertGreaterEqual(dropped, 3)
        row = openaq.row_from(cleaned, "a")
        self.assertEqual(row["pm25"], 11.5)
        self.assertEqual(row["stations_used"], len(cleaned))

    def test_location_query_keeps_active_stations_and_pages(self):
        def item(station_id, hours, lat, lon, mobile=False):
            stamp = (NOW - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
            return {
                "id": station_id,
                "name": f"station {station_id}",
                "isMobile": mobile,
                "isMonitor": True,
                "country": {"code": "IN"},
                "coordinates": {"latitude": lat, "longitude": lon},
                "datetimeLast": {"utc": stamp},
                "sensors": [{"id": station_id, "parameter": {"name": "pm25", "units": "µg/m³"}}],
            }
        payload = {"results": [
            item(1, 1, 28.62, 77.21),
            item(2, 5, 28.63, 77.22),
            item(3, 1, 28.90, 77.21),
            item(4, 1, 28.61, 77.20, mobile=True),
            item(1, 1, 28.62, 77.21),
        ]}
        found, stale = openaq.parse_locations(payload, DELHI, NOW)
        self.assertEqual(stale, 1)
        self.assertEqual([station["id"] for station in found], [1, 1])
        self.assertTrue(openaq.more_pages(1000, 2400, 1))
        self.assertFalse(openaq.more_pages(1000, 1000, 1))
        self.assertFalse(openaq.more_pages(69, 69, 1))
        seen = set()
        kept = []
        for station in found:
            if station["id"] in seen:
                continue
            seen.add(station["id"])
            kept.append(station)
        self.assertEqual([station["id"] for station in kept], [1])

    def test_previous_city_is_kept_for_twelve_hours_and_a_partial_median_does_not_replace_it(self):
        previous = {
            "Delhi": {"pm25": 180.0, "pm10": 300.0, "updated": "2026-12-09T10:00:00Z", "stations_used": 32, "station": "full"},
            "Mumbai": {"pm25": 40.0, "updated": "2026-12-08T20:00:00Z", "stations_used": 6, "station": "old"},
        }
        fresh = {
            "Delhi": {"pm25": 50.0, "pm10": 90.0, "updated": "2026-12-09T11:40:00Z", "stations_used": 4, "station": "partial", "partial": True, "feed": "openaq"},
        }
        merged = openaq.public_rows(openaq.merge_rows(previous, fresh, NOW))
        self.assertEqual(merged["Delhi"]["stations_used"], 32)
        self.assertNotIn("partial", merged["Delhi"])
        self.assertNotIn("Mumbai", merged)

    def test_waqi_fallback_inverts_the_us_index_and_redacts_the_token(self):
        self.assertAlmostEqual(openaq.concentration_from_us_aqi(50, openaq.US_PM25), 9.0, places=2)
        self.assertAlmostEqual(openaq.concentration_from_us_aqi(100, openaq.US_PM25), 35.4, places=2)
        self.assertEqual(openaq.concentration_from_us_aqi(600, openaq.US_PM25), 600)
        payload = {
            "status": "ok",
            "data": {
                "aqi": 248,
                "dominentpol": "pm25",
                "iaqi": {"pm25": {"v": 248}, "pm10": {"v": 154}},
                "time": {"iso": "2026-12-09T11:30:00+00:00"},
                "city": {"name": "Delhi", "geo": [28.63, 77.22]},
            },
        }
        parsed = openaq.parse_waqi(payload, DELHI, NOW)
        self.assertIsNotNone(parsed)
        self.assertGreater(parsed["pm25"], 100)
        self.assertLess(parsed["distance_km"], 25)
        row = openaq.row_from_waqi(parsed)
        self.assertEqual(row["feed"], "waqi")
        self.assertEqual(row["stations_used"], 1)
        far = dict(parsed)
        far["distance_km"] = 40
        self.assertIsNone(openaq.row_from_waqi(far))
        os.environ["WAQI_TOKEN"] = "super-secret-token"
        try:
            cleaned = openaq.redact("https://api.waqi.info/feed/geo:1;2/?token=super-secret-token")
        finally:
            del os.environ["WAQI_TOKEN"]
        self.assertNotIn("super-secret-token", cleaned)
        self.assertIn("token=***", cleaned)

    def test_signature_ignores_fetched_at(self):
        rows = {"Delhi": {"pm25": 180.0, "pm10": 300.0, "stations_used": 32, "updated": "2026-12-09T11:00:00Z", "station": "A", "feed": "openaq"}}
        same = {"Delhi": {"pm25": 180.0, "pm10": 300.0, "stations_used": 32, "updated": "2026-12-09T11:00:00Z", "station": "A"}}
        self.assertEqual(openaq.signature(rows), openaq.signature(same))


if __name__ == "__main__":
    unittest.main()
