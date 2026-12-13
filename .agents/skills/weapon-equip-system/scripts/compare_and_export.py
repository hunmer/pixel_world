#!/usr/bin/env python3
"""Composite character sprites (R2) + equipped weapons from weapon_attach_data.json,
export merged transparent sprite strips, and generate 3-row visual comparison sheets against R1 with-weapon frames.

Usage:
  # Auto-fit initial transforms from R1-R2 weapon silhouette diff for one or all actions:
  python3 tools/weapon_equip/compare_and_export.py --auto-fit all

  # Export merged strip + comparison sheet for one action (or all):
  python3 tools/weapon_equip/compare_and_export.py --action sword_slash
  python3 tools/weapon_equip/compare_and_export.py --action all
"""
import argparse
import json
import math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path("tools/weapon_equip")
SPRITES_R2 = ROOT / "assets" / "sprites"
SPRITES_R1 = ROOT / "assets" / "sprites_r1"
WEAPONS_DIR = ROOT / "assets" / "weapons"
DATA_PATH = ROOT / "weapon_attach_data.json"
EXPORTS_DIR = ROOT / "exports"


def lerp_angle(a: float, b: float, t: float) -> float:
    diff = ((b - a + 540.0) % 360.0) - 180.0
    return a + diff * t


def evaluate_frame(track: dict, frame_idx: int) -> dict:
    kfs = {int(k): v for k, v in track.get("keyframes", {}).items()}
    if frame_idx in kfs:
        return dict(kfs[frame_idx])
    keys = sorted(kfs.keys())
    if not keys:
        return {"x": 35, "y": 40, "rot": 0, "scale": 1.0, "flipX": False, "flipY": False, "zOrder": "front", "visible": True}
    if frame_idx <= keys[0]:
        return dict(kfs[keys[0]])
    if frame_idx >= keys[-1]:
        return dict(kfs[keys[-1]])
    prev_k, next_k = keys[0], keys[-1]
    for i in range(len(keys) - 1):
        if keys[i] <= frame_idx <= keys[i + 1]:
            prev_k, next_k = keys[i], keys[i + 1]
            break
    a, b = kfs[prev_k], kfs[next_k]
    interp = track.get("interp", "linear")
    if interp == "step":
        return dict(a)
    t = (frame_idx - prev_k) / float(next_k - prev_k)
    if interp == "smooth":
        t = t * t * (3.0 - 2.0 * t)
    return {
        "x": round(a["x"] + (b["x"] - a["x"]) * t, 2),
        "y": round(a["y"] + (b["y"] - a["y"]) * t, 2),
        "rot": round(lerp_angle(a["rot"], b["rot"], t), 1),
        "scale": round(a["scale"] + (b["scale"] - a["scale"]) * t, 2),
        "flipX": a.get("flipX", False),
        "flipY": a.get("flipY", False),
        "zOrder": a.get("zOrder", "front"),
        "visible": a.get("visible", True),
    }


def render_weapon_layer(weapon_im: Image.Image, pivot: list, tf: dict, canvas_w: int = 64, canvas_h: int = 64) -> Image.Image:
    """Render weapon onto a transparent canvas using exact inverse-mapping nearest-neighbor matching HTML5 Canvas."""
    out = np.zeros((canvas_h, canvas_w, 4), dtype=np.uint8)
    if not tf.get("visible", True):
        return Image.fromarray(out, "RGBA")

    w_arr = np.array(weapon_im.convert("RGBA"))
    wh, ww, _ = w_arr.shape
    px, py = float(pivot[0]), float(pivot[1])
    tx, ty = float(tf["x"]), float(tf["y"])
    rot_rad = math.radians(float(tf["rot"]))
    sx = (-1.0 if tf.get("flipX", False) else 1.0) * float(tf.get("scale", 1.0))
    sy = (-1.0 if tf.get("flipY", False) else 1.0) * float(tf.get("scale", 1.0))
    if abs(sx) < 1e-4 or abs(sy) < 1e-4:
        return Image.fromarray(out, "RGBA")

    cos_r = math.cos(rot_rad)
    sin_r = math.sin(rot_rad)

    # Inverse transform from canvas (cx, cy) -> weapon local (wx, wy)
    ys, xs = np.mgrid[0:canvas_h, 0:canvas_w].astype(np.float32)
    dx = (xs + 0.5) - tx
    dy = (ys + 0.5) - ty
    # Inverse rotation
    rx = dx * cos_r + dy * sin_r
    ry = -dx * sin_r + dy * cos_r
    # Inverse scale + pivot offset
    wx = np.floor(rx / sx + px).astype(np.int32)
    wy = np.floor(ry / sy + py).astype(np.int32)

    valid = (wx >= 0) & (wx < ww) & (wy >= 0) & (wy < wh)
    out[valid] = w_arr[wy[valid], wx[valid]]
    return Image.fromarray(out, "RGBA")


def composite_frame(char_im: Image.Image, weapon_im: Image.Image, pivot: list, tf: dict, mask_pts=None) -> Image.Image:
    w_layer = render_weapon_layer(weapon_im, pivot, tf, char_im.width, char_im.height)
    base = Image.new("RGBA", char_im.size, (0, 0, 0, 0))
    if tf.get("zOrder", "front") == "behind":
        base.alpha_composite(w_layer)
        base.alpha_composite(char_im)
    else:
        base.alpha_composite(char_im)
        base.alpha_composite(w_layer)
        if mask_pts:
            # Composite character pixels inside mask_pts ON TOP of weapon
            c_arr = np.array(char_im.convert("RGBA"))
            over = np.zeros_like(c_arr)
            h, w, _ = c_arr.shape
            for pt in mask_pts:
                mx, my = int(pt[0]), int(pt[1])
                if 0 <= mx < w and 0 <= my < h:
                    over[my, mx] = c_arr[my, mx]
            base.alpha_composite(Image.fromarray(over, "RGBA"))
    return base


def auto_fit_action(aid: str, weapon_meta: dict, weapon_im: Image.Image, frame_count: int) -> dict:
    """Estimate per-frame weapon {x, y, rot, scale, visible} by isolating R1 - R2 weapon mask."""
    pivot = weapon_meta["pivot"]
    wh = weapon_meta["height"]
    # Vector from pivot to weapon center in upright (rot=0) space: (0, -(py - wh/2))
    pivot_to_center = pivot[1] - (wh / 2.0)

    kfs = {}
    prev_tf = None
    for fi in range(frame_count):
        r1 = np.array(Image.open(SPRITES_R1 / aid / f"frame_{fi:02d}.png").convert("RGBA"))
        r2 = np.array(Image.open(SPRITES_R2 / aid / f"frame_{fi:02d}.png").convert("RGBA"))
        a1 = r1[:, :, 3] > 128
        a2 = r2[:, :, 3] > 128

        # Dilate R2 by 1px to ignore tiny 1px boundary jitter between R1 and R2
        a2_dil = a2.copy()
        a2_dil[1:, :] |= a2[:-1, :]
        a2_dil[:-1, :] |= a2[1:, :]
        a2_dil[:, 1:] |= a2[:, :-1]
        a2_dil[:, :-1] |= a2[:, 1:]

        # Weapon pixels = in R1 and NOT in dilated R2 (plus strong color diff on body)
        rgb_diff = np.mean(np.abs(r1[:, :, :3].astype(np.float32) - r2[:, :, :3].astype(np.float32)), axis=2)
        w_mask = (a1 & ~a2_dil) | (a1 & a2 & (rgb_diff > 48))

        ys, xs = np.where(w_mask)
        # Body centroid from R2
        bys, bxs = np.where(a2)
        body_cx = float(np.mean(bxs)) if len(bxs) else 28.0
        body_cy = float(np.mean(bys)) if len(bys) else 40.0

        if len(xs) < 18:
            # Frame has no visible weapon in R1 (e.g. idle start/end before R1 pulled it out)
            if prev_tf is not None:
                tf = dict(prev_tf)
                tf["visible"] = False
            else:
                tf = {"x": round(body_cx + 4, 1), "y": round(body_cy + 2, 1), "rot": 25.0,
                      "scale": 0.85, "flipX": False, "flipY": False, "zOrder": "front", "visible": False}
            kfs[str(fi)] = tf
            continue

        pts = np.stack([xs.astype(np.float32), ys.astype(np.float32)], axis=1)
        mean = pts.mean(axis=0)
        centered = pts - mean

        # Principal axis via SVD
        cov = np.cov(centered.T)
        eigvals, eigvecs = np.linalg.eigh(cov)
        major = eigvecs[:, 1]  # unit vector along weapon length

        # Orient major axis so it points AWAY from body centroid (from grip -> tip)
        # For bows & shields, upright is vertical (rot ~ 0)
        cat = weapon_meta.get("category", "")
        if cat in ("bow", "shield"):
            rot_deg = 0.0
            span_len = float(ys.max() - ys.min() + 1)
            scale = float(np.clip(span_len / max(8.0, float(wh)), 0.65, 1.15))
            tx = float(mean[0])
            ty = float(mean[1])
        else:
            # Project points onto major axis to find the two endpoints
            proj = centered @ major
            p_lo = mean + major * proj.min()
            p_hi = mean + major * proj.max()
            # Grip is the endpoint closer to body center (upper torso)
            torso = np.array([body_cx + 2.0, body_cy - 2.0], dtype=np.float32)
            d_lo = float(np.linalg.norm(p_lo - torso))
            d_hi = float(np.linalg.norm(p_hi - torso))
            if d_lo <= d_hi:
                grip_pt, tip_pt = p_lo, p_hi
                axis_vec = major
            else:
                grip_pt, tip_pt = p_hi, p_lo
                axis_vec = -major

            # In upright weapon (rot=0), tip points toward (0, -1).
            # So angle = atan2(axis_vec.y, axis_vec.x) + 90 deg
            rot_deg = math.degrees(math.atan2(float(axis_vec[1]), float(axis_vec[0]))) + 90.0
            if rot_deg > 180:
                rot_deg -= 360
            if rot_deg < -180:
                rot_deg += 360

            span_len = float(proj.max() - proj.min() + 1.0)
            scale = float(np.clip(span_len / max(10.0, float(wh)), 0.65, 1.15))

            # Place pivot near grip_pt (offset slightly toward center based on weapon pivot ratio)
            # center = pivot + rot(0, -pivot_to_center * scale) -> pivot = center - axis_vec * (pivot_to_center * scale)
            piv_pt = mean - axis_vec * (pivot_to_center * scale)
            tx, ty = float(piv_pt[0]), float(piv_pt[1])

        tf = {
            "x": round(tx, 1),
            "y": round(ty, 1),
            "rot": round(rot_deg, 1),
            "scale": round(scale, 2),
            "flipX": False,
            "flipY": False,
            "zOrder": "front",
            "visible": True,
        }
        kfs[str(fi)] = tf
        prev_tf = tf

    # For leading/trailing frames where R1 hadn't drawn the weapon yet, hold the first/last visible pose with visible=True
    vis_keys = [int(k) for k, v in kfs.items() if v["visible"]]
    if vis_keys:
        first_v = dict(kfs[str(vis_keys[0])])
        last_v = dict(kfs[str(vis_keys[-1])])
        for fi in range(0, vis_keys[0]):
            kfs[str(fi)] = dict(first_v)
        for fi in range(vis_keys[-1] + 1, frame_count):
            kfs[str(fi)] = dict(last_v)

    return {"interp": "linear", "keyframes": kfs}


def export_and_compare(aid: str, wid: str, track: dict, weapon_meta: dict, weapon_im: Image.Image,
                       frame_count: int, max_cols: int = 16):
    EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
    canvas = 64
    merged_frames = []
    r1_frames = []

    for fi in range(frame_count):
        char_im = Image.open(SPRITES_R2 / aid / f"frame_{fi:02d}.png").convert("RGBA")
        r1_im = Image.open(SPRITES_R1 / aid / f"frame_{fi:02d}.png").convert("RGBA")
        tf = evaluate_frame(track, fi)
        mask_pts = track.get("masks", {}).get(str(fi))
        merged = composite_frame(char_im, weapon_im, weapon_meta["pivot"], tf, mask_pts=mask_pts)
        merged_frames.append(merged)
        r1_frames.append(r1_im)

    # Save full merged transparent horizontal strip
    strip = Image.new("RGBA", (canvas * frame_count, canvas), (0, 0, 0, 0))
    for i, im in enumerate(merged_frames):
        strip.paste(im, (i * canvas, 0), im)
    strip_path = EXPORTS_DIR / f"{aid}_merged_strip.png"
    strip.save(strip_path)

    # Build 3-row visual comparison sheet (up to max_cols evenly sampled frames, or all frames if <= max_cols)
    if frame_count <= max_cols:
        sample_idxs = list(range(frame_count))
    else:
        sample_idxs = [round(i * (frame_count - 1) / (max_cols - 1)) for i in range(max_cols)]

    scale = 2
    cell = canvas * scale
    label_w = 96
    head_h = 22
    sheet = Image.new("RGBA", (label_w + len(sample_idxs) * cell, head_h + cell * 3), (22, 26, 40, 255))
    draw = ImageDraw.Draw(sheet)

    draw.text((8, head_h + 48), "R1 REF\n(原带武器)", fill=(130, 215, 255, 255))
    draw.text((8, head_h + cell + 48), "MERGED\n(融合武器)", fill=(130, 255, 190, 255))
    draw.text((8, head_h + cell * 2 + 48), "OVERLAY\n(蓝原+融合)", fill=(255, 210, 120, 255))

    for col, fi in enumerate(sample_idxs):
        x0 = label_w + col * cell
        draw.text((x0 + 4, 4), f"F{fi}", fill=(210, 220, 240, 255))

        r1_up = r1_frames[fi].resize((cell, cell), Image.NEAREST)
        m_up = merged_frames[fi].resize((cell, cell), Image.NEAREST)
        sheet.paste(r1_up, (x0, head_h), r1_up)
        sheet.paste(m_up, (x0, head_h + cell), m_up)

        # Row 3: R1 tinted cyan at 45% alpha + merged weapon on top so alignment offset is crystal clear
        r1_arr = np.array(r1_up).copy()
        r1_arr[:, :, 0] = (r1_arr[:, :, 0] * 0.25).astype(np.uint8)
        r1_arr[:, :, 1] = np.minimum(255, (r1_arr[:, :, 1] * 0.8 + 70)).astype(np.uint8)
        r1_arr[:, :, 2] = 255
        r1_arr[:, :, 3] = (r1_arr[:, :, 3] * 0.45).astype(np.uint8)
        ov = Image.new("RGBA", (cell, cell), (22, 26, 40, 255))
        ov.alpha_composite(Image.fromarray(r1_arr, "RGBA"))
        ov.alpha_composite(m_up)
        sheet.paste(ov, (x0, head_h + cell * 2), ov)

        draw.line([(x0, 0), (x0, sheet.height)], fill=(42, 50, 74, 255), width=1)

    for r in range(3):
        y = head_h + r * cell
        draw.line([(0, y), (sheet.width, y)], fill=(48, 58, 86, 255), width=1)

    cmp_path = EXPORTS_DIR / f"compare_{aid}.png"
    sheet.save(cmp_path)
    print(f"[{aid} + {wid}] strip -> {strip_path.name} ({frame_count}f), compare -> {cmp_path.name}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--action", default="all", help="Action id or 'all'")
    ap.add_argument("--auto-fit", default=None, help="Auto-fit from R1-R2 diff: action id or 'all'")
    ap.add_argument("--max-cols", type=int, default=16)
    args = ap.parse_args()

    sp_m = json.loads((SPRITES_R2 / "sprites_manifest.json").read_text(encoding="utf-8"))
    wp_m = json.loads((WEAPONS_DIR / "weapons_manifest.json").read_text(encoding="utf-8"))
    weapons_by_id = {w["id"]: w for w in wp_m["weapons"]}
    actions_by_id = {a["id"]: a for a in sp_m["actions"]}

    if DATA_PATH.exists():
        data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    else:
        data = {
            "schemaVersion": 1,
            "frameWidth": sp_m["frameWidth"],
            "frameHeight": sp_m["frameHeight"],
            "fps": sp_m["fps"],
            "weapons": {w["id"]: {"name": w["name"], "width": w["width"], "height": w["height"], "pivot": w["pivot"]} for w in wp_m["weapons"]},
            "tracks": {},
        }

    if args.auto_fit:
        targets = list(actions_by_id.keys()) if args.auto_fit == "all" else [args.auto_fit]
        for aid in targets:
            act = actions_by_id[aid]
            wid = act["defaultWeapon"]
            w_meta = dict(weapons_by_id[wid])
            if wid in data.get("weapons", {}):
                w_meta["pivot"] = data["weapons"][wid]["pivot"]
            w_im = Image.open(WEAPONS_DIR / w_meta["file"]).convert("RGBA")
            track = auto_fit_action(aid, w_meta, w_im, act["frameCount"])
            data["tracks"][f"{aid}::{wid}"] = track
            print(f"Auto-fitted {aid}::{wid} ({act['frameCount']} frames)")
        DATA_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Saved {DATA_PATH}")

    targets = list(actions_by_id.keys()) if args.action == "all" else [args.action]
    for aid in targets:
        act = actions_by_id[aid]
        wid = act["defaultWeapon"]
        w_meta = dict(weapons_by_id[wid])
        if wid in data.get("weapons", {}):
            w_meta["pivot"] = data["weapons"][wid]["pivot"]
        w_im = Image.open(WEAPONS_DIR / w_meta["file"]).convert("RGBA")
        track = data["tracks"].get(f"{aid}::{wid}", {"interp": "linear", "keyframes": {}})
        export_and_compare(aid, wid, track, w_meta, w_im, act["frameCount"], max_cols=args.max_cols)


if __name__ == "__main__":
    main()
