#!/usr/bin/env python3
"""Detect the isometric floating-island diamond in a generated 4K tactical map PNG,
render a labeled (x,y) grid overlay for visual inspection, and print per-cell color heuristics.

Example:
  python3 .agents/skills/battlefield-from-image/scripts/sample_grid.py \
    --image tmp/tactical_maps/map01/ch01_silver_tear_ford_32x20.png \
    --cols 16 --rows 10 \
    --out tmp/tactical_maps/map01/grid_labeled_16x10.png
"""
from __future__ import annotations

import argparse
import numpy as np
from PIL import Image, ImageDraw


def detect_diamond(arr: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    bg = arr[20, 20].astype(np.int32)
    mask = np.abs(arr.astype(np.int32) - bg).sum(axis=2) > 35
    ys, xs = np.where(mask)
    top = np.array([float(xs[np.argmin(ys)]), float(ys[np.argmin(ys)])])
    left = np.array([float(xs[np.argmin(xs)]), float(ys[np.argmin(xs)])])
    right = np.array([float(xs[np.argmax(xs)]), float(ys[np.argmax(xs)])])
    return top, right - top, left - top


def main() -> None:
    ap = argparse.ArgumentParser(description="Render labeled (x,y) isometric grid overlay and sample cells.")
    ap.add_argument("--image", required=True, help="Path to 4K tactical map PNG")
    ap.add_argument("--cols", type=int, required=True, help="Grid width (X axis, top->right)")
    ap.add_argument("--rows", type=int, required=True, help="Grid height (Y axis, top->left)")
    ap.add_argument("--out", required=True, help="Output path for labeled 1920x1080 preview PNG")
    args = ap.parse_args()

    im = Image.open(args.image).convert("RGB")
    arr = np.array(im)
    H, W, _ = arr.shape
    top, v_col, v_row = detect_diamond(arr)

    prev = im.resize((1920, 1080), Image.LANCZOS)
    sx, sy = prev.width / W, prev.height / H
    d = ImageDraw.Draw(prev)

    for c in range(args.cols + 1):
        p0 = (top + v_col * (c / args.cols)) * [sx, sy]
        p1 = (top + v_col * (c / args.cols) + v_row) * [sx, sy]
        d.line([tuple(p0), tuple(p1)], fill=(255, 80, 80), width=1)
    for r in range(args.rows + 1):
        p0 = (top + v_row * (r / args.rows)) * [sx, sy]
        p1 = (top + v_row * (r / args.rows) + v_col) * [sx, sy]
        d.line([tuple(p0), tuple(p1)], fill=(80, 220, 255), width=1)

    print(f"Detected diamond: top={top.tolist()}, v_col={v_col.tolist()}, v_row={v_row.tolist()}")
    print(f"Heuristic {args.cols}x{args.rows} terrain preview (w=water, g=grass, E=ember, S=stone, d=dirt, .=other):")
    for r in range(args.rows):
        line = []
        for c in range(args.cols):
            pt = top + v_col * ((c + 0.5) / args.cols) + v_row * ((r + 0.5) / args.rows)
            px, py = int(pt[0]), int(pt[1])
            patch = arr[max(0, py - 18):min(H, py + 18), max(0, px - 32):min(W, px + 32)]
            R, G, B = patch.mean(axis=(0, 1))
            ember = ((patch[:, :, 0].astype(int) - patch[:, :, 2].astype(int) > 55) & (patch[:, :, 0] > 110)).mean()
            if B > R + 6 and B > 85:
                ch = "w"
            elif G > R + 8 and G > B + 12:
                ch = "g"
            elif ember > 0.015:
                ch = "E"
            elif abs(R - G) < 8 and abs(G - B) < 8 and R > 100:
                ch = "S"
            elif R > B + 22 and G > B + 10 and R > 95:
                ch = "d"
            else:
                ch = "."
            line.append(ch)
            d.text((int(pt[0] * sx) - 10, int(pt[1] * sy) - 6), f"{c},{r}", fill=(255, 255, 180))
        print(f"y={r:02d}: {''.join(line)}")

    prev.save(args.out)
    print(f"SAVED {args.out}")


if __name__ == "__main__":
    main()
