# AQI Project

This project is a small website about air quality in India. It will show the **current** AQI, and the AQI on a **past date** you pick. The map covers famous Indian cities, with a closer look at Hyderabad and the exact spot of each of its monitoring stations.

AQI means Air Quality Index: one number that sums up how polluted the air was that day. A lower number is cleaner air.

The code lives in the `aqi-forecast/` folder.

## Plan

1. **Load the historical data (done).** Load the station and city spreadsheets, keep Hyderabad, average its stations into one row per day, and plot that series.
2. **Widen it to India (done).** Build a daily average for the famous cities, and keep Hyderabad split into its 6 stations. Every calendar day in each series is present. Days with no reading stay empty.
3. **Clean the data and add the AQI color bands** (Good to Severe). Not started.
4. **Add live current AQI** from a live public feed. Not started.
5. **Add map coordinates** (latitude and longitude) for Hyderabad's 6 stations and the famous cities. Not started.
6. **Build the website.** An India map colored by AQI, a Hyderabad close-up, a switch between now and a chosen past date, and a clear page. Not started.
7. **Save and publish.** Not started.

## What is in the repo

```
aqi-forecast/
  step1_load_data.py              Step 1 script
  step2_india_cities.py           Step 2 script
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
```

From the repo root:

```bash
pip install -r aqi-forecast/requirements.txt
python aqi-forecast/step1_load_data.py
python aqi-forecast/step2_india_cities.py
```

Each script writes its CSV and chart into `aqi-forecast/outputs/`. Step 2 only reads Step 1's Hyderabad file, to check the city average still matches. It does not change that file.

Seven names on the city list are in `stations.csv` but have no daily rows in this historical file, so they are not in `india_cities_daily.csv`: Gandhinagar, Pune, Nagpur, Vijayawada, Agra, Varanasi, and Kanpur. The script prints that when it runs.

## Data

The raw files are the Kaggle dataset **Air Quality Data in India (2015-2020)** by rohanrao.

Original page: [kaggle.com/datasets/rohanrao/air-quality-data-in-india](https://www.kaggle.com/datasets/rohanrao/air-quality-data-in-india)

They were copied from this public mirror: [github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw](https://github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw)
