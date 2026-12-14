#!/usr/bin/env python3
"""Build a self-contained per-map bundle directory (<bundle-dir>/<map_id>/) containing:
  - map/         : 4K map, preview, crop100, grid base, labeled grid overlay
  - tiles/       : tile sheet + every terrain tile used by the map (128x128 RGBA)
  - buildings/   : extracted cutouts, 4-dir sheets, dir0..3 frames, and 2048x512 engine sheets
  - <map_id>.json: BattlefieldLoader-compatible JSON
  - spec.json    : snapshot of the build spec
  - manifest.json: complete file list of all bundle artifacts

The bundle is consumed by the game-archive web preview and map bundle importer.

Example:
  python3 .agents/skills/battlefield-from-image/scripts/build_battlefield_json.py \
    --spec tactical_maps/ch01_silver_tear_ford/spec.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from footprints import initialize
from restoration_audit import layout
from seamless_tile import make_seamless_iso_tile


DEFAULT_LEGEND = {
    ".": "plain",
    "p": "plain",
    "f": "forest",
    "m": "mountain",
    "w": "water",
    "~": "water",
    "F": "fort",
    "v": "village",
    "#": "wall",
    "s": "sand",
    "S": "snow",
    "g": "grass",
    "r": "rocky",
}


def file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for ch in iter(lambda: f.read(65536), b""):
            h.update(ch)
    return h.hexdigest()


def detect_diamond(arr: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    bg = arr[20, 20].astype(np.int32)
    mask = np.abs(arr.astype(np.int32) - bg).sum(axis=2) > 35
    ys, xs = np.where(mask)
    top = np.array([float(xs[np.argmin(ys)]), float(ys[np.argmin(ys)])])
    left = np.array([float(xs[np.argmin(xs)]), float(ys[np.argmin(xs)])])
    right = np.array([float(xs[np.argmax(xs)]), float(ys[np.argmax(xs)])])
    return top, right - top, left - top


def copy_if_exists(src: str, dst: str) -> str | None:
    if src and os.path.exists(src):
        os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
        if os.path.abspath(src) != os.path.abspath(dst):
            shutil.copy2(src, dst)
        return dst
    return None


def main() -> None:
    ap = argparse.ArgumentParser(description="Bundle map, tiles, buildings, and BattlefieldLoader JSON into <bundle-root>/<map_id>/.")
    ap.add_argument("--spec", required=True, help="Path to map spec JSON")
    ap.add_argument("--bundle-root", default="tactical_maps", help="Parent folder; outputs go into <bundle-root>/<map_id>/")
    ap.add_argument("--raw-tiles", action="store_true", help="Disable seamless cube tiling normalization and resize raw tile PNGs directly")
    args = ap.parse_args()

    with open(args.spec, encoding="utf-8-sig") as f:
        spec = json.load(f)

    map_id = spec["id"]
    prefix = spec.get("asset_prefix", map_id)

    bundle_dir = os.path.join(args.bundle_root, map_id)
    def bundle_path(path: str) -> str:
        return os.path.relpath(path, bundle_dir).replace("\\", "/")

    map_dir = os.path.join(bundle_dir, "map")
    tiles_dir = os.path.join(bundle_dir, "tiles")
    bldg_dir = os.path.join(bundle_dir, "buildings")
    bldg_sheets_dir = os.path.join(bldg_dir, "sheets_2048x512")
    for d in (bundle_dir, map_dir, tiles_dir, bldg_dir, bldg_sheets_dir):
        os.makedirs(d, exist_ok=True)

    rows: list[str] = spec["rows"]
    height = len(rows)
    width = len(rows[0])
    for i, r in enumerate(rows):
        if len(r) != width:
            raise ValueError(f"Row {i} length {len(r)} != width {width}")

    # Copy spec snapshot & map images into bundle/map/
    copy_if_exists(args.spec, os.path.join(bundle_dir, "spec.json"))
    map_files: list[str] = []
    for key, dst_name in (
        ("map_image", f"{map_id}_4k.png"),
        ("map_preview", f"{map_id}_preview.png"),
        ("map_crop100", f"{map_id}_crop100.png"),
        ("grid_base", f"grid_base.png"),
        ("grid_labeled", f"grid_labeled_{width}x{height}.png"),
    ):
        p = copy_if_exists(spec.get(key, ""), os.path.join(map_dir, dst_name))
        if p:
            map_files.append(p)
    for key, dst_name in (
        ("tile_sheet", "tile_sheet_3x6.png"),
        ("custom_tiles_raw", "custom_3x3_raw.png"),
    ):
        copy_if_exists(spec.get(key, ""), os.path.join(tiles_dir, dst_name))

    user_assets: dict = {}
    bundled_tiles: list[str] = []
    bundled_buildings: list[str] = []

    # 1. Collect & register 4-direction building sheets (2048x512) into the bundle
    cal_map: dict = {}
    cal_file = os.path.join(bldg_dir, "rotations", "calibration.json")
    if os.path.exists(cal_file):
        try:
            with open(cal_file, encoding="utf-8") as cf:
                cal_map = json.load(cf)
        except Exception:
            cal_map = {}

    for b in spec.get("building_defs", []):
        aid = f"{prefix}_{b['name']}"
        cal = cal_map.get(aid, {})
        candidates = [
            b.get("sheet_source", ""),
            os.path.join(bldg_sheets_dir, f"{aid}_sheet.png"),
            os.path.join(bldg_sheets_dir, aid, "sheet.png"),
        ]
        src_sheet = next((c for c in candidates if c and os.path.exists(c)), "")
        if not src_sheet:
            raise FileNotFoundError(f"Missing building sheet for {aid}. Checked: {candidates}")

        bundle_sheet = os.path.join(bldg_sheets_dir, f"{aid}_sheet.png")
        copy_if_exists(src_sheet, bundle_sheet)
        bundled_buildings.append(bundle_sheet)

        im = Image.open(bundle_sheet)
        user_assets[aid] = {
            "id": aid,
            "name": b["cn_name"],
            "kind": "building",
            "image": bundle_path(bundle_sheet),
            "width": im.width,
            "height": im.height,
            "bytes": os.path.getsize(bundle_sheet),
            "sha256": file_sha256(bundle_sheet),
            "saved": True,
            "tags": b.get("tags", [prefix]),
            "render": {
                "mode": "full",
                "crop": None,
                "direction_mode": "four_directions",
                "footprint": b.get("footprint"),
                **({"shadow_mode": b["shadow_mode"]} if "shadow_mode" in b else {}),
                "ground_width_px": float(b.get("ground_width_px", cal.get("ground_width_px", 240.0))),
                "pivot": b.get("pivot", cal.get("pivot", {"x": 0.5, "y": 0.84})),
                "pivot_space": "frame",
                "scale": float(b.get("scale", 1.0)),
                **({"interior": b["interior"]} if b.get("interior") else {}),
            },
        }

        render = user_assets[aid]["render"]
        calibrated = all(key in b or key in cal for key in ("pivot", "ground_width_px"))
        try:
            fp = initialize(render, im, calibrated)
        except ValueError as exc:
            raise ValueError(f"{aid} {exc}") from exc
        finally:
            im.close()
        render["footprint"] = fp
        count = len(fp["cells"]) if "cells" in fp else fp["w"] * fp["h"]
        print(f"{aid} 占地 {fp['w']}×{fp['h']}，实际 {count} 格")

    # 2. Collect & normalize 128x128 terrain tiles into bundle/tiles/
    for t in spec.get("tile_defs", []):
        tid = t["id"]
        src = t["source"]
        bundle_tile = os.path.join(tiles_dir, f"{tid}.png")
        if args.raw_tiles:
            im = Image.open(src).convert("RGBA").resize((128, 128), Image.LANCZOS)
        else:
            im = make_seamless_iso_tile(src, out_size=128)
        im.save(bundle_tile)
        bundled_tiles.append(bundle_tile)

        user_assets[tid] = {
            "id": tid,
            "name": t["cn_name"],
            "kind": "terrain",
            "image": bundle_path(bundle_tile),
            "width": 128,
            "height": 128,
            "bytes": os.path.getsize(bundle_tile),
            "sha256": file_sha256(bundle_tile),
            "saved": True,
            "tags": t.get("tags", [prefix]),
            "render": {
                "mode": "full",
                "crop": None,
                "footprint": {"w": 1, "h": 1},
                "ground_width_px": 0.0,
                "pivot": {"x": 0.5, "y": 1.0},
                "scale": 1.0,
            },
        }

    # 3. Elevation block_layout
    elevated = {(int(c[0]), int(c[1])): int(c[2]) if len(c) > 2 else 1 for c in spec.get("elevated_cells", [])}
    block_cells = [{"x": x, "y": y, "z": elevated.get((x, y), 0)} for y in range(height) for x in range(width)]

    # 4. Per-cell tile_overrides
    explicit_zones: dict[tuple[int, int], str] = {}
    for zone in spec.get("tile_zones", []):
        tid = zone["asset_id"]
        for c in zone["cells"]:
            explicit_zones[(int(c[0]), int(c[1]))] = tid

    char_defaults: dict[str, str] = spec.get("terrain_default_tiles", {})
    ember_tile = spec.get("ember_tile_id", "")
    arr = None
    if spec.get("map_image") and os.path.exists(spec["map_image"]):
        arr = np.array(Image.open(spec["map_image"]).convert("RGB"))
        H, W, _ = arr.shape
        top, v_col, v_row = detect_diamond(arr)

    tile_overrides = {}
    for y in range(height):
        for x in range(width):
            ch = rows[y][x]
            if (x, y) in explicit_zones:
                tid = explicit_zones[(x, y)]
            else:
                tid = char_defaults.get(ch, "")
                if arr is not None and ember_tile and ch == ".":
                    pt = top + v_col * ((x + 0.5) / width) + v_row * ((y + 0.5) / height)
                    px, py = int(pt[0]), int(pt[1])
                    patch = arr[max(0, py - 18):min(H, py + 18), max(0, px - 32):min(W, px + 32)]
                    ember = ((patch[:, :, 0].astype(int) - patch[:, :, 2].astype(int) > 55) & (patch[:, :, 0] > 110)).mean()
                    if ember > 0.012:
                        tid = ember_tile
            if tid:
                tile_overrides[f"{x},{y}"] = {"asset_id": tid}

    battlefield = {
        "id": map_id,
        "name": spec["name"],
        "description": spec.get("description", ""),
        "hosting": bool(spec.get("hosting", False)),
        "victory": spec.get("victory", {"type": "rout"}),
        "defeat": spec.get("defeat", {"type": "all_players_dead"}),
        "legend": spec.get("legend", DEFAULT_LEGEND),
        "rows": rows,
        "block_layout": {"version": 1, "default_z": 0, "cells": block_cells},
        "tile_overrides": tile_overrides,
        "buildings": spec.get("buildings", []),
        "playerUnits": spec["playerUnits"],
        "enemyUnits": spec["enemyUnits"],
        "user_assets": user_assets,
    }
    if "npcUnits" in spec:
        battlefield["npcUnits"] = spec["npcUnits"]
    if spec.get("reinforcements"):
        battlefield["reinforcements"] = spec["reinforcements"]

    if battlefield["buildings"]:
        errors = layout(battlefield, {}, buildings_only=True)
        if errors:
            raise ValueError("建筑布局检查失败\n" + "\n".join(errors))

    bundle_json = os.path.join(bundle_dir, f"{map_id}.json")
    with open(bundle_json, "w", encoding="utf-8") as f:
        json.dump(battlefield, f, ensure_ascii=False, indent="\t")
    print(f"WROTE bundle JSON: {bundle_json} ({os.path.getsize(bundle_json)} bytes)")

    manifest = {
        "map_id": map_id,
        "name": spec["name"],
        "battlefield_json": bundle_path(bundle_json),
        "map_files": sorted(bundle_path(p) for p in map_files),
        "tile_files": sorted(bundle_path(p) for p in bundled_tiles),
        "building_sheets_2048x512": sorted(bundle_path(p) for p in bundled_buildings),
    }
    manifest_path = os.path.join(bundle_dir, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f"WROTE manifest: {manifest_path}")


if __name__ == "__main__":
    main()
