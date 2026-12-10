---
name: battlefield-from-image
description: >-
  End-to-end pipeline that turns a generated 4K isometric tactical map PNG (from iso-tactical-map)
  into a Godot-playable BattlefieldLoader JSON (data/battlefields/<id>.json) complete with
  extracted transparent RGBA buildings, 1x4 clockwise 90-degree four-direction building sprite
  sheets (2048x512 in assets/buildings/), archived 128x128 terrain tile overrides (assets/tiles/),
  3D elevation block_layout, and automated Godot headless validation. Use when the user asks to
  extract buildings from a tactical map image, generate 4-direction building sheets from a map,
  convert a map image into a playable battlefield JSON, or run the full map-to-JSON pipeline.
---

# Battlefield from Tactical Map Image (`libtv` + Godot)

Converts a 4K isometric tactical map image (generated via `iso-tactical-map` + `terrain-tile-3x3`)
into a **verified, directly playable Godot battlefield** (`data/battlefields/<id>.json`) with
extracted buildings, 4-direction rotation sheets, per-cell custom tile overrides, and 3D height.

All commands run from the project root with:
```bash
S=".agents/skills/battlefield-from-image/scripts"
```

## Full 4-Stage Pipeline

### Stage 0 — Prerequisites
- A 4K floating-island isometric tactical map PNG (from `iso-tactical-map`, dark navy background, zero clipping, zero plants/UI).
- A map spec JSON cloned from [templates/map_spec_example.json](./templates/map_spec_example.json).
- `libtv` logged in and `.libtv/project.json` present in the project root.

### Stage 1 — Extract Buildings to Transparent RGBA (`extract_buildings.py`)
Uses **General Image 3** (`modeType=image2image`, `4K`, `thinking=HIGH`, `ratio=3:2` for 2×3 or `1:1` for 2×2 / 3×3) to extract up to 9 structures from the map onto a pure `#FFFFFF` background, then splits cells and strips both outer white background and enclosed white holes (windows, rope railings, palisade gaps) with 1px halo defringe.

```bash
python3 "$S/extract_buildings.py" \
  --spec tmp/tactical_maps/map02/spec.json \
  --out-dir tmp/tactical_maps/map02/buildings
```
- **Verify**: view `tmp/tactical_maps/map02/buildings/extracted_preview.png` (dark checkerboard) to confirm crisp outlines and zero white halo.
- Pass `--map-node <nodeKey>` if the 4K map is already uploaded to LibTV; pass `--skip-generate` to re-run only the alpha cutout/splitting.

### Stage 2 — Generate 1×4 Four-Direction Building Sheets (`gen_building_rotations.py`)
Sequentially uploads & creates one **General Image 3** (`ratio=4:1`, `4K`, `thinking=HIGH`) node per building (avoiding LibTV group races), runs all nodes in parallel, strips white background, splits `dir0`–`dir3` individual frames, and repacks into Godot-standard **`2048×512`** (`4 × 512×512`, `four_directions`) sheets at `assets/buildings/<prefix>_<name>/sheet.png`.

```bash
python3 "$S/gen_building_rotations.py" \
  --spec tmp/tactical_maps/map02/spec.json \
  --extracted-dir tmp/tactical_maps/map02/buildings/extracted \
  --out-dir tmp/tactical_maps/map02/buildings/rotations \
  --archive-dir assets/buildings
```
- **Verify**: view `rotations_overview.png` (dark checkerboard) to confirm true 3D clockwise 90° rotation (no mirrored frames, doorways/breaches rotate accurately).
- If a single building needs regeneration, tighten its `rotation_views` in `spec.json` and pass `--only <building_name>`.

### Stage 3 — Sample Isometric Grid Coordinates (`sample_grid.py`)
Detects the floating-island diamond bounds in the 4K PNG, draws a labeled `(x, y)` coordinate grid aligned to Godot's `yaw=45°` isometric convention (`(0,0)` at top corner, `x` down-right, `y` down-left), and prints per-cell color heuristics (`w`/`g`/`E`/`S`/`d`/`.`).

```bash
python3 "$S/sample_grid.py" \
  --image tmp/tactical_maps/map02/map_4k.png \
  --cols 16 --rows 10 \
  --out tmp/tactical_maps/map02/grid_labeled_16x10.png
```
- **Verify**: view `grid_labeled_16x10.png` and fill `rows`, `elevated_cells`, `tile_zones`, `buildings`, `playerUnits`, `enemyUnits`, and `reinforcements` in `spec.json`.

### Stage 4 — Build & Headless-Validate Battlefield JSON (`build_battlefield_json.py`)
Archives `128×128` terrain tiles into `assets/tiles/<prefix>/`, registers all `user_assets` with real `sha256`/`bytes`/`width`/`height`, builds `block_layout` + `tile_overrides` + `buildings`, writes `data/battlefields/<id>.json`, and runs **Godot Headless `BattlefieldLoader.load_battlefield()`** to confirm `ok=true`.

```bash
python3 "$S/build_battlefield_json.py" \
  --spec tmp/tactical_maps/map02/spec.json \
  --out data/battlefields/ch02_trade_road_pass.json \
  --verify
```

---

## Critical Engine & Pipeline Gotchas

1. **Walkable bridges MUST NOT be placed in `buildings`**: `BuildingLayout.blocking_cells()` marks all `occupied_cells` of a non-interior building as impassable. Keep impassable structures (watchtowers, ruins, palisades, barricades) in `buildings`, and render walkable bridges/causeways as `plain` cells with custom `tile_overrides` (while still archiving their 4-direction sheets in `assets/buildings/` for editor/prop use).
2. **`General Image 3` has no `background=transparent` flag**: Always prompt for pure `#FFFFFF` background with dark pixel outlines and zero ground shadows, then remove both outer background and enclosed white holes (`white_thresh=236`, `chroma_max=16`) + 1px neutral halo defringe.
3. **LibTV URL extraction**: Always read `info["data"]["url"][0]` (not recursive URL search, which can grab `params.imageList[0].url` input refs).
4. **LibTV parallel batching**: Always upload & `node create` sequentially inside a group before running `--run` in parallel threads, or group membership can race.
5. **Unit & building placement rules**: `BattlefieldLoader` rejects any JSON where units or reinforcements overlap each other, overlap a building's rotated footprint, or stand on `water`/`wall`. Always run `--verify` so Godot validates every rule before finishing.
6. **Valid profession IDs** (`data/professions.json`): `swordsman`, `knight`, `archer`, `mage`, `berserker`, `assassin`, `lancer`, `priest`, `recruitKnight`, `soldier`, `pegasusKnight`, `bishop`.
