"""Write the JSON the website reads.

Locations come from data/map_locations.csv. Historical AQI and categories
come from the cleaned daily tables. The dominant pollutant is the worst
CPCB sub-index of that day's concentrations, using the same knots as
fetch_live_aqi.py. In these tables CO is already in mg/m³.
"""

import importlib.util
import json
import math
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT_DIR = ROOT / "website" / "data"
LOCATIONS_PATH = HERE / "data" / "map_locations.csv"
CITY_PATH = HERE / "outputs" / "india_cities_daily_clean.csv"
STATION_PATH = HERE / "outputs" / "hyderabad_stations_daily_clean.csv"


def load_live():
    spec = importlib.util.spec_from_file_location("fetch_live_aqi", HERE / "fetch_live_aqi.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def none_if_nan(value):
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    try:
        if pd.isna(value):
            return None
    except TypeError:
        pass
    return float(value)


def dominant_pollutant(live, row) -> str | None:
    pairs = [
        ("PM2.5", live.sub_index(none_if_nan(row["PM2.5"]), live.PM25_KNOTS)),
        ("PM10", live.sub_index(none_if_nan(row["PM10"]), live.PM10_KNOTS)),
        ("NO2", live.sub_index(none_if_nan(row["NO2"]), live.NO2_KNOTS)),
        ("SO2", live.sub_index(none_if_nan(row["SO2"]), live.SO2_KNOTS)),
        ("CO", live.sub_index(none_if_nan(row["CO"]), live.CO_KNOTS)),
        ("O3", live.sub_index(none_if_nan(row["O3"]), live.O3_KNOTS)),
    ]
    available = [(name, value) for name, value in pairs if value is not None]
    has_pm = any(name in ("PM2.5", "PM10") for name, _ in available)
    if len(available) < live.MIN_POLLUTANTS or not has_pm:
        return None
    worst = max(value for _, value in available)
    return " and ".join(name for name, value in available if value == worst)


def pack_series(frame: pd.DataFrame, live) -> dict:
    days = {}
    ordered = frame.sort_values("Date")
    for _, row in ordered.iterrows():
        aqi = none_if_nan(row["AQI"])
        if aqi is None:
            continue
        category = row["AQI_Category"]
        if category is None or pd.isna(category):
            continue
        def conc(column):
            value = none_if_nan(row[column])
            return None if value is None else round(value, 2)

        days[row["Date"].strftime("%Y%m%d")] = [
            aqi,
            str(category),
            dominant_pollutant(live, row),
            conc("PM2.5"),
            conc("PM10"),
            conc("NO2"),
            conc("SO2"),
            conc("CO"),
            conc("O3"),
        ]
    return days


def main() -> None:
    live = load_live()
    locations = pd.read_csv(
        LOCATIONS_PATH,
        dtype={"place_name": "string", "place_type": "string", "station_id": "string"},
    )
    locations["station_id"] = locations["station_id"].fillna("")
    location_rows = json.loads(locations.to_json(orient="records"))
    for row in location_rows:
        if row["station_id"] is None:
            row["station_id"] = ""

    cities = pd.read_csv(CITY_PATH, parse_dates=["Date"])
    stations = pd.read_csv(STATION_PATH, parse_dates=["Date"])

    series = {}
    for name, group in cities.groupby("City", sort=False):
        series[str(name)] = pack_series(group, live)
    for station_id, group in stations.groupby("StationId", sort=False):
        series[str(station_id)] = pack_series(group, live)

    history = {
        "archiveStart": "2015-01-01",
        "archiveEnd": cities["Date"].max().strftime("%Y-%m-%d"),
        "modelStart": "2022-08-04",
        "places": series,
    }

    sample = series["Hyderabad"].get("20190115")
    if not sample or sample[1] != "Moderate":
        raise SystemExit(f"Hyderabad on 2019-01-15 did not match the archive: {sample}")
    expected_keys = {row["station_id"] or row["place_name"] for row in location_rows}
    if set(series) != expected_keys:
        raise SystemExit(
            f"Location keys do not match history. missing={expected_keys - set(series)} extra={set(series) - expected_keys}"
        )

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "locations.json").write_text(json.dumps(location_rows, ensure_ascii=False), encoding="utf-8")
    (OUT_DIR / "history.json").write_text(json.dumps(history, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"locations {len(location_rows)}")
    print(f"history places {len(series)}")
    print(f"Hyderabad 2019-01-15 {sample}")
    print(f"bytes locations {(OUT_DIR / 'locations.json').stat().st_size}")
    print(f"bytes history {(OUT_DIR / 'history.json').stat().st_size}")


if __name__ == "__main__":
    main()
