# Horizon Profile Card

A dependency-free custom Lovelace card that plots horizon height against azimuth from 90° (east) through 180° (south) to 270° (west).

## Install

1. Copy `horizon-profile-card.js` into your Home Assistant `config/www` directory.
2. Add it as a Lovelace JavaScript module resource, using `/local/horizon-profile-card.js`.
3. Add a **Manual** card and paste a configuration like this:

```yaml
type: custom:horizon-profile-card
title: Horizon
csv: |
  azimuth,height
  90,5
  120,8
  150,12
  180,15
  210,10
  240,7
  270,4
```

Optionally customize the two sun-curve styles:

```yaml
horizon_curve:
  color: "#444444"
  line_style: solid
  line_width: 3
sun_curve:
  below_horizon:
    color: "#ff9800"
    line_style: dashed
    line_width: 2.5
  above_horizon:
    color: "#ff9800"
    line_style: solid
    line_width: 2.5
```

`csv` is inline CSV text with two numeric columns: azimuth in degrees (0–360) and horizon height in degrees (-90–90). The header row is optional; accepted header names include `azimuth` or `azimut` and `height`, `hight`, `elevation`, or `altitude`. Blank lines are ignored. Measurements are sorted by azimuth, and rows outside 90°–270° are not plotted. If measurements bracket either plot boundary, the card interpolates a point at that boundary.

The chart omits both axes; vertical gridlines remain as azimuth position guides. It scales vertically to fit the horizon measurements and sun path. A valid CSV with no measurements in the displayed azimuth range shows an empty-state message.

The card also calculates and overlays today's daylight sun path using Home Assistant's configured latitude, longitude, and time zone. Segments below the CSV horizon profile use `below_horizon`; segments above it use `above_horizon`. Each sun style accepts a CSS color, `line_style` (`solid` or `dashed`), and positive `line_width` in pixels. Defaults are orange dashed below the profile and orange solid above. A small sun icon marks the current position when the sun is above the astronomical horizon and within the displayed azimuth range; it refreshes every minute while the card is open. The `horizon_curve` option accepts the same properties and defaults to a dark-gray solid line, 3 pixels wide. Where the CSV does not provide enough data to interpolate a horizon height, the sun path uses the above-horizon style. The path shares the chart's vertical scale. No legend is displayed.

For testing, optionally add this at the card configuration's top level:

```yaml
current_datetime: "2026-06-21T12:00:00-04:00"
```

`current_datetime` must be an ISO 8601 date-time with a timezone offset or `Z`. It freezes both the sun marker and the calculated daily path at that instant. Remove the option to return to the actual current time. Home Assistant's configured time zone determines which local day contains the supplied instant.
