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
    modelReadings: new Map(),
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
    areaQueued: new Set(),
    areaMarkers: [],
    areaFocus: null,
    hourly: new Map(),
    camsDaily: null,
    cpcbData: null,
    payloads: new Map(),
    areaPayloads: new Map(),
    hourlyDual: new Map(),
    scale: "in",
    bubble: "aqi",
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

  function tableReading(place) {
    if (state.mode !== "live") return readingOf(place);
    const model = state.modelReadings.get(placeKey(place));
    if (model) return model;
    const reading = readingOf(place);
    if (reading && reading.origin === "model") return reading;
    return null;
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
    if (reading.origin === "openaq") return reading.feed === "waqi" ? "WAQI station" : "OpenAQ station";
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
      zoomControl: false,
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
      const marker = L.marker(latlng, { icon: bubbleIcon(null), keyboard: true, title: shortName(place) })
        .addTo(state.indiaMap)
        .bindTooltip(shortName(place), { direction: "top", offset: [0, -18], className: "pin-label" })
        .on("click", () => select(key, false));
      state.indiaMarkers.set(key, marker);
      if (place.place_type === "hyderabad_station") {
        hydBounds.push(latlng);
        const hydMarker = L.marker(latlng, { icon: bubbleIcon(null), keyboard: true, title: shortName(place) })
          .addTo(state.hydMap)
          .bindTooltip(shortName(place), { direction: "top", offset: [0, -18], className: "pin-label" })
          .on("click", () => select(key, false));
        state.hydMarkers.set(key, hydMarker);
      }
    });
    state.hydMap.fitBounds(hydBounds, { padding: [48, 48] });
    Heat.attach(state.indiaMap);
    state.indiaMap.on("zoomend moveend", () => {
      layoutBubbles();
      paintZoomButtons();
      followMapCity();
    });
    applyIndiaFrame(true);
    layoutBubbles();
    paintZoomButtons();
    setTimeout(() => {
      state.indiaMap.invalidateSize();
      state.hydMap.invalidateSize();
      applyIndiaFrame(true);
      layoutBubbles();
      paintZoomButtons();
    }, 60);
  }

  function indiaFrameBounds() {
    // Outline extremes with a margin so the coasts are not the edge of the frame:
    // Kutch 68.18°E, Lakshadweep 73°E, Indira Point 6.75°N, Kanyakumari 8.08°N,
    // Kibithu 97.41°E, Ladakh 37.09°N.
    return L.latLngBounds([6.0, 67.2], [37.7, 98.1]);
  }

  // Overlay inset for fitBounds. Desktop keeps India to the right of the reading
  // panel. On a phone the panel is a bottom sheet, so the inset moves to the bottom.
  function mapChromePadding(map) {
    const stage = map.getContainer().getBoundingClientRect();
    const card = document.getElementById("float-card");
    const search = document.querySelector(".map-search");
    const dock = document.querySelector(".map-dock");
    const legend = document.getElementById("scalebar");
    const gap = 16;
    const phone = window.matchMedia("(max-width: 800px)").matches;
    const top = search ? Math.max(0, search.getBoundingClientRect().bottom - stage.top) + gap : gap;
    const right = dock ? Math.max(0, stage.right - dock.getBoundingClientRect().left) + gap : gap;
    let left = gap;
    let bottom = gap;
    if (phone) {
      // The dock is only a right-hand column. The sheet and the legend span the bottom.
      const legendTop = legend ? legend.getBoundingClientRect().top : stage.bottom;
      const sheetTop = card
        ? (card.classList.contains("open") ? stage.bottom - 230 : card.getBoundingClientRect().top)
        : stage.bottom;
      bottom = Math.max(0, stage.bottom - Math.min(legendTop, sheetTop)) + gap;
    } else {
      if (card) left = Math.max(0, card.getBoundingClientRect().right - stage.left) + gap;
      if (legend) bottom = Math.max(0, stage.bottom - legend.getBoundingClientRect().top) + gap;
    }
    const size = map.getSize();
    const minFree = 96;
    if (left + right > size.x - minFree) {
      const scale = (size.x - minFree) / Math.max(left + right, 1);
      left *= scale;
      right *= scale;
    }
    let bottomPad = bottom;
    let topPad = top;
    if (topPad + bottomPad > size.y - minFree) {
      const scale = (size.y - minFree) / Math.max(topPad + bottomPad, 1);
      topPad *= scale;
      bottomPad *= scale;
    }
    return {
      topLeft: [Math.round(left), Math.round(topPad)],
      bottomRight: [Math.round(right), Math.round(bottomPad)],
    };
  }

  function viewBoundsAt(map, center, zoom) {
    const size = map.getSize();
    const projected = map.project(center, zoom);
    const southWest = map.unproject(projected.add(L.point(-size.x / 2, size.y / 2)), zoom);
    const northEast = map.unproject(projected.add(L.point(size.x / 2, -size.y / 2)), zoom);
    return L.latLngBounds(southWest, northEast);
  }

  function applyIndiaFrame(reset) {
    const map = state.indiaMap;
    if (!map) return;
    const size = map.getSize();
    if (!size.x || !size.y) return;
    const frame = indiaFrameBounds();
    const pad = mapChromePadding(map);
    const paddingTL = L.point(pad.topLeft);
    const paddingBR = L.point(pad.bottomRight);
    const currentZoom = map.getZoom() || 0;
    const previousMin = map.getMinZoom();
    // getBoundsZoom refuses to go below minZoom, and a stale maxBounds listener
    // pans the offset view back. Drop both while measuring.
    map.setMaxBounds(null);
    map.setMinZoom(1);
    let zoom = map.getBoundsZoom(frame, false, paddingTL.add(paddingBR));
    if (!Number.isFinite(zoom)) {
      map.setMinZoom(previousMin);
      return;
    }
    // zoomSnap is 0, so this stays fractional. Step out slightly so rounding cannot tuck a coast under the chrome.
    zoom = Math.max(1, zoom - 0.06);
    const paddingOffset = paddingBR.subtract(paddingTL).divideBy(2);
    const swPoint = map.project(frame.getSouthWest(), zoom);
    const nePoint = map.project(frame.getNorthEast(), zoom);
    const center = map.unproject(swPoint.add(nePoint).divideBy(2).add(paddingOffset), zoom);
    const limits = viewBoundsAt(map, center, zoom);
    limits.extend(frame.getSouthWest());
    limits.extend(frame.getNorthEast());
    const atOverview = reset || currentZoom <= previousMin + 0.08 || currentZoom < zoom;
    map.setMinZoom(zoom);
    if (atOverview) map.setView(center, zoom, { animate: false });
    map.setMaxBounds(limits.pad(0.08));
    map.options.maxBoundsViscosity = 1;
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

  function bubbleFill(category) {
    if (!category) return { color: "#6e6a64", ink: "#fff" };
    if (category === "Severe" || category === "Hazardous") return { color: "#5c1024", ink: "#fff" };
    const style = AQI.bandStyle(category);
    const hex = style.color.replace("#", "");
    const red = parseInt(hex.slice(0, 2), 16);
    const green = parseInt(hex.slice(2, 4), 16);
    const blue = parseInt(hex.slice(4, 6), 16);
    const lum = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    if (lum > 165) {
      return {
        color: `rgb(${Math.round(red * 0.7)},${Math.round(green * 0.7)},${Math.round(blue * 0.55)})`,
        ink: "#fff",
      };
    }
    return { color: style.color, ink: "#fff" };
  }

  function bubbleParts(reading) {
    if (state.bubble === "pm25" || state.bubble === "pm10") {
      const name = state.bubble === "pm25" ? "PM2.5" : "PM10";
      const row = reading && reading.pollutants && reading.pollutants.find((item) => item.name === name);
      if (!row || row.value == null) return { text: "–", ...bubbleFill(null) };
      const text = row.value >= 100 ? String(Math.round(row.value)) : row.value.toFixed(1);
      return { text, ...bubbleFill(row.sub == null ? null : AQI.categoryFor(row.sub)) };
    }
    if (!reading || reading.aqi == null) return { text: "–", ...bubbleFill(null) };
    return { text: formatAqi(reading.aqi), ...bubbleFill(reading.category) };
  }

  function bubbleIcon(reading, small, picked) {
    const parts = bubbleParts(reading);
    const size = small ? 32 : (parts.text.length >= 4 ? 46 : 40);
    return L.divIcon({
      className: "bubble-wrap",
      html: `<span class="bubble${picked ? " picked" : ""}" style="background:${parts.color};color:${parts.ink};font-size:${parts.text.length >= 4 ? 10 : 12}px">${esc(parts.text)}</span>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
  }

  function isCapital(place) {
    return Boolean(place && (place.capital || (typeof Panels !== "undefined" && Panels.CAPITALS.some((row) => row[1] === place.place_name))));
  }

  function updateMarkers() {
    state.locations.forEach((place) => {
      const key = placeKey(place);
      const reading = readingOf(place);
      const picked = !state.areaFocus && key === state.selected;
      const icon = bubbleIcon(reading, false, picked);
      const india = state.indiaMarkers.get(key);
      if (india) india.setIcon(icon);
      const hyd = state.hydMarkers.get(key);
      if (hyd) hyd.setIcon(bubbleIcon(reading, false, picked));
    });
    state.areaMarkers.forEach(({ key, marker }) => {
      const reading = state.areaReadings.get(key);
      const picked = state.areaFocus && state.areaFocus.key === key;
      marker.setIcon(bubbleIcon(reading, true, picked));
    });
    layoutBubbles();
  }

  function layoutBubbles() {
    const map = state.indiaMap;
    if (!map) return;
    const zoom = map.getZoom();
    const bounds = map.getBounds();
    const gap = zoom < 6 ? 38 : zoom < 8 ? 30 : 22;
    const items = [];
    state.locations.forEach((place) => {
      const key = placeKey(place);
      const marker = state.indiaMarkers.get(key);
      if (!marker) return;
      let priority = 3;
      if (!state.areaFocus && key === state.selected) priority = 0;
      else if (isCapital(place)) priority = 1;
      else if (place.place_type === "city") priority = 2;
      items.push({ marker, priority, show: bounds.contains(marker.getLatLng()) });
    });
    state.areaMarkers.forEach((item) => {
      const show = zoom >= 9 && bounds.contains(item.marker.getLatLng());
      const priority = state.areaFocus && state.areaFocus.key === item.key ? 0 : 4;
      items.push({ marker: item.marker, priority, show });
    });
    items.sort((a, b) => a.priority - b.priority);
    const kept = [];
    items.forEach((item) => {
      const point = map.latLngToContainerPoint(item.marker.getLatLng());
      const crowded = item.show && kept.some((other) => {
        const dx = other.x - point.x;
        const dy = other.y - point.y;
        return dx * dx + dy * dy < gap * gap;
      });
      if (!item.show || (crowded && item.priority > 0)) {
        if (map.hasLayer(item.marker)) item.marker.remove();
        return;
      }
      kept.push(point);
      if (!map.hasLayer(item.marker)) item.marker.addTo(map);
      item.marker.setZIndexOffset(500 - item.priority * 50);
    });
  }

  function paintZoomButtons() {
    const button = $("zoom-out");
    const map = state.indiaMap;
    if (!button || !map) return;
    const atMin = map.getZoom() <= map.getMinZoom() + 0.001;
    button.disabled = atMin;
    button.setAttribute("aria-disabled", atMin ? "true" : "false");
  }

  function renderLegend() {
    const bar = $("scalebar");
    if (!bar) return;
    const us = AQI.getScale() === "us";
    const stops = us
      ? [[0, "#3d9a40"], [50, "#c6b423"], [100, "#ff7e00"], [150, "#d31414"], [200, "#8f3f97"], [300, "#5c1024"], [500, "#5c1024"]]
      : [[0, "#5c9a78"], [50, "#8aa35a"], [100, "#c4a15a"], [200, "#c4845a"], [300, "#b85c66"], [400, "#5c1024"], [500, "#5c1024"]];
    const labels = us
      ? [["0", 0], ["50", 50], ["100", 100], ["150", 150], ["200", 200], ["300", 300], ["301+", 500]]
      : [["0", 0], ["50", 50], ["100", 100], ["200", 200], ["300", 300], ["400", 400], ["401+", 500]];
    const gradient = stops.map(([value, color]) => `${color} ${(value / 500) * 100}%`).join(", ");
    bar.innerHTML = `<div class="scalebar-fill" style="background:linear-gradient(90deg, ${gradient})"></div>
      <div class="scalebar-labels">${labels.map(([label]) => `<span>${label}</span>`).join("")}</div>`;
  }

  function shortCategory(name) {
    if (name === "Unhealthy for Sensitive Groups") return "Unhealthy for Sensitive";
    return name;
  }

  function fillSelected(title, reading, trendCity) {
    $("sel-kicker").textContent = title;
    const figure = $("sel-aqi");
    const value = reading && reading.aqi != null ? formatAqi(reading.aqi) : "—";
    const category = reading && reading.category ? reading.category : (state.loading ? "Loading" : "No reading");
    figure.textContent = value;
    figure.style.color = reading && reading.aqi != null ? AQI.bandStyle(reading.category).color : "";
    figure.style.textShadow = "none";
    const pill = $("sel-pill");
    pill.textContent = shortCategory(category);
    paintDot(pill, reading && reading.aqi != null ? reading.category : null);
    $("sel-meta").textContent = reading && reading.when ? reading.when : (reading && reading.note && reading.aqi == null ? reading.note : "");
    $("sel-origin").textContent = originLabel(reading);
    renderBreakdown(reading);
    $("health").textContent = reading && reading.category ? (HEALTH[reading.category] || "") : "";
    drawPanelTrend(trendCity, reading && reading.category);
  }

  function drawPanelTrend(cityName, category) {
    const svg = $("panel-trend");
    if (!svg) return;
    const series = ((cityName && state.hourly.get(cityName)) || []).slice(-24);
    if (series.length < 2) {
      svg.innerHTML = "";
      return;
    }
    const width = 260;
    const height = 64;
    const pad = 6;
    const min = Math.min(...series.map((point) => point.aqi));
    const max = Math.max(...series.map((point) => point.aqi));
    const span = max - min || 1;
    const line = series.map((point, index) => {
      const x = pad + (index / (series.length - 1)) * (width - pad * 2);
      const y = height - pad - ((point.aqi - min) / span) * (height - pad * 2);
      return `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    const color = category ? AQI.bandStyle(category).color : "#c8c4bc";
    svg.innerHTML = `<path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>`;
  }

  function renderSelected() {
    if (state.areaFocus) {
      let area = null;
      const list = state.areas && state.areas.cities[state.areaFocus.city];
      if (list) area = list.find((item) => `${state.areaFocus.city}|${item.match}` === state.areaFocus.key);
      const reading = state.areaReadings.get(state.areaFocus.key);
      const stateName = typeof Panels !== "undefined" ? (Panels.STATES[state.areaFocus.city] || "") : "";
      $("sel-state").textContent = stateName ? `${state.areaFocus.city}, ${stateName}` : state.areaFocus.city;
      fillSelected(state.areaFocus.name, reading, state.areaFocus.city);
      if (area) requestWeather(area.latitude, area.longitude, pm25Of(reading));
      return;
    }
    const place = state.locations.find((item) => placeKey(item) === state.selected) || state.locations.find((item) => item.place_name === "Hyderabad");
    if (!place) return;
    const reading = readingOf(place);
    const stateName = place.place_type === "city"
      ? ((typeof Panels !== "undefined" && Panels.STATES[place.place_name]) || "")
      : "Telangana";
    $("sel-state").textContent = stateName;
    const title = place.station_id ? shortName(place) : place.place_name;
    const trendCity = place.place_type === "city" ? place.place_name : "Hyderabad";
    fillSelected(title, reading, trendCity);
    requestWeather(place.latitude, place.longitude, pm25Of(reading));
  }

  function pm25Of(reading) {
    const row = reading && reading.pollutants && reading.pollutants.find((item) => item.name === "PM2.5");
    return row ? row.value : null;
  }

  function renderBreakdown(reading) {
    const box = $("breakdown");
    const order = ["PM2.5", "PM10", "CO", "SO2", "NO2", "O3"];
    const byName = new Map((reading && reading.pollutants ? reading.pollutants : []).map((row) => [row.name, row]));
    box.innerHTML = order.map((name) => {
      const row = byName.get(name);
      const has = row && row.value != null;
      const width = has && row.sub != null ? Math.max(4, Math.min(100, Math.round((row.sub / 500) * 100))) : 0;
      const style = has && row.sub != null ? AQI.bandStyle(AQI.categoryFor(row.sub)) : AQI.EMPTY;
      const digits = row && row.unit === "mg/m³" ? 2 : 1;
      const color = row && row.model ? "#6e6a64" : style.color;
      const value = has ? `${row.value.toFixed(digits)} ${row.unit}` : "—";
      const note = row && row.model ? ` <span class="pol-note">model</span>` : "";
      return `<div class="pol">
        <span class="pol-name">${esc(name)}${note}</span>
        <span class="pol-track"><span style="width:${width}%;background:${color}"></span></span>
        <span class="pol-val">${esc(value)}</span>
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
      const ra = tableReading(a);
      const rb = tableReading(b);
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
    const known = places.filter((place) => tableReading(place) && tableReading(place).aqi != null).length;
    $("table-count").textContent = `${known} of ${places.length} with a reading`;
    $("rows").innerHTML = places.map((place) => {
      const reading = tableReading(place);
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

  const STATION_MAX_AGE = 12 * 60 * 60 * 1000;

  function stationRowFresh(row) {
    if (!row || !row.updated) return true;
    const age = Date.now() - Date.parse(row.updated);
    if (!Number.isFinite(age)) return true;
    return age >= -5 * 60 * 1000 && age <= STATION_MAX_AGE;
  }

  function openaqReading(row) {
    const conc = {
      pm25: row.pm25 == null ? null : Number(row.pm25),
      pm10: row.pm10 == null ? null : Number(row.pm10),
    };
    const indian = stationIndian(conc);
    if (indian.aqi == null) return null;
    const us = AQI.usFromDaily(conc.pm25, conc.pm10);
    const scored = state.scale === "us" && us && us.aqi != null ? us : indian;
    const count = Number(row.stations_used) || 1;
    const station = row.station || "";
    const via = row.feed === "waqi" ? "WAQI" : "OpenAQ";
    const source = count > 1
      ? `${via}, median of ${count} stations${station ? `, nearest ${station}` : ""}.`
      : (station ? `${via} station, ${station}.` : `${via} station.`);
    return {
      aqi: scored.aqi,
      aqiIn: indian.aqi,
      category: scored.category,
      categoryIn: indian.category,
      dominant: scored.dominant || indian.dominant,
      feed: row.feed === "waqi" ? "waqi" : "openaq",
      conc,
      pollutants: [
        { name: "PM2.5", value: conc.pm25, unit: "µg/m³", sub: state.scale === "us" ? null : AQI.subIndex(conc.pm25, AQI.KNOTS["PM2.5"]) },
        { name: "PM10", value: conc.pm10, unit: "µg/m³", sub: state.scale === "us" ? null : AQI.subIndex(conc.pm10, AQI.KNOTS.PM10) },
      ],
      when: row.updated ? prettyTime(row.updated) : "OpenAQ",
      source,
      origin: "openaq",
      note: "",
    };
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
    if (!Number.isFinite(age) || age < -5 * 60 * 1000 || age > STATION_MAX_AGE) return 0;
    let cities = 0;
    Object.entries(data.cities || {}).forEach(([name, row]) => {
      if (!stationRowFresh(row)) return;
      const place = state.locations.find((item) => item.place_type === "city" && item.place_name === name);
      if (!place) return;
      const existing = state.readings.get(name);
      if (existing && existing.origin === "cpcb") return;
      const reading = openaqReading(row);
      if (!reading) return;
      state.readings.set(name, reading);
      cities += 1;
    });
    let areas = 0;
    Object.entries(data.areas || {}).forEach(([key, row]) => {
      if (!stationRowFresh(row)) return;
      const existing = state.areaReadings.get(key);
      if (existing && existing.origin === "cpcb") return;
      const reading = openaqReading(row);
      if (!reading) return;
      state.areaReadings.set(key, reading);
      areas += 1;
    });
    if (cities || areas) {
      const bits = [];
      if (cities) bits.push(cities === 1 ? "1 city is an OpenAQ station" : `${cities} cities are OpenAQ stations`);
      if (areas) bits.push(areas === 1 ? "1 area is an OpenAQ station" : `${areas} areas are OpenAQ stations`);
      const prior = state.sourceLine && state.sourceLine.includes("CPCB") ? `${state.sourceLine} ` : "";
      state.sourceLine = `${prior}${bits.join(", and ")} from the last 12 hours. Where OpenAQ has no station, the pin stays a model estimate, and the model under-reads winter smog in north India.`;
    }
    return cities + areas;
  }

  async function loadOpenaqFirst(token) {
    await applyOpenaq(token);
    if (token !== state.token) return;
    render();
    paintHeat();
    paintAreaMarkers();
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
    noteProgrammaticMove();
    renderSelected();
    renderStations();
    renderTable();
    updateMarkers();
    queueCityAreas(focusCityName());
    refreshPanels();
    const place = state.locations.find((item) => placeKey(item) === key);
    if (!place || !fly || !state.indiaMap) return;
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

  const LIVE_CACHE_KEY = "aqi-live-v2";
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

  let paceRun = null;

  function runPaced(jobs, token, quiet) {
    const gap = paceGap(Math.max(jobs.length, 1));
    const estimateMs = jobs.length <= 1 ? 1200 : gap * (jobs.length - 1) + 900;
    if (!quiet) showLoadbar(0, jobs.length, estimateMs);
    const run = {
      jobs,
      token,
      next: 0,
      active: 0,
      done: 0,
      started: performance.now(),
      gap,
      estimateMs,
      quiet: !!quiet,
      finished: false,
    };
    paceRun = run;
    const promise = new Promise((resolve) => {
      const finish = () => {
        if (run.finished) return;
        run.finished = true;
        if (!run.quiet) hideLoadbar();
        resolve();
      };
      const kick = () => {
        if (run.token !== state.token) {
          finish();
          return;
        }
        const elapsed = performance.now() - run.started;
        while (run.active < 3 && run.next < run.jobs.length && elapsed + 30 >= run.next * run.gap) {
          const job = run.jobs[run.next];
          run.next += 1;
          run.active += 1;
          Promise.resolve()
            .then(job)
            .catch(() => {})
            .then(() => {
              run.active -= 1;
              run.done += 1;
              if (!run.quiet) showLoadbar(run.done, run.jobs.length, run.estimateMs);
              if (run.next >= run.jobs.length && run.active === 0) finish();
              else kick();
            });
        }
        if (!run.finished && run.next < run.jobs.length && run.active < 3) {
          const waitFor = Math.max(40, run.next * run.gap - (performance.now() - run.started));
          setTimeout(kick, waitFor);
        }
      };
      run.kick = kick;
      if (!jobs.length) {
        finish();
        return;
      }
      kick();
    });
    run.promise = promise;
    return promise;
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
          feed: reading.feed || null,
          hourly: state.hourlyDual.get(key) || null,
        };
      });
      const models = {};
      state.modelReadings.forEach((reading, key) => {
        if (!reading || reading.aqi == null) return;
        models[key] = {
          aqi: reading.aqi,
          category: reading.category,
          dominant: reading.dominant,
          pollutants: reading.pollutants,
          when: reading.when,
          source: reading.source,
          origin: "model",
          note: reading.note,
          scales: reading.scales || null,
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
      sessionStorage.setItem(LIVE_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), places, models, areas }));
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
      Object.entries(saved.models || {}).forEach(([key, row]) => {
        const reading = { ...row, origin: "model" };
        if (reading.scales && reading.scales[state.scale]) Object.assign(reading, reading.scales[state.scale]);
        state.modelReadings.set(key, reading);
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
      const official = await applyCpcb(token);
      const openaqCities = await applyOpenaq(token);
      state.loading = false;
      const station = (official && (official.cities || official.stations)) || openaqCities;
      if (!station) {
        state.sourceLine = modelSourceLine();
        setStatus("Current air, model estimate.");
      } else {
        setStatus("Current air.");
      }
      hideLoadbar();
      render();
      paintHeat();
      paintAreaMarkers();
      if (state.modelReadings.size === 0) {
        runPaced(modelJobs(token), token, true).then(() => {
          if (token === state.token) saveLiveCache();
        }).catch(() => {});
      }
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
      const openaqCities = await applyOpenaq(token);
      if (token !== state.token) return;
      saveLiveCache();
      const usedOfficial = official && (official.cities || official.stations);
      if (usedOfficial || openaqCities) setStatus("Current air.");
      else {
        setStatus("Current air, model estimate.");
        state.sourceLine = modelSourceLine();
      }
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

  function modelJobs(token) {
    const hyd = [];
    const rest = [];
    state.locations.forEach((place) => {
      if (place.place_name === "Hyderabad" || place.place_type === "hyderabad_station") hyd.push(place);
      else rest.push(place);
    });
    const batches = [hyd, ...chunkList(rest, 16)].filter((batch) => batch.length);
    const jobs = [];
    batches.forEach((batch, index) => {
      jobs.push(() => runCityBatch(batch, token, index === 0));
    });
    collectAreaJobs().forEach((slice) => {
      jobs.push(() => runAreaBatch(slice, token));
    });
    return jobs;
  }

  function liveJobs(token) {
    return [() => loadOpenaqFirst(token), ...modelJobs(token)];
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
      const existing = state.readings.get(key);
      const keepStation = existing && (existing.origin === "cpcb" || existing.origin === "openaq");
      if (end == null) {
        if (!keepStation) {
          state.readings.set(key, { aqi: null, category: null, dominant: null, note: "No current hour in the feed.", when: "", source: "" });
        }
        return;
      }
      const dual = dualFromPayload(payload, end, place.place_type === "city");
      state.payloads.set(key, { payload, end });
      const modelReading = faceReading({
        when: prettyTime(new Date(end).toISOString()),
        source: "About 45 km. Ozone is listed, and left out of the number.",
        origin: "model",
      }, dual);
      state.modelReadings.set(key, modelReading);
      if (!keepStation) state.readings.set(key, modelReading);
      if (dual.hourly) {
        state.hourlyDual.set(key, dual.hourly);
        state.hourly.set(place.place_name, dual.hourly[state.scale] || dual.hourly.in);
      }
    });
    if (first && !(state.sourceLine && (state.sourceLine.includes("OpenAQ") || state.sourceLine.includes("CPCB")))) {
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

  function pendingAreaJobs(city) {
    const list = (state.areas && state.areas.cities[city]) || [];
    const pending = [];
    list.forEach((area) => {
      const key = `${city}|${area.match}`;
      if (state.areaReadings.has(key) || state.areaQueued.has(key)) return;
      state.areaQueued.add(key);
      pending.push({ city, area, key });
    });
    return pending;
  }

  function collectAreaJobs() {
    if (!state.areas) return [];
    const pending = [];
    Object.keys(state.areas.cities).forEach((city) => {
      pending.push(...pendingAreaJobs(city));
    });
    return chunkList(pending, 24);
  }

  function queueCityAreas(city) {
    const pending = pendingAreaJobs(city);
    if (!pending.length) return;
    const token = state.token;
    const jobs = chunkList(pending, 24).map((slice) => () => runAreaBatch(slice, token));
    if (paceRun && !paceRun.finished && paceRun.token === token) {
      jobs.forEach((job) => paceRun.jobs.push(job));
      paceRun.kick();
      return;
    }
    runPaced(jobs, token, true);
  }

  async function runAreaBatch(slice, token) {
    if (token !== state.token || !slice.length) return;
    const need = [];
    slice.forEach((job) => {
      const existing = state.areaReadings.get(job.key);
      if (existing && (existing.origin === "cpcb" || existing.origin === "openaq")) return;
      const near = nearestPlaceReading(job.area.latitude, job.area.longitude);
      if (near) {
        state.areaReadings.set(job.key, { ...near, scales: near.scales || null });
        return;
      }
      need.push(job);
    });
    if (!need.length) {
      paintAreaMarkers();
      refreshPanels();
      return;
    }
    const payloads = await fetchModel(areaQuery(need));
    if (token !== state.token) return;
    need.forEach((job, index) => {
      const kept = state.areaReadings.get(job.key);
      if (kept && (kept.origin === "cpcb" || kept.origin === "openaq")) return;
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
        layoutBubbles();
        paintZoomButtons();
      }
      if (state.hydMap) state.hydMap.invalidateSize();
    });
    const sheet = $("sheet-toggle");
    if (sheet) {
      sheet.addEventListener("click", () => {
        const card = $("float-card");
        const open = card.classList.toggle("open");
        sheet.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }
    const search = $("search");
    const searchList = $("search-list");
    let searchHits = [];
    let searchIndex = -1;
    const paintSearch = () => {
      searchList.innerHTML = searchHits.map((row, index) => `<li><button type="button" role="option" data-search="${index}" aria-selected="${index === searchIndex ? "true" : "false"}">${esc(row.label)}<small>${esc(row.hint)}</small></button></li>`).join("");
    };
    const catalog = () => {
      const rows = [];
      state.locations.forEach((place) => {
        rows.push({
          label: place.place_type === "city" ? place.place_name : shortName(place),
          hint: place.place_type === "city" ? ((typeof Panels !== "undefined" && Panels.STATES[place.place_name]) || "City") : `${place.station_id} · station`,
          lat: place.latitude,
          lon: place.longitude,
          go: () => select(placeKey(place), true),
        });
      });
      if (state.areas) {
        Object.entries(state.areas.cities).forEach(([city, list]) => {
          list.forEach((area) => {
            rows.push({
              label: area.name,
              hint: `${city} · area`,
              lat: area.latitude,
              lon: area.longitude,
              go: () => focusArea(`${city}|${area.match}`),
            });
          });
        });
      }
      return rows;
    };
    if (search) {
      search.addEventListener("input", () => {
        const query = search.value.trim().toLowerCase();
        if (!query) {
          searchList.hidden = true;
          searchHits = [];
          return;
        }
        searchHits = catalog().filter((row) => `${row.label} ${row.hint}`.toLowerCase().includes(query)).slice(0, 8);
        searchIndex = searchHits.length ? 0 : -1;
        searchList.hidden = !searchHits.length;
        paintSearch();
      });
      search.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" && searchHits.length) {
          event.preventDefault();
          searchIndex = Math.min(searchHits.length - 1, searchIndex + 1);
          paintSearch();
        } else if (event.key === "ArrowUp" && searchHits.length) {
          event.preventDefault();
          searchIndex = Math.max(0, searchIndex - 1);
          paintSearch();
        } else if (event.key === "Enter") {
          event.preventDefault();
          if (searchHits[searchIndex]) {
            search.value = searchHits[searchIndex].label;
            searchList.hidden = true;
            searchHits[searchIndex].go();
          }
        } else if (event.key === "Escape") {
          searchList.hidden = true;
          $("search-form").classList.remove("expanded");
          const opener = $("search-open");
          if (opener) opener.setAttribute("aria-expanded", "false");
        }
      });
      $("search-form").addEventListener("submit", (event) => event.preventDefault());
      searchList.addEventListener("click", (event) => {
        const button = event.target.closest("[data-search]");
        if (!button) return;
        const row = searchHits[Number(button.dataset.search)];
        if (!row) return;
        search.value = row.label;
        searchList.hidden = true;
        $("search-form").classList.remove("expanded");
        const opener = $("search-open");
        if (opener) opener.setAttribute("aria-expanded", "false");
        row.go();
      });
    }
    const searchOpen = $("search-open");
    if (searchOpen && search) {
      searchOpen.addEventListener("click", () => {
        const form = $("search-form");
        const open = form.classList.toggle("expanded");
        searchOpen.setAttribute("aria-expanded", open ? "true" : "false");
        if (open) search.focus();
        else searchList.hidden = true;
      });
    }
    const locate = $("locate");
    if (locate) {
      locate.addEventListener("click", () => {
        if (!navigator.geolocation) {
          setBanner("Location is not available in this browser.");
          return;
        }
        navigator.geolocation.getCurrentPosition((position) => {
          let best = null;
          let bestKm = Infinity;
          catalog().forEach((row) => {
            const distance = kmBetween(position.coords.latitude, position.coords.longitude, row.lat, row.lon);
            if (distance < bestKm) {
              bestKm = distance;
              best = row;
            }
          });
          if (best) best.go();
        }, () => setBanner("The browser did not share a location."));
      });
    }
    const scalePick = $("scale-pick");
    if (scalePick) scalePick.addEventListener("change", () => setScale(scalePick.value));
    const monthScale = $("month-scale");
    if (monthScale) monthScale.addEventListener("change", () => setScale(monthScale.value));
    const bubblePick = $("bubble-pick");
    if (bubblePick) {
      bubblePick.addEventListener("change", () => {
        state.bubble = bubblePick.value;
        updateMarkers();
      });
    }
    const heatButton = $("heat-btn");
    if (heatButton) {
      heatButton.addEventListener("click", () => {
        const on = typeof Heat !== "undefined" ? Heat.toggle() : true;
        heatButton.setAttribute("aria-pressed", on ? "true" : "false");
        heatButton.classList.toggle("on", on);
      });
    }
    const zoomIn = $("zoom-in");
    const zoomOut = $("zoom-out");
    if (zoomIn) zoomIn.addEventListener("click", () => state.indiaMap && state.indiaMap.zoomIn());
    if (zoomOut) zoomOut.addEventListener("click", () => state.indiaMap && state.indiaMap.zoomOut());
    const recenter = $("recenter");
    if (recenter) recenter.addEventListener("click", () => applyIndiaFrame(true));
    const placesToggle = $("places-toggle");
    if (placesToggle) {
      placesToggle.addEventListener("click", () => {
        const open = document.getElementById("places").classList.toggle("shut") === false;
        placesToggle.setAttribute("aria-expanded", open ? "true" : "false");
        placesToggle.textContent = open ? "Show less" : "Show all places";
      });
    }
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
    state.areaMarkers.forEach(({ key, marker }) => {
      const reading = state.areaReadings.get(key);
      const picked = state.areaFocus && state.areaFocus.key === key;
      marker.setIcon(bubbleIcon(reading, true, picked));
    });
    layoutBubbles();
  }

  function syncAreaVisibility() {
    layoutBubbles();
  }

  function buildAreaMarkers() {
    if (!state.areas || !state.indiaMap || state.areaMarkers.length) return;
    Object.entries(state.areas.cities || {}).forEach(([city, list]) => {
      list.forEach((area) => {
        const close = state.locations.some((place) => kmBetween(place.latitude, place.longitude, area.latitude, area.longitude) < 0.4);
        if (close) return;
        const key = `${city}|${area.match}`;
        const marker = L.marker([area.latitude, area.longitude], { icon: bubbleIcon(null, true), keyboard: true, title: area.name })
          .bindTooltip(area.name, { direction: "top", offset: [0, -14], className: "pin-label" })
          .on("click", () => focusArea(key));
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
    noteProgrammaticMove();
    renderSelected();
    renderTable();
    updateMarkers();
    queueCityAreas(city);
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
    if (state.areaFocus && state.areaFocus.city) return state.areaFocus.city;
    const place = state.locations.find((item) => placeKey(item) === state.selected);
    if (!place) return "Hyderabad";
    if (place.place_type === "city") return place.place_name;
    if (place.place_type === "hyderabad_station") return "Hyderabad";
    return place.place_name;
  }

  let suppressCityFollowUntil = 0;

  function noteProgrammaticMove() {
    suppressCityFollowUntil = performance.now() + 900;
  }

  function followMapCity() {
    const map = state.indiaMap;
    if (!map || !state.locations.length || performance.now() < suppressCityFollowUntil) return;
    if (map.getZoom() < 9) return;
    const center = map.getCenter();
    let best = null;
    let bestKm = Infinity;
    state.locations.forEach((place) => {
      if (place.place_type !== "city") return;
      const distance = kmBetween(place.latitude, place.longitude, center.lat, center.lng);
      if (distance < bestKm) {
        bestKm = distance;
        best = place;
      }
    });
    if (!best || bestKm > 80) return;
    if (focusCityName() === best.place_name) return;
    state.areaFocus = null;
    state.selected = best.place_name;
    renderSelected();
    renderTable();
    updateMarkers();
    queueCityAreas(best.place_name);
    refreshPanels();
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
    state.modelReadings.forEach((reading, key) => {
      const raw = state.payloads.get(key);
      if (raw) {
        const scored = AQI.scorePayload(raw.payload, raw.end);
        state.modelReadings.set(key, {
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
      if (reading && reading.scales && reading.scales[state.scale]) {
        state.modelReadings.set(key, { ...reading, ...reading.scales[state.scale], origin: "model" });
      }
    });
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
      if (!reading) return;
      if (reading.origin === "openaq" && reading.conc) {
        if (state.scale === "in") {
          state.areaReadings.set(key, { ...reading, aqi: reading.aqiIn, category: reading.categoryIn });
        } else {
          const scored = AQI.usFromDaily(reading.conc.pm25, reading.conc.pm10);
          if (scored.aqi != null) {
            state.areaReadings.set(key, { ...reading, aqi: scored.aqi, category: scored.category, dominant: scored.dominant || reading.dominant });
          }
        }
        return;
      }
      if (state.areaPayloads.has(key)) return;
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
    const pick = $("scale-pick");
    if (pick) pick.value = state.scale;
    const monthScale = $("month-scale");
    if (monthScale) monthScale.value = state.scale;
  }

  let weatherToken = 0;
  let weatherPoint = "";
  let weatherCurrent = null;

  function weatherKey(lat, lon) {
    return `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
  }

  function weatherCondition(code, pm25) {
    const value = Number(code);
    if (value >= 95) return "Thunderstorm";
    if ((value >= 51 && value <= 67) || (value >= 80 && value <= 82)) return "Rain";
    if (value === 45 || value === 48) return "Fog";
    if (value >= 71 && value <= 77) return "Snow";
    if (pm25 != null && pm25 >= 150) return "Smoky haze";
    if (pm25 != null && pm25 >= 75 && value <= 3) return "Haze";
    if (value === 0) return "Clear";
    if (value === 1 || value === 2) return "Partly cloudy";
    return "Cloudy";
  }

  function weatherIcon(condition, day) {
    const sun = `<circle cx="16" cy="16" r="5" fill="currentColor"/><g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M16 3v3M16 26v3M3 16h3M26 16h3M6.4 6.4l2.1 2.1M23.5 23.5l2.1 2.1M25.6 6.4l-2.1 2.1M8.5 23.5l-2.1 2.1"/></g>`;
    const moon = `<path fill="currentColor" d="M18 4.5a8.5 8.5 0 1 0 7.2 12.8A7.2 7.2 0 1 1 18 4.5z"/>`;
    const cloud = `<path fill="currentColor" d="M10 22h11.2a4.3 4.3 0 0 0 .4-8.6 5.6 5.6 0 0 0-10.7-1.5A3.8 3.8 0 0 0 10 22z"/>`;
    const haze = `<g stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M6 12h20M8 16h16M6 20h18"/></g>`;
    const fog = `<g stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 11h16M8 15h18M5 19h14M9 23h12"/></g>`;
    const rain = `${cloud}<g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M11 25l-1 3M16 25l-1 3M21 25l-1 3"/></g>`;
    const storm = `${cloud}<path fill="currentColor" d="M15 22l-2 5h3l-1.4 4 5-6h-3l2-3z"/>`;
    const snow = `${cloud}<g fill="currentColor"><circle cx="11" cy="26" r="1.1"/><circle cx="16" cy="27.5" r="1.1"/><circle cx="21" cy="26" r="1.1"/></g>`;
    let body = cloud;
    if (condition === "Clear") body = day ? sun : moon;
    else if (condition === "Partly cloudy") body = `${day ? sun : moon}${cloud}`;
    else if (condition === "Haze" || condition === "Smoky haze") body = haze;
    else if (condition === "Fog") body = fog;
    else if (condition === "Rain") body = rain;
    else if (condition === "Thunderstorm") body = storm;
    else if (condition === "Snow") body = snow;
    return `<svg viewBox="0 0 32 32">${body}</svg>`;
  }

  function paintWeather(current, pm25) {
    const box = $("weather");
    if (!box || !current) return;
    const condition = weatherCondition(current.weather_code, pm25);
    $("weather-icon").innerHTML = weatherIcon(condition, current.is_day !== 0);
    const temp = current.temperature_2m;
    $("weather-temp").textContent = temp == null ? "—" : `${Math.round(temp)} °C`;
    $("weather-cond").textContent = condition;
    $("weather-hum").textContent = current.relative_humidity_2m == null ? "—" : `${Math.round(current.relative_humidity_2m)} %`;
    $("weather-wind").textContent = current.wind_speed_10m == null ? "—" : `${Number(current.wind_speed_10m).toFixed(1)} km/h`;
    $("weather-uv").textContent = current.uv_index == null ? "—" : String(Math.round(current.uv_index));
    box.hidden = false;
  }

  function requestWeather(lat, lon, pm25) {
    if (lat == null || lon == null) return;
    const key = weatherKey(lat, lon);
    if (weatherPoint === key && weatherCurrent) {
      paintWeather(weatherCurrent, pm25);
      return;
    }
    weatherPoint = key;
    const token = ++weatherToken;
    let cached = null;
    try {
      const all = JSON.parse(sessionStorage.getItem("aqi-weather-v1") || "{}");
      const row = all[key];
      if (row && Date.now() - row.savedAt < LIVE_CACHE_TTL) cached = row.data;
    } catch (error) { /* ignore */ }
    if (cached) {
      weatherCurrent = cached;
      paintWeather(cached, pm25);
      return;
    }
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,uv_index,weather_code,is_day&timezone=auto`;
    fetchModel(url).then((payloads) => {
      if (token !== weatherToken) return;
      const current = payloads[0] && payloads[0].current;
      if (!current) return;
      weatherCurrent = current;
      try {
        const all = JSON.parse(sessionStorage.getItem("aqi-weather-v1") || "{}");
        all[key] = { savedAt: Date.now(), data: current };
        sessionStorage.setItem("aqi-weather-v1", JSON.stringify(all));
      } catch (error) { /* quota */ }
      paintWeather(current, pm25);
    }).catch(() => {
      if (token === weatherToken) $("weather").hidden = true;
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
        origin: row ? (row.origin || "model") : "",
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
      const bubblePick = $("bubble-pick");
      if (bubblePick) state.bubble = bubblePick.value;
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
        queueCityAreas(focusCityName());
        refreshPanels();
      });
    } catch (error) {
      setBanner(error.message);
      setStatus("The page could not start.");
    }
  }

  start();
})();
