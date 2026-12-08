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

  function categoryFor(aqi) {
    if (aqi == null || Number.isNaN(aqi)) return null;
    if (aqi <= 50) return "Good";
    if (aqi <= 100) return "Satisfactory";
    if (aqi <= 200) return "Moderate";
    if (aqi <= 300) return "Poor";
    if (aqi <= 400) return "Very Poor";
    return "Severe";
  }

  function bandStyle(name) {
    return BANDS.find((band) => band.name === name) || EMPTY;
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

  function scorePayload(payload, endMs) {
    const hourly = payload.hourly;
    const times = hourly.time.map((stamp) => Date.parse(`${stamp}+05:30`));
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
    indicative,
    windowMean,
    scorePayload,
    scoreSeries,
    roundHalfUp,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AQI = api;
})(typeof window !== "undefined" ? window : globalThis);
