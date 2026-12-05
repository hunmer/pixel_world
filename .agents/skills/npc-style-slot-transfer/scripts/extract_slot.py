#!/usr/bin/env python3
"""Extract the newly generated character from the target slot of a generated NPC sheet,
remove the sheet background cleanly via border flood-fill, optionally snap/downscale
to native pixel-art resolution, and render a side-by-side verification preview.
"""

import argparse
import json
import os
from typing import List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw


def border_flood_remove_bg(rgb: np.ndarray, bg: np.ndarray, tol: int = 34) -> np.ndarray:
    """Return RGBA array with exterior background keyed out via 4-connected border flood-fill."""
    h, w = rgb.shape[:2]
    dist = np.abs(rgb.astype(int) - bg.astype(int)).sum(axis=2)
    is_bg_cand = dist <= tol

    vis = np.zeros((h, w), dtype=bool)
    stack: List[Tuple[int, int]] = []
    for y in range(h):
        if is_bg_cand[y, 0]:
            stack.append((y, 0))
        if is_bg_cand[y, w - 1]:
            stack.append((y, w - 1))
    for x in range(w):
        if is_bg_cand[0, x]:
            stack.append((0, x))
        if is_bg_cand[h - 1, x]:
            stack.append((h - 1, x))

    while stack:
        y, x = stack.pop()
        if vis[y, x]:
            continue
        vis[y, x] = True
        if y > 0 and is_bg_cand[y - 1, x] and not vis[y - 1, x]:
            stack.append((y - 1, x))
        if y + 1 < h and is_bg_cand[y + 1, x] and not vis[y + 1, x]:
            stack.append((y + 1, x))
        if x > 0 and is_bg_cand[y, x - 1] and not vis[y, x - 1]:
            stack.append((y, x - 1))
        if x + 1 < w and is_bg_cand[y, x + 1] and not vis[y, x + 1]:
            stack.append((y, x + 1))

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[:, :, :3] = rgb
    rgba[:, :, 3] = np.where(vis, 0, 255).astype(np.uint8)
    return rgba


def keep_largest_component(rgba: np.ndarray, min_ratio: float = 0.015) -> np.ndarray:
    """Drop tiny stray pixels (e.g. neighboring sprite foot tips near crop top edge)."""
    alpha = rgba[:, :, 3] > 0
    h, w = alpha.shape
    vis = np.zeros((h, w), dtype=bool)
    comps: List[List[Tuple[int, int]]] = []
    for y in range(h):
        for x in range(w):
            if alpha[y, x] and not vis[y, x]:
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
                        if 0 <= ny < h and 0 <= nx < w and alpha[ny, nx] and not vis[ny, nx]:
                            stack.append((ny, nx))
                comps.append(comp)
    if not comps:
        return rgba
    max_sz = max(len(c) for c in comps)
    keep_mask = np.zeros((h, w), dtype=bool)
    for c in comps:
        if len(c) >= max(16, int(max_sz * min_ratio)):
            # Drop small neighboring-sprite fragments touching any of the 4 outer crop borders
            ys = [p[0] for p in c]
            xs = [p[1] for p in c]
            touches_border = (min(ys) <= 2) or (max(ys) >= h - 3) or (min(xs) <= 2) or (max(xs) >= w - 3)
            if touches_border and len(c) < max_sz * 0.18:
                continue
            for py, px in c:
                keep_mask[py, px] = True
    out = rgba.copy()
    out[~keep_mask, 3] = 0
    return out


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


def main() -> None:
    ap = argparse.ArgumentParser(description="Extract transparent target-slot sprite from a generated NPC sheet.")
    ap.add_argument("--input", required=True, help="Generated full sheet PNG/JPG path.")
    ap.add_argument("--out", required=True, help="Output transparent RGBA sprite PNG path.")
    ap.add_argument("--meta", default="", help="Companion .meta.json from make_slot_ref.py (recommended).")
    ap.add_argument("--rows", type=int, default=3, help="Grid rows if --meta is omitted.")
    ap.add_argument("--cols", type=int, default=3, help="Grid cols if --meta is omitted.")
    ap.add_argument("--target-slot", default="3,3", help="1-based 'row,col' if --meta is omitted.")
    ap.add_argument("--tol", type=int, default=38, help="RGB Manhattan tolerance for background flood-fill (default 38).")
    ap.add_argument("--pad", type=int, default=2, help="Transparent padding around trimmed sprite (default 2).")
    ap.add_argument("--native-height", type=int, default=0, help="If >0, downscale sprite to this native pixel height (NEAREST).")
    ap.add_argument("--native-auto", action="store_true", help="Downscale to match reference sheet's native NPC height from --meta.")
    ap.add_argument("--canvas", default="", help="Optional 'WxH' fixed canvas, bottom-centered (e.g. 64x64).")
    ap.add_argument("--preview", default="", help="Optional side-by-side preview PNG against reference NPCs.")
    args = ap.parse_args()

    im = Image.open(args.input).convert("RGB")
    w, h = im.size
    meta = None
    if args.meta and os.path.exists(args.meta):
        with open(args.meta, "r", encoding="utf-8") as f:
            meta = json.load(f)
        rx0, ry0, rx1, ry1 = meta["box_rel"]
        # Slightly expand crop bounds (+1.5% margin) in case sprite slightly extends past box
        mx, my = 0.015, 0.015
        cx0 = max(0, int((rx0 - mx) * w))
        cy0 = max(0, int((ry0 - my) * h))
        cx1 = min(w, int((rx1 + mx) * w))
        cy1 = min(h, int((ry1 + my) * h))
    else:
        tr, tc = [int(p.strip()) for p in args.target_slot.split(",")]
        cx0 = int((tc - 1) * w / args.cols)
        cy0 = int((tr - 1) * h / args.rows)
        cx1 = int(tc * w / args.cols)
        cy1 = int(tr * h / args.rows)

    crop = im.crop((cx0, cy0, cx1, cy1))
    arr = np.array(crop)
    ch, cw = arr.shape[:2]
    # Sample actual generated background from the 4 corners of the crop
    corners = np.array([arr[2, 2], arr[2, cw - 3], arr[ch - 3, 2], arr[ch - 3, cw - 3]])
    bg = np.median(corners, axis=0).astype(np.uint8)

    rgba = border_flood_remove_bg(arr, bg, tol=args.tol)
    rgba = keep_largest_component(rgba)
    sprite = trim_rgba(rgba, pad=args.pad)

    # Optional native pixel-art downscale
    target_h = args.native_height
    if args.native_auto and meta:
        target_h = int(round(meta.get("median_npc_native_height", 48)))
    if target_h > 0 and sprite.height > target_h:
        scale = target_h / sprite.height
        new_w = max(1, int(round(sprite.width * scale)))
        sprite = sprite.resize((new_w, target_h), Image.NEAREST)

    # Optional fixed canvas (bottom-center)
    if args.canvas:
        cw_out, ch_out = [int(p) for p in args.canvas.lower().split("x")]
        canvas = Image.new("RGBA", (cw_out, ch_out), (0, 0, 0, 0))
        sp = sprite
        if sp.width > cw_out or sp.height > ch_out:
            sp.thumbnail((cw_out, ch_out), Image.NEAREST)
        canvas.paste(sp, ((cw_out - sp.width) // 2, ch_out - sp.height), sp)
        sprite = canvas

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    sprite.save(args.out)
    print(f"Extracted transparent sprite -> {args.out} ({sprite.width}x{sprite.height})")

    # Optional side-by-side preview against reference sheet sprites
    if args.preview and meta and os.path.exists(meta.get("sheet", "")):
        ref_im = Image.open(meta["sheet"]).convert("RGB")
        ref_arr = np.array(ref_im)
        ref_bg = np.array(meta["bg_rgb"], dtype=np.uint8)
        samples: List[Image.Image] = []
        for slot_k, bbox in list(meta.get("occupied_slots_px", {}).items())[-2:]:
            x0, y0, x1, y1 = bbox
            sub = ref_arr[max(0, y0 - 4) : y1 + 5, max(0, x0 - 4) : x1 + 5]
            s_rgba = keep_largest_component(border_flood_remove_bg(sub, ref_bg, tol=28))
            samples.append(trim_rgba(s_rgba, pad=2))
        samples.append(sprite)

        # Normalize visual display height to 256px using NEAREST so pixel scale is directly comparable
        disp_h = 256
        resized = []
        for s in samples:
            r = disp_h / max(1, s.height)
            resized.append(s.resize((max(1, int(round(s.width * r))), disp_h), Image.NEAREST))

        gap = 24
        pw = sum(s.width for s in resized) + gap * (len(resized) + 1)
        ph = disp_h + 40
        prev = Image.new("RGB", (pw, ph), tuple(int(c) for c in ref_bg))
        x_cur = gap
        for s in resized:
            prev.paste(s, (x_cur, ph - 20 - s.height), s)
            x_cur += s.width + gap
        os.makedirs(os.path.dirname(os.path.abspath(args.preview)), exist_ok=True)
        prev.save(args.preview)
        print(f"Saved side-by-side preview -> {args.preview}")


if __name__ == "__main__":
    main()
