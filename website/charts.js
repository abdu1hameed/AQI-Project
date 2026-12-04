/* Small SVG charts. No animation beyond what the page already does. */
const Charts = (() => {
  const BANDS = [
    { max: 50, color: "#5c9a78" },
    { max: 100, color: "#8aa35a" },
    { max: 200, color: "#c4a15a" },
    { max: 300, color: "#c4845a" },
    { max: 400, color: "#b85c66" },
    { max: Infinity, color: "#8d5a6c" },
  ];

  function colorFor(aqi) {
    const band = BANDS.find((item) => aqi <= item.max);
    return band ? band.color : "#6e6a64";
  }

  function parseDay(iso) {
    return Date.parse(`${iso}T00:00:00Z`);
  }

  function clear(svg) {
    svg.replaceChildren();
    svg.setAttribute("viewBox", "0 0 10 10");
  }

  function drawLines(svg, series) {
    const width = 720;
    const height = 200;
    const pad = { l: 36, r: 12, t: 12, b: 22 };
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.replaceChildren();
    const points = series.flatMap((item) => item.points);
    if (!points.length) return;
    const minX = Math.min(...points.map(([day]) => parseDay(day)));
    const maxX = Math.max(...points.map(([day]) => parseDay(day)));
    const maxY = Math.max(100, ...points.map(([, aqi]) => aqi));
    const xOf = (day) => pad.l + ((parseDay(day) - minX) / Math.max(1, maxX - minX)) * (width - pad.l - pad.r);
    const yOf = (aqi) => pad.t + (1 - aqi / maxY) * (height - pad.t - pad.b);
    const ns = "http://www.w3.org/2000/svg";
    const node = (name, attrs) => {
      const el = document.createElementNS(ns, name);
      Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
      return el;
    };
    [0, Math.round(maxY / 2), Math.round(maxY)].forEach((tick) => {
      const y = yOf(tick);
      svg.append(node("line", { x1: pad.l, x2: width - pad.r, y1: y, y2: y, stroke: "#2c3138" }));
      const label = node("text", { x: 4, y: y + 3, fill: "#9a958c", "font-size": 10 });
      label.textContent = String(tick);
      svg.append(label);
    });
    series.forEach((item) => {
      let path = "";
      let previous = null;
      item.points.forEach(([day, aqi]) => {
        const x = xOf(day);
        const y = yOf(aqi);
        const broken = previous != null && parseDay(day) - parseDay(previous) > 86400000 * 1.5;
        path += broken || path === "" ? `M ${x} ${y}` : ` L ${x} ${y}`;
        previous = day;
      });
      svg.append(node("path", { d: path, fill: "none", stroke: item.color, "stroke-width": 1.25 }));
    });
  }

  function drawTrend(svg, trend) {
    const points = [...(trend.archive || []), ...(trend.model || [])].sort((a, b) => a[0].localeCompare(b[0]));
    drawLines(svg, [{ name: "Hyderabad", color: "#c8c4bc", points }]);
    if (!trend.lockdown) return;
    const width = 720;
    const pad = { l: 36, r: 12 };
    const days = points.map(([day]) => parseDay(day));
    const minX = Math.min(...days);
    const maxX = Math.max(...days);
    const x = pad.l + ((parseDay(trend.lockdown.date) - minX) / Math.max(1, maxX - minX)) * (width - pad.l - pad.r);
    const ns = "http://www.w3.org/2000/svg";
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", x);
    line.setAttribute("x2", x);
    line.setAttribute("y1", 12);
    line.setAttribute("y2", 178);
    line.setAttribute("stroke", "#c4a15a");
    line.setAttribute("stroke-dasharray", "2 3");
    svg.append(line);
    const text = document.createElementNS(ns, "text");
    text.setAttribute("x", Math.min(x + 4, 640));
    text.setAttribute("y", 24);
    text.setAttribute("fill", "#c4a15a");
    text.setAttribute("font-size", "11");
    text.textContent = "Lockdown";
    svg.append(text);
  }

  function drawHeatmap(host, trend) {
    const years = trend.heatmap.years;
    const cells = trend.heatmap.cells || {};
    const months = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
    const head = `<div class="heat-row heat-months"><span></span>${months.map((month) => `<span>${month}</span>`).join("")}</div>`;
    const body = years.map((year) => {
      const boxes = months.map((_, index) => {
        const key = `${year}-${String(index + 1).padStart(2, "0")}`;
        const value = cells[key];
        if (value == null) return `<i title="${key}"></i>`;
        return `<i title="${key}: ${value}" style="background:${colorFor(value)}"></i>`;
      }).join("");
      return `<div class="heat-row"><span>${year}</span>${boxes}</div>`;
    }).join("");
    host.innerHTML = head + body;
  }

  return { drawLines, drawTrend, drawHeatmap, clear };
})();
