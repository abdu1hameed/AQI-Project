/* Indian AQI from pollutant concentrations.
   The knots and the rounding rule match fetch_live_aqi.py.
   Ozone is scored for the list. It is not part of the model number. */
(function (root) {
  const PM25 = [[0, 0], [30, 50], [60, 100], [90, 200], [120, 300], [250, 400]];
  const PM10 = [[0, 0], [50, 50], [100, 100], [250, 200], [350, 300], [430, 400]];
  const NO2 = [[0, 0], [40, 50], [80, 100], [180, 200], [280, 300], [400, 400]];
  const SO2 = [[0, 0], [40, 50], [80, 100], [380, 200], [800, 300], [1600, 400]];
  const CO = [[0, 0], [1, 50], [2, 100], [10, 200], [17, 300], [34, 400]];
  const O3 = [[0, 0], [50, 50], [100, 100], [168, 200], [208, 300], [748, 400]];

  const BANDS = [
    { name: "Good", range: "0–50", color: "#5c9a78", ink: "#102018" },
    { name: "Satisfactory", range: "51–100", color: "#8aa35a", ink: "#161c10" },
    { name: "Moderate", range: "101–200", color: "#c4a15a", ink: "#1c160c" },
    { name: "Poor", range: "201–300", color: "#c4845a", ink: "#1c120c" },
    { name: "Very Poor", range: "301–400", color: "#b85c66", ink: "#f6eeee" },
    { name: "Severe", range: "above 400", color: "#8d5a6c", ink: "#f6eef1" },
  ];

  const EMPTY = { name: "No reading", range: "", color: "#6e6a64", ink: "#e6e4df" };

  const KNOTS = { "PM2.5": PM25, PM10, NO2, SO2, CO, O3 };

  function subIndex(concentration, knots) {
    if (concentration == null || Number.isNaN(concentration) || concentration < 0) return null;
    for (let i = 1; i < knots.length; i += 1) {
      const [loC, loI] = knots[i - 1];
      const [hiC, hiI] = knots[i];
      if (concentration <= hiC) {
        return ((hiI - loI) / (hiC - loC)) * (concentration - loC) + loI;
      }
    }
    const [loC, loI] = knots[knots.length - 2];
    const [hiC, hiI] = knots[knots.length - 1];
    return ((hiI - loI) / (hiC - loC)) * (concentration - loC) + loI;
  }

  function roundHalfUp(value) {
    return Math.floor(value + 0.5);
  }

  const US_BANDS = [
    { name: "Good", range: "0–50", color: "#00e400", ink: "#102010" },
    { name: "Moderate", range: "51–100", color: "#ffff00", ink: "#1c1c08" },
    { name: "Unhealthy for Sensitive Groups", range: "101–150", color: "#ff7e00", ink: "#1c1004" },
    { name: "Unhealthy", range: "151–200", color: "#ff0000", ink: "#fff4f4" },
    { name: "Very Unhealthy", range: "201–300", color: "#8f3f97", ink: "#f7eef8" },
    { name: "Hazardous", range: "301–500", color: "#7e0023", ink: "#f8eef1" },
  ];

  const US_BREAKS = {
    pm25: [
      [0, 9.0, 0, 50], [9.1, 35.4, 51, 100], [35.5, 55.4, 101, 150],
      [55.5, 125.4, 151, 200], [125.5, 225.4, 201, 300], [225.5, 325.4, 301, 500],
    ],
    pm10: [
      [0, 54, 0, 50], [55, 154, 51, 100], [155, 254, 101, 150],
      [255, 354, 151, 200], [355, 424, 201, 300], [425, 604, 301, 500],
    ],
    no2: [
      [0, 53, 0, 50], [54, 100, 51, 100], [101, 360, 101, 150],
      [361, 649, 151, 200], [650, 1249, 201, 300], [1250, 2049, 301, 500],
    ],
    so2: [
      [0, 35, 0, 50], [36, 75, 51, 100], [76, 185, 101, 150],
      [186, 304, 151, 200], [305, 604, 201, 300], [605, 1004, 301, 500],
    ],
    co: [
      [0, 4.4, 0, 50], [4.5, 9.4, 51, 100], [9.5, 12.4, 101, 150],
      [12.5, 15.4, 151, 200], [15.5, 30.4, 201, 300], [30.5, 50.4, 301, 500],
    ],
    o3: [
      [0, 0.054, 0, 50], [0.055, 0.070, 51, 100], [0.071, 0.085, 101, 150],
      [0.086, 0.105, 151, 200], [0.106, 0.200, 201, 300], [0.201, 0.604, 301, 500],
    ],
  };

  let scale = "in";

  function categoryFor(aqi) {
    if (aqi == null || Number.isNaN(aqi)) return null;
    if (scale === "us") {
      if (aqi <= 50) return "Good";
      if (aqi <= 100) return "Moderate";
      if (aqi <= 150) return "Unhealthy for Sensitive Groups";
      if (aqi <= 200) return "Unhealthy";
      if (aqi <= 300) return "Very Unhealthy";
      return "Hazardous";
    }
    if (aqi <= 50) return "Good";
    if (aqi <= 100) return "Satisfactory";
    if (aqi <= 200) return "Moderate";
    if (aqi <= 300) return "Poor";
    if (aqi <= 400) return "Very Poor";
    return "Severe";
  }

  function bands() {
    return scale === "us" ? US_BANDS : BANDS;
  }

  function bandStyle(name) {
    return bands().find((band) => band.name === name)
      || BANDS.find((band) => band.name === name)
      || US_BANDS.find((band) => band.name === name)
      || EMPTY;
  }

  function hexRgb(hex) {
    const value = hex.replace("#", "");
    return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
  }

  function rgb(aqi) {
    const list = bands();
    const stops = list.map((band) => {
      const nums = String(band.range).match(/\d+/g) || ["0"];
      return [Number(nums[0]), hexRgb(band.color)];
    });
    const value = Math.max(0, aqi);
    let lower = stops[0];
    let upper = stops[stops.length - 1];
    for (let i = 1; i < stops.length; i += 1) {
      if (value <= stops[i][0]) {
        lower = stops[i - 1];
        upper = stops[i];
        break;
      }
    }
    const span = upper[0] - lower[0] || 1;
    const t = Math.max(0, Math.min(1, (value - lower[0]) / span));
    return lower[1].map((channel, index) => Math.round(channel + (upper[1][index] - channel) * t));
  }

  function indicative(concentrations) {
    const pairs = [
      ["PM2.5", subIndex(concentrations.pm2_5, PM25)],
      ["PM10", subIndex(concentrations.pm10, PM10)],
      ["NO2", subIndex(concentrations.no2, NO2)],
      ["SO2", subIndex(concentrations.so2, SO2)],
      ["CO", subIndex(concentrations.co_mg, CO)],
      ["O3", subIndex(concentrations.o3, O3)],
    ];
    const available = pairs.filter(([name, value]) => name !== "O3" && value != null);
    const hasPm = available.some(([name]) => name === "PM2.5" || name === "PM10");
    if (available.length < 3 || !hasPm) {
      return { aqi: null, category: null, dominant: null, note: "Not enough pollutant data for an AQI.", parts: pairs.map(([name, sub]) => ({ name, sub })) };
    }
    const worst = Math.max(...available.map(([, value]) => value));
    const dominant = available.filter(([, value]) => value === worst).map(([name]) => name).join(" and ");
    const aqi = roundHalfUp(worst);
    return {
      aqi,
      category: categoryFor(aqi),
      dominant,
      note: "",
      parts: pairs.map(([name, sub]) => ({ name, sub })),
    };
  }

  function windowMean(times, values, endMs, hours, minimum) {
    const start = endMs - (hours - 1) * 3600000;
    const picked = [];
    for (let i = 0; i < times.length; i += 1) {
      if (times[i] >= start && times[i] <= endMs && values[i] != null) picked.push(values[i]);
    }
    if (picked.length < minimum) return null;
    return picked.reduce((sum, value) => sum + value, 0) / picked.length;
  }

  function epaIndex(concentration, breaks) {
    if (concentration == null || Number.isNaN(concentration) || concentration < 0) return null;
    const first = breaks[0];
    if (concentration <= first[1]) {
      return ((first[3] - first[2]) / (first[1] - first[0])) * (concentration - first[0]) + first[2];
    }
    for (let i = 1; i < breaks.length; i += 1) {
      const band = breaks[i];
      if (concentration <= band[1]) {
        const conc = Math.max(concentration, band[0]);
        return ((band[3] - band[2]) / (band[1] - band[0])) * (conc - band[0]) + band[2];
      }
    }
    const last = breaks[breaks.length - 1];
    return ((last[3] - last[2]) / (last[1] - last[0])) * (concentration - last[0]) + last[2];
  }

  function nowCast(newestFirst) {
    const recent = newestFirst.slice(0, 3).filter((value) => value != null && value >= 0);
    if (recent.length < 2) return null;
    const pairs = [];
    newestFirst.slice(0, 12).forEach((value, index) => {
      if (value != null && value >= 0) pairs.push({ value, index });
    });
    if (pairs.length < 2) return null;
    const nums = pairs.map((pair) => pair.value);
    const high = Math.max(...nums);
    const low = Math.min(...nums);
    let weight = high > 0 ? 1 - (high - low) / high : 1;
    if (weight < 0.5) weight = 0.5;
    let num = 0;
    let den = 0;
    pairs.forEach((pair) => {
      const w = weight ** pair.index;
      num += pair.value * w;
      den += w;
    });
    return den ? num / den : null;
  }

  function trailing(times, values, endMs, count) {
    const out = [];
    for (let hour = 0; hour < count; hour += 1) {
      const target = endMs - hour * 3600000;
      let found = null;
      for (let i = 0; i < times.length; i += 1) {
        if (Math.abs(times[i] - target) < 1000) {
          found = values[i];
          break;
        }
      }
      out.push(found);
    }
    return out;
  }

  function latestHour(times, values, endMs) {
    let best = null;
    let bestTime = -Infinity;
    for (let i = 0; i < times.length; i += 1) {
      if (values[i] == null || times[i] > endMs || times[i] < endMs - 3 * 3600000) continue;
      if (times[i] > bestTime) {
        bestTime = times[i];
        best = values[i];
      }
    }
    return best;
  }

  function usFromParts(parts) {
    const available = parts.filter(([, value]) => value != null);
    const hasPm = available.some(([name]) => name === "PM2.5" || name === "PM10");
    if (!hasPm) {
      return { aqi: null, category: null, dominant: null, note: "Not enough pollutant data for an AQI.", parts };
    }
    const worst = Math.max(...available.map(([, value]) => value));
    const dominant = available.filter(([, value]) => value === worst).map(([name]) => name).join(" and ");
    const aqi = roundHalfUp(worst);
    return { aqi, category: categoryFor(aqi), dominant, note: "", parts };
  }

  function scoreUs(times, hourly, endMs) {
    const pm25 = nowCast(trailing(times, hourly.pm2_5, endMs, 12));
    const pm10 = nowCast(trailing(times, hourly.pm10, endMs, 12));
    const pm25v = pm25 == null ? null : Math.round(pm25 * 10) / 10;
    const pm10v = pm10 == null ? null : Math.round(pm10);
    const no2 = latestHour(times, hourly.nitrogen_dioxide, endMs);
    const so2 = latestHour(times, hourly.sulphur_dioxide, endMs);
    const coUg = windowMean(times, hourly.carbon_monoxide, endMs, 8, 6);
    const o3 = windowMean(times, hourly.ozone, endMs, 8, 6);
    const pairs = [
      ["PM2.5", epaIndex(pm25v, US_BREAKS.pm25)],
      ["PM10", epaIndex(pm10v, US_BREAKS.pm10)],
      ["NO2", no2 == null ? null : epaIndex(no2 / 1.88, US_BREAKS.no2)],
      ["SO2", so2 == null ? null : epaIndex(so2 / 2.62, US_BREAKS.so2)],
      ["CO", coUg == null ? null : epaIndex((coUg / 1000) / 1.145, US_BREAKS.co)],
      ["O3", o3 == null ? null : epaIndex(o3 / 1960, US_BREAKS.o3)],
    ];
    const scored = usFromParts(pairs.filter(([name]) => name !== "O3"));
    scored.parts = pairs;
    const pollutants = [
      { name: "PM2.5", value: pm25v, unit: "µg/m³" },
      { name: "PM10", value: pm10v, unit: "µg/m³" },
      { name: "NO2", value: no2, unit: "µg/m³" },
      { name: "SO2", value: so2, unit: "µg/m³" },
      { name: "CO", value: coUg == null ? null : coUg / 1000, unit: "mg/m³" },
      { name: "O3", value: o3, unit: "µg/m³", model: true },
    ].map((row) => ({
      ...row,
      sub: pairs.find(([name]) => name === row.name)[1],
      model: row.name === "O3",
    }));
    return { ...scored, pollutants, time: new Date(endMs).toISOString() };
  }

  function usFromDaily(pm25, pm10) {
    const pairs = [
      ["PM2.5", epaIndex(pm25, US_BREAKS.pm25)],
      ["PM10", epaIndex(pm10, US_BREAKS.pm10)],
    ];
    return usFromParts(pairs);
  }

  function scorePayload(payload, endMs) {
    const hourly = payload.hourly;
    const times = hourly.time.map((stamp) => Date.parse(`${stamp}+05:30`));
    if (scale === "us") return scoreUs(times, hourly, endMs);
    const pm25 = windowMean(times, hourly.pm2_5, endMs, 24, 16);
    const pm10 = windowMean(times, hourly.pm10, endMs, 24, 16);
    const no2 = windowMean(times, hourly.nitrogen_dioxide, endMs, 24, 16);
    const so2 = windowMean(times, hourly.sulphur_dioxide, endMs, 24, 16);
    const coUg = windowMean(times, hourly.carbon_monoxide, endMs, 8, 6);
    const o3 = windowMean(times, hourly.ozone, endMs, 8, 6);
    const scored = indicative({
      pm2_5: pm25,
      pm10,
      no2,
      so2,
      co_mg: coUg == null ? null : coUg / 1000,
      o3,
    });
    const pollutants = [
      { name: "PM2.5", value: pm25, unit: "µg/m³" },
      { name: "PM10", value: pm10, unit: "µg/m³" },
      { name: "NO2", value: no2, unit: "µg/m³" },
      { name: "SO2", value: so2, unit: "µg/m³" },
      { name: "CO", value: coUg == null ? null : coUg / 1000, unit: "mg/m³" },
      { name: "O3", value: o3, unit: "µg/m³" },
    ].map((row) => ({
      ...row,
      sub: subIndex(row.value, KNOTS[row.name]),
      model: row.name === "O3",
    }));
    return { ...scored, pollutants, time: new Date(endMs).toISOString() };
  }

  function scoreSeries(payload, endMs, count) {
    const points = [];
    for (let i = count - 1; i >= 0; i -= 1) {
      const t = endMs - i * 3600000;
      const scored = scorePayload(payload, t);
      if (scored.aqi == null) continue;
      const pm = scored.pollutants.find((row) => row.name === "PM2.5");
      const clock = new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" });
      points.push({
        t,
        aqi: scored.aqi,
        pm25: pm ? pm.value : null,
        label: clock.slice(0, 2),
        clock,
      });
    }
    return points;
  }

  const api = {
    PM25,
    BANDS,
    EMPTY,
    subIndex,
    KNOTS,
    categoryFor,
    bandStyle,
    bands,
    rgb,
    setScale(next) { scale = next === "us" ? "us" : "in"; },
    getScale() { return scale; },
    usFromDaily,
    indicative,
    windowMean,
    scorePayload,
    scoreSeries,
    roundHalfUp,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AQI = api;
})(typeof window !== "undefined" ? window : globalThis);
