#!/usr/bin/env python3
"""Batch-generate 1x4 clockwise 90-degree isometric rotation sheets for extracted buildings
using General Image 3 (ratio=4:1, 4K), remove white background, split frames, and repack
into Godot-ready 2048x512 sheets under assets/buildings/<prefix>_<name>/sheet.png.

Example:
  python3 .agents/skills/battlefield-from-image/scripts/gen_building_rotations.py \
    --spec tmp/tactical_maps/map02/spec.json \
    --extracted-dir tmp/tactical_maps/map02/buildings/extracted \
    --out-dir tmp/tactical_maps/map02/buildings/rotations \
    --archive-dir assets/buildings
"""
from __future__ import annotations

import argparse
import concurrent.futures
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
    return im_c


def repack_godot_sheet(clean_sheet: Image.Image, dst_path: str) -> None:
    out_sheet = Image.new("RGBA", (2048, 512), (0, 0, 0, 0))
    sw = clean_sheet.width // 4
    sh = clean_sheet.height
    for i in range(4):
        cell = clean_sheet.crop((i * sw, 0, (i + 1) * sw, sh))
        bbox = cell.getbbox()
        if bbox:
            cell = cell.crop(bbox)
        cell.thumbnail((460, 440), Image.LANCZOS)
        ox = i * 512 + (512 - cell.width) // 2
        oy = 468 - cell.height
        out_sheet.alpha_composite(cell, (ox, oy))
    os.makedirs(os.path.dirname(os.path.abspath(dst_path)), exist_ok=True)
    out_sheet.save(dst_path)


def main() -> None:
    ap = argparse.ArgumentParser(description="Generate 1x4 building rotation sheets via General Image 3.")
    ap.add_argument("--spec", required=True, help="Path to battlefield spec JSON")
    ap.add_argument("--extracted-dir", required=True, help="Directory with extracted single building PNGs")
    ap.add_argument("--out-dir", required=True, help="Working output directory for raw sheets, frames, and overview")
    ap.add_argument("--archive-dir", default="assets/buildings", help="Project buildings archive directory")
    ap.add_argument("--resolution", default="4K", choices=["2K", "4K"])
    ap.add_argument("--only", default="", help="Comma-separated building names to regenerate selectively")
    args = ap.parse_args()

    with open(args.spec, encoding="utf-8") as f:
        spec = json.load(f)

    prefix = spec.get("asset_prefix", spec["id"])
    bdefs = spec["building_defs"]
    only_set = {x.strip() for x in args.only.split(",") if x.strip()}
    if only_set:
        bdefs = [b for b in bdefs if b["name"] in only_set]

    os.makedirs(args.out_dir, exist_ok=True)
    gid = ensure_group(spec.get("libtv_group", f"战棋地图-{spec['id']}"))

    # 1. Sequentially upload & create nodes to prevent LibTV group membership race
    jobs = []
    for idx, b in enumerate(bdefs):
        name = b["name"]
        cut = Image.open(os.path.join(args.extracted_dir, f"{name}.png")).convert("RGBA")
        side = max(cut.width, cut.height) + 120
        wbg = Image.new("RGBA", (side, side), (255, 255, 255, 255))
        wbg.alpha_composite(cut, ((side - cut.width) // 2, (side - cut.height) // 2))
        ref_p = os.path.join(args.out_dir, f"{name}_ref.png")
        wbg.convert("RGB").save(ref_p)

        up = json.loads(run_cli(["libtv", "upload", f"ref_{prefix}_{name}", "-g", gid, "--x", str(40 + idx * 300), "--y", "900", "-f", ref_p]))
        ref_nid = up["nodeKey"]

        views = b.get(
            "rotation_views",
            "第1格：与参考图完全一致朝向；第2格：俯视顺时针旋转90°；第3格：顺时针旋转180°背面视角；第4格：顺时针旋转270°。",
        )
        prompt = (
            f"严格保持 {{{{Node {ref_nid}}}}} 中【{b['cn_name']}：{b['extract_desc']}】的完全一致的像素体素画风、材质纹理、结构细节、比例尺度、"
            "2:1 正交等距俯视角与固定左上光照，生成一张【1行×4列（水平4等分）】的等距建筑四面旋转精灵表（Sprite Sheet），"
            f"从左到右依次展示该同一座建筑每隔 90° 顺时针旋转后的 4 个方向视图：{views}"
            "【严格一致性】4格必须尺寸完全一致、底端基准线齐平、水平均匀居中分布且彼此留有清晰空白、绝不重叠、绝不裁切、绝不水平镜像偷懒，保证真实的 3D 结构转面逻辑。"
            "【强制纯净要求】纯白 #FFFFFF 单色背景，无网格线、无边框、无文字、无箭头编号、无地面底板、无投影阴影，每格保持清晰深色像素外轮廓。"
        )
        created = json.loads(run_cli([
            "libtv", "node", "create", f"rot4_{prefix}_{name}", "-g", gid, "-t", "image",
            "--left", ref_nid, "--prompt", prompt,
            "-s", "model=General Image 3",
            "-s", "modeType=image2image",
            "-s", "ratio=4:1",
            "-s", f"resolution={args.resolution}",
            "-s", "thinking=HIGH",
            "-s", "outputType=png",
        ]))
        nid = created.get("newNodeKey") or created.get("nodeKey")
        print(f"CREATED rot4_{prefix}_{name} -> {nid}", flush=True)
        jobs.append((name, nid))

    # 2. Run all nodes in parallel
    def run_one(item: tuple[str, str]) -> tuple[str, str]:
        name, nid = item
        run_cli(["libtv", "node", nid, "-g", gid, "--run"])
        info = json.loads(run_cli(["libtv", "node", nid, "-g", gid]))
        url = info["data"]["url"][0]
        raw_p = os.path.join(args.out_dir, f"{name}_4dir_raw.png")
        urllib.request.urlretrieve(url, raw_p)
        print(f"DONE {name} -> {raw_p}", flush=True)
        return name, raw_p

    with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, max(1, len(jobs)))) as ex:
        results = list(ex.map(run_one, jobs))

    # 3. Cutout, split frames, repack to assets/buildings/<prefix>_<name>/sheet.png, and build overview
    overview_rows = []
    for name, raw_p in results:
        im = Image.open(raw_p).convert("RGBA")
        clean_sheet = remove_white_bg_clean(im)
        sheet_p = os.path.join(args.out_dir, f"{name}_4dir_sheet.png")
        clean_sheet.save(sheet_p)

        bdir = os.path.join(args.out_dir, name)
        os.makedirs(bdir, exist_ok=True)
        cw, ch = clean_sheet.width // 4, clean_sheet.height
        for d in range(4):
            cell = clean_sheet.crop((d * cw, 0, (d + 1) * cw, ch))
            bbox = cell.getbbox()
            if bbox:
                cell = cell.crop(bbox)
            pad = 16
            f_im = Image.new("RGBA", (cell.width + pad * 2, cell.height + pad * 2), (0, 0, 0, 0))
            f_im.alpha_composite(cell, (pad, pad))
            f_im.save(os.path.join(bdir, f"{name}_dir{d}.png"))

        if args.archive_dir:
            dst = os.path.join(args.archive_dir, f"{prefix}_{name}", "sheet.png")
            repack_godot_sheet(clean_sheet, dst)
            print(f"ARCHIVED {dst}")

        overview_rows.append((name, clean_sheet))

    rw, rh = 1600, 400
    ov = Image.new("RGBA", (rw, rh * len(overview_rows)), (24, 28, 38, 255))
    ppx = ov.load()
    for y in range(ov.height):
        for x in range(ov.width):
            if ((x // 20) + (y // 20)) % 2 == 0:
                ppx[x, y] = (32, 37, 48, 255)
    for idx, (_, sh) in enumerate(overview_rows):
        thumb = sh.copy()
        thumb.thumbnail((rw - 40, rh - 30), Image.LANCZOS)
        ov.alpha_composite(thumb, ((rw - thumb.width) // 2, idx * rh + (rh - thumb.height) // 2))
    ov_p = os.path.join(args.out_dir, "rotations_overview.png")
    ov.save(ov_p)
    print(f"OVERVIEW {ov_p}")


if __name__ == "__main__":
    main()
