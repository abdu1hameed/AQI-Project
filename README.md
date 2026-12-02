# AQI Project

This project forecasts **Hyderabad's next-day air quality category** and will deliver that forecast as a small website.

AQI means Air Quality Index: one number that sums up how polluted the air was. Categories (Good, Satisfactory, Moderate, and so on) are easier to read than the raw number, so the model predicts the **category for tomorrow**, not the exact AQI value.

The model is a **decision tree** (`DecisionTreeClassifier`). A decision tree learns simple yes/no questions from past days (for example, "was yesterday's PM2.5 high?") and uses the answers to pick a category.

## Plan

Work happens in six steps. Only Step 1 is done so far. The code for that step lives in the `aqi-forecast/` folder.

1. **Load and plot.** Load the station and city spreadsheets, merge them, keep Hyderabad, average all stations into one row per day, fill the calendar so every day is present, and plot daily AQI.
2. **Target.** Turn the AQI number into category bins, then use `shift(-1)` so each row's target is **tomorrow's** category.
3. **Clean.** Fill short gaps with `interpolate(limit=3)`, add the month as a feature, and `dropna` so only complete rows remain.
4. **Train.** Fit a `DecisionTreeClassifier` with `max_depth=5`. Split by time (first 80% of days to train, last 20% to test). Compare against a simple baseline and draw a confusion matrix.
5. **Save and build.** Save the trained model with `joblib` and build the website that uses it.
6. **Deploy.** Put the website online and finish this README with how to run it.

## What is in the repo

```
aqi-forecast/
  step1_load_data.py    Step 1 script
  requirements.txt      pandas and matplotlib
  data/
    station_day.csv     daily readings for every station
    stations.csv        which city each station is in
  outputs/
    hyderabad_daily.csv Hyderabad, one row per day
    hyderabad_daily_aqi.png
```

From the repo root:

```bash
pip install -r aqi-forecast/requirements.txt
python aqi-forecast/step1_load_data.py
```

The script writes the CSV and the chart into `aqi-forecast/outputs/`.

## Data

The raw files are the Kaggle dataset **Air Quality Data in India (2015-2020)** by rohanrao.

Original page: [kaggle.com/datasets/rohanrao/air-quality-data-in-india](https://www.kaggle.com/datasets/rohanrao/air-quality-data-in-india)

They were copied from this public mirror: [github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw](https://github.com/akashnathai/hybrid_aqi_xai/tree/dataset/data/raw)
