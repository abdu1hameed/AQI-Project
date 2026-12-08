"""Monthly means of the stored CAMS daily Indian AQI.

Reads website/data/cams_daily.json and writes website/data/monthly_aqi.json.
Open-Meteo cams_global has no hours before 4 August 2022, so earlier months
stay empty. Averages are rounded half up. The current year is marked to date.
"""

import json
import math
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "website" / "data" / "cams_daily.json"
OUT = ROOT / "website" / "data" / "monthly_aqi.json"
MONTHS = 12


def round_half_up(value: float) -> int:
    return int(math.floor(value + 0.5))


def main() -> None:
    daily = json.loads(SOURCE.read_text(encoding="utf-8"))
    places = daily["places"]
    buckets = {name: defaultdict(list) for name in places}
    first = None
    last = None
    for name, series in places.items():
        for key, value in series.items():
            if value is None:
                continue
            year, month = int(key[:4]), int(key[4:6])
            buckets[name][(year, month)].append(value)
            iso = f"{key[:4]}-{key[4:6]}-{key[6:]}"
            if first is None or iso < first:
                first = iso
            if last is None or iso > last:
                last = iso
    years = sorted({year for name in buckets for year, _ in buckets[name]})
    current = int(last[:4])
    full_years = [year for year in years if year < current]
    payload = {
        "start": first,
        "end": last,
        "defaultYear": max(full_years),
        "toDate": current,
        "years": years,
        "places": {},
    }
    for name in sorted(places):
        by_year = {}
        for year in years:
            months = []
            for month in range(1, MONTHS + 1):
                values = buckets[name].get((year, month))
                months.append(None if not values else round_half_up(sum(values) / len(values)))
            by_year[str(year)] = months
        payload["places"][name] = by_year
    OUT.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {OUT.name} years {years[0]}-{years[-1]} through {last} places {len(places)}")


if __name__ == "__main__":
    main()
