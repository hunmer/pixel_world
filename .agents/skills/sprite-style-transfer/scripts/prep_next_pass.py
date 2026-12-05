#!/usr/bin/env python3
"""Prepare inputs for Iterative Multi-Pass Style Sampling (Pass N -> Pass N+1).

Given a Pass-N generated full sheet and either a `.meta.json` (from make_slot_ref.py)
or an explicit normalized target box `--box-rel x0,y0,x1,y1`, this script:
  1. Cleanly extracts the Pass-N generated character from the target slot (stripping any
     neighboring-sprite fragments touching the outer crop borders) and saves it padded on
     the sheet's local background as `--out-char`.
  2. Erases the target slot on the Pass-N sheet cleanly back to the local background color
     and draws a crisp red guide box sized to match the surrounding characters as `--out-sheet`.
"""

import argparse
import json
import os
from typing import List, Tuple

import numpy as np
from PIL import Image, ImageDraw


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


def sample_border_bg(arr: np.ndarray) -> np.ndarray:
    h, w = arr.shape[:2]
    pts = [arr[4, 4], arr[4, w - 5], arr[h - 5, 4], arr[h - 5, w - 5]]
    return np.median(np.array(pts), axis=0).astype(np.uint8)


def main() -> None:
    ap = argparse.ArgumentParser(description="Prepare next-pass character crop + re-boxed sheet for iterative sampling.")
    ap.add_argument("--input", required=True, help="Pass-N generated full sheet PNG/JPG.")
    ap.add_argument("--out-char", required=True, help="Output path for extracted Pass-N character reference PNG.")
    ap.add_argument("--out-sheet", required=True, help="Output path for erased + red-boxed sheet PNG for Pass N+1.")
    ap.add_argument("--meta", default="", help="Optional .meta.json from make_slot_ref.py containing box_rel.")
    ap.add_argument("--box-rel", default="", help="Optional normalized target box 'x0,y0,x1,y1' in [0,1] (overrides --meta).")
    ap.add_argument("--tol", type=int, default=26, help="RGB Manhattan diff threshold from background (default 26).")
    ap.add_argument("--pad", type=int, default=32, help="Padding around extracted character reference (default 32).")
    ap.add_argument("--box-width", type=int, default=0, help="Red box thickness in pixels (0 = auto scale by width).")
    args = ap.parse_args()

    im = Image.open(args.input).convert("RGB")
    arr = np.array(im)
    h, w = arr.shape[:2]
    bg = sample_border_bg(arr)

    if args.box_rel:
        rx0, ry0, rx1, ry1 = [float(p.strip()) for p in args.box_rel.split(",")]
    elif args.meta and os.path.exists(args.meta):
        with open(args.meta, "r", encoding="utf-8") as f:
            meta = json.load(f)
        rx0, ry0, rx1, ry1 = meta["box_rel"]
    else:
        raise ValueError("Provide either --meta <file.meta.json> or --box-rel x0,y0,x1,y1.")

    bx0 = max(2, int(round(rx0 * w)))
    by0 = max(2, int(round(ry0 * h)))
    bx1 = min(w - 3, int(round(rx1 * w)))
    by1 = min(h - 3, int(round(ry1 * h)))

    # 1) Extract Pass-N character cleanly from inside the box (dropping tiny neighbor fragments touching edges)
    sub = arr[by0:by1, bx0:bx1].copy()
    sh, sw = sub.shape[:2]
    # Sample local bg from corners of the sub-crop (falls back to sheet bg if corners are occupied)
    sub_corners = np.array([sub[2, 2], sub[2, sw - 3], sub[sh - 3, 2], sub[sh - 3, sw - 3]])
    corner_dists = np.abs(sub_corners.astype(int) - bg.astype(int)).sum(axis=1)
    local_bg = np.median(sub_corners[corner_dists < 45], axis=0).astype(np.uint8) if (corner_dists < 45).any() else bg

    fg = np.abs(sub.astype(int) - local_bg.astype(int)).sum(axis=2) > args.tol
    comps = connected_components(fg)
    clean_sub = np.full_like(sub, local_bg)
    if comps:
        max_sz = max(len(c) for c in comps)
        for c in comps:
            ys = [p[0] for p in c]
            xs = [p[1] for p in c]
            touches = (min(ys) <= 1) or (max(ys) >= sh - 2) or (min(xs) <= 1) or (max(xs) >= sw - 2)
            # Drop small neighboring-character fragments touching outer crop borders
            if touches and len(c) < max_sz * 0.12:
                continue
            if len(c) < max(12, int(max_sz * 0.004)):
                continue
            for py, px in c:
                clean_sub[py, px] = sub[py, px]

    fg_clean = np.abs(clean_sub.astype(int) - local_bg.astype(int)).sum(axis=2) > args.tol
    ys, xs = np.where(fg_clean)
    if len(xs) > 0:
        cx0, cy0, cx1, cy1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
        char_crop = clean_sub[cy0:cy1, cx0:cx1]
    else:
        char_crop = sub

    p = args.pad
    char_canvas = Image.new("RGB", (char_crop.shape[1] + 2 * p, char_crop.shape[0] + 2 * p), tuple(int(c) for c in local_bg))
    char_canvas.paste(Image.fromarray(char_crop), (p, p))
    os.makedirs(os.path.dirname(os.path.abspath(args.out_char)), exist_ok=True)
    char_canvas.save(args.out_char)

    # 2) Erase target slot cleanly on sheet and redraw crisp red guide box
    sheet_out = im.copy()
    sd = ImageDraw.Draw(sheet_out)
    sd.rectangle([bx0, by0, bx1, by1], fill=tuple(int(c) for c in local_bg))
    thick = args.box_width if args.box_width > 0 else max(3, int(round(w / 360)))
    for d in range(thick):
        sd.rectangle([bx0 + d, by0 + d, bx1 - d, by1 - d], outline=(235, 40, 40))

    os.makedirs(os.path.dirname(os.path.abspath(args.out_sheet)), exist_ok=True)
    sheet_out.save(args.out_sheet)
    print(f"Saved Pass-N character ref -> {args.out_char} ({char_canvas.size[0]}x{char_canvas.size[1]})")
    print(f"Saved Pass-N+1 boxed sheet -> {args.out_sheet} (box=({bx0},{by0},{bx1},{by1}), bg={tuple(int(c) for c in local_bg)})")


if __name__ == "__main__":
    main()
