"""GeoAI Milan, step 1: recover DBT 2020 building volumes from Milano After Dark.

Run:  pip install geopandas
      python step1_extract_from_after_dark.py Milano_After_Dark_v0.8.html
Creates buildings_central_3km.geojson, buildings_pilot.geojson,
height_validation_sample.csv and data_report.txt next to this script.
Data: Comune di Milano, DBT 2020. Licence of this script: MIT
"""
import base64
import gzip
import json
import struct
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from scipy.spatial import cKDTree
from shapely.geometry import Point, Polygon, box
from shapely.geometry.polygon import orient

HERE = Path(__file__).resolve().parent
ORIGIN = (9.19, 45.4642)      # local zero point, from the project README
LOCAL, METRIC = "EPSG:32632", "EPSG:7791"
PILOT_M = 1000                # pilot square centred on the origin (Duomo)
EXPECTED = {"units": 35349, "holes": 1194, "tiles": 16}   # building_audit.json


def block(html, name):
    a = html.index(name + "='") + len(name) + 2
    return gzip.decompress(base64.b64decode(html[a:html.index("'", a)]))


def main():
    html = Path(sys.argv[1]).read_text(encoding="utf-8")
    units = json.loads(block(html, "FALLBACK_GZIP"))
    mesh, tiles, verts, o = block(html, "MESH_GZIP"), 0, [], 0
    while o < len(mesh):
        nv, ni = struct.unpack_from("<II", mesh, o)
        verts.append(np.frombuffer(mesh, "<f4", nv * 3, o + 8).reshape(-1, 3))
        o += 8 + nv * 12 + ni * 4
        tiles += 1
    verts = np.vstack(verts)

    # Polygons and WebGL mesh were stored separately: they must agree.
    pts = np.array([q for u in units for r in u[3] for p in r
                    for q in ((p[0], p[1], p[2]), (p[0], p[1], u[2]))])
    gap = max(cKDTree(verts).query(pts)[0].max(), cKDTree(pts).query(verts)[0].max())

    o0 = gpd.GeoSeries([Point(ORIGIN)], crs="EPSG:4326").to_crs(LOCAL).iloc[0]
    # The file stores Y growing to the SOUTH, so north = -Y.
    ring = lambda r: [(o0.x + p[0], o0.y - p[1]) for p in r]
    rows = []
    for n, (_, _, top, rings) in enumerate(units, 1):
        z = [p[2] for r in rings for p in r]
        rows.append((n, round(top - min(z), 2), round(min(z), 2), round(top, 2),
                     orient(Polygon(ring(rings[0]), [ring(r) for r in rings[1:]]))))
    g = gpd.GeoDataFrame(rows, columns=["vid", "height", "base", "top", "geometry"],
                         geometry="geometry", crs=LOCAL)
    invalid = int((~g.is_valid).sum())
    g["area_m2"] = g.area.round(1)
    g["base_check"] = g.base > 2      # starts above ground: see the report
    half = PILOT_M / 2
    pilot = g[g.intersects(box(o0.x - half, o0.y - half, o0.x + half, o0.y + half))]

    for name, part in (("buildings_central_3km", g), ("buildings_pilot", pilot)):
        f = HERE / f"{name}.geojson"
        f.unlink(missing_ok=True)
        part.to_crs("EPSG:4326").to_file(f, driver="GeoJSON", COORDINATE_PRECISION=7)
    back = gpd.read_file(HERE / "buildings_central_3km.geojson").to_crs(LOCAL)
    shift = back.centroid.distance(g.centroid).max()

    # 19 volumes spread over the height range, plus the tallest (Torre Velasca).
    big = pilot[pilot.area_m2 > 50]
    bins = pd.qcut(big.height, 19, labels=False, duplicates="drop")
    s = big.groupby(bins).sample(1, random_state=1)
    s = pd.concat([pilot.nlargest(1, "height"), s]).drop_duplicates("vid")
    p = s.representative_point()
    ll, m = p.to_crs("EPSG:4326"), p.to_crs(METRIC)
    pd.DataFrame({"vid": s.vid, "lat": ll.y.round(7), "lon": ll.x.round(7),
                  "x_7791": m.x.round(2), "y_7791": m.y.round(2),
                  "height_m": s.height, "base_m": s.base, "top_m": s.top,
                  "area_m2": s.area_m2, "official_UN_VOL_AV": "",
                  }).to_csv(HERE / "height_validation_sample.csv", index=False)

    holes = sum(len(u[3]) - 1 for u in units)
    ok = {"units": len(units), "holes": holes, "tiles": tiles} == EXPECTED
    text = "\n".join([
        "GeoAI Milan, step 1 data report (extracted from Milano After Dark v0.8)", "",
        f"Volumes / holes / mesh tiles: {len(units)} / {holes} / {tiles}",
        f"Matches building_audit.json: {'PASS' if ok else 'FAIL'}",
        f"Largest difference, polygons vs 3D mesh: {gap:.4f} m",
        f"Invalid shapes: {invalid}",
        f"Largest position change after export: {shift:.4f} m",
        f"Volumes touching the 1 km2 pilot: {len(pilot)}",
        f"Height min / median / max: {g.height.min()} / {g.height.median():.1f} / {g.height.max()} m",
        f"Lower than 2 m: {int((g.height < 2).sum())}",
        f"Starting more than 2 m above ground (base_check): {int(g.base_check.sum())}", "",
        "height = roof minus the volume's own lowest base point.",
        "top, base = measured from the lowest ground level of the parent building.",
        "base_check mixes real overhangs with sloping or stepped ground. The type",
        "code that separates them (UN_VOL_POR) is not in the HTML file.",
        "Not proven here: agreement with the original UN_VOL layer.", "",
        "Data: Comune di Milano, DBT 2020"])
    (HERE / "data_report.txt").write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
