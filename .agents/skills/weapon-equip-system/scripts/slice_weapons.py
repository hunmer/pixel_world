#!/usr/bin/env python3
"""Slice a 3x3 transparent weapon sheet into individual native pixel-art weapon PNGs + manifest."""
import argparse
import json
from pathlib import Path
import numpy as np
from PIL import Image

WEAPONS = [
    # (row, col, id, name, category, target_max_px, pivot_rel_x, pivot_rel_y, default_motion)
    (0, 0, "iron_sword", "铁剑", "sword", 34, 0.50, 0.84, "sword_slash"),
    (0, 1, "greatsword", "双手大剑", "greatsword", 44, 0.50, 0.84, "greatsword_cleave"),
    (0, 2, "iron_lance", "铁枪", "lance", 48, 0.50, 0.62, "lance_thrust"),
    (1, 0, "battle_axe", "战斧", "axe", 38, 0.50, 0.80, "axe_sweep"),
    (1, 1, "dagger", "匕首", "dagger", 22, 0.50, 0.82, "dagger_stab"),
    (1, 2, "longbow", "长弓", "bow", 36, 0.62, 0.50, "bow_shoot"),
    (2, 0, "magic_staff", "魔法杖", "staff", 44, 0.50, 0.65, "staff_cast"),
    (2, 1, "war_hammer", "战锤", "hammer", 40, 0.50, 0.80, "hammer_slam"),
    (2, 2, "knight_shield", "骑士盾", "shield", 26, 0.50, 0.52, "shield_bash"),
]


def clean_alpha_and_crop(img: Image.Image, alpha_thresh: int = 128) -> Image.Image:
    arr = np.array(img.convert("RGBA"))
    a = arr[:, :, 3]
    mask = a >= alpha_thresh
    if not mask.any():
        return img
    # Keep largest connected region(s) above small noise threshold
    ys, xs = np.where(mask)
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    cropped = arr[y0:y1, x0:x1].copy()
    cropped[cropped[:, :, 3] < alpha_thresh] = [0, 0, 0, 0]
    cropped[cropped[:, :, 3] >= alpha_thresh, 3] = 255
    return Image.fromarray(cropped, "RGBA")


def downsample_pixel_art(img: Image.Image, target_max_px: int) -> Image.Image:
    """Downsample high-res transparent pixel-art weapon to crisp native pixel resolution using mode/center sampling."""
    w, h = img.size
    if max(w, h) <= target_max_px:
        return img
    scale = target_max_px / float(max(w, h))
    nw = max(4, round(w * scale))
    nh = max(4, round(h * scale))
    src = np.array(img.convert("RGBA"))
    out = np.zeros((nh, nw, 4), dtype=np.uint8)
    for oy in range(nh):
        sy0 = int(round(oy / scale))
        sy1 = max(sy0 + 1, int(round((oy + 1) / scale)))
        sy1 = min(h, sy1)
        for ox in range(nw):
            sx0 = int(round(ox / scale))
            sx1 = max(sx0 + 1, int(round((ox + 1) / scale)))
            sx1 = min(w, sx1)
            patch = src[sy0:sy1, sx0:sx1]
            alpha = patch[:, :, 3]
            opaque = patch[alpha >= 128]
            # Require at least 35% coverage for opaque pixel to preserve thin shafts & blades
            if len(opaque) >= max(1, int(patch.shape[0] * patch.shape[1] * 0.35)):
                # Pick pixel closest to median RGB (medoid) to avoid blended muddy colors
                rgb = opaque[:, :3].astype(np.float32)
                med = np.median(rgb, axis=0)
                idx = int(np.argmin(np.sum((rgb - med) ** 2, axis=1)))
                out[oy, ox, :3] = opaque[idx, :3]
                out[oy, ox, 3] = 255
    return Image.fromarray(out, "RGBA")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("sheet", help="Input 3x3 transparent PNG")
    ap.add_argument("--out-dir", default="tools/weapon_equip/assets/weapons")
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    hires_dir = out_dir / "hires"
    out_dir.mkdir(parents=True, exist_ok=True)
    hires_dir.mkdir(parents=True, exist_ok=True)

    sheet = Image.open(args.sheet).convert("RGBA")
    W, H = sheet.size
    cw, ch = W // 3, H // 3

    manifest = {"weapons": []}
    preview_cols = 3
    preview_cell = 96
    preview_dark = Image.new("RGBA", (preview_cell * 3, preview_cell * 3), (24, 28, 43, 255))

    for r, c, wid, name, cat, max_px, px, py, motion in WEAPONS:
        # Slight inset (2%) to avoid accidental edge bleed
        pad_x, pad_y = int(cw * 0.02), int(ch * 0.02)
        cell = sheet.crop((c * cw + pad_x, r * ch + pad_y, (c + 1) * cw - pad_x, (r + 1) * ch - pad_y))
        hi = clean_alpha_and_crop(cell, alpha_thresh=128)
        hi.save(hires_dir / f"{wid}.png")

        px_img = downsample_pixel_art(hi, max_px)
        px_img.save(out_dir / f"{wid}.png")

        # Paste 2x nearest preview onto dark preview sheet
        up = px_img.resize((px_img.width * 2, px_img.height * 2), Image.NEAREST)
        ox = c * preview_cell + (preview_cell - up.width) // 2
        oy = r * preview_cell + (preview_cell - up.height) // 2
        preview_dark.paste(up, (ox, oy), up)

        manifest["weapons"].append({
            "id": wid,
            "name": name,
            "category": cat,
            "file": f"{wid}.png",
            "width": px_img.width,
            "height": px_img.height,
            "pivot": [round(px_img.width * px, 1), round(px_img.height * py, 1)],
            "pivotNorm": [px, py],
            "defaultMotion": motion,
        })
        print(f"[{wid}] hires={hi.size} -> native={px_img.size}")

    preview_dark.save(out_dir / "weapons_preview_dark.png")
    (out_dir / "weapons_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Saved {len(WEAPONS)} weapons and manifest to {out_dir}")


if __name__ == "__main__":
    main()
