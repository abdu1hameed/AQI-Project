"""Optional OpenAQ snapshot for the map cities.

Reads OPENAQ_API_KEY from the environment. If it is missing, exits
without changing any file. The key is not printed and is not written
into the JSON. OpenAQ v3 rejects requests that have no key.
"""

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
OUT_PATH = HERE.parent / "website" / "data" / "openaq_latest.json"
LOCATIONS_PATH = HERE / "data" / "map_locations.csv"
KOLKATA = ZoneInfo("Asia/Kolkata")


def cities():
    names = []
    for line in LOCATIONS_PATH.read_text(encoding="utf-8").splitlines()[1:]:
        if not line.strip():
            continue
        parts = line.split(",")
        if len(parts) > 1 and parts[1] == "city":
            names.append((parts[0].strip().strip('"'), parts[3], parts[4]))
    return names


def get_json(url, key):
    request = urllib.request.Request(url, headers={"X-API-Key": key, "User-Agent": "aqi-forecast", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=40) as response:
        return json.load(response)


def latest_for(lat, lon, key):
    query = urllib.parse.urlencode({"coordinates": f"{lat},{lon}", "radius": 20000, "limit": 5})
    payload = get_json(f"https://api.openaq.org/v3/locations?{query}", key)
    results = payload.get("results") or []
    if not results:
        return None
    location = results[0]
    latest = get_json(f"https://api.openaq.org/v3/locations/{location['id']}/latest", key)
    values = {}
    updated = ""
    for row in latest.get("results") or []:
        parameter = ((row.get("parameter") or {}).get("name") or row.get("parameter") or "")
        if isinstance(parameter, dict):
            parameter = parameter.get("name") or ""
        name = str(parameter).lower()
        value = row.get("value")
        if value is None:
            continue
        values[name] = value
        updated = ((row.get("datetime") or {}).get("utc")) or updated
    if "pm25" not in values and "pm2.5" not in values and "pm10" not in values:
        return None
    return {
        "station": location.get("name") or "",
        "pm25": values.get("pm25", values.get("pm2.5")),
        "pm10": values.get("pm10"),
        "updated": updated,
    }


def main() -> None:
    key = os.environ.get("OPENAQ_API_KEY", "").strip()
    if not key:
        print("OPENAQ_API_KEY is not set. Leaving the OpenAQ file unchanged.")
        return
    found = {}
    try:
        for name, lat, lon in cities():
            try:
                row = latest_for(lat, lon, key)
            except urllib.error.HTTPError as exc:
                print(f"{name}: HTTP {exc.code}")
                continue
            if row:
                found[name] = row
    except urllib.error.URLError as exc:
        raise SystemExit(f"OpenAQ could not be reached ({exc.reason}).") from None
    payload = {
        "fetched_at": datetime.now(KOLKATA).isoformat(timespec="seconds"),
        "source": "OpenAQ",
        "cities": found,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(found)} OpenAQ cities.")


if __name__ == "__main__":
    main()
