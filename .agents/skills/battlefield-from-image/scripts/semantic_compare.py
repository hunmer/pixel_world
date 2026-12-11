#!/usr/bin/env python3
"""Generate a flat-color semantic segmentation image of the source 4K tactical map via General Image 3
using the exact same palette as `render-map.mjs --flat-color`, then render the 3D flat-color model
and compose a side-by-side comparison sheet (`map/semantic_compare.png`) for rapid layout diffing.

Example:
  python .agents/skills/battlefield-from-image/scripts/semantic_compare.py \
    --bundle tmp/tactical_maps/ch03_pine_wind_village \
    --map-node a6f31f73-7027-476a-9830-372ddef4a49c
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import urllib.request
import numpy as np
from PIL import Image, ImageDraw

PALETTE_LEGEND = [
    ("#52C41A", "亮绿", "草坡 / 草地 (grass)"),
    ("#1B5E20", "深松绿", "松林 / 松针林地 (forest)"),
    ("#F5C76E", "暖黄", "夯土广场 / 裸土平地 (plain)"),
    ("#CBD5E1", "浅灰白", "石板官道 / 碎砾铺路 (road)"),
    ("#92400E", "深褐", "泥泞车辙古道 (mud road)"),
    ("#64748B", "蓝灰", "乱石岩坡 / 砾石高地 (rocky)"),
    ("#0EA5E9", "天蓝", "山溪 / 河流水域 (water)"),
    ("#EF4444", "正红", "完整民宅 / 望楼 / 谷仓 (house)"),
    ("#F97316", "明橙", "完整石桥 / 拱桥 (bridge)"),
    ("#A855F7", "亮紫", "完整囚车 / 商队货车 (wagon/cart)"),
    ("#EC4899", "洋红", "木箱 / 米袋货堆 (crates/prop)"),
    ("#14B8A6", "青绿", "毛石矮墙 / 关墙残壁 (wall/gate)"),
]


def run_cli(cmd: list[str]) -> str:
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if p.returncode != 0:
        raise RuntimeError(f"Command failed ({p.returncode}): {' '.join(cmd)}\n{p.stderr}\n{p.stdout}")
    return p.stdout


def ensure_group(group_name: str) -> str:
    groups = json.loads(run_cli(["libtv", "group", "list"])).get("groups", [])
    for g in groups:
        if g.get("name") == group_name or g.get("groupNodeKey") == group_name:
            return g["groupNodeKey"]
    return json.loads(run_cli(["libtv", "group", "create", group_name]))["groupNodeKey"]


def extract_grid_from_semantic(
    sem_path: str,
    cols: int,
    rows_n: int,
    road_asset_id: str = "",
    mud_asset_id: str = "",
) -> dict:
    """Sample a General Image 3 flat-color semantic image onto a cols x rows isometric grid,
    masking out building colors and filling underlying terrain via BFS from adjacent ground."""
    arr = np.array(Image.open(sem_path).convert("RGB"))
    H, W, _ = arr.shape
    bg = arr[20, 20].astype(np.int32)
    mask = np.abs(arr.astype(np.int32) - bg).sum(axis=2) > 35
    ys, xs = np.where(mask)
    top = np.array([float(xs[np.argmin(ys)]), float(ys[np.argmin(ys)])])
    left = np.array([float(xs[np.argmin(xs)]), float(ys[np.argmin(xs)])])
    right = np.array([float(xs[np.argmax(xs)]), float(ys[np.argmax(xs)])])
    v_col, v_row = right - top, left - top

    terrain_colors = {
        "g": np.array([82, 196, 26]),
        "f": np.array([27, 94, 32]),
        "p": np.array([245, 199, 110]),
        "R": np.array([203, 213, 225]),
        "M": np.array([146, 64, 14]),
        "r": np.array([100, 116, 139]),
        "w": np.array([14, 165, 233]),
    }
    bldg_colors = [
        np.array([239, 68, 68]),
        np.array([249, 115, 22]),
        np.array([168, 85, 247]),
        np.array([236, 72, 153]),
        np.array([20, 184, 166]),
    ]

    raw_cls = [[None] * cols for _ in range(rows_n)]
    bldg_cells: list[list[int]] = []
    for y in range(rows_n):
        for x in range(cols):
            pt = top + v_col * ((x + 0.5) / cols) + v_row * ((y + 0.5) / rows_n)
            px, py = int(round(pt[0])), int(round(pt[1]))
            patch = arr[max(0, py - 5):min(H, py + 6), max(0, px - 8):min(W, px + 9)].reshape(-1, 3)
            med = np.median(patch, axis=0)
            best_t, best_td = None, 1e9
            for k, col in terrain_colors.items():
                d = float(np.linalg.norm(med - col))
                if d < best_td:
                    best_t, best_td = k, d
            best_bd = min(float(np.linalg.norm(med - bc)) for bc in bldg_colors)
            if best_bd + 8 < best_td:
                raw_cls[y][x] = "B"
                bldg_cells.append([x, y])
            else:
                raw_cls[y][x] = best_t

    grid_cls = [row[:] for row in raw_cls]
    for _ in range(8):
        changed = False
        nxt = [row[:] for row in grid_cls]
        for y in range(rows_n):
            for x in range(cols):
                if grid_cls[y][x] != "B":
                    continue
                counts: dict[str, int] = {}
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < rows_n and 0 <= nx < cols and grid_cls[ny][nx] != "B":
                        v = grid_cls[ny][nx]
                        counts[v] = counts.get(v, 0) + 1
                if counts:
                    nxt[y][x] = max(counts.items(), key=lambda kv: kv[1])[0]
                    changed = True
        grid_cls = nxt
        if not changed:
            break

    rows_str: list[str] = []
    road_cells: list[list[int]] = []
    mud_cells: list[list[int]] = []
    for y in range(rows_n):
        chars = []
        for x in range(cols):
            c = grid_cls[y][x]
            if c == "R":
                chars.append(".")
                road_cells.append([x, y])
            elif c == "M":
                chars.append(".")
                mud_cells.append([x, y])
            elif c == "p":
                chars.append(".")
            elif c in ("g", "f", "r", "w"):
                chars.append(c)
            else:
                chars.append(".")
        rows_str.append("".join(chars))

    tile_zones = []
    if road_cells and road_asset_id:
        tile_zones.append({"asset_id": road_asset_id, "cells": road_cells})
    if mud_cells and mud_asset_id:
        tile_zones.append({"asset_id": mud_asset_id, "cells": mud_cells})

    return {
        "cols": cols,
        "rows_count": rows_n,
        "rows": rows_str,
        "road_cells": road_cells,
        "mud_cells": mud_cells,
        "building_footprint_cells": bldg_cells,
        "tile_zones": tile_zones,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Generate General Image 3 semantic flat-color map & compare with 3D flat-color render.")
    ap.add_argument("--bundle", required=True, help="Per-map bundle folder (e.g. tmp/tactical_maps/ch03_pine_wind_village)")
    ap.add_argument("--map-node", default="", help="Optional existing LibTV nodeKey for the source 4K map")
    ap.add_argument("--resolution", default="2K", choices=["2K", "4K"])
    ap.add_argument("--skip-generate", action="store_true", help="Reuse existing map/source_semantic.png")
    ap.add_argument("--extract-grid", action="store_true", help="Sample source_semantic.png into cols x rows terrain JSON (map/extracted_grid.json)")
    ap.add_argument("--cols", type=int, default=0, help="Target grid cols for --extract-grid (defaults to spec.json rows width)")
    ap.add_argument("--rows", type=int, default=0, help="Target grid rows for --extract-grid (defaults to spec.json rows height)")
    ap.add_argument("--write-spec", action="store_true", help="With --extract-grid, also write sampled rows/tile_zones directly into spec.json")
    args = ap.parse_args()

    bundle = os.path.abspath(args.bundle)
    spec_path = os.path.join(bundle, "spec.json")
    with open(spec_path, encoding="utf-8") as f:
        spec = json.load(f)

    map_dir = os.path.join(bundle, "map")
    os.makedirs(map_dir, exist_ok=True)
    src_sem_path = os.path.join(map_dir, "source_semantic.png")
    ren_flat_path = os.path.join(map_dir, "rendered_flat.png")
    compare_path = os.path.join(map_dir, "semantic_compare.png")

    if not args.skip_generate:
        gid = ensure_group(spec.get("libtv_group", f"战棋地图-{spec['id']}"))
        map_node = args.map_node
        if not map_node:
            map_img = spec["map_image"]
            up = json.loads(run_cli(["libtv", "upload", f"map_{spec['id']}", "-g", gid, "--x", "40", "--y", "40", "-f", map_img]))
            map_node = up["nodeKey"]

        color_rules = "；".join(f"{cn}({hx})={desc}" for hx, cn, desc in PALETTE_LEGEND)
        prompt = (
            f"严格 1:1 保持 {{{{Node {map_node}}}}} 中整张等距战棋地图的镜头角度、外框位置、每一格地形的位置与高低阶梯、以及每一座建筑的精确轮廓与位置，"
            "将其转换为一张【无纹理扁平纯色块语义标注图（Flat-Color Semantic Blockout）】：把每一类地形方块和每一座完整立体建筑全部替换为均匀单一纯色块（保留简洁清晰的等距三面明暗以区分立体高低，去除一切砖纹、木纹、瓦片、草纹、水波与杂点）。"
            f"【严格色块对照表】{color_rules}。"
            "【强制要求】所有相同类别的地形格与完整建筑实体必须使用完全一致的纯色，整座建筑（如整栋木屋、整座石拱桥、整辆囚车、整段矮墙）用对应类别的纯色立体盒体完整涂色；四周保持深灰黑纯色背景，绝对不要画任何文字、标签、图例、数字、箭头或 UI。"
        )
        created = json.loads(run_cli([
            "libtv", "node", "create", f"{spec['id']}_semantic_blocks", "-g", gid, "-t", "image",
            "--left", map_node, "--prompt", prompt,
            "-s", "model=General Image 3",
            "-s", "modeType=image2image",
            "-s", "ratio=16:9",
            "-s", f"resolution={args.resolution}",
            "-s", "thinking=HIGH",
            "-s", "outputType=png",
        ]))
        nid = created.get("newNodeKey") or created.get("nodeKey")
        print(f"CREATED semantic node {nid}, running...", flush=True)
        run_cli(["libtv", "node", nid, "-g", gid, "--run"])
        info = json.loads(run_cli(["libtv", "node", nid, "-g", gid]))
        url = info["data"]["url"][0]
        urllib.request.urlretrieve(url, src_sem_path)
        print(f"SAVED {src_sem_path}")

    if args.extract_grid:
        spec_rows = spec.get("rows", [])
        cols = args.cols or (len(spec_rows[0]) if spec_rows else 28)
        rows_n = args.rows or (len(spec_rows) if spec_rows else 20)
        tile_ids = [t["id"] for t in spec.get("tile_defs", [])]
        road_id = next((tid for tid in tile_ids if "flagstone" in tid or "gravel_road" in tid), "")
        mud_id = next((tid for tid in tile_ids if "mud_rut" in tid or "wet_mud" in tid), "")
        extracted = extract_grid_from_semantic(src_sem_path, cols, rows_n, road_asset_id=road_id, mud_asset_id=mud_id)
        ext_path = os.path.join(map_dir, "extracted_grid.json")
        with open(ext_path, "w", encoding="utf-8") as ef:
            json.dump(extracted, ef, ensure_ascii=False, indent=2)
        print(f"EXTRACTED_GRID {ext_path} ({cols}x{rows_n}, road={len(extracted['road_cells'])}, mud={len(extracted['mud_cells'])}, bldg_cells={len(extracted['building_footprint_cells'])})")
        if args.write_spec:
            spec["rows"] = extracted["rows"]
            if extracted["tile_zones"]:
                spec["tile_zones"] = extracted["tile_zones"]
            with open(spec_path, "w", encoding="utf-8") as sf:
                json.dump(spec, sf, ensure_ascii=False, indent=2)
            print(f"UPDATED_SPEC {spec_path}")
        return

    # Render 3D flat-color model from the bundle JSON
    npm_cmd = ["npm.cmd" if os.name == "nt" else "npm", "--prefix", "game-archive", "run", "render:map", "--", bundle, "--flat-color", "--out", ren_flat_path]
    run_cli(npm_cmd)
    print(f"RENDERED {ren_flat_path}")

    # Compose side-by-side comparison with legend bar
    w, h = 1280, 720
    left_im = Image.open(src_sem_path).convert("RGB").resize((w, h), Image.LANCZOS)
    right_im = Image.open(ren_flat_path).convert("RGB").resize((w, h), Image.LANCZOS)

    header_h = 44
    legend_h = 84
    canvas = Image.new("RGB", (w * 2, header_h + h + legend_h), (20, 22, 28))
    draw = ImageDraw.Draw(canvas)
    draw.text((20, 14), "LEFT: General Image 3 Semantic Blockout (Source 4K Ground Truth)", fill=(235, 240, 248))
    draw.text((w + 20, 14), "RIGHT: 3D Renderer Flat-Color Model (Current Battlefield JSON)", fill=(235, 240, 248))
    canvas.paste(left_im, (0, header_h))
    canvas.paste(right_im, (w, header_h))
    draw.line([(w, 0), (w, header_h + h)], fill=(70, 78, 92), width=2)

    # Legend swatches (2 rows x 6 cols)
    sw_w = (w * 2 - 40) // 6
    for idx, (hx, _cn, desc) in enumerate(PALETTE_LEGEND):
        r, c = divmod(idx, 6)
        x0 = 20 + c * sw_w
        y0 = header_h + h + 14 + r * 34
        rgb = tuple(int(hx[i:i+2], 16) for i in (1, 3, 5))
        draw.rectangle([x0, y0, x0 + 22, y0 + 22], fill=rgb, outline=(220, 224, 230))
        short_desc = desc.split("(")[-1].rstrip(")") if "(" in desc else desc
        draw.text((x0 + 30, y0 + 4), f"{hx} {short_desc}", fill=(220, 226, 236))

    canvas.save(compare_path)
    print(f"COMPARE {compare_path}")


if __name__ == "__main__":
    main()
