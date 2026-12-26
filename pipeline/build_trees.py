"""GeoAI Milano: turn the city's list of trees into small map files.

Run:   python pipeline/build_trees.py path/to/ds2484_alberi_YYYYMMDD.csv
Source: https://dati.comune.milano.it/dataset/ds2484_infogeo_alberi_localizzazione
Writes data/trees/*.js, data/trees.js and pipeline/trees_report.txt.
Data: Comune di Milano, CC BY 4.0. Licence of this script: MIT
"""
import base64
import gzip
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
Z = 15
ROUND, WIDE, COLUMN, CONE, PALM, UMBRELLA = range(6)
GREEN, DARK, PURPLE, BLUE, YELLOW, SILVER = range(6)
NAMES = dict(p.split(":") for p in (
    "Acer:Maple,Platanus:Plane tree,Tilia:Lime tree,Celtis:Hackberry,Prunus:Cherry or plum,Quercus:Oak,Fraxinus:Ash,Ulmus:Elm,"
    "Populus:Poplar,Carpinus:Hornbeam,Liquidambar:Sweetgum,Robinia:Black locust,Styphnolobium:Pagoda tree,Aesculus:Horse chestnut,"
    "Cercis:Judas tree,Cedrus:Cedar,Calocedrus:Incense cedar,Morus:Mulberry,Pyrus:Pear,Magnolia:Magnolia,Liriodendron:Tulip tree,"
    "Pinus:Pine,Ginkgo:Ginkgo,Hibiscus:Hibiscus,Gleditsia:Honey locust,Juglans:Walnut,Malus:Apple,Salix:Willow,Ailanthus:Tree of heaven,"
    "Ligustrum:Privet,Lagerstroemia:Crape myrtle,Paulownia:Paulownia,Koelreuteria:Golden rain tree,Alnus:Alder,Catalpa:Catalpa,"
    "Fagus:Beech,Picea:Spruce,Taxus:Yew,Parrotia:Persian ironwood,Zelkova:Zelkova,Crataegus:Hawthorn,Corylus:Hazel,Pterocarya:Wingnut,"
    "Betula:Birch,Thuja:Thuja,Hesperocyparis:Cypress,Ficus:Fig,Ostrya:Hop hornbeam,Albizia:Silk tree,Chamaecyparis:False cypress,"
    "Eriobotrya:Loquat,Taxodium:Swamp cypress,Ilex:Holly,Diospyros:Persimmon,Cornus:Dogwood,Abies:Fir,Cupressus:Cypress,Laurus:Laurel,"
    "Olea:Olive,Metasequoia:Dawn redwood,Trachycarpus:Palm,Phoenix:Palm,Castanea:Chestnut,Sequoia:Sequoia,Sequoiadendron:Sequoia").split(","))
CONES = {"Cedrus", "Calocedrus", "Picea", "Abies", "Thuja", "Hesperocyparis", "Chamaecyparis", "× Hesperotropsis", "Taxodium", "Metasequoia",
         "Platycladus", "Cupressus", "Sequoia", "Sequoiadendron", "Pseudotsuga", "Tsuga", "Cryptomeria", "Araucaria", "Callitropsis", "Taxus"}
WIDES = {"Platanus", "Celtis", "Ulmus", "Styphnolobium", "Juglans", "Paulownia", "Catalpa", "Albizia", "Zelkova", "Ailanthus", "Pterocarya", "Salix"}


def look(genus, species, variety):
    """Shape and colour group of a kind of tree."""
    v = variety.lower()
    if any(k in v for k in ("italica", "pyramidalis", "fastigiata", "columnare", "amanogawa")) or (genus == "Cupressus" and species == "sempervirens"):
        shape = COLUMN
    elif genus == "Pinus":
        shape = UMBRELLA if species in ("pinea", "sylvestris") else CONE
    elif genus in ("Trachycarpus", "Phoenix", "Cycas", "Rhapis"):
        shape = PALM
    else:
        shape = CONE if genus in CONES else WIDE if genus in WIDES else ROUND
    if any(k in v for k in ("pissardii", "crimson", "purpurea", "royal red", "black", "schubert", "atropurpurea")):
        tint = PURPLE
    elif "glauca" in v:
        tint = BLUE
    elif any(k in v for k in ("sunburst", "frisia", "aureum")):
        tint = YELLOW
    elif genus == "Olea" or (genus in ("Populus", "Salix") and species == "alba") or (genus == "Tilia" and species == "tomentosa"):
        tint = SILVER
    else:
        tint = DARK if (genus in CONES and genus not in ("Taxodium", "Metasequoia")) or genus in ("Pinus", "Ilex", "Laurus") else GREEN
    return shape, tint


def main():
    d = pd.read_csv(sys.argv[1], low_memory=False)
    for c in ("genere", "specie", "varieta"):
        d[c] = d[c].fillna("").str.strip()
    # Impossible sizes are replaced by the middle value of similar trees, and marked.
    bad_h = ~((d.h_m >= 1) & (d.h_m <= 45))
    bad_d = ~((d.diam_chiom >= 0.3) & (d.diam_chiom <= 30)) | (~bad_h & (d.diam_chiom > 2.5 * d.h_m))
    trunk = pd.cut(d.diam_tronc.fillna(10), [-1, 7, 12, 20, 35, 60, 1e9], labels=False)
    for c, bad in (("h_m", bad_h), ("diam_chiom", bad_d)):
        good = d[c].where(~bad)
        d[c] = good.fillna(good.groupby([d.genere, trunk]).transform("median")).fillna(good.groupby(trunk).transform("median"))
    guess = bad_h | bad_d

    kinds = d[["genere", "specie", "varieta"]].drop_duplicates().reset_index(drop=True)
    table = []
    for g, s, v in kinds.itertuples(index=False):
        latin = " ".join(x for x in (g, "" if s == "spp" else s, v) if x) or "Species not recorded"
        table.append([latin, NAMES.get(g, "Tree"), *look(g, s, v)])
    d["kind"] = d.merge(kinds.reset_index(), how="left", on=["genere", "specie", "varieta"])["index"].values

    n = 2 ** Z
    x = (d.LONG_X_4326 + 180) / 360 * n
    y = (1 - np.arcsinh(np.tan(np.radians(d.LAT_Y_4326))) / np.pi) / 2 * n
    d["tx"], d["ty"] = np.floor(x).astype(int), np.floor(y).astype(int)
    d["px"], d["py"] = np.floor((x - d.tx) * 65536).astype(int), np.floor((y - d.ty) * 65536).astype(int)
    d["guess"], d["cell"] = guess, (d.py // 16384) * 4 + d.px // 16384

    shutil.rmtree(ROOT / "data" / "trees", ignore_errors=True)
    (ROOT / "data" / "trees").mkdir(parents=True)
    names, size = [], 0
    for (tx, ty), t in d.sort_values(["cell", "kind", "px"]).groupby(["tx", "ty"]):
        u16 = [t.px, t.py, (t.h_m * 100).round(), (t.diam_chiom * 100).round(), t.kind + 32768 * t.guess]
        raw = np.uint32(len(t)).tobytes() + t.obj_id.values.astype("<u4").tobytes() + b"".join(c.values.astype("<u2").tobytes() for c in u16)
        name = f"{Z}_{tx}_{ty}"
        text = f'treePack("{name}","{base64.b64encode(gzip.compress(raw, 9, mtime=0)).decode()}");\n'
        (ROOT / "data" / "trees" / f"{name}.js").write_text(text, encoding="ascii")
        names.append(name)
        size += len(text)
    meta = {"count": len(d), "date": "31 March 2026", "tiles": names, "kinds": table}
    (ROOT / "data" / "trees.js").write_text("window.TREES=" + json.dumps(meta, separators=(",", ":"), ensure_ascii=False) + ";\n", encoding="utf-8")

    same = ((d.h_m == 5) & (d.diam_tronc == 8) & (d.diam_chiom == 2)).sum()
    text = "\n".join([
        "GeoAI Milano tree report", "", f"Trees in the city list, all on the map: {len(d)}", f"Kinds: {len(table)}",
        f"Height missing or outside 1 to 45 m: {bad_h.sum()}", f"Crown missing, outside 0.3 to 30 m, or over 2.5 times the height: {bad_d.sum()}",
        f"Trees with an estimated size: {guess.sum()} ({100 * guess.mean():.1f}%)",
        f"Trees with the same recorded size, 5 m high with a 2 m crown: {same} ({100 * same / len(d):.0f}%)",
        f"Files: {len(names)}, {size / 1e6:.1f} MB", "", "Data: Comune di Milano, trees managed by the city, 31 March 2026"])
    (ROOT / "pipeline" / "trees_report.txt").write_text(text + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
