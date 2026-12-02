"""
Step 2 — Widen the daily history from Hyderabad to famous Indian cities.

AQI means Air Quality Index: a single number that summarises how polluted
the air was that day. A lower number is cleaner air.

Step 1 built one city-average series for Hyderabad only. This script does
only Step 2:

  1. Load the same two spreadsheets Step 1 used.
  2. Keep a list of famous Indian cities, not just Hyderabad.
  3. Average each city's stations into one row per day.
  4. Also keep Hyderabad's 6 monitoring stations as their own daily rows.
  5. Put every calendar day in each series on the calendar. Leave gaps
     empty. Filling those gaps is Step 3, so this script does not do it.
  6. Plot Hyderabad's 6 stations so the result is easy to review.

How to run (from the aqi-forecast folder):
    .venv/bin/python step2_india_cities.py
"""

from pathlib import Path
from urllib.request import urlretrieve

import pandas as pd
import matplotlib.pyplot as plt


# ---------------------------------------------------------------------------
# Paths. Path(__file__) is "this script's file". .parent is the folder it
# lives in, so the script works no matter which folder you run it from.
# ---------------------------------------------------------------------------
PROJECT_DIR = Path(__file__).resolve().parent
DATA_DIR = PROJECT_DIR / "data"
OUTPUT_DIR = PROJECT_DIR / "outputs"
OUTPUT_DIR.mkdir(exist_ok=True)

STATION_DAY_PATH = DATA_DIR / "station_day.csv"
STATIONS_PATH = DATA_DIR / "stations.csv"
CITY_CSV_PATH = OUTPUT_DIR / "india_cities_daily.csv"
STATION_CSV_PATH = OUTPUT_DIR / "hyderabad_stations_daily.csv"
CHART_PATH = OUTPUT_DIR / "hyderabad_stations_aqi.png"
# Step 1's Hyderabad file. We only read it, to check our city average
# still agrees. This script never writes that file.
STEP1_HYDERABAD_PATH = OUTPUT_DIR / "hyderabad_daily.csv"

# Where these files came from (a public copy of the Kaggle dataset).
# Original Kaggle page: https://www.kaggle.com/datasets/rohanrao/air-quality-data-in-india
SOURCE_URL = (
    "https://github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw"
)
SOURCE_RAW_STATION_DAY = (
    "https://raw.githubusercontent.com/akashnathai/hybrid_aqi_xai/"
    "dataset/data/raw/station_day.csv"
)
SOURCE_RAW_STATIONS = (
    "https://raw.githubusercontent.com/akashnathai/hybrid_aqi_xai/"
    "dataset/data/raw/stations.csv"
)

# Famous cities the website will show. Every name here is a City value in
# stations.csv. Some of them have a station address but no daily readings
# in station_day.csv; the script reports those and leaves them out of the
# table, because there is no number to average.
FAMOUS_CITIES = [
    "Hyderabad",
    "Delhi",
    "Mumbai",
    "Bengaluru",
    "Chennai",
    "Kolkata",
    "Ahmedabad",
    "Jaipur",
    "Lucknow",
    "Bhopal",
    "Patna",
    "Thiruvananthapuram",
    "Amaravati",
    "Chandigarh",
    "Guwahati",
    "Gandhinagar",
    "Shillong",
    "Aizawl",
    "Pune",
    "Nagpur",
    "Kochi",
    "Visakhapatnam",
    "Vijayawada",
    "Coimbatore",
    "Agra",
    "Varanasi",
    "Amritsar",
    "Kanpur",
]

# Hyderabad's six monitors, in station-id order. The long StationName
# stored in the CSV is kept as-is (it includes the agency, TSPCB).
HYDERABAD_STATION_IDS = [
    "TG001",  # Bollaram Industrial Area
    "TG002",  # Central University
    "TG003",  # ICRISAT Patancheru
    "TG004",  # IDA Pashamylaram
    "TG005",  # Sanathnagar
    "TG006",  # Zoo Park
]


def ensure_raw_files() -> None:
    """Use the CSV files already in data/. Download only if one is missing."""
    DATA_DIR.mkdir(exist_ok=True)
    needed = [
        (STATION_DAY_PATH, SOURCE_RAW_STATION_DAY),
        (STATIONS_PATH, SOURCE_RAW_STATIONS),
    ]
    for path, url in needed:
        if path.exists():
            continue
        print(f"Missing {path.name}. Downloading a copy from:")
        print(f"  {url}")
        urlretrieve(url, path)


def expand_daily_calendar(table: pd.DataFrame, id_columns: list[str]) -> pd.DataFrame:
    """Insert missing calendar days, without filling in the measurements.

    table already has one row per id per date that really appears.
    id_columns are the label columns, such as ["City"] or
    ["StationId", "StationName"]. Date is a real datetime column.

    asfreq("D") rebuilds each series on a daily calendar ("D" means day),
    from that series' first date to its last date. A day nobody reported
    becomes a row of empty cells. Empty is NaN: pandas' word for missing.

    This does not call fillna or interpolate. Those would invent numbers.
    Step 3 is where gaps get handled. Here a gap stays a gap.
    """
    pieces = []
    # sort=False keeps the city order (or station order) we already set.
    for _, group in table.groupby(id_columns, sort=False, dropna=False):
        group = group.sort_values("Date").set_index("Date")
        labels = {column: group[column].iloc[0] for column in id_columns}
        measurements = group.drop(columns=id_columns)
        expanded = measurements.asfreq("D")
        for column, value in labels.items():
            expanded[column] = value
        pieces.append(expanded.reset_index())

    expanded = pd.concat(pieces, ignore_index=True)
    ordered = id_columns + ["Date"] + [
        column for column in table.columns if column not in id_columns and column != "Date"
    ]
    return expanded[ordered]


def missing_aqi_report(table: pd.DataFrame, id_columns: list[str]) -> pd.DataFrame:
    """Count empty AQI cells in each group, after the calendar is complete."""
    # .isna() is True where AQI is empty. .sum() counts those Trues.
    summary = (
        table.groupby(id_columns, sort=False)
        .agg(
            rows=("Date", "size"),
            first_date=("Date", "min"),
            last_date=("Date", "max"),
            missing_aqi=("AQI", lambda values: int(values.isna().sum())),
        )
        .reset_index()
    )
    return summary


def main() -> None:
    ensure_raw_files()

    # ------------------------------------------------------------------
    # 1. LOAD
    # pd.read_csv reads a CSV file (Comma-Separated Values: a table saved
    # as plain text, with commas between columns) into a DataFrame.
    # A DataFrame is pandas' name for a table: rows and named columns.
    # ------------------------------------------------------------------
    station_day = pd.read_csv(STATION_DAY_PATH)
    stations = pd.read_csv(STATIONS_PATH)

    print("=== Raw file sizes ===")
    print(f"station_day.csv rows: {len(station_day):,}  columns: {list(station_day.columns)}")
    print(f"stations.csv rows:    {len(stations):,}  columns: {list(stations.columns)}")
    print(f"Source URL: {SOURCE_URL}")
    print()

    # ------------------------------------------------------------------
    # 2. MERGE
    # Merge means: join two tables using a shared column, like a VLOOKUP
    # in Excel or a JOIN in SQL.
    #
    # station_day has StationId, Date, and pollutant numbers, but not the
    # city name. stations has StationId, StationName, City, State, Status.
    # We merge "on" StationId so every daily reading picks up its city.
    #
    # how="left" keeps every row from station_day (the left table), and
    # adds matching info from stations.
    # ------------------------------------------------------------------
    merged = station_day.merge(stations, on="StationId", how="left")
    print(f"After merge, rows: {len(merged):,}  (same as station_day, plus city columns)")
    print()

    # In the CSV, Date is text like "2017-11-24". pd.to_datetime turns
    # that text into a real date, so we can sort by time and build a
    # daily calendar later.
    merged["Date"] = pd.to_datetime(merged["Date"])

    # ------------------------------------------------------------------
    # 3. FAMOUS CITIES — one average per city per day
    # isin means "is this value in the list?". The filter keeps rows
    # whose City is one of the famous cities, and drops the rest.
    # .copy() makes a real new table, so later edits do not change merged.
    # ------------------------------------------------------------------
    city_rows = merged[merged["City"].isin(FAMOUS_CITIES)].copy()

    cities_present = [city for city in FAMOUS_CITIES if (city_rows["City"] == city).any()]
    cities_without_readings = [
        city for city in FAMOUS_CITIES if city not in cities_present
    ]

    print("=== Famous cities ===")
    print(f"Cities requested: {len(FAMOUS_CITIES)}")
    print(f"Cities with daily readings: {len(cities_present)}")
    for city in cities_present:
        station_count = city_rows.loc[city_rows["City"] == city, "StationId"].nunique()
        print(f"  {city}  ({station_count} station{'s' if station_count != 1 else ''})")
    if cities_without_readings:
        print("Listed in stations.csv, but no rows in station_day.csv, so left out:")
        for city in cities_without_readings:
            print(f"  {city}")
    print()

    # groupby puts rows that share the same City AND the same Date into
    # one group. .mean(numeric_only=True) averages the number columns in
    # that group (PM2.5, AQI, and so on) and skips text such as
    # StationName or AQI_Bucket. A text column cannot be averaged.
    #
    # Delhi has many stations, so one date can start as many rows and
    # end as one city average. A city with a single station keeps that
    # station's number, because the average of one number is itself.
    # as_index=False keeps City and Date as normal columns.
    city_daily = city_rows.groupby(["City", "Date"], as_index=False).mean(numeric_only=True)

    city_order = {city: position for position, city in enumerate(FAMOUS_CITIES)}
    city_daily["_order"] = city_daily["City"].map(city_order)
    city_daily = city_daily.sort_values(["_order", "Date"]).drop(columns="_order")

    print("=== City table before asfreq (only dates that appear) ===")
    print(f"rows: {len(city_daily):,}  columns: {list(city_daily.columns)}")
    print()

    city_daily = expand_daily_calendar(city_daily, ["City"])

    print("=== City table after asfreq('D') (empty days kept empty) ===")
    print(f"rows: {len(city_daily):,}")
    print(f"Date range: {city_daily['Date'].min().date()} to {city_daily['Date'].max().date()}")
    print("Missing AQI days by city (empty cells, not filled in):")
    city_report = missing_aqi_report(city_daily, ["City"])
    print(city_report.to_string(index=False))
    print()

    # index=False because City and Date are already normal columns.
    city_daily.to_csv(CITY_CSV_PATH, index=False)
    print(f"Saved city daily table: {CITY_CSV_PATH}")
    print()

    # ------------------------------------------------------------------
    # 4. HYDERABAD STATIONS — one row per station per day
    # This is the other half of Step 2. The city table above averages
    # Hyderabad's stations together. Here each station stays separate,
    # so a map can put a point on Bollaram, Sanathnagar, Zoo Park, and
    # the other three.
    # ------------------------------------------------------------------
    hyderabad_stations = merged[merged["StationId"].isin(HYDERABAD_STATION_IDS)].copy()

    print("=== Hyderabad stations ===")
    station_labels = (
        hyderabad_stations[["StationId", "StationName", "City", "State"]]
        .drop_duplicates()
        .sort_values("StationId")
    )
    print(station_labels.to_string(index=False))
    found_ids = set(station_labels["StationId"])
    missing_ids = [station_id for station_id in HYDERABAD_STATION_IDS if station_id not in found_ids]
    if missing_ids:
        print(f"Expected stations with no rows: {missing_ids}")
    print(f"Hyderabad station-day rows: {len(hyderabad_stations):,}")
    print()

    # There is already one row per station per day in this file. Grouping
    # anyway makes the rule obvious, and a duplicate could not sneak
    # through as two rows. StationName is text, so we attach it afterwards
    # instead of trying to average it.
    station_daily = hyderabad_stations.groupby(["StationId", "Date"], as_index=False).mean(
        numeric_only=True
    )
    names = hyderabad_stations[["StationId", "StationName"]].drop_duplicates()
    station_daily = station_daily.merge(names, on="StationId", how="left")

    station_order = {station_id: position for position, station_id in enumerate(HYDERABAD_STATION_IDS)}
    station_daily["_order"] = station_daily["StationId"].map(station_order)
    station_daily = station_daily.sort_values(["_order", "Date"]).drop(columns="_order")

    station_daily = expand_daily_calendar(station_daily, ["StationId", "StationName"])

    print("=== Hyderabad station table after asfreq('D') ===")
    print(f"rows: {len(station_daily):,}")
    print(f"Date range: {station_daily['Date'].min().date()} to {station_daily['Date'].max().date()}")
    print("Missing AQI days by station (empty cells, not filled in):")
    station_report = missing_aqi_report(station_daily, ["StationId", "StationName"])
    print(station_report.to_string(index=False))
    print()

    station_daily.to_csv(STATION_CSV_PATH, index=False)
    print(f"Saved Hyderabad station table: {STATION_CSV_PATH}")
    print()

    # ------------------------------------------------------------------
    # 5. Plot the 6 Hyderabad stations
    # One line per station. Date is left to right, AQI is up and down.
    # A missing AQI is a break in that line, not a zero and not a guess.
    # ------------------------------------------------------------------
    fig, ax = plt.subplots(figsize=(12, 6))
    colors = ["#1f4e79", "#c45911", "#548235", "#c00000", "#7030a0", "#0d7377"]
    for color, station_id in zip(colors, HYDERABAD_STATION_IDS):
        one_station = station_daily[station_daily["StationId"] == station_id]
        if one_station.empty:
            continue
        full_name = one_station["StationName"].iloc[0]
        # "Bollaram Industrial Area, Hyderabad - TSPCB" -> the place name.
        short_name = full_name.split(",")[0]
        ax.plot(
            one_station["Date"],
            one_station["AQI"],
            color=color,
            linewidth=1,
            label=f"{station_id} {short_name}",
        )
    ax.set_title("Hyderabad daily AQI at each monitoring station")
    ax.set_xlabel("Date")
    ax.set_ylabel("AQI")
    ax.grid(True, alpha=0.3)
    ax.legend(loc="upper left", ncol=2, fontsize=8)
    fig.tight_layout()
    fig.savefig(CHART_PATH, dpi=150)
    plt.close(fig)
    print(f"Saved chart: {CHART_PATH}")
    print()

    # ------------------------------------------------------------------
    # 6. Check the Hyderabad city average against Step 1
    # Step 1 saved hyderabad_daily.csv with the same average. Reading it
    # here does not change that file. If the AQI values disagree, stop,
    # because later steps would be starting from a different history.
    # ------------------------------------------------------------------
    if STEP1_HYDERABAD_PATH.exists():
        step1 = pd.read_csv(STEP1_HYDERABAD_PATH, parse_dates=["Date"]).set_index("Date").sort_index()
        step2_hyderabad = (
            city_daily.loc[city_daily["City"] == "Hyderabad"]
            .set_index("Date")
            .sort_index()
        )
        shared_columns = [column for column in step1.columns if column in step2_hyderabad.columns]
        left = step1[shared_columns]
        right = step2_hyderabad[shared_columns]
        same_dates = left.index.equals(right.index)
        # eq treats NaN as not equal to NaN, so also require the empty
        # cells to sit in the same places. fillna(0) is only for the
        # comparison; it is not written back to either table.
        same_gaps = left.isna().eq(right.isna()).all().all()
        same_numbers = left.fillna(0).eq(right.fillna(0)).all().all()
        aqi_matches = bool(same_dates and same_gaps and same_numbers)
        print("=== Check against Step 1 ===")
        print(f"Same dates: {same_dates}")
        print(f"Hyderabad city series matches Step 1 on every shared column: {aqi_matches}")
        if not aqi_matches:
            raise SystemExit(
                "Hyderabad city average does not match aqi-forecast/outputs/hyderabad_daily.csv"
            )
    else:
        print("Step 1 file not found, so the match check was skipped.")

    print()
    print("Step 2 complete.")


if __name__ == "__main__":
    # This standard Python line means: "only run main() if this file
    # was executed directly, not if another file imported it."
    main()
