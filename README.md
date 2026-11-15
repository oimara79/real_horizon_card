# Horizon Profile Card

A dependency-free custom Lovelace card that plots the horizon profile and the sun's daily path. The azimuth range is normally 90°–270°; it expands when needed to include sunrise or sunset with at least 10° of margin.

## Install

1. Copy `true-horizon-profile-card.js` into your Home Assistant `config/www` directory.
2. Add it as a Lovelace JavaScript module resource, using `/local/true-horizon-profile-card.js`.
3. Add a **Manual** card and paste a configuration like this:

```yaml
type: custom:true-horizon-profile-card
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

If you want the profile generated from Copernicus elevation data instead, leave out `csv` and use the generated sensor entity:

```yaml
type: custom:true-horizon-profile-card
title: Horizon
entity: sensor.horizon_profile
```

Install the companion integration once:

1. Copy `custom_components/horizon_profile` into `config/custom_components/horizon_profile`.
2. Restart Home Assistant.
3. Go to **Settings → Devices & services → Add integration**, search for **Horizon Profile**, and add it.

On its first setup, the integration generates the profile using Home Assistant's configured coordinates and a default 0.2° azimuth step (1,800 measurements around the horizon), then saves it in Home Assistant's persistent `.storage` directory. Later restarts and dashboard reloads read the saved profile rather than downloading Copernicus data again. If the Home Assistant coordinates or generator settings change, the integration regenerates the profile on its next setup. It uses Home Assistant's managed Python dependencies (`numpy`, `scipy`, and `pyproj`) and needs internet access to fetch the public Copernicus DEM tiles the first time. The bundled `horizon.py` reads the GeoTIFF tiles directly and does not require Rasterio or GDAL.

When `csv` is present in the card YAML, that data takes precedence over the generated profile and the `entity` option is ignored. You do not need to install the integration for a card with inline CSV.

Optionally customize the two sun-curve styles:

```yaml
horizon_curve:
  color: "#444444"
  line_style: solid
  line_width: 3
horizon_fill: "#666666"
font_sizes:
  title: 24
  body: 16
  chart: 20
fixed_scale: true
show_seasonal_paths: true
show_date_slider: true
solstice_curve:
  color: "#aeb4b8"
  line_style: dashed
  line_width: 1.5
equinox_curve:
  color: "#c5cace"
  line_style: solid
  line_width: 1.5
sun_curve:
  below_horizon:
    color: "#9e9e9e"
    line_style: dashed
    line_width: 2.5
  above_horizon:
    color: "#ff9800"
    line_style: solid
    line_width: 2.5
```

`csv` is inline CSV text with two numeric columns: azimuth in degrees (0–360) and horizon height in degrees (-90–90). The header row is optional; accepted headers include the generator's `azimuth_deg,horizon_elevation_deg`, as well as `azimuth` or `azimut` and `height`, `hight`, `elevation`, or `altitude`. Blank lines are ignored. Measurements outside the currently displayed azimuth range are not plotted. If measurements bracket either plot boundary, the card interpolates a point at that boundary.

The chart omits both axes; vertical gridlines remain as azimuth position guides. By default, it scales to fit each selected day's sun path and horizon measurements. Set `fixed_scale: true` to lock the azimuth and elevation ranges to the local summer-solstice path and horizon profile, so the chart scale stays the same as you change dates. The summer-solstice azimuth bounds include the usual 10° sunrise/sunset margin; the vertical scale also accommodates the horizon and the maximum solar elevation possible at the configured latitude. `fixed_scale` defaults to `false`. A valid CSV with no measurements in the displayed azimuth range shows an empty-state message.

The card calculates and overlays the selected day's daylight sun path using Home Assistant's configured latitude, longitude, and time zone. It displays astronomical sunrise and sunset times below the chart with sunrise/sunset icons, one row below the terrain-crossing times. These use the standard apparent sunrise/sunset threshold (solar elevation -0.833°) and are independent of the terrain profile. Compass directions are shown in a row below the graph at their corresponding azimuths, limited to directions inside the displayed range. On the chart, it labels the earliest time the sun rises above the horizon profile and the latest time it sets behind it. These terrain-crossing labels use the same font and body size as the astronomical times. If the terrain causes multiple crossings, the first rise and last set are shown. Set `show_date_slider: true` to show a slider below the graph; it defaults to `false`. Its center marker and value 0 indicate today; the slider reaches approximately six months before and after today. A **Now** button returns to the current date and time. The slider keeps the current Home Assistant local time-of-day as it changes dates and displays the selected date beneath it. Set `show_seasonal_paths: true` to overlay the summer and winter solstice paths and a spring equinox path for the selected year; it defaults to `false`. Customize the shared solstice paths with `solstice_curve` and the equinox path with `equinox_curve`. Each accepts a CSS color, `line_style` (`solid` or `dashed`), and positive `line_width` in pixels. Their defaults are light-gray dashed solstice lines and a slightly lighter solid equinox line. The date/time picker is hidden by default; set `show_datetime_picker: true` in the card YAML to show it. The picker uses Home Assistant's local time zone, and **Now** returns to the live sun position. Sunrise and sunset are included when calculating the chart's azimuth range; if either falls outside 90°–270°, the chart expands to at least 10° beyond it. Segments below the CSV horizon profile use `below_horizon`; segments above it use `above_horizon`. Each sun style accepts a CSS color, `line_style` (`solid` or `dashed`), and positive `line_width` in pixels. The below-horizon curve is gray dashed by default, while the above-horizon curve is orange solid. A small sun icon marks the selected sun position when it is above the astronomical horizon and within the displayed azimuth range. The `horizon_curve` option accepts the same properties and defaults to a dark-gray solid line, 3 pixels wide. `horizon_fill` sets the CSS color used to shade between the horizon profile and the 0° line; it defaults to `#666`, slightly lighter than the default horizon line. `font_sizes` lets you customize the title, body/control text, and chart label sizes in pixels; the defaults are 24, 16, and 20 pixels respectively. Where the CSV does not provide enough data to interpolate a horizon height, the sun path uses the above-horizon style. The path shares the chart's vertical scale. No legend is displayed.

For testing, optionally add this at the card configuration's top level:

```yaml
show_datetime_picker: true
show_date_slider: true
current_datetime: "2026-06-21T12:00:00-04:00"
```

`show_datetime_picker` controls whether the in-card date/time picker and **Now** button are shown. It defaults to `false`. `show_date_slider` controls the optional date slider and also defaults to `false`. `current_datetime` must be an ISO 8601 date-time with a timezone offset or `Z`; it sets the initial sun position and selected day. The picker can then be used to explore other times; **Now** clears the override and resumes live updates. Home Assistant's configured time zone determines which local day contains the supplied instant.
