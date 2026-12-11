---
name: iso-tactical-map
description: >-
  Generates complete, uncropped, plant-free isometric 2D voxel/pixel-art SRPG tactical battle
  maps via the libtv CLI using General Image 3 (2K/4K/8K). Feeds a precision isometric diamond
  grid base image (28x28, 56x56, 84x84, 112x112, 224x224, or custom NxM) together with a
  plant-free tile material sheet so the output strictly obeys tile count, keeps generous dark
  margins with zero edge clipping, and avoids unwanted trees/foliage/UI. Use when the user asks
  for isometric tactical maps / 战棋地图 / 大尺寸方块地图 / 网格约束地图 / 无植物地形棋盘, or
  wants to generate custom grid base templates for libtv map generation.
---

# Isometric SRPG Tactical Map (`libtv`)

Generates full, uncropped floating isometric voxel battlefields with exact grid-scale control via
**General Image 3** (`nebula-3`, `modeType=image2image`, `ratio=16:9`, `thinking=HIGH`).

## Why Two References (Grid Base + Tile Sheet)

- **Grid base** (`assets/grid_<N>x<N>.png`): locks the exact tile count, 2:1 isometric projection,
  diamond silhouette, base slab thickness, and ~10% dark margin on all 4 edges. Text-only grid
  counts (e.g. "28x28") collapse into ~10x10 chunky blocks; feeding the base image forces ~1:1
  adherence.
- **Pure terrain tile sheet** (`assets/tactical_tiles_3x6.png`): supplies 18 plant-free isometric
  pixel blocks (grass/dirt/stone/brick/cobble/water, snow/snow-rock/blue-ice/dark-slate/basalt/lava,
  sand/dune/carved-sandstone/red-sandstone/terracotta/gravel) without leaking flowers, trees, or UI.

## Proven Resolution × Grid Count Sweet Spots

The visual style shifts sharply around **~40–60 px per tile width**:
- **≥ 60–80 px/tile** → crisp **hard dark isometric grid lines** on every cell (ideal for direct SRPG grid play).
- **~40 px/tile** → stepped voxel cliffs/shores stay 1:1, while flat ground blends into **seamless micro-voxel terrain** (ideal for macro SLG / engine-overlaid translucent grids).

| Resolution | Output Size | Hard-Grid Sweet Spot | Hard-Grid Limit | Seamless Micro-Voxel |
| :--- | :--- | :--- | :--- | :--- |
| `2K` | `2720×1530` | `16×16` ~ `28×28` | `28×28` | `56×56` |
| `4K` | `5440×3060` | **`56×56`** (28×2, 3,136 tiles) | **`84×84`** (28×3, 7,056 tiles) | `112×112` (28×4) |
| `8K` | `10880×6120` | **`112×112`** (28×4, 12,544 tiles) | `168×168` (28×6) | **`224×224`** (28×8, 50,176 tiles) |

## Model Selection Guide

| Model | Best Use | Notes |
| :--- | :--- | :--- |
| **General Image 3** (`nebula-3`) | **Tactical battle maps (default)** | Best grid/layout adherence, crisp orthographic voxel edges, supports `2K` / `4K` / `8K`. |
| **Lib Image 2.6 Pro** | Scenic pixel-art biome dioramas & promo art | Rich flora, waterfalls, tilt-shift DOF; less strict on exact grid templates. |
| **Seedream 5.5** | HD-2D soft-lit miniature voxel concept art | Best lighting & volumetric depth; softer/rounder than hard pixel art. |

## Bundled Assets

Located in `.agents/skills/iso-tactical-map/assets/`:
- `grid_28x28.png` (`1920×1080`) — 28×1, 784 tiles
- `grid_56x56.png` (`3840×2160`) — 28×2, 3,136 tiles
- `grid_84x84.png` (`3840×2160`) — 28×3, 7,056 tiles
- `grid_112x112.png` (`3840×2160`) — 28×4, 12,544 tiles
- `grid_224x224.png` (`7680×4320`) — 28×8, 50,176 tiles
- `tactical_tiles_3x6.png` (`1648×928`) — 3×6 plant-free pure terrain/stone/ice/lava/desert tile sheet

## Usage

Requires `libtv` logged in and `.libtv/project.json` in the project root. Run from the project root.
Keep generated maps and all derived files under `tactical_maps/`, including final battlefield JSON,
terrain textures, building sheets, and preview renders. For a playable map, follow
[`battlefield-from-image`](../battlefield-from-image/SKILL.md) to assemble the local bundle and
verify it in the game-archive frontend. Import the accepted bundle through game-archive and
publish a release there for Godot to download. Keep Godot's `game/assets/` and `game/data/battlefields/`
out of the generation and preview workflow. The local workspace is Git-ignored. If a final artifact
is approved for Git, add its exact path explicitly and leave the working files ignored.

### 1. Generate a map with a bundled grid base

```powershell
$S = ".agents/skills/iso-tactical-map"
python "$S/scripts/generate_map.py" `
  --name "snow_fortress_56" `
  --grid "$S/assets/grid_56x56.png" `
  --tiles "$S/assets/tactical_tiles_3x6.png" `
  --grid-size "56x56" `
  --resolution 4K `
  --scene "雪原冰堡战棋地图：使用方块表第二行的纯白雪块、积雪灰岩、霜面蓝冰、粗粒深板岩与灰玄武岩，建双层阶梯雪堡、冰封裂谷湖面与两座石桥隘口" `
  --out-dir tactical_maps
```

For `8K` (`112x112` hard grid or `224x224` micro-voxel), pass `--resolution 8K` (automatically saves a 1080p `*_preview.png` alongside the ~100 MB 8K PNG):

```powershell
python "$S/scripts/generate_map.py" `
  --name "desert_citadel_112_8k" `
  --grid "$S/assets/grid_112x112.png" `
  --tiles "$S/assets/tactical_tiles_3x6.png" `
  --grid-size "112x112" `
  --resolution 8K `
  --scene "沙漠古国要塞：使用方块表第三行的浅橙细沙、波纹沙丘、雕纹砂岩、砾漠戈壁与第一行深潭碧水，建阶梯砂岩神殿王城、绿洲运河与五座砂岩石桥" `
  --out-dir tactical_maps
```

### 2. Create a custom grid base (any square or rectangular `cols x rows`)

```powershell
# 168x168 (28x6) for 8K hard-grid upper bound
python "$S/scripts/make_grid_base.py" --cols 168 --rows 168 --width 7680 --height 4320 -o tactical_maps/grid_168x168.png

# Rectangular 64x36 tactical corridor
python "$S/scripts/make_grid_base.py" --cols 64 --rows 36 --width 3840 --height 2160 -o tactical_maps/grid_64x36.png
```

Template resolution rule of thumb: keep each grid cell ≥ ~30 px wide in the template (`1920×1080` for ≤28, `3840×2160` for 56–112, `7680×4320` for 168–224).

## Gotchas

- **Zero plants means zero plants in the reference too**: if any tile in the tile sheet has flowers, grass tufts, or lily pads, the model will scatter them across the map. Keep `tactical_tiles_3x6.png` strictly bare terrain/stone.
- **Do not feed cropped game screenshots** when generating full floating islands — General Image 3 closely copies reference framing and will clip the edges or reproduce HUD bars.
- **Parallel batching in LibTV**: when creating multiple nodes in the same group, create/upload sequentially first, then run `libtv node <nodeKey> -g <groupId> --run` in parallel. Concurrent `create` calls on the same group can race on group membership.
- **Reliable URL extraction**: `libtv node create ... --run` emits two JSON objects to stdout. Query `libtv node <nodeKey> -g <groupId>` after `--run` finishes to fetch the final CDN URL cleanly (`generate_map.py` handles this automatically).
- **8K file size**: `10880×6120` PNGs are ~95–110 MB; use the auto-generated `*_preview.png` for quick visual inspection and inspect 100% center crops to verify per-tile grid sharpness.
