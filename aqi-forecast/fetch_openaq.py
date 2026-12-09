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
from math import cos, radians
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
    from math import asin, sin, sqrt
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


def city_bbox(city):
    lats = [city["lat"]]
    lons = [city["lon"]]
    for area in city["areas"]:
        if km(city["lat"], city["lon"], area["lat"], area["lon"]) <= 35:
            lats.append(area["lat"])
            lons.append(area["lon"])
    pad_lat = 0.12
    pad_lon = 0.12 / max(0.25, cos(radians(city["lat"])))
    return (
        f"{min(lons) - pad_lon:.4f},{min(lats) - pad_lat:.4f},"
        f"{max(lons) + pad_lon:.4f},{max(lats) + pad_lat:.4f}"
    )


def parse_locations(payload):
    found = []
    for item in payload.get("results") or []:
        coords = item.get("coordinates") or {}
        lat, lon = coords.get("latitude"), coords.get("longitude")
        if item.get("id") is None or lat is None or lon is None:
            continue
        found.append({
            "id": item["id"],
            "name": item.get("name") or "",
            "lat": float(lat),
            "lon": float(lon),
        })
    return found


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


def parameter_name(row):
    parameter = row.get("parameter") or ""
    if isinstance(parameter, dict):
        parameter = parameter.get("name") or ""
    name = str(parameter).lower().replace(".", "")
    if name in ("pm25", "pm10"):
        return name
    return ""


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


def latest_values(location_id, key):
    payload = get_json(f"{API}/locations/{location_id}/latest", key)
    values = {}
    updated = None
    now = datetime.now(timezone.utc)
    for row in payload.get("results") or []:
        name = parameter_name(row)
        if not name or row.get("value") is None:
            continue
        parameter = row.get("parameter") or {}
        units = str(parameter.get("units") or "").lower() if isinstance(parameter, dict) else ""
        if units and "µg" not in units and "ug" not in units:
            continue
        value = float(row["value"])
        if value < 0 or value > 2000:
            continue
        stamp = parse_time((row.get("datetime") or {}).get("utc"))
        if stamp is None or now - stamp > FRESH:
            continue
        values[name] = value
        if updated is None or stamp > updated:
            updated = stamp
    if "pm25" not in values and "pm10" not in values:
        return None
    return {"pm25": values.get("pm25"), "pm10": values.get("pm10"), "updated": updated}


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
        "bbox": city_bbox(city),
        "iso": "IN",
        "limit": 100,
    })
    locations = parse_locations(get_json(f"{API}/locations?{query}", key))
    measured = []
    for station in choose_stations(locations, city):
        try:
            reading = latest_values(station["id"], key)
        except urllib.error.HTTPError as exc:
            print(f"{city['name']}: station HTTP {exc.code}")
            continue
        if not reading:
            continue
        station.update(reading)
        measured.append(station)
    nearby = nearest_measured(measured, city["lat"], city["lon"], 5, 20)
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
