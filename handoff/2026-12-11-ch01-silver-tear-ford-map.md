# Handoff: 《余烬与四卷》战役地图规划 + 第 1 章《银泪河东渡口》地图全套资产与技能固化

- **Date**: 2026-12-11
- **Workspace**: `/Users/Zhuanz/Documents/pixel_world` (Godot project root: `game/`)
- **Focus for Next Session**: 使用已归档的第 1 章地图资产进行游戏内运行态验收，或按优先度复用固化后的 `battlefield-from-image` 技能继续生成第 2 章（`ch02_trade_road_pass`）及后续战役地图。

---

## 1. 本次已完成事项摘要

1. **全 21 章战役地图设计体系（`story/maps/`）**：
   - 基于 `story/captions/` 全 21 组最新正史剧本（83 幕）梳理出 **18 场可玩战役地图** + **1 份非战斗/营地/尾声场景清单**，总索引见 `story/maps/README.md`。
2. **第 1 章《银泪河东渡口》（`ch01_silver_tear_ford`）端到端落地**：
   - 从 `/Users/Zhuanz/Documents/sync/ai-characters/2d方块/manifest.json` 筛选 9 块无植物已有方块 + 通过 `terrain-tile-3x3`（Lib Image 2.6 Pro）补充生成 9 块第 1 章专属方块，拼装成 3×6 方块表。
   - 通过 `iso-tactical-map`（General Image 3 · 4K · `32×20` 模板）生成完整无裁切战棋地图。
   - 通过 `General Image 3`（4K）提取 6 座建筑并去底为透明 RGBA，再批量生成 6 套 **1×4 顺时针 90° 四面旋转精灵表**（重打包为引擎标准 `2048×512`）。
   - 解析 `16×10` 精确网格坐标、3D 高度层（`block_layout`）、160 格 `tile_overrides`、5 座阻挡建筑（石桥与木栈道以可通行 `tile_overrides` 铺设），生成 `ch01_silver_tear_ford.json` 并通过 **Godot 4.7.1 Headless `BattlefieldLoader.load_battlefield()` 校验**（`GODOT_OK id=ch01_silver_tear_ford size=16x10 players=5 enemies=6 buildings=5 tiles=160`）。
3. **固化并优化可复用技能 `battlefield-from-image`**：
   - 位置：`.agents/skills/battlefield-from-image/`（含 `SKILL.md`、4 个 CLI 脚本与 `templates/map_spec_example.json`）。
   - 已优化为**单地图独立目录打包模式**（`<bundle-root>/<map_id>/`），统一收录地图原图/预览、本图用到的全部方块、建筑提取图与四面图、`<map_id>.json`、`spec.json` 与 `manifest.json`，并支持 `--sync-game --verify` 一键同步至 `game/` 并用 Godot Headless 校验。

---

## 2. 新生成地图完整文件列表

### A. 第 1 章独立地图打包目录（`tmp/tactical_maps/ch01_silver_tear_ford/`）

#### 核心数据与清单
- `tmp/tactical_maps/ch01_silver_tear_ford/ch01_silver_tear_ford.json`（战场 JSON，与 `game/data/battlefields/ch01_silver_tear_ford.json` 同构）
- `tmp/tactical_maps/ch01_silver_tear_ford/spec.json`（构建配置快照）
- `tmp/tactical_maps/ch01_silver_tear_ford/manifest.json`（机读文件清单）

#### 地图图像（`map/`）
- `tmp/tactical_maps/ch01_silver_tear_ford/map/ch01_silver_tear_ford_4k.png`（5440×3060 4K 原图）
- `tmp/tactical_maps/ch01_silver_tear_ford/map/ch01_silver_tear_ford_preview.png`（1920×1080 预览图）
- `tmp/tactical_maps/ch01_silver_tear_ford/map/ch01_silver_tear_ford_crop100.png`（100% 中心细节裁切）
- `tmp/tactical_maps/ch01_silver_tear_ford/map/grid_base.png`（32×20 等距网格底图）
- `tmp/tactical_maps/ch01_silver_tear_ford/map/grid_labeled_16x10.png`（16×10 `(x,y)` 坐标对齐核对图）

#### 用到的方块素材（`tiles/`）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/tile_sheet_3x6.png`（第 1 章专属 3×6 纯净方块参考表）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/custom_3x3_raw.png`（`/terrain-tile-3x3` 新生成的 9 块专属方块原图）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_bridge_stone.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_dark_pine_floor.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_dirt_road.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_ember_sand.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_grass_slope.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_palisade_dirt.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_rocky_slope.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_rope_causeway.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_rutted_ford_mud.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_scorched_grass.png`（128×128 RGBA）
- `tmp/tactical_maps/ch01_silver_tear_ford/tiles/ch01_silver_river.png`（128×128 RGBA）

#### 提取建筑与四面旋转图（`buildings/`）
- 原始提取与验收图：
  - `tmp/tactical_maps/ch01_silver_tear_ford/buildings/buildings_grid_raw.png`（2×3 原始提取图）
  - `tmp/tactical_maps/ch01_silver_tear_ford/buildings/extracted_preview.png`（6 座透明抠图验收总览）
  - `tmp/tactical_maps/ch01_silver_tear_ford/buildings/rotations/rotations_overview.png`（6×4 = 24 面四方向验收总览）
- 独立提取透明建筑（`extracted/`）：
  - `watchtower_ruin.png`、`burned_granary_ruin.png`、`stone_arch_bridge.png`、`rope_wooden_causeway.png`、`bridgehead_palisade.png`、`iron_crate_barricade.png`
- 引擎标准 `2048×512` 四面精灵表（`sheets_2048x512/`）：
  - `ch01_watchtower_ruin_sheet.png`、`ch01_burned_granary_ruin_sheet.png`、`ch01_stone_arch_bridge_sheet.png`、`ch01_rope_wooden_causeway_sheet.png`、`ch01_bridgehead_palisade_sheet.png`、`ch01_iron_crate_barricade_sheet.png`
- 4K 四面原图与单方向帧（`rotations/<name>/`）：各含 `*_4dir_raw.png`、`*_4dir_sheet.png` 与 `*_dir0.png`..`*_dir3.png`（共 24 帧）

### B. 已同步至 Godot 工程目录的文件（`game/`）
- 战场 JSON：`game/data/battlefields/ch01_silver_tear_ford.json`
- 建筑四面图（`2048×512`）：
  - `game/assets/buildings/ch01_watchtower_ruin/sheet.png`
  - `game/assets/buildings/ch01_burned_granary_ruin/sheet.png`
  - `game/assets/buildings/ch01_stone_arch_bridge/sheet.png`
  - `game/assets/buildings/ch01_rope_wooden_causeway/sheet.png`
  - `game/assets/buildings/ch01_bridgehead_palisade/sheet.png`
  - `game/assets/buildings/ch01_iron_crate_barricade/sheet.png`
- 地块贴图目录（11 张 `128×128` RGBA）：`game/assets/tiles/ch01/*.png`

### C. 战役地图设计文档与固化技能
- 地图设计目录：`story/maps/README.md`、`story/maps/non_battle_scenes.md` 及 `story/maps/map_01_*.md` ~ `map_15b_*.md`（共 20 份）
- 固化技能目录：`.agents/skills/battlefield-from-image/`（`SKILL.md`、`scripts/extract_buildings.py`、`scripts/gen_building_rotations.py`、`scripts/sample_grid.py`、`scripts/build_battlefield_json.py`、`templates/map_spec_example.json`）

---

## 3. Suggested Skills

下一个会话接手时，建议按任务调用以下技能：
- **`battlefield-from-image`**（`.agents/skills/battlefield-from-image/SKILL.md`）：执行「地图提建筑 → 四面图 → 网格采样 → 打包单地图目录 + 同步 `game/` + Godot 校验」。
- **`iso-tactical-map`**（`.agents/skills/iso-tactical-map/SKILL.md`）：生成下一张战役地图（如第 2 章 `map_02_trade_road_pass`）的 4K 浮岛体素战棋图。
- **`terrain-tile-3x3`**（`.agents/skills/terrain-tile-3x3/SKILL.md`）：当 `/Users/Zhuanz/Documents/sync/ai-characters/2d方块/manifest.json` 缺少某章特色方块时补充生成 3×3 像素方块。
- **`godot-debug`**（`.dsh/skills/godot-debug/SKILL.md`）：如需在 Godot 运行态加载 `ch01_silver_tear_ford` 检查建筑落地、遮挡与寻路表现时先阅读。

---

## 4. 下一步建议

1. 如需实机验收第 1 章渲染效果：按 `AGENTS.md` / `godot-debug` 启动后加载 `res://data/battlefields/ch01_silver_tear_ford.json`（控制台 `dbg.battlefield("ch01_silver_tear_ford")`），核对 5 座建筑的 `pivot` / `ground_width_px` 落地与遮挡。
2. 如需继续推进后续战役地图：阅读 `story/maps/map_02_trade_road_pass.md`，复制 `.agents/skills/battlefield-from-image/templates/map_spec_example.json` 到 `tmp/tactical_maps/ch02_trade_road_pass/spec.json` 跑通同一管线即可。
