---
name: battlefield-from-image
description: >-
  将等距战棋原图转成含地块、透明建筑、四向图和 BattlefieldLoader JSON 的 game-archive 地图包。
  用于从地图提取建筑、初始化不规则占地、复原方块和小物件、按截图修复局部缺失、渲染核对与打包。
  Convert isometric tactical maps into playable battlefield bundles, extract four-direction building sheets,
  or restore missing props and terrain from reference images.
---

# Battlefield from Tactical Map Image (`libtv` + Godot)

Converts a 4K isometric tactical map image (generated via `iso-tactical-map` + `terrain-tile-3x3`)
into a **self-contained per-map folder** (`<bundle-root>/<map_id>/`) containing the map images,
every terrain tile used, extracted buildings + 4-direction sheets, and the **BattlefieldLoader JSON**
for game-archive preview, import, and publication.

All commands run from the repo root with:
```bash
S=".agents/skills/battlefield-from-image/scripts"
MAP_ID="ch01_silver_tear_ford"
BUNDLE="tactical_maps/$MAP_ID"
```

## Per-Map Bundle Layout (`tactical_maps/<map_id>/`)

```text
<map_id>/
├── spec.json                              # 地图配置快照
├── <map_id>.json                          # 战场 JSON，供 game-archive 导入
├── manifest.json                          # 本地图全部产出文件清单
├── map/                                   # 4K 地图、1080p 预览、100% 裁切、网格底图、坐标核对图
├── tiles/                                 # 方块参考表 + 本地图用到的全部 128x128 RGBA 地块
└── buildings/
    ├── buildings_grid_raw.png             # 2x3/3x3 建筑提取原图
    ├── extracted_preview.png              # 建筑透明抠图验收图
    ├── extracted/<name>.png               # 独立透明建筑单图
    ├── sheets_2048x512/<prefix>_<name>_sheet.png  # 引擎标准 2048x512 四面图
    └── rotations/                         # 4K 四面原图、dir0..3 单帧与总览验收图
```

## Pipeline

### Stage 0 — 按原图分区清点与校准

整图复原或局部补件时，先读 [建筑与地块复原指南](references/restoration.md)。从原图独立记录关键区域的物件数量、相对位置和地块采样点，写入 `$BUNDLE/map/restoration.json`。先确认实际网格尺寸，按建筑落地点定位。示例尺寸和素材 ID 只适用于对应示例。已有包保留主 spec 与校准，按缺件分批补提。

**首次设置占地**　对每种建筑先按[落地网格标注](references/restoration.md#初始化建筑占地)记录朝向 0 的地基、柜台、货箱、支柱与通道。用地面网格量宽高，排除屋檐、旗帜和阴影。缺角或后侧外伸在首次构建前标好，别等到导入后再补。

### Stage 1 — Extract Buildings to Transparent RGBA (`extract_buildings.py`)
Uses **General Image 3** (`modeType=image2image`, `4K`, `thinking=HIGH`, `ratio=3:2` for 2×3 or `1:1` for 2×2 / 3×3) to extract up to 9 structures from the map onto pure `#FFFFFF` background, splits cells, and strips both outer white background and enclosed white holes (windows, rope railings, palisade gaps).

```bash
python3 "$S/extract_buildings.py" \
  --spec "$BUNDLE/spec.json" \
  --out-dir "$BUNDLE/buildings"
```
- **Verify**: view `$BUNDLE/buildings/extracted_preview.png`.

### Stage 2 — Generate 1×4 Four-Direction Building Sheets (`gen_building_rotations.py`)
Sequentially uploads & creates one **General Image 3** (`ratio=4:1`, `4K`, `thinking=HIGH`) node per building, runs all nodes in parallel, strips white background, splits `dir0`–`dir3` individual frames, and repacks into **`2048×512`** (`4 × 512×512`, `four_directions`) sheets.

```bash
python3 "$S/gen_building_rotations.py" \
  --spec "$BUNDLE/spec.json" \
  --extracted-dir "$BUNDLE/buildings/extracted" \
  --out-dir "$BUNDLE/buildings/rotations" \
  --archive-dir "$BUNDLE/buildings/sheets_2048x512"
```
- **Verify**: view `$BUNDLE/buildings/rotations/rotations_overview.png` to confirm four distinct views where geometry permits. Raw frames are clockwise. The packed overview uses engine CCW order by default. Pass `--only <building_name>` to selectively regenerate any single building.

### Stage 3 — Sample Isometric Grid Coordinates (`sample_grid.py`)
Detects the floating-island diamond bounds in the 4K PNG, renders a labeled `(x, y)` coordinate grid aligned to Godot's `yaw=45°` isometric convention (`(0,0)` at top corner, `x` down-right, `y` down-left), and prints per-cell color heuristics.

```bash
python3 "$S/sample_grid.py" \
  --image "$BUNDLE/map/${MAP_ID}_4k.png" \
  --cols 16 --rows 10 \
  --out "$BUNDLE/map/grid_labeled_16x10.png"
```

### Stage 4 — Build the Local Battlefield Bundle (`build_battlefield_json.py`)
Packages map images, all used `128×128` terrain tiles, `2048×512` building sheets, `<map_id>.json`, and `manifest.json` into `<bundle-root>/<map_id>/`. The manifest and asset descriptors use bundle-relative paths. Keep these outputs under `tactical_maps/` for preview and import.

```bash
python3 "$S/build_battlefield_json.py" \
  --spec "$BUNDLE/spec.json" \
  --bundle-root tactical_maps
```

构建时优先保留 `building_defs[].footprint.cells` 或转换 `footprint.mask`。只有宽高时，脚本利用校准过的透明图集估算前侧外伸格。核对日志中的基准尺寸与实际格数。越界、建筑重叠或单位踩进建筑会停止构建，按报错坐标修正源定义或摆放后重建。

### Stage 5 — Render, Semantic Blockout Diff, and Review the Built Map

```bash
# 1. Full textured 3D preview (quadrant 0 & 1)
npm --prefix game-archive run render:map -- "$BUNDLE"
npm --prefix game-archive run render:map -- "$BUNDLE" --quadrant 1 --out "$BUNDLE/map/rendered_q1.png"

# 2. Flat-color semantic comparison (General Image 3 ground truth vs 3D flat-color model)
python3 "$S/semantic_compare.py" --bundle "$BUNDLE"
# Reuse existing source_semantic.png after editing spec.json:
python3 "$S/semantic_compare.py" --bundle "$BUNDLE" --skip-generate
# Auto-sample 1:1 grid (e.g. 28x20 / 32x20) from source_semantic.png:
python3 "$S/semantic_compare.py" --bundle "$BUNDLE" --skip-generate --extract-grid --cols 28 --rows 20
```

Open `map/rendered.png` and `map/semantic_compare.png` and compare them with the source image. Check the tile thickness and heights (water blocks automatically drop by half a level for shoreline depth parallax), seamless tile continuity (`seamless_tile.py` runs automatically in Stage 4 unless `--raw-tiles` is passed), building footprints, CCW 4-dir rotations, auto-calibrated base pivots (`calibration.json`), and usable bridge crossings (`interior` enabled bridges keep rails blocking while bridge deck `D...D` stays walkable). Review the JSON report's `unplacedAssets`, then update `spec.json`, rebuild, and render again as needed. The render command needs installed `game-archive` dependencies and Chrome or Chromium (`CHROME_BIN` can point to the executable).

**选择阴影模式**　在 `building_defs[]` 通过 `shadow_mode` 设置。大型连续建筑默认用 `footprint`，训练场、分散的桌椅和营火可用 `alpha` 按各方向的非透明轮廓投影。保留实际阻挡格，切换投影不会改变通行。

**建筑阴影检查**　发现建筑悬浮、柜台缺影、空地发暗或旋转后阴影错位时，按 [building-shadow-check](../building-shadow-check/SKILL.md) 检查四向接地效果。适用于已校准整帧锚点和地面宽度的室外建筑。将示例中的 `pine_forge` 换成当前地图 `buildings[].asset_id`，同类建筑有多个实例时可加 `--instance` 指定实例 ID。

```bash
ASSET_ID="pine_forge"
node ".agents/skills/building-shadow-check/scripts/check.mjs" \
  --map "$BUNDLE/$MAP_ID.json" --asset "$ASSET_ID" \
  --out "tmp/shadows/$MAP_ID/$ASSET_ID"
```

对照 `views.png` 的模拟阴影和占地网格，检查 `report.json` 中的冲突。需要比较修复方案时，按该技能说明用 `--plan` 传入候选渲染参数，查看 `compare.png`。脚本只输出诊断结果。采用方案后将参数写回 `spec.json`，重新执行 Stage 4 和 Stage 5，并用实渲确认。

**复原自检** 用 Python 3.9+ 检查构建后的成品。交付 ZIP 时加 `--zip "$BUNDLE.zip"`。要求保持战斗配置时，在改动前另存原始战场 JSON，并用 `--baseline` 指向该副本。按[复原指南](references/restoration.md)给关键路线和易漏物件设约束。失败时按坐标修源配置、重建、重打包，再检查同一交付物。报告已核对的范围，路线数为 0 表示未验证通路。

```bash
python3 "$S/check_restoration.py" --bundle "$BUNDLE" --reference "$BUNDLE/map/restoration.json"
```

逐类核对 `user_assets[资产ID].render.footprint`，重点检查外伸柜台不能站人、凹口和门前通路可走。将人工修正写回 spec，保留校准参数。再对照原图和双视角局部实渲，检查物件遗漏、遮挡和纹理接缝。即使 `unplacedAssets` 为空，也可能漏掉未登记物件。局部修复交付对应区域的实渲截图。

### Stage 6 — Import and Publish in Game Archive

Only import or publish when requested. In the game-archive map list, choose **导入地图包** and select the reviewed `tactical_maps/<map_id>/` folder. The importer reads the manifest, validates the battlefield and image bytes, and creates a map draft with its textures in the project asset library. Link the draft to a campaign level and publish through game-archive. Godot downloads and installs that published release through the Studio project screen.

## Critical Engine & Pipeline Gotchas

1. **Keep `tactical_maps/` as the local workspace**: preview and import directly from the bundle. The map's custom images travel in the game-archive release; keep the Godot project's built-in asset and battlefield directories out of this workflow.
2. **Walkable bridges**: Either render as `plain` + `tile_overrides` without placing in `buildings`, OR place the 3D bridge entity in `buildings` with `render.interior` (`enabled: true`, side rails `#`, walkable deck `D...D`, `reveal_zoom: 3.9`, `hide_zoom: 3.8`, uniform ground `z` across its footprint) so the bridge renders physically while units walk across it.
3. **`General Image 3` has no `background=transparent` flag**: Prompt for pure `#FFFFFF` background with dark pixel outlines and zero ground shadows, then remove outer background + enclosed white holes (`white_thresh=236`, `chroma_max=16`) + 1px neutral halo defringe.
4. **LibTV URL extraction & parallel batching**: Always read `info["data"]["url"][0]` (not recursive URL search) and run `upload` + `node create` sequentially before parallel `--run`.
5. **Valid profession IDs** (`game/data/professions.json`): `swordsman`, `knight`, `archer`, `mage`, `berserker`, `assassin`, `lancer`, `priest`, `recruitKnight`, `soldier`, `pegasusKnight`, `bishop`.
