# 依赖与配置

> 游戏路径相对 `game/`；game-archive 与 tools 相对仓库根。

## 关键依赖

| 依赖 | 版本/位置 | 用途 |
| --- | --- | --- |
| Godot | 4.7.1（macOS）/ 4.7.2-stable_win64（Windows `D:/Godot/`） | 引擎；GL Compatibility |
| Node.js | 22.12+（game-archive） | 归档服务端 + Vite 网页 |
| Python | 3.x 仅标准库 | tools/run_contracts.py、切片/打包脚本 |
| LibTV CLI | v1.2.0（skill `libtv-cli`） | 角色立绘批量生成（docs/character_portraits.md） |
| vendored addons | 5 个（见下） | 全部在 `game/addons/` |

## vendored addons（5 个）

| 模块 | 版本 | 职责 |
| --- | --- | --- |
| `addons/breakpoint_mcp/` | v1.23.0 | 调试桥：loopback JSON 连编辑器 9080 / 运行时 9081（autoload BreakpointRuntimeBridge） |
| `addons/panku_console/` | v1.7.9 | 游戏内 `~` REPL（autoload Panku；`scripts/debug_console_commands.gd`） |
| `addons/at-icons/` | v1.6.0 | SVG 图标库（700+，MIT；插件未启用，编辑器用） |
| `addons/gdtest/` | — | gdtest Rust CLI 运行时侧（worker + Gdt 断言；runner `--backend gdtest`） |
| `addons/godot_autosim/` | — | 通用对局模拟框架（adapter+bot+runner+report；tools/run_simulations.gd） |

已移除：`addons/pixelfx/`（2026-12-12，连同 pixelfx_export 工具/画廊场景/契约；伤害数字回归 `battle/battle_fx.gd` outline 飘字）。

## game 配置文件（game/config/）

| 文件 | 用途 |
| --- | --- |
| `startup.cfg` | 调试直跳最近场景（startup_config.gd 消费） |
| `battlefield_materials.json` | 战场地形材质表 |
| `sunlight.json` | 阳光/光照参数 |
| `README.md` | 配置说明 |

用户偏好 `user://settings.cfg`；磁盘持久化：`user://campaign_saves/`（冒险档案）、`user://battle_saves/`（旧战旗档）、`user://battlefields/`（game-archive 导入战场）、`user://custom_assets/`。

## game 数据文件（game/data/）

| 文件/目录 | 内容 |
| --- | --- |
| `campaign.json` | 6 关（线性解锁） |
| `campaign_difficulties.json` | 难度：default/presets/axes/levels/options |
| `professions.json` | 职业表（dict，2 顶层键） |
| `skills.json` / `items.json` / `equipment.json` / `shop.json` | 技能/物品/装备四槽/商店 |
| `dialogue/` | 对话数据（demo_intro.json，起步） |
| `battlefields/` | 内置 JSON 战场（building_demo.json，兼建筑视觉验收与 campaign source） |

## 素材目录（game/）

- `assets/`：audio（已大量迁往 game-archive seed，见 docs/asset_entity_migration.md）/ buildings（recipe.json 契约）/ characters / character_art_registry.json / fonts / markers / props / tiles / ui（items/equipment 图标）/ bg（home-background.png 等）。
- `music/`（night/normal.mp3）、`sound_effect/`（环境音效）、`tiles/`（animals/decorations/heroes）、`srpg-ui-prototype/assets/`（SRPG UI 素材源）。
- `ui/`：组件库 + srpg 子库 + theme（见 public-interfaces.md）。
- `shaders/` 8 个自有 .gdshader：day_night_overlay / encounter_warp / flower_meadow_wind / forest_stage_wind / isometric_terrain_rotate / tilt_shift_dof / underwater_animal / weather_overlay。

## game-archive 配置

- `.env`（复制 `.env.example`）：`STUDIO_PORT`（默认 4318，API 端口+Vite 代理目标）、`STUDIO_DATABASE`（projects.json 绝对路径）、`STUDIO_MAPS_ROOT`、`STUDIO_PLUGINS_ROOT`；进程环境变量优先。
- 数据根：用户数据目录 `pixel_world/game-archive/`（Windows `%APPDATA%/pixel_world/game-archive/`、macOS `~/Library/Application Support/pixel_world/game-archive/`）；仓库 `server_data/projects.json` 在默认根未创建时自动复制。
- seed 内容：`game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/`（content/ + terrain/）——内置「战旗内容」档案（UUID `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a`）的字节来源；迁移契约见 `docs/asset_entity_migration.md`（不改素材 ID/存档关联/不重发地图版本）。
- Godot 侧工具：`game/tools/export_studio_terrain.gd`（+atlas）导出地形给 studio、`studio_live_probe.gd` 探活；仓库根 `tools/seed_content_e2e_driver.mjs`、`tools/studio_live_restart_driver.mjs` 联调驱动。

## 版本差异与兼容

- Godot 4.6+ 可开工程，本项目实测 4.7.1/4.7.2；Windows console 版 stdout 全缓冲。
- Node 必须人 22.12+（game-archive README 口径）。
- 跨机开发：macOS 与 Windows 路径并存（overview.md「仓库边界」）；`docs/testing_baseline_*.md` 记录跨机基线差异。
