const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "true-horizon-profile-card.js"), "utf8");
let Card;
let registeredCardType;
class MockElement {
  constructor(name) {
    this.name = name;
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.style = {};
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.children = children;
  }

  addEventListener(name, callback) {
    this.listeners[name] = callback;
  }
}

const context = {
  HTMLElement: class {
    attachShadow() {
      this.shadowRoot = new MockElement("shadow-root");
      return this.shadowRoot;
    }
  },
  customElements: {
    define: (name, card) => {
      registeredCardType = name;
      Card = card;
    },
    get: () => undefined,
  },
  window: {},
  document: {
    createElement: (name) => new MockElement(name),
    createElementNS: (_namespace, name) => new MockElement(name),
  },
};
vm.runInNewContext(source, context);

test("registers the renamed Lovelace card type", () => {
  assert.equal(registeredCardType, "true-horizon-profile-card");
});

test("parses headered or headerless CSV and sorts measurements", () => {
  const points = Card.parseCsv("azimuth,height\n180,12\n90,5\n");
  assert.deepEqual(JSON.parse(JSON.stringify(points)), [
    { azimuth: 90, height: 5 },
    { azimuth: 180, height: 12 },
  ]);
  assert.deepEqual(
    JSON.parse(JSON.stringify(Card.parseCsv(
      "azimuth_deg,horizon_elevation_deg\n90,5\n180,12",
    ))),
    [
      { azimuth: 90, height: 5 },
      { azimuth: 180, height: 12 },
    ],
  );
});

test("uses generated profile entity when CSV is omitted", () => {
  const card = new Card();
  card.setConfig({ title: "Generated horizon" });
  assert.equal(card._profileEntity, "sensor.horizon_profile");
  assert.equal(card._points, null);

  card.hass = {
    config: {},
    states: {
      "sensor.horizon_profile": {
        state: "ready",
        attributes: { profile_csv: "azimuth,height\n90,5\n180,12\n270,7" },
      },
    },
  };
  assert.deepEqual(JSON.parse(JSON.stringify(card._points)), [
    { azimuth: 90, height: 5 },
    { azimuth: 180, height: 12 },
    { azimuth: 270, height: 7 },
  ]);
});

test("inline CSV takes precedence over a generated profile entity", () => {
  const card = new Card();
  card.setConfig({ csv: "90,5\n180,12", entity: "sensor.other_profile" });
  card.hass = {
    config: {},
    states: {
      "sensor.other_profile": {
        state: "ready",
        attributes: { profile_csv: "90,50\n180,60" },
      },
    },
  };

  assert.equal(card._profileEntity, null);
  assert.deepEqual(JSON.parse(JSON.stringify(card._points)), [
    { azimuth: 90, height: 5 },
    { azimuth: 180, height: 12 },
  ]);
});

test("interpolates the plot boundaries and excludes out-of-range points", () => {
  const points = Card.parseCsv("0,0\n180,18\n360,0");
  assert.deepEqual(
    JSON.parse(JSON.stringify(Card.clipToAzimuthRange(points))),
    [
      { azimuth: 90, height: 9 },
      { azimuth: 180, height: 18 },
      { azimuth: 270, height: 9 },
    ],
  );
});

test("clips horizon data to an expanded azimuth range", () => {
  const points = Card.parseCsv("0,0\n90,9\n180,18\n270,9\n360,0");
  const clipped = Card.clipToAzimuthRange(points, 60, 300);
  assert.equal(clipped[0].azimuth, 60);
  assert.equal(clipped[clipped.length - 1].azimuth, 300);
  assert.ok(clipped.some((point) => point.azimuth === 90));
  assert.ok(clipped.some((point) => point.azimuth === 270));
});

test("rejects malformed rows and out-of-range measurements", () => {
  assert.throws(() => Card.parseCsv("90,5,extra"), /invalid CSV row 1/);
  assert.throws(() => Card.parseCsv("361,5"), /invalid azimuth/);
  assert.throws(() => Card.parseCsv("90,91"), /invalid height/);
});

test("calculates the sun's position for a given time and location", () => {
  const position = Card.solarPosition(Date.parse("2024-03-20T12:00:00Z"), 40, 0);
  assert.ok(Math.abs(position.azimuth - 180) < 3);
  assert.ok(Math.abs(position.elevation - 50) < 3);
});

test("uses Home Assistant local-day boundaries across daylight saving time", () => {
  const range = Card.getLocalDayRange(
    Date.parse("2024-03-10T16:00:00Z"),
    "America/New_York",
  );
  assert.equal(range.date, "2024-03-10");
  assert.equal(range.start, Date.parse("2024-03-10T05:00:00Z"));
  assert.equal(range.end, Date.parse("2024-03-11T04:00:00Z"));
});

test("shifts local dates while preserving clock time across DST boundaries", () => {
  const beforeDst = Date.parse("2024-03-09T06:30:00Z");
  const shifted = Card.shiftLocalDateTime(
    beforeDst,
    1,
    "days",
    "America/New_York",
  );
  assert.equal(Card.formatLocalDateTime(shifted, "America/New_York"), "2024-03-10T01:30");

  const springGap = Card.shiftLocalDateTime(
    Date.parse("2024-03-09T07:30:00Z"),
    1,
    "days",
    "America/New_York",
  );
  assert.equal(Card.formatLocalDateTime(springGap, "America/New_York"), "2024-03-10T03:00");
});

test("date slider bounds extend six local calendar months each way", () => {
  const timestamp = Date.parse("2024-06-15T16:30:00Z");
  const bounds = Card.getDateSliderBounds(timestamp, "America/New_York");
  const minDate = Card.shiftLocalDateTime(
    timestamp,
    -6,
    "months",
    "America/New_York",
  );
  const maxDate = Card.shiftLocalDateTime(
    timestamp,
    6,
    "months",
    "America/New_York",
  );
  assert.equal(bounds.min, -bounds.max);
  assert.ok(
    Math.abs(Card.getCalendarDayOffset(minDate, timestamp, "America/New_York")) <=
      Math.abs(bounds.min),
  );
  assert.ok(
    Card.getCalendarDayOffset(maxDate, timestamp, "America/New_York") <= bounds.max,
  );
});

test("expands the displayed azimuth range past summer sunrise and sunset", () => {
  const segments = Card.generateSolarPath(
    Date.parse("2024-06-21T16:00:00Z"),
    40.7,
    -74,
    "America/New_York",
  );
  const points = segments.flat();
  assert.ok(points.length > 10);
  assert.ok(points.every((point) => point.elevation >= 0));
  assert.equal(points[0].elevation, 0);
  assert.equal(points[points.length - 1].elevation, 0);

  const range = Card.getAzimuthRange(segments);
  assert.ok(range.min < 90);
  assert.ok(range.max > 270);
  assert.ok(range.min <= points[0].azimuth - 10);
  assert.ok(range.max >= points[points.length - 1].azimuth + 10);
});

test("keeps the default azimuth range when sunrise and sunset are inside it", () => {
  const segments = Card.generateSolarPath(
    Date.parse("2024-12-21T16:00:00Z"),
    40.7,
    -74,
    "America/New_York",
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(Card.getAzimuthRange(segments))),
    { min: 90, max: 270 },
  );
});

test("provides configurable default and overridden sun-curve styles", () => {
  const defaults = Card.parseSunStyles();
  assert.deepEqual(JSON.parse(JSON.stringify(defaults)), {
    below_horizon: { color: "#9e9e9e", line_style: "dashed", line_width: 2.5 },
    above_horizon: { color: "#ff9800", line_style: "solid", line_width: 2.5 },
  });

  const customized = Card.parseSunStyles({
    below_horizon: { color: "#123456", line_width: 3 },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(customized)), {
    below_horizon: { color: "#123456", line_style: "dashed", line_width: 3 },
    above_horizon: { color: "#ff9800", line_style: "solid", line_width: 2.5 },
  });
  assert.throws(
    () => Card.parseSunStyles({ above_horizon: { line_style: "dotted" } }),
    /must be 'solid' or 'dashed'/,
  );
});

test("returns the current sun position only inside the visible daytime plot", () => {
  const midday = Date.parse("2024-06-01T16:00:00Z");
  const visible = Card.getVisibleSunPosition(midday, 40.7, -74);
  assert.ok(visible);
  assert.ok(visible.elevation > 0);
  assert.ok(visible.azimuth >= 90 && visible.azimuth <= 270);

  const night = Date.parse("2024-06-01T04:00:00Z");
  assert.equal(Card.getVisibleSunPosition(night, 40.7, -74), null);
});

test("parses an optional timezone-aware current date-time override", () => {
  const timestamp = Card.parseCurrentDateTime("2024-06-01T12:00:00-04:00");
  assert.equal(timestamp, Date.parse("2024-06-01T16:00:00Z"));
  assert.equal(Card.parseCurrentDateTime(undefined), null);
  assert.throws(
    () => Card.parseCurrentDateTime("2024-06-01T12:00:00"),
    /ISO 8601 date-time with a timezone/,
  );
});

test("parses and formats the date-time picker in Home Assistant's time zone", () => {
  const value = "2024-06-01T12:34";
  const timestamp = Card.parseLocalDateTime(value, "America/New_York");
  assert.equal(timestamp, Date.parse("2024-06-01T16:34:00Z"));
  assert.equal(Card.formatLocalDateTime(timestamp, "America/New_York"), value);
  assert.throws(
    () => Card.parseLocalDateTime("2024-03-10T02:30", "America/New_York"),
    /local time does not exist/,
  );
});

test("date-time picker changes the selected time and Now returns to live time", () => {
  const card = new Card();
  card.setConfig({
    csv: "90,5\n180,5\n270,5",
    show_datetime_picker: true,
  });
  card.hass = {
    config: {
      latitude: 40.7,
      longitude: -74,
      time_zone: "America/New_York",
    },
    states: {},
  };

  const haCard = card.shadowRoot.children[1];
  const controls = haCard.children.find((child) => child.className === "time-controls");
  const input = controls.children[0].children[0];
  const nowButton = controls.children[1];
  input.value = "2024-06-01T12:34";
  input.listeners.change();
  assert.equal(card._currentTimestamp, Date.parse("2024-06-01T16:34:00Z"));
  assert.equal(
    input.attributes["aria-label"],
    "Sun date and time (Home Assistant time zone)",
  );

  nowButton.listeners.click();
  assert.equal(card._currentTimestamp, null);
});

test("hides the date-time picker by default and rejects non-boolean config", () => {
  const card = new Card();
  card.setConfig({ csv: "90,5\n180,5\n270,5" });
  assert.equal(card._showDateTimePicker, false);
  assert.equal(card._showDateSlider, false);
  assert.equal(card.shadowRoot.children[1].children.length, 2);

  assert.throws(
    () => card.setConfig({ csv: "90,5\n180,5", show_datetime_picker: "true" }),
    /show_datetime_picker.*boolean/,
  );
  assert.throws(
    () => card.setConfig({ csv: "90,5\n180,5", show_date_slider: "true" }),
    /show_date_slider.*boolean/,
  );
});

test("date slider changes the selected date, preserves current local time, and shows its date", () => {
  const timeZone = "America/New_York";
  const card = new Card();
  card.setConfig({
    csv: "90,5\n180,5\n270,5",
    show_date_slider: true,
    show_datetime_picker: true,
  });
  card.hass = {
    config: {
      latitude: 40.7,
      longitude: -74,
      time_zone: timeZone,
    },
    states: {},
  };

  const haCard = card.shadowRoot.children[1];
  const sliderPanel = haCard.children.find((child) => child.className === "date-slider");
  assert.ok(sliderPanel);
  const sliderControls = sliderPanel.children[0];
  const label = sliderControls.children[0];
  const track = label.children[0];
  const input = track.children[0];
  const midpoint = track.children[1];
  const dateOutput = sliderPanel.children[1];
  assert.equal(input.value, "0");
  assert.ok(Number(input.min) < 0);
  assert.ok(Number(input.max) > 0);
  assert.equal(Number(input.min), -Number(input.max));
  assert.equal(midpoint.className, "date-slider-midpoint");
  assert.equal(midpoint.attributes["aria-hidden"], "true");

  const currentTime = Card.formatLocalDateTime(Date.now(), timeZone).slice(11);
  input.value = "5";
  input.listeners.input();
  const expectedTimestamp = Card.shiftLocalDateTime(Date.now(), 5, "days", timeZone);
  assert.equal(
    dateOutput.textContent,
    `Selected date: ${Card.getLocalDayRange(expectedTimestamp, timeZone).date}`,
  );

  input.listeners.change();
  assert.equal(card._sliderDayOffset, 5);
  assert.equal(
    Card.formatLocalDateTime(card.getSelectedTimestamp(), timeZone).slice(11),
    currentTime,
  );
  assert.equal(
    Card.getLocalDayRange(card.getSelectedTimestamp(), timeZone).date,
    Card.getLocalDayRange(expectedTimestamp, timeZone).date,
  );

  sliderControls.children[1].listeners.click();
  assert.equal(card._sliderDayOffset, 0);
  assert.equal(card._currentTimestamp, null);
});

test("uses the YAML date-time override for the sun marker and daily path", () => {
  const card = new Card();
  card.setConfig({
    csv: "90,5\n180,5\n270,5",
    current_datetime: "2024-06-01T12:00:00-04:00",
  });
  card.hass = {
    config: {
      latitude: 40.7,
      longitude: -74,
      time_zone: "America/New_York",
    },
  };

  const timestamp = Date.parse("2024-06-01T16:00:00Z");
  assert.deepEqual(
    JSON.parse(JSON.stringify(card._currentSunPosition)),
    JSON.parse(JSON.stringify(Card.getVisibleSunPosition(timestamp, 40.7, -74))),
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(card._solarSegments)),
    JSON.parse(JSON.stringify(Card.generateSolarPath(
      timestamp,
      40.7,
      -74,
      "America/New_York",
    ))),
  );
});

test("provides configurable horizon-curve style", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(Card.parseHorizonStyle())), {
    color: "#444",
    line_style: "solid",
    line_width: 3,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(Card.parseHorizonStyle({
    color: "#654321",
    line_style: "dashed",
    line_width: 4,
  }))), {
    color: "#654321",
    line_style: "dashed",
    line_width: 4,
  });
  assert.throws(
    () => Card.parseHorizonStyle({ line_width: 0 }),
    /horizon_curve.line_width/,
  );
});

test("provides a default and configurable horizon fill color", () => {
  assert.equal(Card.parseHorizonFill(), "#666");
  assert.equal(Card.parseHorizonFill("#777777"), "#777777");
  assert.throws(() => Card.parseHorizonFill(" "), /horizon_fill.*color string/);
});

test("provides larger default font sizes and validates YAML overrides", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(Card.parseFontSizes())), {
    title: 24,
    body: 16,
    chart: 20,
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(Card.parseFontSizes({ title: 28, body: 18 }))),
    { title: 28, body: 18, chart: 20 },
  );
  assert.throws(
    () => Card.parseFontSizes({ chart: 0 }),
    /font_sizes\.chart.*positive number/,
  );
  assert.throws(
    () => Card.parseFontSizes([]),
    /font_sizes.*object/,
  );
});

test("calculates standard local sunrise and sunset times for the selected date", () => {
  const events = Card.findAstronomicalSunEvents(
    Date.parse("2024-06-21T16:00:00Z"),
    40.7,
    -74,
    "America/New_York",
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(events.map(({ type }) => type))),
    ["sunrise", "sunset"],
  );
  assert.ok(events[0].timestamp > Date.parse("2024-06-21T09:00:00Z"));
  assert.ok(events[0].timestamp < Date.parse("2024-06-21T11:00:00Z"));
  assert.ok(events[1].timestamp > Date.parse("2024-06-22T00:00:00Z"));
  assert.ok(events[1].timestamp < Date.parse("2024-06-22T02:00:00Z"));
  events.forEach((event) => {
    assert.ok(
      Math.abs(
        Card.solarPosition(event.timestamp, 40.7, -74).elevation + 0.833,
      ) < 0.001,
    );
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(Card.findAstronomicalSunEvents(
      Date.parse("2024-06-21T12:00:00Z"),
      70,
      0,
      "Europe/Oslo",
    ))),
    [],
  );
});

test("provides compass directions only at visible azimuths", () => {
  assert.deepEqual(
    JSON.parse(JSON.stringify(Card.getCompassDirections({ min: 90, max: 270 }))),
    [
      { azimuth: 90, label: "E" },
      { azimuth: 135, label: "SE" },
      { azimuth: 180, label: "S" },
      { azimuth: 225, label: "SW" },
      { azimuth: 270, label: "W" },
    ],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(Card.getCompassDirections({ min: 30, max: 360 }))),
    [
      { azimuth: 45, label: "NE" },
      { azimuth: 90, label: "E" },
      { azimuth: 135, label: "SE" },
      { azimuth: 180, label: "S" },
      { azimuth: 225, label: "SW" },
      { azimuth: 270, label: "W" },
      { azimuth: 315, label: "NW" },
      { azimuth: 360, label: "N" },
    ],
  );
});

test("derives repeatable fixed chart bounds from the local summer solstice", () => {
  const horizon = Card.parseCsv("0,-5\n60,-5\n90,8\n180,75\n270,10\n300,-5\n360,-5");
  const summer = Card.getSolsticeScaleBounds(
    Date.parse("2024-06-21T16:00:00Z"),
    40.7,
    -74,
    "America/New_York",
    horizon,
  );
  const winter = Card.getSolsticeScaleBounds(
    Date.parse("2024-12-21T16:00:00Z"),
    40.7,
    -74,
    "America/New_York",
    horizon,
  );

  assert.deepEqual(JSON.parse(JSON.stringify(winter)), JSON.parse(JSON.stringify(summer)));
  assert.ok(summer.azimuthRange.min < 90);
  assert.ok(summer.azimuthRange.max > 270);
  assert.ok(summer.minHeight < -5);
  assert.ok(summer.maxHeight > 75);
});

test("generates winter solstice, summer solstice, and equinox reference paths", () => {
  const paths = Card.getSeasonalSolarPaths(
    Date.parse("2024-06-21T16:00:00Z"),
    40.7,
    -74,
    "America/New_York",
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(paths.map(({ type, date }) => ({ type, date })))),
    [
      { type: "solstice", date: "2024-06-21" },
      { type: "solstice", date: "2024-12-21" },
      { type: "equinox", date: "2024-03-20" },
    ],
  );
  assert.ok(paths.every((path) => path.segments.flat().length > 10));
});

test("fixed_scale is opt-in and must be configured as a boolean", () => {
  const card = new Card();
  card.setConfig({ csv: "90,5\n180,5\n270,5" });
  assert.equal(card._fixedScale, false);

  card.setConfig({ csv: "90,5\n180,5\n270,5", fixed_scale: true });
  assert.equal(card._fixedScale, true);
  assert.throws(
    () => card.setConfig({ csv: "90,5\n180,5", fixed_scale: "true" }),
    /fixed_scale.*boolean/,
  );
});

test("seasonal paths are disabled by default and configure their styles", () => {
  const card = new Card();
  card.setConfig({ csv: "90,5\n180,5\n270,5" });
  assert.equal(card._showSeasonalPaths, false);
  assert.deepEqual(JSON.parse(JSON.stringify(card._solsticeStyle)), {
    color: "#aeb4b8",
    line_style: "dashed",
    line_width: 1.5,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(card._equinoxStyle)), {
    color: "#c5cace",
    line_style: "solid",
    line_width: 1.5,
  });

  card.setConfig({
    csv: "90,5\n180,5\n270,5",
    show_seasonal_paths: true,
    solstice_curve: { color: "#aaaaaa", line_style: "solid", line_width: 2 },
    equinox_curve: { color: "#bbbbbb", line_style: "dashed", line_width: 3 },
  });
  assert.equal(card._showSeasonalPaths, true);
  assert.deepEqual(JSON.parse(JSON.stringify(card._solsticeStyle)), {
    color: "#aaaaaa",
    line_style: "solid",
    line_width: 2,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(card._equinoxStyle)), {
    color: "#bbbbbb",
    line_style: "dashed",
    line_width: 3,
  });
  assert.throws(
    () => card.setConfig({ csv: "90,5\n180,5", show_seasonal_paths: "true" }),
    /show_seasonal_paths.*boolean/,
  );
});

test("renders seasonal sun paths with the separate solstice and equinox styles", () => {
  const card = new Card();
  card.setConfig({
    csv: "0,0\n90,5\n180,10\n270,5\n360,0",
    show_seasonal_paths: true,
    solstice_curve: { color: "#aaaaaa", line_style: "solid", line_width: 2 },
    equinox_curve: { color: "#bbbbbb", line_style: "dashed", line_width: 3 },
  });
  card._seasonalPaths = [
    { type: "solstice", date: "2024-06-21", segments: [[
      { azimuth: 100, elevation: 5 },
      { azimuth: 180, elevation: 60 },
    ]] },
    { type: "solstice", date: "2024-12-21", segments: [[
      { azimuth: 110, elevation: 5 },
      { azimuth: 180, elevation: 30 },
    ]] },
    { type: "equinox", date: "2024-03-20", segments: [[
      { azimuth: 105, elevation: 5 },
      { azimuth: 180, elevation: 45 },
    ]] },
  ];
  card._azimuthRange = { min: 90, max: 270 };

  const seasonalPaths = card.createChart().children.filter(
    (element) => element.attributes.class &&
      element.attributes.class.includes("seasonal-sun-path"),
  );
  assert.equal(seasonalPaths.length, 3);
  assert.deepEqual(
    seasonalPaths.map((path) => [
      path.attributes.class,
      path.attributes["data-date"],
      path.attributes.stroke,
      path.attributes["stroke-width"],
      path.attributes["stroke-dasharray"],
    ]),
    [
      ["seasonal-sun-path solstice-sun-path", "2024-06-21", "#aaaaaa", "2", "none"],
      ["seasonal-sun-path solstice-sun-path", "2024-12-21", "#aaaaaa", "2", "none"],
      ["seasonal-sun-path equinox-sun-path", "2024-03-20", "#bbbbbb", "3", "6 4"],
    ],
  );
});

test("enabling seasonal paths expands the adaptive range and disabling removes them", () => {
  const config = {
    csv: "0,0\n90,5\n180,10\n270,5\n360,0",
    current_datetime: "2024-06-21T12:00:00-04:00",
  };
  const card = new Card();
  card.setConfig(config);
  card.hass = {
    config: {
      latitude: 40.7,
      longitude: -74,
      time_zone: "America/New_York",
    },
    states: {},
  };
  const dailyRange = JSON.parse(JSON.stringify(card._azimuthRange));

  card.setConfig({ ...config, show_seasonal_paths: true });
  assert.equal(card._seasonalPaths.length, 3);
  assert.ok(card._azimuthRange.min <= dailyRange.min);
  assert.ok(card._azimuthRange.max >= dailyRange.max);

  card.setConfig(config);
  assert.equal(card._seasonalPaths.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(card._azimuthRange)), dailyRange);
});

test("keeps the fixed plot bounds while the selected date changes", () => {
  const card = new Card();
  card.setConfig({
    csv: "50,5\n90,8\n180,20\n270,10\n310,5",
    fixed_scale: true,
    current_datetime: "2024-06-21T12:00:00-04:00",
  });
  card.hass = {
    config: {
      latitude: 40.7,
      longitude: -74,
      time_zone: "America/New_York",
    },
    states: {},
  };
  const initialRange = JSON.parse(JSON.stringify(card._azimuthRange));
  const initialBounds = JSON.parse(JSON.stringify(card._fixedScaleBounds));

  card.selectDateTime("2024-12-21T12:00");

  assert.deepEqual(JSON.parse(JSON.stringify(card._azimuthRange)), initialRange);
  assert.deepEqual(JSON.parse(JSON.stringify(card._fixedScaleBounds)), initialBounds);
});

test("renders astronomical sunrise and sunset times with matching icons", () => {
  const card = new Card();
  card.setConfig({
    csv: "90,5\n180,5\n270,5",
    font_sizes: { title: 28, body: 18, chart: 24 },
  });
  card._hass = { config: { time_zone: "America/New_York" } };
  card._azimuthRange = { min: 50, max: 310 };
  card._astronomicalSunEvents = [
    { type: "sunrise", azimuth: 60, timestamp: Date.parse("2024-06-21T09:25:00Z") },
    { type: "sunset", azimuth: 300, timestamp: Date.parse("2024-06-22T00:30:00Z") },
  ];
  card.render();

  const haCard = card.shadowRoot.children[1];
  const chart = haCard.children[1];
  const solarTimes = haCard.children[2];
  assert.equal(chart.name, "svg");
  assert.equal(solarTimes.className, "solar-times");
  assert.ok(haCard.children.indexOf(solarTimes) > haCard.children.indexOf(chart));
  assert.deepEqual(
    JSON.parse(JSON.stringify(solarTimes.children.map((item) => ({
      label: item.attributes["aria-label"],
      icon: item.children[0].attributes.icon,
      time: item.children[1].textContent,
    })))),
    [
      {
        label: "Sunrise 05:25",
        icon: "mdi:weather-sunset-up",
        time: "05:25",
      },
      {
        label: "Sunset 20:30",
        icon: "mdi:weather-sunset-down",
        time: "20:30",
      },
    ],
  );
  assert.ok(solarTimes.children.every((item) => item.style.left.endsWith("%")));
  assert.match(card.shadowRoot.children[0].textContent, /--title-font-size: 28px/);
  assert.match(card.shadowRoot.children[0].textContent, /--body-font-size: 18px/);
  assert.match(card.shadowRoot.children[0].textContent, /--chart-font-size: 24px/);
});

test("splits sun-path segments when they cross the CSV horizon profile", () => {
  const styled = Card.classifySolarSegments(
    [[
      { azimuth: 100, elevation: 2 },
      { azimuth: 120, elevation: 8 },
      { azimuth: 140, elevation: 2 },
    ]],
    [
      { azimuth: 90, height: 5 },
      { azimuth: 150, height: 5 },
    ],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(styled.map((segment) => segment.state))),
    ["below_horizon", "above_horizon", "below_horizon"],
  );
  assert.ok(styled.every((segment) => segment.points.length > 1));
  assert.equal(styled[0].points[styled[0].points.length - 1].elevation, 5);
  assert.equal(styled[1].points[styled[1].points.length - 1].elevation, 5);
});

test("selects the earliest sunrise and latest sunset when the sun crosses repeatedly", () => {
  const start = Date.parse("2024-06-21T00:00:00Z");
  const solarSegments = [[
    { azimuth: 100, elevation: 3, timestamp: start },
    { azimuth: 110, elevation: 7, timestamp: start + 10 * 60000 },
    { azimuth: 120, elevation: 3, timestamp: start + 20 * 60000 },
    { azimuth: 130, elevation: 7, timestamp: start + 30 * 60000 },
    { azimuth: 140, elevation: 3, timestamp: start + 40 * 60000 },
  ]];
  const events = Card.findSunHorizonEvents(
    solarSegments,
    [{ azimuth: 90, height: 5 }, { azimuth: 150, height: 5 }],
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(events.map(({ type, timestamp }) => ({ type, timestamp })))),
    [
      { type: "sunrise", timestamp: start + 5 * 60000 },
      { type: "sunset", timestamp: start + 35 * 60000 },
    ],
  );
  assert.equal(
    Card.formatSunEventTime(Date.parse("2024-06-21T10:15:00Z"), "America/New_York"),
    "06:15",
  );
});

test("renders below and above profile segments with their configured SVG styles", () => {
  const card = new Card();
  card.setConfig({
    csv: "90,5\n150,5\n270,5",
    horizon_curve: { color: "#654321", line_style: "dashed", line_width: 4 },
    horizon_fill: "#777777",
    sun_curve: {
      below_horizon: { color: "#123456", line_style: "dashed", line_width: 4 },
      above_horizon: { color: "#abcdef", line_style: "solid", line_width: 3 },
    },
  });
  card._solarSegments = [[
    { azimuth: 100, elevation: 2, timestamp: Date.parse("2024-06-01T10:00:00Z") },
    { azimuth: 120, elevation: 8, timestamp: Date.parse("2024-06-01T10:10:00Z") },
    { azimuth: 140, elevation: 2, timestamp: Date.parse("2024-06-01T10:20:00Z") },
  ]];
  card._currentSunPosition = { azimuth: 120, elevation: 25 };
  card._hass = { config: { time_zone: "UTC" } };

  const chartElements = card.createChart().children;
  const compassLabels = chartElements.filter(
    (element) => element.attributes.class === "compass-direction",
  );
  assert.deepEqual(
    compassLabels.map((element) => [element.textContent, Number(element.attributes.x)]),
    [
      ["E", 24],
      ["SE", 193],
      ["S", 362],
      ["SW", 531],
      ["W", 700],
    ],
  );
  const eventLabels = chartElements.filter(
    (element) => element.attributes.class === "sun-event-label",
  );
  assert.deepEqual(eventLabels.map((element) => element.textContent), ["10:05", "10:15"]);
  assert.ok(eventLabels.every((element) => element.attributes["text-anchor"] === "middle"));
  assert.ok(eventLabels.every((element) => Number(element.attributes.y) > 300));
  assert.ok(Math.abs(Number(eventLabels[0].attributes.x) - (24 + (20 / 180) * 676)) < 0.001);
  assert.match(card.shadowRoot.children[0].textContent, /\.sun-event-label \{[^}]*font-family: inherit/);
  assert.match(card.shadowRoot.children[0].textContent, /\.sun-event-label \{[^}]*font-size: var\(--body-font-size\)/);
  const paths = chartElements.filter(
    (element) => element.name === "path" && element.attributes.class === "sun-path",
  );
  assert.deepEqual(
    paths.map((path) => [
      path.attributes.stroke,
      path.attributes["stroke-width"],
      path.attributes["stroke-dasharray"],
    ]),
    [
      ["#123456", "4", "6 4"],
      ["#abcdef", "3", "none"],
      ["#123456", "4", "6 4"],
    ],
  );
  const horizon = chartElements.find(
    (element) => element.name === "path" && element.attributes.class === "profile",
  );
  const horizonFill = chartElements.find(
    (element) => element.name === "path" && element.attributes.class === "profile-fill",
  );
  assert.equal(horizonFill.attributes.fill, "#777777");
  assert.equal(horizonFill.attributes.stroke, "none");
  assert.match(horizonFill.attributes.d, /^M.+Z$/);
  assert.ok(chartElements.indexOf(horizonFill) < chartElements.indexOf(paths[0]));
  assert.ok(chartElements.indexOf(horizonFill) < chartElements.indexOf(horizon));
  assert.deepEqual(
    [
      horizon.attributes.stroke,
      horizon.attributes["stroke-width"],
      horizon.attributes["stroke-dasharray"],
    ],
    ["#654321", "4", "6 4"],
  );
  assert.ok(!chartElements.some((element) => element.textContent === "Sun today:"));
  const currentSun = chartElements.find(
    (element) => element.name === "g" && element.attributes.class === "current-sun",
  );
  assert.equal(currentSun.attributes["aria-label"], "Sun's current position");
  assert.match(currentSun.attributes.transform, /scale\(2\)$/);
  assert.ok(!chartElements.some((element) => element.attributes.class === "axis"));
  assert.ok(!chartElements.some(
    (element) => element.name === "text" && element.textContent === "Azimuth",
  ));
  assert.ok(!chartElements.some(
    (element) => element.name === "text" && /^\d+°$/.test(element.textContent),
  ));
});

test("colors the current sun marker according to its position against the horizon profile", () => {
  const card = new Card();
  card.setConfig({
    csv: "90,5\n150,5\n270,5",
    sun_curve: {
      below_horizon: { color: "#888888" },
      above_horizon: { color: "#ff9800" },
    },
  });
  card._currentSunPosition = { azimuth: 120, elevation: 3 };

  const belowMarker = card.createChart().children.find(
    (element) => element.name === "g" && element.attributes.class === "current-sun",
  );
  assert.equal(
    belowMarker.children.find((element) => element.name === "circle").attributes.fill,
    "#888888",
  );
  assert.ok(
    belowMarker.children
      .filter((element) => element.name === "line")
      .every((element) => element.attributes.stroke === "#888888"),
  );

  card._currentSunPosition = { azimuth: 120, elevation: 8 };
  const aboveMarker = card.createChart().children.find(
    (element) => element.name === "g" && element.attributes.class === "current-sun",
  );
  assert.equal(
    aboveMarker.children.find((element) => element.name === "circle").attributes.fill,
    "#ff9800",
  );
});
