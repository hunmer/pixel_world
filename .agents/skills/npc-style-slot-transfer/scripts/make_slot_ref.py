#!/usr/bin/env python3
"""Prepare a slot-guided NPC style-transfer reference sheet (Mode A: red box, Mode B: box + extracted contour & flat color blocks).

Pure PIL + NumPy (no scipy required). Saves both the reference PNG and a companion
`<out>.meta.json` with normalized slot coordinates so `extract_slot.py` can crop
the generated result automatically regardless of output resolution (1K/2K/4K).
"""

import argparse
import json
import os
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw


def parse_hex_color(s: str) -> Tuple[int, int, int]:
    s = s.strip().lstrip("#")
    if len(s) != 6:
        raise ValueError(f"Expected 6-digit hex color, got: {s}")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def parse_slot(s: str) -> Tuple[int, int]:
    parts = [int(p.strip()) for p in s.split(",")]
    if len(parts) != 2 or parts[0] < 1 or parts[1] < 1:
        raise ValueError(f"Slot must be 'row,col' (1-based), got: {s}")
    return parts[0], parts[1]


def fill_holes(mask: np.ndarray) -> np.ndarray:
    """Pure-NumPy border flood fill to close internal holes inside a binary mask."""
    h, w = mask.shape
    inv = ~mask
    vis = np.zeros_like(mask, dtype=bool)
    stack: List[Tuple[int, int]] = []
    for y in range(h):
        if inv[y, 0]:
            stack.append((y, 0))
        if inv[y, w - 1]:
            stack.append((y, w - 1))
    for x in range(w):
        if inv[0, x]:
            stack.append((0, x))
        if inv[h - 1, x]:
            stack.append((h - 1, x))
    while stack:
        y, x = stack.pop()
        if vis[y, x]:
            continue
        vis[y, x] = True
        if y > 0 and inv[y - 1, x] and not vis[y - 1, x]:
            stack.append((y - 1, x))
        if y + 1 < h and inv[y + 1, x] and not vis[y + 1, x]:
            stack.append((y + 1, x))
        if x > 0 and inv[y, x - 1] and not vis[y, x - 1]:
            stack.append((y, x - 1))
        if x + 1 < w and inv[y, x + 1] and not vis[y, x + 1]:
            stack.append((y, x + 1))
    return ~vis


def dilate4(mask: np.ndarray) -> np.ndarray:
    out = mask.copy()
    out[1:, :] |= mask[:-1, :]
    out[:-1, :] |= mask[1:, :]
    out[:, 1:] |= mask[:, :-1]
    out[:, :-1] |= mask[:, 1:]
    return out


def keep_main_component(mask: np.ndarray) -> np.ndarray:
    """Keep only the largest 4-connected component to eliminate stray 1-pixel artifacts."""
    h, w = mask.shape
    vis = np.zeros_like(mask, dtype=bool)
    best: List[Tuple[int, int]] = []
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
                if len(comp) > len(best):
                    best = comp
    out = np.zeros_like(mask, dtype=bool)
    for y, x in best:
        out[y, x] = True
    return out


def detect_grid_cells(
    arr: np.ndarray, bg: np.ndarray, rows: int, cols: int, tol: int = 18
) -> Dict[Tuple[int, int], Optional[Tuple[int, int, int, int]]]:
    """Detect non-background sprite bounding box inside each (row, col) cell (1-based)."""
    h, w = arr.shape[:2]
    diff = np.abs(arr.astype(int) - bg.astype(int)).sum(axis=2) > tol
    cells: Dict[Tuple[int, int], Optional[Tuple[int, int, int, int]]] = {}
    for r in range(rows):
        y0 = int(round(r * h / rows))
        y1 = int(round((r + 1) * h / rows))
        for c in range(cols):
            x0 = int(round(c * w / cols))
            x1 = int(round((c + 1) * w / cols))
            sub = diff[y0:y1, x0:x1]
            if sub.sum() < 40:
                cells[(r + 1, c + 1)] = None
            else:
                sub_main = keep_main_component(sub)
                ys, xs = np.where(sub_main)
                cells[(r + 1, c + 1)] = (
                    int(x0 + xs.min()),
                    int(y0 + ys.min()),
                    int(x0 + xs.max()),
                    int(y0 + ys.max()),
                )
    return cells


def compute_target_box(
    cells: Dict[Tuple[int, int], Optional[Tuple[int, int, int, int]]],
    target: Tuple[int, int],
    rows: int,
    cols: int,
    w: int,
    h: int,
    pad: int = 10,
) -> Tuple[int, int, int, int]:
    """Compute a clean, grid-aligned bounding box for the target slot without touching neighbors."""
    tr, tc = target
    same_row = [b for (r, c), b in cells.items() if r == tr and c != tc and b is not None]
    same_col = [b for (r, c), b in cells.items() if c == tc and r != tr and b is not None]
    all_occ = [b for b in cells.values() if b is not None]

    # Horizontal bounds
    if same_col:
        cx = int(round(np.mean([(b[0] + b[2]) / 2 for b in same_col])))
        max_w = max(b[2] - b[0] + 1 for b in same_col)
    else:
        cx = int(round((tc - 0.5) * w / cols))
        max_w = int(round(w / cols * 0.72))

    # Vertical bounds
    if same_row:
        y_top = min(b[1] for b in same_row)
        y_bot = max(b[3] for b in same_row)
    elif all_occ:
        avg_h = int(round(np.mean([b[3] - b[1] + 1 for b in all_occ])))
        cy = int(round((tr - 0.5) * h / rows))
        y_top, y_bot = cy - avg_h // 2, cy + avg_h // 2
    else:
        y_top = int(round((tr - 1) * h / rows)) + pad
        y_bot = int(round(tr * h / rows)) - pad

    half_w = max(max_w // 2 + pad + 10, int(w / cols * 0.44))
    bx0 = max(4, cx - half_w)
    bx1 = min(w - 5, cx + half_w)
    by0 = max(4, y_top - pad)
    by1 = min(h - 5, y_bot + pad)

    # Clamp against adjacent occupied cells so the red box never overlaps neighbors
    left_nb = cells.get((tr, tc - 1))
    if left_nb is not None:
        bx0 = max(bx0, left_nb[2] + 12)
    right_nb = cells.get((tr, tc + 1))
    if right_nb is not None:
        bx1 = min(bx1, right_nb[0] - 12)
    up_nb = cells.get((tr - 1, tc))
    if up_nb is not None:
        by0 = max(by0, up_nb[3] + 8)
    down_nb = cells.get((tr + 1, tc))
    if down_nb is not None:
        by1 = min(by1, down_nb[1] - 8)

    return (int(bx0), int(by0), int(bx1), int(by1))


def paint_guide_in_slot(
    arr: np.ndarray,
    bg: np.ndarray,
    template_bbox: Tuple[int, int, int, int],
    box: Tuple[int, int, int, int],
    pixel_size: int,
    palette: Dict[str, Tuple[int, int, int]],
    extras: List[str],
    tol: int = 18,
) -> np.ndarray:
    """Extract silhouette from an existing NPC and fill pixel-snapped flat color blocks + dark outline."""
    out = arr.copy()
    H, W = arr.shape[:2]
    G = max(1, pixel_size)

    def snap(v: int) -> int:
        return (int(v) // G) * G

    tx0, ty0, tx1, ty1 = template_bbox
    sub = arr[ty0 : ty1 + 1, tx0 : tx1 + 1]
    tmask = np.abs(sub.astype(int) - bg.astype(int)).sum(axis=2) > tol
    tmask = fill_holes(keep_main_component(tmask))
    th, tw = tmask.shape

    bx0, by0, bx1, by1 = box
    # Align feet near bottom of box (leaving headroom on top for optional headgear)
    foot_y = by1 - 8
    min_top = by0 + (26 if "headgear" in extras else 12)
    y_off = max(min_top, foot_y - th)
    # Shift body slightly if spear/wings requested so everything fits inside box
    cx_box = (bx0 + bx1) // 2
    if "spear-left" in extras and "wings" not in extras:
        cx_box += 10
    elif "wings" in extras and "spear-left" not in extras:
        cx_box -= 10
    x_off = max(bx0 + 8, min(bx1 - tw - 8, cx_box - tw // 2))

    canvas_color = np.zeros((H, W, 3), dtype=np.uint8)
    occupied = np.zeros((H, W), dtype=bool)
    part_id = np.zeros((H, W), dtype=np.int32)

    def paint_poly(pts: List[Tuple[int, int]], color: Tuple[int, int, int], pid: int) -> None:
        tmp = Image.new("L", (W // G, H // G), 0)
        d = ImageDraw.Draw(tmp)
        d.polygon([(p[0] // G, p[1] // G) for p in pts], fill=255)
        m = np.array(tmp.resize((W, H), Image.NEAREST)) > 127
        # Clip inside red box margin
        m[: by0 + 6, :] = False
        m[by1 - 6 :, :] = False
        m[:, : bx0 + 6] = False
        m[:, bx1 - 6 :] = False
        canvas_color[m] = color
        occupied[m] = True
        part_id[m] = pid

    def paint_rect(x0: int, y0: int, x1: int, y1: int, color: Tuple[int, int, int], pid: int) -> None:
        rx0, ry0 = max(bx0 + 6, snap(x0)), max(by0 + 6, snap(y0))
        rx1, ry1 = min(bx1 - 6, snap(x1)), min(by1 - 6, snap(y1))
        if rx1 > rx0 and ry1 > ry0:
            canvas_color[ry0:ry1, rx0:rx1] = color
            occupied[ry0:ry1, rx0:rx1] = True
            part_id[ry0:ry1, rx0:rx1] = pid

    # Optional back wings
    if "wings" in extras:
        w_light = palette.get("wing", (244, 232, 230))
        w_mid = tuple(max(0, c - 24) for c in w_light)
        paint_poly(
            [
                (x_off + int(tw * 0.75), y_off + int(th * 0.18)),
                (min(bx1 - 10, x_off + tw + 34), y_off - 8),
                (min(bx1 - 8, x_off + tw + 42), y_off + int(th * 0.08)),
                (min(bx1 - 8, x_off + tw + 38), y_off + int(th * 0.62)),
                (min(bx1 - 12, x_off + tw + 22), y_off + int(th * 0.88)),
                (x_off + int(tw * 0.82), y_off + int(th * 0.78)),
            ],
            w_light,
            1,
        )
        paint_poly(
            [
                (x_off + int(tw * 0.85), y_off + int(th * 0.38)),
                (min(bx1 - 16, x_off + tw + 26), y_off + int(th * 0.30)),
                (min(bx1 - 14, x_off + tw + 28), y_off + int(th * 0.72)),
                (x_off + int(tw * 0.85), y_off + int(th * 0.72)),
            ],
            w_mid,
            1,
        )

    # Extracted base body mask snapped to pixel grid
    body_full = np.zeros((H, W), dtype=bool)
    y_end = min(H, y_off + th)
    x_end = min(W, x_off + tw)
    body_full[y_off:y_end, x_off:x_end] = tmask[: y_end - y_off, : x_end - x_off]
    bm_small = Image.fromarray((body_full * 255).astype(np.uint8)).resize((W // G, H // G), Image.BILINEAR)
    body_mask = np.array(bm_small.resize((W, H), Image.NEAREST)) > 127

    c_hair = palette["hair"]
    c_skin = palette["skin"]
    c_eye = palette["eye"]
    c_top = palette["top"]
    c_bottom = palette["bottom"]
    c_accent = palette["accent"]
    c_boots = palette["boots"]
    c_outline = palette["outline"]

    ys, xs = np.where(body_mask)
    for y, x in zip(ys, xs):
        ry = (y - y_off) / max(1, th)
        rx = (x - x_off) / max(1, tw)
        if ry < 0.42:
            if 0.19 <= ry <= 0.38 and 0.15 <= rx <= 0.62:
                canvas_color[y, x] = c_skin
                part_id[y, x] = 10
            else:
                canvas_color[y, x] = c_hair
                part_id[y, x] = 11
        elif ry < 0.65:
            canvas_color[y, x] = c_top
            part_id[y, x] = 12
        elif ry < 0.87:
            canvas_color[y, x] = c_bottom if (rx < 0.28 or rx > 0.62) else c_top
            part_id[y, x] = 13
        else:
            canvas_color[y, x] = c_boots
            part_id[y, x] = 14
        occupied[y, x] = True

    # Bangs + eye dots + waist accent
    paint_rect(x_off + int(tw * 0.14), y_off + int(th * 0.13), x_off + int(tw * 0.58), y_off + int(th * 0.22), c_hair, 11)
    eye_y0 = y_off + int(th * 0.26)
    paint_rect(x_off + int(tw * 0.20), eye_y0, x_off + int(tw * 0.20) + G * 2, eye_y0 + G * 2, c_eye, 16)
    paint_rect(x_off + int(tw * 0.42), eye_y0, x_off + int(tw * 0.42) + G * 2, eye_y0 + G * 2, c_eye, 16)
    paint_rect(x_off + int(tw * 0.22), y_off + int(th * 0.60), x_off + int(tw * 0.62), y_off + int(th * 0.68), c_accent, 17)

    # Optional headgear above head
    if "headgear" in extras:
        paint_poly(
            [
                (x_off + int(tw * 0.30), y_off + 6),
                (x_off + int(tw * 0.20), max(by0 + 10, y_off - 22)),
                (x_off + int(tw * 0.42), y_off - 6),
                (x_off + int(tw * 0.52), max(by0 + 8, y_off - 24)),
                (x_off + int(tw * 0.66), y_off + 8),
            ],
            c_top,
            18,
        )

    # Optional vertical spear/staff on viewer's left
    if "spear-left" in extras:
        sx = max(bx0 + 14, x_off - 14)
        paint_rect(sx, y_off + int(th * 0.28), sx + G * 2, y_off + th - 4, c_bottom, 20)
        paint_rect(sx - G, y_off + int(th * 0.24), sx + G * 3, y_off + int(th * 0.30), c_accent, 21)
        paint_poly(
            [(sx + G, max(by0 + 10, y_off - 24)), (sx - G * 2, y_off + int(th * 0.22)), (sx + G * 4, y_off + int(th * 0.22))],
            c_top,
            22,
        )
        # Connect character right hand to shaft
        paint_rect(sx, y_off + int(th * 0.55), x_off + int(tw * 0.12), y_off + int(th * 0.63), c_top, 12)

    # Build crisp 1-art-pixel dark outline around outer silhouette and major part zones
    occ_s = occupied[::G, ::G]
    outer_s = dilate4(occ_s) & ~occ_s

    pid_s = part_id[::G, ::G]
    zone = np.zeros_like(pid_s)
    zone[np.isin(pid_s, [1])] = 1
    zone[np.isin(pid_s, [10, 11, 16, 18])] = 2
    zone[np.isin(pid_s, [12, 13, 14, 17])] = 3
    zone[np.isin(pid_s, [20, 21, 22])] = 4

    inner_s = np.zeros_like(occ_s)
    for dy, dx in ((0, 1), (1, 0)):
        z1 = zone[: -1 if dy else None, : -1 if dx else None]
        z2 = zone[1 if dy else None :, 1 if dx else None :]
        diff_z = (z1 != z2) & (z1 > 0) & (z2 > 0)
        inner_s[: -1 if dy else None, : -1 if dx else None] |= diff_z

    outer = np.repeat(np.repeat(outer_s, G, axis=0), G, axis=1)[:H, :W]
    inner = np.repeat(np.repeat(inner_s, G, axis=0), G, axis=1)[:H, :W]

    out[occupied] = canvas_color[occupied]
    out[inner] = c_outline
    out[outer] = c_outline
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description="Create Mode A (red box) or Mode B (contour+color blocks) NPC slot reference.")
    ap.add_argument("--sheet", required=True, help="Path to existing MxN pixel NPC sheet PNG.")
    ap.add_argument("--out", required=True, help="Output reference image path.")
    ap.add_argument("--mode", choices=["box", "guide"], default="box", help="'box' (Mode A) or 'guide' (Mode B).")
    ap.add_argument("--rows", type=int, default=3, help="Grid rows (default 3).")
    ap.add_argument("--cols", type=int, default=3, help="Grid cols (default 3).")
    ap.add_argument("--target-slot", default="auto", help="1-based 'row,col' or 'auto' (first empty slot, else last slot).")
    ap.add_argument("--template-slot", default="auto", help="1-based 'row,col' of existing NPC for Mode B silhouette, or 'auto'.")
    ap.add_argument("--pixel-size", type=int, default=4, help="Art-pixel block size in sheet image pixels (default 4).")
    ap.add_argument("--box-width", type=int, default=3, help="Red guide box thickness in pixels (default 3).")
    ap.add_argument("--box-color", default="#E12D2D", help="Guide box hex color (default #E12D2D).")
    ap.add_argument("--clear-target", action="store_true", help="Clear target slot to background before drawing box/guide.")
    # Mode B flat color block palette
    ap.add_argument("--hair", default="#F2E0A2", help="Hair block hex color (Mode B).")
    ap.add_argument("--skin", default="#E8B6A2", help="Face/skin block hex color (Mode B).")
    ap.add_argument("--eye", default="#4A90D9", help="Eye block hex color (Mode B).")
    ap.add_argument("--top", default="#ECF0F7", help="Upper outfit/armor block hex color (Mode B).")
    ap.add_argument("--bottom", default="#708AAE", help="Lower outfit/trim block hex color (Mode B).")
    ap.add_argument("--accent", default="#CCA85C", help="Belt/sash/accent block hex color (Mode B).")
    ap.add_argument("--boots", default="#ECF0F7", help="Boots/shoes block hex color (Mode B).")
    ap.add_argument("--wing", default="#F4E8E6", help="Wing block hex color if --extras includes wings.")
    ap.add_argument("--outline", default="#362E34", help="Dark pixel outline hex color (Mode B).")
    ap.add_argument("--extras", default="", help="Comma-separated Mode B silhouette extras: wings,spear-left,headgear")
    args = ap.parse_args()

    im = Image.open(args.sheet).convert("RGB")
    arr = np.array(im)
    h, w = arr.shape[:2]
    # Sample sheet background from corners
    corners = np.array([arr[2, 2], arr[2, w - 3], arr[h - 3, 2], arr[h - 3, w - 3]])
    bg = np.median(corners, axis=0).astype(np.uint8)

    cells = detect_grid_cells(arr, bg, args.rows, args.cols)
    empty_slots = [k for k, v in cells.items() if v is None]
    occ_slots = [k for k, v in cells.items() if v is not None]

    if args.target_slot == "auto":
        target = empty_slots[0] if empty_slots else (args.rows, args.cols)
    else:
        target = parse_slot(args.target_slot)

    box = compute_target_box(cells, target, args.rows, args.cols, w, h)
    if args.clear_target or cells.get(target) is not None:
        arr[box[1] : box[3] + 1, box[0] : box[2] + 1] = bg

    template_used = None
    if args.mode == "guide":
        if args.template_slot == "auto":
            # Pick cleanest (narrowest) existing sprite as neutral base body
            candidates = [(k, b) for k, b in cells.items() if k != target and b is not None]
            if not candidates:
                raise RuntimeError("No occupied NPC slot found on sheet to extract silhouette from.")
            candidates.sort(key=lambda kv: kv[1][2] - kv[1][0])
            template_used, tmpl_bbox = candidates[0]
        else:
            template_used = parse_slot(args.template_slot)
            tmpl_bbox = cells.get(template_used)
            if tmpl_bbox is None:
                raise RuntimeError(f"Template slot {template_used} appears empty.")

        palette = {
            "hair": parse_hex_color(args.hair),
            "skin": parse_hex_color(args.skin),
            "eye": parse_hex_color(args.eye),
            "top": parse_hex_color(args.top),
            "bottom": parse_hex_color(args.bottom),
            "accent": parse_hex_color(args.accent),
            "boots": parse_hex_color(args.boots),
            "wing": parse_hex_color(args.wing),
            "outline": parse_hex_color(args.outline),
        }
        extras = [e.strip().lower() for e in args.extras.split(",") if e.strip()]
        arr = paint_guide_in_slot(arr, bg, tmpl_bbox, box, args.pixel_size, palette, extras)

    out_im = Image.fromarray(arr)
    draw = ImageDraw.Draw(out_im)
    bcol = parse_hex_color(args.box_color)
    for d in range(args.box_width):
        draw.rectangle([box[0] + d, box[1] + d, box[2] - d, box[3] - d], outline=bcol)

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    out_im.save(args.out)

    # Save metadata for automatic extraction in extract_slot.py
    ref_heights = [b[3] - b[1] + 1 for k, b in cells.items() if k != target and b is not None]
    meta = {
        "sheet": os.path.abspath(args.sheet),
        "sheet_size": [w, h],
        "rows": args.rows,
        "cols": args.cols,
        "existing_count": len([k for k in occ_slots if k != target]),
        "target_slot": list(target),
        "template_slot": list(template_used) if template_used else None,
        "mode": args.mode,
        "pixel_size": args.pixel_size,
        "bg_rgb": [int(c) for c in bg],
        "box_px": list(box),
        "box_rel": [box[0] / w, box[1] / h, box[2] / w, box[3] / h],
        "median_npc_height_px": float(np.median(ref_heights)) if ref_heights else float(box[3] - box[1]),
        "median_npc_native_height": float(np.median(ref_heights)) / max(1, args.pixel_size) if ref_heights else 48.0,
        "occupied_slots_px": {f"{k[0]},{k[1]}": list(v) for k, v in cells.items() if k != target and v is not None},
    }
    meta_path = os.path.splitext(args.out)[0] + ".meta.json"
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)

    print(f"Saved {args.mode} reference -> {args.out}")
    print(f"Target slot: {target}, box={box}, template={template_used}, meta={meta_path}")


if __name__ == "__main__":
    main()
