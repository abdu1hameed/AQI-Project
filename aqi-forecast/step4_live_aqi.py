"""
Step 4 — Fetch a live air-quality estimate and turn it into an Indian AQI.

AQI means Air Quality Index: a single number that summarises how polluted
the air is. A lower number is cleaner air.

The official CPCB feed (data.gov.in) is the real monitoring-station feed,
but it needs an API key. This script does not have that key, and it does
not invent one. It uses the Open-Meteo Air Quality API instead, which is
public and needs no key.

Open-Meteo serves the CAMS global model. CAMS is a computer estimate on a
grid about 45 km wide, not a CPCB monitor sitting in a neighbourhood. The
number can differ from the station on the CPCB website. Open-Meteo also
offers a field called us_aqi. That is the United States AQI, a different
scale. This script does not request it and does not use it.

What this script does:
  1. Read the 21 cities that Step 2 kept, at a recorded city-center point.
  2. Read Hyderabad's 6 stations at their published monitor coordinates.
  3. Download the latest hourly pollutant concentrations.
  4. Average them the way CPCB does: 24 hours for PM2.5, PM10, NO2, and
     SO2; 8 hours for CO and O3.
  5. Turn each pollutant into a sub-index with the CPCB breakpoints. The
     indicative Indian AQI is the worst of those sub-indices.
  6. Label that number with the same six bands as Step 3.
  7. Save one snapshot CSV. It does not change Step 1, 2, or 3 files.

How to run (from the aqi-forecast folder):
    .venv/bin/python step4_live_aqi.py
"""

import json
import math
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd


# ---------------------------------------------------------------------------
# Paths. Path(__file__) is "this script's file". .parent is the folder it
# lives in, so the script works no matter which folder you run it from.
# ---------------------------------------------------------------------------
PROJECT_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = PROJECT_DIR / "outputs"
OUTPUT_DIR.mkdir(exist_ok=True)
SNAPSHOT_PATH = OUTPUT_DIR / "live_aqi_snapshot.csv"

# Open-Meteo needs no key. The CPCB resource is optional and is used only
# when the environment variable below is set. The key is never written here.
AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
CPCB_RESOURCE_URL = (
    "https://api.data.gov.in/resource/3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69"
)
CPCB_API_KEY_ENV = "DATA_GOV_IN_API_KEY"

KOLKATA = ZoneInfo("Asia/Kolkata")
SOURCE_TEXT = "Open-Meteo / CAMS model, not a CPCB station"

# Hourly variables. Units from Open-Meteo are micrograms per cubic metre
# (µg/m³), including carbon monoxide. CPCB's CO breakpoints are in
# milligrams per cubic metre (mg/m³), so CO is divided by 1000 later.
HOURLY_VARIABLES = [
    "pm2_5",
    "pm10",
    "carbon_monoxide",
    "nitrogen_dioxide",
    "sulphur_dioxide",
    "ozone",
]

# CPCB will not publish an overall AQI unless at least this many pollutants
# have a sub-index, and one of them is PM2.5 or PM10. A 24-hour sub-index
# needs at least 16 hours of data. For the 8-hour gases, 6 of the 8 hours
# is the same idea (three quarters of the window).
MIN_POLLUTANTS = 3
MIN_HOURS_24 = 16
MIN_HOURS_8 = 6

# City centers. Looked up once from the Open-Meteo geocoding API
# (https://geocoding-api.open-meteo.com/v1/search, country IN, GeoNames).
# When a name matched more than one town, the row below is the large city
# in the right state. Amaravati is the Andhra Pradesh capital (GeoNames
# feature PPLA), not the smaller towns of the same name in other states.
# They are written here so a later run uses the same points.
CITY_CENTERS = [
    ("Ahmedabad", 23.02579, 72.58727),
    ("Aizawl", 23.72894, 92.71791),
    ("Amaravati", 16.54167, 80.51528),
    ("Amritsar", 31.62234, 74.87534),
    ("Bengaluru", 12.97194, 77.59369),
    ("Bhopal", 23.25469, 77.40289),
    ("Chandigarh", 30.73629, 76.78840),
    ("Chennai", 13.08784, 80.27847),
    ("Coimbatore", 11.00555, 76.96612),
    ("Delhi", 28.65195, 77.23149),
    ("Guwahati", 26.18440, 91.74580),
    ("Hyderabad", 17.38405, 78.45636),
    ("Jaipur", 26.91962, 75.78781),
    ("Kochi", 9.93988, 76.26022),
    ("Kolkata", 22.56263, 88.36304),
    ("Lucknow", 26.83928, 80.92313),
    ("Mumbai", 19.07283, 72.88261),
    ("Patna", 25.59408, 85.13563),
    ("Shillong", 25.56892, 91.88313),
    ("Thiruvananthapuram", 8.48550, 76.94924),
    ("Visakhapatnam", 17.68009, 83.20161),
]

# Hyderabad monitors, same StationId order as Step 2. Coordinates are the
# published CAAQMS locations for these TSPCB stations (same station names
# as stations.csv). Rounded to 4 decimals they match the CPCB Central
# Control Room directory: Bollaram 17.5409, 78.3585; Central University
# 17.4601, 78.3344; ICRISAT 17.5184, 78.2788; IDA Pashamylaram 17.5317,
# 78.2189; Sanathnagar 17.4559, 78.4332; Zoo Park 17.3497, 78.4514.
HYDERABAD_STATIONS = [
    ("TG001", "Bollaram Industrial Area, Hyderabad - TSPCB", 17.540891, 78.358528),
    ("TG002", "Central University, Hyderabad - TSPCB", 17.460103, 78.334361),
    ("TG003", "ICRISAT Patancheru, Hyderabad - TSPCB", 17.5184, 78.278777),
    ("TG004", "IDA Pashamylaram, Hyderabad - TSPCB", 17.5316895, 78.218939),
    ("TG005", "Sanathnagar, Hyderabad - TSPCB", 17.4559458, 78.4332152),
    ("TG006", "Zoo Park, Hyderabad - TSPCB", 17.349694, 78.451437),
]

# CPCB breakpoint knots: (concentration, sub-index).
# The sub-index is a straight line between two knots. CPCB's own note says
# a PM2.5 concentration of 45 µg/m³ lands on 75, which is the line from
# (30, 50) to (60, 100). Above the last knot the same slope continues, so
# a very high concentration still gets a number and the Severe label.
PM25_KNOTS = [(0, 0), (30, 50), (60, 100), (90, 200), (120, 300), (250, 400)]
PM10_KNOTS = [(0, 0), (50, 50), (100, 100), (250, 200), (350, 300), (430, 400)]
NO2_KNOTS = [(0, 0), (40, 50), (80, 100), (180, 200), (280, 300), (400, 400)]
SO2_KNOTS = [(0, 0), (40, 50), (80, 100), (380, 200), (800, 300), (1600, 400)]
# CO knots are in mg/m³, after the µg/m³ value has been divided by 1000.
CO_KNOTS = [(0, 0), (1.0, 50), (2.0, 100), (10, 200), (17, 300), (34, 400)]
O3_KNOTS = [(0, 0), (50, 50), (100, 100), (168, 200), (208, 300), (748, 400)]


def sub_index(concentration: float | None, knots: list[tuple[float, float]]) -> float | None:
    """Straight-line CPCB sub-index. Empty concentration stays empty."""
    if concentration is None or (isinstance(concentration, float) and math.isnan(concentration)):
        return None
    if concentration < 0:
        return None

    for index in range(1, len(knots)):
        conc_lo, aqi_lo = knots[index - 1]
        conc_hi, aqi_hi = knots[index]
        if concentration <= conc_hi:
            span = conc_hi - conc_lo
            return (aqi_hi - aqi_lo) / span * (concentration - conc_lo) + aqi_lo

    # Past the last published knot. Keep the slope of the last segment so
    # the number can rise above 400. The category for that is Severe.
    conc_lo, aqi_lo = knots[-2]
    conc_hi, aqi_hi = knots[-1]
    span = conc_hi - conc_lo
    return (aqi_hi - aqi_lo) / span * (concentration - conc_lo) + aqi_lo


def round_half_up(value: float) -> int:
    """Nearest whole number. 0.5 rounds up, which is the usual AQI rule."""
    return int(math.floor(value + 0.5))


def category_for(aqi: int | None) -> str | None:
    """Same six bands as Step 3. Empty AQI stays an empty category.

    50 is Good, 51 is Satisfactory, 400 is Very Poor, and anything above
    400 is Severe.
    """
    if aqi is None:
        return None
    if aqi <= 50:
        return "Good"
    if aqi <= 100:
        return "Satisfactory"
    if aqi <= 200:
        return "Moderate"
    if aqi <= 300:
        return "Poor"
    if aqi <= 400:
        return "Very Poor"
    return "Severe"


def check_breakpoint_example() -> None:
    """CPCB's worked example: PM2.5 of 45 µg/m³ has sub-index 75."""
    example = sub_index(45, PM25_KNOTS)
    if example is None or abs(example - 75) > 1e-9:
        raise SystemExit(f"PM2.5 breakpoint check failed: 45 gave {example}, expected 75.")
    if sub_index(30, PM25_KNOTS) != 50 or sub_index(250, PM25_KNOTS) != 400:
        raise SystemExit("PM2.5 knots do not land on 50 at 30 µg/m³ and 400 at 250 µg/m³.")
    if sub_index(1.0, CO_KNOTS) != 50:
        raise SystemExit("CO knot check failed: 1.0 mg/m³ should be sub-index 50.")


def places_to_fetch() -> list[dict]:
    """One dictionary per place, cities first, then the six stations."""
    places = []
    for name, latitude, longitude in CITY_CENTERS:
        places.append(
            {
                "place_type": "city",
                "place_name": name,
                "station_id": "",
                "latitude": latitude,
                "longitude": longitude,
            }
        )
    for station_id, name, latitude, longitude in HYDERABAD_STATIONS:
        places.append(
            {
                "place_type": "hyderabad_station",
                "place_name": name,
                "station_id": station_id,
                "latitude": latitude,
                "longitude": longitude,
            }
        )
    return places


def fetch_json(url: str) -> dict | list:
    """Download JSON. The caller does not print the URL, so a key cannot leak."""
    request = urllib.request.Request(url, headers={"User-Agent": "aqi-forecast-step4"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def fetch_open_meteo(places: list[dict]) -> list[dict]:
    """Ask Open-Meteo for every place in one call.

    Comma-separated latitudes are one request. The reply is a list in the
    same order. domains=cams_global asks for the worldwide CAMS grid
    (about 45 km), which is the one that covers India.
    """
    query = urllib.parse.urlencode(
        {
            "latitude": ",".join(str(place["latitude"]) for place in places),
            "longitude": ",".join(str(place["longitude"]) for place in places),
            "hourly": ",".join(HOURLY_VARIABLES),
            "timezone": "Asia/Kolkata",
            "past_hours": 48,
            "forecast_hours": 1,
            "domains": "cams_global",
        }
    )
    payload = fetch_json(AIR_QUALITY_URL + "?" + query)
    if isinstance(payload, dict):
        payload = [payload]
    if len(payload) != len(places):
        raise SystemExit(
            f"Open-Meteo returned {len(payload)} places, expected {len(places)}."
        )
    return payload


def parse_local(stamp: str) -> datetime:
    """Open-Meteo times are local clock times in the timezone we asked for."""
    parsed = datetime.fromisoformat(stamp)
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=KOLKATA)
    return parsed.astimezone(KOLKATA)


def latest_hour(times: list[datetime], now: datetime) -> datetime:
    """The newest hour that is not in the future."""
    finished = [stamp for stamp in times if stamp <= now]
    if not finished:
        raise SystemExit("The feed has no hour at or before the current time.")
    return max(finished)


def window_mean(
    times: list[datetime],
    values: list[float | None],
    end: datetime,
    hours: int,
    minimum_hours: int,
) -> tuple[float | None, int]:
    """Average the hours from (end - hours + 1) through end, inclusive.

    A missing hour is skipped, not treated as zero. If fewer than
    minimum_hours are present, the average is empty: CPCB does not want
    a sub-index built on a thin slice of the day.
    """
    start = end - timedelta(hours=hours - 1)
    picked = []
    for stamp, value in zip(times, values):
        if start <= stamp <= end and value is not None:
            picked.append(value)
    if len(picked) < minimum_hours:
        return None, len(picked)
    return sum(picked) / len(picked), len(picked)


def indicative_aqi(concentrations: dict[str, float | None]) -> dict:
    """Worst sub-index, if CPCB's minimum set of pollutants is present."""
    subs = {
        "PM2.5": sub_index(concentrations["pm2_5"], PM25_KNOTS),
        "PM10": sub_index(concentrations["pm10"], PM10_KNOTS),
        "NO2": sub_index(concentrations["no2"], NO2_KNOTS),
        "SO2": sub_index(concentrations["so2"], SO2_KNOTS),
        "CO": sub_index(concentrations["co_mg"], CO_KNOTS),
        "O3": sub_index(concentrations["o3"], O3_KNOTS),
    }
    available = {name: value for name, value in subs.items() if value is not None}
    has_particulate = "PM2.5" in available or "PM10" in available
    note = ""
    aqi = None
    category = None
    dominant = ""
    if len(available) >= MIN_POLLUTANTS and has_particulate:
        worst = max(available.values())
        aqi = round_half_up(worst)
        category = category_for(aqi)
        leaders = [name for name, value in available.items() if value == worst]
        dominant = " and ".join(leaders)
    else:
        note = (
            "Not enough pollutants for an overall AQI. CPCB wants at least "
            "3 pollutants, including PM2.5 or PM10."
        )
    return {
        "subindex_pm2_5": subs["PM2.5"],
        "subindex_pm10": subs["PM10"],
        "subindex_no2": subs["NO2"],
        "subindex_so2": subs["SO2"],
        "subindex_co": subs["CO"],
        "subindex_o3": subs["O3"],
        "dominant_pollutant": dominant,
        "indicative_indian_aqi": aqi,
        "aqi_category": category,
        "note": note,
    }


def build_row(place: dict, payload: dict, now: datetime) -> dict:
    """Turn one Open-Meteo location into one snapshot row."""
    hourly = payload["hourly"]
    times = [parse_local(stamp) for stamp in hourly["time"]]
    end = latest_hour(times, now)

    def series(name: str) -> list[float | None]:
        return hourly[name]

    pm25, pm25_hours = window_mean(times, series("pm2_5"), end, 24, MIN_HOURS_24)
    pm10, pm10_hours = window_mean(times, series("pm10"), end, 24, MIN_HOURS_24)
    no2, no2_hours = window_mean(times, series("nitrogen_dioxide"), end, 24, MIN_HOURS_24)
    so2, so2_hours = window_mean(times, series("sulphur_dioxide"), end, 24, MIN_HOURS_24)
    co_ug, co_hours = window_mean(times, series("carbon_monoxide"), end, 8, MIN_HOURS_8)
    o3, o3_hours = window_mean(times, series("ozone"), end, 8, MIN_HOURS_8)
    co_mg = None if co_ug is None else co_ug / 1000.0

    scored = indicative_aqi(
        {"pm2_5": pm25, "pm10": pm10, "no2": no2, "so2": so2, "co_mg": co_mg, "o3": o3}
    )
    return {
        "place_type": place["place_type"],
        "place_name": place["place_name"],
        "station_id": place["station_id"],
        "latitude": place["latitude"],
        "longitude": place["longitude"],
        # The reply's coordinates are the CAMS grid cell, which can differ
        # from the point we asked for.
        "grid_latitude": payload.get("latitude"),
        "grid_longitude": payload.get("longitude"),
        "reading_time": end.isoformat(),
        "pm2_5_24h_ug_m3": pm25,
        "pm10_24h_ug_m3": pm10,
        "no2_24h_ug_m3": no2,
        "so2_24h_ug_m3": so2,
        "co_8h_ug_m3": co_ug,
        "co_8h_mg_m3": co_mg,
        "o3_8h_ug_m3": o3,
        "pm2_5_hours": pm25_hours,
        "pm10_hours": pm10_hours,
        "no2_hours": no2_hours,
        "so2_hours": so2_hours,
        "co_hours": co_hours,
        "o3_hours": o3_hours,
        **scored,
        "source": SOURCE_TEXT,
    }


def try_cpcb_feed() -> None:
    """Optional official feed. Does nothing unless a key is in the environment.

    The key is read from DATA_GOV_IN_API_KEY and is not printed. The saved
    snapshot stays the Open-Meteo estimate either way.
    """
    key = os.environ.get(CPCB_API_KEY_ENV, "").strip()
    if not key:
        print(f"{CPCB_API_KEY_ENV} is not set, so the official CPCB feed is skipped.")
        return

    query = urllib.parse.urlencode({"api-key": key, "format": "json", "limit": 5})
    url = CPCB_RESOURCE_URL + "?" + query
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "aqi-forecast-step4"})
        with urllib.request.urlopen(request, timeout=30) as response:
            status = getattr(response, "status", 200)
        print(f"CPCB feed responded with status {status}. The snapshot file is still Open-Meteo.")
    except urllib.error.HTTPError as exc:
        print(f"CPCB feed returned HTTP {exc.code}. The snapshot file is still Open-Meteo.")
    except urllib.error.URLError as exc:
        print(f"CPCB feed could not be reached ({exc.reason}). The snapshot file is still Open-Meteo.")


def check_snapshot(table: pd.DataFrame) -> None:
    """Stop if a row is missing, mislabelled, or built from the US AQI scale."""
    if "us_aqi" in table.columns:
        raise SystemExit("us_aqi was stored. That scale must not be used as Indian AQI.")
    if not (table["source"] == SOURCE_TEXT).all():
        raise SystemExit("Every row must say the source is the Open-Meteo / CAMS model.")

    cities = table[table["place_type"] == "city"]
    stations = table[table["place_type"] == "hyderabad_station"]
    expected_cities = [name for name, _, _ in CITY_CENTERS]
    if cities["place_name"].tolist() != expected_cities:
        raise SystemExit("The city rows are not the 21 Step 2 cities, in order.")
    expected_ids = [station_id for station_id, _, _, _ in HYDERABAD_STATIONS]
    if stations["station_id"].tolist() != expected_ids:
        raise SystemExit("The Hyderabad station rows are not TG001–TG006.")

    for _, row in table.iterrows():
        aqi = row["indicative_indian_aqi"]
        category = row["aqi_category"]
        if pd.isna(aqi):
            if not pd.isna(category) and category not in ("", None):
                raise SystemExit(f"{row['place_name']} has a category without an AQI.")
            continue
        aqi_int = int(aqi)
        if category != category_for(aqi_int):
            raise SystemExit(f"{row['place_name']} category {category} does not match AQI {aqi_int}.")
        if aqi_int > 400 and category != "Severe":
            raise SystemExit(f"{row['place_name']} is above 400 but not Severe.")
        if pd.isna(row["pm2_5_24h_ug_m3"]) and pd.isna(row["pm10_24h_ug_m3"]):
            raise SystemExit(f"{row['place_name']} has an AQI without PM2.5 or PM10.")
        if pd.notna(row["co_8h_ug_m3"]) and pd.notna(row["co_8h_mg_m3"]):
            if abs(row["co_8h_mg_m3"] - row["co_8h_ug_m3"] / 1000.0) > 1e-9:
                raise SystemExit(f"{row['place_name']} CO was not converted from µg/m³ to mg/m³.")


def print_table(table: pd.DataFrame, title: str) -> None:
    print(title)
    view = table[
        ["place_name", "station_id", "reading_time", "indicative_indian_aqi", "aqi_category", "dominant_pollutant"]
    ]
    print(view.to_string(index=False))
    print()


def print_grid_note(table: pd.DataFrame) -> None:
    """Say when nearby stations fell on the same 45 km model cell."""
    stations = table[table["place_type"] == "hyderabad_station"]
    print("=== CAMS grid cells for Hyderabad ===")
    for _, row in stations.iterrows():
        print(
            f"  {row['station_id']} {row['place_name']}: "
            f"asked {row['latitude']:.4f}, {row['longitude']:.4f}; "
            f"grid cell {row['grid_latitude']}, {row['grid_longitude']}; "
            f"AQI {row['indicative_indian_aqi']}"
        )
    cells = stations.groupby(["grid_latitude", "grid_longitude"])["station_id"].apply(list)
    shared = [ids for ids in cells if len(ids) > 1]
    if shared:
        print("Stations that share one grid cell, so their model numbers match:")
        for ids in shared:
            print("  " + ", ".join(ids))
    else:
        print("Each Hyderabad station landed on its own grid cell.")
    print()


def main() -> None:
    check_breakpoint_example()
    print("Breakpoint check passed: PM2.5 of 45 µg/m³ has sub-index 75.")
    print()

    places = places_to_fetch()
    print(f"Fetching Open-Meteo CAMS data for {len(places)} places (no API key).")
    payloads = fetch_open_meteo(places)
    now = datetime.now(KOLKATA)
    print(f"Local time used to pick the latest hour: {now.isoformat()}")
    print()

    rows = [build_row(place, payload, now) for place, payload in zip(places, payloads)]
    table = pd.DataFrame(rows)
    check_snapshot(table)

    try_cpcb_feed()
    print()

    cities = table[table["place_type"] == "city"]
    stations = table[table["place_type"] == "hyderabad_station"]
    print_table(cities, "=== Cities: indicative Indian AQI ===")
    print_table(stations, "=== Hyderabad stations: indicative Indian AQI ===")
    print_grid_note(table)

    table.to_csv(SNAPSHOT_PATH, index=False)
    print(f"Saved: {SNAPSHOT_PATH}")
    print()
    print("Step 4 complete.")


if __name__ == "__main__":
    # This standard Python line means: "only run main() if this file
    # was executed directly, not if another file imported it."
    main()
