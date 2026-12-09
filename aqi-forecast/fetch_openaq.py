"""OpenAQ v3 snapshot for map cities and their areas.

Reads OPENAQ_API_KEY from the environment. If it is missing, exits
without changing any file. The key is sent only as a request header.
It is not printed and it is not written into the JSON.

When WAQI_TOKEN is set, the WAQI city feed is a cross-check, and it
fills a city that has no fresh OpenAQ median. The token stays in the
request URL and is never printed, logged, or written out.

One paginated locations query per pollutant per city, then each active
station's sensors. Requests to OpenAQ are sequential, about 1.1s apart.
A station reading older than 3 hours is ignored. The city value is the
median of every valid station inside 25 km. A city that fails is skipped.
Whatever was collected is still written, and a previous city value is
kept when it is still under 12 hours old.
"""

import json
import os
import re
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
WAQI_API = "https://api.waqi.info/feed"
READING_MAX = timedelta(hours=3)
KEEP_MAX = timedelta(hours=12)
CITY_RADIUS_KM = 25
AREA_RADIUS_KM = 15
PAGE_LIMIT = 1000
GAP = 1.1
BUDGET = 22 * 60
PRIORITY = {
    "Delhi": 0,
    "Noida": 1,
    "Gurugram": 1,
    "Ghaziabad": 1,
    "Faridabad": 1,
    "Mumbai": 2,
    "Kolkata": 2,
    "Chennai": 2,
    "Bengaluru": 2,
    "Hyderabad": 2,
    "Lucknow": 3,
    "Patna": 3,
    "Ahmedabad": 3,
    "Pune": 3,
    "Jaipur": 3,
}
US_PM25 = (
    (0.0, 9.0, 0, 50),
    (9.1, 35.4, 51, 100),
    (35.5, 55.4, 101, 150),
    (55.5, 125.4, 151, 200),
    (125.5, 225.4, 201, 300),
    (225.5, 325.4, 301, 500),
)
US_PM10 = (
    (0, 54, 0, 50),
    (55, 154, 51, 100),
    (155, 254, 101, 150),
    (255, 354, 151, 200),
    (355, 424, 201, 300),
    (425, 604, 301, 500),
)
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


def redact(text):
    """Remove API keys from a message before it is printed."""
    cleaned = "" if text is None else str(text)
    for name in ("OPENAQ_API_KEY", "WAQI_TOKEN", "DATA_GOV_IN_API_KEY"):
        secret = os.environ.get(name, "").strip()
        if secret:
            cleaned = cleaned.replace(secret, "***")
    cleaned = re.sub(r"([?&]token=)[^&\s\"']+", r"\1***", cleaned, flags=re.I)
    cleaned = re.sub(r"(X-API-Key['\"]?\s*[:=]\s*)\S+", r"\1***", cleaned, flags=re.I)
    return cleaned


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
    cities.sort(key=lambda city: (PRIORITY.get(city["name"], 9), city["name"]))
    return cities


def as_utc(stamp):
    if stamp.tzinfo is None:
        return stamp.replace(tzinfo=timezone.utc)
    return stamp.astimezone(timezone.utc)


def age_ok(stamp, window, now=None):
    """True when stamp is within window, allowing an hour of clock skew."""
    if stamp is None:
        return False
    stamp = as_utc(stamp)
    now = now or datetime.now(timezone.utc)
    now = as_utc(now)
    age = now - stamp
    return -timedelta(hours=1) <= age <= window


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
    """Map sensor id to (parameter name, units). Non-PM sensors stay in the map."""
    mapping = {}
    for sensor in sensors or []:
        sid = sensor.get("id")
        if sid is None:
            continue
        name, units = sensor_parameter(sensor)
        if not name:
            parameter = sensor.get("parameter") or {}
            if isinstance(parameter, dict):
                name = str(parameter.get("name") or "").lower().replace(".", "")
                units = units or str(parameter.get("units") or "")
            else:
                name = str(parameter).lower().replace(".", "")
        if name:
            try:
                mapping[int(sid)] = (name, units)
            except (TypeError, ValueError):
                continue
    return mapping


def units_ok(units):
    if not units:
        return True
    text = units.lower().replace("μ", "µ")
    return "µg" in text or "ug" in text or "microgram" in text


def parse_locations(payload, city, now=None):
    found = []
    stale = 0
    now = now or datetime.now(timezone.utc)
    for item in payload.get("results") or []:
        if item.get("isMobile"):
            continue
        coords = item.get("coordinates") or {}
        lat, lon = coords.get("latitude"), coords.get("longitude")
        if item.get("id") is None or lat is None or lon is None:
            continue
        country = item.get("country") or {}
        if isinstance(country, dict) and country.get("code") not in (None, "", "IN"):
            continue
        try:
            lat, lon = float(lat), float(lon)
        except (TypeError, ValueError):
            continue
        distance = km(city["lat"], city["lon"], lat, lon)
        if distance > CITY_RADIUS_KM + 0.05:
            continue
        last = parse_time((item.get("datetimeLast") or {}).get("utc"))
        if last is not None and not age_ok(last, READING_MAX, now):
            stale += 1
            continue
        params = sensor_params(item.get("sensors"))
        found.append({
            "id": item["id"],
            "name": item.get("name") or "",
            "lat": lat,
            "lon": lon,
            "distance": distance,
            "sensor_params": params,
            "datetime_last": last,
            "is_monitor": bool(item.get("isMonitor")),
            "has_pm": any(name in ("pm25", "pm10") for name, _units in params.values()),
        })
    return found, stale


def more_pages(result_count, found, page, limit=PAGE_LIMIT):
    """True when this page was full and the API reports further rows."""
    if result_count < limit:
        return False
    try:
        total = int(found)
    except (TypeError, ValueError):
        return True
    return page * limit < total


def load_locations(city, key):
    """Every PM location inside 25 km, following pages until the API is exhausted."""
    found = []
    seen = set()
    stale = 0
    reported = 0
    for parameter_id in ("2", "1"):
        page = 1
        while page <= 20:
            if over_budget():
                return found, stale, reported
            query = urllib.parse.urlencode({
                "coordinates": f"{city['lat']:.4f},{city['lon']:.4f}",
                "radius": 25000,
                "iso": "IN",
                "parameters_id": parameter_id,
                "limit": PAGE_LIMIT,
                "page": page,
            })
            payload = get_json(f"{API}/locations?{query}", key)
            meta = payload.get("meta") or {}
            try:
                reported = max(reported, int(meta.get("found") or 0))
            except (TypeError, ValueError):
                pass
            results = payload.get("results") or []
            batch, batch_stale = parse_locations(payload, city)
            stale += batch_stale
            for station in batch:
                if station["id"] in seen:
                    continue
                seen.add(station["id"])
                found.append(station)
            if not more_pages(len(results), meta.get("found"), page):
                break
            page += 1
        else:
            print(f"{city['name']}: stopped location pages for parameter {parameter_id} at page 20")
    found.sort(key=lambda station: station["distance"])
    return found, stale, reported


def parse_time(stamp):
    if not stamp:
        return None
    text = str(stamp).strip().replace("Z", "+00:00")
    if " " in text and "T" not in text:
        text = text.replace(" ", "T", 1)
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return as_utc(parsed)


def reading_from_buckets(buckets):
    values = {}
    updated = None
    for name, samples in buckets.items():
        if not samples:
            continue
        values[name] = median(sample[1] for sample in samples)
        stamps = [sample[0] for sample in samples if sample[0] is not None]
        if stamps:
            newest = max(stamps)
            if updated is None or newest > updated:
                updated = newest
    if "pm25" not in values and "pm10" not in values:
        return None
    return {"pm25": values.get("pm25"), "pm10": values.get("pm10"), "updated": updated}


def readings_from_sensors(sensors, now=None):
    """Read PM from each sensor's own latest value.

    Returns (reading or None, complete). complete is false when this payload
    has no latest field, so the caller can fall back to /latest.
    """
    sensors = [sensor for sensor in (sensors or []) if isinstance(sensor, dict)]
    if not any("latest" in sensor for sensor in sensors):
        return None, False
    now = now or datetime.now(timezone.utc)
    buckets = {"pm25": [], "pm10": []}
    for sensor in sensors:
        name, units = sensor_parameter(sensor)
        if name not in ("pm25", "pm10"):
            continue
        if not units_ok(units):
            continue
        latest = sensor.get("latest") or {}
        if latest.get("value") is None:
            continue
        try:
            value = float(latest["value"])
        except (TypeError, ValueError):
            continue
        if value < 0 or value > 2000:
            continue
        stamp = parse_time((latest.get("datetime") or {}).get("utc"))
        if not age_ok(stamp, READING_MAX, now):
            continue
        buckets[name].append((stamp, value))
    return reading_from_buckets(buckets), True


def readings_from_latest(rows, sensors, now=None):
    """Latest rows identify the pollutant by sensorsId. The newest row wins per sensor."""
    now = now or datetime.now(timezone.utc)
    per_sensor = {}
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
                sid = int(sid)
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
        if not units_ok(units):
            continue
        try:
            value = float(row["value"])
        except (TypeError, ValueError):
            continue
        if value < 0 or value > 2000:
            continue
        stamp = parse_time((row.get("datetime") or {}).get("utc"))
        if not age_ok(stamp, READING_MAX, now):
            continue
        key = (name, sid)
        previous = per_sensor.get(key)
        if previous is not None and previous[0] is not None and stamp is not None and stamp < previous[0]:
            continue
        per_sensor[key] = (stamp, value)
    buckets = {"pm25": [], "pm10": []}
    for (name, _sid), sample in per_sensor.items():
        buckets[name].append(sample)
    if not buckets["pm25"] and not buckets["pm10"]:
        return None, non_pm, unknown
    return reading_from_buckets(buckets), non_pm, unknown


def latest_values(station, key):
    sensor_payload = get_json(f"{API}/locations/{station['id']}/sensors", key)
    sensors = sensor_payload.get("results") or []
    reading, complete = readings_from_sensors(sensors)
    if complete:
        return reading, len(sensors), 0, 0
    mapping = sensor_params(sensors) or station.get("sensor_params") or {}
    latest_payload = get_json(f"{API}/locations/{station['id']}/latest?limit=1000", key)
    reading, non_pm, unknown = readings_from_latest(latest_payload.get("results") or [], mapping)
    rows = len(latest_payload.get("results") or [])
    return reading, rows, non_pm, unknown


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


def nearest_measured(stations, lat, lon, radius_km, limit=None):
    ranked = []
    for station in stations:
        if station.get("pm25") is None and station.get("pm10") is None:
            continue
        distance = km(lat, lon, station["lat"], station["lon"])
        if distance <= radius_km:
            ranked.append((distance, station))
    ranked.sort(key=lambda item: item[0])
    chosen = [station for _, station in ranked]
    if limit is None:
        return chosen
    return chosen[:limit]


def row_from(stations, label, feed="openaq"):
    if not stations:
        return None
    pm25_values = [station.get("pm25") for station in stations if station.get("pm25") is not None]
    pm10_values = [station.get("pm10") for station in stations if station.get("pm10") is not None]
    pm25 = median(pm25_values)
    pm10 = median(pm10_values)
    if pm25 is None and pm10 is None:
        return None
    stamps = [station["updated"] for station in stations if station.get("updated")]
    if not stamps:
        return None
    updated = max(stamps)
    row = {
        "station": label or stations[0]["name"],
        "stations_used": len(stations),
        "pm25": round(pm25, 1) if pm25 is not None else None,
        "pm10": round(pm10, 1) if pm10 is not None else None,
        "updated": updated.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "feed": feed,
    }
    return row


def concentration_from_us_aqi(aqi, breaks):
    """Invert a US AQI sub-index back to an approximate concentration."""
    if aqi is None:
        return None
    try:
        aqi = float(aqi)
    except (TypeError, ValueError):
        return None
    if aqi < 0:
        return None
    # A value above the AQI scale is already a concentration, not an index.
    if aqi > 500:
        return aqi
    for lo_c, hi_c, lo_i, hi_i in breaks:
        if aqi <= hi_i:
            span = hi_i - lo_i
            if span == 0:
                return float(lo_c)
            return lo_c + ((aqi - lo_i) / span) * (hi_c - lo_c)
    lo_c, hi_c, lo_i, hi_i = breaks[-1]
    span = hi_i - lo_i or 1
    return lo_c + ((aqi - lo_i) / span) * (hi_c - lo_c)


def waqi_time(data):
    info = data.get("time") or {}
    stamp = parse_time(info.get("iso"))
    if stamp:
        return stamp
    text = info.get("s")
    tz = info.get("tz") or "+00:00"
    if text:
        return parse_time(f"{text}{tz}")
    return None


def waqi_number(value):
    if value is None or value == "-":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def parse_waqi(payload, city, now=None):
    if not isinstance(payload, dict) or payload.get("status") != "ok":
        return None
    data = payload.get("data") or {}
    if not isinstance(data, dict):
        return None
    stamp = waqi_time(data)
    if not age_ok(stamp, READING_MAX, now):
        return None
    iaqi = data.get("iaqi") or {}
    pm25 = concentration_from_us_aqi(waqi_number((iaqi.get("pm25") or {}).get("v")), US_PM25)
    pm10 = concentration_from_us_aqi(waqi_number((iaqi.get("pm10") or {}).get("v")), US_PM10)
    if pm25 is None and pm10 is None:
        overall = waqi_number(data.get("aqi"))
        dominant = str(data.get("dominentpol") or "")
        if overall is not None and dominant in ("pm25", "pm10"):
            breaks = US_PM25 if dominant == "pm25" else US_PM10
            if dominant == "pm25":
                pm25 = concentration_from_us_aqi(overall, breaks)
            else:
                pm10 = concentration_from_us_aqi(overall, breaks)
    pm25 = plausible("pm25", pm25)
    pm10 = plausible("pm10", pm10)
    if pm25 is None and pm10 is None:
        return None
    geo = (data.get("city") or {}).get("geo") or []
    distance = None
    if isinstance(geo, (list, tuple)) and len(geo) >= 2:
        try:
            distance = km(city["lat"], city["lon"], float(geo[0]), float(geo[1]))
        except (TypeError, ValueError):
            distance = None
    name = ((data.get("city") or {}).get("name")) or "WAQI"
    return {
        "name": name,
        "pm25": pm25,
        "pm10": pm10,
        "updated": stamp,
        "distance_km": distance,
        "aqi": waqi_number(data.get("aqi")),
    }


def fetch_waqi(city, token, now=None):
    if not token:
        return None
    time.sleep(0.25)
    quoted = urllib.parse.quote(token, safe="")
    url = f"{WAQI_API}/geo:{city['lat']:.4f};{city['lon']:.4f}/?token={quoted}"
    request = urllib.request.Request(url, headers={
        "Accept": "application/json",
        "User-Agent": "nexora-aqi",
    })
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.load(response)
    except urllib.error.HTTPError as exc:
        print(f"{city['name']}: WAQI HTTP {exc.code}")
        return None
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
        print(f"{city['name']}: WAQI request failed")
        return None
    return parse_waqi(payload, city, now)


def cross_check(city_name, row, waqi):
    if not row or not waqi or row.get("pm25") is None or waqi.get("pm25") is None:
        return
    other = waqi["pm25"]
    if not other:
        return
    ratio = row["pm25"] / other
    note = "agrees" if 0.67 <= ratio <= 1.5 else "disagrees"
    print(
        f"{city_name}: WAQI cross-check {note}, "
        f"OpenAQ pm25 {row['pm25']} from {row.get('stations_used')} stations, "
        f"WAQI pm25 {other:.1f}"
    )


def row_from_waqi(waqi):
    if not waqi:
        return None
    if waqi.get("distance_km") is not None and waqi["distance_km"] > CITY_RADIUS_KM:
        return None
    if waqi.get("pm25") is None and waqi.get("pm10") is None:
        return None
    updated = waqi.get("updated")
    if updated is None:
        return None
    return {
        "station": waqi.get("name") or "WAQI",
        "stations_used": 1,
        "pm25": round(waqi["pm25"], 1) if waqi.get("pm25") is not None else None,
        "pm10": round(waqi["pm10"], 1) if waqi.get("pm10") is not None else None,
        "updated": updated.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "feed": "waqi",
    }


def fetch_city(city, key, waqi_token):
    locations, stale, reported = load_locations(city, key)
    measured = []
    sample = "none"
    latest_rows = 0
    non_pm = 0
    unknown = 0
    finished = True
    for station in locations:
        if over_budget():
            finished = False
            print(f"{city['name']}: stopped early, {len(measured)} of {len(locations)} stations")
            break
        try:
            reading, rows, gases, missed = latest_values(station, key)
        except TimeoutError:
            finished = False
            print(f"{city['name']}: stopped early, {len(measured)} of {len(locations)} stations")
            break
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
    nearby = nearest_measured(measured, city["lat"], city["lon"], CITY_RADIUS_KM)
    label = nearby[0]["name"] if nearby else ""
    city_row = row_from(nearby, label)
    if city_row and not finished:
        city_row["partial"] = True
    waqi = None
    if waqi_token and not over_budget():
        waqi = fetch_waqi(city, waqi_token)
        if waqi and waqi.get("distance_km") is not None and waqi["distance_km"] > CITY_RADIUS_KM:
            print(f"{city['name']}: WAQI station is {waqi['distance_km']:.0f} km away, not used")
            waqi = None
    if city_row and waqi:
        cross_check(city["name"], city_row, waqi)
    elif not city_row and waqi:
        city_row = row_from_waqi(waqi)
        if city_row:
            print(f"{city['name']}: WAQI fallback pm25 {city_row.get('pm25')} pm10 {city_row.get('pm10')}")
    print(
        f"{city['name']}: API listed up to {reported}, {len(locations)} active in range, "
        f"{stale} older than 3h, measured {len(measured)}, dropped {dropped}, "
        f"median of {city_row['stations_used'] if city_row else 0}, "
        f"latest rows {latest_rows}, non-PM {non_pm}, unknown ids {unknown}, sample {sample}"
    )
    area_rows = {}
    for area in city["areas"]:
        match = nearest_measured(measured, area["lat"], area["lon"], AREA_RADIUS_KM, limit=1)
        area_row = row_from(match, match[0]["name"] if match else "")
        if area_row:
            area_rows[area["key"]] = area_row
    return city_row, area_rows


def load_previous():
    if not OUT_PATH.exists():
        return {}, {}
    try:
        payload = json.loads(OUT_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}, {}
    return payload.get("cities") or {}, payload.get("areas") or {}


def prefer_row(previous, fresh, now=None):
    if not fresh:
        return previous
    if not previous:
        return fresh
    if fresh.get("partial"):
        previous_stamp = parse_time(previous.get("updated"))
        previous_count = previous.get("stations_used") or 0
        fresh_count = fresh.get("stations_used") or 0
        if previous_count > fresh_count and age_ok(previous_stamp, READING_MAX, now):
            return previous
    return fresh


def merge_rows(previous, fresh, now=None):
    now = now or datetime.now(timezone.utc)
    merged = {}
    for key, row in (previous or {}).items():
        if age_ok(parse_time((row or {}).get("updated")), KEEP_MAX, now):
            merged[key] = row
    for key, row in (fresh or {}).items():
        if not row:
            continue
        merged[key] = prefer_row(merged.get(key), row, now)
    return merged


def public_rows(rows):
    cleaned = {}
    for key, row in rows.items():
        if not row:
            continue
        cleaned[key] = {field: value for field, value in row.items() if field != "partial"}
    return cleaned


def signature(rows):
    items = []
    for key in sorted(rows):
        row = rows[key] or {}
        items.append((
            key,
            row.get("pm25"),
            row.get("pm10"),
            row.get("stations_used"),
            row.get("updated"),
            row.get("station"),
            row.get("feed") or "openaq",
        ))
    return tuple(items)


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
    key = os.environ.get("OPENAQ_API_KEY", "").strip()
    if not key:
        print("OPENAQ_API_KEY is not set. Leaving the OpenAQ file unchanged.")
        return
    waqi_token = os.environ.get("WAQI_TOKEN", "").strip()
    if waqi_token:
        print("WAQI_TOKEN is set. Using it as a cross-check and as a fallback when OpenAQ has no fresh median.")
    else:
        print("WAQI_TOKEN is not set. OpenAQ stations are used on their own.")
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
            city_row, found_areas = fetch_city(city, key, waqi_token)
        except SystemExit:
            if city_rows or area_rows:
                previous_cities, previous_areas = load_previous()
                merged_cities = public_rows(merge_rows(previous_cities, city_rows))
                merged_areas = public_rows(merge_rows(previous_areas, area_rows))
                write_snapshot(merged_cities, merged_areas)
                print(f"Wrote partial snapshot: {len(merged_cities)} cities, {len(merged_areas)} areas.")
            raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            print(f"{city['name']}: skipped ({redact(getattr(exc, 'reason', None) or exc)})")
            failed.append(city["name"])
            continue
        if city_row:
            city_rows[city["name"]] = city_row
        area_rows.update(found_areas)
    previous_cities, previous_areas = load_previous()
    merged_cities = public_rows(merge_rows(previous_cities, city_rows))
    merged_areas = public_rows(merge_rows(previous_areas, area_rows))
    if not merged_cities and not merged_areas:
        print(f"OpenAQ returned no fresh station readings ({len(failed)} cities skipped, {_requests} requests). Leaving the file unchanged.")
        if failed:
            raise SystemExit(1)
        return
    if signature(previous_cities) == signature(merged_cities) and signature(previous_areas) == signature(merged_areas):
        print(
            f"OpenAQ snapshot matches the file already on disk "
            f"({len(merged_cities)} cities, {_requests} requests, {len(failed)} cities skipped)."
        )
        return
    write_snapshot(merged_cities, merged_areas)
    print(
        f"Wrote {len(merged_cities)} OpenAQ cities and {len(merged_areas)} areas "
        f"({_requests} requests, {len(failed)} cities skipped)."
    )


if __name__ == "__main__":
    main()
