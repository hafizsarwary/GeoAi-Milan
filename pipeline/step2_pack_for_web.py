"""Pack buildings_final_3km.geojson into data/buildings.js for the web map.

Run:  python pipeline/step2_pack_for_web.py path/to/buildings_final_3km.geojson
Coordinates and heights are copied unchanged. Licence of this script: MIT
"""
import base64
import gzip
import json
import sys
from pathlib import Path

src = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
out = []
for f in src["features"]:
    p = f["properties"]
    out.append({"type": "Feature", "id": p["vid"], "geometry": f["geometry"],
                "properties": {"t": p["por"], "h": p["height"], "b": p["base"],
                               "top": p["top"], "a": p["area_m2"],
                               "c": int(p["height_check"])}})
raw = json.dumps({"type": "FeatureCollection", "features": out},
                 separators=(",", ":")).encode()
b64 = base64.b64encode(gzip.compress(raw, 9, mtime=0)).decode()
target = Path(__file__).resolve().parent.parent / "data" / "buildings.js"
target.write_text(f'window.DBT_GZIP="{b64}";\n', encoding="ascii")
print(len(out), "units,", round(target.stat().st_size / 1e6, 1), "MB")
