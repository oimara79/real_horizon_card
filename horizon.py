"""
Horizontprofil (Azimut, Höhenwinkel) für einen Standort aus Copernicus GLO-30,
OHNE rasterio/GDAL.

Die benötigten Kachelbereiche werden per HTTP-Range-Request direkt aus dem
öffentlichen AWS-Bucket "copernicus-dem-30m" gelesen (kein Account, kein
API-Key, kein Komplett-Download). Das GeoTIFF (COG) wird mit einem kleinen
eigenen Leser dekodiert (Deflate + Floating-Point-Predictor).

Azimut-Konvention der Ausgabe:
    Standard : 0° = Nord, 90° = Ost, 180° = Süd, 270° = West
    --pvgis  : 0° = Süd, +90° = West, -90° = Ost (wie PVGIS / pvlib)

Hinweis: GLO-30 ist ein Oberflächenmodell (DSM). Es enthält also auch
Bäume und Gebäude, soweit sie in den 30-m-Pixeln sichtbar sind.

Benötigt: numpy, scipy, pyproj
    pip install numpy scipy pyproj

Beispiel (Bad Reichenhall):
    python horizon.py 47.7231 12.8786 --max-dist 50000 --pvgis --out horizon.csv
"""
import argparse
import csv
import math
import struct
import sys
import time
import urllib.error
import urllib.request
import zlib
from dataclasses import dataclass

import numpy as np
from pyproj import Geod
from scipy.ndimage import map_coordinates

R_EARTH = 6_371_000.0       # mittlerer Erdradius [m]
K_REFRACTION = 0.13         # Standard-Refraktionskoeffizient
M_PER_DEG = 111_320.0       # Meter pro Breitengrad (Näherung)
AWS_BASE = "https://copernicus-dem-30m.s3.amazonaws.com"


# --------------------------------------------------------------------------
# Byte-Zugriff (HTTP-Range oder lokale Datei)
# --------------------------------------------------------------------------
class _Source:
    def __init__(self, path):
        self.path = path
        self.remote = path.startswith(("http://", "https://"))

    def read(self, offset, length):
        if not self.remote:
            with open(self.path, "rb") as f:   # FileNotFoundError, wenn fehlt
                f.seek(offset)
                return f.read(length)
        req = urllib.request.Request(
            self.path,
            headers={"Range": f"bytes={offset}-{offset + length - 1}"})
        last = None
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    return r.read()
            except urllib.error.HTTPError as e:
                if e.code in (403, 404):       # Kachel existiert nicht (Meer)
                    raise FileNotFoundError(self.path) from e
                last = e
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                last = e
            time.sleep(1 + attempt)
        raise RuntimeError(f"Download fehlgeschlagen: {self.path}: {last}")


# --------------------------------------------------------------------------
# Minimaler GeoTIFF-/COG-Leser (nur: klassisches TIFF, gekachelt, float32)
# --------------------------------------------------------------------------
class CogTile:
    _FMT = {3: ("H", 2), 4: ("I", 4), 12: ("d", 8)}

    def __init__(self, path):
        self.src = _Source(path)
        self._head = self.src.read(0, 65536)
        h = self._head
        if h[:2] == b"II":
            e = "<"
        elif h[:2] == b"MM":
            e = ">"
        else:
            raise ValueError(f"{path}: kein TIFF")
        self.e = e
        if struct.unpack(e + "H", h[2:4])[0] != 42:
            raise ValueError(f"{path}: BigTIFF wird nicht unterstützt")
        ifd = struct.unpack(e + "I", h[4:8])[0]
        n = struct.unpack(e + "H", self._get(ifd, 2))[0]
        raw = self._get(ifd + 2, 12 * n)
        t = {}
        for i in range(n):
            tag, typ, cnt = struct.unpack(e + "HHI", raw[12 * i:12 * i + 8])
            if typ in self._FMT:
                ch, size = self._FMT[typ]
                total = size * cnt
                valraw = raw[12 * i + 8:12 * i + 12]
                if total <= 4:
                    data = valraw[:total]
                else:
                    off = struct.unpack(e + "I", valraw)[0]
                    data = self._get(off, total)
                t[tag] = struct.unpack(f"{e}{cnt}{ch}", data)

        def need(tag, name):
            if tag not in t:
                raise ValueError(f"{path}: TIFF-Tag {name} fehlt")
            return t[tag]

        self.width = need(256, "ImageWidth")[0]
        self.height = need(257, "ImageLength")[0]
        self.tw = need(322, "TileWidth (Datei ist nicht gekachelt)")[0]
        self.th = need(323, "TileLength")[0]
        self.offsets = need(324, "TileOffsets")
        self.counts = need(325, "TileByteCounts")
        self.compression = t.get(259, (1,))[0]
        self.predictor = t.get(317, (1,))[0]
        if t.get(258, (32,))[0] != 32 or t.get(339, (1,))[0] != 3:
            raise ValueError(f"{path}: nur float32 wird unterstützt")
        if t.get(277, (1,))[0] != 1:
            raise ValueError(f"{path}: nur 1 Band wird unterstützt")
        if self.compression not in (1, 8, 32946):
            raise ValueError(f"{path}: Kompression {self.compression} wird "
                             "nicht unterstützt (nur keine/Deflate)")
        if self.predictor not in (1, 3):
            raise ValueError(f"{path}: Predictor {self.predictor} wird "
                             "nicht unterstützt (nur 1/3)")
        self.tiles_across = -(-self.width // self.tw)

        # Georeferenzierung: ModelPixelScale + ModelTiepoint
        sx, sy = need(33550, "ModelPixelScale")[:2]
        i, j, _, X, Y, _ = need(33922, "ModelTiepoint")[:6]
        x0 = X - i * sx
        y0 = Y + j * sy
        # GTRasterTypeGeoKey (1025): 1 = PixelIsArea, 2 = PixelIsPoint
        keys = t.get(34735)
        if keys:
            for k in range(keys[3]):
                key, _, _, val = keys[4 + 4 * k:8 + 4 * k]
                if key == 1025 and val == 2:   # Tiepoint = Pixelmitte
                    x0 -= sx / 2
                    y0 += sy / 2
        self.x0, self.y0, self.dx, self.dy = x0, y0, sx, sy

    def _get(self, off, n):
        if off + n <= len(self._head):
            return self._head[off:off + n]
        return self.src.read(off, n)

    def _decode_block(self, idx):
        data = self.src.read(self.offsets[idx], self.counts[idx])
        if self.compression in (8, 32946):
            data = zlib.decompress(data)
        th, tw = self.th, self.tw
        if self.predictor == 3:
            a = np.frombuffer(data, dtype=np.uint8).reshape(th, tw * 4)
            a = np.cumsum(a, axis=1, dtype=np.uint8)       # Differenzen auflösen
            a = a.reshape(th, 4, tw).swapaxes(1, 2)        # Byte-Ebenen -> Pixel
            return (np.ascontiguousarray(a).view(">f4")    # MSB-first
                    .reshape(th, tw).astype(np.float32))
        return (np.frombuffer(data, dtype=self.e + "f4")
                .reshape(th, tw).astype(np.float32))

    def read_window(self, c0, c1, r0, r1):
        """Pixelbereich [c0,c1) x [r0,r1). Gibt (array, row_offset, col_offset)
        zurück; das Array besteht aus ganzen Kacheln, beschnitten am Bildrand."""
        tw, th = self.tw, self.th
        tc0, tc1 = c0 // tw, (c1 - 1) // tw
        tr0, tr1 = r0 // th, (r1 - 1) // th
        out = np.empty(((tr1 - tr0 + 1) * th, (tc1 - tc0 + 1) * tw), np.float32)
        for tr in range(tr0, tr1 + 1):
            for tc in range(tc0, tc1 + 1):
                blk = self._decode_block(tr * self.tiles_across + tc)
                out[(tr - tr0) * th:(tr - tr0 + 1) * th,
                    (tc - tc0) * tw:(tc - tc0 + 1) * tw] = blk
        ro, co = tr0 * th, tc0 * tw
        out = out[:self.height - ro, :self.width - co]
        out[~np.isfinite(out) | (out < -9000)] = 0.0        # NoData -> 0 m
        return out, ro, co


# --------------------------------------------------------------------------
# DEM aus mehreren GLO-30-Kacheln
# --------------------------------------------------------------------------
@dataclass
class _Win:
    arr: np.ndarray
    r0: int
    c0: int
    x0: float
    y0: float
    dx: float
    dy: float


class Dem:
    def __init__(self, windows):
        self.windows = windows          # {(lat_i, lon_i): _Win}

    def sample(self, lons, lats):
        """Bilineare Höhe [m] an (lon, lat); ohne Kachel (Meer) -> 0 m."""
        lons = np.asarray(lons, dtype=float)
        lats = np.asarray(lats, dtype=float)
        out = np.zeros(lons.shape)
        li = np.floor(lats).astype(int)
        oi = np.floor(lons).astype(int)
        for (la, lo), w in self.windows.items():
            m = (li == la) & (oi == lo)
            if not m.any():
                continue
            cols = (lons[m] - w.x0) / w.dx - 0.5 - w.c0   # Pixelzentren bei +0.5
            rows = (w.y0 - lats[m]) / w.dy - 0.5 - w.r0
            out[m] = map_coordinates(w.arr, [rows, cols], order=1,
                                     mode="nearest")
        return out


def tile_path(base, lat_i, lon_i):
    """Pfad/URL der GLO-30-Kachel mit der südwestlichen Ecke (lat_i, lon_i)."""
    ns = "N" if lat_i >= 0 else "S"
    ew = "E" if lon_i >= 0 else "W"
    name = (f"Copernicus_DSM_COG_10_{ns}{abs(lat_i):02d}_00_"
            f"{ew}{abs(lon_i):03d}_00_DEM")
    return f"{base.rstrip('/')}/{name}/{name}.tif"


def load_dem(lat, lon, max_dist, base=AWS_BASE):
    dlat = max_dist / M_PER_DEG * 1.05
    dlon = dlat / max(math.cos(math.radians(lat)), 0.01)
    south, north = lat - dlat, lat + dlat
    west, east = lon - dlon, lon + dlon
    if west < -180 or east > 180 or south < -90 or north > 90:
        raise ValueError("Ausschnitt reicht über Datumsgrenze bzw. Pol hinaus; "
                         "das wird von diesem Skript nicht unterstützt.")

    windows = {}
    for lat_i in range(math.floor(south), math.floor(north) + 1):
        for lon_i in range(math.floor(west), math.floor(east) + 1):
            path = tile_path(base, lat_i, lon_i)
            try:
                cog = CogTile(path)
            except FileNotFoundError:
                print(f"Hinweis: Kachel fehlt (Meer?): {path}", file=sys.stderr)
                continue
            c0 = max(0, math.floor((west - cog.x0) / cog.dx) - 1)
            c1 = min(cog.width, math.ceil((east - cog.x0) / cog.dx) + 1)
            r0 = max(0, math.floor((cog.y0 - north) / cog.dy) - 1)
            r1 = min(cog.height, math.ceil((cog.y0 - south) / cog.dy) + 1)
            if c1 <= c0 or r1 <= r0:
                continue
            arr, ro, co = cog.read_window(c0, c1, r0, r1)
            windows[(lat_i, lon_i)] = _Win(arr, ro, co, cog.x0, cog.y0,
                                           cog.dx, cog.dy)
    if not windows:
        raise RuntimeError("Keine einzige DEM-Kachel konnte gelesen werden "
                           "(Netzwerk? Koordinaten über Meer?).")
    return Dem(windows)


# --------------------------------------------------------------------------
# Horizont berechnen
# --------------------------------------------------------------------------
def horizon_from_dem(dem, lat, lon, max_dist=50_000.0, az_step=1.0,
                     dist_step=30.0, observer_height=0.0):
    """Strahlverfolgung. Gibt Liste (azimut_deg [0=N, cw], horizont_deg) zurück."""
    geod = Geod(ellps="WGS84")
    h0 = float(dem.sample([lon], [lat])[0]) + observer_height
    dists = np.arange(dist_step, max_dist + dist_step, dist_step)
    curvature = dists**2 / (2 * R_EARTH) * (1 - K_REFRACTION)

    result = []
    for i in range(int(round(360.0 / az_step))):
        az = round(i * az_step, 6)
        lons, lats, _ = geod.fwd(np.full_like(dists, lon),
                                 np.full_like(dists, lat),
                                 np.full_like(dists, az), dists)
        h = dem.sample(lons, lats)
        angles = np.arctan2(h - h0 - curvature, dists)
        result.append((float(az), float(np.degrees(angles.max()))))
    return result


def horizon_profile(lat, lon, max_dist=50_000.0, az_step=1.0,
                    observer_height=0.0, base=AWS_BASE):
    dem = load_dem(lat, lon, max_dist, base)
    return horizon_from_dem(dem, lat, lon, max_dist, az_step,
                            observer_height=observer_height)


def to_pvgis_convention(profile):
    """0°=Nord (cw)  ->  0°=Süd, Ost negativ, West positiv (-180..170)."""
    return sorted((az - 180.0, h) for az, h in profile)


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
