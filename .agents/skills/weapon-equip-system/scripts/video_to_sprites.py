#!/usr/bin/env python3
"""Convert 9 split 3x3 cell MP4s (white background) into crisp 64x64 transparent RGBA sprite strips + frames + manifest."""
import argparse
import json
import subprocess
from collections import deque
from pathlib import Path
import numpy as np
from PIL import Image

ACTIONS = [
    ("sword_slash", "单手剑横斩", "iron_sword"),
    ("greatsword_cleave", "双手大剑重劈", "greatsword"),
    ("lance_thrust", "长枪突刺", "iron_lance"),
    ("axe_sweep", "战斧蓄力横扫", "battle_axe"),
    ("dagger_stab", "匕首快速连刺", "dagger"),
    ("bow_shoot", "弓箭拉弦射击", "longbow"),
    ("staff_cast", "法杖举起施法", "magic_staff"),
    ("hammer_slam", "战锤砸地重击", "war_hammer"),
    ("shield_bash", "盾击格挡反击", "knight_shield"),
]


def remove_white_bg_floodfill(rgb: np.ndarray, thresh: int = 232) -> np.ndarray:
    """Flood-fill near-white exterior pixels to alpha=0, plus remove isolated tiny specs."""
    h, w, _ = rgb.shape
    is_white = (rgb[:, :, 0] >= thresh) & (rgb[:, :, 1] >= thresh) & (rgb[:, :, 2] >= thresh)
    visited = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        if is_white[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if is_white[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if is_white[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if is_white[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))
    while q:
        cy, cx = q.popleft()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_white[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    # Defringe 1px near-white halo adjacent to exterior background
    bg = visited.copy()
    is_halo = (rgb[:, :, 0] >= 205) & (rgb[:, :, 1] >= 205) & (rgb[:, :, 2] >= 205) & (
        np.max(rgb, axis=2) - np.min(rgb, axis=2) < 28
    )
    dilated = np.zeros_like(bg)
    dilated[1:, :] |= bg[:-1, :]
    dilated[:-1, :] |= bg[1:, :]
    dilated[:, 1:] |= bg[:, :-1]
    dilated[:, :-1] |= bg[:, 1:]
    bg |= (dilated & is_halo)

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[:, :, :3] = rgb
    rgba[:, :, 3] = np.where(bg, 0, 255)
    return rgba


def downsample_frame_to_canvas(rgba: np.ndarray, canvas_size: int = 64, scale_factor: float = 1.0,
                               ref_center_x: float = 0.5, ref_foot_y: float = 0.78) -> Image.Image:
    """Downsample cell RGBA to crisp native pixel-art canvas (e.g. 64x64) anchored to consistent foot position."""
    h, w, _ = rgba.shape
    # Determine native scale: in 213x213 cell from 640x640 video, 48px mannequin was 144px in 360px -> ~85px in 213px
    # So target_h / cell_h = 48 / 85 ~= 0.564 -> exact cell->canvas scale = canvas_size / (h * 0.56) or fixed ratio
    # Using fixed ratio based on frame 0 mannequin height gives 100% consistent character size across all actions!
    nw = max(1, int(round(w * scale_factor)))
    nh = max(1, int(round(h * scale_factor)))

    out = np.zeros((nh, nw, 4), dtype=np.uint8)
    for oy in range(nh):
        sy0 = int(round(oy / scale_factor))
        sy1 = min(h, max(sy0 + 1, int(round((oy + 1) / scale_factor))))
        for ox in range(nw):
            sx0 = int(round(ox / scale_factor))
            sx1 = min(w, max(sx0 + 1, int(round((ox + 1) / scale_factor))))
            patch = rgba[sy0:sy1, sx0:sx1]
            opaque = patch[patch[:, :, 3] >= 128]
            if len(opaque) >= max(1, int(patch.shape[0] * patch.shape[1] * 0.40)):
                rgb = opaque[:, :3].astype(np.float32)
                med = np.median(rgb, axis=0)
                idx = int(np.argmin(np.sum((rgb - med) ** 2, axis=1)))
                out[oy, ox, :3] = opaque[idx, :3]
                out[oy, ox, 3] = 255

    scaled_im = Image.fromarray(out, "RGBA")
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    # Place scaled cell so the cell's reference anchor (ref_center_x, ref_foot_y) maps to (canvas_size/2, canvas_size-6)
    anchor_x = int(round(ref_center_x * nw))
    anchor_y = int(round(ref_foot_y * nh))
    target_x = canvas_size // 2 - 4  # slight left offset so forward attacks have room on right
    target_y = canvas_size - 5
    paste_x = target_x - anchor_x
    paste_y = target_y - anchor_y
    canvas.paste(scaled_im, (paste_x, paste_y), scaled_im)
    return canvas


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cells-dir", required=True, help="Directory with 9 split cell MP4s")
    ap.add_argument("--out-dir", default="tools/weapon_equip/assets/sprites")
    ap.add_argument("--fps", type=int, default=12, help="Target sprite extraction FPS")
    ap.add_argument("--canvas", type=int, default=64, help="Output frame canvas size (square)")
    ap.add_argument("--target-char-h", type=int, default=44, help="Target standing character height in px")
    ap.add_argument("--white-thresh", type=int, default=230)
    ap.add_argument("--motion-thresh", type=float, default=1.2, help="Mean pixel diff vs frame 0 to detect active window")
    ap.add_argument("--max-frames", type=int, default=16, help="Maximum frames per action (uniformly sampled if longer)")
    args = ap.parse_args()

    cells_dir = Path(args.cells_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_dir = out_dir / "_tmp_frames"
    tmp_dir.mkdir(exist_ok=True)

    manifest = {
        "frameWidth": args.canvas,
        "frameHeight": args.canvas,
        "fps": args.fps,
        "actions": [],
    }

    global_scale = None
    global_ref_cx = None
    global_ref_fy = None

    for aid, label, default_weapon in ACTIONS:
        mp4 = cells_dir / f"{aid}.mp4"
        if not mp4.exists():
            print(f"[skip] missing {mp4}")
            continue

        for f in tmp_dir.glob("*.png"):
            f.unlink()
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(mp4), "-vf", f"fps={args.fps}", str(tmp_dir / "f_%03d.png")],
            check=True,
        )
        frame_files = sorted(tmp_dir.glob("f_*.png"))
        raw_rgbs = [np.array(Image.open(f).convert("RGB")) for f in frame_files]
        if not raw_rgbs:
            continue

        # Calibrate scale & foot anchor once from the first standing frame of the first action
        if global_scale is None:
            rgba0 = remove_white_bg_floodfill(raw_rgbs[0], thresh=args.white_thresh)
            ys, xs = np.where(rgba0[:, :, 3] > 0)
            char_h = int(ys.max() - ys.min() + 1)
            global_scale = args.target_char_h / float(max(1, char_h))
            global_ref_cx = float((xs.min() + xs.max()) / 2.0) / rgba0.shape[1]
            global_ref_fy = float(ys.max()) / rgba0.shape[0]
            print(f"Calibrated scale={global_scale:.4f} (raw char_h={char_h} -> {args.target_char_h}px), "
                  f"anchor=({global_ref_cx:.3f}, {global_ref_fy:.3f})")

        # Detect active motion window using foreground mask XOR vs standing frame 0 (immune to bg flicker!)
        rgbas = [remove_white_bg_floodfill(im, thresh=args.white_thresh) for im in raw_rgbs]
        m0 = rgbas[0][:, :, 3] > 0
        m0_area = max(1, int(m0.sum()))
        fg_diffs = [float(np.logical_xor(r[:, :, 3] > 0, m0).sum()) / m0_area for r in rgbas]
        active_indices = [i for i, d in enumerate(fg_diffs) if d >= 0.14]
        if active_indices:
            start_i = max(0, active_indices[0] - 2)
            end_i = min(len(raw_rgbs) - 1, active_indices[-1] + 2)
        else:
            start_i, end_i = 0, min(15, len(raw_rgbs) - 1)

        selected = list(range(start_i, end_i + 1))
        if args.max_frames > 0 and len(selected) > args.max_frames:
            n_sel = len(selected)
            selected = [selected[round(i * (n_sel - 1) / (args.max_frames - 1))] for i in range(args.max_frames)]

        action_dir = out_dir / aid
        action_dir.mkdir(parents=True, exist_ok=True)
        for old in action_dir.glob("frame_*.png"):
            old.unlink()

        frames_out = []
        for idx, fi in enumerate(selected):
            canvas = downsample_frame_to_canvas(
                rgbas[fi],
                canvas_size=args.canvas,
                scale_factor=global_scale,
                ref_center_x=global_ref_cx,
                ref_foot_y=global_ref_fy,
            )
            canvas.save(action_dir / f"frame_{idx:02d}.png")
            frames_out.append(canvas)

        # Save horizontal sprite strip
        strip = Image.new("RGBA", (args.canvas * len(frames_out), args.canvas), (0, 0, 0, 0))
        for idx, im in enumerate(frames_out):
            strip.paste(im, (idx * args.canvas, 0), im)
        strip_path = out_dir / f"{aid}_strip.png"
        strip.save(strip_path)

        manifest["actions"].append({
            "id": aid,
            "name": label,
            "defaultWeapon": default_weapon,
            "frameCount": len(frames_out),
            "strip": f"{aid}_strip.png",
            "frames": [f"{aid}/frame_{i:02d}.png" for i in range(len(frames_out))],
            "sourceRange": [start_i, end_i],
        })
        print(f"  [{aid}] {len(raw_rgbs)} raw -> active [{start_i}..{end_i}] ({len(frames_out)} frames) -> {strip_path.name}")

    for f in tmp_dir.glob("*.png"):
        f.unlink()
    tmp_dir.rmdir()

    (out_dir / "sprites_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Saved sprites_manifest.json to {out_dir}")


if __name__ == "__main__":
    main()
