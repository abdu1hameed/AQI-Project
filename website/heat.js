/* Regional AQI colour, plus a drifting grey fog. Colour is rebuilt when the map settles. */
const Heat = (() => {
  let map = null;
  let colorCanvas = null;
  let fogCanvas = null;
  let outline = null;
  let points = [];
  let field = null;
  let fogTile = null;
  let on = true;
  let button = null;
  let timer = 0;
  let raf = 0;
  let lastFrame = 0;

  function reducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function narrow() {
    return !map || map.getSize().x < 800;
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
    let amplitude = 0.55;
    let frequency = 1;
    let total = 0;
    for (let octave = 0; octave < 4; octave += 1) {
      value += amplitude * noise(x * frequency, y * frequency);
      total += amplitude;
      amplitude *= 0.5;
      frequency *= 2.02;
    }
    return value / total;
  }

  function rgbFor(aqi) {
    if (typeof AQI !== "undefined" && AQI.rgb) return AQI.rgb(aqi);
    const t = Math.max(0, Math.min(1, aqi / 300));
    return [80 + t * 140, 150 - t * 80, 90 - t * 20];
  }

  function sample(lat, lon, near) {
    const sigma = 260;
    const cos = Math.cos((lat * Math.PI) / 180);
    let weight = 0;
    let total = 0;
    for (let i = 0; i < near.length; i += 1) {
      const point = near[i];
      const dy = (lat - point.lat) * 111;
      const dx = (lon - point.lon) * 111 * cos;
      const dist2 = dx * dx + dy * dy;
      if (dist2 > 720 * 720) continue;
      const w = Math.exp(-dist2 / (2 * sigma * sigma));
      if (w < 0.03) continue;
      weight += w;
      total += w * point.aqi;
    }
    return weight < 0.04 ? null : total / weight;
  }

  function rebuildField() {
    if (!map) return;
    const size = map.getSize();
    const step = narrow() ? 28 : 18;
    const cols = Math.max(1, Math.ceil(size.x / step));
    const rows = Math.max(1, Math.ceil(size.y / step));
    const values = new Float32Array(cols * rows);
    const bounds = map.getBounds().pad(1.2);
    const near = points.filter((point) => bounds.contains([point.lat, point.lon]));
    const pool = near.length ? near : points;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const ll = map.containerPointToLatLng([col * step + step / 2, row * step + step / 2]);
        const aqi = pool.length ? sample(ll.lat, ll.lng, pool) : null;
        values[row * cols + col] = aqi == null ? -1 : aqi;
      }
    }
    field = { step, cols, rows, values, width: size.x, height: size.y };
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

  let maskCanvas = null;
  let maskKey = "";

  function indiaMask(width, height) {
    const key = `${width}x${height}x${map.getZoom()}x${map.getCenter().lat.toFixed(2)}x${map.getCenter().lng.toFixed(2)}`;
    if (maskCanvas && maskKey === key) return maskCanvas;
    const mask = document.createElement("canvas");
    mask.width = width;
    mask.height = height;
    const maskCtx = mask.getContext("2d");
    maskCtx.beginPath();
    trace(maskCtx);
    maskCtx.fill("evenodd");
    const soft = document.createElement("canvas");
    soft.width = width;
    soft.height = height;
    const softCtx = soft.getContext("2d");
    softCtx.filter = narrow() ? "blur(8px)" : "blur(14px)";
    softCtx.drawImage(mask, 0, 0);
    maskCanvas = soft;
    maskKey = key;
    return soft;
  }

  function clipToIndia(ctx, width, height) {
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(indiaMask(width, height), 0, 0);
    ctx.globalCompositeOperation = "source-over";
  }

  function place(canvas) {
    const size = map.getSize();
    if (canvas.width !== size.x || canvas.height !== size.y) {
      canvas.width = size.x;
      canvas.height = size.y;
    }
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    return size;
  }

  function paintColor() {
    if (!map || !colorCanvas || !outline || !field) return;
    const size = place(colorCanvas);
    const ctx = colorCanvas.getContext("2d");
    ctx.clearRect(0, 0, size.x, size.y);
    if (!on || !points.length) return;
    const { step, cols, rows, values } = field;
    ctx.globalAlpha = narrow() ? 0.28 : 0.4;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const aqi = values[row * cols + col];
        if (aqi < 0) continue;
        const [r, g, b] = rgbFor(aqi);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(col * step - 2, row * step - 2, step + 4, step + 4);
      }
    }
    ctx.globalAlpha = 1;
    const soft = document.createElement("canvas");
    soft.width = size.x;
    soft.height = size.y;
    const softCtx = soft.getContext("2d");
    softCtx.filter = narrow() ? "blur(16px)" : "blur(28px)";
    softCtx.drawImage(colorCanvas, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    ctx.drawImage(soft, 0, 0);
    clipToIndia(ctx, size.x, size.y);
  }

  function ensureFogTile() {
    if (fogTile) return;
    const size = 384;
    fogTile = document.createElement("canvas");
    fogTile.width = size;
    fogTile.height = size;
    const ctx = fogTile.getContext("2d");
    const image = ctx.createImageData(size, size);
    const data = image.data;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const broad = fbm(x * 0.012, y * 0.012);
        const fine = fbm(x * 0.035 + 8, y * 0.035);
        const wisp = Math.pow(Math.max(0, broad * 0.82 + fine * 0.32 - 0.2), 1.05);
        const pixel = (y * size + x) * 4;
        data[pixel] = 214;
        data[pixel + 1] = 212;
        data[pixel + 2] = 206;
        data[pixel + 3] = Math.round(wisp * 185);
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  function paintFog(offset) {
    if (!map || !fogCanvas || !outline) return;
    const size = place(fogCanvas);
    const ctx = fogCanvas.getContext("2d");
    ctx.clearRect(0, 0, size.x, size.y);
    if (!on) return;
    ensureFogTile();
    const tile = 384;
    const x0 = -((offset % tile) + tile) % tile;
    const y0 = -(((offset * 0.35) % tile) + tile) % tile;
    ctx.globalAlpha = narrow() ? 0.22 : 0.5;
    for (let y = y0 - tile; y < size.y; y += tile) {
      for (let x = x0 - tile; x < size.x; x += tile) ctx.drawImage(fogTile, x, y);
    }
    ctx.globalAlpha = narrow() ? 0.12 : 0.28;
    const x1 = -(((offset * 0.55 + 90) % tile) + tile) % tile;
    const y1 = -(((offset * -0.25) % tile) + tile) % tile;
    for (let y = y1 - tile; y < size.y; y += tile) {
      for (let x = x1 - tile; x < size.x; x += tile) ctx.drawImage(fogTile, x, y);
    }
    ctx.globalAlpha = 1;
    clipToIndia(ctx, size.x, size.y);
  }

  function loop(now) {
    raf = window.requestAnimationFrame(loop);
    if (!on || reducedMotion()) return;
    if (now - lastFrame < (narrow() ? 90 : 40)) return;
    lastFrame = now;
    const speed = narrow() ? 5 : 8;
    paintFog((now / 1000) * speed);
  }

  function redraw() {
    rebuildField();
    paintColor();
    if (reducedMotion() || !on) paintFog(0);
  }

  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(redraw, 80);
  }

  function attach(leafletMap) {
    map = leafletMap;
    const pane = map.createPane("heat");
    pane.style.zIndex = 250;
    pane.style.pointerEvents = "none";
    colorCanvas = L.DomUtil.create("canvas", "aqi-heat");
    fogCanvas = L.DomUtil.create("canvas", "aqi-fog");
    colorCanvas.style.position = "absolute";
    fogCanvas.style.position = "absolute";
    pane.appendChild(colorCanvas);
    pane.appendChild(fogCanvas);
    const Control = L.Control.extend({
      onAdd() {
        button = L.DomUtil.create("button", "heat-toggle on");
        button.type = "button";
        button.textContent = "Heat";
        button.title = "Regional haze";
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
        if (!raf) raf = window.requestAnimationFrame(loop);
      })
      .catch(() => {});
  }

  function setPoints(list) {
    points = (list || []).filter((point) => point && point.aqi != null && Number.isFinite(point.lat) && Number.isFinite(point.lon));
    schedule();
  }

  return { attach, setPoints };
})();
