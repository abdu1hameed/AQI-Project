# AQI Project

Air quality for India, focused on Hyderabad. This repository holds historical daily AQI for 21 cities and for Hyderabad's six monitoring stations, Indian AQI categories, a live snapshot, and a website that shows the current AQI and the AQI on a past date.

Live site: [abdu1hameed.github.io/AQI-Project](https://abdu1hameed.github.io/AQI-Project/)

![The India map, with state outlines and the current readings](website/og-image.png)

AQI is the Air Quality Index: one number for how polluted the air was. A lower number is cleaner air.

## What is included

- Hyderabad as a city average, one row per day, plus a chart.
- Daily means for 21 cities. Each series includes every calendar day in its range. Days with no measurement stay empty.
- Hyderabad's six stations kept as separate daily series, plus a chart.
- Cleaned copies of the city and station tables. A gap of 1, 2, or 3 days is filled only when both neighbouring days have a reading. Longer gaps stay empty, including Mumbai's long stretch, so a date can still be reported as no reading. Each day with an AQI value gets a category. Values above 400, including those above 1000, are Severe.
- A live snapshot: one indicative AQI for each city on the map and each Hyderabad station. The archive itself is still the original 21 cities.
- Map locations for the state and union-territory capitals, other large cities, and Hyderabad's six stations, in `data/map_locations.csv`.
- A static website in `website/` with those cities, area markers when you zoom into a city, a moving regional haze, a Hyderabad station close-up, a calendar, the latest hours, city and state rankings, health notes, an Indian / US AQI switch, and a switch between current air and a past date.

## AQI categories

Indian National AQI bands. The whole-number edge belongs to the lower band: 50 is Good, 400 is Very Poor, and anything above 400 is Severe.

| AQI | Category |
| --- | --- |
| 0–50 | Good |
| 51–100 | Satisfactory |
| 101–200 | Moderate |
| 201–300 | Poor |
| 301–400 | Very Poor |
| above 400 | Severe |

## Data

Historical files are the Kaggle dataset **Air Quality Data in India (2015–2020)** by rohanrao.

Original page: [kaggle.com/datasets/rohanrao/air-quality-data-in-india](https://www.kaggle.com/datasets/rohanrao/air-quality-data-in-india)

They were copied from this public mirror: [github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw](https://github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw)

Gandhinagar, Pune, Nagpur, Vijayawada, Agra, Varanasi, and Kanpur are listed in `stations.csv` but have no daily rows in `station_day.csv`, so they are not in the city table.

Live concentrations come from the [Open-Meteo Air Quality API](https://open-meteo.com/en/docs/air-quality-api), CAMS global, on a grid of about 45 km. PM2.5, PM10, NO2, and SO2 are 24-hour means. CO and O3 are 8-hour means. CO is converted from µg/m³ to mg/m³ before the CPCB breakpoints. The model number is the worst sub-index of PM2.5, PM10, NO2, SO2 and CO, and it is reported only when at least three of those are present, including PM2.5 or PM10. Ozone is scored and shown, and left out of the number: on this grid it runs high in the afternoon. The model smooths local peaks and tends to read low in north-Indian winter smog. This is a model estimate, not a CPCB station reading. The US AQI scale is not used.

Map locations are in `aqi-forecast/data/map_locations.csv`. City centers come from the Open-Meteo geocoder. Hyderabad station coordinates are the published CAAQMS locations. `fetch_live_aqi.py` reads that file. On this grid, Central University and ICRISAT Patancheru share a cell, and Bollaram and Sanathnagar share another.

Set `DATA_GOV_IN_API_KEY` to also try the official data.gov.in feed. The key is not printed, and the snapshot file stays the Open-Meteo estimate.

## Website

`website/` is the map. Zoom into a city and the main monitoring stations appear, up to 15, with a neighbourhood filled in only where the station list is shorter. A light colour wash follows those numbers and can be switched off. The calendar uses the station archive and, from August 2022, the daily model. Links in the page are relative, so the same folder works locally and under the `/AQI-Project/` path on GitHub Pages. `.github/workflows/pages.yml` publishes that folder when Pages is set to GitHub Actions. That setting is still off. Current air is fetched in the browser from Open-Meteo and converted with the same CPCB breakpoints as `fetch_live_aqi.py`. A past date uses the cleaned station archive from 1 January 2015 through 1 July 2020, or the CAMS model archive from 4 August 2022 through yesterday. The gap between those ranges has no record, and the page says so. Pins come from `aqi-forecast/data/map_locations.csv` via `website/data/locations.json`. State borders are `website/data/india_states.geojson`: Survey of India state and UT boundaries (28 states and 8 union territories, including Telangana, Jammu & Kashmir, and Ladakh, drawn to the Survey of India outline), plus four small inter-state disputed parcels kept from the source so the outline has no holes. The file is the DataMeet release `SOI_States` ([ramSeraph/indian_admin_boundaries](https://github.com/ramSeraph/indian_admin_boundaries/releases/tag/states)), originally from [Survey of India online maps](https://onlinemaps.surveyofindia.gov.in/Digital_Product_Show.aspx). License CC0 1.0; please still credit Survey of India and DataMeet. It was simplified with mapshaper for this site.

From the repository root:

```bash
python -m http.server 8000 -d website
```

Then open http://localhost:8000.

`python aqi-forecast/build_website_data.py` rewrites the JSON after the archive tables change. It also builds Hyderabad’s daily CAMS series from August 2022, used by the trend chart.

A city pin uses a CPCB reading when `website/data/cpcb_latest.json` is less than six hours old, and so does each Hyderabad station. The city figure is the median of that city’s stations. An even count averages the two middle values and rounds half up. The pollutant list is the station nearest the median. Other pins stay on the model. To fill that file, create an API key at [data.gov.in](https://data.gov.in/) (sign in, then Profile, then API Key) and add it as a repository secret named `DATA_GOV_IN_API_KEY`. The hourly workflow `.github/workflows/cpcb.yml` reads that secret and pages through the real-time AQI resource for the cities on the map. City names are matched with a small alias list, such as Bengaluru/Bangalore, Delhi/New Delhi, and Gurugram/Gurgaon. If the secret is missing, the workflow does nothing. The key is not stored in the site.

The header switch chooses Indian National AQI or US EPA AQI. Indian is the default. The choice is kept in `localStorage` and in `?scale=us`. On the US scale, the current model number uses EPA NowCast on the last 12 hours of PM2.5 and PM10 (2024 PM2.5 breakpoints). Ozone from the model stays out of both numbers. Days that only have a stored Indian CAMS figure, with no PM2.5, stay blank on the US calendar instead of being relabelled.

`python aqi-forecast/fetch_openaq.py` can write `website/data/openaq_latest.json` when the environment has `OPENAQ_API_KEY`. OpenAQ v3 returns 401 without that header. If the key is missing the script leaves the file alone. A fresh file is used for cities that do not already have a fresh CPCB reading, and the pin is tagged OpenAQ station. aqicn/WAQI needs its own token (`WAQI_TOKEN`); that feed is not wired.

## Data scripts

From the repository root:

```bash
pip install -r aqi-forecast/requirements.txt
python aqi-forecast/prepare_hyderabad_daily.py
python aqi-forecast/prepare_india_cities.py
python aqi-forecast/clean_aqi_categories.py
python aqi-forecast/fetch_live_aqi.py
```

Output goes to `aqi-forecast/outputs/`. `fetch_live_aqi.py` needs a network connection and refreshes `live_aqi_snapshot.csv`.

## Project structure

```
website/
  index.html                    map, past-date view, Hyderabad close-up
  favicon.svg                   tab icon, with PNG fallbacks
  og-image.png                  link preview of the India map
  data/locations.json           pins generated from map_locations.csv
  data/india_states.geojson     Survey of India state and UT borders
  data/history.json             daily archive used by the past-date view
aqi-forecast/
  build_website_data.py         refreshes website/data from the archive
  prepare_hyderabad_daily.py    Hyderabad city-average series and chart
  prepare_india_cities.py       21 cities, plus Hyderabad's six stations
  clean_aqi_categories.py       short-gap fill and AQI categories
  fetch_live_aqi.py             live indicative Indian AQI
  requirements.txt
  data/
    station_day.csv             daily readings for every station
    stations.csv                city for each station
    map_locations.csv           coordinates for the 21 cities and six stations
  outputs/
    hyderabad_daily.csv
    hyderabad_daily_aqi.png
    india_cities_daily.csv
    hyderabad_stations_daily.csv
    hyderabad_stations_aqi.png
    india_cities_daily_clean.csv
    hyderabad_stations_daily_clean.csv
    live_aqi_snapshot.csv
```
