"""Write the JSON the website reads.

Locations come from data/map_locations.csv. Historical AQI and categories
come from the cleaned daily tables. The dominant pollutant is the worst
CPCB sub-index of that day's concentrations, using the same knots as
fetch_live_aqi.py. In these tables CO is already in mg/m³.
"""

import importlib.util
import json
import math
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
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

    hyd = cities[cities["City"] == "Hyderabad"].dropna(subset=["AQI"]).sort_values("Date")
    archive_points = [
        [row.Date.strftime("%Y-%m-%d"), round(float(row.AQI), 1)]
        for row in hyd.itertuples(index=False)
    ]
    city_places = [
        (row["place_name"], float(row["latitude"]), float(row["longitude"]))
        for row in location_rows
        if row["place_type"] == "city"
    ]
    daily = fetch_cams_daily(live, city_places)
    model_points = daily.get("Hyderabad") or fetch_hyderabad_cams(live)
    trend = summarize_hyderabad(archive_points, model_points)
    cams_out = {
        "start": "2022-08-04",
        "places": {
            name: {day.replace("-", ""): aqi for day, aqi in points}
            for name, points in daily.items()
        },
    }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "locations.json").write_text(json.dumps(location_rows, ensure_ascii=False), encoding="utf-8")
    (OUT_DIR / "history.json").write_text(json.dumps(history, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT_DIR / "hyderabad_trend.json").write_text(json.dumps(trend, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT_DIR / "cams_daily.json").write_text(json.dumps(cams_out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"locations {len(location_rows)}")
    print(f"history places {len(series)}")
    print(f"Hyderabad 2019-01-15 {sample}")
    print(f"archive days {len(archive_points)} model days {len(model_points)}")
    print(f"takeaway {trend['takeaway']}")
    print(f"lockdown {trend['lockdown']}")
    print(f"bytes history {(OUT_DIR / 'history.json').stat().st_size}")
    print(f"bytes trend {(OUT_DIR / 'hyderabad_trend.json').stat().st_size}")
    print(f"cams cities {len(daily)} bytes {(OUT_DIR / 'cams_daily.json').stat().st_size}")


def score_place_days(live, times, series, start, end):
    points = []
    day = start
    while day <= end:
        candidates = [stamp for stamp in times if stamp.date() == day]
        if candidates:
            end_hour = max(candidates)

            def mean(field, hours, minimum, end_hour=end_hour):
                return live.window_mean(times, series[field], end_hour, hours, minimum)[0]

            raw_co = mean("carbon_monoxide", 8, 6)
            scored = live.indicative_aqi({
                "pm2_5": mean("pm2_5", 24, 16),
                "pm10": mean("pm10", 24, 16),
                "no2": mean("nitrogen_dioxide", 24, 16),
                "so2": mean("sulphur_dioxide", 24, 16),
                "co_mg": None if raw_co is None else raw_co / 1000,
                "o3": mean("ozone", 8, 6),
            })
            aqi = scored["indicative_indian_aqi"]
            if aqi is not None:
                points.append([day.isoformat(), aqi])
        day += timedelta(days=1)
    return points


def fetch_cams_daily(live, places):
    """Daily CAMS AQI for each city pin, from 4 Aug 2022. Ozone stays out of the number."""
    fields = ("pm2_5", "pm10", "carbon_monoxide", "nitrogen_dioxide", "sulphur_dioxide", "ozone")
    start = date(2022, 8, 4)
    end = datetime.now(live.KOLKATA).date()
    store = {name: {"times": [], **{field: [] for field in fields}} for name, _, _ in places}
    cursor = start
    try:
        while cursor <= end:
            chunk_end = min(cursor + timedelta(days=89), end)
            query = urllib.parse.urlencode({
                "latitude": ",".join(f"{lat:.5f}" for _, lat, _ in places),
                "longitude": ",".join(f"{lon:.5f}" for _, _, lon in places),
                "hourly": ",".join(fields),
                "timezone": "Asia/Kolkata",
                "start_date": cursor.isoformat(),
                "end_date": chunk_end.isoformat(),
                "domains": "cams_global",
            })
            request = urllib.request.Request(
                live.AIR_QUALITY_URL + "?" + query,
                headers={"User-Agent": "aqi-forecast"},
            )
            with urllib.request.urlopen(request, timeout=90) as response:
                payload = json.load(response)
            bodies = payload if isinstance(payload, list) else [payload]
            if len(bodies) != len(places):
                raise ValueError(f"expected {len(places)} locations, got {len(bodies)}")
            for (name, _, _), body in zip(places, bodies):
                hourly = body["hourly"]
                count = len(hourly["time"])
                if any(len(hourly[field]) != count for field in fields):
                    raise ValueError(f"uneven hourly arrays for {name} {cursor}")
                store[name]["times"].extend(
                    datetime.fromisoformat(stamp).replace(tzinfo=live.KOLKATA) for stamp in hourly["time"]
                )
                for field in fields:
                    store[name][field].extend(hourly[field])
            print(f"cams {cursor.isoformat()} .. {chunk_end.isoformat()}")
            cursor = chunk_end + timedelta(days=1)
    except Exception as exc:
        print(f"CAMS history was not fully fetched ({exc}). The calendar will use what arrived.")
    return {
        name: score_place_days(live, bucket["times"], bucket, start, end)
        for name, bucket in store.items()
        if bucket["times"]
    }


def fetch_hyderabad_cams(live) -> list:
    """Daily CAMS AQI for the Hyderabad city pin, from 4 Aug 2022. Ozone is left out of the number."""
    lat, lon = 17.38405, 78.45636
    start = date(2022, 8, 4)
    end = datetime.now(live.KOLKATA).date()
    times = []
    series = {name: [] for name in ("pm2_5", "pm10", "carbon_monoxide", "nitrogen_dioxide", "sulphur_dioxide", "ozone")}
    cursor = start
    try:
        while cursor <= end:
            chunk_end = min(cursor + timedelta(days=89), end)
            query = urllib.parse.urlencode({
                "latitude": lat,
                "longitude": lon,
                "hourly": ",".join(series),
                "timezone": "Asia/Kolkata",
                "start_date": cursor.isoformat(),
                "end_date": chunk_end.isoformat(),
                "domains": "cams_global",
            })
            request = urllib.request.Request(
                live.AIR_QUALITY_URL + "?" + query,
                headers={"User-Agent": "aqi-forecast"},
            )
            with urllib.request.urlopen(request, timeout=60) as response:
                hourly = json.load(response)["hourly"]
            count = len(hourly["time"])
            if any(len(hourly[name]) != count for name in series):
                raise ValueError(f"uneven hourly arrays for {cursor}")
            times.extend(datetime.fromisoformat(stamp).replace(tzinfo=live.KOLKATA) for stamp in hourly["time"])
            for name in series:
                series[name].extend(hourly[name])
            cursor = chunk_end + timedelta(days=1)
    except Exception as exc:
        print(f"CAMS history was not fully fetched ({exc}). The trend will use what arrived.")
    if not times:
        return []

    points = []
    day = start
    while day <= end:
        candidates = [stamp for stamp in times if stamp.date() == day]
        if candidates:
            end_hour = max(candidates)
            def mean(field, hours, minimum, end_hour=end_hour):
                return live.window_mean(times, series[field], end_hour, hours, minimum)[0]
            scored = live.indicative_aqi({
                "pm2_5": mean("pm2_5", 24, 16),
                "pm10": mean("pm10", 24, 16),
                "no2": mean("nitrogen_dioxide", 24, 16),
                "so2": mean("sulphur_dioxide", 24, 16),
                "co_mg": (None if (raw := mean("carbon_monoxide", 8, 6)) is None else raw / 1000),
                "o3": mean("ozone", 8, 6),
            })
            aqi = scored["indicative_indian_aqi"]
            if aqi is not None:
                points.append([day.isoformat(), aqi])
        day += timedelta(days=1)
    return points


def summarize_hyderabad(archive_points, model_points) -> dict:
    by_date = {}
    for day, aqi in archive_points + model_points:
        by_date[day] = aqi

    def mean_of(months):
        values = [aqi for day, aqi in by_date.items() if int(day[5:7]) in months]
        if len(values) < 30:
            return None
        return round(sum(values) / len(values))

    winter = mean_of({12, 1, 2})
    monsoon = mean_of({6, 7, 8, 9})
    if winter is not None and monsoon is not None:
        takeaway = (
            f"Days in December–February average {winter}. "
            f"Days in June–September average {monsoon}."
        )
    else:
        takeaway = ""

    before = [aqi for day, aqi in by_date.items() if "2020-02-01" <= day <= "2020-03-24"]
    during = [aqi for day, aqi in by_date.items() if "2020-03-25" <= day <= "2020-05-31"]
    lockdown = None
    if len(before) >= 20 and len(during) >= 20:
        before_mean = round(sum(before) / len(before))
        during_mean = round(sum(during) / len(during))
        if during_mean < before_mean:
            lockdown = {
                "date": "2020-03-25",
                "before": before_mean,
                "during": during_mean,
                "text": (
                    f"25 Mar–31 May 2020 averaged {during_mean}, "
                    f"against {before_mean} from 1 Feb–24 Mar."
                ),
            }

    cells = {}
    grouped = {}
    for day, aqi in by_date.items():
        grouped.setdefault(day[:7], []).append(aqi)
    for key, values in grouped.items():
        if len(values) >= 15:
            cells[key] = round(sum(values) / len(values))

    years = list(range(2015, datetime.now().year + 1))
    return {
        "archive": archive_points,
        "model": model_points,
        "gap": ["2020-07-02", "2022-08-03"],
        "lockdown": lockdown,
        "heatmap": {"years": years, "cells": cells},
        "takeaway": takeaway,
    }


if __name__ == "__main__":
    main()
