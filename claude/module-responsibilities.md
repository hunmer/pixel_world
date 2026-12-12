# 模块职责

> 路径相对 `game/`；game-archive 与 docs 相对仓库根。行数为 2026-12-12 实测。

## 子域总览

| 子域 | 位置 | 规模 | 职责 |
| --- | --- | --- | --- |
| 战棋装配 | `scripts/scenes/battle.gd` | 2590 行/134 函数 | B2 战斗场景装配层：状态机、演出编排、UI 挂载、SRPG HUD 接线 |
| 战棋演出 | `scripts/battle/` | 32 .gd + automation/ | action_anim/turn_director/immersive_*/result/level_up/battle_fx 飘字/battle_backdrop + battle_stage_scene（5 群系舞台）/battle_ui_*（banner/hud/preview/status/unit_detail/unit_menu）/encounter_transition/srpg_battle_adapter/studio_dialogue_overlay/campaign_battle_bridge/battle_save/action_history/threat_data |
| 纯逻辑核心 | `scripts/core/` | 21 .gd | battlefield_loader（唯一权威校验）/terrain/unit/skills/items/weapons/professions/equipment（EquipmentDataScript 单一权威）+ 四图标目录 + building_layout/building_interior/block_layout + reinforcement_spawner + battle_save_codec/store + game_content_context/cmd_args/enums |
| 战斗系统 | `scripts/systems/` | 14 .gd | grid_system/turn_manager/combat_system/skill_system/item_system/buff_system/enemy_ai/player_ai/ai_difficulty(+_scoring)/facing_rules/pincer_rules/trade_system/attack_event |
| 等距渲染 | `scripts/iso/` | 18 .gd | battlefield_renderer/iso_board/iso_coords/iso_projection_3d/isometric_camera_3d/column 系（terrain_draw/texture_batch/shoreline）/isometric_terrain_3d/terrain_override_faces/building_interior_view/building_occlusion_controller/battle_occluder/unit_sprite/unit_status_badges/character_sheet/profession_visual/torch_block |
| 冒险模式 | `scripts/campaign/` | 8 .gd | campaign_session（autoload，1248 行/52 函数）/campaign_config/campaign_difficulty/profile_codec/profile_store/roster/shop_catalog/srpg_campaign_adapter |
| 冒险 UI | `scripts/scenes/campaign_*.gd` | 9 屏 | save_select/hub/levels/shop/equipment/main/modal + campaign_format（共享取值/格式化，纯静态） |
| Studio 客户端 | `scripts/studio/` | 12 .gd | studio_client（REST 下载）/studio_installer（同步安装）/studio_package/manifest/release_assets/seed_content_resolver(+pack)/local_sync/blob_cache/archive_paths/studio_dialogue/studio_unit_visual |
| 场景脚本 | `scripts/scenes/` | 25 .gd | battle + campaign 9 屏 + title/game_entry（Game.tscn 战旗会话路由）/home_entry（入场页）/studio_projects(+_view)（工作室项目）/character_compendium（角色图鉴）/dialogue_demo/skill_list/immersive_stage_preview/isometric_3d_test/lighting_test/ui_component_gallery/scene_args/game_session/startup_config |
| UI 库 | `ui/` | 28 组件 + srpg/ + theme/ | Pixel* 组件（含 audio_player/video_player/nameplate/ninepatch_frame/icon/image）；`ui/srpg/` SRPG 子库 14 文件（button/frame/screen/view/minimap/portrait/magic_circle/combat_forecast/forecast_gauge/progress_bar/ring_avatar/battle_hud/assets/ui 装配工厂 + views/）；`ui/theme/component_theme.gd` token 唯一实现 |
| 资产服务 | `scripts/assets/` | 5 .gd | user_asset_service（HTTP 源 blob 导入 + sha 去重）/user_asset_visual_adapter + 内置建筑素材 |
| 音频 | `scripts/audio/` | 2 autoload | game_sfx（Sfx）/game_bgm（Bgm） |
| 归档服务端 | `game-archive/server/` | 40+ .mjs | projects/maps/levels/story/stages/releases/media-library/resource-tree/access/live-sync/godot-preview/editor-plugins/generations/trash/seed-builtin/seed-placeables/map-bundle-seed/legacy-map-document/state/app(装配 408 行) |
| 共享 schema | `game-archive/shared/` | 10+ .mjs | battlefield/block_layout/dialogue/stages/storyGraph/terrainColors/aiBatch/paging（前后端共享，带 .d.mts + 测试） |
| 归档前端 | `game-archive/src/features/` | maps 83 文件最活跃 | projects/maps（俯视+等距画布/建筑实体页/群系生成 biomes/generate.mjs/预设/区域移动/CTRL 批选）/campaigns（DialogueEditor/levelLogic/SkillSnapshotEditor）/story/assets/home/releases |
| 归档 CLI | `game-archive/cli/` | batch-cli/commands/map-review | 档案批量操作与地图复核（skill `game-archive-cli`） |

已删除子域（勿再引用）：`main.gd` 装配层、`scripts/world/`（仅剩 terrain_material_parser/registry 2 文件供 studio 地形导出用）、`scripts/ecology/`、`scripts/animals/`、`scripts/editor/`（战场编辑器，迁至 game-archive）、`game/map_editor.gd`、`world_to_chapter.gd`（世界-战棋耦合点）、pixelfx 插件（2026-12-12，伤害数字回归 battle_fx outline 飘字）。

## 三条数据流（理解全局必读）

### A. 内容管线数据流（game-archive → Godot）

```
网页编辑（src/features/maps：block_layout/单位/目标）
  → server 保存（projects/<uuid>/maps/、levels/，shared/battlefield.mjs 校验）
  → 发布 release：不可变 manifest + blob（sha256，GET /api/v1/blobs/:sha256）
  → Godot studio_projects.gd：StudioClient.fetch_catalog / install_release
      （blob 全量预取进缓存 → StudioInstaller.install 同步安装，网络不进安装层）
  → load_installed_chapter(server_id, project_id, version) → Battle.tscn
旁路：studio_local_sync 直接挂本机数据根（默认根有数据即免手动同步）；
      seed 内容（内置档案 content/）经 seed_content_resolver 被 title 等 14 文件消费。
```

### B. 战棋数据流（campaign 出征 / Game.tscn / StudioProjects 进入）

```
SceneArgs.battle_args{campaign_token | battlefield 路由 | studio chapter}
  → battle.gd 装配：battlefield_loader.load_*(JSON 严校验)
  → 每次行动：UI 意图 → battle_action_resolver 结算（背击/夹击/掉落/技能/物品）
      → 权威状态（GridSystem/TurnManager/UnitData）→ 演出层（action_anim/turn_director）
      → SRPG HUD：srpg_battle_adapter 只读翻译（预测走 CombatSystem/SkillSystem.preview）
  → 胜负：check_victory（声明式 victory 条件）→ result_presentation / level_up_presentation
  → campaign 路径：settle_battle(token) 幂等结算 → 奖励/掉落（独立 RNG）/升级差分 → 回营地
  → 存档：battle_save（行动边界快照）+ campaign profile store（先落盘）
```

### C. 启动路由数据流（冷启动）

```
project.godot 主场景 Campaign.tscn
  ├─ config/startup.cfg 可重定向（F5 直跳最近场景，startup_config.gd 消费）
  ├─ Game.tscn（game_entry.gd）：战旗会话路由——固定战场列表/继续/重置，
  │   战斗入口由 GameSession 准备参数（开发入口）
  ├─ HomeEntry.tscn（home_entry.gd）：入场页（全屏奇幻背景 + 纵向菜单，不叠标题文字）
  ├─ StudioProjects.tscn：工作室项目（下载/本地同步/离线安装/战斗转场）
  └─ Title.tscn：标题（背景/音乐经 seed_content_resolver 解析）
```

## 关键文件内部职责分区

- **battle.gd（2590 行/134 函数）**：装配与状态机（回合推进/输入模式）、演出编排（await present 链）、行动历史回退、升级演出、沉浸舞台接线、SRPG HUD 接线、campaign/studio 双桥接。**禁忌：结算逻辑勿写在此层**（进 battle_action_resolver）。
- **campaign_session.gd（1248 行/52 函数）**：档案生命周期、出征令牌（快照+attempt 先落盘）、settle_battle 幂等结算、奖励/掉落（独立 RNG）、升级差分、限购（周期=通关数）、难度（campaign_difficulty 配合 campaign_difficulties.json 的 default/presets/axes/levels/options）。
- **studio_client.gd**：三端点 REST（catalog / releases/:version/manifest / blobs/:sha256）；下载进度 signal download_progress；限响应 256KB/超时 15s/可取消；UUID 严校验。
- **game-archive/server/app.mjs（408 行）**：装配各路由模块；服务仅监听本机；数据根单进程独占写。

## 战棋子系统的依赖方向

```
scenes/battle.gd ─┬─> battle/*（演出/UI/适配器/桥接）
                  ├─> systems/*（结算/AI）─┐
                  ├─> core/*（纯逻辑）<────┴─（systems 依赖 core，反向禁止）
                  ├─> iso/*（渲染）
                  └─> studio/*（对话/单位视觉，仅表现消费）
campaign/* ─> core/*（equipment/unit/weapons）
ui/srpg/* ← srpg_battle_adapter / srpg_campaign_adapter（适配器单向翻译，UI 不回写）
game-archive shared/* ← server/* 与 src/features/*（两端共享 schema，改字段两边同步）
```
