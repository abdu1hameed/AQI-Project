"""OpenAQ v3 snapshot for map cities and their areas.

Reads OPENAQ_API_KEY from the environment. If it is missing, exits
without changing any file. The key is sent only as a request header.
It is not printed and it is not written into the JSON.

One locations query per city, then /locations/{id}/latest for a few
stations from that response. Requests are sequential, about 1.1s apart.
A city that fails is skipped. Whatever was collected is still written.
"""

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT_PATH = ROOT / "website" / "data" / "openaq_latest.json"
LOCATIONS_PATH = ROOT / "website" / "data" / "locations.json"
AREAS_PATH = ROOT / "website" / "data" / "areas.json"
KOLKATA = ZoneInfo("Asia/Kolkata")
API = "https://api.openaq.org/v3"
FRESH = timedelta(hours=24)
GAP = 1.1
BUDGET = 9 * 60
LATEST_CAP = 5
_last = 0.0
_not_before = 0.0
_requests = 0
_started = 0.0


def km(lat1, lon1, lat2, lon2):
    p1, p2 = radians(lat1), radians(lat2)
    dp, dl = radians(lat2 - lat1), radians(lon2 - lon1)
    h = sin(dp / 2) ** 2 + cos(p1) * cos(p2) * sin(dl / 2) ** 2
    return 2 * 6371 * asin(sqrt(h))


def median(values):
    nums = sorted(value for value in values if value is not None)
    if not nums:
        return None
    mid = len(nums) // 2
    if len(nums) % 2:
        return nums[mid]
    return (nums[mid - 1] + nums[mid]) / 2


def header(headers, name):
    if not headers:
        return None
    return headers.get(name)


def wait_seconds(headers, attempt):
    retry_after = header(headers, "Retry-After")
    if retry_after:
        try:
            return min(90, max(GAP, float(retry_after)))
        except ValueError:
            try:
                when = parsedate_to_datetime(retry_after)
                if when.tzinfo is None:
                    when = when.replace(tzinfo=timezone.utc)
                return min(90, max(GAP, (when - datetime.now(timezone.utc)).total_seconds()))
            except (TypeError, ValueError, OverflowError):
                pass
    reset = header(headers, "x-ratelimit-reset") or header(headers, "X-RateLimit-Reset")
    if reset:
        try:
            value = float(reset)
            if value > 1_000_000_000:
                return min(90, max(GAP, value - time.time()))
            return min(90, max(GAP, value))
        except ValueError:
            pass
    return min(60, GAP * (2 ** attempt))


def note_budget(headers):
    global _not_before
    remaining = header(headers, "x-ratelimit-remaining") or header(headers, "X-RateLimit-Remaining")
    if remaining is None:
        return
    try:
        left = int(float(remaining))
    except ValueError:
        return
    if left > 1:
        return
    pause = wait_seconds(headers, 1)
    _not_before = max(_not_before, time.monotonic() + pause)


def wait_turn():
    global _last
    hold = max(_not_before, _last + GAP) - time.monotonic()
    if hold > 0:
        time.sleep(hold)
    _last = time.monotonic()


def over_budget():
    return _started and time.monotonic() - _started > BUDGET


def get_json(url, key):
    global _requests, _not_before
    request = urllib.request.Request(url, headers={
        "X-API-Key": key,
        "Accept": "application/json",
        "User-Agent": "nexora-aqi",
    })
    last_error = None
    for attempt in range(5):
        if over_budget():
            raise TimeoutError("time budget")
        wait_turn()
        _requests += 1
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                note_budget(response.headers)
                return json.load(response)
        except urllib.error.HTTPError as exc:
            last_error = exc
            if exc.code == 401:
                raise SystemExit("OpenAQ rejected the API key (HTTP 401).") from None
            if exc.code == 429 or exc.code >= 500:
                delay = wait_seconds(exc.headers, attempt + 1)
                print(f"HTTP {exc.code}, waiting {delay:.0f}s")
                _not_before = max(_not_before, time.monotonic() + delay)
                if attempt < 4:
                    continue
            raise
        except urllib.error.URLError as exc:
            last_error = exc
            delay = min(30, GAP * (2 ** (attempt + 1)))
            print(f"Request failed, waiting {delay:.0f}s")
            _not_before = max(_not_before, time.monotonic() + delay)
            if attempt < 4:
                continue
            raise
    raise last_error or urllib.error.URLError("OpenAQ did not respond")


def load_targets():
    places = json.loads(LOCATIONS_PATH.read_text(encoding="utf-8"))
    areas_doc = json.loads(AREAS_PATH.read_text(encoding="utf-8"))
    by_city = areas_doc.get("cities") or {}
    cities = []
    for place in places:
        if place.get("place_type") != "city":
            continue
        name = place["place_name"]
        areas = []
        for area in by_city.get(name) or []:
            distance = km(place["latitude"], place["longitude"], area["latitude"], area["longitude"])
            if distance > 60:
                continue
            areas.append({
                "key": f"{name}|{area['match']}",
                "name": area.get("name") or "",
                "lat": area["latitude"],
                "lon": area["longitude"],
            })
        cities.append({
            "name": name,
            "lat": place["latitude"],
            "lon": place["longitude"],
            "areas": areas,
        })
    return cities


def is_fresh(stamp, now=None):
    """True when stamp is timezone-aware UTC (or naive UTC) and within the last 24 hours."""
    if stamp is None:
        return False
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    else:
        stamp = stamp.astimezone(timezone.utc)
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    age = now - stamp
    return -timedelta(hours=1) <= age <= FRESH


def sensor_parameter(sensor):
    parameter = sensor.get("parameter") or {}
    if isinstance(parameter, dict):
        name = str(parameter.get("name") or "")
        units = str(parameter.get("units") or "")
    else:
        name, units = str(parameter), ""
    name = name.lower().replace(".", "")
    if name not in ("pm25", "pm10"):
        raw = str(sensor.get("name") or "").lower().replace(".", "")
        if "pm25" in raw:
            name = "pm25"
        elif "pm10" in raw:
            name = "pm10"
        else:
            name = ""
    return name, units


def sensor_params(sensors):
    """Map sensor id to (parameter name, units) from a location's sensors array."""
    mapping = {}
    for sensor in sensors or []:
        sid = sensor.get("id")
        if sid is None:
            continue
        name, units = sensor_parameter(sensor)
        if name:
            mapping[int(sid)] = (name, units)
    return mapping


def parse_locations(payload):
    found = []
    stale = 0
    now = datetime.now(timezone.utc)
    for item in payload.get("results") or []:
        coords = item.get("coordinates") or {}
        lat, lon = coords.get("latitude"), coords.get("longitude")
        if item.get("id") is None or lat is None or lon is None:
            continue
        last = parse_time((item.get("datetimeLast") or {}).get("utc"))
        if last is not None and not is_fresh(last, now):
            stale += 1
            continue
        params = sensor_params(item.get("sensors"))
        found.append({
            "id": item["id"],
            "name": item.get("name") or "",
            "lat": float(lat),
            "lon": float(lon),
            "sensor_params": params,
            "datetime_last": last,
            "has_pm": any(name in ("pm25", "pm10") for name, _units in params.values()),
        })
    return found, stale


def choose_stations(locations, city):
    chosen = []
    seen = set()

    def add(station):
        if station["id"] in seen or len(chosen) >= LATEST_CAP:
            return
        seen.add(station["id"])
        chosen.append(station)

    if not locations:
        return chosen
    by_city = sorted(locations, key=lambda station: km(city["lat"], city["lon"], station["lat"], station["lon"]))
    add(by_city[0])
    for area in city["areas"]:
        if len(chosen) >= LATEST_CAP:
            break
        nearest_station = min(locations, key=lambda station: km(area["lat"], area["lon"], station["lat"], station["lon"]))
        if km(area["lat"], area["lon"], nearest_station["lat"], nearest_station["lon"]) <= 15:
            add(nearest_station)
    for station in by_city:
        if len(chosen) >= LATEST_CAP:
            break
        if km(city["lat"], city["lon"], station["lat"], station["lon"]) <= 20:
            add(station)
    return chosen


def parse_time(stamp):
    if not stamp:
        return None
    text = str(stamp).replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def readings_from_latest(rows, sensors, fallback_time, now=None):
    """Latest rows identify the pollutant by sensorsId, not by name."""
    values = {}
    updated = None
    now = now or datetime.now(timezone.utc)
    non_pm = 0
    unknown = 0
    for row in rows or []:
        if row.get("value") is None:
            continue
        sid = row.get("sensorsId")
        known = False
        name, units = ("", "")
        if sid is not None:
            try:
                name, units = sensors.get(int(sid), ("", ""))
                known = int(sid) in sensors
            except (TypeError, ValueError):
                name, units = ("", "")
        if name not in ("pm25", "pm10"):
            raw = row.get("parameter")
            if isinstance(raw, dict):
                name = str(raw.get("name") or "").lower().replace(".", "")
                units = units or str(raw.get("units") or "")
                known = known or bool(name)
        if name not in ("pm25", "pm10"):
            if known:
                non_pm += 1
            else:
                unknown += 1
            continue
        if units and "µg" not in units.lower() and "ug" not in units.lower():
            continue
        value = float(row["value"])
        if value < 0 or value > 2000:
            continue
        stamp = parse_time((row.get("datetime") or {}).get("utc")) or fallback_time
        if not is_fresh(stamp, now):
            continue
        values[name] = value
        if updated is None or (stamp and stamp > updated):
            updated = stamp
    if "pm25" not in values and "pm10" not in values:
        return None, non_pm, unknown
    return {"pm25": values.get("pm25"), "pm10": values.get("pm10"), "updated": updated}, non_pm, unknown


def latest_values(station, key):
    payload = get_json(f"{API}/locations/{station['id']}/latest", key)
    reading, non_pm, unknown = readings_from_latest(
        payload.get("results") or [],
        station.get("sensor_params") or {},
        station.get("datetime_last"),
    )
    return reading, len(payload.get("results") or []), non_pm, unknown


def plausible(name, value):
    if value is None:
        return None
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    limit = 600 if name == "pm25" else 1000
    if value <= 0 or value > limit:
        return None
    return value


def without_spikes(pairs):
    """Drop a station value more than 4x the median of the other stations."""
    kept = list(pairs)
    changed = True
    while changed and len(kept) >= 2:
        changed = False
        survivors = []
        for index, item in enumerate(kept):
            others = [other[1] for other_index, other in enumerate(kept) if other_index != index]
            mid = median(others)
            if mid and mid > 0 and item[1] > 4 * mid:
                changed = True
                continue
            survivors.append(item)
        kept = survivors
    return kept


def clean_stations(stations):
    dropped = 0
    for station in stations:
        for name in ("pm25", "pm10"):
            raw = station.get(name)
            cleaned = plausible(name, raw)
            if raw is not None and cleaned is None:
                dropped += 1
            station[name] = cleaned
    for name in ("pm25", "pm10"):
        pairs = [(station, station[name]) for station in stations if station.get(name) is not None]
        kept_ids = {id(station) for station, _value in without_spikes(pairs)}
        for station, _value in pairs:
            if id(station) not in kept_ids:
                station[name] = None
                dropped += 1
    kept = [station for station in stations if station.get("pm25") is not None or station.get("pm10") is not None]
    return kept, dropped


def nearest_measured(stations, lat, lon, limit, radius_km):
    ranked = []
    for station in stations:
        if station.get("pm25") is None and station.get("pm10") is None:
            continue
        distance = km(lat, lon, station["lat"], station["lon"])
        if distance <= radius_km:
            ranked.append((distance, station))
    ranked.sort(key=lambda item: item[0])
    return [station for _, station in ranked[:limit]]


def row_from(stations, label):
    if not stations:
        return None
    pm25 = median(station.get("pm25") for station in stations)
    pm10 = median(station.get("pm10") for station in stations)
    if pm25 is None and pm10 is None:
        return None
    updated = max(station["updated"] for station in stations if station.get("updated"))
    return {
        "station": label or stations[0]["name"],
        "stations_used": len(stations),
        "pm25": round(pm25, 1) if pm25 is not None else None,
        "pm10": round(pm10, 1) if pm10 is not None else None,
        "updated": updated.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def fetch_city(city, key):
    query = urllib.parse.urlencode({
        "coordinates": f"{city['lat']:.4f},{city['lon']:.4f}",
        "radius": 25000,
        "iso": "IN",
        "parameters_id": 2,
        "limit": 100,
    })
    payload = get_json(f"{API}/locations?{query}", key)
    locations, stale = parse_locations(payload)
    pm_locations = [station for station in locations if station["has_pm"]]
    # A location list without a sensors array cannot be matched; keep those and learn from latest.
    pool = pm_locations or locations
    measured = []
    sample = "none"
    latest_rows = 0
    non_pm = 0
    unknown = 0
    for station in choose_stations(pool, city):
        try:
            reading, rows, gases, missed = latest_values(station, key)
        except urllib.error.HTTPError as exc:
            print(f"{city['name']}: station HTTP {exc.code}")
            continue
        latest_rows += rows
        non_pm += gases
        unknown += missed
        if not reading:
            continue
        station.update(reading)
        measured.append(station)
        if sample == "none" and reading.get("updated"):
            shown = reading.get("pm25")
            label = "pm25" if shown is not None else "pm10"
            if shown is None:
                shown = reading.get("pm10")
            sample = f"{reading['updated'].strftime('%Y-%m-%dT%H:%M:%SZ')} {label}={shown}"
    measured, dropped = clean_stations(measured)
    print(
        f"{city['name']}: {len(locations)} locations, {len(pm_locations)} with pm25/pm10, "
        f"{stale} stale, latest rows {latest_rows}, non-PM {non_pm}, unknown ids {unknown}, "
        f"dropped {dropped} bad readings, sample {sample}"
    )
    nearby = nearest_measured(measured, city["lat"], city["lon"], 5, 25)
    city_row = row_from(nearby, nearby[0]["name"] if nearby else "")
    area_rows = {}
    for area in city["areas"]:
        match = nearest_measured(measured, area["lat"], area["lon"], 1, 15)
        area_row = row_from(match, match[0]["name"] if match else "")
        if area_row:
            area_rows[area["key"]] = area_row
    return city_row, area_rows


def write_snapshot(city_rows, area_rows):
    payload = {
        "fetched_at": datetime.now(KOLKATA).isoformat(timespec="seconds"),
        "source": "OpenAQ",
        "cities": city_rows,
        "areas": area_rows,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    global _started
    import os
    key = os.environ.get("OPENAQ_API_KEY", "").strip()
    if not key:
        print("OPENAQ_API_KEY is not set. Leaving the OpenAQ file unchanged.")
        return
    cities = load_targets()
    _started = time.monotonic()
    city_rows = {}
    area_rows = {}
    failed = []
    for city in cities:
        if over_budget():
            print("Stopped early to stay within the time budget.")
            break
        try:
            city_row, found_areas = fetch_city(city, key)
        except SystemExit:
            if city_rows or area_rows:
                write_snapshot(city_rows, area_rows)
                print(f"Wrote partial snapshot: {len(city_rows)} cities, {len(area_rows)} areas.")
            raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            reason = getattr(exc, "reason", None) or exc
            print(f"{city['name']}: skipped ({reason})")
            failed.append(city["name"])
            continue
        if city_row:
            city_rows[city["name"]] = city_row
        area_rows.update(found_areas)
    if not city_rows and not area_rows:
        print(f"OpenAQ returned no fresh station readings ({len(failed)} cities skipped, {_requests} requests). Leaving the file unchanged.")
        if failed:
            raise SystemExit(1)
        return
    write_snapshot(city_rows, area_rows)
    print(
        f"Wrote {len(city_rows)} OpenAQ cities and {len(area_rows)} areas "
        f"({_requests} requests, {len(failed)} cities skipped)."
    )


if __name__ == "__main__":
    main()
