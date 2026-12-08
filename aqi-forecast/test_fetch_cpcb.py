"""Parser checks for the data.gov.in real-time AQI feed.

Run from the repository root:
    python aqi-forecast/test_fetch_cpcb.py
"""

import importlib.util
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("fetch_cpcb", HERE / "fetch_cpcb.py")
cpcb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cpcb)

KOLKATA = ZoneInfo("Asia/Kolkata")
NOW = datetime(2026, 12, 8, 18, 30, tzinfo=KOLKATA)


def row(city, station, pollutant, avg, unit="µg/m3", low="0", high="1", updated="08-12-2026 18:00:00", state="Delhi"):
    return {
        "state": state,
        "city": city,
        "station": station,
        "last_update": updated,
        "pollutant_id": pollutant,
        "pollutant_min": low,
        "pollutant_max": high,
        "pollutant_avg": avg,
        "pollutant_unit": unit,
    }


def gases(city, station, pm25, pm10, no2, so2, co, o3, aqi=None, state="Delhi"):
    records = [
        row(city, station, "PM2.5", pm25, low="40", high="180", state=state),
        row(city, station, "PM10", pm10, low="50", high="220", state=state),
        row(city, station, "NO2", no2, low="10", high="80", state=state),
        row(city, station, "SO2", so2, low="4", high="30", state=state),
        row(city, station, "CO", co, unit="mg/m3", low="0.2", high="2.4", state=state),
        row(city, station, "OZONE", o3, low="8", high="40", state=state),
    ]
    if aqi is not None:
        records.append(row(city, station, "AQI", aqi, unit="", state=state))
    return records


class ParseRecordsTest(unittest.TestCase):
    def setUp(self):
        self.live = cpcb.load_live()
        self.cities = {"Delhi", "Bengaluru", "Gurugram", "Hyderabad", "Mumbai"}

    def test_aliases_median_and_station_ids(self):
        records = []
        records += gases("Delhi", "Anand Vihar, Delhi - DPCC", "180", "220", "70", "18", "1.4", "28", aqi="301")
        records += gases("New Delhi", "Mandir Marg, Delhi - DPCC", "55", "90", "30", "8", "0.6", "22", aqi="100")
        records += gases("Bangalore", "Bapuji Nagar, Bengaluru - KSPCB", "40", "70", "25", "6", "0.4", "20", aqi="72", state="Karnataka")
        records += gases("Gurgaon", "Vikas Sadan, Gurugram - HSPCB", "90", "140", "40", "10", "0.9", "24", aqi="164", state="Haryana")
        records += gases(
            "Hyderabad",
            "Bollaram Industrial Area, Hyderabad - TSPCB",
            "48",
            "80",
            "20",
            "6",
            "0.5",
            "18",
            aqi="81",
            state="Telangana",
        )
        records += gases("Mumbai", "Bandra, Mumbai - MPCB", "60", "100", "35", "9", "0.7", "214", state="Maharashtra")

        parsed = cpcb.parse_records(records, self.live, self.cities, now=NOW)

        delhi = parsed["cities"]["Delhi"]
        self.assertEqual(delhi["aqi"], 201)
        self.assertEqual(delhi["stations_used"], 2)
        self.assertEqual(delhi["category"], "Poor")
        self.assertEqual(parsed["cities"]["Bengaluru"]["aqi"], 72)
        self.assertEqual(parsed["cities"]["Gurugram"]["aqi"], 164)
        self.assertNotIn("Bangalore", parsed["cities"])
        self.assertNotIn("Gurgaon", parsed["cities"])

        station = parsed["stations"]["TG001"]
        self.assertEqual(station["aqi"], 81)
        self.assertIn("Bollaram", station["station"])

        mumbai = parsed["cities"]["Mumbai"]
        self.assertEqual(mumbai["aqi"], 301)
        self.assertEqual(mumbai["dominant"], "O3")

    def test_old_station_is_left_out(self):
        records = gases("Delhi", "Anand Vihar, Delhi - DPCC", "180", "220", "70", "18", "1.4", "28", aqi="301")
        for record in records:
            record["last_update"] = "07-12-2026 18:00:00"
        parsed = cpcb.parse_records(records, self.live, self.cities, now=NOW)
        self.assertEqual(parsed["cities"], {})

    def test_carbon_monoxide_in_micrograms(self):
        records = gases("Delhi", "ITO, Delhi - CPCB", "40", "70", "20", "8", "1400", "20", state="Delhi")
        records[4]["pollutant_unit"] = "ug/m3"
        parsed = cpcb.parse_records(records, self.live, {"Delhi"}, now=NOW)
        co = next(item for item in parsed["cities"]["Delhi"]["pollutants"] if item["name"] == "CO")
        self.assertEqual(co["value"], 1.4)
        self.assertEqual(co["unit"], "mg/m³")

    def test_missing_key_does_not_touch_the_file(self):
        import os
        before = cpcb.OUT_PATH.read_bytes()
        os.environ.pop("DATA_GOV_IN_API_KEY", None)
        cpcb.main()
        self.assertEqual(cpcb.OUT_PATH.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
