# Nexora

Nexora — live air quality across India. The site shows a live model estimate, a past date, and monthly standings. It does not forecast, and it does not use a machine-learning model.

Live site: [nexora-aqi.vercel.app](https://nexora-aqi.vercel.app/)

![The India map, with numbered bubbles, the reading panel, and the weather card](website/readme-map.png)

AQI is the Air Quality Index: one number for how polluted the air was. A lower number is cleaner air.

## What the site shows

- An India map of state and union-territory capitals, other large cities, and six Hyderabad stations. Each bubble is a solid disc with the number inside. At country zoom you see cities and stations. Areas appear when you zoom into a city. Overlapping bubbles keep the more important pin.
- A fog layer under the bubbles, drawn from the same numbers. The Heat button turns it off. You cannot zoom out past a frame of India, and you cannot pan far off that frame.
- A glass panel for the selected place: name and state, the AQI in plain mono type coloured by its band, a status pill, pollutant bars (PM2.5, PM10, CO, SO2, NO2, O3), a 24-hour trend, the update time, and a weather card (temperature, condition, humidity, wind, UV). Hyderabad is the default. On a phone the panel is a bottom sheet.
- Search for a city, area, or station, with keyboard arrows and Enter. A locate button uses the browser’s position and jumps to the nearest pin.
- An Indian / US scale. Indian is the default. The choice is kept in `localStorage` and in `?scale=us`. On the US scale the current model number uses EPA NowCast on the last 12 hours of PM2.5 and PM10 (2024 PM2.5 breakpoints). Ozone from the model stays out of both numbers.
- Bubbles can show AQI, PM2.5, or PM10.
- A past-date view. The station archive covers 1 January 2015 through 1 July 2020. The CAMS model archive covers 4 August 2022 through yesterday. The gap between those ranges has no record, and the page says so.
- A calendar, an hourly chart, and a longer Hyderabad history chart.
- City rankings and a 36-row state and union-territory ranking (each row uses that capital; Chandigarh is shared by Punjab, Haryana, and the union territory).
- A standings table with a year control for 2022–2026, monthly columns, and a yearly average. 2025 is the latest full year. 2026 is labelled to date. Months with no CAMS record, including January–July 2022, are blank. Daily scores are capped at 500 before the average.
- Health notes and a short set of practical steps.
- Live air is requested in small batches, about six seconds on a cold load. A reload inside 45 minutes uses the saved snapshot.

## Data

Live concentrations come from the [Open-Meteo Air Quality API](https://open-meteo.com/en/docs/air-quality-api), CAMS global, on a grid of about 45 km. PM2.5, PM10, NO2, and SO2 are 24-hour means. CO is an 8-hour mean, converted from µg/m³ to mg/m³. The Indian number is the worst sub-index of PM2.5, PM10, NO2, SO2, and CO, rounded half up, and only when at least three of those are present, including PM2.5 or PM10. Ozone is listed and left out of the number, because on this grid it runs high in the afternoon. The US number for the current hour uses NowCast for particles. A stored daily US value uses the 24-hour PM2.5 and PM10 breakpoints only.

The model smooths local peaks and tends to read low in north-Indian winter smog. Cities that fall in one model cell, such as Gurugram, Noida, and Faridabad, can show the same value. This is not a street monitor.

The weather card is the [Open-Meteo forecast API](https://open-meteo.com/en/docs) (temperature, humidity, wind, UV, and weather code). It is fetched only for the place you have open. No key is required. “Haze” or “Smoky haze” is used when PM2.5 is high.

Optional station feeds, both gated on a repository secret and never written into the site:

- `DATA_GOV_IN_API_KEY` for CPCB via data.gov.in. `.github/workflows/cpcb.yml` runs hourly. A fresh file replaces a city with the median of its stations. If the secret is missing, the workflow does nothing.
- `OPENAQ_API_KEY` for OpenAQ. `.github/workflows/openaq.yml` runs `python aqi-forecast/fetch_openaq.py` every 15 minutes, and it can also be run by hand. The script leaves `website/data/openaq_latest.json` unchanged when the key is absent or the numbers are the same, and it never prints or stores the key. A file under 12 hours old fills city bubbles and area rows that do not already have a CPCB reading. Each city figure is the median of every station inside 25 km with a reading from the last 3 hours. The Places table stays on the CAMS model. Monthly standings stay on the CAMS record.
- `WAQI_TOKEN` for the WAQI city feed, used only as a cross-check and as a fallback when OpenAQ has no fresh median. The workflow passes it through the environment. It is never printed or written into the site.

The 2015–2020 archive is the Kaggle set **Air Quality Data in India (2015–2020)** by rohanrao, copied from [this public mirror](https://github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw). It covers 21 cities and Hyderabad’s six stations. Days with no measurement stay empty. A gap of one to three days is filled only when both neighbours have a reading.

Monthly standings are built by `python aqi-forecast/build_monthly.py` from CAMS hourly history since 4 August 2022, for the 68 city pins. `.github/workflows/monthly.yml` refreshes the current year once a day. The page loads `website/data/monthly_aqi.json` and does not call the API for that table.

State borders are Survey of India outlines (28 states and 8 union territories, including Telangana and the full Jammu & Kashmir and Ladakh claim), from the DataMeet release `SOI_States` ([ramSeraph/indian_admin_boundaries](https://github.com/ramSeraph/indian_admin_boundaries/releases/tag/states)). License CC0 1.0. Please still credit Survey of India and DataMeet.

## AQI categories

Indian National AQI. The edge belongs to the lower band. The index used here stops at 500.

| AQI | Category |
| --- | --- |
| 0–50 | Good |
| 51–100 | Satisfactory |
| 101–200 | Moderate |
| 201–300 | Poor |
| 301–400 | Very Poor |
| 401–500 | Severe |

US EPA bands, when that scale is selected: 0–50 Good, 51–100 Moderate, 101–150 Unhealthy for Sensitive Groups, 151–200 Unhealthy, 201–300 Very Unhealthy, 301–500 Hazardous.

## Run it locally

From the repository root:

```bash
python -m http.server 8000 -d website
```

Open http://localhost:8000.

The same folder is what GitHub Pages will publish at `/AQI-Project/`. `.github/workflows/pages.yml` is ready for that. Pages itself is not enabled.

To rebuild the archive JSON after the historical tables change:

```bash
pip install -r aqi-forecast/requirements.txt
python aqi-forecast/build_website_data.py
```

To rebuild monthly standings from CAMS (needs the network, no key):

```bash
python aqi-forecast/build_monthly.py --full
```

A later run without `--full` refreshes the current year only.

## Project structure

```
website/
  index.html                 map, panel, standings, past date
  about.html
  readme-map.png             screenshot used above
  og-image.png               link preview
  data/locations.json        city and station pins
  data/areas.json            stations and neighbourhoods
  data/monthly_aqi.json      monthly IN and US means, 2022–2026
  data/history.json          2015–2020 station archive
  data/cams_daily.json       daily model AQI from August 2022
  data/india_states.geojson  state and UT borders
aqi-forecast/
  build_website_data.py      refreshes website JSON from the archive
  build_monthly.py           monthly means from CAMS hourly history
  fetch_live_aqi.py          one live snapshot, for the CSV output
  fetch_cpcb.py              optional CPCB file
  fetch_openaq.py            optional OpenAQ file
```
