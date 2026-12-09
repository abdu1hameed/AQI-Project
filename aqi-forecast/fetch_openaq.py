"""OpenAQ v3 snapshot for map cities and their areas.

Reads OPENAQ_API_KEY from the environment. If it is missing, exits
without changing any file. The key is sent only as a request header.
It is not printed and it is not written into the JSON.
"""

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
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
GAP = 0.4
_last_call = 0.0


def km(lat1, lon1, lat2, lon2):
    from math import asin, cos, radians, sin, sqrt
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


def get_json(url, key):
    global _last_call
    wait = GAP - (time.monotonic() - _last_call)
    if wait > 0:
        time.sleep(wait)
    request = urllib.request.Request(url, headers={
        "X-API-Key": key,
        "Accept": "application/json",
        "User-Agent": "nexora-aqi",
    })
    for attempt in range(4):
        _last_call = time.monotonic()
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                raise SystemExit("OpenAQ rejected the API key (HTTP 401).") from None
            if exc.code in (429, 500, 502, 503, 504) and attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            raise
    raise SystemExit("OpenAQ did not respond.")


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


def search_locations(lat, lon, radius, key):
    found = []
    for page in (1, 2):
        query = urllib.parse.urlencode({
            "coordinates": f"{lat:.4f},{lon:.4f}",
            "radius": radius,
            "limit": 100,
            "page": page,
            "iso": "IN",
        })
        payload = get_json(f"{API}/locations?{query}", key)
        results = payload.get("results") or []
        for item in results:
            coords = item.get("coordinates") or {}
            station_lat, station_lon = coords.get("latitude"), coords.get("longitude")
            if item.get("id") is None or station_lat is None or station_lon is None:
                continue
            found.append({
                "id": item["id"],
                "name": item.get("name") or "",
                "lat": float(station_lat),
                "lon": float(station_lon),
            })
        if len(results) < 100:
            break
    return found


def parameter_name(row):
    parameter = row.get("parameter") or row.get("parameterId") or ""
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
        units = ""
        parameter = row.get("parameter") or {}
        if isinstance(parameter, dict):
            units = str(parameter.get("units") or "").lower()
        if units and "µg" not in units and "ug" not in units:
            continue
        value = float(row["value"])
        if value < 0 or value > 2000:
            continue
        stamp = parse_time(((row.get("datetime") or {}).get("utc")))
        if stamp is None or now - stamp > FRESH:
            continue
        values[name] = value
        if updated is None or stamp > updated:
            updated = stamp
    if "pm25" not in values and "pm10" not in values:
        return None
    return {"pm25": values.get("pm25"), "pm10": values.get("pm10"), "updated": updated}


def nearest(stations, lat, lon, limit, radius_km, measured=False):
    ranked = []
    for station in stations:
        if measured and station.get("pm25") is None and station.get("pm10") is None:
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


def main() -> None:
    import os
    key = os.environ.get("OPENAQ_API_KEY", "").strip()
    if not key:
        print("OPENAQ_API_KEY is not set. Leaving the OpenAQ file unchanged.")
        return
    cities = load_targets()
    candidates = {}
    try:
        for city in cities:
            for station in search_locations(city["lat"], city["lon"], 25000, key):
                candidates[station["id"]] = station
            for area in city["areas"]:
                if km(city["lat"], city["lon"], area["lat"], area["lon"]) < 18:
                    continue
                for station in search_locations(area["lat"], area["lon"], 12000, key):
                    candidates[station["id"]] = station
        wanted = set()
        pool = list(candidates.values())
        for city in cities:
            for station in nearest(pool, city["lat"], city["lon"], 12, 25):
                wanted.add(station["id"])
            for area in city["areas"]:
                for station in nearest(pool, area["lat"], area["lon"], 2, 15):
                    wanted.add(station["id"])
        filled = []
        for station_id in sorted(wanted):
            station = candidates[station_id]
            try:
                reading = latest_values(station_id, key)
            except urllib.error.HTTPError as exc:
                print(f"{station['name'] or station_id}: HTTP {exc.code}")
                continue
            if not reading:
                continue
            station.update(reading)
            filled.append(station)
        city_rows = {}
        area_rows = {}
        for city in cities:
            nearby = nearest(filled, city["lat"], city["lon"], 12, 20, measured=True)
            label = nearby[0]["name"] if nearby else ""
            row = row_from(nearby, label)
            if row:
                city_rows[city["name"]] = row
            for area in city["areas"]:
                match = nearest(filled, area["lat"], area["lon"], 1, 15, measured=True)
                area_row = row_from(match, match[0]["name"] if match else "")
                if area_row:
                    area_rows[area["key"]] = area_row
    except urllib.error.URLError as exc:
        raise SystemExit(f"OpenAQ could not be reached ({exc.reason}).") from None
    if not city_rows and not area_rows:
        print("OpenAQ returned no fresh station readings. Leaving the file unchanged.")
        return
    payload = {
        "fetched_at": datetime.now(KOLKATA).isoformat(timespec="seconds"),
        "source": "OpenAQ",
        "cities": city_rows,
        "areas": area_rows,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(city_rows)} OpenAQ cities and {len(area_rows)} areas.")


if __name__ == "__main__":
    main()
