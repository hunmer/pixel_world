---
name: weapon-equip-system
description: >-
  End-to-end pixel-art weapon-equipping & attack-animation pipeline via libtv CLI.
  Generates native pixel-art weapon PNGs (Seedream 5.5 transparent 3x3), creates
  natural weapon-swinging mannequin motions via two-stage HappyWan 480P
  (Round 1 with visible weapons -> human review -> Round 2 videoEdit2video weapon
  removal), extracts <=16-frame 64x64 transparent RGBA strips, auto-fits weapon
  trajectories against R1 silhouettes with 3-row visual comparison sheets, and
  provides an interactive HTML keyframe + per-frame occlusion-mask editor with
  JSON import/export. Use when building weapon attachment animations, adding new
  weapon attack sets, or calibrating weapon follow-frames and hand occlusion masks.
---

# Weapon Equip System Pipeline (`libtv` + HappyWan + HTML Keyframe/Mask Editor)

Produces reusable **weapon-free attack sprite sequences** + **pixel-art weapon sprites** + **per-frame weapon transform & occlusion-mask JSON** so any character can equip any weapon with accurate perspective and hand/torso occlusion.

Requires `libtv` logged in, `.libtv/project.json`, `ffmpeg`/`ffprobe`, and Python 3.8+ (`numpy`, `Pillow`).

## Bundled Resources & Scripts

- **Mannequin base assets** (`resources/`):
  - `resources/mannequin_sheet_4dir.jpeg` — 576×256 (9×4, 64×64/cell) 4-direction pixel mannequin sheet (Row 3 Col 0 = right-facing standing idle).
  - `resources/mannequin_idle_right_64.png` — Clean transparent 64×64 right-facing standing mannequin.
  - `resources/mannequin_grid_3x3_1080.png` — 1080×1080 (360px/cell, 3× integer nearest-neighbor, safe area shifted slightly left) ready-to-use 3×3 grid.
- **Scripts** (`scripts/`):
  - `scripts/slice_weapons.py` — Slices 3×3 transparent weapon sheet into native pixel PNGs + `weapons_manifest.json`.
  - `scripts/split_grid_video.py` — Splits 3×3 MP4 into 9 cell MP4s/GIFs + `timeline_3x3.png` + interactive `index.html` review page.
  - `scripts/video_to_sprites.py` — Extracts white-bg cell MP4s into crisp 64×64 transparent RGBA frames & strips (`--max-frames 16` default).
  - `scripts/compare_and_export.py` — Auto-fits weapon `(x, y, rot, scale)` from `R1 - R2` diff, composites character + weapon + per-frame occlusion masks, exports merged strips and 3-row `compare_<action>.png` sheets.
  - `scripts/build_editor_bundle.py` — Bundles sprites, R1 refs, weapons, and `weapon_attach_data.json` into `editor_assets.js` for zero-CORS `editor.html`.
- **Interactive Editor**: `tools/weapon_equip/editor.html` (serve with `python3 -m http.server 8765 --directory tools/weapon_equip`).

---

## Recommended Workflow (Two-Stage Weapon-Then-Erase)

### Step 1 — Generate Pixel-Art Weapons (3×3 Transparent Sheet)

Use `Seedream 5.5` (`modeType=image2image`, `ratio=1:1`, `quality=2K`, `background=transparent`) with a style-reference sprite (`--left <style_ref_node>`) so outline weight and shading match the game's 16-bit HD-2D sprites. Keep all weapons **strictly upright** (tip/head up, grip at bottom; bow vertical with string on left; shield upright) with zero grid lines, text, or shadows.

```bash
python3 .agents/skills/weapon-equip-system/scripts/slice_weapons.py \
  weapons_sheet_3x3_raw.png --out-dir tools/weapon_equip/assets/weapons
```

### Step 2 — Prepare Weapon-Held 3×3 Starting Grid (Important Lesson!)

> [!IMPORTANT]
> **Do NOT feed an empty-handed 3×3 grid directly into Round 1 with-weapon video generation if you want seamless weapon-equipped idle frames.** If frame 0 is empty-handed, the video model will "pull the weapon out of thin air" on frames 2–3.
> **Best practice for new batches**: First run an image edit (`Seedream 5.5` / `Lib Image 2.6 Pro`) on `resources/mannequin_grid_3x3_1080.png` so each of the 9 cells is **already holding its matching weapon in ready stance on frame 0**, keeping cell positions and pure white background locked.

### Step 3 — Round 1 Video (With Visible Weapons, HappyWan 480P)

Why generate with weapons first? When the video model renders the actual weapon, body weight, grip, swing arc, jump timing, and recoil are far more natural than asking it to mime empty-handed.

```bash
libtv node create mannequin_weapons_3x3_hw480_r1 -g <group> -t video \
  -s model="HappyWan" -s modeType=mixed2video \
  -s ratio=1:1 -s resolution=480P -s duration=5 -s enableSound=off \
  --left <grid_node> --prompt "<9-action prompt, pure white bg, NO slash VFX/glow/shadows>" -r
```

Split and **stop for human review**:

```bash
python3 .agents/skills/weapon-equip-system/scripts/split_grid_video.py \
  tools/weapon_equip/videos/mannequin_weapons_3x3_hw480_r1.mp4 \
  --out-dir tools/weapon_equip/review_mannequin_r1 --samples 12
```

Verify `review_mannequin_r1/timeline_3x3.png` and `review_mannequin_r1/index.html` (`loopDiff <= 1.0`, zero VFX, zero clothes/hair hallucinated, zero boundary crossing).

### Step 4 — Round 2 Video (Remove Weapons via `videoEdit2video`)

Once Round 1 is approved, run `HappyWan` `videoEdit2video` referencing the Round 1 video node directly to erase all 9 weapons while keeping every body frame, hand grip, and timing 100% locked:

```bash
libtv node create mannequin_weapons_3x3_hw480_r2_noweapon -g <group> -t video \
  -s model="HappyWan" -s modeType=videoEdit2video \
  -s ratio=adaptive -s resolution=480P -s duration=0 -s enableSound=off \
  --left <r1_video_node> \
  --prompt "基于参考视频 {{Node <r1_video_node>}} 彻底移除全部9个素体小人手持的所有武器，原武器区域还原纯白背景并自然补全被遮挡的手部与手臂像素，逐帧动作、节奏、九宫格位置和素体像素画风100%保持不变。" -r
```

Split into `review_mannequin_r2/` and verify 100% weapon erasure before extracting sprites.

### Step 5 — Extract `<= 16`-Frame 64×64 Transparent Sprite Strips

Extract both R2 (clean weaponless) and 1:1 aligned R1 (with-weapon reference) capped at **at most 16 frames** per action:

```bash
python3 .agents/skills/weapon-equip-system/scripts/video_to_sprites.py \
  --cells-dir tools/weapon_equip/review_mannequin_r2/cells \
  --out-dir tools/weapon_equip/assets/sprites \
  --fps 10 --canvas 64 --target-char-h 44 --white-thresh 228 --max-frames 16
```

### Step 6 — Auto-Fit, Compare Against R1 & Refine One by One

```bash
# Initial R1-R2 silhouette auto-fit + 3-row visual comparison sheets:
python3 .agents/skills/weapon-equip-system/scripts/compare_and_export.py --auto-fit all --action all

# After editing weapon_attach_data.json or running calibrate_tracks.py, re-export one action:
python3 .agents/skills/weapon-equip-system/scripts/compare_and_export.py --action sword_slash

# Bundle everything into editor_assets.js for editor.html:
python3 .agents/skills/weapon-equip-system/scripts/build_editor_bundle.py
```

### Step 7 — Manual Keyframing & Per-Frame Occlusion Masking (`editor.html`)

Open `tools/weapon_equip/editor.html` (or `python3 -m http.server 8765 --directory tools/weapon_equip`):
- Selecting a weapon auto-selects its paired action (`联动动作`).
- Toggle **R1参考** to overlay the R1 with-weapon ghost while aligning `(x, y, rot, scale, flipX/Y, zOrder)`.
- Switch to **遮罩画笔 (`B`)** / **橡皮 (`X`)** to paint character hand/arm/torso regions where the weapon must render **behind** those character pixels (only non-transparent character pixels occlude the weapon, never background pixels).
- Export `weapon_attach_data.json` (contains `keyframes`, per-frame `masks`, and `bakedFrames`) or **导出融合精灵条** PNG directly.

---

## Transferring to Real Characters

The mannequin animations can be transferred onto any concrete character (such as `ash_berserker`) via `/octopath-sprite-sheet-72` (`transfer.py --pose-dir tools/weapon_equip/assets/sprites ...`) while reusing the exact same `weapon_attach_data.json` (with minor pivot/offset tweaks per character silhouette).
