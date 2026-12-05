#!/usr/bin/env python3
"""Helper for the optional 4-Column Exploded Parts + Merge fallback workflow.

Subcommands (--step):
  prep-top3     Crop 3 reference characters (either from a row of an MxN sheet or 3 explicit files)
                and lay them out bottom-aligned at top-center of Columns 1-3 on a 16:9 canvas,
                leaving the lower zone and Column 4 cleanly empty.
  box-col4      Draw red top (merged character) and bottom (5-row exploded parts) guide boxes in
                Column 4 of the Step-1 generated 4-column parts table.
  extract-col4  Extract Column 4's merged full-body character as a clean transparent RGBA PNG,
                save Column 4's parts panel, and optionally slice each separated part into
                individual transparent PNGs (--slice-parts) for Spine / Live2D / Unity import.
"""

import argparse
import json
import os
from typing import List, Tuple

import numpy as np
from PIL import Image, ImageDraw


def border_flood_remove_bg(rgb: np.ndarray, bg: np.ndarray, tol: int = 32) -> np.ndarray:
    """Return RGBA array with exterior background keyed out via 4-connected border flood-fill."""
    h, w = rgb.shape[:2]
    dist = np.abs(rgb.astype(int) - bg.astype(int)).sum(axis=2)
    is_bg = dist <= tol

    vis = np.zeros((h, w), dtype=bool)
    stack: List[Tuple[int, int]] = []
    for y in range(h):
        if is_bg[y, 0]:
            stack.append((y, 0))
        if is_bg[y, w - 1]:
            stack.append((y, w - 1))
    for x in range(w):
        if is_bg[0, x]:
            stack.append((0, x))
        if is_bg[h - 1, x]:
            stack.append((h - 1, x))

    while stack:
        y, x = stack.pop()
        if vis[y, x]:
            continue
        vis[y, x] = True
        if y > 0 and is_bg[y - 1, x] and not vis[y - 1, x]:
            stack.append((y - 1, x))
        if y + 1 < h and is_bg[y + 1, x] and not vis[y + 1, x]:
            stack.append((y + 1, x))
        if x > 0 and is_bg[y, x - 1] and not vis[y, x - 1]:
            stack.append((y, x - 1))
        if x + 1 < w and is_bg[y, x + 1] and not vis[y, x + 1]:
            stack.append((y, x + 1))

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[:, :, :3] = rgb
    rgba[:, :, 3] = np.where(vis, 0, 255).astype(np.uint8)
    return rgba


def connected_components(mask: np.ndarray) -> List[List[Tuple[int, int]]]:
    h, w = mask.shape
    vis = np.zeros((h, w), dtype=bool)
    comps: List[List[Tuple[int, int]]] = []
    for y in range(h):
        for x in range(w):
            if mask[y, x] and not vis[y, x]:
                comp: List[Tuple[int, int]] = []
                stack = [(y, x)]
                while stack:
                    cy, cx = stack.pop()
                    if vis[cy, cx]:
                        continue
                    vis[cy, cx] = True
                    comp.append((cy, cx))
                    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not vis[ny, nx]:
                            stack.append((ny, nx))
                comps.append(comp)
    return comps


def trim_rgba(rgba: np.ndarray, pad: int = 2) -> Image.Image:
    ys, xs = np.where(rgba[:, :, 3] > 0)
    if len(xs) == 0:
        return Image.fromarray(rgba)
    h, w = rgba.shape[:2]
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(w, int(xs.max()) + 1 + pad)
    y1 = min(h, int(ys.max()) + 1 + pad)
    return Image.fromarray(rgba[y0:y1, x0:x1])


def sample_bg(arr: np.ndarray) -> np.ndarray:
    h, w = arr.shape[:2]
    corners = np.array([arr[2, 2], arr[2, w - 3], arr[h - 3, 2], arr[h - 3, w - 3]])
    return np.median(corners, axis=0).astype(np.uint8)


def crop_3_from_sheet_row(sheet_path: str, rows: int, cols: int, row_idx: int, tol: int = 25) -> Tuple[List[Image.Image], np.ndarray]:
    """Slice the first 3 sprites from a 1-based row of an MxN sheet using valley detection."""
    im = Image.open(sheet_path).convert("RGB")
    arr = np.array(im)
    h, w = arr.shape[:2]
    bg = sample_bg(arr)

    y0 = int(round((row_idx - 1) * h / rows))
    y1 = int(round(row_idx * h / rows))
    # Search across the first 3.5 column widths
    x_max = min(w, int(round(3.4 * w / cols)))
    strip = arr[max(0, y0 - 4) : min(h, y1 + 4), :x_max]
    diff = np.abs(strip.astype(int) - bg.astype(int)).sum(axis=2) > tol
    col_counts = diff.sum(axis=0)

    # Find exact vertical valleys around 1*col_w and 2*col_w
    cw = w / cols
    c1_lo, c1_hi = max(1, int(cw * 0.80)), min(strip.shape[1] - 1, int(cw * 1.35))
    c2_lo, c2_hi = max(1, int(cw * 1.80)), min(strip.shape[1] - 1, int(cw * 2.35))
    c3_hi = min(strip.shape[1], int(cw * 3.30))
    cut1 = c1_lo + int(np.argmin(col_counts[c1_lo:c1_hi]))
    cut2 = c2_lo + int(np.argmin(col_counts[c2_lo:c2_hi]))

    sprites: List[Image.Image] = []
    for sx0, sx1 in ((0, cut1), (cut1, cut2), (cut2, c3_hi)):
        sub = strip[:, sx0:sx1]
        sdiff = np.abs(sub.astype(int) - bg.astype(int)).sum(axis=2) > tol
        ys, xs = np.where(sdiff)
        if len(xs) == 0:
            raise RuntimeError(f"Empty sprite slice in row {row_idx} x=({sx0}..{sx1}). Pass --chars explicitly instead.")
        sy0, sy1 = max(0, int(ys.min()) - 2), min(sub.shape[0], int(ys.max()) + 3)
        rx0, rx1 = max(0, int(xs.min()) - 2), min(sub.shape[1], int(xs.max()) + 3)
        sprites.append(Image.fromarray(sub[sy0:sy1, rx0:rx1]))
    return sprites, bg


def step_prep_top3(args: argparse.Namespace) -> None:
    if args.chars:
        paths = [p.strip() for p in args.chars.split(",") if p.strip()]
        if len(paths) != 3:
            raise ValueError("--chars must provide exactly 3 comma-separated image paths.")
        sprites = [Image.open(p).convert("RGB") for p in paths]
        bg = sample_bg(np.array(sprites[0]))
    elif args.sheet:
        sprites, bg = crop_3_from_sheet_row(args.sheet, args.rows, args.cols, args.row)
    else:
        raise ValueError("Provide either --sheet (with --rows/--cols/--row) or --chars a.png,b.png,c.png.")

    cw, ch = args.width, args.height
    canvas = Image.new("RGB", (cw, ch), tuple(int(c) for c in bg))
    draw = ImageDraw.Draw(canvas)

    col_w = cw // 4
    div_y = int(round(ch * 0.339))
    div_col = tuple(max(0, int(c) - 27) for c in bg)
    for c in range(1, 4):
        draw.line([(c * col_w, 16), (c * col_w, ch - 16)], fill=div_col, width=2)
    draw.line([(16, div_y), (cw - 16, div_y)], fill=div_col, width=2)

    # Normalize the 3 characters cleanly into the top zone (max height = 78% of div_y, bottom-aligned)
    max_h = int(div_y * 0.78)
    max_w = int(col_w * 0.72)
    ref_h = max(sp.height for sp in sprites)
    scale = min(max_h / max(1, ref_h), max_w / max(1, max(sp.width for sp in sprites)))
    foot_y = div_y - 14

    for idx, sp in enumerate(sprites):
        nw, nh = max(1, int(round(sp.width * scale))), max(1, int(round(sp.height * scale)))
        sp_up = sp.resize((nw, nh), Image.LANCZOS)
        cx = idx * col_w + col_w // 2
        canvas.paste(sp_up, (cx - nw // 2, foot_y - nh))

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    canvas.save(args.out)
    print(f"Saved 4-col Step-1 layout canvas ({cw}x{ch}) -> {args.out}")


def step_box_col4(args: argparse.Namespace) -> None:
    im = Image.open(args.step1_sheet).convert("RGB")
    w, h = im.size
    top_box = (int(w * 0.785), int(h * 0.045), int(w * 0.965), int(h * 0.320))
    bot_box = (int(w * 0.768), int(h * 0.362), int(w * 0.985), int(h * 0.962))

    boxed = im.copy()
    draw = ImageDraw.Draw(boxed)
    thick = max(3, int(round(w / 420)))
    for d in range(thick):
        draw.rectangle([top_box[0] + d, top_box[1] + d, top_box[2] - d, top_box[3] - d], outline=(230, 45, 45))
        draw.rectangle([bot_box[0] + d, bot_box[1] + d, bot_box[2] - d, bot_box[3] - d], outline=(230, 45, 45))

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    boxed.save(args.out)

    meta = {
        "step1_size": [w, h],
        "top_box_rel": [top_box[0] / w, top_box[1] / h, top_box[2] / w, top_box[3] / h],
        "bot_box_rel": [bot_box[0] / w, bot_box[1] / h, bot_box[2] / w, bot_box[3] / h],
    }
    meta_path = os.path.splitext(args.out)[0] + ".meta.json"
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    print(f"Saved Col-4 boxed Step-2 input -> {args.out} (meta={meta_path})")


def step_extract_col4(args: argparse.Namespace) -> None:
    im = Image.open(args.step2_sheet).convert("RGB")
    w, h = im.size
    os.makedirs(args.out_dir, exist_ok=True)

    # 1) Full Column 4 crop
    x_col4 = int(w * 0.754)
    y_div = int(h * 0.339)
    im.crop((x_col4, 0, w, h)).save(os.path.join(args.out_dir, f"{args.prefix}_col4_full.png"))

    # 2) Top merged character -> clean transparent RGBA PNG
    top_crop = im.crop((x_col4, 0, w, int(h * 0.334)))
    top_arr = np.array(top_crop)
    bg = sample_bg(top_arr)
    top_rgba = border_flood_remove_bg(top_arr, bg, tol=args.tol)
    comps = connected_components(top_rgba[:, :, 3] > 0)
    if comps:
        max_sz = max(len(c) for c in comps)
        keep = np.zeros(top_rgba.shape[:2], dtype=bool)
        th, tw = top_rgba.shape[:2]
        for c in comps:
            if len(c) >= max(24, int(max_sz * 0.015)):
                ys = [p[0] for p in c]
                xs = [p[1] for p in c]
                touches = (min(ys) <= 2) or (max(ys) >= th - 3) or (min(xs) <= 2) or (max(xs) >= tw - 3)
                if touches and len(c) < max_sz * 0.18:
                    continue
                for py, px in c:
                    keep[py, px] = True
        top_rgba[~keep, 3] = 0
    merged_sp = trim_rgba(top_rgba, pad=3)
    merged_path = os.path.join(args.out_dir, f"{args.prefix}_merged_rgba.png")
    merged_sp.save(merged_path)
    print(f"Extracted merged character RGBA -> {merged_path} ({merged_sp.width}x{merged_sp.height})")

    # 3) Bottom parts panel
    bot_crop = im.crop((x_col4, y_div + 6, w, h))
    bot_path = os.path.join(args.out_dir, f"{args.prefix}_parts_panel.png")
    bot_crop.save(bot_path)
    print(f"Saved parts panel -> {bot_path}")

    # 4) Optional individual transparent part slicing (reading order: top-to-bottom rows, left-to-right)
    if args.slice_parts:
        bot_arr = np.array(bot_crop)
        bot_bg = sample_bg(bot_arr)
        bot_rgba = border_flood_remove_bg(bot_arr, bot_bg, tol=args.tol)
        p_comps = [c for c in connected_components(bot_rgba[:, :, 3] > 0) if len(c) >= args.min_part_area]
        # Compute bbox of each part and sort into visual rows (cluster by y_center within 7% of panel height)
        parts_info = []
        for c in p_comps:
            ys = [p[0] for p in c]
            xs = [p[1] for p in c]
            parts_info.append((min(ys), min(xs), max(ys), max(xs), c))
        # Group into horizontal rows by top-y proximity
        row_tol = max(24, int(bot_crop.height * 0.08))
        parts_info.sort(key=lambda t: (t[0] // row_tol, t[1]))

        parts_dir = os.path.join(args.out_dir, f"{args.prefix}_parts")
        os.makedirs(parts_dir, exist_ok=True)
        for idx, (y0, x0, y1, x1, comp) in enumerate(parts_info, 1):
            sub = np.zeros((y1 - y0 + 1, x1 - x0 + 1, 4), dtype=np.uint8)
            for py, px in comp:
                sub[py - y0, px - x0] = bot_rgba[py, px]
            p_im = trim_rgba(sub, pad=2)
            p_im.save(os.path.join(parts_dir, f"part_{idx:02d}.png"))
        print(f"Sliced {len(parts_info)} transparent parts -> {parts_dir}")


def main() -> None:
    ap = argparse.ArgumentParser(description="4-Column Exploded Parts + Merge helper for npc-style-slot-transfer.")
    ap.add_argument("--step", required=True, choices=["prep-top3", "box-col4", "extract-col4"])
    # prep-top3 args
    ap.add_argument("--sheet", default="", help="Source MxN sheet to crop 3 characters from (prep-top3).")
    ap.add_argument("--rows", type=int, default=5, help="Sheet rows (prep-top3, default 5).")
    ap.add_argument("--cols", type=int, default=8, help="Sheet cols (prep-top3, default 8).")
    ap.add_argument("--row", type=int, default=5, help="1-based row to crop 3 chars from (prep-top3, default 5).")
    ap.add_argument("--chars", default="", help="Alternative: 3 comma-separated character image paths (prep-top3).")
    ap.add_argument("--width", type=int, default=1280, help="Canvas width for prep-top3 (default 1280).")
    ap.add_argument("--height", type=int, default=720, help="Canvas height for prep-top3 (default 720).")
    # box-col4 args
    ap.add_argument("--step1-sheet", default="", help="Step-1 generated 4-col sheet PNG (box-col4).")
    ap.add_argument("--out", default="", help="Output PNG path (prep-top3 / box-col4).")
    # extract-col4 args
    ap.add_argument("--step2-sheet", default="", help="Step-2 generated 4-col sheet PNG (extract-col4).")
    ap.add_argument("--out-dir", default=".", help="Output directory (extract-col4).")
    ap.add_argument("--prefix", default="char", help="Filename prefix (extract-col4).")
    ap.add_argument("--tol", type=int, default=32, help="Background flood-fill RGB tolerance (default 32).")
    ap.add_argument("--slice-parts", action="store_true", help="Also slice each bottom part into separate RGBA PNGs.")
    ap.add_argument("--min-part-area", type=int, default=220, help="Min pixel area for sliced parts (default 220).")
    args = ap.parse_args()

    if args.step == "prep-top3":
        if not args.out:
            raise ValueError("--out is required for prep-top3.")
        step_prep_top3(args)
    elif args.step == "box-col4":
        if not args.step1_sheet or not args.out:
            raise ValueError("--step1-sheet and --out are required for box-col4.")
        step_box_col4(args)
    elif args.step == "extract-col4":
        if not args.step2_sheet:
            raise ValueError("--step2-sheet is required for extract-col4.")
        step_extract_col4(args)


if __name__ == "__main__":
    main()
