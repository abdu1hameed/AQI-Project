"""
Build Hyderabad's city-average daily AQI series.

Load station readings, attach the city, keep Hyderabad, average its
stations into one row per day, place every calendar day on the series,
and save a line chart. Missing days stay empty.

Run from the aqi-forecast folder:
    .venv/bin/python prepare_hyderabad_daily.py
"""

from pathlib import Path

import pandas as pd
import matplotlib.pyplot as plt


# Paths are based on this file, so the script runs from any working directory.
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
    station_day = pd.read_csv(STATION_DAY_PATH)
    stations = pd.read_csv(STATIONS_PATH)

    print("=== Raw file sizes ===")
    print(f"station_day.csv rows: {len(station_day):,}  columns: {list(station_day.columns)}")
    print(f"stations.csv rows:    {len(stations):,}  columns: {list(stations.columns)}")
    print(f"Source URL: {SOURCE_URL}")
    print()

    # station_day has the readings; stations has the city. Join on StationId.
    merged = station_day.merge(stations, on="StationId", how="left")
    print(f"After merge, rows: {len(merged):,}  (same as station_day, plus city columns)")

    # All Hyderabad stations in this file use the TG prefix.
    hyderabad = merged[merged["City"] == "Hyderabad"].copy()
    used_fallback = False
    if len(hyderabad) == 0:
        used_fallback = True
        hyderabad = merged[merged["StationId"].astype(str).str.startswith("TG")].copy()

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

    hyderabad["Date"] = pd.to_datetime(hyderabad["Date"])

    date_min = hyderabad["Date"].min()
    date_max = hyderabad["Date"].max()
    print("=== Date range (Hyderabad rows, before filling gaps) ===")
    print(f"First date: {date_min.date()}")
    print(f"Last date:  {date_max.date()}")
    print()

    # One city value per day. Text columns such as AQI_Bucket are not averaged.
    daily = hyderabad.groupby("Date").mean(numeric_only=True)

    print("=== After groupby (one row per date that appears in the data) ===")
    print(f"daily.shape before asfreq: {daily.shape}")
    print()

    # Every calendar day from the first date to the last. Missing days stay empty.
    daily = daily.asfreq("D")

    missing_aqi = int(daily["AQI"].isna().sum())

    print("=== After asfreq('D') (every calendar day in the range) ===")
    print(f"daily.shape: {daily.shape}")
    print(f"Date range:  {daily.index.min().date()} to {daily.index.max().date()}")
    print(f"Days with missing AQI: {missing_aqi:,}  out of {len(daily):,}")
    print()

    # index=True keeps Date, which is the index after the groupby.
    daily.to_csv(DAILY_CSV_PATH, index=True)
    print(f"Saved processed daily table: {DAILY_CSV_PATH}")

    # Missing days show up as breaks in the line.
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


if __name__ == "__main__":
    main()
