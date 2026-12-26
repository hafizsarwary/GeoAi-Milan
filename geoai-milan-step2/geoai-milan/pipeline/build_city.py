"""GeoAI Milano: turn the official DBT 2020 layer UN_VOL into 3D web map tiles.

Run:   pip install geopandas tippecanoe
       python pipeline/build_city.py path/to/UN_VOL.shp
Source: https://dati.comune.milano.it/dataset/6c60b571-5143-4a1b-a125-23b062da474a
Writes data/*.js, data/coverage.js and pipeline/city_report.txt.
Data: Comune di Milano, DBT 2020. Licence of this script: MIT
"""
import base64
import gzip
import json
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from shapely import STRtree
from shapely.geometry import MultiPolygon, Polygon, mapping

ROOT = Path(__file__).resolve().parent.parent
METRIC = "EPSG:7791"


def heights(r):
    """Height, base and uncertainty of every unit, in metres above local ground."""
    xyz, i = shapely.get_coordinates(r.geometry.values, include_z=True, return_index=True)
    r["z0"] = pd.Series(xyz[:, 2]).groupby(i).min()
    r["geometry"] = shapely.force_2d(r.geometry.values)
    r["id"] = r.CLASSID.str.extract(r"_(\d+)$")[0].astype(int)
    r["t"], av, full = r.UN_VOL_POR, r.UN_VOL_AV, r.UN_VOL_QE - r.z0

    # Local ground: median base of ground units (type 01) within 10 m, or nearest.
    g, up = r[r.t == "01"], r[r.t != "01"]
    tree = STRtree(g.geometry.values)
    a, b = tree.query(up.geometry.values, predicate="dwithin", distance=10)
    ground = pd.Series(g.z0.values[b]).groupby(up.index[a]).median()
    miss = up.index.difference(ground.index)
    near = pd.Series(g.z0.values[tree.nearest(r.geometry[miss].values)], index=miss)
    ground = pd.concat([ground, near])

    r["h"], bottom = full, r.z0.copy()
    # Porticoes: the base line lies on the ground, and UN_VOL_AV is the height of
    # the part above the opening. So the volume starts at roof minus UN_VOL_AV.
    raised = r.t.isin(["03", "04"]) & ((r.z0 - ground) < 1) & (av > 0.3) & (full - av > 1)
    r.loc[raised, "h"] = av[raised]
    bottom[raised] = r.UN_VOL_QE[raised] - av[raised]
    r["b"] = 0.0
    r.loc[up.index, "b"] = (bottom - ground).reindex(up.index).clip(lower=0)
    r["c"] = ((r.h - av).abs() > 1).astype(int)
    r["portico"] = raised
    r["drop"] = np.select([r.t == "08", r.h <= 0], ["underground", "no height"], "")
    return r, len(miss)


def coverage(r):
    """Outline of the surveyed area, used to hide OpenStreetMap buildings inside."""
    u = shapely.union_all(shapely.buffer(shapely.envelope(r.geometry.values), 160, quad_segs=2))
    u = u.buffer(-140).simplify(30)
    parts = [Polygon(p.exterior) for p in getattr(u, "geoms", [u]) if p.area > 40000]
    return gpd.GeoSeries([MultiPolygon(parts)], crs=METRIC).to_crs("EPSG:4326").iloc[0]


def write_js(name, tiles):
    """Pack tiles as: JSON index, newline, tile bytes. Gzip, then base64."""
    index, body, pos = {}, [], 0
    for key, data in sorted(tiles.items()):
        index[key] = [pos, len(data)]
        body.append(data)
        pos += len(data)
    raw = json.dumps(index, separators=(",", ":")).encode() + b"\n" + b"".join(body)
    text = base64.b64encode(gzip.compress(raw, 9, mtime=0)).decode()
    (ROOT / "data" / f"{name}.js").write_text(f'dbtPack("{name}","{text}");\n', encoding="ascii")


def main():
    r = gpd.read_file(sys.argv[1]).to_crs(METRIC)
    n = len(r)
    r, far = heights(r)
    dropped = r[r["drop"] != ""]
    out = r[r["drop"] == ""].copy()
    out["a"] = out.area.round(1)
    out["h"], out["b"] = out.h.round(2), out.b.round(2)
    out["top"] = (out.b + out.h).round(2)

    shutil.rmtree(ROOT / "data", ignore_errors=True)
    (ROOT / "data").mkdir()
    cover = coverage(out)
    w = out.to_crs("EPSG:4326")
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = Path(tmp) / "u.geojsonl", Path(tmp) / "t"
        with open(src, "w") as f:
            for g, i, t, h, b, top, a, c in zip(w.geometry, w.id, w.t, w.h, w.b, w.top, w.a, w.c):
                # Small parts are left out of the far-away views only.
                z = 11 if a >= 500 or top >= 50 else 12 if a >= 180 or top >= 35 else 13 if a >= 20 else 14
                f.write(json.dumps({"type": "Feature", "id": i, "tippecanoe": {"minzoom": z},
                                    "properties": {"t": t, "h": h, "b": b, "top": top, "a": a, "c": c},
                                    "geometry": mapping(g)}) + "\n")
        subprocess.run(["tippecanoe", "-q", "-e", str(dst), "-l", "dbt", "-Z11", "-z15",
                        "--full-detail=13", "--low-detail=12", "-pf", "-pk", "-pC", "-pt",
                        "--simplify-only-low-zooms", str(src)], check=True)
        packs = defaultdict(dict)
        for p in dst.glob("*/*/*.pbf"):
            z, x, y = int(p.parts[-3]), int(p.parts[-2]), int(p.stem)
            name = "overview" if z < 13 else f"{x >> (z - 13)}_{y >> (z - 13)}"
            packs[name][f"{z}/{x}/{y}"] = p.read_bytes()
    for name, tiles in packs.items():
        write_js(name, tiles)
    outline = [[[round(x, 6), round(y, 6)] for x, y in p.exterior.coords] for p in cover.geoms]
    meta = {"units": len(out), "uncertain": int(out.c.sum()), "packs": sorted(packs),
            "bounds": [round(v, 5) for v in w.total_bounds],
            "area": {"type": "MultiPolygon", "coordinates": [[c] for c in outline]}}
    (ROOT / "data" / "coverage.js").write_text(
        "window.DBT_META=" + json.dumps(meta, separators=(",", ":")) + ";\n", encoding="ascii")

    size = sum(p.stat().st_size for p in (ROOT / "data").iterdir()) / 1e6
    agree = int((out.c == 0).sum())
    text = "\n".join([
        "GeoAI Milano city report", "",
        f"Units in the city layer: {n}",
        f"Units on the map: {len(out)}",
        f"Left out, underground: {(dropped['drop'] == 'underground').sum()}",
        f"Left out, roof not above base (no height): {(dropped['drop'] == 'no height').sum()}",
        f"Height within 1 m of UN_VOL_AV: {agree} ({100 * agree / len(out):.2f}%)",
        f"  of these, porticoes that take their height from UN_VOL_AV: {int(out.portico.sum())}",
        f"Marked uncertain: {int(out.c.sum())}  by type: {out[out.c == 1].t.value_counts().to_dict()}",
        f"Portico openings recovered: {int(out.portico.sum())}, median opening {out[out.portico].b.median():.1f} m",
        f"Ground taken from the nearest unit further than 10 m away: {far}",
        f"Height median / max: {out.h.median():.1f} / {out.h.max():.1f} m",
        f"Files: {len(packs) + 1}, {size:.1f} MB; coverage outline points: {sum(map(len, outline))}",
        "", "Data: Comune di Milano, DBT 2020"])
    (ROOT / "pipeline" / "city_report.txt").write_text(text + "\n", encoding="utf-8")
    print(text)
    return out


if __name__ == "__main__":
    main()
