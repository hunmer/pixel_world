# 数据模型

> 游戏路径相对 `game/`；game-archive 相对仓库根。字段级 schema 以源码与 shared/*.mjs 为准，本文记结构要点与契约。

## 战棋核心（scripts/core/）

- **UnitData**（unit.gd）：阵营/职业（professions.json）/属性/技能/物品/装备四槽引用；实际武器一律 `WeaponData.unit_weapon()`（装备槽优先，空装回退 unit.weapon）。
- **chapter / 战场 JSON**（battlefield_loader.gd 唯一权威校验）：地形网格 + 双方布阵 + 声明式 `victory`（rout/defend_turns/seize）+ `reinforcements`（按回合波次）+ 可选 `block_layout`（带显式布局的图地形类型由布局生成）。schema 网页侧对偶实现 `game-archive/shared/battlefield.mjs`（改字段两边同步）。
- **建筑**（building_layout.gd / building_interior.gd / block_layout.gd）：4:1 四方向 sheet（direction_mode=four_directions）、footprint 1..8、占用格由素材派生（奇数旋转交换 w/h）；`BuildingLayout` 是占用/重叠唯一校验实现；recipe.json 契约固化 `docs/building_assets.md`。
- **装备**（equipment.gd，EquipmentDataScript 全静态单一权威）：catalog/can_equip/stat_bonus/capacity/equip/unequip/normalize；**双口径**：战斗 buff 加成 = base+stat_bonus；HP/MP 容量 = base+装备（不含 buff）。
- **图标**（skill_icons '01'..'53' / item_icons '01'..'08' / equipment_icons '01'..'11' / status_icons 由 buff 属性推导）：稳定 ID→显式路径映射 + 缓存 + DEFAULT 兜底，**永不重排**。
- **增援**（reinforcement_spawner.gd）：battle.gd 与无头自动化/契约测试共用；未到点增援并入敌存活集合防提前判胜。

## 冒险档案（scripts/campaign/）

- **CampaignSession 状态**：金币/公共库存/固定队伍 roster/关卡进度（completed_levels 驱动线性解锁与限购周期）/难度选择。
- **出征-结算协议**（docs/campaign_loop.md 权威）：prepare_battle 落盘「出征前快照 + attempt 标记」→ `settle_battle(token)` 单令牌幂等 → 胜利 receipt（首通/重复奖励 + loot_table 掉落 + `level_ups` 升级差分）。掉落独立 RNG（种子 = 战场 id + 出征令牌），不触战斗随机流。
- **难度**（campaign_difficulty.gd + data/campaign_difficulties.json）：`default / presets / axes / levels / options` 五段结构，按关卡覆盖预设。
- **存档隔离**：`user://campaign_saves/`（多档案，profile_codec/store）与旧 `user://battle_saves/`（battle_save_codec/store，行动边界快照）完全隔离；campaign 出征 save_identity 留空不写旧档。

## Studio 数据模型（scripts/studio/）

- **catalog**：`GET /api/v1/catalog` → `{ schemaVersion, serverId, projects }`（serverId 为 UUID，客户端严校验）。
- **release manifest（不可变清单 v1）**：`catalog/:projectId/releases/:version/manifest`——文件清单 + blob sha256 引用；**blob**：`GET /api/v1/blobs/:sha256` 原始字节（客户端限 256KB JSON/15s 超时/可取消，下载进度 signal）。
- **安装记录**：StudioInstaller.install 同步写入；`list_installed(server_id)` / `load_installed_chapter(server_id, project_id, version)` 离线加载；StudioClient 的 fetch Callable 只从 blob 缓存取字节（网络层不进安装层）。
- **本地同步**：studio_local_sync 直挂本机数据根（默认根有数据即免手动「本地同步」）。
- **seed 内容**：seed_content_resolver(+pack) 解析 `game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/`（内置「战旗内容」档案，UUID `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a`；素材 ID/存档关联/地图版本不因迁移改变——docs/asset_entity_migration.md）。
- **对话**：studio_dialogue + `data/dialogue/*.json`（demo_intro.json 起步）；schema 见 `game-archive/shared/dialogue.mjs`；战斗内表现 studio_dialogue_overlay。

## game-archive 服务端模型

- **档案（project）**：UUID 隔离，同名可并存；数据库 = 单个 `projects.json`（STUDIO_DATABASE 可覆盖路径）。
- **地图草稿/关卡**：`projects/<projectId>/maps|levels/`（STUDIO_MAPS_ROOT 可覆盖共同根）；URL 即路由（project/map/view 参数，浏览器前进后退导航）；版本冲突可重载服务器版或另存新草稿。
- **媒体库/资源树/发布**：releases.mjs 不可变 manifest + blob；media-library / resource-tree / trash（回收站）/ generations。
- **共享 schema**（shared/*.mjs）：battlefield / block_layout / dialogue / stages / storyGraph / terrainColors / aiBatch / paging，全部带 .d.mts 与 .test.mjs。
- **插件**：`plugin.json`（apiVersion:1/id/label/entry）+ iframe 隔离 + projectId 参数；公共目录 `plugins/<id>/`；`srpg-map` 为内置战旗地图编辑器。

## 表现层数据

- **SRPG HUD 模型**：srpg_battle_adapter 把 TurnManager/GridSystem/chapter/权威 preview 翻译成 ui/srpg 消费的 Dictionary（只读，行动序保持 turn.units 原顺序）。
- **渲染**：等距方块柱（water h1 / plain・forest・village h2 / fort h3 / wall h4 / mountain h5）；地形材质表 config/battlefield_materials.json；4 正交视角（SUPPORTED_ANGLES）。
- **用户素材**：HTTP 源清单 → blob 导入 `user://custom_assets/`，sha 去重幂等（user_asset_service / user_asset_visual_adapter）。
- **旧世界引擎模型（CellContext/群落/确定性生态 RNG）已随世界子系统删除**——历史契约见 git 历史与 docs/testing_baseline 存档；现存 `scripts/world/terrain_material_parser(_registry).gd` 仅供 studio 地形导出链路使用。
