"""Generate horizon angles from Copernicus GLO-30 elevation data."""

import argparse
import csv
import math
import sys

import numpy as np
import rasterio
from pyproj import Geod
from rasterio.enums import Resampling
from rasterio.merge import merge
from scipy.ndimage import map_coordinates

R_EARTH = 6_371_000.0
K_REFRACTION = 0.13
M_PER_DEG = 111_320.0
GRID = 1.0 / 3600.0
AWS_BASE = "https://copernicus-dem-30m.s3.amazonaws.com"


def tile_path(base: str, lat_i: int, lon_i: int) -> str:
    """Return the GLO-30 tile URL for its southwest corner."""
    ns = "N" if lat_i >= 0 else "S"
    ew = "E" if lon_i >= 0 else "W"
    name = (
        f"Copernicus_DSM_COG_10_{ns}{abs(lat_i):02d}_00_"
        f"{ew}{abs(lon_i):03d}_00_DEM"
    )
    return f"{base.rstrip('/')}/{name}/{name}.tif"


def load_dem(
    lat: float,
    lon: float,
    max_dist: float,
    base: str = AWS_BASE,
) -> tuple[np.ndarray, rasterio.Affine]:
    """Read elevation tiles for a location and return the raster and transform."""
    dlat = max_dist / M_PER_DEG * 1.05
    dlon = dlat / max(math.cos(math.radians(lat)), 0.01)
    south, north = lat - dlat, lat + dlat
    west, east = lon - dlon, lon + dlon
    if west < -180 or east > 180 or south < -90 or north > 90:
        raise ValueError(
            "Area extends across the date line or a pole; this is unsupported."
        )

    env = rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
        AWS_NO_SIGN_REQUEST="YES",
    )
    datasets = []
    with env:
        try:
            for lat_i in range(math.floor(south), math.floor(north) + 1):
                for lon_i in range(math.floor(west), math.floor(east) + 1):
                    path = tile_path(base, lat_i, lon_i)
                    try:
                        datasets.append(rasterio.open(path))
                    except rasterio.errors.RasterioIOError as err:
                        print(
                            f"Warning: unreadable tile ({path}): {err}",
                            file=sys.stderr,
                        )
            if not datasets:
                raise RuntimeError(
                    "No DEM tiles could be read (network unavailable or location over sea)."
                )
            arr, transform = merge(
                datasets,
                bounds=(west, south, east, north),
                res=GRID,
                nodata=np.nan,
                dtype="float32",
                resampling=Resampling.bilinear,
            )
        finally:
            for dataset in datasets:
                dataset.close()

    dem = np.nan_to_num(arr[0], nan=0.0)
    return dem, transform


def horizon_from_dem(
    dem: np.ndarray,
    transform: rasterio.Affine,
    lat: float,
    lon: float,
    max_dist: float = 50_000.0,
    az_step: float = 1.0,
    dist_step: float = 30.0,
    observer_height: float = 0.0,
) -> list[tuple[float, float]]:
    """Trace rays and return (azimuth, horizon elevation) pairs in degrees."""
    geod = Geod(ellps="WGS84")
    inv = ~transform

    def sample(lons: np.ndarray, lats: np.ndarray) -> np.ndarray:
        cols, rows = inv * (np.asarray(lons), np.asarray(lats))
        return map_coordinates(
            dem,
            [rows - 0.5, cols - 0.5],
            order=1,
            mode="nearest",
        )

    h0 = float(sample(np.asarray([lon]), np.asarray([lat]))[0]) + observer_height
    dists = np.arange(dist_step, max_dist + dist_step, dist_step)
    curvature = dists**2 / (2 * R_EARTH) * (1 - K_REFRACTION)

    result = []
    for index in range(int(round(360.0 / az_step))):
        azimuth = round(index * az_step, 6)
        lons, lats, _ = geod.fwd(
            np.full_like(dists, lon),
            np.full_like(dists, lat),
            np.full_like(dists, azimuth),
            dists,
        )
        heights = sample(lons, lats)
        angles = np.arctan2(heights - h0 - curvature, dists)
        result.append((float(azimuth), float(np.degrees(angles.max()))))
    return result


def horizon_profile(
    lat: float,
    lon: float,
    max_dist: float = 50_000.0,
    az_step: float = 1.0,
    observer_height: float = 0.0,
    base: str = AWS_BASE,
) -> list[tuple[float, float]]:
    dem, transform = load_dem(lat, lon, max_dist, base)
    return horizon_from_dem(
        dem,
        transform,
        lat,
        lon,
        max_dist,
        az_step,
        observer_height=observer_height,
    )


def to_pvgis_convention(
    profile: list[tuple[float, float]],
) -> list[tuple[float, float]]:
    """Convert north-clockwise azimuth to PVGIS convention."""
    return sorted((azimuth - 180.0, height) for azimuth, height in profile)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lat", type=float)
    parser.add_argument("lon", type=float)
    parser.add_argument("--max-dist", type=float, default=50_000)
    parser.add_argument("--az-step", type=float, default=1.0)
    parser.add_argument("--height", type=float, default=0.0)
    parser.add_argument("--pvgis", action="store_true")
    parser.add_argument("--tile-base", default=AWS_BASE)
    parser.add_argument("--out", default="horizon.csv")
    args = parser.parse_args()

    profile = horizon_profile(
        args.lat,
        args.lon,
        args.max_dist,
        args.az_step,
        args.height,
        args.tile_base,
    )
    if args.pvgis:
        profile = to_pvgis_convention(profile)

    with open(args.out, "w", newline="") as output:
        writer = csv.writer(output)
        writer.writerow(["azimuth_deg", "horizon_elevation_deg"])
        writer.writerows(profile)
    print(f"Wrote {len(profile)} values to {args.out}")


if __name__ == "__main__":
    main()
