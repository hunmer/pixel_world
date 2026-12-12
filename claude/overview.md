# 架构总览

Godot 4.7 等距回合制战棋。默认从 `Campaign.tscn` 进入冒险，`BattlefieldLoader` 读取固定 JSON 战场。归档前端（game-archive，Node 22 服务 + 网页）负责按群系生成和编辑地图、管理档案/关卡/剧情/发布，Godot 端通过 `scripts/studio/` 客户端下载并离线游玩发布内容。

> 2026-12 大重构后的形态：世界生态子系统（main.gd 装配层 + world/ecology/animals 模块）已整体移除，本项目收敛为**纯战棋 + 冒险模式 + game-archive 内容管线**三块。历史世界引擎描述只存在于 git 历史与旧 handoff 文档。

## 运行时形态（默认一局）

```
scenes/Campaign.tscn（project.godot 主场景）
  ├─ 存档选择屏（user://campaign_saves/ 多档案）
  ├─ 营地 Hub：金币 / 公共库存 / 固定队伍（roster）/ 关卡进度
  ├─ 关卡列表（data/campaign.json 6 关，线性解锁；campaign_difficulties.json 难度预设）
  ├─ 营地商店（data/shop.json；金币购买，按通关数限购）
  ├─ 装备屏（campaign_equipment）：四槽 weapon/shield/staff/relic，
  │   data/equipment.json；equip/unequip 先落盘
  └─ 出征 → campaign_battle_bridge → SceneArgs.battle_args{campaign_token}
        → scenes/Battle.tscn（战棋 B2）→ 胜/负/弃 → CampaignSession.settle_battle
        → 首通/重复奖励 + loot_table 掉落 + 升级差分 level_ups → 回营地

战棋战斗（battle.gd 装配层 2590 行/134 函数 + scripts/battle/ 演出/自动化）
  ├─ core/systems 纯逻辑：GridSystem / TurnManager / CombatSystem / 增援 / 胜利条件
  │   + facing_rules（背击）+ pincer_rules（夹击追击）+ EquipmentDataScript（装备四槽）
  ├─ 演出层：battle_presentation + turn_director + action_anim + immersive_camera
  │          + result_presentation + level_up_presentation + battle_fx（outline 飘字）
  │          + battle_backdrop/battle_stage_scene（5 个群系 BattleStage 场景）
  ├─ SRPG HUD（2026-12 新增）：srpg_battle_adapter 只读模型适配 → ui/srpg/ 全幅 HUD
  │          （srpg_battle_hud/combat_forecast/minimap/portrait…，纯表现不结算）
  ├─ studio 对话：studio_dialogue_overlay + scripts/studio/studio_dialogue
  │          + data/dialogue/（demo_intro.json 起步）
  ├─ 行动历史 BattleActionHistory（【记录】Tab，跨回合回退）
  └─ 战场渲染：BattlefieldRenderer + 建筑层（BuildingLayout/室内/遮挡/torch_block）

game-archive（Node 22.12 服务端 + Vite 网页，端口 4318）
  ├─ server/*.mjs 40+ 模块带测试：projects/maps/levels/story/stages/releases/
  │   media-library/resource-tree/access(权限)/live-sync/godot-preview/editor-plugins/seed*
  ├─ shared/*.mjs：前后端共享 schema（battlefield/block_layout/dialogue/
  │   stages/storyGraph/terrainColors/aiBatch/paging），带 .d.mts 与测试
  ├─ src/features/*：projects/maps(83 文件,最活跃)/campaigns(DialogueEditor,levelLogic)/
  │   story/assets/home/releases 网页端
  └─ 插件协议：iframe 隔离 + projectId 参数；srpg-map 为内置战旗地图编辑器插件

scripts/studio/（Godot 端 Studio 客户端，12 文件）
  studio_client（REST: catalog/releases manifest/blobs 三端点，blob 预取→同步安装）
  + studio_installer/studio_package/studio_manifest/studio_release_assets
  + seed_content_resolver/seed_content_pack（内置 seed 内容解析，14 文件消费）
  + studio_local_sync/studio_blob_cache/archive_paths
  + studio_dialogue/studio_unit_visual
```

## 三大子系统与内容

1. **战棋战斗子系统**：`scripts/core/`（纯逻辑 + 存档 codec/store + 增援 + 建筑/室内布局 + 装备四槽 + 技能/状态/物品/装备四图标目录 + professions.json 职业表）+ `scripts/systems/`（战斗结算 + AI 难度 ai_difficulty/ai_difficulty_scoring + 交换 + 背击/夹击 + item_system + attack_event）+ `scripts/iso/`（等距/3D 渲染 18 文件）+ `scripts/battle/`（32 文件：演出/UI/自动化/出征桥/沉浸舞台/SRPG 适配）。地形材质表 `game/config/battlefield_materials.json`。旧 `scripts/editor/` 与 `game/map_editor.gd` 已删除——**战场编辑已整体迁至 game-archive 网页端**。
2. **冒险模式子系统（默认入口）**：`scripts/campaign/`（8 文件：CampaignSession autoload + 档案 codec/store + 关卡配置 campaign_config + 难度 campaign_difficulty + 队伍 roster + 商店目录 + srpg_campaign_adapter）+ `scripts/scenes/campaign_*.gd`（营地 UI，共享取值格式化走 campaign_format）。权威文档 `docs/campaign_loop.md`：出征令牌 settle 一次、磁盘永远是安全态、掉落独立 RNG、限购周期=通关数。
3. **game-archive 内容管线子系统**：网页端编辑 → 发布 release（不可变 manifest + blob sha256）→ Godot `studio_projects.gd`（StudioProjects.tscn 工作室项目屏：下载/本地同步/离线安装记录/战斗转场）→ `load_installed_chapter` 进战斗。内置 seed 内容在 `game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/`（content/terrain），音频等媒体资产已从 `game/assets/` 迁入（见 `docs/asset_entity_migration.md`：不改素材 ID 与存档关联）。角色立绘批量生成流水线见 `docs/character_portraits.md`（LibTV CLI × Niji 8，按 story/04_characters.md 设定）。

## 重要设计取舍

- **渲染演进**：先 2D 可旋转投影因拼缝收敛为 `SUPPORTED_ANGLES = [0°, 90°, 180°, 270°]` 离散视角，后整体迁移 3D 正交渲染（角度只旋转 Camera3D，坐标不变）。踩坑 `handoff/2026-11-11-isometric-rotation.md`。
- **战场渲染统一**：B2 战场与编辑器画布共用 `BattlefieldRenderer`（等距方块柱）；高度规则 water h1 / plain・forest・village h2 / fort h3 / wall h4 / mountain h5。
- **冒险模式的磁盘安全契约（2026-11-18）**：出征 = 先落盘"出征前快照 + attempt 标记"再进战斗；`settle_battle(token)` 幂等；胜利 receipt 带 `level_ups`。购买先落盘后内存，限购周期 = completed_levels。掉落独立 RNG（种子 = 战场 id + 出征令牌）。campaign 存档 `user://campaign_saves/` 与旧 `battle_saves/` 隔离。
- **建筑四方向精灵图契约**：4:1 横排 sheet（direction_mode=four_directions），帧选择 `posmod(camera_quadrant - rotation, 4)`；footprint 1..8；`BuildingLayout` 是占用/重叠唯一校验实现；sheet SHA-256 固化在 `docs/building_assets.md`。
- **图标稳定 ID 契约**：skill_icons '01'..'53' / item_icons '01'..'08' / equipment_icons '01'..'11' 与文件**绑定永不重排**，未知 ID 显式回退 DEFAULT_ICON_ID + push_warning。
- **装备四槽与双口径（2026-11-19）**：`core/equipment.gd`（EquipmentDataScript 全静态单一权威）。三消费方三种口径各一行委托：战斗 buff 加成 = base+stat_bonus、实际武器 = unit_weapon 装备槽优先回退、HP/MP 容量 = base+装备不含 buff。勿在演出/UI 层复写装备规则。
- **沉浸舞台是纯表现**：`ImmersiveStage.tscn`（SubViewport own_world_3d）挂 battle.gd，`Settings.battle_immersive_presentation` 可开关；结算永远在 battle_action_resolver，关舞台对结算零影响。交接 `handoff/immersive-battle-presentation.md`。
- **SRPG HUD 只读适配（2026-12）**：srpg_battle_adapter 把权威状态翻译成 ui/srpg 消费的 Dictionary，**纯静态无状态不做任何结算**；预测数值全部来自 CombatSystem/SkillSystem 的权威 preview（UI 不新造公式）；行动序保持 turn.units 原顺序不伪造速度条。
- **结算内核与表现分离**：`battle_action_resolver.gd` 是 battle.gd、无头自动化（battle/automation/ + tools/battle_cli.gd）与契约测试共享的行动结算内核；增援双链路共用 `reinforcement_spawner.gd`。
- **胜利/增援走声明式 JSON**：chapter 可选 `victory`（rout / defend_turns / seize）与 `reinforcements`（按回合波次），battlefield_loader 静态严校验非法整卡拒绝。
- **UI 设计规范单一事实来源（DESIGN.md）**：token 唯一实现 `ui/theme/component_theme.gd`（50 文件消费），六薄布局容器（PixelVBox/HBox/Grid/Margin/Center/Scroll）；ui/components 28 组件 + ui/srpg SRPG 子库（srpg_ui.gd 装配工厂）。新界面禁止裸数字样式值/自建 StyleBox/绝对定位/横向滚动。
- **Studio 下载与安装分层**：StudioClient 先异步预取全部 blob 进哈希缓存（限大小/超时/可取消），再调 StudioInstaller.install 同步安装，fetch Callable 只从缓存取字节——**网络层永不进入安装层**。
- **用户素材走网络清单而非打包**：编辑器素材库从 HTTP 源导入 blob 到 `user://`，sha 去重幂等；源地址可配置（asset_source.cfg），断源优雅降级。

## 仓库边界

- **项目位置**：跨机开发（macOS `/Users/Zhuanz/Documents/pixel_world` 与 Windows `E:\pixel_world` 并存）。Godot 工程为仓库 `game/` 子目录；本文游戏路径相对 `game/`，文档与宿主命令相对仓库根。Godot：macOS `/Applications/Godot.app/Contents/MacOS/Godot`（4.7.1），Windows `D:/Godot/Godot_v4.7.2-stable_win64.exe`（console 版 stdout 全缓冲）。
- **源项目引用**：战棋代码迁移自外部 phaserjs 项目（不在本仓库）；SRPG UI 素材源在 `game/srpg-ui-prototype/assets/`。
- **文档分区**：`claude/`（本索引详情）、`rules/`（agent 规则 4 篇）、`story/`（22 篇目标态设计 bible）、`handoff/`（专题交接存档）、`docs/`（campaign_loop / building_assets / asset_entity_migration / character_portraits / battle_automation / test_automation / user_assets / gameplay_gap / roadmap / feature_map.json+.html / plans 等）、`plans/`（开发计划存档）、根 `DESIGN.md`（UI 规范唯一事实来源）。
- **不属于本仓库的内容**：`.godot/`（引擎生成物）、`game-archive/node_modules/`、`.tmp/`（跨机调试工作目录）。
