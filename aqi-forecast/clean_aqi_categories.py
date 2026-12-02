"""
Fill short gaps and label each day with an Indian AQI category.

Reads india_cities_daily.csv and hyderabad_stations_daily.csv. Inside
each city and each Hyderabad station, a gap of 1, 2, or 3 days is filled
only when both neighbouring days have a reading. Longer gaps stay empty.
No rows are dropped. Writes new files and does not overwrite the inputs.

Run from the aqi-forecast folder:
    .venv/bin/python clean_aqi_categories.py
"""

from pathlib import Path

import pandas as pd


# Paths are based on this file, so the script runs from any working directory.
PROJECT_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = PROJECT_DIR / "outputs"

CITY_INPUT_PATH = OUTPUT_DIR / "india_cities_daily.csv"
STATION_INPUT_PATH = OUTPUT_DIR / "hyderabad_stations_daily.csv"
CITY_OUTPUT_PATH = OUTPUT_DIR / "india_cities_daily_clean.csv"
STATION_OUTPUT_PATH = OUTPUT_DIR / "hyderabad_stations_daily_clean.csv"

# A hole of this many days, or fewer, may be filled. A longer hole stays
# empty. One day, two days, or three days.
GAP_LIMIT = 3

# Text columns such as City or StationName are not interpolated.
NUMERIC_COLUMNS = [
    "PM2.5",
    "PM10",
    "NO",
    "NO2",
    "NOx",
    "NH3",
    "CO",
    "SO2",
    "O3",
    "Benzene",
    "Toluene",
    "Xylene",
    "AQI",
]

# Indian AQI bands. The right edge belongs to the band on the left:
# 50 is Good, 100 is Satisfactory, 400 is Very Poor.
# Anything above 400 is Severe, including readings above 1000.
AQI_BANDS = [
    (50, "Good"),
    (100, "Satisfactory"),
    (200, "Moderate"),
    (300, "Poor"),
    (400, "Very Poor"),
]
SEVERE_LABEL = "Severe"
BAND_LABELS = [label for _, label in AQI_BANDS] + [SEVERE_LABEL]


def fill_short_gaps(readings: pd.Series, limit: int = GAP_LIMIT) -> pd.Series:
    """Fill holes of 1, 2, or 3 days. Leave longer holes empty.

    readings is one city or one station, already sorted by date, with one
    row per calendar day.

    Interpolation draws a straight line between the readings on either
    side. limit_area="inside" leaves a hole at the start or end empty.
    pandas limit=3 would still fill the first three days of a longer hole.
    The hole is measured first, and the line is kept only when the whole
    hole is 1, 2, or 3 days. Mumbai's long empty stretch stays empty.
    """
    straight_line = readings.interpolate(method="linear", limit_area="inside")

    missing = readings.isna()
    # Number each run of consecutive empty or present days.
    new_run = missing.ne(missing.shift(fill_value=False))
    run_id = new_run.cumsum()
    hole_length = missing.groupby(run_id).transform("size")
    short_hole = missing & hole_length.le(limit)

    filled = readings.copy()
    filled.loc[short_hole] = straight_line.loc[short_hole]
    return filled


def fill_table(table: pd.DataFrame, group_columns: list[str]) -> pd.DataFrame:
    """Fill short gaps separately inside each group. Do not drop rows.

    group_columns is ["City"] for the city table, or ["StationId",
    "StationName"] for the Hyderabad stations. Each group is its own
    timeline. A gap in Delhi is never filled using a Mumbai reading.
    """
    pieces = []
    # sort=False keeps the existing city and station order.
    for _, group in table.groupby(group_columns, sort=False):
        group = group.sort_values("Date").copy()
        for column in NUMERIC_COLUMNS:
            group[column] = fill_short_gaps(group[column])
        pieces.append(group)

    filled = pd.concat(pieces, ignore_index=True)
    if len(filled) != len(table):
        raise SystemExit("Row count changed while filling gaps. No row should be dropped.")
    return filled


def aqi_category(aqi: pd.Series) -> pd.Series:
    """Band name for an AQI value. An empty AQI stays an empty category.

    Bin edges are 0, 50, 100, 200, 300, 400, then no upper limit.
    The right edge is included, so 50 is Good and 400 is Very Poor.
    401 and 2049 are both Severe.
    """
    bands = pd.cut(
        aqi,
        bins=[0, 50, 100, 200, 300, 400, float("inf")],
        labels=BAND_LABELS,
        right=True,
        include_lowest=True,
    )
    # Keep empty labels empty instead of the text "nan".
    named = pd.Series(bands.astype("object"), index=aqi.index)
    named.loc[aqi.isna()] = pd.NA
    return named


def expected_category(aqi: pd.Series) -> pd.Series:
    """The same band rules, written as plain comparisons for the check."""
    labels = pd.Series(pd.NA, index=aqi.index, dtype="object")
    known = aqi.notna()
    labels = labels.mask(known & aqi.le(50), "Good")
    labels = labels.mask(known & aqi.gt(50) & aqi.le(100), "Satisfactory")
    labels = labels.mask(known & aqi.gt(100) & aqi.le(200), "Moderate")
    labels = labels.mask(known & aqi.gt(200) & aqi.le(300), "Poor")
    labels = labels.mask(known & aqi.gt(300) & aqi.le(400), "Very Poor")
    labels = labels.mask(known & aqi.gt(400), SEVERE_LABEL)
    return labels


def check_short_gap_rule(before: pd.Series, after: pd.Series, limit: int = GAP_LIMIT) -> None:
    """Stop if a long hole was filled, or a short interior hole was not.

    before and after are one group, in the same date order.
    """
    missing = before.isna().to_list()
    n = len(before)
    i = 0
    while i < n:
        if not missing[i]:
            before_value = before.iloc[i]
            after_value = after.iloc[i]
            if before_value != after_value:
                raise SystemExit("A day that already had a reading was changed.")
            i += 1
            continue

        j = i
        while j < n and missing[j]:
            j += 1
        length = j - i
        has_left = i > 0 and not missing[i - 1]
        has_right = j < n and not missing[j]
        should_fill = has_left and has_right and length <= limit
        filled_days = after.iloc[i:j]

        if should_fill:
            if filled_days.isna().any():
                raise SystemExit("A gap of 1, 2, or 3 days was left empty.")
            left_value = before.iloc[i - 1]
            right_value = before.iloc[j]
            span = length + 1
            for offset in range(length):
                expected = left_value + (right_value - left_value) * (offset + 1) / span
                actual = filled_days.iloc[offset]
                if abs(actual - expected) > 1e-6:
                    raise SystemExit("A short gap was not filled with a straight line.")
        elif filled_days.notna().any():
            raise SystemExit("A long gap, or a gap at the edge, was filled.")

        i = j


def check_table(original: pd.DataFrame, cleaned: pd.DataFrame, group_columns: list[str]) -> None:
    """Check row counts, the gap rule, and the Severe band."""
    if len(cleaned) != len(original):
        raise SystemExit(
            f"Rows changed from {len(original):,} to {len(cleaned):,}. No row should be dropped."
        )

    keys = group_columns + ["Date"]
    original_keys = original[keys].sort_values(keys).reset_index(drop=True)
    cleaned_keys = cleaned[keys].sort_values(keys).reset_index(drop=True)
    if not original_keys.equals(cleaned_keys):
        raise SystemExit("The cleaned table does not have the same cities, stations, and dates.")

    for _, before_group in original.groupby(group_columns, sort=False):
        before_group = before_group.sort_values("Date")
        key_values = tuple(before_group.iloc[0][column] for column in group_columns)
        after_match = cleaned
        for column, value in zip(group_columns, key_values):
            after_match = after_match[after_match[column] == value]
        after_group = after_match.sort_values("Date")
        for column in NUMERIC_COLUMNS:
            check_short_gap_rule(before_group[column].reset_index(drop=True), after_group[column].reset_index(drop=True))

    expected = expected_category(cleaned["AQI"])
    actual = cleaned["AQI_Category"]
    same_empty = expected.isna().eq(actual.isna()).all()
    same_label = expected.fillna("").eq(actual.fillna("")).all()
    if not (same_empty and same_label):
        raise SystemExit("An AQI category does not match the Indian bands.")

    above_1000 = cleaned["AQI"].gt(1000)
    if above_1000.any() and not cleaned.loc[above_1000, "AQI_Category"].eq(SEVERE_LABEL).all():
        raise SystemExit("A reading above 1000 was not labelled Severe.")

    still_empty = cleaned["AQI"].isna()
    if cleaned.loc[still_empty, "AQI_Category"].notna().any():
        raise SystemExit("A day with no AQI was given a category.")


def aqi_fill_report(original: pd.DataFrame, cleaned: pd.DataFrame, group_columns: list[str]) -> pd.DataFrame:
    """Count how many empty AQI days were filled, per group."""
    keys = group_columns + ["Date"]
    paired = original[keys + ["AQI"]].merge(
        cleaned[keys + ["AQI"]],
        on=keys,
        suffixes=("_before", "_after"),
    )
    paired["filled"] = paired["AQI_before"].isna() & paired["AQI_after"].notna()
    paired["still_empty"] = paired["AQI_after"].isna()
    summary = (
        paired.groupby(group_columns, sort=False)
        .agg(
            rows=("Date", "size"),
            missing_before=("AQI_before", lambda values: int(values.isna().sum())),
            filled=("filled", "sum"),
            still_empty=("still_empty", "sum"),
        )
        .reset_index()
    )
    summary["filled"] = summary["filled"].astype(int)
    summary["still_empty"] = summary["still_empty"].astype(int)
    return summary


def print_bands(table: pd.DataFrame, title: str) -> None:
    print(title)
    counts = table["AQI_Category"].value_counts(dropna=True)
    for label in BAND_LABELS:
        print(f"  {label}: {int(counts.get(label, 0)):,}")
    print(f"  (no reading, no category): {int(table['AQI_Category'].isna().sum()):,}")


def print_aqi_summary(original: pd.DataFrame, cleaned: pd.DataFrame, group_columns: list[str], title: str) -> None:
    summary = aqi_fill_report(original, cleaned, group_columns)
    print(title)
    print(f"Rows: {len(cleaned):,}  (same as the input, {len(original):,})")
    print(f"AQI days filled: {int(summary['filled'].sum()):,}")
    print(f"AQI days still empty: {int(summary['still_empty'].sum()):,}")
    print(f"AQI days that were empty before: {int(summary['missing_before'].sum()):,}")
    print(summary.to_string(index=False))
    print()


def main() -> None:
    cities = pd.read_csv(CITY_INPUT_PATH, parse_dates=["Date"])
    stations = pd.read_csv(STATION_INPUT_PATH, parse_dates=["Date"])

    print("=== Inputs ===")
    print(f"Cities:   {CITY_INPUT_PATH.name}  rows: {len(cities):,}")
    print(f"Stations: {STATION_INPUT_PATH.name}  rows: {len(stations):,}")
    print(f"Empty AQI days before cleaning — cities: {int(cities['AQI'].isna().sum()):,}")
    print(f"Empty AQI days before cleaning — stations: {int(stations['AQI'].isna().sum()):,}")
    print()

    cities_clean = fill_table(cities, ["City"])
    stations_clean = fill_table(stations, ["StationId", "StationName"])

    # Above 400, including values above 1000, is Severe. Empty AQI stays empty.
    cities_clean["AQI_Category"] = aqi_category(cities_clean["AQI"])
    stations_clean["AQI_Category"] = aqi_category(stations_clean["AQI"])

    print_aqi_summary(cities, cities_clean, ["City"], "=== Cities: AQI gaps ===")
    print_aqi_summary(
        stations,
        stations_clean,
        ["StationId", "StationName"],
        "=== Hyderabad stations: AQI gaps ===",
    )

    print_bands(cities_clean, "=== City days in each AQI band ===")
    print()
    print_bands(stations_clean, "=== Hyderabad station days in each AQI band ===")
    print()

    above_1000 = cities_clean.loc[cities_clean["AQI"].gt(1000), "AQI_Category"]
    print("=== Readings above 1000 ===")
    print(f"City days above 1000: {len(above_1000):,}")
    print(f"Categories on those days: {sorted(above_1000.dropna().unique().tolist())}")
    station_above_1000 = int(stations_clean["AQI"].gt(1000).sum())
    print(f"Hyderabad station days above 1000: {station_above_1000:,}")
    print()

    # Mumbai is the example with a very long hole at the start of the
    # file (more than a thousand days). Those days must still be empty.
    mumbai_before = int(cities.loc[cities["City"] == "Mumbai", "AQI"].isna().sum())
    mumbai_after = int(cities_clean.loc[cities_clean["City"] == "Mumbai", "AQI"].isna().sum())
    print("=== Mumbai check ===")
    print(f"Empty AQI days before: {mumbai_before:,}")
    print(f"Empty AQI days after:  {mumbai_after:,}")
    print(f"Short days filled:     {mumbai_before - mumbai_after:,}")
    print()

    check_table(cities, cities_clean, ["City"])
    check_table(stations, stations_clean, ["StationId", "StationName"])
    print("Checks passed: no rows dropped, long gaps still empty, bands match.")
    print()

    cities_clean.to_csv(CITY_OUTPUT_PATH, index=False)
    stations_clean.to_csv(STATION_OUTPUT_PATH, index=False)
    print(f"Saved: {CITY_OUTPUT_PATH}")
    print(f"Saved: {STATION_OUTPUT_PATH}")


if __name__ == "__main__":
    main()
