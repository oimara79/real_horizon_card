const CARD_TYPE = "horizon-profile-card";
const MIN_AZIMUTH = 90;
const MAX_AZIMUTH = 270;
const SVG_NS = "http://www.w3.org/2000/svg";
const DEFAULT_SUN_STYLES = {
  below_horizon: { color: "#ff9800", line_style: "dashed", line_width: 2.5 },
  above_horizon: { color: "#ff9800", line_style: "solid", line_width: 2.5 },
};

function parseLineStyle(style, fallback, path) {
  if (style === undefined) return { ...fallback };
  if (!style || typeof style !== "object" || Array.isArray(style)) {
    throw new Error(`Horizon Profile Card: '${path}' must be an object.`);
  }

  const result = { ...fallback };
  if (style.color !== undefined) {
    if (typeof style.color !== "string" || !style.color.trim()) {
      throw new Error(`Horizon Profile Card: '${path}.color' must be a non-empty string.`);
    }
    result.color = style.color.trim();
  }
  if (style.line_style !== undefined) {
    if (!["solid", "dashed"].includes(style.line_style)) {
      throw new Error(`Horizon Profile Card: '${path}.line_style' must be 'solid' or 'dashed'.`);
    }
    result.line_style = style.line_style;
  }
  if (style.line_width !== undefined) {
    if (typeof style.line_width !== "number" || !Number.isFinite(style.line_width) || style.line_width <= 0) {
      throw new Error(`Horizon Profile Card: '${path}.line_width' must be a positive number.`);
    }
    result.line_width = style.line_width;
  }

  return result;
}

function parseSunStyles(config) {
  if (config === undefined) return {
    below_horizon: { ...DEFAULT_SUN_STYLES.below_horizon },
    above_horizon: { ...DEFAULT_SUN_STYLES.above_horizon },
  };
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("Horizon Profile Card: 'sun_curve' must be an object.");
  }

  return {
    below_horizon: parseLineStyle(
      config.below_horizon,
      DEFAULT_SUN_STYLES.below_horizon,
      "sun_curve.below_horizon",
    ),
    above_horizon: parseLineStyle(
      config.above_horizon,
      DEFAULT_SUN_STYLES.above_horizon,
      "sun_curve.above_horizon",
    ),
  };
}

function parseHorizonStyle(config) {
  const fallback = { color: "#444", line_style: "solid", line_width: 3 };
  if (config === undefined) return { ...fallback };
  return parseLineStyle(config, fallback, "horizon_curve");
}

function parseCurrentDateTime(value) {
  if (value === undefined) return null;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
  ) {
    throw new Error(
      "Horizon Profile Card: 'current_datetime' must be an ISO 8601 date-time with a timezone, such as 2026-06-21T12:00:00-04:00.",
    );
  }

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new Error("Horizon Profile Card: 'current_datetime' is not a valid date-time.");
  }
  return timestamp;
}

function parseCsv(csv) {
  if (typeof csv !== "string" || !csv.trim()) {
    throw new Error("Horizon Profile Card: 'csv' must contain azimuth,height rows.");
  }

  const points = [];
  const lines = csv.split(/\r?\n/);
  let firstNonEmptyLine = true;

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    const columns = trimmed.replace(/^\uFEFF/, "").split(",");
    if (firstNonEmptyLine) {
      firstNonEmptyLine = false;
      const header = columns.map((column) => column.trim().toLowerCase());
      if (
        header.length === 2 &&
        ["azimuth", "azimut", "azimuth_deg"].includes(header[0]) &&
        [
          "height",
          "hight",
          "elevation",
          "altitude",
          "horizon_elevation_deg",
        ].includes(header[1])
      ) {
        return;
      }
    }

    if (columns.length !== 2 || columns.some((column) => !column.trim())) {
      throw new Error(`Horizon Profile Card: invalid CSV row ${index + 1}; expected azimuth,height.`);
    }

    const azimuth = Number(columns[0].trim());
    const height = Number(columns[1].trim());
    if (!Number.isFinite(azimuth) || azimuth < 0 || azimuth > 360) {
      throw new Error(`Horizon Profile Card: invalid azimuth on CSV row ${index + 1}; expected 0 to 360.`);
    }
    if (!Number.isFinite(height) || height < -90 || height > 90) {
      throw new Error(`Horizon Profile Card: invalid height on CSV row ${index + 1}; expected -90 to 90.`);
    }

    points.push({ azimuth, height });
  });

  if (points.length === 0) {
    throw new Error("Horizon Profile Card: CSV must contain at least one measurement.");
  }

  return points.sort((a, b) => a.azimuth - b.azimuth);
}

function parseProfileCsv(profileCsv) {
  if (typeof profileCsv !== "string" || !profileCsv.trim()) {
    throw new Error("Horizon Profile Card: generated profile is missing or empty.");
  }
  return parseCsv(profileCsv);
}

function interpolateAt(points, azimuth) {
  const exact = points.find((point) => point.azimuth === azimuth);
  if (exact) return { azimuth, height: exact.height };

  const before = points.findLast
    ? points.findLast((point) => point.azimuth < azimuth)
    : [...points].reverse().find((point) => point.azimuth < azimuth);
  const after = points.find((point) => point.azimuth > azimuth);
  if (!before || !after) return null;

  const ratio = (azimuth - before.azimuth) / (after.azimuth - before.azimuth);
  return { azimuth, height: before.height + ratio * (after.height - before.height) };
}

function clipToAzimuthRange(points) {
  const visible = points.filter(
    (point) => point.azimuth >= MIN_AZIMUTH && point.azimuth <= MAX_AZIMUTH,
  );
  const start = interpolateAt(points, MIN_AZIMUTH);
  const end = interpolateAt(points, MAX_AZIMUTH);
  const result = [];

  if (start) result.push(start);
  result.push(...visible.filter((point) => point.azimuth > MIN_AZIMUTH && point.azimuth < MAX_AZIMUTH));
  if (end) result.push(end);

  if (!result.length && visible.length) result.push(...visible);
  return result;
}

function getLocalDateTime(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(timestamp));

  return Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
}

function localMidnightTimestamp(year, month, day, timeZone) {
  const desired = Date.UTC(year, month - 1, day);
  let timestamp = desired;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = getLocalDateTime(timestamp, timeZone);
    const actual = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    );
    const adjustment = desired - actual;
    timestamp += adjustment;
    if (adjustment === 0) break;
  }

  return timestamp;
}

function getLocalDayRange(timestamp, timeZone) {
  const local = getLocalDateTime(timestamp, timeZone);
  const nextDate = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
  const nextYear = nextDate.getUTCFullYear();
  const nextMonth = nextDate.getUTCMonth() + 1;
  const nextDay = nextDate.getUTCDate();

  return {
    start: localMidnightTimestamp(local.year, local.month, local.day, timeZone),
    end: localMidnightTimestamp(nextYear, nextMonth, nextDay, timeZone),
    date: `${local.year}-${String(local.month).padStart(2, "0")}-${String(local.day).padStart(2, "0")}`,
  };
}

function solarPosition(timestamp, latitude, longitude) {
  const radians = Math.PI / 180;
  const degrees = 180 / Math.PI;
  const julianDay = timestamp / 86400000 + 2440587.5;
  const daysSinceJ2000 = julianDay - 2451545;
  const meanLongitude = ((280.46 + 0.9856474 * daysSinceJ2000) % 360 + 360) % 360;
  const meanAnomaly = ((357.528 + 0.9856003 * daysSinceJ2000) % 360 + 360) % 360;
  const anomalyRadians = meanAnomaly * radians;
  const eclipticLongitude =
    meanLongitude +
    1.915 * Math.sin(anomalyRadians) +
    0.02 * Math.sin(2 * anomalyRadians);
  const obliquity = (23.439 - 0.0000004 * daysSinceJ2000) * radians;
  const eclipticRadians = eclipticLongitude * radians;
  const rightAscension =
    (Math.atan2(
      Math.cos(obliquity) * Math.sin(eclipticRadians),
      Math.cos(eclipticRadians),
    ) *
      degrees +
      360) %
    360;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticRadians));
  const siderealTime =
    ((280.46061837 + 360.98564736629 * daysSinceJ2000 + longitude) % 360 + 360) % 360;
  const hourAngle =
    ((((siderealTime - rightAscension + 180) % 360) + 360) % 360) - 180;
  const latitudeRadians = latitude * radians;
  const hourAngleRadians = hourAngle * radians;
  const elevation = Math.asin(
    Math.sin(latitudeRadians) * Math.sin(declination) +
      Math.cos(latitudeRadians) * Math.cos(declination) * Math.cos(hourAngleRadians),
  );
  const azimuth =
    ((Math.atan2(
      Math.sin(hourAngleRadians),
      Math.cos(hourAngleRadians) * Math.sin(latitudeRadians) -
        Math.tan(declination) * Math.cos(latitudeRadians),
    ) *
      degrees +
      180) %
      360 +
      360) %
    360;

  return { azimuth, elevation: elevation * degrees };
}

function getVisibleSunPosition(timestamp, latitude, longitude) {
  const position = solarPosition(timestamp, latitude, longitude);
  if (
    position.elevation <= 0 ||
    position.azimuth < MIN_AZIMUTH ||
    position.azimuth > MAX_AZIMUTH
  ) {
    return null;
  }
  return position;
}

function generateSolarPath(timestamp, latitude, longitude, timeZone) {
  const range = getLocalDayRange(timestamp, timeZone);
  const segments = [];
  let segment = [];

  const finishSegment = () => {
    if (segment.length > 1) segments.push(segment);
    segment = [];
  };

  for (let time = range.start; time <= range.end; time += 2 * 60 * 1000) {
    const position = solarPosition(time, latitude, longitude);
    const visible =
      position.elevation > 0 &&
      position.azimuth >= MIN_AZIMUTH &&
      position.azimuth <= MAX_AZIMUTH;

    if (!visible) {
      finishSegment();
      continue;
    }

    const previous = segment[segment.length - 1];
    if (previous && Math.abs(position.azimuth - previous.azimuth) > 90) {
      finishSegment();
    }
    segment.push(position);
  }
  finishSegment();

  return segments;
}

function classifySolarSegments(solarSegments, horizonPoints) {
  const styledSegments = [];
  const getState = (point) => {
    const horizon = interpolateAt(horizonPoints, point.azimuth);
    return !horizon || point.elevation >= horizon.height ? "above_horizon" : "below_horizon";
  };

  solarSegments.forEach((segment) => {
    if (segment.length < 2) return;

    let current = { state: getState(segment[0]), points: [segment[0]] };
    for (let index = 1; index < segment.length; index += 1) {
      const previous = segment[index - 1];
      const point = segment[index];
      const state = getState(point);

      if (state === current.state) {
        current.points.push(point);
        continue;
      }

      const previousHorizon = interpolateAt(horizonPoints, previous.azimuth);
      const pointHorizon = interpolateAt(horizonPoints, point.azimuth);
      let crossing = null;
      if (previousHorizon && pointHorizon) {
        const previousDifference = previous.elevation - previousHorizon.height;
        const difference = point.elevation - pointHorizon.height;
        const ratio = previousDifference / (previousDifference - difference);
        crossing = {
          azimuth: previous.azimuth + (point.azimuth - previous.azimuth) * ratio,
          elevation: previous.elevation + (point.elevation - previous.elevation) * ratio,
        };
      }

      if (crossing) current.points.push(crossing);
      if (current.points.length > 1) styledSegments.push(current);
      current = crossing
        ? { state, points: [crossing, point] }
        : { state, points: [point] };
    }

    if (current.points.length > 1) styledSegments.push(current);
  });

  return styledSegments;
}

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

class HorizonProfileCard extends HTMLElement {
  static parseCsv(csv) {
    return parseCsv(csv);
  }

  static parseProfileCsv(profileCsv) {
    return parseProfileCsv(profileCsv);
  }

  static clipToAzimuthRange(points) {
    return clipToAzimuthRange(points);
  }

  static getLocalDayRange(timestamp, timeZone) {
    return getLocalDayRange(timestamp, timeZone);
  }

  static solarPosition(timestamp, latitude, longitude) {
    return solarPosition(timestamp, latitude, longitude);
  }

  static getVisibleSunPosition(timestamp, latitude, longitude) {
    return getVisibleSunPosition(timestamp, latitude, longitude);
  }

  static generateSolarPath(timestamp, latitude, longitude, timeZone) {
    return generateSolarPath(timestamp, latitude, longitude, timeZone);
  }

  static parseSunStyles(config) {
    return parseSunStyles(config);
  }

  static parseHorizonStyle(config) {
    return parseHorizonStyle(config);
  }

  static parseCurrentDateTime(value) {
    return parseCurrentDateTime(value);
  }

  static classifySolarSegments(solarSegments, horizonPoints) {
    return classifySolarSegments(solarSegments, horizonPoints);
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  setConfig(config) {
    if (!config || typeof config !== "object") {
      throw new Error("Horizon Profile Card: card configuration is required.");
    }

    this._csvPoints = config.csv === undefined ? null : parseCsv(config.csv);
    this._points = this._csvPoints;
    this._profileEntity = this._csvPoints
      ? null
      : typeof config.entity === "string" && config.entity.trim()
        ? config.entity.trim()
        : "sensor.horizon_profile";
    this._profileStatus = this._csvPoints
      ? null
      : `Waiting for ${this._profileEntity} to provide a generated horizon profile.`;
    this._profileSignature = null;
    this._title = typeof config.title === "string" ? config.title : "Horizon Profile";
    this._sunStyles = parseSunStyles(config.sun_curve);
    this._horizonStyle = parseHorizonStyle(config.horizon_curve);
    this._currentTimestamp = parseCurrentDateTime(config.current_datetime);
    this.render();
  }

  set hass(hass) {
    this._hass = hass;
    this.updateHorizonData();
    this.updateSolarData();
  }

  connectedCallback() {
    if (this._sunTimer) return;
    this._sunTimer = setInterval(() => this.updateSolarData(), 60 * 1000);
    this.updateSolarData();
  }

  disconnectedCallback() {
    if (this._sunTimer) {
      clearInterval(this._sunTimer);
      this._sunTimer = null;
    }
  }

  updateHorizonData() {
    if (this._csvPoints || !this._profileEntity || !this._hass) return;

    const state = this._hass.states[this._profileEntity];
    if (!state) {
      const status = `Waiting for ${this._profileEntity}. Ensure the Horizon Profile integration is installed and check Home Assistant logs if generation does not finish.`;
      if (this._profileStatus !== status || this._points) {
        this._points = null;
        this._profileStatus = status;
        this._profileSignature = null;
        this.render();
      }
      return;
    }

    if (state.state === "unavailable" || state.state === "unknown") {
      const status = `${this._profileEntity} is ${state.state}. Check Home Assistant logs for profile generation errors.`;
      if (this._profileStatus !== status || this._points) {
        this._points = null;
        this._profileStatus = status;
        this._profileSignature = null;
        this.render();
      }
      return;
    }

    const profileCsv = state.attributes && state.attributes.profile_csv;
    if (typeof profileCsv !== "string") {
      const status = `${this._profileEntity} does not provide a profile_csv attribute.`;
      if (this._profileStatus !== status || this._points) {
        this._points = null;
        this._profileStatus = status;
        this._profileSignature = null;
        this.render();
      }
      return;
    }

    const signature = `${state.state}|${profileCsv}`;
    if (signature === this._profileSignature) return;

    try {
      this._points = parseProfileCsv(profileCsv);
      this._profileStatus = null;
      this._profileSignature = signature;
      this.render();
    } catch (error) {
      this._points = null;
      this._profileStatus = error.message;
      this._profileSignature = signature;
      console.error(error);
      this.render();
    }
  }

  updateSolarData() {
    const config = this._hass && this._hass.config;
    if (!config || !config.time_zone) {
      this._solarSignature = null;
      this._solarSegments = [];
      this._currentSunPosition = null;
      return;
    }

    const latitude = Number(config.latitude);
    const longitude = Number(config.longitude);
    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      this._solarSignature = null;
      this._solarSegments = [];
      this._currentSunPosition = null;
      return;
    }

    const now = this._currentTimestamp === null ? Date.now() : this._currentTimestamp;
    const localDate = getLocalDayRange(now, config.time_zone).date;
    const signature = `${latitude}|${longitude}|${config.time_zone}|${localDate}`;
    const currentMinute = Math.floor(now / 60000);
    if (signature === this._solarSignature && currentMinute === this._currentMinute) return;

    if (signature !== this._solarSignature) {
      this._solarSignature = signature;
      this._solarSegments = generateSolarPath(now, latitude, longitude, config.time_zone);
    }
    this._currentMinute = currentMinute;
    this._currentSunPosition = getVisibleSunPosition(now, latitude, longitude);
    if (this._points) this.render();
  }

  getCardSize() {
    return 5;
  }

  render() {
    const style = document.createElement("style");
    style.textContent = `
      :host { display: block; }
      ha-card { padding: 16px; }
      h2 { color: var(--primary-text-color); font-size: 1.2em; font-weight: 500; margin: 0 0 8px; }
      svg { display: block; height: auto; overflow: visible; width: 100%; }
      .grid { stroke: var(--divider-color, #888); stroke-dasharray: 2 4; stroke-width: 1; }
      .label { fill: var(--secondary-text-color, #666); font: 12px sans-serif; }
      .profile { fill: none; stroke-linecap: round; stroke-linejoin: round; }
      .sun-path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
      .current-sun { stroke: var(--card-background-color, #fff); stroke-width: 2; }
      .empty { fill: var(--secondary-text-color, #666); font: 14px sans-serif; }
      .status { color: var(--secondary-text-color, #666); font: 14px sans-serif; }
    `;

    const card = document.createElement("ha-card");
    const heading = document.createElement("h2");
    heading.textContent = this._title;
    card.append(heading);
    if (this._points) {
      card.append(this.createChart());
    } else {
      const status = document.createElement("p");
      status.className = "status";
      status.textContent = this._profileStatus || "Waiting for horizon profile data.";
      card.append(status);
    }
    this.shadowRoot.replaceChildren(style, card);
  }

  createChart() {
    const width = 720;
    const height = 320;
    const plot = { left: 24, right: 700, top: 24, bottom: 300 };
    const points = clipToAzimuthRange(this._points);
    const solarSegments = classifySolarSegments(this._solarSegments || [], this._points);
    const allHeights = points
      .map((point) => point.height)
      .concat(solarSegments.flatMap((segment) => segment.points.map((point) => point.elevation)));
    let minHeight = Math.min(0, ...allHeights);
    let maxHeight = Math.max(0, ...allHeights);
    if (minHeight === maxHeight) maxHeight = minHeight === 0 ? 10 : minHeight + 1;
    const padding = (maxHeight - minHeight) * 0.08;
    if (minHeight < 0) minHeight -= padding;
    if (maxHeight > 0) maxHeight += padding;

    const x = (azimuth) =>
      plot.left + ((azimuth - MIN_AZIMUTH) / (MAX_AZIMUTH - MIN_AZIMUTH)) * (plot.right - plot.left);
    const y = (value) =>
      plot.bottom - ((value - minHeight) / (maxHeight - minHeight)) * (plot.bottom - plot.top);

    const svg = svgElement("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": "Horizon height by azimuth from 90 to 270 degrees",
    });

    for (let tick = 0; tick <= 6; tick += 1) {
      const azimuth = MIN_AZIMUTH + tick * 30;
      const tickX = x(azimuth);
      svg.append(
        svgElement("line", { x1: tickX, y1: plot.top, x2: tickX, y2: plot.bottom, class: "grid" }),
      );
    }

    solarSegments.forEach((segment) => {
      const style =
        segment.state === "below_horizon"
          ? this._sunStyles.below_horizon
          : this._sunStyles.above_horizon;
      const path = segment.points
        .map((point, index) => `${index === 0 ? "M" : "L"}${x(point.azimuth)},${y(point.elevation)}`)
        .join(" ");
      svg.append(
        svgElement("path", {
          d: path,
          class: "sun-path",
          stroke: style.color,
          "stroke-width": style.line_width,
          "stroke-dasharray": style.line_style === "dashed" ? "6 4" : "none",
        }),
      );
    });

    if (this._currentSunPosition) {
      const { azimuth, elevation } = this._currentSunPosition;
      const centerX = x(azimuth);
      const centerY = y(elevation);
      const sunColor = this._sunStyles.above_horizon.color;
      const icon = svgElement("g", {
        class: "current-sun",
        transform: `translate(${centerX} ${centerY}) scale(2)`,
        role: "img",
        "aria-label": "Sun's current position",
      });
      const title = svgElement("title");
      title.textContent = "Sun's current position";
      icon.append(title);
      for (let ray = 0; ray < 8; ray += 1) {
        const angle = (ray * Math.PI) / 4;
        icon.append(
          svgElement("line", {
            x1: Math.cos(angle) * 7,
            y1: Math.sin(angle) * 7,
            x2: Math.cos(angle) * 10,
            y2: Math.sin(angle) * 10,
            stroke: sunColor,
            "stroke-width": 2,
            "stroke-linecap": "round",
          }),
        );
      }
      icon.append(
        svgElement("circle", {
          cx: 0,
          cy: 0,
          r: 6,
          fill: sunColor,
        }),
      );
      svg.append(icon);
    }

    if (points.length) {
      const path = points
        .map((point, index) => `${index === 0 ? "M" : "L"}${x(point.azimuth)},${y(point.height)}`)
        .join(" ");
      svg.append(
        svgElement("path", {
          d: path,
          class: "profile",
          stroke: this._horizonStyle.color,
          "stroke-width": this._horizonStyle.line_width,
          "stroke-dasharray": this._horizonStyle.line_style === "dashed" ? "6 4" : "none",
        }),
      );
    } else {
      const message = svgElement("text", {
        x: (plot.left + plot.right) / 2,
        y: (plot.top + plot.bottom) / 2,
        class: "empty",
        "text-anchor": "middle",
      });
      message.textContent = "No measurements between 90° and 270°.";
      svg.append(message);
    }

    return svg;
  }
}

if (!customElements.get(CARD_TYPE)) {
  customElements.define(CARD_TYPE, HorizonProfileCard);
}

window.customCards = window.customCards || [];
window.customCards.push({
  type: CARD_TYPE,
  name: "Horizon Profile Card",
  description: "Plots horizon height against azimuth from 90° to 270°.",
});
