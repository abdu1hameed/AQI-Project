(function () {
  const HEALTH = {
    Good: "CPCB: minimal impact.",
    Satisfactory: "CPCB: may cause minor breathing discomfort to sensitive people.",
    Moderate: "CPCB: may cause breathing discomfort to people with lung disease such as asthma, and discomfort to people with heart disease, children and older adults.",
    Poor: "CPCB: may cause breathing discomfort on prolonged exposure, and discomfort to people with heart disease.",
    "Very Poor": "CPCB: may cause respiratory illness on prolonged exposure. The effect may be stronger for people with lung or heart disease.",
    Severe: "CPCB: may cause respiratory effects even in healthy people, and serious effects for people with lung or heart disease, including during light activity.",
  };

  const ARCHIVE_START = "2015-01-01";
  let archiveEnd = "2020-07-01";
  let modelStart = "2022-08-04";

  const state = {
    locations: [],
    history: null,
    mode: "live",
    date: "2019-01-15",
    readings: new Map(),
    selected: "Hyderabad",
    sortKey: "aqi",
    sortDir: "desc",
    token: 0,
    sourceLine: "",
    indiaMap: null,
    hydMap: null,
    indiaMarkers: new Map(),
    hydMarkers: new Map(),
  };

  const $ = (id) => document.getElementById(id);

  function placeKey(place) {
    return place.place_type === "hyderabad_station" ? place.station_id : place.place_name;
  }

  function shortName(place) {
    if (place.place_type === "city") return place.place_name;
    return place.place_name.split(",")[0];
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  function istParts(date = new Date()) {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    return Object.fromEntries(fmt.formatToParts(date).map((part) => [part.type, part.value]));
  }

  function yesterdayIso() {
    const parts = istParts();
    const utc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
    return new Date(utc - 86400000).toISOString().slice(0, 10);
  }

  function prettyDate(iso) {
    const [year, month, day] = iso.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  }

  function prettyTime(isoStamp) {
    if (!isoStamp) return "";
    const parts = istParts(new Date(isoStamp));
    return `${prettyDate(`${parts.year}-${parts.month}-${parts.day}`)}, ${parts.hour}:${parts.minute} IST`;
  }

  function formatAqi(value) {
    if (value == null || Number.isNaN(value)) return "—";
    if (Number.isInteger(value)) return String(value);
    const rounded = Math.round(value * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  }

  function classifyDate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "invalid";
    if (iso < ARCHIVE_START || iso > yesterdayIso()) return "range";
    if (iso <= archiveEnd) return "archive";
    if (iso >= modelStart) return "model";
    return "gap";
  }

  function readingOf(place) {
    return state.readings.get(placeKey(place)) || null;
  }

  function setBanner(text) {
    const banner = $("banner");
    if (!text) {
      banner.hidden = true;
      banner.textContent = "";
      return;
    }
    banner.hidden = false;
    banner.textContent = text;
  }

  function setStatus(text) {
    $("status").textContent = text;
  }

  function paintDot(el, category) {
    const style = AQI.bandStyle(category);
    el.style.setProperty("--dot", style.color);
    el.style.background = category ? style.color : "transparent";
    el.style.color = category ? style.ink : "var(--text)";
  }

  function markerStyle(category) {
    const style = AQI.bandStyle(category);
    const empty = !category;
    return {
      radius: empty ? 7 : 9,
      color: "#121417",
      weight: 1.5,
      fillColor: style.color,
      fillOpacity: empty ? 0.88 : 0.95,
    };
  }

  function popupHtml(place, reading) {
    const title = esc(shortName(place));
    const id = place.station_id ? `<p class="popup-id">${esc(place.station_id)}</p>` : "";
    if (!reading || reading.aqi == null) {
      const why = reading && reading.note ? esc(reading.note) : "No reading for this date.";
      return `<strong>${title}</strong>${id}<p>${why}</p>`;
    }
    const origin = originLabel(reading);
    return `<strong>${title}</strong>${id}
      <p class="popup-aqi">${esc(formatAqi(reading.aqi))} · ${esc(reading.category)}</p>
      ${origin ? `<p class="popup-origin">${esc(origin)}</p>` : ""}
      <p>Dominant: ${esc(reading.dominant || "—")}</p>
      <p>${esc(reading.when || "")}</p>
      ${reading.source ? `<p>${esc(reading.source)}</p>` : ""}`;
  }

  function originLabel(reading) {
    if (!reading || reading.aqi == null) return "";
    if (reading.origin === "cpcb") return "CPCB station";
    if (reading.origin === "model") return "Model estimate";
    return "";
  }

  function ensureMaps() {
    if (typeof L === "undefined") throw new Error("The map library did not load.");
    const tiles = () => L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 16,
        attribution: "&copy; Esri, TomTom, Garmin, FAO, NOAA, USGS, OpenStreetMap",
      },
    );
    state.indiaMap = L.map("map", { scrollWheelZoom: true }).setView([22.8, 79.5], 5);
    tiles().addTo(state.indiaMap);
    state.hydMap = L.map("hyd-map", { scrollWheelZoom: true });
    tiles().addTo(state.hydMap);
    addStateBorders(state.indiaMap);
    addStateBorders(state.hydMap);

    const bounds = [];
    const hydBounds = [];
    state.locations.forEach((place) => {
      const key = placeKey(place);
      const latlng = [place.latitude, place.longitude];
      bounds.push(latlng);
      const marker = L.circleMarker(latlng, markerStyle(null))
        .addTo(state.indiaMap)
        .bindPopup("")
        .on("click", () => select(key, false));
      state.indiaMarkers.set(key, marker);
      if (place.place_type === "city") {
        attachLabel(marker, place.place_name, state.indiaMap, 6);
      }
      if (place.place_type === "hyderabad_station") {
        hydBounds.push(latlng);
        const hydMarker = L.circleMarker(latlng, markerStyle(null))
          .addTo(state.hydMap)
          .bindPopup("")
          .on("click", () => select(key, false));
        state.hydMarkers.set(key, hydMarker);
        const placed = {
          TG001: ["Bollaram", "top", [0, -8]],
          TG002: ["Central Univ.", "left", [-8, 0]],
          TG003: ["ICRISAT", "top", [8, -10]],
          TG004: ["Pashamylaram", "left", [-8, 6]],
          TG005: ["Sanathnagar", "right", [8, 0]],
          TG006: ["Zoo Park", "bottom", [0, 10]],
        }[place.station_id];
        attachLabel(hydMarker, placed[0], state.hydMap, 8, placed[1], placed[2]);
      }
    });
    state.indiaMap.fitBounds(bounds, { padding: [28, 28] });
    state.hydMap.fitBounds(hydBounds, { padding: [48, 48] });
    setTimeout(() => {
      state.indiaMap.invalidateSize();
      state.hydMap.invalidateSize();
    }, 60);
  }

  function addStateBorders(map) {
    const pane = map.createPane("states");
    pane.style.zIndex = 350;
    pane.style.pointerEvents = "none";
    fetch("data/india_states.geojson")
      .then((response) => response.json())
      .then((data) => {
        L.geoJSON(data, {
          pane: "states",
          interactive: false,
          style: {
            color: "#8ea0b0",
            weight: 0.7,
            opacity: 0.55,
            fill: false,
          },
        }).addTo(map);
      })
      .catch(() => {});
  }

  function attachLabel(marker, text, map, minZoom, direction = "bottom", offset = [0, 10]) {
    marker.bindTooltip(text, {
      permanent: true,
      direction,
      offset,
      className: "pin-label",
      opacity: 1,
      interactive: false,
    });
    const apply = () => {
      const element = marker.getTooltip()?.getElement();
      if (!element) return;
      element.style.display = map.getZoom() >= minZoom ? "" : "none";
    };
    map.on("zoomend", apply);
    map.whenReady(() => setTimeout(apply, 0));
  }

  function updateMarkers() {
    state.locations.forEach((place) => {
      const key = placeKey(place);
      const reading = readingOf(place);
      const category = reading && reading.aqi != null ? reading.category : null;
      const style = markerStyle(category);
      const html = popupHtml(place, reading);
      const india = state.indiaMarkers.get(key);
      india.setStyle(style);
      india.setPopupContent(html);
      const hyd = state.hydMarkers.get(key);
      if (hyd) {
        hyd.setStyle({ ...style, radius: category ? 12 : 8 });
        hyd.setPopupContent(html);
      }
    });
  }

  function renderLegend() {
    const counts = new Map(AQI.BANDS.map((band) => [band.name, 0]));
    let empty = 0;
    state.locations.forEach((place) => {
      const reading = readingOf(place);
      if (reading && reading.category && reading.aqi != null && counts.has(reading.category)) {
        counts.set(reading.category, counts.get(reading.category) + 1);
      } else empty += 1;
    });
    const rows = AQI.BANDS.map((band) => `
      <li>
        <span class="swatch" style="background:${band.color}"></span>
        <span>${band.name} <span class="range">${band.range}</span></span>
        <span class="count">${counts.get(band.name)}</span>
      </li>`).join("");
    const missing = empty
      ? `<li><span class="swatch" style="background:${AQI.EMPTY.color}"></span><span>No reading</span><span class="count">${empty}</span></li>`
      : "";
    $("legend").innerHTML = rows + missing;
  }

  function renderSelected() {
    const place = state.locations.find((item) => placeKey(item) === state.selected) || state.locations.find((item) => item.place_name === "Hyderabad");
    if (!place) return;
    const reading = readingOf(place);
    $("sel-kicker").textContent = place.station_id ? `${place.station_id} · ${shortName(place)}` : place.place_name;
    const figure = $("sel-aqi");
    figure.classList.add("dim");
    const value = reading && reading.aqi != null ? formatAqi(reading.aqi) : "—";
    const category = reading && reading.category ? reading.category : (state.loading ? "Loading" : "No reading");
    window.requestAnimationFrame(() => {
      figure.textContent = value;
      figure.classList.remove("dim");
    });
    const pill = $("sel-pill");
    pill.textContent = category;
    paintDot(pill, reading && reading.aqi != null ? reading.category : null);
    const bits = [];
    if (reading && reading.dominant) bits.push(reading.dominant);
    if (reading && reading.when) bits.push(reading.when);
    if (reading && reading.note && reading.aqi == null) bits.push(reading.note);
    $("sel-meta").textContent = bits.join("\n");
    $("sel-origin").textContent = originLabel(reading);
    renderBreakdown(reading);
    $("health").textContent = reading && reading.category ? (HEALTH[reading.category] || "") : "";
  }

  function renderBreakdown(reading) {
    const box = $("breakdown");
    const rows = reading && reading.pollutants ? reading.pollutants.filter((row) => row.value != null && row.sub != null) : [];
    if (!rows.length) {
      box.innerHTML = "";
      return;
    }
    const headline = rows.filter((row) => !row.model);
    const peak = Math.max(...(headline.length ? headline : rows).map((row) => row.sub));
    box.innerHTML = rows.map((row) => {
      const width = peak > 0 ? Math.max(4, Math.min(100, Math.round((row.sub / peak) * 100))) : 0;
      const style = AQI.bandStyle(AQI.categoryFor(row.sub));
      const digits = row.unit === "mg/m³" ? 2 : 1;
      const color = row.model ? "#6e6a64" : style.color;
      const note = row.model ? ` <span class="pol-note">model</span>` : "";
      return `<div class="pol">
        <span class="pol-name">${esc(row.name)}${note}</span>
        <span class="pol-track"><span style="width:${width}%;background:${color}"></span></span>
        <span class="pol-val">${row.value.toFixed(digits)} ${esc(row.unit)}</span>
      </div>`;
    }).join("");
  }

  function renderStations() {
    const stations = state.locations.filter((place) => place.place_type === "hyderabad_station");
    $("hyd-grid").innerHTML = stations.map((place) => {
      const reading = readingOf(place);
      const style = AQI.bandStyle(reading && reading.category);
      const current = placeKey(place) === state.selected ? "true" : "false";
      const tag = originLabel(reading);
      const category = reading && reading.category ? reading.category : "No reading";
      return `<button type="button" class="station-card" data-key="${esc(placeKey(place))}" style="--edge:${style.color}" aria-current="${current}">
        <span class="sid">${esc(place.station_id)}</span>
        <span class="nm">${esc(shortName(place))}<span class="cat">${esc(tag ? `${category} · ${tag}` : category)}</span></span>
        <span class="num">${esc(reading && reading.aqi != null ? formatAqi(reading.aqi) : "—")}</span>
      </button>`;
    }).join("");

    const withValues = stations.filter((place) => readingOf(place) && readingOf(place).aqi != null);
    if (withValues.length === 6) {
      $("hyd-lede").textContent = "Six monitoring stations, each at its published coordinate.";
    } else if (withValues.length === 0) {
      $("hyd-lede").textContent = "Six monitoring stations. None of them has a reading for this view.";
    } else {
      $("hyd-lede").textContent = `Six monitoring stations. ${withValues.length} have a reading in this view.`;
    }
  }

  function sortedPlaces() {
    const list = state.locations.slice();
    const dir = state.sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      const ra = readingOf(a);
      const rb = readingOf(b);
      let av;
      let bv;
      if (state.sortKey === "name") {
        av = `${a.station_id} ${shortName(a)}`.trim().toLowerCase();
        bv = `${b.station_id} ${shortName(b)}`.trim().toLowerCase();
      } else if (state.sortKey === "aqi") {
        av = ra && ra.aqi != null ? ra.aqi : null;
        bv = rb && rb.aqi != null ? rb.aqi : null;
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return (av - bv) * dir;
      } else if (state.sortKey === "category") {
        av = (ra && ra.category) || "";
        bv = (rb && rb.category) || "";
      } else {
        av = (ra && ra.dominant) || "";
        bv = (rb && rb.dominant) || "";
      }
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
    return list;
  }

  function renderTable() {
    const places = sortedPlaces();
    const known = places.filter((place) => readingOf(place) && readingOf(place).aqi != null).length;
    $("table-count").textContent = `${known} of ${places.length} with a reading`;
    $("rows").innerHTML = places.map((place) => {
      const reading = readingOf(place);
      const category = reading && reading.category && reading.aqi != null ? reading.category : "";
      const style = AQI.bandStyle(category);
      const label = place.station_id ? `${place.station_id} ${shortName(place)}` : place.place_name;
      const selected = placeKey(place) === state.selected ? "true" : "false";
      return `<tr data-key="${esc(placeKey(place))}" aria-selected="${selected}">
        <th scope="row">${esc(label)}</th>
        <td class="num">${esc(reading && reading.aqi != null ? formatAqi(reading.aqi) : "—")}</td>
        <td>${category ? `<span class="tag" style="--dot:${style.color}"><i></i>${esc(category)}</span>` : "—"}</td>
        <td>${esc(reading && reading.dominant ? reading.dominant : "—")}</td>
      </tr>`;
    }).join("");
    document.querySelectorAll("th button[data-sort]").forEach((button) => {
      const key = button.dataset.sort;
      button.setAttribute("aria-sort", key === state.sortKey ? (state.sortDir === "asc" ? "ascending" : "descending") : "none");
    });
  }

  function render() {
    updateMarkers();
    renderLegend();
    renderSelected();
    renderStations();
    renderTable();
    renderCompare();
    $("source-note").textContent = state.sourceLine;
  }

  function cpcbRowFresh(row) {
    if (!row || row.aqi == null) return false;
    if (!row.updated_at) return true;
    const age = Date.now() - Date.parse(row.updated_at);
    if (!Number.isFinite(age)) return true;
    return age >= -5 * 60 * 1000 && age <= 6 * 60 * 60 * 1000;
  }

  function cpcbReading(row, source) {
    const pollutants = (row.pollutants || []).map((item) => ({
      ...item,
      sub: AQI.subIndex(item.value, AQI.KNOTS[item.name]),
    }));
    return {
      aqi: row.aqi,
      category: row.category || AQI.categoryFor(row.aqi),
      dominant: row.dominant,
      pollutants,
      when: row.updated_at ? prettyTime(row.updated_at) : (row.updated || "CPCB"),
      source,
      origin: "cpcb",
      note: "",
    };
  }

  async function applyCpcb(token) {
    let data;
    try {
      const response = await fetch("data/cpcb_latest.json");
      if (!response.ok) return { cities: 0, stations: 0 };
      data = await response.json();
    } catch {
      return { cities: 0, stations: 0 };
    }
    if (token !== state.token || !data || !data.fetched_at) return { cities: 0, stations: 0 };
    const age = Date.now() - Date.parse(data.fetched_at);
    if (!Number.isFinite(age) || age < -5 * 60 * 1000 || age > 6 * 60 * 60 * 1000) return { cities: 0, stations: 0 };
    let cities = 0;
    let stations = 0;
    Object.entries(data.cities || {}).forEach(([name, row]) => {
      if (!cpcbRowFresh(row)) return;
      const place = state.locations.find((item) => item.place_type === "city" && item.place_name === name);
      if (!place) return;
      const count = row.stations_used || 1;
      const source = count === 1 ? "One station in the city." : `Median of ${count} stations.`;
      state.readings.set(place.place_name, cpcbReading(row, source));
      cities += 1;
    });
    Object.entries(data.stations || {}).forEach(([id, row]) => {
      if (!cpcbRowFresh(row)) return;
      const place = state.locations.find((item) => item.station_id === id);
      if (!place) return;
      state.readings.set(id, cpcbReading(row, ""));
      stations += 1;
    });
    if (cities || stations) {
      const bits = [];
      if (cities) bits.push(cities === 1 ? "1 city is a CPCB reading" : `${cities} cities are CPCB readings`);
      if (stations) bits.push(stations === 1 ? "1 Hyderabad station is a CPCB reading" : `${stations} Hyderabad stations are CPCB readings`);
      state.sourceLine = `${bits.join(", and ")} from the last few hours. The other pins are a model estimate. The model smooths local peaks and tends to read low in north-Indian winter smog.`;
    }
    return { cities, stations };
  }

  function renderCompare() {
    const a = state.locations.find((place) => placeKey(place) === $("cmp-a").value);
    const b = state.locations.find((place) => placeKey(place) === $("cmp-b").value);
    const box = $("cmp-now");
    if (!a || !b) {
      box.innerHTML = "";
      return;
    }
    box.innerHTML = [a, b].map((place) => {
      const reading = readingOf(place);
      const value = reading && reading.aqi != null ? formatAqi(reading.aqi) : "—";
      const category = reading && reading.category && reading.aqi != null ? reading.category : "No reading";
      const origin = originLabel(reading);
      return `<div><p class="cmp-name">${esc(place.station_id ? place.station_id + " " + shortName(place) : place.place_name)}</p><p class="cmp-num">${esc(value)}</p><p class="cmp-cat">${esc(category)}</p>${origin ? `<p class="cmp-src">${esc(origin)}</p>` : ""}</div>`;
    }).join("");
    if (!state.history) {
      $("cmp-note").textContent = "The lines appear once the station archive has loaded.";
      return;
    }
    const seriesA = overlapSeries(a);
    const seriesB = overlapSeries(b);
    const dates = seriesA.map(([day]) => day).filter((day) => seriesB.some(([other]) => other === day));
    const left = seriesA.filter(([day]) => dates.includes(day));
    const right = seriesB.filter(([day]) => dates.includes(day));
    if (left.length < 2) {
      Charts.clear($("cmp-chart"));
      $("cmp-note").textContent = "These two places do not share enough archive days to draw a line.";
      return;
    }
    Charts.drawLines($("cmp-chart"), [
      { name: shortName(a), color: "#c8c4bc", points: left },
      { name: shortName(b), color: "#c4a15a", points: right },
    ]);
    const first = dates[0];
    const last = dates[dates.length - 1];
    $("cmp-note").textContent = `${left.length} shared station-archive days, ${prettyDate(first)} to ${prettyDate(last)}. The numbers above are this view.`;
  }

  function overlapSeries(place) {
    const bucket = state.history.places[placeKey(place)] || {};
    return Object.keys(bucket).sort().map((key) => [`${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6)}`, bucket[key][0]]);
  }

  function select(key, fly = true) {
    state.selected = key;
    renderSelected();
    renderStations();
    renderTable();
    const place = state.locations.find((item) => placeKey(item) === key);
    if (!place || !fly) return;
    const marker = state.indiaMarkers.get(key);
    if (marker) {
      state.indiaMap.flyTo(marker.getLatLng(), Math.max(state.indiaMap.getZoom(), place.place_type === "city" ? 7 : 11), { duration: 0.6 });
      marker.openPopup();
    }
    const hyd = state.hydMarkers.get(key);
    if (hyd) {
      state.hydMap.flyTo(hyd.getLatLng(), 12, { duration: 0.6 });
      hyd.openPopup();
    }
  }

  function applyBlank(note) {
    state.readings = new Map();
    state.locations.forEach((place) => {
      state.readings.set(placeKey(place), { aqi: null, category: null, dominant: null, note, when: "", source: "" });
    });
  }

  function archiveReading(place, iso) {
    if (!state.history) return null;
    const key = placeKey(place);
    const bucket = state.history.places[key];
    if (!bucket) return null;
    const packed = bucket[iso.replaceAll("-", "")];
    if (!packed) return null;
    return {
      aqi: packed[0],
      category: packed[1],
      dominant: packed[2],
      when: prettyDate(iso),
      source: "Station archive, daily value",
      origin: "archive",
      note: "",
      pollutants: packed.length >= 9 ? [
        { name: "PM2.5", value: packed[3], unit: "µg/m³", sub: AQI.subIndex(packed[3], AQI.KNOTS["PM2.5"]) },
        { name: "PM10", value: packed[4], unit: "µg/m³", sub: AQI.subIndex(packed[4], AQI.KNOTS.PM10) },
        { name: "NO2", value: packed[5], unit: "µg/m³", sub: AQI.subIndex(packed[5], AQI.KNOTS.NO2) },
        { name: "SO2", value: packed[6], unit: "µg/m³", sub: AQI.subIndex(packed[6], AQI.KNOTS.SO2) },
        { name: "CO", value: packed[7], unit: "mg/m³", sub: AQI.subIndex(packed[7], AQI.KNOTS.CO) },
        { name: "O3", value: packed[8], unit: "µg/m³", sub: AQI.subIndex(packed[8], AQI.KNOTS.O3) },
      ] : null,
    };
  }

  async function fetchModel(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Air-quality feed returned ${response.status}`);
    const payload = await response.json();
    return Array.isArray(payload) ? payload : [payload];
  }

  function modelQuery(extra) {
    const params = new URLSearchParams({
      latitude: state.locations.map((place) => place.latitude).join(","),
      longitude: state.locations.map((place) => place.longitude).join(","),
      hourly: "pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone",
      timezone: "Asia/Kolkata",
      domains: "cams_global",
      ...extra,
    });
    return `https://air-quality-api.open-meteo.com/v1/air-quality?${params}`;
  }

  function endFrom(payload, predicate) {
    let end = null;
    payload.hourly.time.forEach((stamp) => {
      const ms = Date.parse(`${stamp}+05:30`);
      if (predicate(ms, stamp) && (end == null || ms > end)) end = ms;
    });
    return end;
  }

  async function loadLive() {
    const token = ++state.token;
    state.loading = true;
    setBanner("");
    setStatus("Fetching the current model estimate…");
    applyBlank("Loading");
    render();
    try {
      const payloads = await fetchModel(modelQuery({ past_hours: "48", forecast_hours: "1" }));
      if (token !== state.token) return;
      if (payloads.length !== state.locations.length) throw new Error("The feed returned an unexpected number of places.");
      state.locations.forEach((place, index) => {
        const payload = payloads[index];
        const end = endFrom(payload, (ms) => ms <= Date.now());
        if (end == null) {
          state.readings.set(placeKey(place), { aqi: null, category: null, dominant: null, note: "No current hour in the feed.", when: "", source: "" });
          return;
        }
        const scored = AQI.scorePayload(payload, end);
        state.readings.set(placeKey(place), {
          aqi: scored.aqi,
          category: scored.category,
          dominant: scored.dominant,
          pollutants: scored.pollutants,
          when: prettyTime(new Date(end).toISOString()),
          source: "About 45 km. Ozone is listed, and left out of the number.",
          origin: "model",
          note: scored.note,
        });
      });
      state.sourceLine = "Model estimate, on a grid of about 45 km. The model smooths local peaks and tends to read low in north-Indian winter smog.";
      const official = await applyCpcb(token);
      if (token !== state.token) return;
      const usedOfficial = official && (official.cities || official.stations);
      setStatus(usedOfficial ? "Current air." : "Current air, model estimate.");
    } catch (error) {
      if (token !== state.token) return;
      applyBlank("The air-quality feed did not respond.");
      setBanner(`${error.message} Check the connection and use Refresh.`);
      setStatus("Could not load the current estimate.");
      state.sourceLine = "";
    } finally {
      if (token === state.token) {
        state.loading = false;
        render();
      }
    }
  }

  async function ensureHistory() {
    if (state.history) return;
    setStatus("Opening the station archive…");
    const response = await fetch("data/history.json");
    if (!response.ok) throw new Error("The station archive did not load.");
    state.history = await response.json();
    archiveEnd = state.history.archiveEnd || archiveEnd;
    modelStart = state.history.modelStart || modelStart;
  }

  async function loadPast(iso) {
    const token = ++state.token;
    state.loading = true;
    setBanner("");
    const kind = classifyDate(iso);
    const input = $("day");
    input.value = iso;
    input.setAttribute("aria-invalid", kind === "range" || kind === "invalid" ? "true" : "false");

    if (kind === "range" || kind === "invalid") {
      applyBlank("Choose a date from 1 January 2015 through yesterday.");
      setBanner("That date is outside the record. Choose a day from 1 January 2015 through yesterday.");
      setStatus("Outside the available dates.");
      state.sourceLine = "The station archive starts on 1 January 2015. Yesterday is the latest past day.";
      state.loading = false;
      render();
      return;
    }
    if (kind === "gap") {
      applyBlank("No source covers this day.");
      setBanner("No source covers this day. The station archive ends on 1 July 2020, and the CAMS archive begins on 4 August 2022.");
      setStatus(prettyDate(iso));
      state.sourceLine = "There is no record between 2 July 2020 and 3 August 2022.";
      state.loading = false;
      render();
      return;
    }

    applyBlank("Loading");
    render();
    try {
      if (kind === "archive") {
        await ensureHistory();
        if (token !== state.token) return;
        state.locations.forEach((place) => {
          const found = archiveReading(place, iso);
          state.readings.set(placeKey(place), found || {
            aqi: null,
            category: null,
            dominant: null,
            note: "No reading for this date.",
            when: prettyDate(iso),
            source: "Station archive",
          });
        });
        const known = [...state.readings.values()].filter((item) => item.aqi != null).length;
        setStatus(`${prettyDate(iso)} · station archive`);
        state.sourceLine = known
          ? "Archive values are the project’s daily AQI. Empty days were left empty on purpose."
          : "The archive has this calendar day, but not a reading for these places.";
        setBanner("");
      } else {
        setStatus(`Fetching the CAMS archive for ${prettyDate(iso)}…`);
        const payloads = await fetchModel(modelQuery({ start_date: iso, end_date: iso }));
        if (token !== state.token) return;
        if (payloads.length !== state.locations.length) throw new Error("The feed returned an unexpected number of places.");
        state.locations.forEach((place, index) => {
          const payload = payloads[index];
          const end = endFrom(payload, (ms) => {
            const parts = istParts(new Date(ms));
            return `${parts.year}-${parts.month}-${parts.day}` === iso;
          });
          if (end == null) {
            state.readings.set(placeKey(place), { aqi: null, category: null, dominant: null, note: "No model hour on this date.", when: prettyDate(iso), source: "" });
            return;
          }
          const scored = AQI.scorePayload(payload, end);
          state.readings.set(placeKey(place), {
            aqi: scored.aqi,
            category: scored.category,
            dominant: scored.dominant,
            pollutants: scored.pollutants,
            when: prettyDate(iso),
            source: "About 45 km. Ozone is listed, and left out of the number.",
            origin: "model",
            note: scored.note,
          });
        });
        setStatus(`${prettyDate(iso)} · model archive`);
        state.sourceLine = "This day is a model estimate. The model smooths local peaks and tends to read low in north-Indian winter smog.";
        setBanner("");
      }
    } catch (error) {
      if (token !== state.token) return;
      applyBlank("Could not load this date.");
      setBanner(error.message);
      setStatus("Could not load this date.");
      state.sourceLine = "";
    } finally {
      if (token === state.token) {
        state.loading = false;
        render();
      }
    }
  }

  function setMode(mode) {
    state.mode = mode;
    $("mode-now").setAttribute("aria-checked", mode === "live" ? "true" : "false");
    $("mode-past").setAttribute("aria-checked", mode === "past" ? "true" : "false");
    $("when").classList.toggle("open", mode === "past");
    $("day").disabled = mode !== "past";
    $("refresh").hidden = mode !== "live";
    if (mode === "live") loadLive();
    else loadPast($("day").value || state.date);
  }

  function bind() {
    $("mode-now").addEventListener("click", () => setMode("live"));
    $("mode-past").addEventListener("click", () => setMode("past"));
    $("refresh").addEventListener("click", () => { if (state.mode === "live") loadLive(); });
    $("day").addEventListener("change", (event) => {
      state.date = event.target.value;
      if (state.mode === "past") loadPast(event.target.value);
    });
    $("cmp-a").addEventListener("change", () => renderCompare());
    $("cmp-b").addEventListener("change", () => renderCompare());
    window.addEventListener("resize", () => {
      if (state.indiaMap) state.indiaMap.invalidateSize();
      if (state.hydMap) state.hydMap.invalidateSize();
    });
    document.body.addEventListener("click", (event) => {
      const keyHolder = event.target.closest("[data-key]");
      if (keyHolder && keyHolder.dataset.key) select(keyHolder.dataset.key, true);
      const sort = event.target.closest("button[data-sort]");
      if (sort) {
        const key = sort.dataset.sort;
        if (state.sortKey === key) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        else {
          state.sortKey = key;
          state.sortDir = key === "name" ? "asc" : "desc";
        }
        renderTable();
      }
    });
  }

  function fillCompareSelects() {
    const options = state.locations.map((place) => {
      const key = placeKey(place);
      const label = place.station_id ? `${place.station_id} ${shortName(place)}` : place.place_name;
      return `<option value="${esc(key)}">${esc(label)}</option>`;
    }).join("");
    $("cmp-a").innerHTML = options;
    $("cmp-b").innerHTML = options;
    $("cmp-a").value = "Hyderabad";
    $("cmp-b").value = "Delhi";
  }

  async function loadTrend() {
    try {
      const response = await fetch("data/hyderabad_trend.json");
      if (!response.ok) return;
      const trend = await response.json();
      Charts.drawTrend($("trend"), trend);
      Charts.drawHeatmap($("heatmap"), trend);
      $("trend-note").textContent = [trend.lockdown && trend.lockdown.text, "The line breaks where a day is missing, including July 2020 to August 2022."].filter(Boolean).join(" ");
      $("heat-note").textContent = trend.takeaway || "";
    } catch {
      $("trend-note").textContent = "The Hyderabad series did not load.";
    }
  }

  async function start() {
    try {
      const response = await fetch("data/locations.json");
      if (!response.ok) throw new Error("The map locations did not load.");
      state.locations = await response.json();
      const max = yesterdayIso();
      const input = $("day");
      input.max = max;
      input.min = ARCHIVE_START;
      fillCompareSelects();
      ensureMaps();
      bind();
      loadTrend();
      setMode("live");
      ensureHistory().then(() => { if (state.history) renderCompare(); }).catch(() => {});
    } catch (error) {
      setBanner(error.message);
      setStatus("The page could not start.");
    }
  }

  start();
})();
