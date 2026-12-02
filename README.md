# AQI Project

This project is a small website about air quality in India. It will show the **current** AQI, and the AQI on a **past date** you pick. The map covers famous Indian cities, with a closer look at Hyderabad and the exact spot of each of its monitoring stations.

AQI means Air Quality Index: one number that sums up how polluted the air was that day. A lower number is cleaner air.

The code lives in the `aqi-forecast/` folder.

## Plan

1. **Load the historical data (done).** Load the station and city spreadsheets, keep Hyderabad, average its stations into one row per day, and plot that series.
2. **Widen it to India (done).** Build a daily average for the famous cities, and keep Hyderabad split into its 6 stations. Every calendar day in each series is present. Days with no reading stay empty.
3. **Clean the data and add the AQI color bands (done).** Inside each city, and inside each Hyderabad station, a missing stretch is filled only when it is 1, 2, or 3 days long and the days on both sides have a reading. A longer stretch stays empty, including Mumbai's long empty stretch, so the website can say there is no reading for that date. Each day that has an AQI number gets one of the six bands below. A day that is still empty has no band.
4. **Add live current AQI** from a live public feed. Not started.
5. **Add map coordinates** (latitude and longitude) for Hyderabad's 6 stations and the famous cities. Not started.
6. **Build the website.** An India map colored by AQI, a Hyderabad close-up, a switch between now and a chosen past date, and a clear page. Not started.
7. **Save and publish.** Not started.

## AQI color bands

These are the Indian AQI bands used in Step 3. The whole-number edges belong to the lower band: 50 is Good, 100 is Satisfactory, and 400 is Very Poor. Anything above 400 is Severe, including readings above 1000.

| AQI | Band |
| --- | --- |
| 0 to 50 | Good |
| 51 to 100 | Satisfactory |
| 101 to 200 | Moderate |
| 201 to 300 | Poor |
| 301 to 400 | Very Poor |
| above 400 | Severe |

A filled-in value can land between those whole numbers. Up to 50 stays Good, and a value just above 50 is Satisfactory. The same edge rule applies to the other bands.

## What is in the repo

```
aqi-forecast/
  step1_load_data.py              Step 1 script
  step2_india_cities.py           Step 2 script
  step3_clean_and_bands.py        Step 3 script
  requirements.txt                pandas and matplotlib
  data/
    station_day.csv               daily readings for every station
    stations.csv                  which city each station is in
  outputs/
    hyderabad_daily.csv           Step 1: Hyderabad, one row per day
    hyderabad_daily_aqi.png
    india_cities_daily.csv        Step 2: famous cities, one row per city per day
    hyderabad_stations_daily.csv  Step 2: Hyderabad's 6 stations, one row each per day
    hyderabad_stations_aqi.png
    india_cities_daily_clean.csv  Step 3: city table with short gaps filled and a band
    hyderabad_stations_daily_clean.csv
```

From the repo root:

```bash
pip install -r aqi-forecast/requirements.txt
python aqi-forecast/step1_load_data.py
python aqi-forecast/step2_india_cities.py
python aqi-forecast/step3_clean_and_bands.py
```

Each script writes its CSV and chart into `aqi-forecast/outputs/`. Later scripts only read the earlier output files. They do not change them. Step 3 writes `india_cities_daily_clean.csv` and `hyderabad_stations_daily_clean.csv`.

Seven names on the city list are in `stations.csv` but have no daily rows in this historical file, so they are not in `india_cities_daily.csv`: Gandhinagar, Pune, Nagpur, Vijayawada, Agra, Varanasi, and Kanpur. The script prints that when it runs.

## Data

The raw files are the Kaggle dataset **Air Quality Data in India (2015-2020)** by rohanrao.

Original page: [kaggle.com/datasets/rohanrao/air-quality-data-in-india](https://www.kaggle.com/datasets/rohanrao/air-quality-data-in-india)

They were copied from this public mirror: [github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw](https://github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw)
