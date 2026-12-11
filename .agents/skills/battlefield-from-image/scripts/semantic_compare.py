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


def main() -> None:
    ap = argparse.ArgumentParser(description="Generate General Image 3 semantic flat-color map & compare with 3D flat-color render.")
    ap.add_argument("--bundle", required=True, help="Per-map bundle folder (e.g. tmp/tactical_maps/ch03_pine_wind_village)")
    ap.add_argument("--map-node", default="", help="Optional existing LibTV nodeKey for the source 4K map")
    ap.add_argument("--resolution", default="2K", choices=["2K", "4K"])
    ap.add_argument("--skip-generate", action="store_true", help="Reuse existing map/source_semantic.png")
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
