"""Monthly and yearly AQI from CAMS hourly history.

Queries Open-Meteo cams_global for every city pin. Each local day becomes an
Indian National AQI (24-hour means, CO over 8 hours, ozone left out) and a US
AQI from the 24-hour PM2.5 and PM10 means. Those days are averaged by month
and by year. No API key.

A later run without --full refreshes the current year only, so a daily job
can update the months in progress without downloading the whole archive.
"""

import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "aqi-forecast"))
import fetch_live_aqi as live  # noqa: E402

LOCATIONS = ROOT / "website" / "data" / "locations.json"
OUT = ROOT / "website" / "data" / "monthly_aqi.json"
CACHE = Path("/tmp/cams_month_daily.json")
KOLKATA = ZoneInfo("Asia/Kolkata")
ARCHIVE_START = date(2022, 8, 4)
FIELDS = ("pm2_5", "pm10", "carbon_monoxide", "nitrogen_dioxide", "sulphur_dioxide", "ozone")

US_PM25 = [
    (0, 9.0, 0, 50), (9.1, 35.4, 51, 100), (35.5, 55.4, 101, 150),
    (55.5, 125.4, 151, 200), (125.5, 225.4, 201, 300), (225.5, 325.4, 301, 500),
]
US_PM10 = [
    (0, 54, 0, 50), (55, 154, 51, 100), (155, 254, 101, 150),
    (255, 354, 151, 200), (355, 424, 201, 300), (425, 604, 301, 500),
]


def epa_index(concentration, breaks):
    if concentration is None or concentration < 0:
        return None
    first = breaks[0]
    if concentration <= first[1]:
        return (first[3] - first[2]) / (first[1] - first[0]) * (concentration - first[0]) + first[2]
    for band in breaks[1:]:
        if concentration <= band[1]:
            conc = max(concentration, band[0])
            return (band[3] - band[2]) / (band[1] - band[0]) * (conc - band[0]) + band[2]
    last = breaks[-1]
    return (last[3] - last[2]) / (last[1] - last[0]) * (concentration - last[0]) + last[2]


def cities():
    rows = json.loads(LOCATIONS.read_text(encoding="utf-8"))
    found = []
    for row in rows:
        if row.get("place_type") != "city":
            continue
        found.append((row["place_name"], float(row["latitude"]), float(row["longitude"])))
    return found


def fetch_json(url):
    delay = 2
    last = None
    for _ in range(5):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "aqi-forecast"})
            with urllib.request.urlopen(request, timeout=120) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            last = exc
            if exc.code not in (429, 500, 502, 503, 504):
                raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            last = exc
        time.sleep(delay)
        delay = min(delay * 2, 30)
    raise SystemExit(f"Open-Meteo did not respond ({last}).")


def mean_of(values, minimum):
    picked = [value for value in values if value is not None]
    if len(picked) < minimum:
        return None
    return sum(picked) / len(picked)


def cap_sub(concentration, knots):
    """CPCB and EPA both stop the published index at 500."""
    value = live.sub_index(concentration, knots)
    if value is None:
        return None
    return min(500.0, value)


def score_day(hours):
    """hours is a list of 24 values (or fewer) in clock order, for one pollutant."""
    pm25 = mean_of(hours["pm2_5"], 16)
    pm10 = mean_of(hours["pm10"], 16)
    no2 = mean_of(hours["nitrogen_dioxide"], 16)
    so2 = mean_of(hours["sulphur_dioxide"], 16)
    co_tail = hours["carbon_monoxide"][-8:]
    co = mean_of(co_tail, 6)
    co_mg = None if co is None else co / 1000
    subs = {
        "PM2.5": cap_sub(pm25, live.PM25_KNOTS),
        "PM10": cap_sub(pm10, live.PM10_KNOTS),
        "NO2": cap_sub(no2, live.NO2_KNOTS),
        "SO2": cap_sub(so2, live.SO2_KNOTS),
        "CO": cap_sub(co_mg, live.CO_KNOTS),
    }
    available = {name: value for name, value in subs.items() if value is not None}
    has_particulate = "PM2.5" in available or "PM10" in available
    indian = None
    if len(available) >= live.MIN_POLLUTANTS and has_particulate:
        indian = min(500, live.round_half_up(max(available.values())))
    us_parts = [epa_index(pm25, US_PM25), epa_index(pm10, US_PM10)]
    us_parts = [min(500.0, value) for value in us_parts if value is not None]
    us = None if not us_parts else min(500, live.round_half_up(max(us_parts)))
    return indian, us


def absorb(store, names, body, now):
    bodies = body if isinstance(body, list) else [body]
    if len(bodies) != len(names):
        raise SystemExit(f"Open-Meteo returned {len(bodies)} places, expected {len(names)}.")
    for name, payload in zip(names, bodies):
        hourly = payload["hourly"]
        bucket = defaultdict(lambda: {field: [] for field in FIELDS})
        for index, stamp in enumerate(hourly["time"]):
            moment = datetime.fromisoformat(stamp).replace(tzinfo=KOLKATA)
            if moment > now:
                continue
            day = moment.date().isoformat()
            for field in FIELDS:
                bucket[day][field].append(hourly[field][index])
        city = store.setdefault(name, {"in": {}, "us": {}})
        for day, hours in bucket.items():
            indian, us = score_day(hours)
            if indian is not None:
                city["in"][day] = indian
            if us is not None:
                city["us"][day] = us


def chunks(start, end, days):
    cursor = start
    while cursor <= end:
        stop = min(cursor + timedelta(days=days - 1), end)
        yield cursor, stop
        cursor = stop + timedelta(days=1)


def pull(store, places, start, end):
    now = datetime.now(KOLKATA)
    groups = [places[index:index + 12] for index in range(0, len(places), 12)]
    jobs = [(group, left, right) for group in groups for left, right in chunks(start, end, 80)]
    print(f"{len(jobs)} requests, {len(places)} cities, {start} to {end}", flush=True)
    for number, (group, left, right) in enumerate(jobs, start=1):
        names = [name for name, _, _ in group]
        query = urllib.parse.urlencode({
            "latitude": ",".join(f"{lat:.5f}" for _, lat, _ in group),
            "longitude": ",".join(f"{lon:.5f}" for _, _, lon in group),
            "hourly": ",".join(FIELDS),
            "timezone": "Asia/Kolkata",
            "start_date": left.isoformat(),
            "end_date": right.isoformat(),
            "domains": "cams_global",
        })
        payload = fetch_json(live.AIR_QUALITY_URL + "?" + query)
        absorb(store, names, payload, now)
        if number % 5 == 0 or number == len(jobs):
            CACHE.write_text(json.dumps(store), encoding="utf-8")
            print(f"  {number}/{len(jobs)} through {right.isoformat()}", flush=True)


def pack_scale(days, years):
    packed = {}
    for year in years:
        months = []
        total = 0
        count = 0
        for month in range(1, 13):
            prefix = f"{year}-{month:02d}"
            values = [min(500, value) for key, value in days.items() if key.startswith(prefix)]
            if not values:
                months.append(None)
                continue
            months.append(live.round_half_up(sum(values) / len(values)))
            total += sum(values)
            count += len(values)
        packed[str(year)] = {
            "m": months,
            "y": None if count == 0 else live.round_half_up(total / count),
        }
    return packed


def write_out(store, start, end):
    years = list(range(start.year, end.year + 1))
    current = end.year
    full = [year for year in years if year < current]
    payload = {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "defaultYear": max(full) if full else current,
        "toDate": current,
        "years": years,
        "places": {},
    }
    for name in sorted(store):
        payload["places"][name] = {
            "in": pack_scale(store[name]["in"], years),
            "us": pack_scale(store[name]["us"], years),
        }
    OUT.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {OUT.name} {start} .. {end} cities {len(store)} bytes {OUT.stat().st_size}", flush=True)


def main() -> None:
    live.check_breakpoint_example()
    sample = epa_index(12, US_PM25)
    if sample is None or abs(sample - 56.4) > 0.2:
        raise SystemExit(f"US PM2.5 check failed: 12 µg/m³ gave {sample}, expected about 56.")
    places = cities()
    if len(places) < 60:
        raise SystemExit(f"Expected the city pins, found {len(places)}.")
    end = datetime.now(KOLKATA).date()
    if "--repack" in sys.argv:
        if not CACHE.exists():
            raise SystemExit("No daily cache to repack. Run with --full first.")
        store = json.loads(CACHE.read_text(encoding="utf-8"))
        write_out(store, ARCHIVE_START, end)
        return
    full = "--full" in sys.argv or not OUT.exists()
    if CACHE.exists() and "--fresh" not in sys.argv:
        store = json.loads(CACHE.read_text(encoding="utf-8"))
        print(f"resuming {len(store)} cities from cache", flush=True)
    else:
        store = {}
    if full:
        pull(store, places, ARCHIVE_START, end)
        write_out(store, ARCHIVE_START, end)
        return
    existing = json.loads(OUT.read_text(encoding="utf-8"))
    year = end.year
    start = max(ARCHIVE_START, date(year, 1, 1))
    pull(store, places, start, end)
    # Keep earlier years already on disk. Replace the refreshed year from this run.
    for name, _, _ in places:
        previous = existing["places"].get(name, {"in": {}, "us": {}})
        fresh = store.get(name, {"in": {}, "us": {}})
        for scale in ("in", "us"):
            packed = pack_scale(fresh[scale], [year])
            previous.setdefault(scale, {}).update(packed)
        existing["places"][name] = previous
    existing["end"] = end.isoformat()
    existing["toDate"] = year
    if year not in existing["years"]:
        existing["years"].append(year)
    OUT.write_text(json.dumps(existing, separators=(",", ":")), encoding="utf-8")
    print(f"updated {year} through {end.isoformat()}", flush=True)


if __name__ == "__main__":
    main()
