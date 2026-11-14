"""
Horizontprofil (Azimut, Höhenwinkel) für einen Standort aus Copernicus GLO-30.

Die benötigten 1°x1°-Kacheln werden direkt aus dem öffentlichen AWS-Bucket
"copernicus-dem-30m" gelesen (kein Account, kein API-Key, kein Komplett-Download).

Azimut-Konvention der Ausgabe:
    Standard : 0° = Nord, 90° = Ost, 180° = Süd, 270° = West
    --pvgis  : 0° = Süd, +90° = West, -90° = Ost (wie PVGIS / pvlib)

Hinweis: GLO-30 ist ein Oberflächenmodell (DSM). Es enthält also auch
Bäume und Gebäude, soweit sie in den 30-m-Pixeln sichtbar sind.

Benötigt: numpy, scipy, rasterio, pyproj
    pip install numpy scipy rasterio pyproj

Beispiel (Bad Reichenhall):
    python horizon.py 47.7231 12.8786 --max-dist 50000 --pvgis --out horizon.csv
"""
import argparse
import csv
import math
import sys

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.merge import merge
from pyproj import Geod
from scipy.ndimage import map_coordinates

R_EARTH = 6_371_000.0       # mittlerer Erdradius [m]
K_REFRACTION = 0.13         # Standard-Refraktionskoeffizient
M_PER_DEG = 111_320.0       # Meter pro Breitengrad (Näherung)
GRID = 1.0 / 3600.0         # Zielraster: 1 Bogensekunde (~30 m)
AWS_BASE = "https://copernicus-dem-30m.s3.amazonaws.com"


# --------------------------------------------------------------------------
# Kacheln laden
# --------------------------------------------------------------------------
def tile_path(base, lat_i, lon_i):
    """Pfad/URL der GLO-30-Kachel mit der südwestlichen Ecke (lat_i, lon_i)."""
    ns = "N" if lat_i >= 0 else "S"
    ew = "E" if lon_i >= 0 else "W"
    name = (f"Copernicus_DSM_COG_10_{ns}{abs(lat_i):02d}_00_"
            f"{ew}{abs(lon_i):03d}_00_DEM")
    return f"{base.rstrip('/')}/{name}/{name}.tif"


def load_dem(lat, lon, max_dist, base=AWS_BASE):
    """Liest den Ausschnitt um (lat, lon) und gibt (array[float32], transform) zurück.

    Fehlende Kacheln (GLO-30 enthält keine reinen Meereskacheln) werden als
    Meereshöhe 0 m behandelt.
    """
    dlat = max_dist / M_PER_DEG * 1.05
    dlon = dlat / max(math.cos(math.radians(lat)), 0.01)
    south, north = lat - dlat, lat + dlat
    west, east = lon - dlon, lon + dlon
    if west < -180 or east > 180 or south < -90 or north > 90:
        raise ValueError("Ausschnitt reicht über Datumsgrenze bzw. Pol hinaus; "
                         "das wird von diesem Skript nicht unterstützt.")

    env = rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
                       CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
                       AWS_NO_SIGN_REQUEST="YES")
    datasets = []
    with env:
        try:
            for lat_i in range(math.floor(south), math.floor(north) + 1):
                for lon_i in range(math.floor(west), math.floor(east) + 1):
                    path = tile_path(base, lat_i, lon_i)
                    try:
                        datasets.append(rasterio.open(path))
                    except rasterio.errors.RasterioIOError as e:
                        print(f"Warnung: Kachel nicht lesbar ({path}): {e}",
                              file=sys.stderr)
            if not datasets:
                raise RuntimeError("Keine einzige DEM-Kachel konnte gelesen "
                                   "werden (Netzwerk? Koordinaten über Meer?).")
            arr, transform = merge(datasets, bounds=(west, south, east, north),
                                   res=GRID, nodata=np.nan, dtype="float32",
                                   resampling=Resampling.bilinear)
        finally:
            for ds in datasets:
                ds.close()

    dem = np.nan_to_num(arr[0], nan=0.0)   # Meer / fehlende Kacheln -> 0 m
    return dem, transform


# --------------------------------------------------------------------------
# Horizont berechnen
# --------------------------------------------------------------------------
def horizon_from_dem(dem, transform, lat, lon, max_dist=50_000.0, az_step=1.0,
                     dist_step=30.0, observer_height=0.0):
    """Strahlverfolgung. Gibt Liste (azimut_deg [0=N, cw], horizont_deg) zurück."""
    geod = Geod(ellps="WGS84")
    inv = ~transform

    def sample(lons, lats):
        cols, rows = inv * (np.asarray(lons), np.asarray(lats))
        # Pixelzentren liegen bei +0.5
        return map_coordinates(dem, [rows - 0.5, cols - 0.5], order=1,
                               mode="nearest")

    h0 = float(sample([lon], [lat])[0]) + observer_height
    dists = np.arange(dist_step, max_dist + dist_step, dist_step)
    curvature = dists**2 / (2 * R_EARTH) * (1 - K_REFRACTION)

    result = []
    for i in range(int(round(360.0 / az_step))):
        az = round(i * az_step, 6)
        lons, lats, _ = geod.fwd(np.full_like(dists, lon),
                                 np.full_like(dists, lat),
                                 np.full_like(dists, az), dists)
        h = sample(lons, lats)
        angles = np.arctan2(h - h0 - curvature, dists)
        result.append((float(az), float(np.degrees(angles.max()))))
    return result


def horizon_profile(lat, lon, max_dist=50_000.0, az_step=1.0,
                    observer_height=0.0, base=AWS_BASE):
    dem, transform = load_dem(lat, lon, max_dist, base)
    return horizon_from_dem(dem, transform, lat, lon, max_dist, az_step,
                            observer_height=observer_height)


def to_pvgis_convention(profile):
    """0°=Nord (cw)  ->  0°=Süd, Ost negativ, West positiv (-180..180)."""
    out = []
    for az, h in profile:
        out.append((az - 180.0, h))
    return sorted(out)


# --------------------------------------------------------------------------
if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("lat", type=float)
    p.add_argument("lon", type=float)
    p.add_argument("--max-dist", type=float, default=50_000,
                   help="maximale Strahllänge in m (Standard 50000)")
    p.add_argument("--az-step", type=float, default=1.0,
                   help="Azimut-Schrittweite in Grad (Standard 1)")
    p.add_argument("--height", type=float, default=0.0,
                   help="Beobachterhöhe über DEM-Oberfläche in m")
    p.add_argument("--pvgis", action="store_true",
                   help="Azimut in PVGIS-Konvention (0=Süd, West positiv)")
    p.add_argument("--tile-base", default=AWS_BASE,
                   help="Basis-URL oder lokaler Ordner mit der GLO-30-Struktur "
                        "(z. B. für einen lokalen Kachel-Cache)")
    p.add_argument("--out", default="horizon.csv")
    a = p.parse_args()

    prof = horizon_profile(a.lat, a.lon, a.max_dist, a.az_step,
                           a.height, a.tile_base)
    if a.pvgis:
        prof = to_pvgis_convention(prof)

    with open(a.out, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["azimuth_deg", "horizon_elevation_deg"])
        w.writerows(prof)
    print(f"{len(prof)} Werte nach {a.out} geschrieben")