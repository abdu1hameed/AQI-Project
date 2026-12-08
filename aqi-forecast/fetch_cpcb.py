"""Write a fresh CPCB snapshot for the map.

Reads DATA_GOV_IN_API_KEY from the environment. If it is missing, exits
without changing any file. The key is not printed and is not written
into the JSON.

Each station is one NAQI: the feed's own AQI when it sends one, otherwise
the worst CPCB sub-index of the pollutant averages, ozone included. A
city pin is the median of every fresh station in that city. An even count
averages the two middle values and rounds half up. The file also keeps up
to 15 individual stations, preferring the names on the map. The pollutant
list on a city is the station nearest that median.
"""

import importlib.util
import json
import os
import statistics
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT_PATH = HERE.parent / "website" / "data" / "cpcb_latest.json"
LOCATIONS_PATH = HERE / "data" / "map_locations.csv"
RESOURCE = "https://api.data.gov.in/resource/3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69"
MAX_AGE = timedelta(hours=6)

# Feed spellings that should land on a place name from map_locations.csv.
CITY_ALIASES = {
    "ahmedabad": "Ahmedabad",
    "aizawl": "Aizawl",
    "amaravati": "Amaravati",
    "amaravathi": "Amaravati",
    "amritsar": "Amritsar",
    "bengaluru": "Bengaluru",
    "bangalore": "Bengaluru",
    "bangalore urban": "Bengaluru",
    "bhopal": "Bhopal",
    "chandigarh": "Chandigarh",
    "chennai": "Chennai",
    "madras": "Chennai",
    "coimbatore": "Coimbatore",
    "delhi": "Delhi",
    "new delhi": "Delhi",
    "gurugram": "Gurugram",
    "gurgaon": "Gurugram",
    "guwahati": "Guwahati",
    "gauhati": "Guwahati",
    "hyderabad": "Hyderabad",
    "jaipur": "Jaipur",
    "kochi": "Kochi",
    "cochin": "Kochi",
    "ernakulam": "Kochi",
    "kolkata": "Kolkata",
    "calcutta": "Kolkata",
    "lucknow": "Lucknow",
    "mumbai": "Mumbai",
    "bombay": "Mumbai",
    "patna": "Patna",
    "shillong": "Shillong",
    "thiruvananthapuram": "Thiruvananthapuram",
    "trivandrum": "Thiruvananthapuram",
    "visakhapatnam": "Visakhapatnam",
    "vishakhapatnam": "Visakhapatnam",
    "vizag": "Visakhapatnam",
    "itanagar": "Itanagar",
    "raipur": "Raipur",
    "panaji": "Panaji",
    "panjim": "Panaji",
    "gandhinagar": "Gandhinagar",
    "shimla": "Shimla",
    "ranchi": "Ranchi",
    "imphal": "Imphal",
    "kohima": "Kohima",
    "bhubaneswar": "Bhubaneswar",
    "bhubaneshwar": "Bhubaneswar",
    "gangtok": "Gangtok",
    "agartala": "Agartala",
    "dehradun": "Dehradun",
    "port blair": "Port Blair",
    "daman": "Daman",
    "srinagar": "Srinagar",
    "leh": "Leh",
    "kavaratti": "Kavaratti",
    "puducherry": "Puducherry",
    "pondicherry": "Puducherry",
    "kanpur": "Kanpur",
    "noida": "Noida",
    "ghaziabad": "Ghaziabad",
    "varanasi": "Varanasi",
    "agra": "Agra",
    "gaya": "Gaya",
    "muzaffarpur": "Muzaffarpur",
    "jamshedpur": "Jamshedpur",
    "dhanbad": "Dhanbad",
    "cuttack": "Cuttack",
    "bhilai": "Bhilai",
    "jodhpur": "Jodhpur",
    "kota": "Kota",
    "udaipur": "Udaipur",
    "indore": "Indore",
    "gwalior": "Gwalior",
    "pune": "Pune",
    "nagpur": "Nagpur",
    "surat": "Surat",
    "vadodara": "Vadodara",
    "baroda": "Vadodara",
    "ludhiana": "Ludhiana",
    "faridabad": "Faridabad",
    "mysuru": "Mysuru",
    "mysore": "Mysuru",
    "madurai": "Madurai",
    "vijayawada": "Vijayawada",
    "warangal": "Warangal",
    "silchar": "Silchar",
    "haridwar": "Haridwar",
}

POLLUTANT_NAMES = {
    "PM2.5": "PM2.5",
    "PM25": "PM2.5",
    "PM10": "PM10",
    "NO2": "NO2",
    "SO2": "SO2",
    "CO": "CO",
    "O3": "O3",
    "OZONE": "O3",
    "AQI": "AQI",
}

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


def known_cities() -> set[str]:
    names = set()
    for line in LOCATIONS_PATH.read_text(encoding="utf-8").splitlines()[1:]:
        if not line.strip():
            continue
        place_type = line.split(",")[1]
        if place_type == "city":
            names.add(line.split(",")[0].strip().strip('"'))
    return names


def canonical_city(name: str) -> str | None:
    key = " ".join((name or "").replace("&", " and ").lower().split())
    return CITY_ALIASES.get(key)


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


def parse_update(text: str, tz):
    raw = (text or "").strip()
    for fmt in ("%d-%m-%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%d-%m-%Y %H:%M"):
        try:
            return datetime.strptime(raw, fmt).replace(tzinfo=tz)
        except ValueError:
            continue
    return None


def fetch_records(key: str) -> list:
    records = []
    offset = 0
    while offset < 20000:
        query = urllib.parse.urlencode({
            "api-key": key,
            "format": "json",
            "limit": 500,
            "offset": offset,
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
        total = payload.get("total")
        try:
            if total is not None and offset >= int(total):
                break
        except (TypeError, ValueError):
            pass
    return records


def co_mg(value, unit: str):
    if value is None:
        return None
    text = (unit or "").lower().replace("µ", "u").replace("μ", "u")
    if "ug" in text:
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
        pollutant = POLLUTANT_NAMES.get(str(row.get("pollutant_id") or "").strip().upper())
        if not pollutant:
            continue
        value = as_float(row.get("pollutant_avg"))
        if pollutant == "AQI":
            if value is not None:
                official = value
            continue
        concentrations[pollutant] = value
        units[pollutant] = row.get("pollutant_unit") or ""

    co_value = co_mg(concentrations.get("CO"), units.get("CO", ""))
    pairs = [
        ("PM2.5", live.sub_index(concentrations.get("PM2.5"), live.PM25_KNOTS)),
        ("PM10", live.sub_index(concentrations.get("PM10"), live.PM10_KNOTS)),
        ("NO2", live.sub_index(concentrations.get("NO2"), live.NO2_KNOTS)),
        ("SO2", live.sub_index(concentrations.get("SO2"), live.SO2_KNOTS)),
        ("CO", live.sub_index(co_value, live.CO_KNOTS)),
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
    specs = [
        ("PM2.5", "µg/m³", concentrations.get("PM2.5")),
        ("PM10", "µg/m³", concentrations.get("PM10")),
        ("NO2", "µg/m³", concentrations.get("NO2")),
        ("SO2", "µg/m³", concentrations.get("SO2")),
        ("CO", "mg/m³", co_value),
        ("O3", "µg/m³", concentrations.get("O3")),
    ]
    pollutants = [
        {"name": name, "value": round(value, 2), "unit": unit}
        for name, unit, value in specs
        if value is not None
    ]
    updated_at = parse_update(updated, live.KOLKATA)
    return {
        "station": station_name,
        "aqi": aqi,
        "category": live.category_for(aqi),
        "dominant": dominant,
        "updated": updated,
        "updated_at": updated_at.isoformat(timespec="seconds") if updated_at else None,
        "pollutants": pollutants,
    }


def median_aqi(live, values: list[int]) -> int:
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return live.round_half_up(statistics.fmean(ordered[mid - 1:mid + 1]))


def area_needles() -> dict:
    path = HERE.parent / "website" / "data" / "areas.json"
    if not path.exists():
        return {}
    payload = json.loads(path.read_text(encoding="utf-8"))
    needles = {}
    for city, items in (payload.get("cities") or {}).items():
        needles[city] = [item.get("match") or "" for item in items if item.get("kind") == "station"]
    return needles


def choose_listed(stations: list[dict], needles: list[str]) -> list[dict]:
    picked = []
    used = set()
    for needle in needles:
        if not needle or len(picked) >= 15:
            continue
        for index, station in enumerate(stations):
            if index in used:
                continue
            if needle in station["station"].lower():
                picked.append(station)
                used.add(index)
                break
    for index, station in enumerate(stations):
        if len(picked) >= 15:
            break
        if index not in used:
            picked.append(station)
            used.add(index)
    return picked[:15]


def slim_station(station: dict) -> dict:
    return {
        "station": station["station"],
        "aqi": station["aqi"],
        "category": station["category"],
        "dominant": station["dominant"],
        "updated": station["updated"],
        "updated_at": station["updated_at"],
        "pollutants": station["pollutants"],
    }


def city_record(live, stations: list[dict], needles: list[str] | None = None) -> dict:
    aqi = median_aqi(live, [item["aqi"] for item in stations])
    nearest = min(stations, key=lambda item: (abs(item["aqi"] - aqi), item["aqi"], item["station"]))
    return {
        "aqi": aqi,
        "category": live.category_for(aqi),
        "dominant": nearest.get("dominant"),
        "stations_used": len(stations),
        "updated": nearest.get("updated") or "",
        "updated_at": nearest.get("updated_at"),
        "pollutants": nearest.get("pollutants") or [],
        "stations": [slim_station(item) for item in choose_listed(stations, needles or [])],
    }


def parse_records(records: list, live, cities: set[str], now: datetime | None = None) -> dict:
    """Group a data.gov.in payload into city medians and Hyderabad stations."""
    now = now or datetime.now(live.KOLKATA)
    grouped: dict[tuple[str, str], list] = {}
    for record in records:
        city = canonical_city(record.get("city", ""))
        if not city or city not in cities:
            continue
        station = (record.get("station") or "").strip()
        if not station:
            continue
        grouped.setdefault((city, station), []).append(record)

    by_city: dict[str, list] = {}
    named_stations = {}
    for (city, _station), rows in grouped.items():
        built = build_station(live, rows)
        if not built:
            continue
        updated_at = parse_update(built["updated"], live.KOLKATA)
        if updated_at is not None and (now - updated_at > MAX_AGE or updated_at - now > timedelta(minutes=5)):
            continue
        by_city.setdefault(city, []).append(built)
        station_id = station_id_for(built["station"])
        if station_id:
            named_stations[station_id] = built

    needles = area_needles()
    cities_out = {
        city: city_record(live, stations, needles.get(city, []))
        for city, stations in sorted(by_city.items())
    }
    return {"cities": cities_out, "stations": named_stations}


def main() -> None:
    key = os.environ.get("DATA_GOV_IN_API_KEY", "").strip()
    if not key:
        print("DATA_GOV_IN_API_KEY is not set. Leaving the CPCB file unchanged.")
        return

    live = load_live()
    try:
        records = fetch_records(key)
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"CPCB feed returned HTTP {exc.code}.") from None
    except urllib.error.URLError as exc:
        raise SystemExit(f"CPCB feed could not be reached ({exc.reason}).") from None

    parsed = parse_records(records, live, known_cities())
    payload = {
        "fetched_at": datetime.now(live.KOLKATA).isoformat(timespec="seconds"),
        "source": "CPCB via data.gov.in",
        "city_aqi": "median",
        "cities": parsed["cities"],
        "stations": parsed["stations"],
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(parsed['cities'])} cities and {len(parsed['stations'])} Hyderabad stations to {OUT_PATH.name}.")


if __name__ == "__main__":
    main()
