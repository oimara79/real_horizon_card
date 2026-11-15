const CARD_TYPE = "true-horizon-profile-card";
const MIN_AZIMUTH = 90;
const MAX_AZIMUTH = 270;
const SVG_NS = "http://www.w3.org/2000/svg";
const ASTRONOMICAL_HORIZON = -0.833;
const DEFAULT_FONT_SIZES = { title: 24, body: 16, chart: 20 };
const DEFAULT_SEASONAL_PATH_STYLES = {
  solstice: { color: "#aeb4b8", line_style: "dashed", line_width: 1.5 },
  equinox: { color: "#c5cace", line_style: "solid", line_width: 1.5 },
};
const DEFAULT_SUN_STYLES = {
  below_horizon: { color: "#9e9e9e", line_style: "dashed", line_width: 2.5 },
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

function parseHorizonFill(value) {
  if (value === undefined) return "#666";
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Horizon Profile Card: 'horizon_fill' must be a non-empty color string.");
  }
  return value.trim();
}

function parseFontSizes(config) {
  if (config === undefined) return { ...DEFAULT_FONT_SIZES };
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("Horizon Profile Card: 'font_sizes' must be an object.");
  }

  const result = { ...DEFAULT_FONT_SIZES };
  Object.entries(DEFAULT_FONT_SIZES).forEach(([name, fallback]) => {
    const value = config[name];
    if (value === undefined) return;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 72) {
      throw new Error(
        `Horizon Profile Card: 'font_sizes.${name}' must be a positive number no greater than 72.`,
      );
    }
    result[name] = value;
  });
  return result;
}

function parseSeasonalPathStyle(config, season) {
  return parseLineStyle(
    config,
    DEFAULT_SEASONAL_PATH_STYLES[season],
    `${season}_curve`,
  );
}

function getSeasonalSolarPaths(timestamp, latitude, longitude, timeZone) {
  const year = getLocalDateTime(timestamp, timeZone).year;
  const referenceDates = [
    { type: "solstice", month: 6, day: 21 },
    { type: "solstice", month: 12, day: 21 },
    { type: "equinox", month: 3, day: 20 },
  ];

  return referenceDates.map(({ type, month, day }) => {
    const referenceTimestamp = localDateTimeTimestamp(
      year,
      month,
      day,
      12,
      0,
      0,
      timeZone,
    );
    return {
      type,
      date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      segments: generateSolarPath(
        referenceTimestamp,
        latitude,
        longitude,
        timeZone,
      ),
    };
  });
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

function parseLocalDateTime(value, timeZone) {
  const match =
    typeof value === "string" &&
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) {
    throw new Error("Horizon Profile Card: choose a valid local date and time.");
  }

  const [, year, month, day, hour, minute, second = "0"] = match;
  const parts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
  };
  const normalized = new Date(Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  ));
  if (
    normalized.getUTCFullYear() !== parts.year ||
    normalized.getUTCMonth() + 1 !== parts.month ||
    normalized.getUTCDate() !== parts.day ||
    parts.hour > 23 ||
    parts.minute > 59 ||
    parts.second > 59
  ) {
    throw new Error("Horizon Profile Card: choose a valid local date and time.");
  }

  return localDateTimeTimestamp(
    parts.year,
    parts.month,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    timeZone,
  );
}

function formatLocalDateTime(timestamp, timeZone) {
  const local = getLocalDateTime(timestamp, timeZone);
  return `${local.year}-${String(local.month).padStart(2, "0")}-${String(local.day).padStart(2, "0")}T${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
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

function interpolateCyclicAt(points, azimuth) {
  if (!points.length) return null;

  const normalized = ((azimuth % 360) + 360) % 360;
  const exact = points.find((point) => point.azimuth === normalized);
  if (exact) return { azimuth, height: exact.height };

  const before = points.findLast
    ? points.findLast((point) => point.azimuth < normalized)
    : [...points].reverse().find((point) => point.azimuth < normalized);
  const after = points.find((point) => point.azimuth > normalized);
  if (before && after) {
    const ratio = (normalized - before.azimuth) / (after.azimuth - before.azimuth);
    return { azimuth, height: before.height + ratio * (after.height - before.height) };
  }

  const first = points[0];
  const last = points[points.length - 1];
  if (first.azimuth > 1 || last.azimuth < 359) return null;

  const left = before || { azimuth: last.azimuth - 360, height: last.height };
  const right = after || { azimuth: first.azimuth + 360, height: first.height };
  const adjustedAzimuth = before ? normalized : normalized + 360;
  const ratio = (adjustedAzimuth - left.azimuth) / (right.azimuth - left.azimuth);
  return { azimuth, height: left.height + ratio * (right.height - left.height) };
}

function clipToAzimuthRange(
  points,
  minAzimuth = MIN_AZIMUTH,
  maxAzimuth = MAX_AZIMUTH,
) {
  const expanded = [];
  points.forEach((point) => {
    [-360, 0, 360].forEach((offset) => {
      const azimuth = point.azimuth + offset;
      if (azimuth >= minAzimuth - 360 && azimuth <= maxAzimuth + 360) {
        expanded.push({ azimuth, height: point.height });
      }
    });
  });
  expanded.sort((a, b) => a.azimuth - b.azimuth);

  const unique = expanded.filter(
    (point, index) => index === 0 || point.azimuth !== expanded[index - 1].azimuth,
  );
  const visible = unique.filter(
    (point) => point.azimuth >= minAzimuth && point.azimuth <= maxAzimuth,
  );
  const start = interpolateAt(unique, minAzimuth);
  const end = interpolateAt(unique, maxAzimuth);
  const result = [];

  if (start) result.push(start);
  result.push(...visible.filter(
    (point) => point.azimuth > minAzimuth && point.azimuth < maxAzimuth,
  ));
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
  return localDateTimeTimestamp(year, month, day, 0, 0, 0, timeZone);
}

function localDateTimeTimestamp(year, month, day, hour, minute, second, timeZone) {
  const desired = Date.UTC(year, month - 1, day, hour, minute, second);
  let timestamp = desired;

  for (let attempt = 0; attempt < 6; attempt += 1) {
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
    if (adjustment === 0) return timestamp;
    timestamp += adjustment;
  }

  const local = getLocalDateTime(timestamp, timeZone);
  if (
    local.year !== year ||
    local.month !== month ||
    local.day !== day ||
    local.hour !== hour ||
    local.minute !== minute ||
    local.second !== second
  ) {
    throw new Error(
      "Horizon Profile Card: that local time does not exist in Home Assistant's time zone.",
    );
  }
  return timestamp;
}

function shiftLocalDateTime(timestamp, amount, unit, timeZone) {
  const local = getLocalDateTime(timestamp, timeZone);
  let date;
  if (unit === "months") {
    const totalMonths = local.year * 12 + local.month - 1 + amount;
    const year = Math.floor(totalMonths / 12);
    const month = ((totalMonths % 12) + 12) % 12 + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    date = new Date(Date.UTC(year, month - 1, Math.min(local.day, lastDay)));
  } else {
    date = new Date(Date.UTC(local.year, local.month - 1, local.day + amount));
  }

  for (let minuteAdjustment = 0; minuteAdjustment <= 180; minuteAdjustment += 1) {
    const candidate = new Date(Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      local.hour,
      local.minute + minuteAdjustment,
      local.second,
    ));
    try {
      return localDateTimeTimestamp(
        candidate.getUTCFullYear(),
        candidate.getUTCMonth() + 1,
        candidate.getUTCDate(),
        candidate.getUTCHours(),
        candidate.getUTCMinutes(),
        candidate.getUTCSeconds(),
        timeZone,
      );
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !error.message.includes("that local time does not exist")
      ) {
        throw error;
      }
    }
  }

  throw new Error("Horizon Profile Card: could not find a valid local time for the selected date.");
}

function getDateSliderBounds(timestamp, timeZone) {
  const today = getLocalDateTime(timestamp, timeZone);
  const ordinal = Date.UTC(today.year, today.month - 1, today.day) / 86400000;
  const earliest = getLocalDateTime(
    shiftLocalDateTime(timestamp, -6, "months", timeZone),
    timeZone,
  );
  const latest = getLocalDateTime(
    shiftLocalDateTime(timestamp, 6, "months", timeZone),
    timeZone,
  );
  const earliestOffset =
    Date.UTC(earliest.year, earliest.month - 1, earliest.day) / 86400000 - ordinal;
  const latestOffset =
    Date.UTC(latest.year, latest.month - 1, latest.day) / 86400000 - ordinal;
  const halfYearDays = Math.max(Math.abs(earliestOffset), latestOffset);
  return { min: -halfYearDays, max: halfYearDays };
}

function getCalendarDayOffset(timestamp, referenceTimestamp, timeZone) {
  const date = getLocalDateTime(timestamp, timeZone);
  const reference = getLocalDateTime(referenceTimestamp, timeZone);
  const ordinal = Date.UTC(date.year, date.month - 1, date.day) / 86400000;
  const referenceOrdinal =
    Date.UTC(reference.year, reference.month - 1, reference.day) / 86400000;
  return ordinal - referenceOrdinal;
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
  return position.elevation > 0 ? position : null;
}

function generateSolarPath(timestamp, latitude, longitude, timeZone) {
  const range = getLocalDayRange(timestamp, timeZone);
  const segments = [];
  let segment = [];
  let previousPosition = null;

  const finishSegment = () => {
    if (segment.length > 1) segments.push(segment);
    segment = [];
  };

  for (let time = range.start; time <= range.end; time += 2 * 60 * 1000) {
    const position = solarPosition(time, latitude, longitude);
    position.timestamp = time;
    if (
      previousPosition &&
      (previousPosition.elevation > 0 || position.elevation > 0)
    ) {
      if (position.azimuth - previousPosition.azimuth > 180) {
        position.azimuth -= 360;
      } else if (position.azimuth - previousPosition.azimuth < -180) {
        position.azimuth += 360;
      }
    }

    if (
      previousPosition &&
      previousPosition.elevation <= 0 &&
      position.elevation > 0
    ) {
      const ratio =
        previousPosition.elevation /
        (previousPosition.elevation - position.elevation);
      segment = [{
        azimuth:
          previousPosition.azimuth +
          (position.azimuth - previousPosition.azimuth) * ratio,
        elevation: 0,
        timestamp:
          previousPosition.timestamp +
          (time - previousPosition.timestamp) * ratio,
      }];
    }

    const previous = segment[segment.length - 1];
    if (position.elevation > 0 && previous && Math.abs(position.azimuth - previous.azimuth) > 90) {
      finishSegment();
    }

    if (position.elevation > 0) {
      segment.push(position);
    } else if (previousPosition && previousPosition.elevation > 0 && segment.length) {
      const ratio =
        previousPosition.elevation /
        (previousPosition.elevation - position.elevation);
      segment.push({
        azimuth:
          previousPosition.azimuth +
          (position.azimuth - previousPosition.azimuth) * ratio,
        elevation: 0,
        timestamp:
          previousPosition.timestamp +
          (time - previousPosition.timestamp) * ratio,
      });
      finishSegment();
    }
    previousPosition = position;
  }
  finishSegment();

  return segments;
}

function findAstronomicalSunEvents(timestamp, latitude, longitude, timeZone) {
  const day = getLocalDayRange(timestamp, timeZone);
  const step = 2 * 60 * 1000;
  let previousTime = day.start;
  let previousElevation = solarPosition(previousTime, latitude, longitude).elevation;
  let sunrise = null;
  let sunset = null;

  for (let time = Math.min(previousTime + step, day.end); time <= day.end; time = Math.min(time + step, day.end)) {
    const elevation = solarPosition(time, latitude, longitude).elevation;
    const previousAbove = previousElevation > ASTRONOMICAL_HORIZON;
    const above = elevation > ASTRONOMICAL_HORIZON;

    if (previousAbove !== above) {
      let lower = previousTime;
      let upper = time;
      const lowerAbove = previousAbove;
      for (let iteration = 0; iteration < 24; iteration += 1) {
        const middle = (lower + upper) / 2;
        const middleAbove =
          solarPosition(middle, latitude, longitude).elevation > ASTRONOMICAL_HORIZON;
        if (middleAbove === lowerAbove) {
          lower = middle;
        } else {
          upper = middle;
        }
      }

      const eventTimestamp = (lower + upper) / 2;
      const event = {
        timestamp: eventTimestamp,
        ...solarPosition(eventTimestamp, latitude, longitude),
      };
      if (above && !sunrise) sunrise = { type: "sunrise", ...event };
      if (!above) sunset = { type: "sunset", ...event };
    }

    if (time === day.end) break;
    previousTime = time;
    previousElevation = elevation;
  }

  return [sunrise, sunset].filter(Boolean);
}

function getCompassDirections(range) {
  const directions = [
    { azimuth: 0, label: "N" },
    { azimuth: 45, label: "NE" },
    { azimuth: 90, label: "E" },
    { azimuth: 135, label: "SE" },
    { azimuth: 180, label: "S" },
    { azimuth: 225, label: "SW" },
    { azimuth: 270, label: "W" },
    { azimuth: 315, label: "NW" },
  ];
  return directions
    .flatMap(({ azimuth, label }) =>
      [-720, -360, 0, 360, 720]
        .map((offset) => ({ azimuth: azimuth + offset, label }))
        .filter((direction) =>
          direction.azimuth >= range.min && direction.azimuth <= range.max,
        ),
    )
    .sort((a, b) => a.azimuth - b.azimuth);
}

function getAzimuthRange(solarSegments) {
  const solarPoints = solarSegments.flat();
  if (!solarPoints.length) {
    return { min: MIN_AZIMUTH, max: MAX_AZIMUTH };
  }

  const minSunAzimuth = Math.min(...solarPoints.map((point) => point.azimuth));
  const maxSunAzimuth = Math.max(...solarPoints.map((point) => point.azimuth));
  return {
    min: Math.min(MIN_AZIMUTH, minSunAzimuth - 10),
    max: Math.max(MAX_AZIMUTH, maxSunAzimuth + 10),
  };
}

function getSolsticeScaleBounds(
  timestamp,
  latitude,
  longitude,
  timeZone,
  horizonPoints,
) {
  const solsticePaths = getSeasonalSolarPaths(
    timestamp,
    latitude,
    longitude,
    timeZone,
  ).filter((path) => path.type === "solstice");
  const solsticeSegments = solsticePaths.flatMap((path) => path.segments);
  const azimuthRange = getAzimuthRange(solsticeSegments);
  const horizon = clipToAzimuthRange(
    horizonPoints || [],
    azimuthRange.min,
    azimuthRange.max,
  );
  const solarHeights = solsticeSegments.flatMap((segment) =>
    segment.map((point) => point.elevation),
  );
  let minHeight = Math.min(0, ...horizon.map((point) => point.height));
  let maxHeight = Math.max(
    0,
    ...horizon.map((point) => point.height),
    ...solarHeights,
    Math.min(90, 113.44 - Math.abs(latitude)),
  );
  if (minHeight === maxHeight) maxHeight = minHeight === 0 ? 10 : minHeight + 1;
  const padding = (maxHeight - minHeight) * 0.08;
  if (minHeight < 0) minHeight -= padding;
  if (maxHeight > 0) maxHeight += padding;

  return { azimuthRange, minHeight, maxHeight };
}

function unwrapAzimuth(azimuth, range) {
  const candidates = [azimuth - 360, azimuth, azimuth + 360];
  const visible = candidates.filter(
    (candidate) => candidate >= range.min && candidate <= range.max,
  );
  if (!visible.length) return null;

  const center = (range.min + range.max) / 2;
  return visible.reduce((closest, candidate) =>
    Math.abs(candidate - center) < Math.abs(closest - center) ? candidate : closest,
  );
}

function classifySolarSegments(solarSegments, horizonPoints) {
  const styledSegments = [];
  const getState = (point) => {
    const horizon = interpolateCyclicAt(horizonPoints, point.azimuth);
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

      const previousHorizon = interpolateCyclicAt(horizonPoints, previous.azimuth);
      const pointHorizon = interpolateCyclicAt(horizonPoints, point.azimuth);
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

function findSunHorizonEvents(solarSegments, horizonPoints) {
  let sunrise = null;
  let sunset = null;
  const getDifference = (point) => {
    const horizon = interpolateCyclicAt(horizonPoints, point.azimuth);
    return horizon ? point.elevation - horizon.height : null;
  };
  const addEvent = (type, point) => {
    if (!Number.isFinite(point.timestamp)) return;
    const event = { type, ...point };
    if (
      type === "sunrise" &&
      (!sunrise || event.timestamp < sunrise.timestamp)
    ) {
      sunrise = event;
    }
    if (
      type === "sunset" &&
      (!sunset || event.timestamp > sunset.timestamp)
    ) {
      sunset = event;
    }
  };

  solarSegments.forEach((segment) => {
    if (segment.length < 2) return;

    const firstDifference = getDifference(segment[0]);
    if (
      firstDifference !== null &&
      Math.abs(firstDifference) < 1e-8 &&
      Math.abs(segment[0].elevation) < 1e-8
    ) {
      addEvent("sunrise", segment[0]);
    }

    for (let index = 1; index < segment.length; index += 1) {
      const previous = segment[index - 1];
      const point = segment[index];
      const previousDifference = getDifference(previous);
      const difference = getDifference(point);
      if (previousDifference === null || difference === null) continue;

      const isRising = previousDifference < 0 && difference >= 0;
      const isSetting = previousDifference >= 0 && difference < 0;
      if (!isRising && !isSetting) continue;

      const ratio = previousDifference / (previousDifference - difference);
      addEvent(isRising ? "sunrise" : "sunset", {
        azimuth: previous.azimuth + (point.azimuth - previous.azimuth) * ratio,
        elevation: previous.elevation + (point.elevation - previous.elevation) * ratio,
        timestamp:
          previous.timestamp + (point.timestamp - previous.timestamp) * ratio,
      });
    }

    const last = segment[segment.length - 1];
    const lastDifference = getDifference(last);
    if (
      lastDifference !== null &&
      Math.abs(lastDifference) < 1e-8 &&
      Math.abs(last.elevation) < 1e-8
    ) {
      addEvent("sunset", last);
    }
  });

  return [sunrise, sunset].filter(Boolean);
}

function formatSunEventTime(timestamp, timeZone) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(timestamp));
}

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

function getTimeZone(hass) {
  return hass && hass.config && hass.config.time_zone
    ? hass.config.time_zone
    : Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

class HorizonProfileCard extends HTMLElement {
  static parseCsv(csv) {
    return parseCsv(csv);
  }

  static parseProfileCsv(profileCsv) {
    return parseProfileCsv(profileCsv);
  }

  static clipToAzimuthRange(
    points,
    minAzimuth = MIN_AZIMUTH,
    maxAzimuth = MAX_AZIMUTH,
  ) {
    return clipToAzimuthRange(points, minAzimuth, maxAzimuth);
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

  static findAstronomicalSunEvents(timestamp, latitude, longitude, timeZone) {
    return findAstronomicalSunEvents(timestamp, latitude, longitude, timeZone);
  }

  static getCompassDirections(range) {
    return getCompassDirections(range);
  }

  static parseSunStyles(config) {
    return parseSunStyles(config);
  }

  static parseHorizonStyle(config) {
    return parseHorizonStyle(config);
  }

  static parseHorizonFill(value) {
    return parseHorizonFill(value);
  }

  static parseFontSizes(config) {
    return parseFontSizes(config);
  }

  static parseCurrentDateTime(value) {
    return parseCurrentDateTime(value);
  }

  static parseLocalDateTime(value, timeZone) {
    return parseLocalDateTime(value, timeZone);
  }

  static formatLocalDateTime(timestamp, timeZone) {
    return formatLocalDateTime(timestamp, timeZone);
  }

  static shiftLocalDateTime(timestamp, amount, unit, timeZone) {
    return shiftLocalDateTime(timestamp, amount, unit, timeZone);
  }

  static getDateSliderBounds(timestamp, timeZone) {
    return getDateSliderBounds(timestamp, timeZone);
  }

  static getCalendarDayOffset(timestamp, referenceTimestamp, timeZone) {
    return getCalendarDayOffset(timestamp, referenceTimestamp, timeZone);
  }

  static getAzimuthRange(solarSegments) {
    return getAzimuthRange(solarSegments);
  }

  static getSolsticeScaleBounds(
    timestamp,
    latitude,
    longitude,
    timeZone,
    horizonPoints,
  ) {
    return getSolsticeScaleBounds(
      timestamp,
      latitude,
      longitude,
      timeZone,
      horizonPoints,
    );
  }

  static getSeasonalSolarPaths(timestamp, latitude, longitude, timeZone) {
    return getSeasonalSolarPaths(timestamp, latitude, longitude, timeZone);
  }

  static unwrapAzimuth(azimuth, range) {
    return unwrapAzimuth(azimuth, range);
  }

  static classifySolarSegments(solarSegments, horizonPoints) {
    return classifySolarSegments(solarSegments, horizonPoints);
  }

  static findSunHorizonEvents(solarSegments, horizonPoints) {
    return findSunHorizonEvents(solarSegments, horizonPoints);
  }

  static formatSunEventTime(timestamp, timeZone) {
    return formatSunEventTime(timestamp, timeZone);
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
    this._horizonFill = parseHorizonFill(config.horizon_fill);
    this._fontSizes = parseFontSizes(config.font_sizes);
    if (
      config.show_seasonal_paths !== undefined &&
      typeof config.show_seasonal_paths !== "boolean"
    ) {
      throw new Error(
        "Horizon Profile Card: 'show_seasonal_paths' must be a boolean.",
      );
    }
    this._showSeasonalPaths = config.show_seasonal_paths === true;
    this._solsticeStyle = parseSeasonalPathStyle(
      config.solstice_curve,
      "solstice",
    );
    this._equinoxStyle = parseSeasonalPathStyle(
      config.equinox_curve,
      "equinox",
    );
    if (config.fixed_scale !== undefined && typeof config.fixed_scale !== "boolean") {
      throw new Error("Horizon Profile Card: 'fixed_scale' must be a boolean.");
    }
    this._fixedScale = config.fixed_scale === true;
    this._fixedScaleCacheKey = null;
    this._fixedScalePoints = null;
    if (
      config.show_datetime_picker !== undefined &&
      typeof config.show_datetime_picker !== "boolean"
    ) {
      throw new Error(
        "Horizon Profile Card: 'show_datetime_picker' must be a boolean.",
      );
    }
    this._showDateTimePicker = config.show_datetime_picker === true;
    if (
      config.show_date_slider !== undefined &&
      typeof config.show_date_slider !== "boolean"
    ) {
      throw new Error("Horizon Profile Card: 'show_date_slider' must be a boolean.");
    }
    this._showDateSlider = config.show_date_slider === true;
    this._sliderDayOffset = null;
    this._currentTimestamp = parseCurrentDateTime(config.current_datetime);
    this._dateTimeError = null;
    this._solarSignature = null;
    this._currentMinute = null;
    this.updateSolarData();
    this.render();
  }

  set hass(hass) {
    this._hass = hass;
    this.updateHorizonData();
    this.updateSolarData();
  }

  connectedCallback() {
    if (this._sunTimer) return;
    this._sunTimer = setInterval(() => {
      if (
        this.shadowRoot.activeElement === this._dateTimeInput ||
        this.shadowRoot.activeElement === this._dateSliderInput
      ) return;
      this.updateSolarData();
    }, 60 * 1000);
    this.updateSolarData();
  }

  disconnectedCallback() {
    if (this._sunTimer) {
      clearInterval(this._sunTimer);
      this._sunTimer = null;
    }
  }

  selectDateTime(value) {
    try {
      this._currentTimestamp = parseLocalDateTime(value, getTimeZone(this._hass));
      this._sliderDayOffset = null;
      this._currentMinute = null;
      this._dateTimeError = null;
      this.updateSolarData();
    } catch (error) {
      this._dateTimeError = error.message;
      console.error(error);
      this.render();
    }
  }

  selectNow() {
    this._currentTimestamp = null;
    this._sliderDayOffset = this._showDateSlider ? 0 : null;
    this._currentMinute = null;
    this._dateTimeError = null;
    this.updateSolarData();
  }

  selectDateOffset(value) {
    const offset = Number(value);
    if (!Number.isInteger(offset)) {
      throw new Error("Horizon Profile Card: date slider value must be a whole number of days.");
    }
    const bounds = getDateSliderBounds(Date.now(), getTimeZone(this._hass));
    if (offset < bounds.min || offset > bounds.max) {
      throw new Error("Horizon Profile Card: date slider value is outside its allowed range.");
    }

    this._sliderDayOffset = offset;
    this._currentTimestamp = null;
    this._currentMinute = null;
    this._dateTimeError = null;
    this.updateSolarData();
  }

  getSelectedTimestamp() {
    if (this._sliderDayOffset !== null) {
      return shiftLocalDateTime(
        Date.now(),
        this._sliderDayOffset,
        "days",
        getTimeZone(this._hass),
      );
    }
    return this._currentTimestamp === null ? Date.now() : this._currentTimestamp;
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
      this._astronomicalSunEvents = [];
      this._currentSunPosition = null;
      this._azimuthRange = null;
      this._fixedScaleBounds = null;
      this._seasonalPaths = [];
      this._seasonalSignature = null;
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
      this._astronomicalSunEvents = [];
      this._currentSunPosition = null;
      this._azimuthRange = null;
      this._fixedScaleBounds = null;
      this._seasonalPaths = [];
      this._seasonalSignature = null;
      return;
    }

    const now = this.getSelectedTimestamp();
    const localDate = getLocalDayRange(now, config.time_zone).date;
    const localYear = getLocalDateTime(now, config.time_zone).year;
    let fixedScaleChanged = false;
    if (this._fixedScale) {
      const fixedScaleKey = `${latitude}|${longitude}|${config.time_zone}|${localYear}`;
      if (
        fixedScaleKey !== this._fixedScaleCacheKey ||
        this._fixedScalePoints !== this._points
      ) {
        this._fixedScaleBounds = getSolsticeScaleBounds(
          now,
          latitude,
          longitude,
          config.time_zone,
          this._points || [],
        );
        this._fixedScaleCacheKey = fixedScaleKey;
        this._fixedScalePoints = this._points;
        this._azimuthRange = this._fixedScaleBounds.azimuthRange;
        fixedScaleChanged = true;
      }
    } else {
      this._fixedScaleBounds = null;
      this._fixedScaleCacheKey = null;
      this._fixedScalePoints = null;
    }
    let seasonalPathsChanged = false;
    if (this._showSeasonalPaths) {
      const seasonalSignature =
        `${latitude}|${longitude}|${config.time_zone}|${localYear}`;
      if (seasonalSignature !== this._seasonalSignature) {
        this._seasonalPaths = getSeasonalSolarPaths(
          now,
          latitude,
          longitude,
          config.time_zone,
        );
        this._seasonalSignature = seasonalSignature;
        seasonalPathsChanged = true;
      }
    } else if (this._seasonalPaths && this._seasonalPaths.length) {
      this._seasonalPaths = [];
      this._seasonalSignature = null;
      seasonalPathsChanged = true;
    }
    const signature = `${latitude}|${longitude}|${config.time_zone}|${localDate}`;
    const solarDateChanged = signature !== this._solarSignature;
    const currentMinute = Math.floor(now / 60000);
    if (
      signature === this._solarSignature &&
      currentMinute === this._currentMinute &&
      !fixedScaleChanged &&
      !seasonalPathsChanged
    ) return;

    if (solarDateChanged) {
      this._solarSignature = signature;
      this._solarSegments = generateSolarPath(now, latitude, longitude, config.time_zone);
      this._astronomicalSunEvents = findAstronomicalSunEvents(
        now,
        latitude,
        longitude,
        config.time_zone,
      );
    }
    if (!this._fixedScale && (solarDateChanged || seasonalPathsChanged)) {
      const rangeSegments = [...(this._solarSegments || [])];
      if (this._showSeasonalPaths) {
        rangeSegments.push(
          ...this._seasonalPaths.flatMap((season) => season.segments),
        );
      }
      this._azimuthRange = getAzimuthRange(rangeSegments);
    }
    this._currentMinute = currentMinute;
    this._currentSunPosition = getVisibleSunPosition(now, latitude, longitude);
    this.render();
  }

  getCardSize() {
    return 5;
  }

  render() {
    const style = document.createElement("style");
    style.textContent = `
      :host {
        display: block;
        --title-font-size: ${this._fontSizes.title}px;
        --body-font-size: ${this._fontSizes.body}px;
        --chart-font-size: ${this._fontSizes.chart}px;
      }
      ha-card { font-size: var(--body-font-size); padding: 16px; }
      h2 { color: var(--primary-text-color); font-size: var(--title-font-size); font-weight: 500; margin: 0 0 8px; }
      svg { display: block; height: auto; overflow: visible; width: 100%; }
      .grid { stroke: var(--divider-color, #888); stroke-dasharray: 2 4; stroke-width: 1; }
      .label { fill: var(--secondary-text-color, #666); font: var(--body-font-size) sans-serif; }
      .profile { fill: none; stroke-linecap: round; stroke-linejoin: round; }
      .sun-path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
      .current-sun { stroke: var(--card-background-color, #fff); stroke-width: 2; }
      .empty { fill: var(--secondary-text-color, #666); font: var(--chart-font-size) sans-serif; }
      .status { color: var(--secondary-text-color, #666); font: var(--body-font-size) sans-serif; }
      .sun-event-label { fill: var(--primary-text-color, #222); font-family: inherit; font-size: var(--body-font-size); font-weight: inherit; paint-order: stroke; stroke: var(--card-background-color, #fff); stroke-linejoin: round; stroke-width: 3px; }
      .compass-direction { fill: var(--secondary-text-color, #666); font-family: inherit; font-size: var(--body-font-size); }
      .solar-times { height: 32px; position: relative; }
      .solar-time { align-items: center; color: var(--primary-text-color); display: inline-flex; font-size: var(--body-font-size); font-variant-numeric: tabular-nums; gap: 6px; left: 0; position: absolute; transform: translateX(-50%); white-space: nowrap; }
      .solar-time ha-icon { --mdc-icon-size: 1.35em; color: var(--sun-event-color, #ff9800); }
      .sunrise-time { --sun-event-color: #ffb300; }
      .sunset-time { --sun-event-color: #ff7043; }
      .date-slider { margin: 0 0 12px; }
      .date-slider-controls { align-items: center; display: flex; gap: 12px; }
      .date-slider label { color: var(--secondary-text-color, #666); display: grid; flex: 1; gap: 4px; }
      .date-slider-track { position: relative; }
      .date-slider input { accent-color: var(--primary-color, #03a9f4); margin: 4px 0; position: relative; width: 100%; z-index: 1; }
      .date-slider-midpoint { background: var(--secondary-text-color, #666); height: 14px; left: 50%; pointer-events: none; position: absolute; top: 50%; transform: translate(-50%, -50%); width: 2px; z-index: 2; }
      .date-slider button { background: var(--secondary-background-color, #eee); border: 0; border-radius: 4px; color: var(--primary-text-color); cursor: pointer; font: inherit; min-height: 34px; padding: 6px 12px; }
      .date-slider-date { color: var(--primary-text-color); display: block; font-size: var(--body-font-size); }
      .time-controls { align-items: end; display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; }
      .time-controls label { color: var(--secondary-text-color, #666); display: grid; font-size: var(--body-font-size); gap: 4px; }
      .time-controls input { background: var(--card-background-color, #fff); border: 1px solid var(--divider-color, #888); border-radius: 4px; color: var(--primary-text-color); font: inherit; padding: 6px; }
      .time-controls button { background: var(--secondary-background-color, #eee); border: 0; border-radius: 4px; color: var(--primary-text-color); cursor: pointer; font: inherit; min-height: 34px; padding: 6px 12px; }
    `;

    const card = document.createElement("ha-card");
    const heading = document.createElement("h2");
    heading.textContent = this._title;
    card.append(heading);
    if (this._showDateTimePicker) {
      card.append(this.createTimeControls());
    }
    if (this._dateTimeError) {
      const error = document.createElement("p");
      error.className = "status";
      error.textContent = this._dateTimeError;
      card.append(error);
    }
    if (this._points) {
      card.append(this.createChart());
      if (this._showDateSlider) {
        card.append(this.createDateSlider());
      }
      if (this._astronomicalSunEvents && this._astronomicalSunEvents.length) {
        card.append(this.createSolarTimes());
      }
    } else {
      const status = document.createElement("p");
      status.className = "status";
      status.textContent = this._profileStatus || "Waiting for horizon profile data.";
      card.append(status);
    }
    this.shadowRoot.replaceChildren(style, card);
  }

  createTimeControls() {
    const controls = document.createElement("div");
    controls.className = "time-controls";

    const label = document.createElement("label");
    label.textContent = "Sun date and time (Home Assistant time zone)";
    const input = document.createElement("input");
    input.type = "datetime-local";
    input.setAttribute("aria-label", "Sun date and time (Home Assistant time zone)");
    input.value = formatLocalDateTime(this.getSelectedTimestamp(), getTimeZone(this._hass));
    this._dateTimeInput = input;
    input.addEventListener("change", () => this.selectDateTime(input.value));
    label.append(input);

    const nowButton = document.createElement("button");
    nowButton.type = "button";
    nowButton.textContent = "Now";
    nowButton.addEventListener("click", () => this.selectNow());
    controls.append(label, nowButton);
    return controls;
  }

  createDateSlider() {
    const timeZone = getTimeZone(this._hass);
    const currentTimestamp = Date.now();
    const bounds = getDateSliderBounds(currentTimestamp, timeZone);
    const selectedTimestamp = this.getSelectedTimestamp();
    const selectedOffset =
      this._sliderDayOffset === null
        ? getCalendarDayOffset(selectedTimestamp, currentTimestamp, timeZone)
        : this._sliderDayOffset;
    const slider = document.createElement("div");
    slider.className = "date-slider";

    const controls = document.createElement("div");
    controls.className = "date-slider-controls";
    const label = document.createElement("label");
    label.textContent = "Explore sun path by date";
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(bounds.min);
    input.max = String(bounds.max);
    input.step = "1";
    input.value = String(Math.max(bounds.min, Math.min(bounds.max, selectedOffset)));
    input.setAttribute("aria-label", "Explore sun path by date");
    this._dateSliderInput = input;

    const track = document.createElement("div");
    track.className = "date-slider-track";
    track.append(input);
    const midpoint = document.createElement("span");
    midpoint.className = "date-slider-midpoint";
    midpoint.setAttribute("aria-hidden", "true");
    track.append(midpoint);
    label.append(track);

    const date = document.createElement("output");
    date.className = "date-slider-date";
    date.textContent = `Selected date: ${getLocalDayRange(selectedTimestamp, timeZone).date}`;
    input.addEventListener("input", () => {
      const selectedDate = shiftLocalDateTime(
        Date.now(),
        Number(input.value),
        "days",
        timeZone,
      );
      date.textContent = `Selected date: ${getLocalDayRange(selectedDate, timeZone).date}`;
    });
    input.addEventListener("change", () => this.selectDateOffset(input.value));
    const nowButton = document.createElement("button");
    nowButton.type = "button";
    nowButton.textContent = "Now";
    nowButton.addEventListener("click", () => this.selectNow());
    controls.append(label, nowButton);
    slider.append(controls, date);
    return slider;
  }

  createSolarTimes() {
    const times = document.createElement("div");
    times.className = "solar-times";
    times.setAttribute("aria-label", "Astronomical sunrise and sunset times");
    const range = this._azimuthRange || getAzimuthRange(this._solarSegments || []);
    const width = 720;
    const plot = { left: 24, right: 700 };

    this._astronomicalSunEvents.forEach((event) => {
      const azimuth = unwrapAzimuth(event.azimuth, range);
      if (azimuth === null) return;
      const item = document.createElement("span");
      item.className = `solar-time ${event.type}-time`;
      const x =
        plot.left +
        ((azimuth - range.min) / (range.max - range.min)) *
          (plot.right - plot.left);
      item.style.left = `${(x / width) * 100}%`;
      item.setAttribute(
        "aria-label",
        `${event.type === "sunrise" ? "Sunrise" : "Sunset"} ${formatSunEventTime(
          event.timestamp,
          getTimeZone(this._hass),
        )}`,
      );

      const icon = document.createElement("ha-icon");
      icon.setAttribute(
        "icon",
        event.type === "sunrise" ? "mdi:weather-sunset-up" : "mdi:weather-sunset-down",
      );
      icon.setAttribute("aria-hidden", "true");

      const time = document.createElement("span");
      time.textContent = formatSunEventTime(event.timestamp, getTimeZone(this._hass));
      item.append(icon, time);
      times.append(item);
    });

    return times;
  }

  createChart() {
    const width = 720;
    const height = 360;
    const plot = { left: 24, right: 700, top: 24, bottom: 300 };
    const range = this._azimuthRange || getAzimuthRange(this._solarSegments || []);
    const points = clipToAzimuthRange(this._points, range.min, range.max);
    const solarSegments = classifySolarSegments(this._solarSegments || [], this._points);
    const allHeights = points
      .map((point) => point.height)
      .concat(
        solarSegments.flatMap((segment) =>
          segment.points.map((point) => point.elevation),
        ),
        (this._seasonalPaths || []).flatMap((season) =>
          season.segments.flatMap((segment) =>
            segment.map((point) => point.elevation),
          ),
        ),
      );
    let minHeight;
    let maxHeight;
    if (this._fixedScaleBounds) {
      minHeight = this._fixedScaleBounds.minHeight;
      maxHeight = this._fixedScaleBounds.maxHeight;
    } else {
      minHeight = Math.min(0, ...allHeights);
      maxHeight = Math.max(0, ...allHeights);
      if (minHeight === maxHeight) maxHeight = minHeight === 0 ? 10 : minHeight + 1;
      const padding = (maxHeight - minHeight) * 0.08;
      if (minHeight < 0) minHeight -= padding;
      if (maxHeight > 0) maxHeight += padding;
    }

    const x = (azimuth) =>
      plot.left + ((azimuth - range.min) / (range.max - range.min)) * (plot.right - plot.left);
    const y = (value) =>
      plot.bottom - ((value - minHeight) / (maxHeight - minHeight)) * (plot.bottom - plot.top);
    const zeroLine = y(0);

    const svg = svgElement("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `Horizon height by azimuth from ${Math.floor(range.min)} to ${Math.ceil(range.max)} degrees`,
    });

    const firstTick = Math.ceil(range.min / 30) * 30;
    for (let azimuth = firstTick; azimuth <= range.max; azimuth += 30) {
      const tickX = x(azimuth);
      svg.append(
        svgElement("line", { x1: tickX, y1: plot.top, x2: tickX, y2: plot.bottom, class: "grid" }),
      );
    }

    getCompassDirections(range).forEach((direction) => {
      const label = svgElement("text", {
        x: x(direction.azimuth),
        y: plot.bottom + 20,
        class: "compass-direction",
        "text-anchor": "middle",
      });
      label.textContent = direction.label;
      svg.append(label);
    });

    if (points.length > 1) {
      const fillPath = [
        `M${x(points[0].azimuth)},${zeroLine}`,
        ...points.map((point) => `L${x(point.azimuth)},${y(point.height)}`),
        `L${x(points[points.length - 1].azimuth)},${zeroLine} Z`,
      ].join(" ");
      svg.append(
        svgElement("path", {
          d: fillPath,
          class: "profile-fill",
          fill: this._horizonFill,
          stroke: "none",
        }),
      );
    }

    (this._seasonalPaths || []).forEach((season) => {
      const style =
        season.type === "solstice" ? this._solsticeStyle : this._equinoxStyle;
      season.segments.forEach((segment) => {
        if (segment.length < 2) return;
        const path = segment
          .map((point, index) =>
            `${index === 0 ? "M" : "L"}${x(point.azimuth)},${y(point.elevation)}`,
          )
          .join(" ");
        svg.append(
          svgElement("path", {
            d: path,
            class: `seasonal-sun-path ${season.type}-sun-path`,
            "data-date": season.date,
            fill: "none",
            stroke: style.color,
            "stroke-width": style.line_width,
            "stroke-dasharray": style.line_style === "dashed" ? "6 4" : "none",
          }),
        );
      });
    });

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
      const chartAzimuth = unwrapAzimuth(azimuth, range);
      if (chartAzimuth !== null) {
        const centerX = x(chartAzimuth);
        const centerY = y(elevation);
        const horizon = interpolateCyclicAt(this._points, azimuth);
        const sunColor =
          horizon && elevation < horizon.height
            ? this._sunStyles.below_horizon.color
            : this._sunStyles.above_horizon.color;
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
      message.textContent = `No measurements between ${Math.floor(range.min)}° and ${Math.ceil(range.max)}°.`;
      svg.append(message);
    }

    findSunHorizonEvents(this._solarSegments || [], this._points || []).forEach((event) => {
      const eventX = x(event.azimuth);
      const label = svgElement("text", {
        x: eventX,
        y: plot.bottom + 46,
        class: "sun-event-label",
        "text-anchor": "middle",
      });
      label.textContent = formatSunEventTime(event.timestamp, getTimeZone(this._hass));
      svg.append(label);
    });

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
  description: "Plots the horizon profile and daily sun path.",
});
