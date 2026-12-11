---
name: battlefield-from-image
description: >-
  End-to-end pipeline that turns a generated 4K isometric tactical map PNG (from iso-tactical-map)
  into a self-contained per-map bundle folder (<bundle-root>/<map_id>/) holding the 4K map, all
  used terrain tiles, extracted transparent RGBA buildings, 1x4 clockwise 90-degree four-direction
  building sheets, and BattlefieldLoader-compatible JSON for game-archive import and web preview.
  Use when the user asks to extract buildings from a
  tactical map image, generate 4-direction building sheets from a map, convert a map image into a
  playable battlefield JSON, or package a map and its assets into a per-map folder.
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
- **Verify**: view `$BUNDLE/buildings/rotations/rotations_overview.png` to confirm true 3D clockwise 90° rotation. Pass `--only <building_name>` to selectively regenerate any single building.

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

### Stage 6 — Import and Publish in Game Archive

In the game-archive map list, choose **导入地图包** and select the reviewed `tactical_maps/<map_id>/` folder. The importer reads the manifest, validates the battlefield and image bytes, and creates a map draft with its textures in the project asset library. Link the draft to a campaign level and publish through game-archive. Godot downloads and installs that published release through the Studio project screen.

## Critical Engine & Pipeline Gotchas

1. **Keep `tactical_maps/` as the local workspace**: preview and import directly from the bundle. The map's custom images travel in the game-archive release; keep the Godot project's built-in asset and battlefield directories out of this workflow.
2. **Walkable bridges**: Either render as `plain` + `tile_overrides` without placing in `buildings`, OR place the 3D bridge entity in `buildings` with `render.interior` (`enabled: true`, side rails `#`, walkable deck `D...D`, `reveal_zoom: 3.9`, `hide_zoom: 3.8`, uniform ground `z` across its footprint) so the bridge renders physically while units walk across it.
3. **`General Image 3` has no `background=transparent` flag**: Prompt for pure `#FFFFFF` background with dark pixel outlines and zero ground shadows, then remove outer background + enclosed white holes (`white_thresh=236`, `chroma_max=16`) + 1px neutral halo defringe.
4. **LibTV URL extraction & parallel batching**: Always read `info["data"]["url"][0]` (not recursive URL search) and run `upload` + `node create` sequentially before parallel `--run`.
5. **Valid profession IDs** (`game/data/professions.json`): `swordsman`, `knight`, `archer`, `mage`, `berserker`, `assassin`, `lancer`, `priest`, `recruitKnight`, `soldier`, `pegasusKnight`, `bishop`.
