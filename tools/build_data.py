"""Build the reference data used by the GHESI Lookup web page.

Inputs (from the GHESI project folder, used as supplied):
  Excel Files for Data Download/GHESI_(*).xlsx  GHESI statistics, group IDs and group names (reference)
  Data/Dashboard_*_Selector.xlsx                names of groups with no study households (not listed in the
                                                Data Download files) and DC codes
  Shapefiles/SU_21C.shp, Shapefiles/DCD_21C.shp   boundaries (HK1980 Grid); the four group shapefiles are read only to link IDs

Outputs (docs/data):
  units.json          statistics for every SSUG, LSUG, STPUG, LTPUG and DC, keyed by the Data Download ID
  su_geom_<n>.json, dc_geom_<n>.json   boundaries (split into files under 8 MB)
  manifest.json       list of boundary files per level
  (boundaries with original vertices (coordinates rounded to 0.0001 m, as in the shapefiles, no simplification)

Some "(A)" groups carry a different ID in the shapefiles from the Data Download files, with the same parts
listed in a different order (e.g. shapefile 11325S(A) "[113/25] & [113/24]" = 11324S(A) "[113/24] & [113/25]").
Such polygons are linked to the Data Download ID by matching the set of parts; the polygons are unchanged.

The lookup table (docs/data/lookup_table.xlsx) is not built here; the web page reads it to turn a Subunit into SSUG, LSUG, STPUG and LTPUG.

Usage: python tools/build_data.py --src <project folder> --out docs/data
"""
import argparse
import json
import math
from pathlib import Path

import geopandas as gpd
import pandas as pd

DD = {
    "ssug": ("Small_Subunit_Group", "SSUG_ADJ_GHES"),
    "lsug": ("Large_Subunit_Group", "LSUG_ADJ_GHES"),
    "stpug": ("Small_Tertiary_Planning_Unit_Group", "STPUG_ADJ_GHES"),
    "ltpug": ("Large_Tertiary_Planning_Unit_Group", "LTPUG_ADJ_GHES"),
}


def num(v, nd=None):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(v):
        return None
    return round(v, nd) if nd is not None else (int(v) if v.is_integer() else v)


def rec(name, row, start):
    """Decile shares in columns start..start+9, then mean, category, population, households."""
    return {
        "n": name,
        "d": [num(row[start + i], 3) for i in range(10)],
        "m": num(row[start + 10], 1),
        "c": None if pd.isna(row[start + 11]) else str(row[start + 11]),
        "p": num(row[start + 12]),
        "h": num(row[start + 13]),
    }


def parts_key(name):
    return frozenset(p.strip() for p in str(name).split(" & "))


def to_parts(geom):
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    r = lambda cs: [[round(x, 4), round(y, 4)] for x, y, *_ in cs]
    return [[r(p.exterior.coords)] + [r(i.coords) for i in p.interiors] for p in polys if not p.is_empty]


MAX_BYTES = 8_000_000  # each file stays well below GitHub's 25 MB browser-upload limit
MANIFEST = {}


def write_geom(out, name, ids, geoms):
    feats = []
    for i, g in zip(ids, geoms):
        if g is None or g.is_empty:
            continue
        b = g.bounds
        feats.append([i, [math.floor(b[0]), math.floor(b[1]), math.ceil(b[2]), math.ceil(b[3])], to_parts(g)])
    chunks, cur, size = [], [], 0
    for f in feats:
        n = len(json.dumps(f, separators=(",", ":")))
        if cur and size + n > MAX_BYTES:
            chunks.append(cur)
            cur, size = [], 0
        cur.append(f)
        size += n
    chunks.append(cur)
    names = []
    for k, c in enumerate(chunks, 1):
        fn = f"{name}_geom_{k}.json"
        (out / fn).write_text(json.dumps(c, separators=(",", ":")), encoding="utf-8")
        names.append(fn)
    MANIFEST[name] = names


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=".")
    ap.add_argument("--out", default="docs/data")
    a = ap.parse_args()
    src, out = Path(a.src), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    units = {}

    for lvl, (ddname, shp) in DD.items():
        x = pd.read_excel(src / f"Excel Files for Data Download/GHESI_({ddname}).xlsx", header=None, dtype=object)
        x = x.iloc[2:]
        x = x[x[0].notna() & (x[0].astype(str) != "Overall")]
        u = {str(r[0]): rec(str(r[1]), r.tolist(), 2) for _, r in x.iterrows()}
        # groups with no study households are not listed in the Data Download files
        sel = pd.read_excel(src / f"Data/Dashboard_{lvl.upper()}_Selector.xlsx", dtype=str)
        for gid, name in zip(sel[lvl], sel[f"{lvl}_eng"]):
            if gid not in u:
                u[gid] = {"n": name, "d": [None] * 10, "m": None, "c": "N/A", "p": 0, "h": 0}
        units[lvl] = u

        g = gpd.read_file(src / f"Shapefiles/{shp}.shp")
        g[lvl] = g[lvl].astype(str)
        by_parts = {}
        for gid, v in u.items():
            by_parts.setdefault(parts_key(v["n"]), []).append(gid)
        used = set(g[lvl]) & set(u)
        ids = []
        for gid, name in zip(g[lvl], g[f"{lvl}_eng"]):
            if gid in u:
                ids.append(gid)
                continue
            cand = [c for c in by_parts.get(parts_key(name), []) if c not in used]
            assert len(cand) == 1, f"{lvl}: cannot link shapefile ID {gid} ({name}); candidates {cand}"
            print(f"{lvl.upper()}: shapefile {gid} -> {cand[0]}")
            used.add(cand[0])
            ids.append(cand[0])
        assert len(set(ids)) == len(ids), f"{lvl}: duplicate IDs after linking"
        # boundaries of SSUG/LSUG/STPUG/LTPUG are no longer written: the page matches Subunit polygons and uses the lookup table

    # Subunit boundaries (SU_21C, TPUSU = TPU*100 + Subunit), unsimplified
    g = gpd.read_file(src / "Shapefiles/SU_21C.shp")
    write_geom(out, "su", g["TPUSU"].astype(str), g.geometry)

    # District Council districts: linked by DC_CODE to the Selector code, then by name to Data Download
    x = pd.read_excel(src / "Excel Files for Data Download/GHESI_(District_Council_District).xlsx", header=None, dtype=object)
    x = x.iloc[2:]
    x = x[x[0].notna() & (x[0].astype(str) != "Overall")]
    dd = {str(r[0]).strip(): r.tolist() for _, r in x.iterrows()}
    sel = pd.read_excel(src / "Data/Dashboard_DC_Selector.xlsx", dtype=str)
    g = gpd.read_file(src / "Shapefiles/DCD_21C.shp")
    chi = dict(zip(g["DC_CODE"].astype(str), g["DC_CHI"]))
    units["dc"] = {}
    for code, name in zip(sel["dc"], sel["dc_eng"]):
        r = dd[name.strip()]
        units["dc"][code] = rec(name.strip(), r, 1) | {"zh": chi.get(code, "")}
    write_geom(out, "dc", g["DC_CODE"].astype(str), g.geometry)

    (out / "units.json").write_text(json.dumps(units, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out / "manifest.json").write_text(json.dumps(MANIFEST), encoding="utf-8")
    for f in sorted(out.glob("*.json")):
        print(f"{f.name}: {f.stat().st_size / 1e6:.1f} MB")
    print(", ".join(f"{k.upper()}: {len(v)}" for k, v in units.items()))


if __name__ == "__main__":
    main()
