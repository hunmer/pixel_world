# 代码自检报告

> 2026-12-12 实测重写（HEAD `4300c4a4`，Windows）。行数/复用计数为当日 grep 实测口径（`scripts/`+`ui/`，--include='*.gd'）。

## 结构与职责

- 战棋装配层 `scripts/scenes/battle.gd` **2590 行/134 函数**（上轮 2273/122）：持续增长，仍是最大观察项。增长来源：SRPG HUD 接线、studio 对话桥、battle_stage/backdrop 演出。**拆分候选**：记录 Tab（battle_action_history 已独立，battle.gd 内仍有接线簇）、设置面板簇（battle_settings_tab/battle_pref_panel 已独立）。
- `scripts/campaign/campaign_session.gd` **1248 行/52 函数**（上轮 1044/41）：难度（campaign_difficulty）与 srpg_campaign_adapter 接入后增长。`_settle_win` 簇仍是最重函数群；settle 抽取建议保留在 roadmap。
- `game-archive/server/app.mjs` 408 行装配 40+ 路由模块——模块化良好，每模块自带 .test.mjs。
- 子域消长：scripts/ 162 .gd（上轮 206）——世界/ecology/animals/editor 删除（-60 余），studio（+12）、battle UI/演出、audio autoload（+2）等新增。
- Godot↔网页双端 schema 收敛在 `game-archive/shared/`（battlefield/block_layout/dialogue/stages/storyGraph/terrainColors），**改字段必两边同步**——这是新的头号跨端一致性风险点。

## 重复与一致性

- `battle_action_resolver.gd`：battle.gd / automation / 契约测试三方共享结算内核（3 处直接引用 + 测试）——**勿在 srpg_battle_adapter / battle_ui_* 里复写结算公式**（预测一律走 CombatSystem/SkillSystem.preview）。
- 装备：EquipmentDataScript 单一权威（7 文件消费）；双口径（buff=base+stat_bonus；容量=base+装备）已由 buff_system / weapons / campaign_roster 三消费方一行委托。
- 建筑：BuildingLayout 4 文件消费（loader/renderer/game-archive 导入链）；占用/重叠校验勿另写。
- UI 装配三链：`ui/theme/component_theme.gd`（token，50 文件消费）→ `scripts/ui/ui_theme.gd`（58 文件消费）→ Pixel* 组件 / SrpgUi 工厂（SRPG 视图，5 文件）。**新 UI 禁绕过三链直建控件**（ui_contract 静态扫描兜底）。
- studio：seed_content_resolver 14 文件消费——**内容解析勿旁路**（勿在业务层直接读 seed JSON）。

## 可复用资产（写新功能前先查）

| 资产 | 位置 | 复用计数 | 说明 |
| --- | --- | --- | --- |
| Pixel* 组件库 | `ui/components/` 28 件 | ui_factory 28 文件消费 | 六薄容器 + 全套控件；新界面首选 |
| SRPG 子库 | `ui/srpg/` 14 件 | SrpgUi 5 文件 | 全幅 HUD/预测/头像/魔法阵；SrpgUi 工厂装配 |
| token 体系 | `ui/theme/component_theme.gd` | 50 文件 | DESIGN.md 唯一实现 |
| ui_theme | `scripts/ui/ui_theme.gd` | 58 文件 | 业务层取值入口 |
| 结算内核 | `scripts/battle/battle_action_resolver.gd` | 3 链路 | 一切行动结算 |
| 增援内核 | `scripts/core/reinforcement_spawner.gd` | 双链路 | battle.gd + automation |
| 装备权威 | `scripts/core/equipment.gd` | 7 文件 | 四槽/双口径 |
| 建筑校验 | `scripts/core/building_layout.gd` | 4 文件 | 占用/重叠唯一实现 |
| 图标四目录 | `scripts/core/*_icons.gd` | 多处 | 稳定 ID + DEFAULT 兜底模式 |
| studio 客户端 | `scripts/studio/` | resolver 14 文件 | 下载/安装/seed 解析全链 |
| 共享 schema | `game-archive/shared/*.mjs` | 前后端 | battlefield/dialogue/stages… |
| 自动模拟框架 | `addons/godot_autosim` + `game/tools/` | battle CLI | adapter+bot+runner+report |
| 契约测试骨架 | `game/tests/*_contract.gd` | 83 契约 | SceneTree + push_error + quit(1) 模式 |

## 复用守则（6 条，沿用并更新）

1. 新 UI 先找 Pixel* / SrpgUi；没有再评估加组件，**绝不裸建 Control 样式**。
2. 战斗数值/判定只写在 resolver + systems；adapter/UI 只翻译展示。
3. 装备/建筑/图标规则只在对应单一权威文件改。
4. 跨端 schema 改动先改 shared/*.mjs 再改两端消费方，跑各自测试。
5. 素材/内容 ID 永不重排；迁移只变字节来源（asset_entity_migration 先例）。
6. 测试优先复用契约骨架与 autosim 框架，不自建 runner。
