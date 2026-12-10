#!/usr/bin/env python3
"""Generate an isometric 2:1 diamond/rectangular grid base image for General Image 3 tactical maps.

Example:
  python make_grid_base.py --cols 56 --rows 56 --width 3840 --height 2160 -o grid_56x56.png
  python make_grid_base.py --cols 168 --rows 168 --width 7680 --height 4320 -o grid_168x168.png
"""
from __future__ import annotations

import argparse
import os
from PIL import Image, ImageDraw


def make_grid(cols: int, rows: int, width: int, height: int, out_path: str, margin_ratio: float = 0.10, slab: int = 0) -> None:
    if slab <= 0:
        slab = max(28, int(height * 0.025))

    # Diamond bounding box in iso(u, v) where u in [0, cols], v in [0, rows]:
    # x span = (cols + rows) * tw, y span = (cols + rows) * th, with tw = 2 * th
    total_steps = cols + rows
    usable_h = height * (1.0 - 2.0 * margin_ratio) - slab
    usable_w = width * (1.0 - 2.0 * margin_ratio)
    th = min(usable_h / total_steps, usable_w / (2.0 * total_steps))
    tw = 2.0 * th

    # Center horizontally and vertically (including slab thickness)
    min_x = -rows * tw
    max_x = cols * tw
    cx = width / 2.0 - (min_x + max_x) / 2.0
    total_h = total_steps * th + slab
    top_y = (height - total_h) / 2.0

    img = Image.new("RGB", (width, height), (14, 18, 26))
    draw = ImageDraw.Draw(img)

    def iso(u: int, v: int):
        return (cx + (u - v) * tw, top_y + (u + v) * th)

    p_left = iso(0, rows)
    p_bot = iso(cols, rows)
    p_right = iso(cols, 0)
    draw.polygon(
        [p_left, p_bot, (p_bot[0], p_bot[1] + slab), (p_left[0], p_left[1] + slab)],
        fill=(58, 64, 76),
        outline=(30, 34, 42),
    )
    draw.polygon(
        [p_bot, p_right, (p_right[0], p_right[1] + slab), (p_bot[0], p_bot[1] + slab)],
        fill=(42, 47, 58),
        outline=(30, 34, 42),
    )

    for u in range(cols):
        for v in range(rows):
            pts = [iso(u, v), iso(u + 1, v), iso(u + 1, v + 1), iso(u, v + 1)]
            fill = (165, 174, 186) if (u + v) % 2 == 0 else (142, 151, 164)
            draw.polygon(pts, fill=fill, outline=(90, 98, 110))

    draw.polygon([iso(0, 0), iso(cols, 0), iso(cols, rows), iso(0, rows)], outline=(220, 228, 240))

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    img.save(out_path)
    print(f"SAVED {out_path} ({width}x{height}, {cols}x{rows} tiles, tile={tw*2:.1f}x{th*2:.1f}px)")


def main() -> None:
    ap = argparse.ArgumentParser(description="Generate an isometric grid base template for tactical map generation.")
    ap.add_argument("--cols", type=int, default=56, help="Grid columns (U axis, default: 56)")
    ap.add_argument("--rows", type=int, default=0, help="Grid rows (V axis, default: same as --cols)")
    ap.add_argument("--width", type=int, default=3840, help="Output width px (default: 3840; use 7680 for >=168 grids)")
    ap.add_argument("--height", type=int, default=2160, help="Output height px (default: 2160; use 4320 for >=168 grids)")
    ap.add_argument("--margin", type=float, default=0.10, help="Safe margin ratio per edge (default: 0.10)")
    ap.add_argument("--slab", type=int, default=0, help="Base slab thickness px (0 = auto)")
    ap.add_argument("-o", "--output", required=True, help="Output PNG path")
    args = ap.parse_args()

    rows = args.rows if args.rows > 0 else args.cols
    make_grid(args.cols, rows, args.width, args.height, args.output, args.margin, args.slab)


if __name__ == "__main__":
    main()
