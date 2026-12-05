---
name: octopath-sprite-sheet-72
description: >-
  Universal pixel-art sprite-sheet motion transfer & Octopath 72-frame generator via libtv CLI
  and General image V2.1. Accepts EITHER any user-provided reference sprite sheet / folder of
  animation strips (Idle/Run/Attack/Hurt/Death, any cell size & frame count) to transfer its
  exact animations onto a new character reference image, OR uses the built-in 72-frame
  (384x832, 6x13, 64x64/cell) Octopath Traveler / HD-2D JRPG preset. Automatically packs frames
  into LibTV-friendly grids, extracts 1px-outlined semantic body-region color-block templates
  (sky blue head, yellow face, pink hands, mint torso, lavender legs, cobalt feet, optional teal
  weapon, red back-facing outline), generates 2K image2image outputs, and recovers crisp 1x
  native pixel RGBA sheets + sliced animation strips. Use when the user asks for sprite-sheet
  motion transfer (动作迁移 / 精灵图换皮 / 参考精灵图生成新角色动作), converting a character ref
  into walk/run/attack/hurt/death animations, or generating a full Octopath 72-frame sprite sheet.
---

# Universal Sprite Motion Transfer & Octopath 72-Frame Sheet (`libtv` + General image V2.1)

Supports two workflows in one skill:
1. **Universal Motion Transfer (`transfer.py`)**: Supply **any** reference pose sprite sheet (`--pose-sheet`) or folder of horizontal animation strips (`--pose-dir`, e.g. `Idle.png`, `Run.png`, `Attack01.png`, `Hurt.png`, `Death.png`) + a target character reference (`--ref`). Automatically packs into a LibTV-friendly aspect ratio, builds a 1px-outlined semantic body-region template, generates via `General image V2.1`, recovers 1× Perfect-Pixel RGBA, and slices back into individual animation strips.
2. **Octopath 72-Frame Preset (`generate.py`)**: Built-in `384×832` (`6×13`, `64×64`/cell, 72 frames) preset split into two `6×6` (`1:1`) sheets with bundled templates.

Requires `libtv` logged in and `.libtv/project.json` in the working directory, plus Python 3.8+ with `numpy` and `Pillow`.

---

## Why Semantic Body-Region Templates Work

- **Aspect-ratio locked grid packing**: Packing frames into native LibTV ratios (`1:1`, `4:3`, `3:2`, `16:9`) eliminates aspect-ratio distortion (e.g., 48 frames → `8×6` `4:3`; 72 frames → two `6×6` `1:1` sheets).
- **Semantic color-block joints + 1px outline**: Strips the source sprite's clothing/hair texture bias while locking joint positions and facing:
  - **Black `#000000`** outer outline: front / side facing
  - **Bright Red `#E60000`** outer outline: back facing (no face drawn)
  - **Sky Blue `#66B8FF`**: head / hair / hat
  - **Yellow `#FFE680`**: face (front/side only)
  - **Pink `#FF77CC`**: hands / wrists (never bright orange — avoids fireball hallucinations)
  - **Mint Green `#70D888`**: torso / upper body / arms
  - **Lavender `#C288FF`**: lower body / legs
  - **Cobalt Blue `#3D62D6`**: feet / boots
  - **Teal `#2EC4B6`** *(optional, `--has-weapon`)*: held weapon / staff / prop
- **Default model: `General image V2.1`** (`modeType=image2image`, `quality=2K`): Measured **0.00–0.90 px foot-Y drift** and clean hard-edge pixel art (see [benchmark.md](./references/benchmark.md)).
- **Perfect Pixel 1× recovery (`postprocess_grid.py` / `postprocess_sheet.py`)**:
  1. High-res border flood-fill background removal (strips white + exterior neutral off-white haze).
  2. Per-cell sub-pixel grid-phase optimization (`[-0.4, +0.4]`) + core-region medoid sampling (eliminates mixels and blended colors).
  3. Detached-blob cleanup + outer halo defringe + 1px hue-matched dark-outline closure (`0%` white halo on dark dungeon backgrounds).
  4. Unified perceptual palette quantization (Farthest-Point + weighted K-Means, default `--colors 40`, zero dithering).
  5. Optional ±2 px foot-anchor micro-snap + light & dark (`#181c2b`) QA previews + automatic strip slicing.

---

## Mode 1: Universal Sprite Motion Transfer (`transfer.py`)

### From a Folder of Animation Strips (`--pose-dir`)

```bash
python3 .agents/skills/octopath-sprite-sheet-72/scripts/transfer.py \
  --pose-dir "path/to/Wizard" \
  --ref "path/to/new_character.png" \
  --name my_witch \
  --desc "深紫黑色尖顶女巫帽（红带青点）、浅棕色波浪长发、白皙圆脸豆豆眼、深蓝黑红边学院袍、棕色斜挎包、深棕短靴" \
  --has-weapon \
  --weapon-desc "棕色木质法杖，杖顶镶嵌青蓝色水晶球" \
  --head-rule "贴合模板尖顶帽与Q版大头比例" \
  --out-dir gen/sprites/my_witch
```

### From an Existing Grid Sprite Sheet (`--pose-sheet`)

```bash
python3 .agents/skills/octopath-sprite-sheet-72/scripts/transfer.py \
  --pose-sheet "path/to/reference_sheet.png" \
  --cell 64x64 \
  --ref "path/to/new_character.png" \
  --name my_hero \
  --desc "金色短发、银白色骑士板甲、白色金边披风、银色长枪" \
  --has-weapon \
  --head-rule "替换为金色短发，不保留原模板头饰" \
  --max-snap 0 \
  --out-dir gen/sprites/my_hero
```

### Key Flags (`transfer.py`)

| Flag | Default | Purpose |
| --- | --- | --- |
| `--pose-dir` / `--pose-sheet` | *(one required)* | Source animation strip folder OR single grid sprite sheet |
| `--cell` | auto for dir | Cell size `W` or `WxH` (required for `--pose-sheet`) |
| `--order` | smart default | Comma-separated strip order (e.g. `Idle,Run,Attack01,Attack02,Hurt,Death`) |
| `--grid` / `--ratio` | auto | Override packed grid `CxR` (e.g. `8x6`) and LibTV ratio (`4:3`, `1:1`, `16:9`) |
| `--has-weapon` | `false` | Annotate held weapon/staff protrusions in teal (`#2EC4B6`) |
| `--weapon-desc` | `""` | Target character's weapon description (keeps weapon consistent across all frames) |
| `--head-rule` | `""` | Explicit head/hat adaptation rule (keep hat vs replace hat with hair) |
| `--back-anims` / `--back-cells` | `""` | Mark back-facing animations or `r:c` cells with bright-red `#E60000` outlines |
| `--actions-file` | auto | Optional UTF-8 text file with detailed per-row/cell action descriptions |
| `--ref` / `--name` / `--desc` | *(required)* | Target character reference image, output prefix, and detailed visual description |
| `--accessory-rule` | `""` | Explicit left/right rule for asymmetric items (satchel, cape clasp, pauldron) |
| `--max-snap` | `2` | Foot-Y / center-X snap clamp in px (`0` when target proportions differ from source) |
| `--colors` | `40` | Unified perceptual palette size (`0` disables quantization) |
| `--dry-run` | `false` | Build semantic template & print rendered prompt without calling `libtv` |

### Standalone Sub-Steps (Universal Mode)

1. **Pack & Segment Only**: `scripts/pack_and_segment.py --src-dir <dir> --has-weapon --out-dir <tmpl_dir>` — inspect `tmpl_seg_4x.png` before spending a generation call.
2. **Post-Process Only**: `scripts/postprocess_grid.py --raw <raw.png> --manifest <manifest.json> --gt-mask <gt_mask.npz> --out-dir <out> --prefix <name>` — tune `--white-thresh`, `--max-snap`, or `--colors` without regenerating.

---

## Mode 2: Octopath 72-Frame Preset (`generate.py`)

Turns a 3-view pixel chibi ref into a `384×832` (`6×13`, `64×64`/cell, 72 frames) Octopath `frames64` sheet using bundled `6×6` Sheet A & Sheet B templates in [resources/](./resources/):

```bash
python3 .agents/skills/octopath-sprite-sheet-72/scripts/generate.py \
  --ref gen/refs/B8_variants/B8_var_9.png \
  --name B8_var_9 \
  --desc "短黑发、琥珀色眼睛、深蓝灰色锯齿披风兜帽、金色胸扣与斜腰带、米白色单侧挂布、深色护甲裤与长靴" \
  --accessory-rule "米白挂布保持一致性：正面时垂在画面右侧，背面时垂在画面左侧，朝左侧面时垂在身侧偏后。" \
  --out-dir gen/sprites/B8_var_9
```

- Use `--sheet A` or `--sheet B` to reroll only one half, then stitch with `scripts/postprocess_sheet.py`.
- Re-extract preset templates from a different `384×832` base with `scripts/extract_templates.py`.

---

## Verification Checklist & Practical Gotchas

After generation, always inspect both `*_light_preview.png` and `*_dark_preview.png` plus stdout JSON metrics:

1. **Healthy QA thresholds (same-proportion transfer)**:
   - `footDriftPx <= 1.0`, `meanDriftPx <= 1.5`, `borderHaloPct == 0.0`, `pinkLeakPx == 0`, `borderTouchCells == 0`.
   - If the target character is naturally taller than the source pose (e.g., 48px knight on 30px chibi template), set `--max-snap 0` so snapping doesn't pull feet upward toward the smaller mask.
2. **Colored background / ground shadows on `--ref`**: `prompt_generic.txt` explicitly forbids inheriting colored backgrounds or ground drop shadows from `--ref`. Always verify `*_dark_preview.png` for trapped white pockets between arms and held staffs/spears.
3. **Never use bright orange for hand blocks**: Bundled and generic templates use **pink (`#FF77CC`)** hands and **teal (`#2EC4B6`)** weapons to prevent fireball hallucinations on attack frames.
4. **Hit-flash red outlines in source `Hurt` strips**: `pack_and_segment.py` automatically neutralizes bright-red hit-flash outlines on `Hurt`/`Hit`/`Damage` strips into neutral interior seams so they are never mistaken for back-facing red outlines.
5. **Custom per-row action descriptions (`--actions-file`)**: Auto-generated action lines work out of the box, but for complex multi-phase attacks or fallen death frames (e.g., preventing the model from vanishing the character on the final Death frame), passing a concise `--actions-file` noticeably improves frame-to-frame continuity.
6. **Do not shrink raw 2K outputs with bilinear/lanczos**: Always run `postprocess_grid.py` / `postprocess_sheet.py` for hard 1× pixel edges and crisp binary alpha.
