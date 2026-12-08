/* Smoky AQI haze. The field is rebuilt when the map settles. Drift only shifts the noise. */
const Heat = (() => {
  const STOPS = [
    [0, [78, 148, 108]],
    [50, [154, 168, 72]],
    [100, [214, 176, 64]],
    [180, [214, 128, 58]],
    [260, [186, 78, 72]],
    [340, [150, 64, 104]],
    [500, [98, 42, 68]],
  ];

  const asked = new URLSearchParams(location.search).get("smoke");
  const variant = asked === "drift" || asked === "b" ? "drift" : "static";

  let map = null;
  let canvas = null;
  let outline = null;
  let points = [];
  let field = null;
  let on = true;
  let button = null;
  let timer = 0;
  let driftTimer = 0;
  let phase = variant === "drift" ? 1.85 : 0;

  function reducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function narrowMap() {
    return !map || map.getSize().x < 800;
  }

  function drifting() {
    return variant === "drift" && on && !reducedMotion() && !narrowMap();
  }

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

  function hash(ix, iy) {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  }

  function fade(t) {
    return t * t * (3 - 2 * t);
  }

  function noise(x, y) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = fade(x - x0);
    const fy = fade(y - y0);
    const a = hash(x0, y0);
    const b = hash(x0 + 1, y0);
    const c = hash(x0, y0 + 1);
    const d = hash(x0 + 1, y0 + 1);
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
  }

  function fbm(x, y) {
    let value = 0;
    let amplitude = 0.5;
    let frequency = 1;
    let total = 0;
    const octaves = narrowMap() ? 3 : 4;
    for (let octave = 0; octave < octaves; octave += 1) {
      value += amplitude * noise(x * frequency, y * frequency);
      total += amplitude;
      amplitude *= 0.5;
      frequency *= 2.05;
    }
    return value / total;
  }

  function density(aqi) {
    const scale = variant === "drift" ? 1.12 : 1;
    let amount;
    if (aqi <= 50) amount = 0.04 + (aqi / 50) * 0.08;
    else if (aqi <= 100) amount = 0.12 + ((aqi - 50) / 50) * 0.18;
    else if (aqi <= 200) amount = 0.3 + ((aqi - 100) / 100) * 0.26;
    else if (aqi <= 300) amount = 0.56 + ((aqi - 200) / 100) * 0.1;
    else amount = Math.min(0.7, 0.66 + (aqi - 300) / 1200);
    return Math.min(0.7, amount * scale);
  }

  function sample(lat, lon, near) {
    let weight = 0;
    let total = 0;
    const cos = Math.cos((lat * Math.PI) / 180);
    for (let i = 0; i < near.length; i += 1) {
      const point = near[i];
      const dy = (lat - point.lat) * 111;
      const dx = (lon - point.lon) * 111 * cos;
      const dist2 = dx * dx + dy * dy;
      if (dist2 < 16) return point.aqi;
      if (dist2 > 640 * 640) continue;
      const w = 1 / (dist2 ** 1.15);
      weight += w;
      total += w * point.aqi;
    }
    return weight === 0 ? null : total / weight;
  }

  function nearby() {
    if (!map) return points;
    const bounds = map.getBounds().pad(0.6);
    return points.filter((point) => bounds.contains([point.lat, point.lon]));
  }

  function rebuildField() {
    if (!map) return;
    const size = map.getSize();
    const step = narrowMap() ? 16 : 11;
    const cols = Math.max(1, Math.ceil(size.x / step));
    const rows = Math.max(1, Math.ceil(size.y / step));
    const values = new Float32Array(cols * rows);
    const near = nearby();
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const ll = map.containerPointToLatLng([col * step + step / 2, row * step + step / 2]);
        const aqi = near.length ? sample(ll.lat, ll.lng, near) : null;
        values[row * cols + col] = aqi == null ? -1 : aqi;
      }
    }
    field = { step, cols, rows, values, width: size.x, height: size.y };
  }

  function fieldAt(x, y) {
    if (!field) return null;
    const fx = x / field.step - 0.5;
    const fy = y / field.step - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const read = (col, row) => {
      if (col < 0 || row < 0 || col >= field.cols || row >= field.rows) return -1;
      return field.values[row * field.cols + col];
    };
    const a = read(x0, y0);
    const b = read(x0 + 1, y0);
    const c = read(x0, y0 + 1);
    const d = read(x0 + 1, y0 + 1);
    const known = [a, b, c, d].filter((value) => value >= 0);
    if (!known.length) return null;
    if (known.length < 4) return known.reduce((sum, value) => sum + value, 0) / known.length;
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
  }

  function trace(ctx) {
    if (!outline || !map) return;
    outline.features.forEach((feature) => {
      const polygons = feature.geometry.type === "Polygon"
        ? [feature.geometry.coordinates]
        : feature.geometry.coordinates;
      polygons.forEach((polygon) => {
        polygon.forEach((ring) => {
          ring.forEach(([lon, lat], index) => {
            const point = map.latLngToContainerPoint([lat, lon]);
            if (index === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
          });
          ctx.closePath();
        });
      });
    });
  }

  function paint() {
    if (!map || !canvas || !outline || !field) return;
    const { width, height, step } = field;
    canvas.width = width;
    canvas.height = height;
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(canvas, topLeft);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    if (!on || !points.length) return;

    const zoom = map.getZoom();
    const freq = zoom < 6 ? 0.0034 : zoom < 9 ? 0.006 : 0.011;
    const warp = (variant === "drift" ? 46 : 34) * (zoom < 6 ? 1.3 : 0.85);
    ctx.globalCompositeOperation = "source-over";
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const nx = x * freq + phase;
        const ny = y * freq * 0.92;
        const breeze = fbm(nx, ny);
        const wisp = fbm(nx * 1.8 + 12.2, ny * 1.8 + phase * 0.45);
        const aqi = fieldAt(x + (breeze - 0.5) * warp, y + (wisp - 0.5) * warp);
        if (aqi == null || aqi < 0) continue;
        const cloud = Math.pow(Math.max(0.08, breeze * 0.72 + wisp * 0.5), 1.05);
        const alpha = Math.min(0.72, density(aqi) * cloud);
        if (alpha < 0.025) continue;
        const [r, g, b] = lerpColor(aqi);
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x + step / 2, y + step / 2, step * (0.95 + breeze * 0.85), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const soft = document.createElement("canvas");
    soft.width = width;
    soft.height = height;
    const softCtx = soft.getContext("2d");
    softCtx.filter = narrowMap() ? "blur(12px)" : "blur(22px)";
    softCtx.drawImage(canvas, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.filter = "none";
    ctx.drawImage(soft, 0, 0);

    const mask = document.createElement("canvas");
    mask.width = width;
    mask.height = height;
    const maskCtx = mask.getContext("2d");
    maskCtx.beginPath();
    trace(maskCtx);
    maskCtx.fill("evenodd");
    const softMask = document.createElement("canvas");
    softMask.width = width;
    softMask.height = height;
    const softMaskCtx = softMask.getContext("2d");
    softMaskCtx.filter = "blur(5px)";
    softMaskCtx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(softMask, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  }

  function frame() {
    if (!drifting()) return;
    phase += 0.004;
    paint();
    driftTimer = window.setTimeout(frame, 420);
  }

  function armDrift() {
    window.clearTimeout(driftTimer);
    if (drifting()) frame();
  }

  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      rebuildField();
      paint();
      armDrift();
    }, 70);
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
        button.title = "Smoky AQI haze";
        button.setAttribute("aria-pressed", "true");
        L.DomEvent.disableClickPropagation(button);
        L.DomEvent.on(button, "click", (event) => {
          L.DomEvent.stop(event);
          on = !on;
          button.setAttribute("aria-pressed", on ? "true" : "false");
          button.classList.toggle("on", on);
          if (!on) window.clearTimeout(driftTimer);
          schedule();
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

  return { attach, setPoints, variant };
})();
