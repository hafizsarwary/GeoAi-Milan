"""GeoAI Milano, step 9: how built-up, tall and connected is a typical place?

Run:   python pipeline/city_scale.py path/to/UN_VOL.shp
Measures the surroundings of 5,000 random buildings, in the same way as
around.js, and writes data/scale.js. Licence of this script: MIT
"""
import base64
import gzip
import json
import re
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely
from scipy.spatial import cKDTree

import build_city

ROOT = Path(__file__).resolve().parent.parent


def main():
    r, _ = build_city.heights(gpd.read_file(sys.argv[1]).to_crs(build_city.METRIC))
    r = r[r["drop"] == ""]
    area, top = r.area.values, (r.b + r.h).values
    c = shapely.get_coordinates(shapely.centroid(r.geometry.values))
    tree, big = cKDTree(c), np.where(area > 50)[0]
    pick = np.random.default_rng(1).choice(big, 5000, replace=False)
    cover, height = [], []
    for near in tree.query_ball_point(c[pick], 250):
        a, t = area[near], top[near]
        cover.append(100 * a.sum() / (np.pi * 250 ** 2))
        o = np.argsort(t)
        height.append(t[o][np.searchsorted(np.cumsum(a[o]), a.sum() / 2)])

    text = re.search('"(.+)"', (ROOT / "data" / "transport.js").read_text()).group(1)
    d = json.loads(gzip.decompress(base64.b64decode(text)))
    stops = np.array([s[:2] for s in d["stops"]]) / 2 + d["zero"]
    start, pattern, _, profile = (np.array(x) for x in d["trips"])
    start = np.cumsum(start)
    leaves = [set() for _ in stops]        # trips that leave each stop from 8 to 9
    for i in range(len(start)):
        t = start[i] + np.concatenate([[0], np.cumsum(d["profiles"][profile[i]])])
        ids = d["patterns"][pattern[i]][1]
        for k in range(len(ids) - 1):
            if 28800 <= t[2 * k + 1] < 32400:
                leaves[ids[k]].add(i)
    near = cKDTree(stops).query_ball_point(c[pick], 500)
    trips = [len(set().union(*(leaves[s] for s in n))) if n else 0 for n in near]

    q = lambda v: [round(float(x), 1) for x in np.percentile(v, range(0, 101, 5))]
    out = {"cover": q(cover), "height": q(height), "trips": q(trips)}
    (ROOT / "data" / "scale.js").write_text("window.CITY_SCALE=" + json.dumps(out, separators=(",", ":")) + ";\n")
    print(json.dumps(out))


if __name__ == "__main__":
    main()
