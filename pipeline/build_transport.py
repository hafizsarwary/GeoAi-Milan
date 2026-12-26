"""GeoAI Milano, step 8: pack a day of public transport for the map.

Run:   pip install pyproj numpy shapely
       python pipeline/build_transport.py path/to/Milano_After_Dark/data.json.gz
Source: AMAT / ATM timetable (GTFS) of the Comune di Milano, processed by the
        Milano After Dark project. Civil day: Wednesday 9 December 2026.
Writes data/transport.js. Licence of this script: MIT

Most route shapes in the source feed were damaged and repaired in Milano After
Dark. Compared with the city's buildings, the repaired shapes sit about 7 m too
far north and 2 to 3 m too far west, for trams, buses and night buses alike.
They are moved back here. Metro shapes were never damaged and stay as they are.
"""
import base64
import gzip
import json
import sys
from pathlib import Path

import numpy as np
from pyproj import Transformer
from shapely.geometry import LineString

SHIFT = np.array([2.5, -7.0])            # metres east, north
HALF = 2                                 # positions are stored in half metres
ROOT = Path(__file__).resolve().parent.parent


def main():
    src = json.loads(gzip.decompress(Path(sys.argv[1]).read_bytes()))
    zero = np.array(Transformer.from_crs(4326, 32632, always_xy=True).transform(9.19, 45.4642))
    utm = lambda a: np.asarray(a, float) * [1000, -1000]      # the source counts south as positive
    small = lambda a: np.round(np.asarray(a) * HALF).astype(int)
    delta = lambda a: np.diff(a, axis=0, prepend=np.zeros((1, 2), int)).ravel().tolist()

    paths = []
    for s in src["shapePaths"]:
        move = SHIFT if s["provenance"] == "recovered" else 0
        pts, at = [], [0]
        for coords, _ in s["segments"]:
            c = utm(coords) + move
            c = np.array(LineString(c).simplify(0.8).coords) if len(c) > 2 and np.ptp(c, 0).any() else c
            q = small(c).tolist()
            pts += q if not pts else q[1:]
            at.append(len(pts) - 1)
        paths.append([delta(np.array(pts)), np.diff(at).tolist()])

    stops, index, patterns = [], {}, []
    for (route, places), names in zip(src["patterns"], src["patternStopNames"]):
        ids = []
        for xy, name in zip(small(utm(places)).tolist(), names):
            key = (name, xy[0] // 4, xy[1] // 4)
            if key not in index:
                index[key] = len(stops)
                stops.append([*xy, name])
            ids.append(index[key])
        patterns.append([route, ids])

    profiles, trips = {}, []
    for pattern, _, _, _, _, times, path in src["trips"]:
        steps = tuple(np.diff(times).tolist())
        trips.append([times[0], pattern, path, profiles.setdefault(steps, len(profiles))])
    trips.sort()
    flat = np.array(trips)
    flat[:, 0] = np.diff(flat[:, 0], prepend=0)
    routes = [[r["name"], r["kind"], r["long"]] for r in src["routes"]]
    out = {"day": "2026-12-09", "zero": zero.round(3).tolist(), "routes": routes, "stops": stops, "patterns": patterns,
           "paths": paths, "profiles": [list(p) for p in profiles], "trips": flat.T.tolist()}
    raw = json.dumps(out, separators=(",", ":"), ensure_ascii=False).encode()
    text = base64.b64encode(gzip.compress(raw, 9, mtime=0)).decode()
    target = ROOT / "data" / "transport.js"
    target.write_text(f'window.TRANSPORT="{text}";\n', encoding="ascii")
    print(len(trips), "trips,", sum(t[2] < 0 for t in trips), "without a reliable route;", len(stops), "stops;", len(paths), "paths;", round(target.stat().st_size / 1e6, 2), "MB")


if __name__ == "__main__":
    main()
