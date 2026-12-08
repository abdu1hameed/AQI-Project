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
    areas: null,
    areaReadings: new Map(),
    areaMarkers: [],
    areaFocus: null,
    hourly: new Map(),
    camsDaily: null,
    cpcbData: null,
    payloads: new Map(),
    areaPayloads: new Map(),
    hourlyDual: new Map(),
    scale: "in",
    areasPromise: null,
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

  function popupCard(title, reading, extra = "") {
    if (!reading || reading.aqi == null) {
      const why = reading && reading.note ? esc(reading.note) : "No reading yet.";
      return `<p class="popup-name">${esc(title)}</p>${extra}<p class="popup-line">${why}</p>`;
    }
    const style = AQI.bandStyle(reading.category);
    const origin = originLabel(reading);
    return `<p class="popup-name">${esc(title)}</p>${extra}
      <p class="popup-num" style="color:${style.color};text-shadow:0 0 22px ${style.color}">${esc(formatAqi(reading.aqi))}</p>
      <p class="popup-band" style="background:${style.color};color:${style.ink}">${esc(reading.category || "")}</p>
      ${origin ? `<p class="popup-origin">${esc(origin)}</p>` : ""}
      <p class="popup-line">Dominant: ${esc(reading.dominant || "—")}</p>
      <p class="popup-line">${esc(reading.when || "")}</p>
      ${reading.source ? `<p class="popup-line">${esc(reading.source)}</p>` : ""}`;
  }

  function popupHtml(place, reading) {
    const extra = place.station_id ? `<p class="popup-id">${esc(place.station_id)}</p>` : "";
    return popupCard(shortName(place), reading, extra);
  }

  function originLabel(reading) {
    if (!reading || reading.aqi == null) return "";
    if (reading.origin === "cpcb") return "CPCB station";
    if (reading.origin === "openaq") return "OpenAQ station";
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
    state.indiaMap = L.map("map", {
      scrollWheelZoom: true,
      zoomSnap: 0,
      zoomDelta: 1,
      maxBoundsViscosity: 1,
    }).setView([22.8, 79.5], 5);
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
    state.hydMap.fitBounds(hydBounds, { padding: [48, 48] });
    Heat.attach(state.indiaMap);
    state.indiaMap.on("zoomend moveend", syncAreaVisibility);
    applyIndiaFrame(true);
    setTimeout(() => {
      state.indiaMap.invalidateSize();
      state.hydMap.invalidateSize();
      applyIndiaFrame(true);
    }, 60);
  }

  function indiaFrameBounds() {
    // State outline, plus Sri Lanka so the south coast is not the edge of the frame.
    return L.latLngBounds([5.5, 68.0], [37.25, 97.55]);
  }

  function applyIndiaFrame(reset) {
    const map = state.indiaMap;
    if (!map) return;
    const size = map.getSize();
    if (!size.x || !size.y) return;
    const frame = indiaFrameBounds();
    const zoom = map.getBoundsZoom(frame, false, L.point(16, 16));
    map.setMinZoom(zoom);
    map.setMaxBounds(frame.pad(0.06));
    map.options.maxBoundsViscosity = 1;
    if (reset || map.getZoom() < zoom) map.setView(frame.getCenter(), zoom, { animate: false });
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
    const counts = new Map(AQI.bands().map((band) => [band.name, 0]));
    let empty = 0;
    state.locations.forEach((place) => {
      const reading = readingOf(place);
      if (reading && reading.category && reading.aqi != null && counts.has(reading.category)) {
        counts.set(reading.category, counts.get(reading.category) + 1);
      } else empty += 1;
    });
    const rows = AQI.bands().map((band) => `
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

  function fillSelected(title, reading) {
    $("sel-kicker").textContent = title;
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
    figure.style.color = "";
    figure.style.textShadow = "";
    const bits = [];
    if (reading && reading.dominant) bits.push(reading.dominant);
    if (reading && reading.when) bits.push(reading.when);
    if (reading && reading.note && reading.aqi == null) bits.push(reading.note);
    $("sel-meta").textContent = bits.join("\n");
    $("sel-origin").textContent = originLabel(reading);
    renderBreakdown(reading);
    $("health").textContent = reading && reading.category ? (HEALTH[reading.category] || "") : "";
  }

  function renderSelected() {
    if (state.areaFocus) {
      fillSelected(`${state.areaFocus.name}, ${state.areaFocus.city}`, state.areaReadings.get(state.areaFocus.key));
      return;
    }
    const place = state.locations.find((item) => placeKey(item) === state.selected) || state.locations.find((item) => item.place_name === "Hyderabad");
    if (!place) return;
    const reading = readingOf(place);
    fillSelected(place.station_id ? `${place.station_id} · ${shortName(place)}` : place.place_name, reading);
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
    refreshPanels();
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
    const conc = {};
    pollutants.forEach((item) => { conc[item.name] = item.value; });
    const category = row.category || AQI.categoryFor(row.aqi);
    return {
      aqi: row.aqi,
      aqiIn: row.aqi,
      category,
      categoryIn: category,
      dominant: row.dominant,
      pollutants,
      conc: { pm25: conc["PM2.5"], pm10: conc.PM10, no2: conc.NO2, so2: conc.SO2, co: conc.CO, o3: conc.O3 },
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
    state.cpcbData = data;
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
    applyAreaCpcb();
    return { cities, stations };
  }

  function stationIndian(conc) {
    const pairs = [
      ["PM2.5", AQI.subIndex(conc.pm25, AQI.KNOTS["PM2.5"])],
      ["PM10", AQI.subIndex(conc.pm10, AQI.KNOTS.PM10)],
    ].filter(([, value]) => value != null);
    if (!pairs.length) return { aqi: null, category: null, dominant: null };
    const worst = Math.max(...pairs.map(([, value]) => value));
    const dominant = pairs.filter(([, value]) => value === worst).map(([name]) => name).join(" and ");
    const aqi = AQI.roundHalfUp(worst);
    return { aqi, category: AQI.categoryFor(aqi), dominant };
  }

  async function applyOpenaq(token) {
    let data;
    try {
      const response = await fetch("data/openaq_latest.json");
      if (!response.ok) return 0;
      data = await response.json();
    } catch {
      return 0;
    }
    if (token !== state.token || !data || !data.fetched_at) return 0;
    const age = Date.now() - Date.parse(data.fetched_at);
    if (!Number.isFinite(age) || age < -5 * 60 * 1000 || age > 6 * 60 * 60 * 1000) return 0;
    let cities = 0;
    Object.entries(data.cities || {}).forEach(([name, row]) => {
      const place = state.locations.find((item) => item.place_type === "city" && item.place_name === name);
      if (!place) return;
      const existing = state.readings.get(name);
      if (existing && existing.origin === "cpcb") return;
      const conc = { pm25: row.pm25, pm10: row.pm10 };
      const indian = stationIndian(conc);
      if (indian.aqi == null) return;
      const scored = state.scale === "us" ? AQI.usFromDaily(conc.pm25, conc.pm10) : indian;
      if (!scored || scored.aqi == null) return;
      state.readings.set(name, {
        aqi: scored.aqi,
        aqiIn: indian.aqi,
        category: scored.category,
        categoryIn: indian.category,
        dominant: scored.dominant || indian.dominant,
        conc,
        pollutants: [
          { name: "PM2.5", value: conc.pm25, unit: "µg/m³", sub: state.scale === "us" ? null : AQI.subIndex(conc.pm25, AQI.KNOTS["PM2.5"]) },
          { name: "PM10", value: conc.pm10, unit: "µg/m³", sub: state.scale === "us" ? null : AQI.subIndex(conc.pm10, AQI.KNOTS.PM10) },
        ],
        when: row.updated ? prettyTime(row.updated) : "OpenAQ",
        source: row.station ? `OpenAQ station, ${row.station}.` : "OpenAQ station.",
        origin: "openaq",
        note: "",
      });
      cities += 1;
    });
    if (cities) {
      const line = cities === 1 ? "1 city is an OpenAQ station" : `${cities} cities are OpenAQ stations`;
      state.sourceLine = `${line} from the last few hours. CPCB still wins where that file is fresh. Other pins are a model estimate, and the model under-reads winter smog in north India.`;
    }
    return cities;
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
    return Object.keys(bucket).sort().map((key) => {
      const packed = bucket[key];
      const value = AQI.getScale() === "us" ? AQI.usFromDaily(packed[3], packed[4]).aqi : packed[0];
      return [`${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6)}`, value];
    }).filter(([, value]) => value != null);
  }

  function select(key, fly = true) {
    state.areaFocus = null;
    state.selected = key;
    renderSelected();
    renderStations();
    renderTable();
    const place = state.locations.find((item) => placeKey(item) === key);
    if (!place || !fly) return;
    const marker = state.indiaMarkers.get(key);
    if (marker) {
      state.indiaMap.flyTo(marker.getLatLng(), Math.max(state.indiaMap.getZoom(), place.place_type === "city" ? 11 : 12), { duration: 0.6 });
      marker.openPopup();
    }
    const hyd = state.hydMarkers.get(key);
    if (hyd) {
      state.hydMap.flyTo(hyd.getLatLng(), 12, { duration: 0.6 });
      hyd.openPopup();
    }
    refreshPanels();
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
    const us = AQI.getScale() === "us";
    const scored = us ? AQI.usFromDaily(packed[3], packed[4]) : null;
    const pmSub = (name, value, knots) => {
      if (!us) return AQI.subIndex(value, knots);
      const pair = scored.parts.find((item) => item[0] === name);
      return pair ? pair[1] : null;
    };
    return {
      aqi: us ? scored.aqi : packed[0],
      category: us ? scored.category : packed[1],
      dominant: us ? (scored.dominant || packed[2]) : packed[2],
      when: prettyDate(iso),
      source: us ? "Station archive, daily PM on the US scale. Gases are not converted from a daily mean." : "Station archive, daily value",
      origin: "archive",
      note: "",
      pollutants: packed.length >= 9 ? [
        { name: "PM2.5", value: packed[3], unit: "µg/m³", sub: pmSub("PM2.5", packed[3], AQI.KNOTS["PM2.5"]) },
        { name: "PM10", value: packed[4], unit: "µg/m³", sub: pmSub("PM10", packed[4], AQI.KNOTS.PM10) },
        { name: "NO2", value: packed[5], unit: "µg/m³", sub: us ? null : AQI.subIndex(packed[5], AQI.KNOTS.NO2) },
        { name: "SO2", value: packed[6], unit: "µg/m³", sub: us ? null : AQI.subIndex(packed[6], AQI.KNOTS.SO2) },
        { name: "CO", value: packed[7], unit: "mg/m³", sub: us ? null : AQI.subIndex(packed[7], AQI.KNOTS.CO) },
        { name: "O3", value: packed[8], unit: "µg/m³", sub: us ? null : AQI.subIndex(packed[8], AQI.KNOTS.O3) },
      ] : null,
    };
  }

  const LIVE_CACHE_KEY = "aqi-live-v1";
  const LIVE_CACHE_TTL = 45 * 60 * 1000;

  function wait(ms) {
    return new Promise((resolve) => { setTimeout(resolve, ms); });
  }

  async function fetchModel(url) {
    let pause = 450;
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (response.status === 429 || response.status >= 500) {
          lastError = new Error(`Air-quality feed returned ${response.status}`);
          if (attempt === 2) throw lastError;
          await wait(pause);
          pause *= 2;
          continue;
        }
        if (!response.ok) throw new Error(`Air-quality feed returned ${response.status}`);
        const payload = await response.json();
        return Array.isArray(payload) ? payload : [payload];
      } catch (error) {
        lastError = error;
        if (attempt === 2) throw error.name === "AbortError" ? new Error("Air-quality feed timed out.") : error;
        await wait(pause);
        pause *= 2;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError || new Error("Air-quality feed did not respond.");
  }

  function modelQuery(extra, places = state.locations) {
    const params = new URLSearchParams({
      latitude: places.map((place) => place.latitude).join(","),
      longitude: places.map((place) => place.longitude).join(","),
      hourly: "pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone",
      timezone: "Asia/Kolkata",
      domains: "cams_global",
      ...extra,
    });
    return `https://air-quality-api.open-meteo.com/v1/air-quality?${params}`;
  }

  function paceGap(count) {
    if (count <= 1) return 0;
    const tail = 900;
    const slots = count - 1;
    const aimed = Math.round((6500 - tail) / slots);
    const soonest = Math.ceil((5000 - tail) / slots);
    const latest = Math.floor((7800 - tail) / slots);
    const floor = Math.min(Math.max(160, soonest), Math.max(160, latest));
    const cap = Math.max(floor, latest);
    return Math.min(cap, Math.max(floor, aimed));
  }

  function showLoadbar(done, total, estimateMs) {
    const bar = $("loadbar");
    if (!bar) return;
    bar.hidden = false;
    const seconds = Math.max(5, Math.min(8, Math.round((estimateMs || 6500) / 1000)));
    $("loadbar-text").textContent = `Loading live air data — about ${seconds} s`;
    $("loadbar-count").textContent = `${done} of ${total} loaded`;
    $("loadbar-fill").style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  }

  function hideLoadbar() {
    const bar = $("loadbar");
    if (bar) bar.hidden = true;
  }

  function runPaced(jobs, token) {
    const gap = paceGap(jobs.length);
    const estimateMs = jobs.length <= 1 ? 1200 : gap * (jobs.length - 1) + 900;
    showLoadbar(0, jobs.length, estimateMs);
    return new Promise((resolve) => {
      if (!jobs.length) {
        hideLoadbar();
        resolve();
        return;
      }
      let next = 0;
      let active = 0;
      let done = 0;
      const started = performance.now();
      const kick = () => {
        if (token !== state.token) {
          hideLoadbar();
          resolve();
          return;
        }
        const elapsed = performance.now() - started;
        while (active < 3 && next < jobs.length && elapsed + 30 >= next * gap) {
          const job = jobs[next];
          next += 1;
          active += 1;
          Promise.resolve()
            .then(job)
            .catch(() => {})
            .then(() => {
              active -= 1;
              done += 1;
              showLoadbar(done, jobs.length, estimateMs);
              if (done === jobs.length) {
                hideLoadbar();
                resolve();
              } else kick();
            });
        }
        if (next < jobs.length && active < 3 && done < jobs.length) {
          const waitFor = Math.max(40, next * gap - (performance.now() - started));
          setTimeout(kick, waitFor);
        }
      };
      kick();
    });
  }

  function underScale(scale, fn) {
    const previous = AQI.getScale();
    AQI.setScale(scale);
    try {
      return fn();
    } finally {
      AQI.setScale(previous);
    }
  }

  function packScore(scored) {
    return {
      aqi: scored.aqi,
      category: scored.category,
      dominant: scored.dominant,
      pollutants: scored.pollutants,
      note: scored.note,
    };
  }

  function dualFromPayload(payload, end, withHours) {
    const inn = underScale("in", () => AQI.scorePayload(payload, end));
    const us = underScale("us", () => AQI.scorePayload(payload, end));
    const hourly = withHours ? {
      in: underScale("in", () => AQI.scoreSeries(payload, end, 48)),
      us: underScale("us", () => AQI.scoreSeries(payload, end, 48)),
    } : null;
    return { scales: { in: packScore(inn), us: packScore(us) }, hourly };
  }

  function faceReading(base, dual) {
    const face = dual.scales[state.scale] || dual.scales.in;
    return {
      ...base,
      ...face,
      scales: dual.scales,
      origin: base.origin || "model",
    };
  }

  function chunkList(list, size) {
    const out = [];
    for (let index = 0; index < list.length; index += size) out.push(list.slice(index, index + size));
    return out;
  }

  function saveLiveCache() {
    try {
      const places = {};
      state.readings.forEach((reading, key) => {
        if (!reading || reading.aqi == null) return;
        places[key] = {
          aqi: reading.aqi,
          category: reading.category,
          dominant: reading.dominant,
          pollutants: reading.pollutants,
          when: reading.when,
          source: reading.source,
          origin: reading.origin,
          note: reading.note,
          scales: reading.scales || null,
          aqiIn: reading.aqiIn,
          categoryIn: reading.categoryIn,
          conc: reading.conc || null,
          hourly: state.hourlyDual.get(key) || null,
        };
      });
      const areas = {};
      state.areaReadings.forEach((reading, key) => {
        if (!reading || reading.aqi == null) return;
        areas[key] = {
          aqi: reading.aqi,
          category: reading.category,
          dominant: reading.dominant,
          pollutants: reading.pollutants,
          when: reading.when,
          source: reading.source,
          origin: reading.origin,
          scales: reading.scales || null,
        };
      });
      sessionStorage.setItem(LIVE_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), places, areas }));
    } catch (error) {
      /* a full cache is optional; the page still works without it */
    }
  }

  function restoreLiveCache() {
    try {
      const raw = sessionStorage.getItem(LIVE_CACHE_KEY);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved || !saved.savedAt || Date.now() - saved.savedAt > LIVE_CACHE_TTL) return false;
      if (!saved.places || !Object.keys(saved.places).length) return false;
      let applied = 0;
      state.locations.forEach((place) => {
        const key = placeKey(place);
        const row = saved.places[key];
        if (!row) return;
        const reading = { ...row };
        if (reading.scales && reading.scales[state.scale] && reading.origin !== "cpcb" && reading.origin !== "openaq") {
          Object.assign(reading, reading.scales[state.scale]);
        }
        state.readings.set(key, reading);
        if (row.hourly) state.hourlyDual.set(key, row.hourly);
        if (place.place_type === "city" && row.hourly && row.hourly[state.scale]) {
          state.hourly.set(place.place_name, row.hourly[state.scale]);
        }
        applied += 1;
      });
      Object.entries(saved.areas || {}).forEach(([key, row]) => {
        const reading = { ...row };
        if (reading.scales && reading.scales[state.scale]) Object.assign(reading, reading.scales[state.scale]);
        state.areaReadings.set(key, reading);
      });
      return applied > 0;
    } catch (error) {
      return false;
    }
  }

  function endFrom(payload, predicate) {
    let end = null;
    payload.hourly.time.forEach((stamp) => {
      const ms = Date.parse(`${stamp}+05:30`);
      if (predicate(ms, stamp) && (end == null || ms > end)) end = ms;
    });
    return end;
  }

  async function loadLive(options = {}) {
    const token = ++state.token;
    state.loading = true;
    setBanner("");
    applyBlank("Loading");
    render();
    if (!options.fresh && restoreLiveCache()) {
      state.loading = false;
      state.sourceLine = modelSourceLine();
      setStatus("Current air, model estimate.");
      hideLoadbar();
      render();
      paintHeat();
      paintAreaMarkers();
      ensureHistory(true).then(() => { if (state.history) renderCompare(); }).catch(() => {});
      return;
    }
    if (options.fresh) {
      try { sessionStorage.removeItem(LIVE_CACHE_KEY); } catch (error) { /* ignore */ }
    }
    setStatus("Fetching the current model estimate…");
    try {
      if (state.areasPromise) {
        state.areas = (await state.areasPromise) || state.areas;
      }
      if (token !== state.token) return;
      const jobs = liveJobs(token);
      await runPaced(jobs, token);
      if (token !== state.token) return;
      const official = await applyCpcb(token);
      if (token !== state.token) return;
      await applyOpenaq(token);
      if (token !== state.token) return;
      saveLiveCache();
      const usedOfficial = official && (official.cities || official.stations);
      setStatus(usedOfficial ? "Current air." : "Current air, model estimate.");
      state.sourceLine = modelSourceLine();
      ensureHistory(true).then(() => {
        if (token !== state.token || !state.history) return;
        renderCompare();
        refreshPanels();
      }).catch(() => {});
    } catch (error) {
      if (token !== state.token) return;
      applyBlank("The air-quality feed did not respond.");
      setBanner(`${error.message} Check the connection and use Refresh.`);
      setStatus("Could not load the current estimate.");
      state.sourceLine = "";
      hideLoadbar();
    } finally {
      if (token === state.token) {
        state.loading = false;
        render();
        paintHeat();
        paintAreaMarkers();
      }
    }
  }

  function liveJobs(token) {
    const hyd = [];
    const rest = [];
    state.locations.forEach((place) => {
      if (place.place_name === "Hyderabad" || place.place_type === "hyderabad_station") hyd.push(place);
      else rest.push(place);
    });
    const batches = [hyd, ...chunkList(rest, 16)].filter((batch) => batch.length);
    const jobs = batches.map((batch, index) => () => runCityBatch(batch, token, index === 0));
    collectAreaJobs().forEach((slice) => {
      jobs.push(() => runAreaBatch(slice, token));
    });
    return jobs;
  }

  async function runCityBatch(batch, token, first) {
    if (token !== state.token) return;
    const payloads = await fetchModel(modelQuery({ past_hours: "80", forecast_hours: "1" }, batch));
    if (token !== state.token) return;
    if (payloads.length !== batch.length) return;
    batch.forEach((place, index) => {
      const payload = payloads[index];
      const end = endFrom(payload, (ms) => ms <= Date.now());
      const key = placeKey(place);
      if (end == null) {
        state.readings.set(key, { aqi: null, category: null, dominant: null, note: "No current hour in the feed.", when: "", source: "" });
        return;
      }
      const dual = dualFromPayload(payload, end, place.place_type === "city");
      state.payloads.set(key, { payload, end });
      state.readings.set(key, faceReading({
        when: prettyTime(new Date(end).toISOString()),
        source: "About 45 km. Ozone is listed, and left out of the number.",
        origin: "model",
      }, dual));
      if (dual.hourly) {
        state.hourlyDual.set(key, dual.hourly);
        state.hourly.set(place.place_name, dual.hourly[state.scale] || dual.hourly.in);
      }
    });
    if (first) {
      state.sourceLine = modelSourceLine();
      setStatus("Current air, model estimate.");
      ensureHistory(true).then(() => {
        if (token !== state.token || !state.history) return;
        renderCompare();
      }).catch(() => {});
    }
    render();
    paintHeat();
  }

  function collectAreaJobs() {
    if (!state.areas) return [];
    const pending = [];
    Object.entries(state.areas.cities).forEach(([city, list]) => {
      list.forEach((area) => {
        const key = `${city}|${area.match}`;
        if (state.areaReadings.has(key)) return;
        pending.push({ city, area, key });
      });
    });
    return chunkList(pending, 24);
  }

  async function runAreaBatch(slice, token) {
    if (token !== state.token || !slice.length) return;
    const need = [];
    slice.forEach((job) => {
      const near = nearestPlaceReading(job.area.latitude, job.area.longitude);
      if (near) {
        state.areaReadings.set(job.key, { ...near, scales: near.scales || null });
        return;
      }
      need.push(job);
    });
    if (!need.length) {
      paintAreaMarkers();
      return;
    }
    const payloads = await fetchModel(areaQuery(need));
    if (token !== state.token) return;
    need.forEach((job, index) => {
      if (state.areaReadings.get(job.key)?.origin === "cpcb") return;
      const payload = payloads[index];
      if (!payload) return;
      const end = endFrom(payload, (ms) => ms <= Date.now());
      if (end == null) return;
      const dual = dualFromPayload(payload, end, false);
      state.areaPayloads.set(job.key, { payload, end });
      state.areaReadings.set(job.key, faceReading({
        when: prettyTime(new Date(end).toISOString()),
        source: "About 45 km. Nearby areas can share this number until a station reading is live.",
        origin: "model",
      }, dual));
    });
    paintAreaMarkers();
    refreshPanels();
  }

  async function ensureHistory(quiet) {
    if (state.history) return;
    if (!quiet) setStatus("Opening the station archive…");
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
    document.querySelectorAll("[data-scale]").forEach((button) => {
      button.addEventListener("click", () => setScale(button.dataset.scale));
    });
    $("mode-now").addEventListener("click", () => setMode("live"));
    $("mode-past").addEventListener("click", () => setMode("past"));
    $("refresh").addEventListener("click", () => { if (state.mode === "live") loadLive({ fresh: true }); });
    $("day").addEventListener("change", (event) => {
      state.date = event.target.value;
      if (state.mode === "past") loadPast(event.target.value);
    });
    $("cmp-a").addEventListener("change", () => renderCompare());
    $("cmp-b").addEventListener("change", () => renderCompare());
    window.addEventListener("resize", () => {
      if (state.indiaMap) {
        state.indiaMap.invalidateSize();
        applyIndiaFrame(false);
      }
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

  function kmBetween(aLat, aLon, bLat, bLon) {
    const p1 = (aLat * Math.PI) / 180;
    const p2 = (bLat * Math.PI) / 180;
    const dp = ((bLat - aLat) * Math.PI) / 180;
    const dl = ((bLon - aLon) * Math.PI) / 180;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }

  function nearestPlaceReading(lat, lon) {
    let best = null;
    let bestKm = 0.6;
    state.locations.forEach((place) => {
      const distance = kmBetween(place.latitude, place.longitude, lat, lon);
      if (distance < bestKm) {
        bestKm = distance;
        best = state.readings.get(placeKey(place));
      }
    });
    return best ? { ...best } : null;
  }

  function applyAreaCpcb() {
    const data = state.cpcbData;
    if (!data || !state.areas) return;
    Object.entries(data.cities || {}).forEach(([city, row]) => {
      (row.stations || []).forEach((station) => {
        if (!cpcbRowFresh(station)) return;
        const text = (station.station || "").toLowerCase();
        const area = (state.areas.cities[city] || []).find((item) => item.kind === "station" && item.match && text.includes(item.match));
        if (!area) return;
        state.areaReadings.set(`${city}|${area.match}`, cpcbReading(station, ""));
      });
    });
    paintAreaMarkers();
  }

  function areaQuery(slice) {
    const params = new URLSearchParams({
      latitude: slice.map((job) => job.area.latitude).join(","),
      longitude: slice.map((job) => job.area.longitude).join(","),
      hourly: "pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone",
      timezone: "Asia/Kolkata",
      domains: "cams_global",
      past_hours: "32",
      forecast_hours: "1",
    });
    return `https://air-quality-api.open-meteo.com/v1/air-quality?${params}`;
  }

  function areaPopup(area, reading) {
    return popupCard(area.name, reading);
  }

  function paintAreaMarkers() {
    state.areaMarkers.forEach(({ key, area, marker }) => {
      const reading = state.areaReadings.get(key);
      const category = reading && reading.aqi != null ? reading.category : null;
      const style = markerStyle(category);
      marker.setStyle({ ...style, radius: 6 });
      marker.setPopupContent(areaPopup(area, reading));
    });
  }

  function syncAreaVisibility() {
    if (!state.indiaMap) return;
    const zoom = state.indiaMap.getZoom();
    const bounds = state.indiaMap.getBounds();
    state.areaMarkers.forEach(({ marker }) => {
      const show = zoom >= 9 && bounds.contains(marker.getLatLng());
      const onMap = state.indiaMap.hasLayer(marker);
      if (show && !onMap) marker.addTo(state.indiaMap);
      if (!show && onMap) marker.remove();
    });
  }

  function buildAreaMarkers() {
    if (!state.areas || !state.indiaMap || state.areaMarkers.length) return;
    Object.entries(state.areas.cities || {}).forEach(([city, list]) => {
      list.forEach((area) => {
        const close = state.locations.some((place) => kmBetween(place.latitude, place.longitude, area.latitude, area.longitude) < 0.4);
        if (close) return;
        const key = `${city}|${area.match}`;
        const marker = L.circleMarker([area.latitude, area.longitude], markerStyle(null))
          .bindPopup("")
          .on("click", () => focusArea(key));
        marker.setStyle({ radius: 6 });
        attachLabel(marker, area.name, state.indiaMap, 10, "right", [8, 0]);
        state.areaMarkers.push({ key, city, area, marker });
      });
    });
    syncAreaVisibility();
  }

  function focusArea(key) {
    const found = state.areaMarkers.find((item) => item.key === key);
    let city = "";
    let name = "";
    if (found) {
      city = found.city;
      name = found.area.name;
    } else if (state.areas) {
      Object.entries(state.areas.cities).some(([place, list]) => list.some((area) => {
        if (`${place}|${area.match}` !== key) return false;
        city = place;
        name = area.name;
        return true;
      }));
    }
    if (!city) return;
    state.areaFocus = { key, city, name };
    state.selected = city;
    renderSelected();
    renderTable();
    refreshPanels();
    let target = found ? found.marker.getLatLng() : null;
    if (!target && state.areas && state.areas.cities[city]) {
      const area = state.areas.cities[city].find((item) => `${city}|${item.match}` === key);
      if (area) target = L.latLng(area.latitude, area.longitude);
    }
    if (target) {
      state.indiaMap.flyTo(target, Math.max(state.indiaMap.getZoom(), 11), { duration: 0.5 });
      syncAreaVisibility();
      if (found && found.marker && state.indiaMap.hasLayer(found.marker)) found.marker.openPopup();
    }
  }

  function focusCityName() {
    if (state.areaFocus) return state.areaFocus.city;
    const place = state.locations.find((item) => placeKey(item) === state.selected);
    if (place && place.place_type === "city") return place.place_name;
    return "Hyderabad";
  }

  function dayValue(city, iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const compact = iso.replaceAll("-", "");
    if (iso >= "2015-01-01" && iso <= (state.history?.archiveEnd || "2020-07-01")) {
      const packed = state.history && state.history.places[city] && state.history.places[city][compact];
      if (!packed) return null;
      if (AQI.getScale() !== "us") return packed[0];
      const scored = AQI.usFromDaily(packed[3], packed[4]);
      return scored.aqi;
    }
    if (iso >= "2022-08-04") {
      const value = state.camsDaily && state.camsDaily.places[city] && state.camsDaily.places[city][compact];
      if (value == null) return null;
      if (AQI.getScale() !== "us") return Array.isArray(value) ? value[0] : value;
      const pm25 = Array.isArray(value) ? value[1] : null;
      if (pm25 == null) return null;
      return AQI.usFromDaily(pm25, null).aqi;
    }
    return null;
  }

  function modelSourceLine() {
    if (state.scale === "us") {
      return "US AQI, EPA NowCast on the last 12 hours of PM2.5 and PM10. Model estimate. The model under-reads winter smog in north India until station data is live.";
    }
    return "Model estimate, on a grid of about 45 km. The model smooths local peaks and tends to read low in north-Indian winter smog.";
  }

  function rescoreStored() {
    state.readings.forEach((reading, key) => {
      if (!reading || reading.origin === "cpcb" || reading.origin === "openaq") return;
      const raw = state.payloads.get(key);
      if (raw) {
        const scored = AQI.scorePayload(raw.payload, raw.end);
        state.readings.set(key, {
          ...reading,
          aqi: scored.aqi,
          category: scored.category,
          dominant: scored.dominant,
          pollutants: scored.pollutants,
          origin: "model",
          note: scored.note,
        });
        return;
      }
      if (reading.scales && reading.scales[state.scale]) {
        state.readings.set(key, { ...reading, ...reading.scales[state.scale] });
      }
    });
    state.locations.forEach((place) => {
      if (place.place_type !== "city") return;
      const key = placeKey(place);
      const raw = state.payloads.get(key);
      if (raw) {
        state.hourly.set(place.place_name, AQI.scoreSeries(raw.payload, raw.end, 48));
        return;
      }
      const dual = state.hourlyDual.get(key);
      if (dual && dual[state.scale]) state.hourly.set(place.place_name, dual[state.scale]);
    });
    state.areaPayloads.forEach((raw, key) => {
      const prev = state.areaReadings.get(key);
      if (prev && (prev.origin === "cpcb" || prev.origin === "openaq")) return;
      const scored = AQI.scorePayload(raw.payload, raw.end);
      state.areaReadings.set(key, {
        ...(prev || {}),
        aqi: scored.aqi,
        category: scored.category,
        dominant: scored.dominant,
        pollutants: scored.pollutants,
        origin: "model",
      });
    });
    state.areaReadings.forEach((reading, key) => {
      if (!reading || state.areaPayloads.has(key)) return;
      if (reading.scales && reading.scales[state.scale]) {
        state.areaReadings.set(key, { ...reading, ...reading.scales[state.scale] });
      }
    });
    state.readings.forEach((reading, key) => {
      if (!reading || !reading.aqiIn || !reading.conc) return;
      if (state.scale === "in") {
        reading.aqi = reading.aqiIn;
        reading.category = reading.categoryIn;
        return;
      }
      const scored = AQI.usFromDaily(reading.conc.pm25, reading.conc.pm10);
      if (scored.aqi == null) return;
      state.readings.set(key, { ...reading, aqi: scored.aqi, category: scored.category, dominant: scored.dominant || reading.dominant });
    });
  }

  function paintScaleButtons() {
    document.querySelectorAll("[data-scale]").forEach((button) => {
      button.setAttribute("aria-checked", button.dataset.scale === state.scale ? "true" : "false");
    });
  }

  function setScale(next) {
    state.scale = next === "us" ? "us" : "in";
    AQI.setScale(state.scale);
    try { localStorage.setItem("aqi-scale", state.scale); } catch (error) { /* private mode */ }
    const url = new URL(location.href);
    if (state.scale === "us") url.searchParams.set("scale", "us");
    else url.searchParams.delete("scale");
    history.replaceState(null, "", url);
    paintScaleButtons();
    if (state.mode === "past" && state.date) {
      loadPast(state.date);
      return;
    }
    rescoreStored();
    if (![...state.readings.values()].some((row) => row.origin === "cpcb" || row.origin === "openaq")) {
      state.sourceLine = modelSourceLine();
    }
    render();
    paintAreaMarkers();
    paintHeat();
  }

  function paintHeat() {
    if (typeof Heat === "undefined" || !state.locations.length) return;
    const points = [];
    state.locations.forEach((place) => {
      if (place.place_type !== "city") return;
      const reading = state.readings.get(place.place_name);
      if (reading && reading.aqi != null) points.push({ lat: place.latitude, lon: place.longitude, aqi: reading.aqi });
    });
    if (state.areas) {
      Object.entries(state.areas.cities).forEach(([city, list]) => {
        list.forEach((area) => {
          const reading = state.areaReadings.get(`${city}|${area.match}`);
          if (reading && reading.aqi != null) points.push({ lat: area.latitude, lon: area.longitude, aqi: reading.aqi });
        });
      });
    }
    Heat.setPoints(points);
  }

  function refreshPanels() {
    if (typeof Panels === "undefined" || !state.locations.length) return;
    const cityName = focusCityName();
    const reading = state.areaFocus
      ? state.areaReadings.get(state.areaFocus.key)
      : state.readings.get(cityName);
    const areas = ((state.areas && state.areas.cities[cityName]) || []).map((area) => {
      const key = `${cityName}|${area.match}`;
      const row = state.areaReadings.get(key);
      return {
        key,
        name: area.name,
        aqi: row ? row.aqi : null,
        category: row ? row.category : null,
        origin: row && row.origin === "cpcb" ? "cpcb" : "model",
      };
    });
    const pack = (name, stateName) => {
      const row = state.readings.get(name);
      const pm = row && row.pollutants && row.pollutants.find((pollutant) => pollutant.name === "PM2.5");
      return {
        name,
        state: stateName,
        aqi: row ? row.aqi : null,
        category: row ? row.category : null,
        pm25: pm ? pm.value : null,
        when: row ? row.when : "",
      };
    };
    const cities = state.locations.filter((item) => item.place_type === "city").map((item) => pack(item.place_name, Panels.STATES[item.place_name] || ""));
    const capitals = Panels.CAPITALS.map(([stateName, name]) => pack(name, stateName));
    Panels.render({
      cityName,
      reading: reading || null,
      hourly: state.hourly.get(cityName) || [],
      areas,
      cities,
      capitals,
      dayValue,
    });
  }

  function openDay(iso) {
    if (dayValue(focusCityName(), iso) == null) return;
    state.date = iso;
    $("day").value = iso;
    setMode("past");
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
      const queryScale = new URLSearchParams(location.search).get("scale");
      let initialScale = "in";
      if (queryScale === "us" || queryScale === "in") initialScale = queryScale;
      else {
        try {
          const saved = localStorage.getItem("aqi-scale");
          if (saved === "us" || saved === "in") initialScale = saved;
        } catch (error) { /* ignore */ }
      }
      state.scale = initialScale;
      AQI.setScale(initialScale);
      paintScaleButtons();
      Panels.mount({
        refresh: refreshPanels,
        onDay: openDay,
        onCity: (name) => select(name, true),
        onArea: focusArea,
      });
      loadTrend();
      state.areasPromise = fetch("data/areas.json").then((response) => (response.ok ? response.json() : null)).catch(() => null);
      const camsPromise = fetch("data/cams_daily.json").then((response) => (response.ok ? response.json() : null)).catch(() => null);
      setMode("live");
      Promise.all([state.areasPromise, camsPromise]).then(([areas, cams]) => {
        state.areas = areas;
        state.camsDaily = cams;
        buildAreaMarkers();
        paintAreaMarkers();
        refreshPanels();
      });
    } catch (error) {
      setBanner(error.message);
      setStatus("The page could not start.");
    }
  }

  start();
})();
