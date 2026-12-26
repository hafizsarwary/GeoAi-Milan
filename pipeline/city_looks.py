"""GeoAI Milano, step 10: give every building a likely look.

Run:   python pipeline/city_looks.py path/to/UN_VOL.shp
The survey has shapes and heights, but no colours or uses. Each building (all
units with the same CEDIUV code) gets a type, guessed from its size, height and
distance from the Duomo, and a colour, picked at random but always the same.
Writes data/looks.js: one byte per unit id, type * 32 + colour.
Licence of this script: MIT
"""
import base64
import gzip
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely
from pyproj import Transformer

import build_city

ROOT = Path(__file__).resolve().parent.parent
OLD, MODERN, GLASS, INDUSTRY, SHED, SHOP, STONE = range(7)
NAMES = ["old plaster", "modern flats", "glass offices", "industrial", "shed or garage", "low shop", "stone landmark"]
# Well-known buildings that the rules below would get wrong: longitude, latitude, type.
KNOWN = [(9.19175, 45.46415, STONE), (9.1794, 45.4705, STONE), (9.19075, 45.46003, MODERN), (9.2041, 45.4862, STONE),
         (9.1895, 45.4675, STONE), (9.1900, 45.4657, STONE), (9.1912, 45.4632, STONE), (9.1758, 45.4624, STONE),
         (9.1711, 45.4660, STONE), (9.1819, 45.4582, STONE), (9.1810, 45.4539, STONE), (9.1724, 45.4757, STONE)]


def main():
    r, _ = build_city.heights(gpd.read_file(sys.argv[1]).to_crs(build_city.METRIC))
    r = r[r["drop"] == ""].copy()
    r["area"], r["top"] = r.area, r.b + r.h
    r["vol"] = r.area * r.top
    c = shapely.get_coordinates(shapely.centroid(r.geometry.values))
    r["x"], r["y"] = c[:, 0], c[:, 1]
    g = r.groupby("CEDIUV")
    b = g.agg(area=("area", "sum"), vol=("vol", "sum"), x=("x", "mean"), y=("y", "mean"), high=("top", "max"))
    b["top"] = b.vol / b.area
    to = Transformer.from_crs("EPSG:4326", build_city.METRIC, always_xy=True).transform
    dx, dy = to(9.1919, 45.4641)
    far = np.hypot(b.x - dx, b.y - dy) / 1000
    dice, tint = np.random.default_rng(10).random((2, len(b)))
    old = dice < np.select([far < 1.6, far < 3, far < 5], [0.85, 0.65, 0.4], 0.22)
    b["type"] = np.select(
        [(b.area < 70) & (b.top < 6.5), (b.area > 900) & (b.top < 13) & (far > 1.6), (b.top < 7) & (b.area >= 70),
         (b.top > 42) | ((b.top > 26) & (b.area > 1500) & (dice > 0.6) & (far > 1)), old & (b.top < 30)],
        [SHED, INDUSTRY, SHOP, GLASS, OLD], MODERN)
    tree = shapely.STRtree(r.geometry.values)
    for lon, lat, kind in KNOWN:
        i = tree.nearest(shapely.Point(*to(lon, lat)))
        code = r.CEDIUV.iloc[i]
        b.loc[code, "type"] = kind
        print(f"{lon} {lat}: {NAMES[kind]}, {b.area[code]:.0f} m2, up to {b.high[code]:.0f} m")
    look = b.type * 32 + (tint * 32).astype(int)
    out = np.zeros(int(r.id.max()) + 1, np.uint8)
    out[r.id.values] = look.reindex(r.CEDIUV).values
    text = base64.b64encode(gzip.compress(out.tobytes(), 9, mtime=0)).decode()
    (ROOT / "data" / "looks.js").write_text(f'window.CITY_LOOKS="{text}";\n', encoding="ascii")
    print(len(b), "buildings;", {NAMES[k]: int(v) for k, v in b.type.value_counts().items()}, len(text) // 1000, "kB")


if __name__ == "__main__":
    main()
