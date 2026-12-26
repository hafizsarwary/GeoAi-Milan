"""GeoAI Milan, step 1: explain height differences and write the final buildings.

Run in the same folder as step1_validate_against_dbt.py (uses dbt_un_vol):
    python step1_finalize_buildings.py
Creates height_report.txt, height_differences.csv and
buildings_final_3km.geojson. It never changes a height silently.
Data: Comune di Milano, DBT 2020. Licence of this script: MIT
"""
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

HERE = Path(__file__).resolve().parent
ELEVATED = {"02", "03", "04", "05", "09"}   # overhang, portico, passage ...


def main():
    mine = gpd.read_file(HERE / "buildings_central_3km.geojson").to_crs("EPSG:7791")
    raw = gpd.read_file(HERE / "dbt_un_vol" / "UN_VOL.shp",
                        bbox=tuple(mine.total_bounds))
    raw.columns = [c if c == "geometry" else c.upper() for c in raw.columns]
    need = {"UN_VOL_AV", "UN_VOL_QE", "UN_VOL_POR"} - set(raw.columns)
    if need:
        raise SystemExit(f"Missing {need}. Fields found: {list(raw.columns)}")
    raw = raw.to_crs("EPSG:7791").reset_index(drop=True)
    xyz, idx = shapely.get_coordinates(raw.geometry.values, include_z=True,
                                       return_index=True)
    raw["zmin"] = pd.Series(xyz[:, 2]).groupby(idx).min()
    raw["geometry"] = raw.geometry.force_2d()
    raw["raw_area"], raw["rid"] = raw.area, raw.index
    av = pd.to_numeric(raw.UN_VOL_AV, errors="coerce")
    raw["av"] = av
    raw["geo_h"] = pd.to_numeric(raw.UN_VOL_QE, errors="coerce") - raw.zmin
    raw["por"] = raw.UN_VOL_POR.astype(str).str.strip().str.zfill(2)

    # Pair on centre AND area, so rings and the volume inside them stay apart.
    a = mine[["vid", "area_m2", "height"]].set_geometry(mine.centroid.buffer(0.5))
    b = raw[["rid", "raw_area", "av", "geo_h", "por"]].set_geometry(raw.centroid)
    j = gpd.sjoin(a, b, predicate="intersects")
    j["da"] = (j.area_m2 - j.raw_area).abs()
    j["dg"] = (j.height - j.geo_h).abs().fillna(9999)
    j["da_step"] = (j.da / 0.2).round()
    j = j.sort_values(["vid", "da_step", "dg"]).drop_duplicates("vid")
    m = mine.merge(j[["vid", "rid", "da", "av", "geo_h", "por"]], on="vid", how="left")

    ok_geo = (m.height - m.geo_h).abs() <= 0.05
    ok_av = (m.height - m.av).abs() <= 1
    diff = m[~ok_av].copy()
    diff["reason"] = np.select(
        [diff.rid.isna(), diff.av.isna() | (diff.av <= 0),
         (diff.av - diff.top).abs() <= 1],
        ["no pair found", "UN_VOL_AV empty, zero or negative",
         "UN_VOL_AV measured from the ground"], "other disagreement")
    p = diff.representative_point().to_crs("EPSG:4326")
    diff["lat"], diff["lon"] = p.y.round(7), p.x.round(7)
    cols = ["vid", "por", "height", "av", "geo_h", "base", "top", "area_m2",
            "reason", "lat", "lon"]
    diff = diff.assign(d=(diff.height - diff.av).abs()).sort_values("d", ascending=False)
    diff[cols].round(3).to_csv(HERE / "height_differences.csv", index=False)

    # Volumes that stand on the ground start at 0. Only elevated types float.
    out = m.copy()
    up = out.por.isin(ELEVATED)
    lowered = int((~up & (out.base > 2)).sum())
    out["base"] = out.base.where(up, 0.0).round(2)
    out["top"] = (out.base + out.height).round(2)
    out["height_check"] = ~ok_av
    f = HERE / "buildings_final_3km.geojson"
    f.unlink(missing_ok=True)
    out[["vid", "por", "height", "base", "top", "area_m2", "height_check",
         "geometry"]].to_crs("EPSG:4326").to_file(f, driver="GeoJSON",
                                                  COORDINATE_PRECISION=7)

    tab = lambda s: s.value_counts().to_string() if len(s) else "none"
    text = "\n".join([
        "GeoAI Milan, step 1 height report", "",
        f"Volumes: {len(m)}",
        f"A. Extracted height = official roof elevation minus base: {int(ok_geo.sum())} of {len(m)}",
        f"B. Extracted height within 1 m of UN_VOL_AV: {int(ok_av.sum())} of {len(m)}",
        f"Roof minus base disagrees with UN_VOL_AV by over 1 m inside the city file: "
        f"{int(((m.geo_h - m.av).abs() > 1).sum())}",
        "", "Reasons for the differences in B:", tab(diff.reason),
        "", "Differences in B by type code:", tab(diff.por),
        "", "Ten largest differences:",
        diff[cols[:9]].head(10).round(2).to_string(index=False),
        "", f"Ground volumes moved down to 0 (they looked like they float): {lowered}",
        f"Elevated volumes kept above ground: {int((up & (out.base > 0)).sum())}"])
    (HERE / "height_report.txt").write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
