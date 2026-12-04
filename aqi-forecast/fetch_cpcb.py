"""Write a fresh CPCB snapshot for Hyderabad's six stations.

Reads DATA_GOV_IN_API_KEY from the environment. If it is missing, exits
without changing any file. The key is not printed and is not written
into the JSON.
"""

import importlib.util
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT_PATH = HERE.parent / "website" / "data" / "cpcb_latest.json"
RESOURCE = "https://api.data.gov.in/resource/3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69"

# Substrings of the CPCB station name, in station-id order.
STATION_HINTS = {
    "TG001": ("bollaram",),
    "TG002": ("central university",),
    "TG003": ("icrisat",),
    "TG004": ("pashamylaram",),
    "TG005": ("sanathnagar", "sanath nagar"),
    "TG006": ("zoo park",),
}


def load_live():
    spec = importlib.util.spec_from_file_location("fetch_live_aqi", HERE / "fetch_live_aqi.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def station_id_for(name: str) -> str | None:
    text = (name or "").lower()
    for station_id, hints in STATION_HINTS.items():
        if any(hint in text for hint in hints):
            return station_id
    return None


def as_float(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:
        return None
    return number


def fetch_records(key: str) -> list:
    records = []
    offset = 0
    while offset < 4000:
        query = urllib.parse.urlencode({
            "api-key": key,
            "format": "json",
            "limit": 500,
            "offset": offset,
            "filters[city]": "Hyderabad",
            "filters[state]": "Telangana",
        })
        request = urllib.request.Request(
            RESOURCE + "?" + query,
            headers={"User-Agent": "aqi-forecast"},
        )
        with urllib.request.urlopen(request, timeout=45) as response:
            payload = json.load(response)
        batch = payload.get("records") or []
        records.extend(batch)
        if len(batch) < 500:
            break
        offset += 500
    return records


def co_mg(value, unit: str):
    if value is None:
        return None
    text = (unit or "").lower().replace("µ", "u")
    if "ug" in text or "μg" in (unit or ""):
        return value / 1000
    if value > 40:
        return value / 1000
    return value


def build_station(live, rows: list) -> dict | None:
    updated = ""
    official = None
    concentrations = {}
    units = {}
    station_name = rows[0].get("station") or ""
    for row in rows:
        updated = row.get("last_update") or updated
        pollutant = str(row.get("pollutant_id") or "").strip()
        value = as_float(row.get("pollutant_avg"))
        if pollutant.upper() == "AQI" and value is not None:
            official = value
            continue
        concentrations[pollutant.upper()] = value
        units[pollutant.upper()] = row.get("pollutant_unit") or ""

    pairs = [
        ("PM2.5", live.sub_index(concentrations.get("PM2.5"), live.PM25_KNOTS)),
        ("PM10", live.sub_index(concentrations.get("PM10"), live.PM10_KNOTS)),
        ("NO2", live.sub_index(concentrations.get("NO2"), live.NO2_KNOTS)),
        ("SO2", live.sub_index(concentrations.get("SO2"), live.SO2_KNOTS)),
        ("CO", live.sub_index(co_mg(concentrations.get("CO"), units.get("CO", "")), live.CO_KNOTS)),
        ("O3", live.sub_index(concentrations.get("O3"), live.O3_KNOTS)),
    ]
    available = [(name, value) for name, value in pairs if value is not None]
    dominant = None
    computed = None
    if len(available) >= live.MIN_POLLUTANTS and any(name in ("PM2.5", "PM10") for name, _ in available):
        worst = max(value for _, value in available)
        dominant = " and ".join(name for name, value in available if value == worst)
        computed = live.round_half_up(worst)

    aqi = live.round_half_up(official) if official is not None else computed
    if aqi is None:
        return None
    pollutants = []
    specs = [
        ("PM2.5", "µg/m³", concentrations.get("PM2.5")),
        ("PM10", "µg/m³", concentrations.get("PM10")),
        ("NO2", "µg/m³", concentrations.get("NO2")),
        ("SO2", "µg/m³", concentrations.get("SO2")),
        ("CO", "mg/m³", co_mg(concentrations.get("CO"), units.get("CO", ""))),
        ("O3", "µg/m³", concentrations.get("O3")),
    ]
    for name, unit, value in specs:
        if value is None:
            continue
        pollutants.append({"name": name, "value": round(value, 2), "unit": unit})
    return {
        "station": station_name,
        "aqi": aqi,
        "category": live.category_for(aqi),
        "dominant": dominant,
        "updated": updated,
        "pollutants": pollutants,
    }


def main() -> None:
    key = os.environ.get("DATA_GOV_IN_API_KEY", "").strip()
    if not key:
        print("DATA_GOV_IN_API_KEY is not set. Leaving the CPCB file unchanged.")
        return

    live = load_live()
    try:
        records = fetch_records(key)
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"CPCB feed returned HTTP {exc.code}.") from exc
    except urllib.error.URLError as exc:
        raise SystemExit(f"CPCB feed could not be reached ({exc.reason}).") from exc

    grouped = {station_id: [] for station_id in STATION_HINTS}
    for record in records:
        station_id = station_id_for(record.get("station", ""))
        if station_id:
            grouped[station_id].append(record)

    stations = {}
    for station_id, rows in grouped.items():
        if not rows:
            continue
        built = build_station(live, rows)
        if built:
            stations[station_id] = built

    payload = {
        "fetched_at": datetime.now(live.KOLKATA).isoformat(timespec="seconds"),
        "source": "CPCB via data.gov.in",
        "stations": stations,
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(stations)} station readings to {OUT_PATH.name}.")


if __name__ == "__main__":
    main()
