---
name: octopath-sprite-sheet-72
description: >-
  Generates pixel-exact 72-frame (384x832, 6x13 grid, 64x64/cell) Octopath Traveler / HD-2D
  JRPG character sprite sheets from a character reference image (e.g., 3-view pixel turnaround)
  via libtv CLI and General image V2.1. Packs the 72 frames into two 1:1 6x6 semantic
  color-block joint templates (with bright-red outlines marking back-facing frames), sends
  explicit per-cell action prompts, and post-processes the 2K outputs back into crisp 1x
  native pixel RGBA PNGs with 0.00 px foot-Y drift. Use when the user asks to generate a
  full Octopath-style 72-frame / 64x64 sprite sheet, convert a character ref into complete
  walk/run/combat/idle/emote animations, or build color-coded joint templates for pixel sprite sheets.
---

# Octopath 72-Frame Pixel Sprite Sheet (`libtv` + General image V2.1)

Turns a single character reference image (best paired with a 3-view pixel chibi ref such as output from `grid-guided-character-sheet`) into a game-ready **`384×832` RGBA (`6×13` grid, `64×64`/cell, 72 frames, 1× native pixel art)** sprite sheet matching the `frames64` Octopath pack layout.

Requires `libtv` logged in and `.libtv/project.json` in the working directory (e.g. `/Users/Zhuanz/Documents/pixel_world`), plus Python 3 with `numpy` and `Pillow`.

## Why This Architecture Works

- **Split `6×13` → two `6×6` (`1:1`) squares**: Rows 4 and 6 have 3 frames each, so `11×6 + 3 + 3 = 72 = 2 × (6×6)`. Running two exact `1:1` (`2K`) sheets eliminates `6:13`→`9:16` aspect-ratio distortion and 72-frame facing confusion.
- **Semantic color-block joints + red back outlines**: Strips clothing/hair texture bias from the base pose pack while giving the model unambiguous joint landmarks (sky blue = head/hair, yellow = face, pink = hands/wrists, mint green = torso/arms, lavender = legs, cobalt blue = feet) and a bright-red `#E60000` outline specifically on back-facing frames.
- **Per-cell `(row, col)` action prompts**: Every one of the 36 cells in Sheet A (actions/combat/idle/sitting/emotes) and Sheet B (front/side/back run & walk) is explicitly described.
- **Default model: `General image V2.1`** (`modeType=image2image`, `ratio=1:1`, `quality=2K`): Measured **0.00 px foot-Y drift** and **0.54–0.74 px mean centroid drift** across all 72 frames (see [benchmark.md](./references/benchmark.md)).
- **Perfect Pixel 1× recovery (`postprocess_sheet.py`)**:
  1. High-res border flood-fill background removal (strips white + exterior neutral off-white haze while protecting interior silver hair & cream highlights).
  2. **Per-cell sub-pixel grid-phase optimization** (`[-0.4, +0.4]` gradient-minimization) + **core-region medoid sampling** (`2048→384`) so sampling lands dead-center on AI pixel tiles without mixels or synthetic blended colors.
  3. **Outer halo defringe + 1px dark-outline closure** (peels bright halo outside dark contours, closes washed-out outline gaps into hue-matched dark outlines, prunes orphan/pale spurs → `0%` white halo on dark dungeon backgrounds).
  4. **Unified perceptual palette quantization** (Farthest-Point + weighted K-Means, default `--colors 40`, zero dithering) jointly across all 72 frames so rare accents (eyes, runes, potions) stay vivid while collapsing 20k+ noisy RGBs into a crisp indexed pixel palette.
  5. Optional ±2 px foot-anchor micro-snap + dual light & dark-dungeon (`#181c2b`) QA previews.

---

## One-Command End-to-End Generation

Run from the project root containing `.libtv/project.json` (set `S=.agents/skills/octopath-sprite-sheet-72/scripts`):

```bash
python3 .agents/skills/octopath-sprite-sheet-72/scripts/generate.py \
  --ref gen/refs/B8_variants/B8_var_9.png \
  --name B8_var_9 \
  --desc "短黑发、琥珀色眼睛、深蓝灰色锯齿披风兜帽、金色胸扣与斜腰带、米白色单侧挂布、深色护甲裤与长靴" \
  --accessory-rule "米白挂布保持一致性：正面时垂在画面右侧，背面时垂在画面左侧，朝左侧面时垂在身侧偏后。" \
  --out-dir gen/sprites/B8_var_9
```

### Useful Flags

| Flag | Default | Purpose |
| --- | --- | --- |
| `--ref` | *(required)* | Path to character reference (3-view side/front/back pixel ref works best) |
| `--name` | *(required)* | Character ID / filename prefix |
| `--desc` | *(required)* | Detailed hair, eye, outfit, armor, color description |
| `--accessory-rule` | `""` | Explicit left/right rule for asymmetric items (side sash, single pauldron, eyepatch) |
| `--out-dir` | *(required)* | Output directory for raw 2K images, 1× sheets, previews, and final `384×832` PNG |
| `--sheet` | `all` | `all` (Sheet A + Sheet B in parallel), `A` (actions only), or `B` (run/walk only — great for single-sheet rerolls) |
| `--model` | `General image V2.1` | LibTV model name (do not switch to Seedream 5.5 for locomotion; see benchmark) |
| `--group` | `八方旅人72帧精灵图生成` | LibTV canvas group name (auto-created if missing) |
| `--max-snap` | `2` | Per-cell foot-Y / center-X snap clamp in native px (`0` disables snapping) |
| `--colors` | `40` | Unified perceptual palette count across all 72 frames (`0` disables quantization) |
| `--no-perfect-pixel` | `false` | Fall back to raw median downsampling without phase alignment, defringe, or palette quantization |
| `--dry-run` | `false` | Print rendered Sheet A & Sheet B prompts without calling `libtv` |

### Outputs Produced

- `<name>_frames64_384x832.png` — **Final game-ready 1× RGBA sprite sheet (`384×832`, 6×13, 72 frames)**
- `<name>_frames64_2x_preview.png` / `<name>_frames64_2x_dark_preview.png` — 2× nearest-neighbor previews on light gray and dark dungeon (`#181c2b`) backgrounds for halo QA
- `<name>_sheetA_384x384.png` / `<name>_sheetB_384x384.png` — Individual 1× `6×6` sheets + light & dark `4x_preview.png`
- `<name>_sheetA_raw.*` / `<name>_sheetB_raw.*` — Raw 2K downloads from LibTV
- JSON QA summary printed to stdout (`iou`, `areaRatio`, `meanDriftPx`, `maxDriftPx`, `footDriftPx`, `redLeakPx`, `pinkLeakPx`, `borderTouchCells`)

---

## Standalone Sub-Steps (Customize or Re-Run)

### 1. Re-Extract Templates from a Different Base `384×832` Sprite Sheet

Pre-built templates and masks are already bundled in [resources/](./resources/). Only run this if swapping to a different `frames64` base pose pack:

```bash
python3 .agents/skills/octopath-sprite-sheet-72/scripts/extract_templates.py \
  --source path/to/base_frames64.png \
  --out-dir .agents/skills/octopath-sprite-sheet-72/resources \
  --scale 4
```

### 2. Re-Run Post-Processing Only (e.g., Tune Threshold or Stitch After Reroll)

```bash
python3 .agents/skills/octopath-sprite-sheet-72/scripts/postprocess_sheet.py \
  --sheet-a gen/sprites/hero/hero_sheetA_raw.jpg \
  --sheet-b gen/sprites/hero/hero_sheetB_raw.png \
  --out-dir gen/sprites/hero \
  --prefix hero \
  --white-thresh 228 \
  --max-snap 2
```

---

## Verification Checklist & Gotchas

After generation, always inspect `<name>_frames64_2x_preview.png` (and stdout JSON metrics):

1. **QA metric thresholds (healthy `General image V2.1` run)**:
   - `iou >= 0.78`, `footDriftPx <= 0.5`, `meanDriftPx <= 1.2`, `redLeakPx <= 20`, `pinkLeakPx == 0`.
   - If one sheet looks off, reroll ONLY that half with `--sheet A` or `--sheet B`, then stitch with `postprocess_sheet.py`.
2. **Never use bright orange for hand blocks**: Bright orange hands + attack prompts can trigger tiny floating fireball hallucinations; bundled templates use **pink (`#FF77CC`)** hands and forbid extra VFX.
3. **Specify asymmetric accessories explicitly**: Pass `--accessory-rule` whenever the character has a one-sided sash, cape clasp, or pauldron so front/side/back frames don't flip left↔right.
4. **Do not shrink raw 2K outputs with bilinear/lanczos**: Always run `postprocess_sheet.py` (core-pixel median downsampling) to keep 1× hard pixel edges and crisp binary alpha.
5. **Template caching**: Uploaded static template `nodeKey`s are cached in `.libtv/octopath_sprite_72_cache.json` (verified live before reuse) so batch-generating dozens of characters won't clutter the canvas with duplicate template uploads.
