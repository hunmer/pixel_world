---
name: weapon-equip-system
description: >-
  End-to-end pixel-art weapon-equipping & attack-animation pipeline via libtv CLI.
  Asks about a character sprite sheet before generating attack frames. Uses the
  bundled mannequin by default or sprite-style-transfer with General Image 3
  (NanoBanana3) for a supplied sheet.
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
  - `scripts/generate_attack.py` — 一键拼接角色参考与动作引导，调用 General Image 3，导出透明序列帧、横条及 GIF。默认素体可离线导出。
  - `scripts/slice_weapons.py` — Slices 3×3 transparent weapon sheet into native pixel PNGs + `weapons_manifest.json`.
  - `scripts/split_grid_video.py` — Splits 3×3 MP4 into 9 cell MP4s/GIFs + `timeline_3x3.png` + interactive `index.html` review page.
  - `scripts/video_to_sprites.py` — Extracts white-bg cell MP4s into crisp 64×64 transparent RGBA frames & strips (`--max-frames 16` default).
  - `scripts/compare_and_export.py` — Auto-fits weapon `(x, y, rot, scale)` from `R1 - R2` diff, composites character + weapon + per-frame occlusion masks, exports merged strips and 3-row `compare_<action>.png` sheets.
  - `scripts/build_editor_bundle.py` — Bundles sprites, R1 refs, weapons, and `weapon_attach_data.json` into `editor_assets.js` for zero-CORS `editor.html`.
- **Interactive Editor**: `tools/weapon_equip/editor.html` (serve with `python3 -m http.server 8765 --directory tools/weapon_equip`).

---

## Step 0 — 确定角色精灵图来源

生成攻击序列帧前，先检查本轮对话中的附件、路径及用户已指定的角色素材。来源尚未明确时，先询问并等待回答：

> 是否提供角色精灵图？可以上传图片或指定项目内路径。没有的话，我会使用技能内置的默认素体。

- **未提供，用户选择默认**：使用 `resources/mannequin_sheet_4dir.jpeg` 及配套待机图、网格图。已有目标动作时复用 `tools/weapon_equip/assets/sprites/<action>/` 的空手帧，否则按步骤 1–5 补齐素材。需要挂载武器时继续步骤 6–7。
- **已提供或指定精灵图**：直接执行下方[自定义角色序列帧](#custom-character-frames)。用户表示会提供但还没给出文件时，请其上传或指定路径。文件无法读取时说明原因，请其补充有效来源，禁止静默切换到默认素体。
- 用户已给出选择时不重复询问。仅调整武器、轨迹或遮罩且无需生成角色帧时跳过此步骤。

## 一键生成攻击序列帧

已有空手动作参考时优先使用此入口。先按步骤 0 确定来源。自定义角色先读取下方关联的 `sprite-style-transfer` 技能，脚本已实现多行引导填空，无需重复手工上传或运行其他生成脚本。

从仓库根目录运行，使用 `uv run --script` 自动准备依赖，已安装 NumPy 和 Pillow ≥ 9.1 时也可替换为 `python3`。在线生成需要已登录的 LibTV CLI 及已选画布。以下命令分别对应不同场景，按需选一条。

```bash
SCRIPT=".agents/skills/weapon-equip-system/scripts/generate_attack.py"

# 自定义角色：一次完成参考图拼接、上传、生成、切帧和预览
uv run --script "$SCRIPT" --sheet "path/to/hero.png" --rows "14,15,-2,-16" --action sword_slash

# 默认素体：直接使用已有动作，不调用模型
uv run --script "$SCRIPT" --action sword_slash

# 只检查排版，不上传
uv run --script "$SCRIPT" --sheet "path/to/hero.png" --rows "14,15,-2,-16" --prepare-only

# 离线重切：使用同一角色图、参考行、动作和完整生成网格
uv run --script "$SCRIPT" --sheet "path/to/hero.png" --rows "14,15,-2,-16" --action sword_slash --result "path/to/result.png"
```

- `--rows` 是原图行号，从 1 开始，负数表示水平翻转。示例适用于项目主角，其他角色先查看原图再选同朝向参考行。省略时取前四行。`--cell` 指定原图方格边长，默认 64。
- `--action` 默认 `sword_slash`，运行 `--help` 查看全部动作。默认读取 `tools/weapon_equip/assets/sprites/<action>/`。可用 `--pose-dir` 指向 1–16 张 64×64 透明空手帧（`frame_00.png` 等），用 `--hint` 覆盖动作描述。`--group` 指定 LibTV 分组。
- 默认在 `tools/weapon_equip/samples/<角色>/<动作>_<时间>/` 新建目录。可传 `--out` 指定空目录。自定义角色保存 `rows.png`、`guide.png`、`layout.json` 和提示词，在线生成另存 `job.key` 和 `result.png`。切帧后得到 `frame_*.png`、`strip.png`、`preview.gif`，默认 10 fps，可用 `--fps` 修改。
- 先检查空手预览和原始网格。人物方向、握持手及残留武器仍需目视验收。持武器预览与轨迹校准按下方自定义角色第 6 步单独执行。

## Default Mannequin & Motion References (Two-Stage Weapon-Then-Erase)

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

<a id="custom-character-frames"></a>
## 自定义角色序列帧

读取并执行 [sprite-style-transfer](../sprite-style-transfer/SKILL.md) 的 Stage 2 引导填空法（Mode B）。已有像素角色时跳过 Mini 阶段。此分支指定 **General Image 3（NanoBanana3，LibTV 模型键 `nebula-3`）**，覆盖该技能的默认模型。用 `libtv model search "General Image 3"` 确认名称。不可用时告知用户并询问替代方案，不自行切换模型。

1. **裁取原帧**。读取用户精灵图的帧尺寸、方向、脚底基线和人物高度。选取同一角色、同一朝向的待机、跑动、受击等几行动作，保留原始像素比例。只用原角色帧确定外观。
2. **准备动作**。优先使用用户指定的动作参考或 `tools/weapon_equip/assets/sprites/<action>/frame_*.png`，按帧号排列。缺少动作时再用步骤 1–5 制作对应的空手参考。带武器的 R1 留给后续挂点校准，避免把武器画进人物层。
3. **多行填空**。按帧数灵活排版。16 帧可用 8 列 × 6 行，上下各两行原角色，中间两行按播放顺序放入红框标记的空手动作引导。另导出同序的 8 列 × 2 行动作参考。对齐脚底、缩放到原角色高度，采用最近邻放大。记录每格坐标、目标格与帧号映射。不要套用固定九宫格或只提取一个空格。
4. **生成**。分别上传引导图和动作参考图，将两个节点键填入下方命令和提示词。示例参数适用于上述 8 × 6 方格布局，其他布局同步调整画幅、行列和目标范围。

```bash
libtv node create "character_attack_fill" -g "$GROUP" -t image \
  -s "model=General Image 3" -s "modeType=image2image" \
  -s "ratio=4:3" -s "resolution=2K" -s "thinking=HIGH" -s "outputType=png" \
  --left "$SHEET_NODE" --left "$POSE_NODE" --prompt "$PROMPT" --run
```

提示词示例（向右单手横斩，其他动作按实际持握方式调整）：

> 保持 {{Node <SHEET_NODE>}} 的 6 行 8 列布局，第 1、2、5、6 行原样保留。只在第 3、4 行逐格把引导人物替换为原角色，完成后擦掉红框。严格逐格对应 {{Node <POSE_NODE>}} 的两行动作，保持重心、脚底、双肩、拳头坐标和时序。复制原角色脸型、发型、服饰、头身比、色板、像素颗粒和描边。近侧右手始终握紧，从画面左侧后拉蓄力，横跨胸前向右随挥，再回到待机，全程不换手。人物空手，纯白背景，无武器、道具、文字、阴影和特效。

5. **提取与验收**。保存模型原图，按实际输出尺寸换算目标格坐标，仅裁取目标帧。按格从边界去除连通背景，清除残留红框。用统一比例和基线保留帧间位移，导出每帧 64×64 的透明 RGBA 横条及空手 GIF，每个动作最多 16 帧。检查漏帧、串格、角色漂移、武器残留和换手。
6. **分层预览**。以原动作轨迹为起点，按新角色逐帧校准握点、角度、缩放、前后层和遮罩，另导出持武器 GIF。检查蓄力、随挥及收势，战斧和战锤起势向右下方自然下垂。仅对齐的素体 R1/R2 可做步骤 6 的差分拟合。角色样片与默认素材分目录保存，预览任务不覆盖正式精灵图。
