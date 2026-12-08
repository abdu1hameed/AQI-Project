/* A light AQI wash for the current view. Redrawn when the map settles, not on every frame. */
const Heat = (() => {
  const STOPS = [
    [0, [92, 168, 120]],
    [50, [168, 184, 78]],
    [100, [214, 186, 72]],
    [200, [214, 142, 70]],
    [300, [196, 96, 78]],
    [400, [164, 78, 112]],
    [500, [112, 54, 74]],
  ];

  let map = null;
  let canvas = null;
  let outline = null;
  let points = [];
  let on = true;
  let button = null;
  let timer = 0;

  function lerpColor(aqi) {
    const value = Math.max(0, Math.min(500, aqi));
    let lower = STOPS[0];
    let upper = STOPS[STOPS.length - 1];
    for (let i = 1; i < STOPS.length; i += 1) {
      if (value <= STOPS[i][0]) {
        lower = STOPS[i - 1];
        upper = STOPS[i];
        break;
      }
    }
    const span = upper[0] - lower[0] || 1;
    const t = (value - lower[0]) / span;
    return lower[1].map((channel, index) => Math.round(channel + (upper[1][index] - channel) * t));
  }

  function sample(lat, lon) {
    let weight = 0;
    let total = 0;
    const cos = Math.cos((lat * Math.PI) / 180);
    for (let i = 0; i < points.length; i += 1) {
      const point = points[i];
      const dy = (lat - point.lat) * 111;
      const dx = (lon - point.lon) * 111 * cos;
      const dist2 = dx * dx + dy * dy;
      if (dist2 < 9) return point.aqi;
      if (dist2 > 700 * 700) continue;
      const w = 1 / (dist2 ** 1.35);
      weight += w;
      total += w * point.aqi;
    }
    return weight === 0 ? null : total / weight;
  }

  function trace(ctx) {
    if (!outline) return;
    const project = (lon, lat) => map.latLngToContainerPoint([lat, lon]);
    outline.features.forEach((feature) => {
      const polygons = feature.geometry.type === "Polygon"
        ? [feature.geometry.coordinates]
        : feature.geometry.coordinates;
      polygons.forEach((polygon) => {
        polygon.forEach((ring) => {
          ring.forEach(([lon, lat], index) => {
            const point = project(lon, lat);
            if (index === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
          });
          ctx.closePath();
        });
      });
    });
  }

  function redraw() {
    if (!map || !canvas || !outline) return;
    const size = map.getSize();
    const narrow = size.x < 800;
    const step = narrow ? 14 : 9;
    canvas.width = size.x;
    canvas.height = size.y;
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(canvas, topLeft);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, size.x, size.y);
    if (!on || !points.length) return;
    ctx.globalAlpha = 0.32;
    for (let y = 0; y < size.y; y += step) {
      for (let x = 0; x < size.x; x += step) {
        const ll = map.containerPointToLatLng([x + step / 2, y + step / 2]);
        const aqi = sample(ll.lat, ll.lng);
        if (aqi == null) continue;
        const [r, g, b] = lerpColor(aqi);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x - 1, y - 1, step + 2, step + 2);
      }
    }
    ctx.globalAlpha = 1;
    const soft = document.createElement("canvas");
    soft.width = size.x;
    soft.height = size.y;
    const softCtx = soft.getContext("2d");
    softCtx.filter = narrow ? "blur(10px)" : "blur(16px)";
    softCtx.drawImage(canvas, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    ctx.filter = "none";
    ctx.drawImage(soft, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.beginPath();
    trace(ctx);
    ctx.fill("evenodd");
    ctx.globalCompositeOperation = "source-over";
  }

  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(redraw, 60);
  }

  function attach(leafletMap) {
    map = leafletMap;
    const pane = map.createPane("heat");
    pane.style.zIndex = 250;
    pane.style.pointerEvents = "none";
    canvas = L.DomUtil.create("canvas", "aqi-heat");
    canvas.style.position = "absolute";
    pane.appendChild(canvas);
    const Control = L.Control.extend({
      onAdd() {
        button = L.DomUtil.create("button", "heat-toggle on");
        button.type = "button";
        button.textContent = "Heat";
        button.title = "AQI colour across the map";
        button.setAttribute("aria-pressed", "true");
        L.DomEvent.disableClickPropagation(button);
        L.DomEvent.on(button, "click", (event) => {
          L.DomEvent.stop(event);
          on = !on;
          button.setAttribute("aria-pressed", on ? "true" : "false");
          button.classList.toggle("on", on);
          redraw();
        });
        return button;
      },
    });
    map.addControl(new Control({ position: "topright" }));
    map.on("moveend zoomend resize", schedule);
    fetch("data/india_states.geojson")
      .then((response) => response.json())
      .then((data) => {
        outline = data;
        schedule();
      })
      .catch(() => {});
  }

  function setPoints(list) {
    points = (list || []).filter((point) => point && point.aqi != null && Number.isFinite(point.lat) && Number.isFinite(point.lon));
    schedule();
  }

  return { attach, setPoints };
})();
