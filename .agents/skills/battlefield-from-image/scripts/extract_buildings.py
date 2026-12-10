#!/usr/bin/env python3
"""Extract buildings from an isometric tactical map image into a grid via General Image 3,
then split and remove pure-white background (including enclosed holes) to clean RGBA PNGs.

Example:
  python3 .agents/skills/battlefield-from-image/scripts/extract_buildings.py \
    --spec tmp/tactical_maps/map02/spec.json \
    --out-dir tmp/tactical_maps/map02/buildings
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import urllib.request
from PIL import Image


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


def remove_white_bg_clean(cell_im: Image.Image, white_thresh: int = 236, chroma_max: int = 16) -> Image.Image:
    im_c = cell_im.copy().convert("RGBA")
    px = im_c.load()
    iw, ih = im_c.size
    for y in range(ih):
        for x in range(iw):
            r, g, b, a = px[x, y]
            if r >= white_thresh and g >= white_thresh and b >= white_thresh and (max(r, g, b) - min(r, g, b)) <= chroma_max:
                px[x, y] = (0, 0, 0, 0)
    to_clear = []
    for y in range(1, ih - 1):
        for x in range(1, iw - 1):
            r, g, b, a = px[x, y]
            if a > 0 and r >= 200 and g >= 200 and b >= 200 and (max(r, g, b) - min(r, g, b)) <= 18:
                if any(px[nx, ny][3] == 0 for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))):
                    to_clear.append((x, y))
    for x, y in to_clear:
        px[x, y] = (0, 0, 0, 0)
    bbox = im_c.getbbox()
    if bbox:
        im_c = im_c.crop(bbox)
    pad = 24
    out = Image.new("RGBA", (im_c.width + pad * 2, im_c.height + pad * 2), (0, 0, 0, 0))
    out.alpha_composite(im_c, (pad, pad))
    return out


def grid_dims(n: int) -> tuple[int, int, str]:
    if n <= 4:
        return 2, 2, "1:1"
    if n <= 6:
        return 2, 3, "3:2"
    if n <= 9:
        return 3, 3, "1:1"
    raise ValueError(f"At most 9 buildings per extraction sheet (got {n})")


def main() -> None:
    ap = argparse.ArgumentParser(description="Extract buildings from a tactical map PNG into transparent RGBA cutouts.")
    ap.add_argument("--spec", required=True, help="Path to battlefield spec JSON (containing map_image, group, building_defs)")
    ap.add_argument("--out-dir", required=True, help="Output directory for raw sheet, extracted RGBA PNGs, and preview")
    ap.add_argument("--map-node", default="", help="Optional existing LibTV nodeKey for the map image (skips upload)")
    ap.add_argument("--resolution", default="4K", choices=["2K", "4K"])
    ap.add_argument("--skip-generate", action="store_true", help="Skip LibTV call and only re-split existing raw PNG")
    args = ap.parse_args()

    with open(args.spec, encoding="utf-8") as f:
        spec = json.load(f)

    bdefs = spec["building_defs"]
    rows, cols, ratio = grid_dims(len(bdefs))
    os.makedirs(args.out_dir, exist_ok=True)
    raw_path = os.path.join(args.out_dir, "buildings_grid_raw.png")

    if not args.skip_generate:
        gid = ensure_group(spec.get("libtv_group", f"战棋地图-{spec['id']}"))
        map_node = args.map_node
        if not map_node:
            up = json.loads(run_cli([
                "libtv", "upload", f"map_{spec['id']}", "-g", gid, "--x", "40", "--y", "40", "-f", spec["map_image"]
            ]))
            map_node = up["nodeKey"]

        item_lines = []
        for idx, b in enumerate(bdefs):
            r, c = divmod(idx, cols)
            item_lines.append(f"{idx + 1}) 第{r + 1}行第{c + 1}列：{b['extract_desc']}（无地面底板与水面）；")
        prompt = (
            f"严格参考 {{{{Node {map_node}}}}} 中的建筑外观、像素体素画风、材质纹理、色调、2:1 正交等距视角与固定左上光照，"
            f"将地图中的 {len(bdefs)} 座独立建筑/工事完整提取出来，整齐排列在一张【{rows}行×{cols}列】的均匀网格构图中，"
            "每个单元格正中央放置 1 座完整建筑，建筑之间保留充足空白绝不重叠、绝不裁切。从左到右、从上到下依次为："
            + "".join(item_lines)
            + "【强制纯净要求】纯白 #FFFFFF 均匀单色背景，完全不要画网格线、边框、文字、编号、地面草皮、水面或地面投影阴影；"
            "每座建筑保持清晰深色像素外轮廓与独立完整底部边缘，方便直接抠出透明背景。"
        )
        created = json.loads(run_cli([
            "libtv", "node", "create", f"{spec['id']}_buildings_extract", "-g", gid, "-t", "image",
            "--left", map_node, "--prompt", prompt,
            "-s", "model=General Image 3",
            "-s", "modeType=image2image",
            "-s", f"ratio={ratio}",
            "-s", f"resolution={args.resolution}",
            "-s", "thinking=HIGH",
            "-s", "outputType=png",
        ]))
        nid = created.get("newNodeKey") or created.get("nodeKey")
        print(f"CREATED {nid}, running...", flush=True)
        run_cli(["libtv", "node", nid, "-g", gid, "--run"])
        info = json.loads(run_cli(["libtv", "node", nid, "-g", gid]))
        url = info["data"]["url"][0]
        urllib.request.urlretrieve(url, raw_path)
        print(f"SAVED raw grid: {raw_path}")

    im = Image.open(raw_path).convert("RGBA")
    cw, ch = im.width // cols, im.height // rows
    ext_dir = os.path.join(args.out_dir, "extracted")
    os.makedirs(ext_dir, exist_ok=True)

    cutouts = []
    for idx, b in enumerate(bdefs):
        r, c = divmod(idx, cols)
        cell = im.crop((c * cw, r * ch, (c + 1) * cw, (r + 1) * ch))
        clean = remove_white_bg_clean(cell)
        out_p = os.path.join(ext_dir, f"{b['name']}.png")
        clean.save(out_p)
        cutouts.append((b["name"], clean))
        print(f"EXTRACTED {out_p} ({clean.width}x{clean.height})")

    pw, ph = 520, 420
    prev = Image.new("RGBA", (pw * cols, ph * rows), (24, 28, 38, 255))
    ppx = prev.load()
    for y in range(prev.height):
        for x in range(prev.width):
            if ((x // 20) + (y // 20)) % 2 == 0:
                ppx[x, y] = (32, 37, 48, 255)
    for idx, (_, cut) in enumerate(cutouts):
        r, c = divmod(idx, cols)
        thumb = cut.copy()
        thumb.thumbnail((pw - 40, ph - 40), Image.LANCZOS)
        prev.alpha_composite(thumb, (c * pw + (pw - thumb.width) // 2, r * ph + (ph - thumb.height) // 2))
    prev_p = os.path.join(args.out_dir, "extracted_preview.png")
    prev.save(prev_p)
    print(f"PREVIEW {prev_p}")


if __name__ == "__main__":
    main()
