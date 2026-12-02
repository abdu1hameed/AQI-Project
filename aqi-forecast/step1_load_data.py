"""
Step 1 — Load, clean, and plot Hyderabad's daily AQI.

AQI means Air Quality Index: a single number that summarises how polluted
the air was that day. A lower number is cleaner air.

This script does only Step 1 of the project:
  1. Load two spreadsheets (CSV files).
  2. Join them so each pollution reading also knows its city.
  3. Keep only Hyderabad.
  4. Average all Hyderabad stations into one number per day.
  5. Make sure every calendar day is present, even if the value is missing.
  6. Plot daily AQI over time and save a picture.

How to run (from the aqi-forecast folder):
    .venv/bin/python step1_load_data.py
"""

from pathlib import Path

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
DAILY_CSV_PATH = OUTPUT_DIR / "hyderabad_daily.csv"
CHART_PATH = OUTPUT_DIR / "hyderabad_daily_aqi.png"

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


def main() -> None:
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
    # adds matching info from stations. If a StationId had no match, the
    # new city columns would be empty (NaN). NaN means "Not a Number",
    # pandas' way of saying "this cell is missing / empty".
    # ------------------------------------------------------------------
    merged = station_day.merge(stations, on="StationId", how="left")
    print(f"After merge, rows: {len(merged):,}  (same as station_day, plus city columns)")

    # ------------------------------------------------------------------
    # 3. FILTER to Hyderabad
    # A filter keeps only the rows that match a condition.
    # merged["City"] == "Hyderabad" makes a True/False value for each row.
    # Putting that inside merged[...] keeps the True rows only.
    #
    # Fallback: if that somehow found nothing, keep StationIds that start
    # with "TG" (Telangana's code in this dataset). All Hyderabad stations
    # in this file use that prefix.
    # ------------------------------------------------------------------
    hyderabad = merged[merged["City"] == "Hyderabad"].copy()
    used_fallback = False
    if len(hyderabad) == 0:
        used_fallback = True
        hyderabad = merged[merged["StationId"].astype(str).str.startswith("TG")].copy()

    # .copy() makes a real new table, so later edits do not warn or
    # accidentally change the original merged table.

    stations_included = (
        hyderabad[["StationId", "StationName", "City", "State", "Status"]]
        .drop_duplicates()
        .sort_values("StationId")
    )
    print()
    print("=== Hyderabad filter ===")
    print(f"Filter used: {'StationId starts with TG (fallback)' if used_fallback else 'City == Hyderabad'}")
    print(f"Hyderabad station-day rows: {len(hyderabad):,}")
    print("Hyderabad stations included:")
    print(stations_included.to_string(index=False))
    print()

    # ------------------------------------------------------------------
    # 4. Convert Date to datetime
    # In the CSV, Date is just text like "2017-11-24". pd.to_datetime
    # turns that text into a real date, so pandas can sort by time,
    # find a date range, and fill in missing calendar days later.
    # ------------------------------------------------------------------
    hyderabad["Date"] = pd.to_datetime(hyderabad["Date"])

    date_min = hyderabad["Date"].min()
    date_max = hyderabad["Date"].max()
    print("=== Date range (Hyderabad rows, before filling gaps) ===")
    print(f"First date: {date_min.date()}")
    print(f"Last date:  {date_max.date()}")
    print()

    # ------------------------------------------------------------------
    # 5. One average per day, across stations
    # Hyderabad has several monitoring stations. On the same date we may
    # have 4–6 rows, one per station. For a city-level series we want
    # one row per date.
    #
    # groupby("Date") puts all rows that share the same date into a
    # group. Then .mean() averages the numbers in each group.
    #
    # numeric_only=True means: only average columns that are numbers
    # (PM2.5, AQI, and so on). Text columns like StationName or
    # AQI_Bucket cannot be averaged, so they are left out on purpose.
    #
    # After groupby, Date becomes the index (the row label) of the table.
    # ------------------------------------------------------------------
    daily = hyderabad.groupby("Date").mean(numeric_only=True)

    print("=== After groupby (one row per date that appears in the data) ===")
    print(f"daily.shape before asfreq: {daily.shape}")
    # .shape is a pair: (number of rows, number of columns).
    print()

    # ------------------------------------------------------------------
    # 6. asfreq("D") — show missing calendar days
    # Some dates never appear at all (no station reported that day).
    # asfreq("D") reindexes the table onto a daily calendar ("D" means
    # day) from the first date to the last date.
    #
    # Days that were missing are added as empty rows (NaN). That is
    # useful: a gap in the chart is honest, and later steps can decide
    # how to fill those gaps.
    # ------------------------------------------------------------------
    daily = daily.asfreq("D")

    missing_aqi = int(daily["AQI"].isna().sum())
    # .isna() is True where AQI is empty. .sum() counts those Trues.

    print("=== After asfreq('D') (every calendar day in the range) ===")
    print(f"daily.shape: {daily.shape}")
    print(f"Date range:  {daily.index.min().date()} to {daily.index.max().date()}")
    print(f"Days with missing AQI: {missing_aqi:,}  out of {len(daily):,}")
    print()

    # Save the processed table so later steps can start from here.
    # index=True keeps the Date column, because Date is the index.
    daily.to_csv(DAILY_CSV_PATH, index=True)
    print(f"Saved processed daily table: {DAILY_CSV_PATH}")

    # ------------------------------------------------------------------
    # 7. Plot daily AQI and save a PNG picture
    # A line chart with Date on the x-axis (left to right) and AQI on
    # the y-axis (up and down). Missing days appear as breaks in the line.
    # ------------------------------------------------------------------
    fig, ax = plt.subplots(figsize=(12, 5))
    ax.plot(daily.index, daily["AQI"], color="#1f4e79", linewidth=1)
    ax.set_title("Hyderabad daily average AQI")
    ax.set_xlabel("Date")
    ax.set_ylabel("AQI")
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    fig.savefig(CHART_PATH, dpi=150)
    plt.close(fig)
    print(f"Saved chart: {CHART_PATH}")
    print()
    print("Step 1 complete.")


if __name__ == "__main__":
    # This standard Python line means: "only run main() if this file
    # was executed directly, not if another file imported it."
    main()
