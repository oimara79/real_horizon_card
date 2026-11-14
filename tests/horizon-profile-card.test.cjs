const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "horizon-profile-card.js"), "utf8");
let Card;
class MockElement {
  constructor(name) {
    this.name = name;
    this.attributes = {};
    this.children = [];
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
}

const context = {
  HTMLElement: class {
    attachShadow() {
      this.shadowRoot = new MockElement("shadow-root");
      return this.shadowRoot;
    }
  },
  customElements: {
    define: (_name, card) => {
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

test("generates a daylight path within the displayed azimuth range", () => {
  const segments = Card.generateSolarPath(
    Date.parse("2024-06-01T16:00:00Z"),
    40.7,
    -74,
    "America/New_York",
  );
  const points = segments.flat();
  assert.ok(points.length > 10);
  assert.ok(points.every((point) => point.elevation > 0));
  assert.ok(points.every((point) => point.azimuth >= 90 && point.azimuth <= 270));
});

test("provides configurable default and overridden sun-curve styles", () => {
  const defaults = Card.parseSunStyles();
  assert.deepEqual(JSON.parse(JSON.stringify(defaults)), {
    below_horizon: { color: "#ff9800", line_style: "dashed", line_width: 2.5 },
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

test("renders below and above profile segments with their configured SVG styles", () => {
  const card = new Card();
  card.setConfig({
    csv: "90,5\n150,5\n270,5",
    horizon_curve: { color: "#654321", line_style: "dashed", line_width: 4 },
    sun_curve: {
      below_horizon: { color: "#123456", line_style: "dashed", line_width: 4 },
      above_horizon: { color: "#abcdef", line_style: "solid", line_width: 3 },
    },
  });
  card._solarSegments = [[
    { azimuth: 100, elevation: 2 },
    { azimuth: 120, elevation: 8 },
    { azimuth: 140, elevation: 2 },
  ]];
  card._currentSunPosition = { azimuth: 120, elevation: 25 };

  const chartElements = card.createChart().children;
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
