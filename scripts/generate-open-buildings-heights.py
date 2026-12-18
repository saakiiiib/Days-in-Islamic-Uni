#!/usr/bin/env python3
"""Sample Google Open Buildings 2.5D Temporal v1 float32 GeoTIFF per OSM building polygon."""

from __future__ import annotations

import argparse
import json
import pathlib
import struct
import xml.etree.ElementTree as ET
import numpy as np

DEFAULT_TIF = (
    "/home/sakib/.gemini/antigravity-cli/brain/95a5baa5-12ee-425d-815c-f303be65651d/"
    "scratch/iu-building-heights/building-heights/openbuildings2023_building_height_512x664.tif"
)
DEFAULT_OSM = "public/data/map.osm"
DEFAULT_OUT = "src/generated/open-buildings-heights.json"
MIN_HEIGHT_M = 3.0
MAX_HEIGHT_M = 28.0


def load_geotiff_band0(tif_path: pathlib.Path):
    data = tif_path.read_bytes()
    endian = "<" if data[:2] == b"II" else ">"
    _, ifd_off = struct.unpack(endian + "HI", data[2:8])
    n_entries = struct.unpack(endian + "H", data[ifd_off : ifd_off + 2])[0]
    tags = {}
    for i in range(n_entries):
        off = ifd_off + 2 + i * 12
        tag, typ, cnt, val = struct.unpack(endian + "HHII", data[off : off + 12])
        tags[tag] = (typ, cnt, val)

    width = tags[256][2]
    height = tags[257][2]
    samples = tags[277][2]
    scale = struct.unpack(endian + "3d", data[tags[33550][2] : tags[33550][2] + 24])
    tie = struct.unpack(endian + "6d", data[tags[33922][2] : tags[33922][2] + 48])

    def read_array(tag_id: int):
        typ, cnt, val = tags[tag_id]
        fmt = "H" if typ == 3 else "I"
        size = 2 if typ == 3 else 4
        if cnt * size <= 4:
            return [val]
        return struct.unpack(endian + f"{cnt}{fmt}", data[val : val + cnt * size])

    offsets = read_array(273)
    counts = read_array(279)
    raw = b"".join(data[o : o + c] for o, c in zip(offsets, counts))
    arr = np.frombuffer(raw, dtype=endian + "f4").reshape(height, width, samples)[:, :, 0]
    dlon, dlat = scale[0], scale[1]
    lon0, lat0 = tie[3], tie[4]
    return arr, width, height, lon0, lat0, dlon, dlat


def point_in_ring(lon: float, lat: float, ring: list[tuple[float, float]]) -> bool:
    inside = False
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        if ((y1 > lat) != (y2 > lat)) and (lon < (x2 - x1) * (lat - y1) / (y2 - y1 + 1e-30) + x1):
            inside = not inside
    return inside


def point_in_polygons(lon: float, lat: float, polygons: list[list[list[tuple[float, float]]]]) -> bool:
    for poly in polygons:
        outer = poly[0]
        if not point_in_ring(lon, lat, outer):
            continue
        if any(point_in_ring(lon, lat, hole) for hole in poly[1:]):
            continue
        return True
    return False


def assemble_rings(member_refs, ways, nodes):
    chains = []
    for ref in member_refs:
        w = ways.get(ref)
        if not w:
            continue
        pts = [nodes[nid] for nid in w["refs"] if nid in nodes]
        if len(pts) >= 2:
            chains.append(pts)
    rings = []
    while chains:
        chain = chains.pop(0)
        changed = True
        while chain[0] != chain[-1] and changed:
            changed = False
            for idx, nxt in enumerate(chains):
                if chain[-1] == nxt[0]:
                    chain = chain + nxt[1:]
                elif chain[-1] == nxt[-1]:
                    chain = chain + list(reversed(nxt))[1:]
                elif chain[0] == nxt[-1]:
                    chain = nxt[:-1] + chain
                elif chain[0] == nxt[0]:
                    chain = list(reversed(nxt))[:-1] + chain
                else:
                    continue
                chains.pop(idx)
                changed = True
                break
        if len(chain) >= 4 and chain[0] == chain[-1]:
            rings.append(chain)
    return rings


def parse_osm_buildings(osm_path: pathlib.Path):
    root = ET.parse(osm_path).getroot()
    nodes = {
        nd.attrib["id"]: (float(nd.attrib["lon"]), float(nd.attrib["lat"]))
        for nd in root.findall("node")
    }
    ways = {}
    for w in root.findall("way"):
        tags = {t.attrib["k"]: t.attrib["v"] for t in w.findall("tag")}
        refs = [nd.attrib["ref"] for nd in w.findall("nd")]
        ways[w.attrib["id"]] = {"tags": tags, "refs": refs}

    buildings: dict[str, list[list[list[tuple[float, float]]]]] = {}
    represented_ways: set[str] = set()

    for rel in root.findall("relation"):
        tags = {t.attrib["k"]: t.attrib["v"] for t in rel.findall("tag")}
        if tags.get("type") != "multipolygon" or not tags.get("building") or tags.get("building") == "no":
            continue
        outer_refs = [m.attrib["ref"] for m in rel.findall("member") if m.attrib.get("type") == "way" and m.attrib.get("role") != "inner"]
        inner_refs = [m.attrib["ref"] for m in rel.findall("member") if m.attrib.get("type") == "way" and m.attrib.get("role") == "inner"]
        outers = assemble_rings(outer_refs, ways, nodes)
        if not outers:
            continue
        inners = assemble_rings(inner_refs, ways, nodes)
        polys = [[outer] for outer in outers]
        for inner in inners:
            for poly in polys:
                if all(point_in_ring(pt[0], pt[1], poly[0]) for pt in inner[:-1]):
                    poly.append(inner)
                    break
        buildings[f"relation/{rel.attrib['id']}"] = polys
        represented_ways.update(outer_refs + inner_refs)

    for wid, w in ways.items():
        if wid in represented_ways:
            continue
        tags = w["tags"]
        if not tags.get("building") or tags.get("building") == "no":
            continue
        refs = w["refs"]
        if len(refs) >= 4 and refs[0] == refs[-1]:
            ring = [nodes[r] for r in refs if r in nodes]
            if len(ring) >= 4:
                buildings[f"way/{wid}"] = [[ring]]

    return buildings


def sample_buildings(tif_path: pathlib.Path, osm_path: pathlib.Path) -> dict[str, float]:
    arr, width, height, lon0, lat0, dlon, dlat = load_geotiff_band0(tif_path)
    buildings = parse_osm_buildings(osm_path)
    out: dict[str, float] = {}

    for key in sorted(buildings):
        polys = buildings[key]
        all_pts = [pt for poly in polys for pt in poly[0]]
        lons = [p[0] for p in all_pts]
        lats = [p[1] for p in all_pts]
        c0 = max(0, int((min(lons) - lon0) / dlon))
        c1 = min(width - 1, int((max(lons) - lon0) / dlon) + 1)
        r0 = max(0, int((lat0 - max(lats)) / dlat))
        r1 = min(height - 1, int((lat0 - min(lats)) / dlat) + 1)
        if c1 < c0 or r1 < r0:
            continue

        vals = []
        for r in range(r0, r1 + 1):
            lat = lat0 - (r + 0.5) * dlat
            for c in range(c0, c1 + 1):
                lon = lon0 + (c + 0.5) * dlon
                if point_in_polygons(lon, lat, polys):
                    v = float(arr[r, c])
                    if np.isfinite(v) and v > 0.0:
                        vals.append(v)
        if vals:
            median_h = float(np.median(vals))
            clamped = max(MIN_HEIGHT_M, min(MAX_HEIGHT_M, median_h))
            out[key] = round(clamped, 1)

    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tif", type=pathlib.Path, default=pathlib.Path(DEFAULT_TIF))
    parser.add_argument("--osm", type=pathlib.Path, default=pathlib.Path(DEFAULT_OSM))
    parser.add_argument("--out", type=pathlib.Path, default=pathlib.Path(DEFAULT_OUT))
    args = parser.parse_args()

    heights = sample_buildings(args.tif, args.osm)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(heights, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(heights)} Open Buildings heights to {args.out}")


if __name__ == "__main__":
    main()
