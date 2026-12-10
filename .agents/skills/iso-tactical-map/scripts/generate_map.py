#!/usr/bin/env python3
"""Generate an isometric SRPG tactical battle map via libtv CLI using a grid base + tile sheet.

Example:
  python .agents/skills/iso-tactical-map/scripts/generate_map.py \
    --name "snow_fortress_56" \
    --grid .agents/skills/iso-tactical-map/assets/grid_56x56.png \
    --tiles .agents/skills/iso-tactical-map/assets/tactical_tiles_3x6.png \
    --grid-size "56x56" \
    --resolution 4K \
    --scene "雪原冰堡高地：使用参考方块表第二行的纯白雪块、积雪灰岩、霜面蓝冰、粗粒深板岩与灰玄武岩，双层雪堡要塞、冰封裂谷与两座石桥" \
    --out-dir tmp/tactical_maps
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import urllib.request
from PIL import Image


def sha1_file(path: str) -> str:
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def run_cli(cmd: list[str]) -> str:
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\nSTDERR: {proc.stderr}\nSTDOUT: {proc.stdout}")
    return proc.stdout


def find_img_url(obj) -> str | None:
    if isinstance(obj, dict):
        u = obj.get("url")
        if isinstance(u, list) and u:
            first = u[0]
            if isinstance(first, str) and first.startswith("http"):
                return first
            if isinstance(first, dict):
                for k in ("url", "imageUrl", "cdnUrl"):
                    if isinstance(first.get(k), str) and first[k].startswith("http"):
                        return first[k]
        elif isinstance(u, str) and u.startswith("http"):
            return u
        for k in ("cdnUrl", "imageUrl"):
            if isinstance(obj.get(k), str) and obj[k].startswith("http"):
                return obj[k]
        for v in obj.values():
            r = find_img_url(v)
            if r:
                return r
    elif isinstance(obj, list):
        for it in obj:
            r = find_img_url(it)
            if r:
                return r
    return None


def ensure_group(group_name: str) -> str:
    out = run_cli(["libtv", "group", "list"])
    data = json.loads(out)
    for g in data.get("groups", []):
        if g.get("name") == group_name or g.get("groupNodeKey") == group_name:
            return g["groupNodeKey"]
    created = json.loads(run_cli(["libtv", "group", "create", group_name]))
    return created["groupNodeKey"]


def upload_cached(label: str, path: str, group_id: str, cache_path: str, x: int, y: int) -> str:
    cache = {}
    if os.path.exists(cache_path):
        try:
            with open(cache_path, "r", encoding="utf-8") as f:
                cache = json.load(f)
        except Exception:
            cache = {}
    key = f"{group_id}:{sha1_file(path)}"
    if key in cache:
        return cache[key]
    res = json.loads(run_cli(["libtv", "upload", label, "-g", group_id, "--x", str(x), "--y", str(y), "-f", path]))
    nid = res["nodeKey"]
    cache[key] = nid
    os.makedirs(os.path.dirname(os.path.abspath(cache_path)), exist_ok=True)
    with open(cache_path, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False, indent=2)
    return nid


def build_prompt(grid_node: str, tile_node: str, grid_size: str, scene: str, resolution: str, allow_plants: bool, hard_grid: bool) -> str:
    grid_rule = (
        f"【严格格数与硬边缘单格线】必须充分利用{resolution}分辨率，每个地形方块尺寸严格与参考网格中单个菱形格子一一对应"
        f"（整体严格保持约 {grid_size} 格比例），每一格草坪、泥沙、圆石、水格与石砖均保留清晰可辨的等距菱形网格边界与方块立体侧边。"
        if hard_grid
        else f"【严格格数与微观体素比例】每个地形方块尺寸严格与参考网格中单个微小菱形格子一一对应（整体严格保持约 {grid_size} 格比例，绝不放大合并成粗大块）。"
    )
    purity_rule = (
        "完全不要任何人物、动物、旗帜、文字、UI、HUD或小地图。"
        if allow_plants
        else "纯裸露地形方块与石砌建筑，完全不要任何植物（不要树、不要灌木、不要草丛、不要花朵、不要仙人掌、不要睡莲、不要藤蔓、不要青苔），"
        "也不要任何人物、动物、旗帜、文字、UI、HUD或小地图。"
    )
    return (
        f"严格按照 {{{{Node {grid_node}}}}} 的精确 {grid_size} 格菱形等距棋盘尺度、网格密度、外框位置和四周深色安全留白，"
        f"并使用 {{{{Node {tile_node}}}}} 中的等距像素方块材质，将这块 {grid_size} 格棋盘完整建造成一张回合制战棋（SRPG）战斗地图。"
        f"{grid_rule}"
        f"【战场布局】{scene}"
        "【强制完整构图】四个尖角与底部剖面底座100%完整显示在画面内，四周保持深藏青黑色背景留白，绝不裁切任何边缘。"
        f"【强制纯净要求】{purity_rule}"
        "清晰正交等距复古像素风。"
    )


def main() -> None:
    ap = argparse.ArgumentParser(description="Generate an isometric SRPG tactical map via libtv CLI.")
    ap.add_argument("--name", required=True, help="Unique node & output file stem")
    ap.add_argument("--grid", required=True, help="Path to isometric grid base PNG (e.g. assets/grid_56x56.png)")
    ap.add_argument("--tiles", required=True, help="Path to tile reference sheet PNG (e.g. assets/tactical_tiles_3x6.png)")
    ap.add_argument("--grid-size", default="56x56", help="Grid size label for prompt (e.g. 28x28, 56x56, 84x84, 112x112, 224x224)")
    ap.add_argument("--scene", required=True, help="Tactical map theme & layout description")
    ap.add_argument("--model", default="General Image 3", choices=["General Image 3", "Lib Image 2.6 Pro", "Seedream 5.5"])
    ap.add_argument("--resolution", default="4K", choices=["2K", "4K", "8K"], help="Resolution (General Image 3 supports 2K/4K/8K)")
    ap.add_argument("--thinking", default="HIGH", choices=["MINIMAL", "MEDIUM", "HIGH"], help="Thinking level (General Image 3)")
    ap.add_argument("--group", default="战棋地图-General3无植物完整版", help="LibTV group name")
    ap.add_argument("--out-dir", default="tmp/tactical_maps", help="Local output directory")
    ap.add_argument("--allow-plants", action="store_true", help="Allow trees/bushes/flowers (default: plant-free)")
    ap.add_argument("--no-hard-grid", action="store_true", help="Relax per-tile hard grid lines (for >=224 micro-voxel terrain)")
    ap.add_argument("--preview", action="store_true", help="Also save a 1920x1080 preview PNG (helpful for 8K outputs)")
    args = ap.parse_args()

    group_id = ensure_group(args.group)
    cache_path = os.path.join(".libtv", "iso_tactical_ref_cache.json")
    tile_node = upload_cached(f"方块表-{os.path.basename(args.tiles)}", args.tiles, group_id, cache_path, 40, 40)
    grid_node = upload_cached(f"网格-{args.grid_size}", args.grid, group_id, cache_path, 40, 420)

    prompt = build_prompt(grid_node, tile_node, args.grid_size, args.scene, args.resolution, args.allow_plants, not args.no_hard_grid)

    sets = [f"model={args.model}", "modeType=image2image", "ratio=16:9"]
    if args.model == "General Image 3":
        sets += [f"resolution={args.resolution}", f"thinking={args.thinking}"]
    elif args.model == "Lib Image 2.6 Pro":
        res = "4K" if args.resolution == "8K" else args.resolution
        sets += [f"resolution={res}", "quality=high"]
    elif args.model == "Seedream 5.5":
        q = "3K" if args.resolution in ("4K", "8K") else "2K"
        sets += [f"quality={q}"]

    cmd = ["libtv", "node", "create", args.name, "-g", group_id, "-t", "image", "--left", tile_node, "--left", grid_node, "--prompt", prompt]
    for s in sets:
        cmd.extend(["-s", s])

    created = json.loads(run_cli(cmd))
    nid = created.get("newNodeKey") or created.get("nodeKey")
    print(f"CREATED {args.name} -> {nid}", flush=True)

    run_cli(["libtv", "node", nid, "-g", group_id, "--run"])
    node_info = json.loads(run_cli(["libtv", "node", nid, "-g", group_id]))
    url = find_img_url(node_info)
    if not url:
        raise RuntimeError(f"No output URL found on node {nid}")

    os.makedirs(args.out_dir, exist_ok=True)
    out_path = os.path.join(args.out_dir, f"{args.name}.png")
    urllib.request.urlretrieve(url, out_path)
    im = Image.open(out_path)
    print(f"SAVED {out_path} ({im.size[0]}x{im.size[1]}, {os.path.getsize(out_path)/1048576:.1f} MB)")

    if args.preview or im.size[0] >= 8000:
        prev_path = os.path.join(args.out_dir, f"{args.name}_preview.png")
        im.resize((1920, 1080), Image.LANCZOS).save(prev_path)
        print(f"PREVIEW {prev_path}")


if __name__ == "__main__":
    main()
