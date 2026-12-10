#!/usr/bin/env python3
"""Build a Godot BattlefieldLoader-compatible JSON file from a map spec JSON + 4K map image,
archiving terrain tiles and referencing archived 4-direction building sheets, with optional
Godot headless validation.

Example:
  python3 .agents/skills/battlefield-from-image/scripts/build_battlefield_json.py \
    --spec tmp/tactical_maps/map01/spec.json \
    --out data/battlefields/ch01_silver_tear_ford.json \
    --verify
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import numpy as np
from PIL import Image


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


def find_godot_bin() -> str:
    env_bin = os.environ.get("GODOT_BIN", "")
    if env_bin and os.path.exists(env_bin):
        return env_bin
    in_path = shutil.which("godot")
    if in_path:
        return in_path
    mac_bins = sorted(glob.glob("/Applications/Godot*.app/Contents/MacOS/Godot*"))
    if mac_bins:
        return mac_bins[0]
    raise RuntimeError("Could not find Godot binary. Set GODOT_BIN or install Godot in /Applications.")


def verify_with_godot(json_rel_path: str) -> None:
    godot = find_godot_bin()
    res_path = "res://" + json_rel_path.replace("\\", "/").lstrip("/")
    gd = (
        "extends SceneTree\n"
        "func _init() -> void:\n"
        f'\tvar res: Dictionary = BattlefieldLoader.load_battlefield("{res_path}")\n'
        '\tif not bool(res.get("ok", false)):\n'
        '\t\tprinterr("VALIDATION FAILED: ", res.get("error", "unknown"))\n'
        "\t\tquit(1)\n"
        "\t\treturn\n"
        '\tvar ch: Dictionary = res["chapter"]\n'
        '\tprint("GODOT_OK id=", ch["id"], " size=", ch["width"], "x", ch["height"], '
        '" players=", (ch["playerUnits"] as Array).size(), '
        '" enemies=", (ch["enemyUnits"] as Array).size(), '
        '" buildings=", (ch.get("buildings", []) as Array).size(), '
        '" tiles=", (ch.get("tile_overrides", {}) as Dictionary).size())\n'
        "\tquit(0)\n"
    )
    with tempfile.NamedTemporaryFile("w", suffix=".gd", delete=False, encoding="utf-8") as tf:
        tf.write(gd)
        tmp_gd = tf.name
    try:
        proc = subprocess.run([godot, "--headless", "--path", ".", "--script", tmp_gd], capture_output=True, text=True)
        print(proc.stdout.strip())
        if proc.returncode != 0:
            raise RuntimeError(f"Godot validation failed ({proc.returncode}):\n{proc.stderr}\n{proc.stdout}")
    finally:
        if os.path.exists(tmp_gd):
            os.remove(tmp_gd)


def main() -> None:
    ap = argparse.ArgumentParser(description="Build BattlefieldLoader JSON from spec + 4K map PNG.")
    ap.add_argument("--spec", required=True, help="Path to map spec JSON")
    ap.add_argument("--out", required=True, help="Output battlefield JSON path (e.g. data/battlefields/ch01_silver_tear_ford.json)")
    ap.add_argument("--verify", action="store_true", help="Run Godot headless BattlefieldLoader validation after writing")
    args = ap.parse_args()

    with open(args.spec, encoding="utf-8") as f:
        spec = json.load(f)

    prefix = spec.get("asset_prefix", spec["id"])
    rows: list[str] = spec["rows"]
    height = len(rows)
    width = len(rows[0])
    for i, r in enumerate(rows):
        if len(r) != width:
            raise ValueError(f"Row {i} length {len(r)} != width {width}")

    user_assets: dict = {}

    # 1. Register archived 4-direction building sheets
    for b in spec.get("building_defs", []):
        aid = f"{prefix}_{b['name']}"
        sheet_rel = f"assets/buildings/{aid}/sheet.png"
        if not os.path.exists(sheet_rel):
            raise FileNotFoundError(f"Missing building sheet: {sheet_rel} (run gen_building_rotations.py first)")
        im = Image.open(sheet_rel)
        fw, fh = int(b["footprint"]["w"]), int(b["footprint"]["h"])
        user_assets[aid] = {
            "id": aid,
            "name": b["cn_name"],
            "kind": "building",
            "image": f"res://{sheet_rel}",
            "width": im.width,
            "height": im.height,
            "bytes": os.path.getsize(sheet_rel),
            "sha256": file_sha256(sheet_rel),
            "saved": True,
            "tags": b.get("tags", [prefix]),
            "render": {
                "mode": "full",
                "crop": None,
                "direction_mode": "four_directions",
                "footprint": {"w": fw, "h": fh},
                "ground_width_px": float(b.get("ground_width_px", 240.0)),
                "pivot": b.get("pivot", {"x": 0.5, "y": 0.84}),
                "pivot_space": "frame",
                "scale": float(b.get("scale", 1.0)),
            },
        }

    # 2. Archive terrain tiles (128x128 RGBA) and register in user_assets
    tile_dst_dir = os.path.join("assets", "tiles", prefix)
    os.makedirs(tile_dst_dir, exist_ok=True)
    for t in spec.get("tile_defs", []):
        tid = t["id"]
        src = t["source"]
        dst_rel = f"assets/tiles/{prefix}/{tid}.png"
        im = Image.open(src).convert("RGBA").resize((128, 128), Image.LANCZOS)
        im.save(dst_rel)
        user_assets[tid] = {
            "id": tid,
            "name": t["cn_name"],
            "kind": "terrain",
            "image": f"res://{dst_rel}",
            "width": 128,
            "height": 128,
            "bytes": os.path.getsize(dst_rel),
            "sha256": file_sha256(dst_rel),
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

    # 4. Per-cell tile_overrides from explicit cell zones + terrain defaults + optional 4K pixel ember/shallow hints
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
        "id": spec["id"],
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
    if spec.get("reinforcements"):
        battlefield["reinforcements"] = spec["reinforcements"]

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(battlefield, f, ensure_ascii=False, indent="\t")
    print(f"WROTE {args.out} ({os.path.getsize(args.out)} bytes)")

    if args.verify:
        verify_with_godot(args.out)


if __name__ == "__main__":
    main()
