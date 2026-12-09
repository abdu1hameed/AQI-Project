/* Calendar, recent hours, rankings, health notes, and practical steps. */
const Panels = (() => {
  const STATES = {
    Ahmedabad: "Gujarat",
    Aizawl: "Mizoram",
    Amaravati: "Andhra Pradesh",
    Amritsar: "Punjab",
    Bengaluru: "Karnataka",
    Bhopal: "Madhya Pradesh",
    Chandigarh: "Chandigarh",
    Chennai: "Tamil Nadu",
    Coimbatore: "Tamil Nadu",
    Delhi: "Delhi",
    Guwahati: "Assam",
    Hyderabad: "Telangana",
    Jaipur: "Rajasthan",
    Kochi: "Kerala",
    Kolkata: "West Bengal",
    Lucknow: "Uttar Pradesh",
    Mumbai: "Maharashtra",
    Patna: "Bihar",
    Shillong: "Meghalaya",
    Thiruvananthapuram: "Kerala",
    Visakhapatnam: "Andhra Pradesh",
    Itanagar: "Arunachal Pradesh",
    Raipur: "Chhattisgarh",
    Panaji: "Goa",
    Gandhinagar: "Gujarat",
    Shimla: "Himachal Pradesh",
    Ranchi: "Jharkhand",
    Imphal: "Manipur",
    Kohima: "Nagaland",
    Bhubaneswar: "Odisha",
    Gangtok: "Sikkim",
    Agartala: "Tripura",
    Dehradun: "Uttarakhand",
    "Port Blair": "Andaman and Nicobar Islands",
    Daman: "Dadra and Nagar Haveli and Daman and Diu",
    Srinagar: "Jammu and Kashmir",
    Leh: "Ladakh",
    Kavaratti: "Lakshadweep",
    Puducherry: "Puducherry",
    Kanpur: "Uttar Pradesh",
    Noida: "Uttar Pradesh",
    Ghaziabad: "Uttar Pradesh",
    Varanasi: "Uttar Pradesh",
    Agra: "Uttar Pradesh",
    Gaya: "Bihar",
    Muzaffarpur: "Bihar",
    Jamshedpur: "Jharkhand",
    Dhanbad: "Jharkhand",
    Cuttack: "Odisha",
    Bhilai: "Chhattisgarh",
    Jodhpur: "Rajasthan",
    Kota: "Rajasthan",
    Udaipur: "Rajasthan",
    Indore: "Madhya Pradesh",
    Gwalior: "Madhya Pradesh",
    Pune: "Maharashtra",
    Nagpur: "Maharashtra",
    Surat: "Gujarat",
    Vadodara: "Gujarat",
    Ludhiana: "Punjab",
    Gurugram: "Haryana",
    Faridabad: "Haryana",
    Mysuru: "Karnataka",
    Madurai: "Tamil Nadu",
    Vijayawada: "Andhra Pradesh",
    Warangal: "Telangana",
    Silchar: "Assam",
    Haridwar: "Uttarakhand",
  };
  const WEEK = ["M", "T", "W", "T", "F", "S", "S"];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const ui = {
    year: 2026, month: 11, hours: 24, shape: "bars", rank: "worst", board: "cities",
    condition: "Asthma", boardYear: 2025, stand: "cities", monthSort: "y", monthDir: "desc", monthQuery: "", showAll: false,
  };
  const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const IN_COLOR = {
    Good: "#5c9a78",
    Satisfactory: "#8aa35a",
    Moderate: "#c4a15a",
    Poor: "#c4845a",
    "Very Poor": "#b85c66",
    Severe: "#8d5a6c",
  };
  let monthly = null;

  function indianBand(aqi) {
    if (aqi == null) return null;
    if (aqi <= 50) return "Good";
    if (aqi <= 100) return "Satisfactory";
    if (aqi <= 200) return "Moderate";
    if (aqi <= 300) return "Poor";
    if (aqi <= 400) return "Very Poor";
    return "Severe";
  }

  function monthAverage(values) {
    const present = values.filter((value) => value != null);
    if (!present.length) return null;
    return Math.floor(present.reduce((sum, value) => sum + value, 0) / present.length + 0.5);
  }

  function prettyEnd(iso) {
    const [year, month, day] = iso.split("-").map(Number);
    const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return `${day} ${names[month - 1]} ${year}`;
  }

  function renderMonthly() {
    const head = $("month-head");
    const body = $("month-rows");
    const note = $("month-note");
    if (!head || !monthly) return;
    const year = String(ui.boardYear);
    const scale = typeof AQI !== "undefined" && AQI.getScale() === "us" ? "us" : "in";
    const toDate = ui.boardYear === monthly.toDate;
    const flag = `<svg class="flag" viewBox="0 0 18 12" aria-hidden="true"><rect width="18" height="4" fill="#ff9933"/><rect y="4" width="18" height="4" fill="#ffffff"/><rect y="8" width="18" height="4" fill="#138808"/><circle cx="9" cy="6" r="1.3" fill="none" stroke="#000080" stroke-width="0.45"/></svg>`;
    const avgLabel = toDate ? `${ui.boardYear} to date` : `${ui.boardYear} Avg.`;
    const sortMark = (key) => (ui.monthSort === key ? (ui.monthDir === "desc" ? " ↓" : " ↑") : "");
    head.innerHTML = `<th scope="col" class="sticky-rank">Rank</th>
      <th scope="col" class="sticky-name"><button type="button" data-sort="name">City${sortMark("name")}</button></th>
      <th scope="col"><button type="button" data-sort="y">${avgLabel}${sortMark("y")}</button></th>
      ${MONTH_LABELS.map((label, index) => `<th scope="col"><button type="button" data-sort="${index}">${label}${sortMark(String(index))}</button></th>`).join("")}`;
    const source = ui.stand === "states"
      ? CAPITALS.map(([stateName, city]) => ({ name: stateName, city, hint: city, series: monthly.places[city] }))
      : Object.keys(monthly.places).map((city) => ({ name: city, city, hint: STATES[city] || "", series: monthly.places[city] }));
    const query = ui.monthQuery.trim().toLowerCase();
    const rows = source.filter((row) => !query || `${row.name} ${row.hint} ${row.city}`.toLowerCase().includes(query)).map((row) => {
      const block = row.series && row.series[scale] && row.series[scale][year];
      const months = block ? block.m : Array(12).fill(null);
      const avg = block ? block.y : null;
      return { ...row, months, avg };
    });
    const sortKey = ui.monthSort;
    const dir = ui.monthDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      const av = sortKey === "name" ? a.name : sortKey === "y" ? a.avg : a.months[Number(sortKey)];
      const bv = sortKey === "name" ? b.name : sortKey === "y" ? b.avg : b.months[Number(sortKey)];
      if (av == null && bv == null) return a.name.localeCompare(b.name);
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "string") return av.localeCompare(bv) * dir;
      return (av - bv) * dir || a.name.localeCompare(b.name);
    });
    const pill = (value) => {
      if (value == null) return `<td class="miss">-</td>`;
      const band = scale === "us" ? (typeof AQI !== "undefined" ? AQI.categoryFor(value) : indianBand(value)) : indianBand(value);
      const style = typeof AQI !== "undefined" ? AQI.bandStyle(band) : { color: IN_COLOR[band] || "#6e6a64", ink: "#102010" };
      return `<td><span class="aqi-pill" style="background:${style.color};color:${style.ink}">${value}</span></td>`;
    };
    body.innerHTML = rows.map((row, index) => `<tr>
      <td class="sticky-rank">${index + 1}</td>
      <td class="sticky-name"><button type="button" data-city="${esc(row.city)}">${flag}<span><strong>${esc(row.name)}</strong><small>${esc(ui.stand === "states" ? row.city : row.hint)}</small></span></button></td>
      ${pill(row.avg)}
      ${row.months.map(pill).join("")}
    </tr>`).join("");
    document.querySelectorAll("#stand-cities, #stand-states").forEach((button) => {
      const on = (button.id === "stand-cities" && ui.stand === "cities") || (button.id === "stand-states" && ui.stand === "states");
      button.setAttribute("aria-checked", on ? "true" : "false");
    });
    const legend = $("stand-legend");
    if (legend && typeof AQI !== "undefined") {
      legend.innerHTML = AQI.bands().map((band) => `<span><i style="background:${band.color}"></i>${esc(band.name)}</span>`).join("");
    }
    const scalePick = $("month-scale");
    if (scalePick) scalePick.value = scale;
    note.textContent = "Monthly averages from the CAMS atmospheric model (~45 km grid); station readings may differ. Cities that share one model cell, such as Gurugram, Noida and Faridabad, can show the same values.";
    const more = $("stand-more");
    const section = $("standings");
    const count = body.querySelectorAll("tr").length;
    if (more && section) {
      more.hidden = count <= 10;
      more.textContent = ui.showAll ? "Show less" : "Show all";
      section.classList.toggle("show-all", ui.showAll && count > 10);
    }
  }

  const CAPITALS = [
    ["Andhra Pradesh", "Amaravati"],
    ["Arunachal Pradesh", "Itanagar"],
    ["Assam", "Guwahati"],
    ["Bihar", "Patna"],
    ["Chhattisgarh", "Raipur"],
    ["Goa", "Panaji"],
    ["Gujarat", "Gandhinagar"],
    ["Haryana", "Chandigarh"],
    ["Himachal Pradesh", "Shimla"],
    ["Jharkhand", "Ranchi"],
    ["Karnataka", "Bengaluru"],
    ["Kerala", "Thiruvananthapuram"],
    ["Madhya Pradesh", "Bhopal"],
    ["Maharashtra", "Mumbai"],
    ["Manipur", "Imphal"],
    ["Meghalaya", "Shillong"],
    ["Mizoram", "Aizawl"],
    ["Nagaland", "Kohima"],
    ["Odisha", "Bhubaneswar"],
    ["Punjab", "Chandigarh"],
    ["Rajasthan", "Jaipur"],
    ["Sikkim", "Gangtok"],
    ["Tamil Nadu", "Chennai"],
    ["Telangana", "Hyderabad"],
    ["Tripura", "Agartala"],
    ["Uttar Pradesh", "Lucknow"],
    ["Uttarakhand", "Dehradun"],
    ["West Bengal", "Kolkata"],
    ["Andaman and Nicobar Islands", "Port Blair"],
    ["Chandigarh", "Chandigarh"],
    ["Dadra and Nagar Haveli and Daman and Diu", "Daman"],
    ["Delhi", "Delhi"],
    ["Jammu and Kashmir", "Srinagar"],
    ["Ladakh", "Leh"],
    ["Lakshadweep", "Kavaratti"],
    ["Puducherry", "Puducherry"],
  ];

  const CONDITIONS = {
    Asthma: {
      risk: { Good: "Low", Satisfactory: "Some", Moderate: "Raised", Poor: "High", "Very Poor": "Higher", Severe: "Serious" },
      do: ["Keep your reliever with you.", "Stay with easier indoor air when the band is Poor or worse.", "Follow the plan you already have with your doctor."],
      dont: ["Don't start a new outdoor workout on a Poor day.", "Don't ignore a tight chest and wait it out."],
    },
    Heart: {
      risk: { Good: "Low", Satisfactory: "Some", Moderate: "Raised", Poor: "High", "Very Poor": "Higher", Severe: "Serious" },
      do: ["Take the usual pace on a walk.", "On Poor days and worse, shift effort indoors.", "CPCB's note for heart disease is discomfort as the band rises."],
      dont: ["Don't treat a Severe day as a normal day for hard effort.", "Don't skip prescribed medicine because the air looks hazy or clear."],
    },
    Allergies: {
      risk: { Good: "Low", Satisfactory: "Some", Moderate: "Raised", Poor: "High", "Very Poor": "Higher", Severe: "Serious" },
      do: ["Rinse your face after coming indoors.", "Keep windows shut when the number is climbing.", "A mask outdoors is reasonable from Poor upward if pollen or dust also bothers you."],
      dont: ["Don't dry washing outside on a Very Poor day.", "Don't assume a green day means no pollen."],
    },
    Sinus: {
      risk: { Good: "Low", Satisfactory: "Some", Moderate: "Raised", Poor: "High", "Very Poor": "Higher", Severe: "Serious" },
      do: ["Use the humidity you usually prefer indoors.", "Limit long time in traffic when the band is Poor.", "A simple mask cuts the dust load on the way home."],
      dont: ["Don't sit in a closed car with outside air blasting on a Severe evening.", "Don't use a new spray or oil just because the air feels dry."],
    },
    "Cold/Flu": {
      risk: { Good: "Low", Satisfactory: "Some", Moderate: "Raised", Poor: "High", "Very Poor": "Higher", Severe: "Serious" },
      do: ["Rest, the way you would on any cold.", "Irritated air can make a cough feel worse. Prefer indoor air from Poor upward.", "Cover coughs. That part is about germs, not the AQI."],
      dont: ["Don't read this card as a reason to skip care if breathing gets hard.", "Don't exercise through a fever because the map is green."],
    },
    COPD: {
      risk: { Good: "Low", Satisfactory: "Some", Moderate: "Raised", Poor: "High", "Very Poor": "Higher", Severe: "Serious" },
      do: ["Have the inhalers you were given.", "On Poor, Very Poor, and Severe days, keep exertion light and indoors if you can.", "Ask someone to pick up errands when the band is Severe."],
      dont: ["Don't stay out in traffic longer than the trip needs.", "Don't change oxygen or medicine doses from a website."],
    },
  };

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }
  function bandColor(name) {
    return (window.AQI && AQI.bandStyle(name).color) || "#6e6a64";
  }
  function pm25Of(reading) {
    const row = reading && reading.pollutants && reading.pollutants.find((item) => item.name === "PM2.5" && item.value != null);
    return row ? row.value : null;
  }

  function calendar(model) {
    const host = $("calendar");
    if (!host) return;
    $("cal-year").textContent = String(ui.year);
    $("cal-month").textContent = MONTHS[ui.month];
    const city = model.cityName;
    host.innerHTML = MONTHS.map((name, month) => {
      const first = new Date(Date.UTC(ui.year, month, 1));
      const offset = (first.getUTCDay() + 6) % 7;
      const days = new Date(Date.UTC(ui.year, month + 1, 0)).getUTCDate();
      let cells = Array.from({ length: offset }, () => `<span class="cal-pad"></span>`).join("");
      for (let day = 1; day <= days; day += 1) {
        const iso = `${ui.year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const value = model.dayValue(city, iso);
        if (value == null) {
          cells += `<span class="cal-day empty" title="${iso}">--</span>`;
        } else {
          const category = AQI.categoryFor(value);
          cells += `<button type="button" class="cal-day" data-iso="${iso}" style="background:${bandColor(category)}" title="${iso}: ${value} ${category}">${Math.round(value)}</button>`;
        }
      }
      const focus = month === ui.month ? " focus" : "";
      return `<section class="cal-month${focus}"><h3>${name}</h3><div class="cal-dow">${WEEK.map((letter) => `<span>${letter}</span>`).join("")}</div><div class="cal-days">${cells}</div></section>`;
    }).join("");
    const legend = $("cal-legend");
    if (legend) {
      legend.innerHTML = AQI.bands().map((band) => `<span><i style="background:${band.color}"></i>${band.name} ${band.range}</span>`).join("");
    }
  }

  function hours(model) {
    const points = (model.hourly || []).slice(-ui.hours);
    const note = $("hours-note");
    const chips = $("hour-chips");
    if (!points.length) {
      Charts.clear($("hours-chart"));
      if (chips) chips.innerHTML = "";
      if (note) note.textContent = "The hourly bars appear once the latest model run has loaded.";
      return;
    }
    Charts.drawHours($("hours-chart"), points, ui.shape);
    let low = points[0];
    let high = points[0];
    points.forEach((point) => {
      if (point.aqi < low.aqi) low = point;
      if (point.aqi > high.aqi) high = point;
    });
    chips.innerHTML = `<span class="chip">Min ${Math.round(low.aqi)} · ${esc(low.clock)}</span><span class="chip">Max ${Math.round(high.aqi)} · ${esc(high.clock)}</span>`;
    const scaleName = AQI.getScale() === "us" ? "US AQI (NowCast for particles)" : "Indian AQI";
    note.textContent = `${ui.hours} hours for ${model.cityName}, from the model. Each bar is that hour's ${scaleName}. Ozone is left out of the number.`;
  }

  function gauge(aqi, category) {
    const length = 62.8;
    const span = Math.max(0, Math.min(1, (aqi || 0) / 400));
    const dash = (length * span).toFixed(1);
    const color = bandColor(category);
    const label = aqi == null ? "–" : Math.round(aqi);
    return `<svg class="gauge" viewBox="0 0 52 36" aria-hidden="true"><path d="M6 30 A20 20 0 0 1 46 30" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="5.5" stroke-linecap="round"></path><path d="M6 30 A20 20 0 0 1 46 30" fill="none" stroke="${color}" stroke-width="5.5" stroke-linecap="round" stroke-dasharray="${dash} ${length}" style="filter:drop-shadow(0 0 4px ${color})"></path><text x="26" y="28" text-anchor="middle">${label}</text></svg>`;
  }

  function adviceBucket(category) {
    return {
      Good: "Good",
      Satisfactory: "Satisfactory",
      Moderate: "Moderate",
      "Unhealthy for Sensitive Groups": "Moderate",
      Poor: "Poor",
      Unhealthy: "Poor",
      "Very Poor": "Very Poor",
      "Very Unhealthy": "Very Poor",
      Severe: "Severe",
      Hazardous: "Severe",
    }[category] || "Moderate";
  }

  function ranks(model) {
    if (!$("ranks")) return;
    const source = ui.board === "states" ? (model.capitals || []) : model.cities;
    const rows = source.filter((city) => city.aqi != null).slice();
    rows.sort((a, b) => ui.rank === "best" ? a.aqi - b.aqi : b.aqi - a.aqi);
    const noun = ui.board === "states" ? "states" : "cities";
    $("rank-heading").textContent = ui.rank === "best" ? `Cleanest ${noun} right now` : `Most polluted ${noun} right now`;
    const when = rows.map((city) => city.when).find(Boolean) || "";
    const scope = ui.board === "states"
      ? "One row per state and union territory, using that capital. Chandigarh is shared by Punjab, Haryana, and the union territory."
      : `The city list on this map (${model.cities.length} places), not a national inventory.`;
    const scaleLabel = AQI.getScale() === "us" ? "US AQI" : "Indian AQI";
    $("rank-note").textContent = `${scope}${when ? ` Updated ${when}.` : ""} ${scaleLabel}. The multiple is PM2.5 against the WHO 24-hour guideline of 15 µg/m³.`;
    $("ranks").innerHTML = rows.map((city, index) => {
      const who = city.pm25 == null ? "—" : `${(city.pm25 / 15).toFixed(1)}× WHO`;
      return `<li class="rank-row">
        <span class="rank-n">${index + 1}</span>
        <button type="button" class="rank-name" data-city="${esc(city.name)}"><strong>${esc(city.name)}</strong><small>${esc(city.state)}</small></button>
        ${gauge(city.aqi, city.category)}
        <span class="rank-status" style="color:${bandColor(city.category)}">${esc(city.category || "")}</span>
        <span class="rank-who">${esc(who)}</span>
      </li>`;
    }).join("");
  }

  function adviceFor(category) {
    const lines = {
      Good: ["Windows can stay open.", "Outdoor exercise is reasonable.", "No mask for the air alone."],
      Satisfactory: ["Fine for most people.", "If you are sensitive, keep the outdoor session shorter.", "A mask is optional."],
      Moderate: ["Sensitive groups, children, and older adults should ease off long outdoor effort.", "A mask helps if you already cough in traffic.", "Air the house in the cleaner part of the day."],
      Poor: ["Wear a mask if you are out for long.", "Keep windows shut.", "Move hard exercise indoors.", "A purifier helps if you already own one."],
      "Very Poor": ["Stay indoors more of the day.", "Mask up for the commute.", "Skip outdoor sport.", "Run a purifier in the room you use most, if you have one."],
      Severe: ["Avoid outdoor activity, including light effort.", "Mask if you must go out.", "Windows stay shut.", "Schools and offices do better keeping people indoors."],
    };
    return lines[adviceBucket(category)] || lines.Moderate;
  }

  function health(model) {
    const reading = model.reading;
    const pm = pm25Of(reading);
    const category = reading && reading.category ? reading.category : "No reading";
    const bucket = adviceBucket(category);
    const perDay = pm == null ? null : pm / 22;
    const card = $("health-card");
    card.innerHTML = `<p class="kicker">${esc(model.cityName)}</p>
      <p class="cig">${perDay == null ? "—" : perDay.toFixed(1)} <span>cigarettes / day</span></p>
      <p class="cig-span">${perDay == null ? "Needs a PM2.5 reading." : `${(perDay * 7).toFixed(1)} this week · ${(perDay * 30).toFixed(0)} this month`}</p>
      <p class="chart-note">Berkeley Earth's rough rule: about 22 µg/m³ of PM2.5 over a day is one cigarette. It is a comparison, not a dose.</p>
      <ul class="advice">${adviceFor(bucket).map((line) => `<li>${esc(line)}</li>`).join("")}</ul>`;
    const condition = CONDITIONS[ui.condition];
    const risk = condition.risk[adviceBucket(category)] || "—";
    $("health-panel").innerHTML = `<p class="risk">Risk for ${esc(ui.condition)} on a ${esc(category)} day: <strong style="color:${bandColor(category)}">${esc(risk)}</strong></p>
      <div class="do-grid"><div><h3>Worth doing</h3><ul>${condition.do.map((line) => `<li>${esc(line)}</li>`).join("")}</ul></div>
      <div><h3>Skip</h3><ul>${condition.dont.map((line) => `<li>${esc(line)}</li>`).join("")}</ul></div></div>
      <p class="chart-note">General notes from CPCB band statements and WHO guidance. Not medical advice, and not a personal plan.</p>`;
  }

  function solutions(model) {
    const category = model.reading && model.reading.category ? model.reading.category : "Moderate";
    const hard = ["Poor", "Very Poor", "Severe", "Unhealthy", "Very Unhealthy", "Hazardous"].includes(category);
    const cards = [
      ["Home", iconHome(), hard ? "Shut the windows, and run a purifier in one room if you already have one. Wet-mop instead of sweeping dust up." : "Air the rooms when the number is in this range. A plant does not clean a Severe day, so don't count on one."],
      ["Commute", iconRoad(), hard ? "Mask for the longer ride. Close the car vents if the road is thick with it, and recirculate." : "The usual commute is fine. A mask is there if the bus stand feels heavy."],
      ["Kids and schools", iconSchool(), hard ? "Keep games indoors. A short walk between classes is enough. Tell children why the windows are shut." : "Outdoor play is reasonable. Send them in if they start coughing."],
      ["Offices", iconDesk(), hard ? "Close the street-side windows. Shift the outdoor meeting. Share the number, not a product pitch." : "Nothing special. Crack a window if the room is stuffy."],
      ["What cities do", iconCity(), "India's National Clean Air Programme is the city-level work: dust, traffic, waste burning, and industry. A single bad day is not that plan. It is still the reason the monitors exist."],
    ];
    $("solutions").innerHTML = cards.map(([title, svg, text]) => `<article class="sol-card"><span class="sol-icon">${svg}</span><h3>${title}</h3><p>${text}</p></article>`).join("");
    $("solutions-kicker").textContent = `${model.cityName} · ${category}`;
  }

  function iconHome() { return `<svg viewBox="0 0 24 24"><path d="M4 11 L12 4 L20 11 V20 H4 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10 20 V14 H14 V20" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`; }
  function iconRoad() { return `<svg viewBox="0 0 24 24"><path d="M4 20 L9 4 H15 L20 20" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M12 8 V11 M12 14 V17" stroke="currentColor" stroke-width="1.4"/></svg>`; }
  function iconSchool() { return `<svg viewBox="0 0 24 24"><path d="M3 10 L12 5 L21 10 L12 15 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M7 12 V17 H17 V12" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`; }
  function iconDesk() { return `<svg viewBox="0 0 24 24"><path d="M3 9 H21 V12 H3 Z M6 12 V19 M18 12 V19" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`; }
  function iconCity() { return `<svg viewBox="0 0 24 24"><path d="M4 20 V9 H10 V20 M10 20 V5 H16 V20 M16 20 V11 H20 V20" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`; }

  function areas(model) {
    const host = $("areas-grid");
    $("areas-heading").textContent = `Areas in ${model.cityName}`;
    const base = "Stations are real CPCB and state-board sites. A neighbourhood without a live station uses the model at that point. The grid is about 45 km, so nearby areas can read alike until the station feed is on.";
    if (!model.areas.length) {
      host.innerHTML = "";
      $("areas-note").textContent = `${model.cityName} has no separate monitored areas.`;
      return;
    }
    const few = model.areas.length < 3
      ? `${model.cityName} has only ${model.areas.length === 1 ? "one monitored area" : `${model.areas.length} monitored areas`}. `
      : "";
    $("areas-note").textContent = few + base;
    host.innerHTML = model.areas.map((area) => {
      const waiting = area.aqi == null;
      const value = waiting ? "—" : Math.round(area.aqi);
      const tag = waiting ? "Loading" : (area.origin === "cpcb" ? "CPCB station" : area.origin === "openaq" ? "OpenAQ station" : "Model estimate");
      return `<button type="button" class="area-chip" data-area="${esc(area.key)}" style="--edge:${bandColor(area.category)}"><span>${esc(area.name)}</span><strong>${value}</strong><small>${tag}</small></button>`;
    }).join("");
  }

  function render(model) {
    if (!model || !model.cityName) return;
    areas(model);
    calendar(model);
    hours(model);
    ranks(model);
    health(model);
    solutions(model);
    renderMonthly();
    document.querySelectorAll("#hours-24, #hours-48, #shape-bars, #shape-line, #rank-worst, #rank-best, #rank-cities, #rank-states").forEach((button) => {
      const on = (button.id === "hours-24" && ui.hours === 24)
        || (button.id === "hours-48" && ui.hours === 48)
        || (button.id === "shape-bars" && ui.shape === "bars")
        || (button.id === "shape-line" && ui.shape === "line")
        || (button.id === "rank-worst" && ui.rank === "worst")
        || (button.id === "rank-best" && ui.rank === "best")
        || (button.id === "rank-cities" && ui.board === "cities")
        || (button.id === "rank-states" && ui.board === "states");
      button.setAttribute("aria-checked", on ? "true" : "false");
    });
    document.querySelectorAll("#health-tabs button").forEach((button) => {
      button.setAttribute("aria-selected", button.dataset.condition === ui.condition ? "true" : "false");
    });
  }

  function mount(handlers) {
    const yearNow = new Date().getFullYear();
    ui.year = yearNow;
    ui.month = new Date().getMonth();
    $("cal-year-prev").addEventListener("click", () => { ui.year -= 1; handlers.refresh(); });
    $("cal-year-next").addEventListener("click", () => { ui.year += 1; handlers.refresh(); });
    $("cal-month-prev").addEventListener("click", () => {
      ui.month -= 1;
      if (ui.month < 0) { ui.month = 11; ui.year -= 1; }
      handlers.refresh();
    });
    $("cal-month-next").addEventListener("click", () => {
      ui.month += 1;
      if (ui.month > 11) { ui.month = 0; ui.year += 1; }
      handlers.refresh();
    });
    $("calendar").addEventListener("click", (event) => {
      const day = event.target.closest("[data-iso]");
      if (day) handlers.onDay(day.dataset.iso);
    });
    $("hours-24").addEventListener("click", () => { ui.hours = 24; handlers.refresh(); });
    $("hours-48").addEventListener("click", () => { ui.hours = 48; handlers.refresh(); });
    $("shape-bars").addEventListener("click", () => { ui.shape = "bars"; handlers.refresh(); });
    $("shape-line").addEventListener("click", () => { ui.shape = "line"; handlers.refresh(); });
    const standToggle = $("stand-toggle");
    if (standToggle) {
      standToggle.addEventListener("click", () => {
        const open = $("standings").classList.toggle("shut") === false;
        standToggle.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }
    const standMore = $("stand-more");
    if (standMore) {
      standMore.addEventListener("click", () => {
        ui.showAll = !ui.showAll;
        renderMonthly();
      });
    }
    const monthRows = $("month-rows");
    if (monthRows) {
      monthRows.addEventListener("click", (event) => {
        const button = event.target.closest("[data-city]");
        if (button) handlers.onCity(button.dataset.city);
      });
    }
    $("stand-cities").addEventListener("click", () => { ui.stand = "cities"; renderMonthly(); });
    $("stand-states").addEventListener("click", () => { ui.stand = "states"; renderMonthly(); });
    $("month-search").addEventListener("input", (event) => { ui.monthQuery = event.target.value; renderMonthly(); });
    $("month-year").addEventListener("change", (event) => { ui.boardYear = Number(event.target.value); renderMonthly(); });
    $("month-head").addEventListener("click", (event) => {
      const button = event.target.closest("[data-sort]");
      if (!button) return;
      const key = button.dataset.sort;
      if (ui.monthSort === key) ui.monthDir = ui.monthDir === "desc" ? "asc" : "desc";
      else { ui.monthSort = key; ui.monthDir = key === "name" ? "asc" : "desc"; }
      renderMonthly();
    });
    fetch("data/monthly_aqi.json").then((response) => (response.ok ? response.json() : null)).then((data) => {
      if (!data || !data.years) return;
      monthly = data;
      ui.boardYear = data.defaultYear;
      $("month-year").innerHTML = data.years.map((year) => `<option value="${year}">${year}</option>`).join("");
      $("month-year").value = String(data.defaultYear);
      renderMonthly();
    }).catch(() => {});
    $("areas-grid").addEventListener("click", (event) => {
      const button = event.target.closest("[data-area]");
      if (button) handlers.onArea(button.dataset.area);
    });
    const tabs = $("health-tabs");
    tabs.innerHTML = Object.keys(CONDITIONS).map((name) => `<button type="button" data-condition="${esc(name)}" aria-selected="${name === ui.condition ? "true" : "false"}">${esc(name)}</button>`).join("");
    tabs.addEventListener("click", (event) => {
      const button = event.target.closest("[data-condition]");
      if (!button) return;
      ui.condition = button.dataset.condition;
      handlers.refresh();
    });
  }

  return { mount, render, STATES, CAPITALS };
})();
