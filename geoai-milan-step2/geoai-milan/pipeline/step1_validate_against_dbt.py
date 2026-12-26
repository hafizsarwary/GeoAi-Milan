"""GeoAI Milan, step 1: compare the extracted volumes with the official DBT layer.

Fetches only the UN_VOL files (roughly 30 MB) from inside the city's 600 MB ZIP.
Run:    pip install geopandas
        python step1_validate_against_dbt.py
Option: add the path or address of the ZIP if you have another copy.
Keep buildings_central_3km.geojson and height_validation_sample.csv beside it.
Creates validation_report.txt and fills official_UN_VOL_AV in the sample.
Data: Comune di Milano, DBT 2020. Licence of this script: MIT
"""
import hashlib
import io
import sys
import urllib.request
import zipfile
from pathlib import Path

import geopandas as gpd
import pandas as pd

URL = ("https://gisportal.comune.milano.it/download/area_download/"
       "SIT/DBT2020/DBT_2020.zip")
HERE = Path(__file__).resolve().parent
RAW = HERE / "dbt_un_vol"
SHA = {  # from building_audit.json
    ".shp": "5a5e8dace9195e38dbfae5b4c73d600fe1fdb1a63849ef03439c8a25f7c63735",
    ".shx": "010ba14cc7a98fe94055df306383ffc32b7f0195d1780003fb941fba93d4b061",
    ".dbf": "35014d3bea5f95e581954bb4f5c2a89dbdb0902ebb786a385aa9d93a3ed691b5",
    ".prj": "d8921ab0e084a3678495d202bfac6ad8f60342da1043577eee27c0fbfffa3886"}


class Remote(io.RawIOBase):
    """Read parts of a file on a web server."""
    def __init__(self, url):
        self.url, self.pos = url, 0
        r = self.ask(0, 0)
        self.size = int(r.headers["Content-Range"].split("/")[1])

    def ask(self, a, b):
        r = urllib.request.urlopen(urllib.request.Request(
            self.url, headers={"Range": f"bytes={a}-{b}"}), timeout=120)
        if r.status != 206:
            sys.exit("The server does not allow partial downloads. Download the "
                     "ZIP in your browser and add its path to the command.")
        return r

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, n, how=0):
        self.pos = n + (0, self.pos, self.size)[how]
        return self.pos

    def readinto(self, buf):
        if self.pos >= self.size or not len(buf):
            return 0
        d = self.ask(self.pos, min(self.pos + len(buf), self.size) - 1).read()
        buf[:len(d)] = d
        self.pos += len(d)
        return len(d)


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else URL
    if not (RAW / "UN_VOL.dbf").exists():
        print("Fetching UN_VOL ...")
        f = (io.BufferedReader(Remote(src), 4 << 20) if src.startswith("http")
             else open(src, "rb"))
        with zipfile.ZipFile(f) as z:
            want = {Path(n).suffix.lower(): n for n in z.namelist()
                    if Path(n).stem.upper() in ("UN_VOL", "A020101")}
            if not {".shp", ".shx", ".dbf", ".prj"} <= set(want):
                print(*z.namelist()[:150], sep="\n")
                sys.exit("UN_VOL was not found. Send this list to Claude.")
            RAW.mkdir(exist_ok=True)
            for ext in (".shp", ".shx", ".prj", ".dbf"):
                data = z.read(want[ext])
                (RAW / f"UN_VOL{ext}").write_bytes(data)
    same = {e: hashlib.sha256((RAW / f"UN_VOL{e}").read_bytes()).hexdigest() == h
            for e, h in SHA.items()}

    mine = gpd.read_file(HERE / "buildings_central_3km.geojson").to_crs("EPSG:7791")
    raw = gpd.read_file(RAW / "UN_VOL.shp", bbox=tuple(mine.total_bounds))
    raw.columns = [c if c == "geometry" else c.upper() for c in raw.columns]
    raw = raw.to_crs("EPSG:7791")
    raw["geometry"] = raw.geometry.force_2d()
    raw["area_raw"] = raw.area
    keep = [c for c in ("UN_VOL_AV", "UN_VOL_POR", "area_raw") if c in raw]
    raw["cen"] = raw.centroid
    a = mine.set_geometry(mine.centroid)
    j = gpd.sjoin_nearest(a, raw.set_geometry("cen")[keep + ["cen"]],
                          max_distance=5, distance_col="shift_m")
    # Several volumes can be close together: keep the one with the same area.
    j["darea"] = (j.area_m2 - j.area_raw).abs()
    j = j.sort_values(["vid", "darea"]).drop_duplicates("vid")
    j["dh"] = (j.height - pd.to_numeric(j["UN_VOL_AV"], errors="coerce")).abs()

    sample = pd.read_csv(HERE / "height_validation_sample.csv")
    m = sample[["vid"]].merge(j[["vid", "UN_VOL_AV", "dh", "shift_m"]], how="left")
    sample["official_UN_VOL_AV"] = m["UN_VOL_AV"]
    sample["height_difference_m"] = m["dh"].round(3)
    sample["position_difference_m"] = m["shift_m"].round(3)
    sample.to_csv(HERE / "height_validation_sample.csv", index=False)
    good = int(((m.dh <= 1) & (m.shift_m <= 1)).sum())
    n = len(mine)
    lines = ["GeoAI Milan, step 1 validation against the official DBT 2020 layer", "",
             "Same source files as Milano After Dark (SHA-256): "
             + ", ".join(f"{e} {'yes' if v else 'NO'}" for e, v in same.items()),
             f"Volumes matched within 5 m: {len(j)} of {n}",
             f"Position within 1 m: {int((j.shift_m <= 1).sum())} of {n}",
             f"Height within 1 m of UN_VOL_AV: {int((j.dh <= 1).sum())} of {n}",
             f"Median position / height difference: {j.shift_m.median():.3f} / {j.dh.median():.3f} m",
             f"Largest position / height difference: {j.shift_m.max():.3f} / {j.dh.max():.3f} m",
             f"Sample: {good} of {len(sample)} within 1 m",
             f"STEP 1 TEST: {'PASS' if good == len(sample) else 'FAIL'}"]
    if "UN_VOL_POR" in j:
        lines += ["", "Type codes of volumes starting more than 2 m above ground:",
                  j[j.base_check].UN_VOL_POR.value_counts().to_string()]
    text = "\n".join(lines)
    (HERE / "validation_report.txt").write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
