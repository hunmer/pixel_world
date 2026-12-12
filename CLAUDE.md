# Pixel World — AI 上下文索引

## 项目简单介绍

Pixel World 是一个 **Godot 4.7（GL Compatibility）等距回合制战棋游戏**（单体 Node2D/3D 正交），主入口 `res://scenes/Campaign.tscn`：存档选择 → 营地 Hub → 关卡列表 → 出征（先落盘快照再进战斗）→ 结算（首通/重复奖励 + 独立 RNG 掉落 + 升级差分演出）→ 回营地（权威文档 `docs/campaign_loop.md`）。战棋含胜利条件 rout/defend_turns/seize、波次增援、背击/夹击、行动历史【记录】Tab、战斗内升级演出、沉浸舞台（纯表现）与 **SRPG 全幅 HUD**（`ui/srpg/` + `srpg_battle_adapter` 只读翻译）；装备四槽（weapon/shield/staff/relic，`core/equipment.gd` 单一权威 + 双口径加成）。

战场内容由 **game-archive 网页工作台**（本仓库自带 Node 22 本地服务，端口 4318）制作：地图/关卡/战役/素材/发布编辑器 + 前后端共享 schema + 插件协议，产出战场 JSON 与 studio release。游戏侧通过 **studio 内容管线**（`scripts/studio/`：REST 拉取 catalog/manifest/blob → 本地安装 → seed 内容解析）消费；素材迁移至固定档案 UUID（只变字节来源不改 ID，`docs/asset_entity_migration.md`）。**世界生态子系统（无限地形/ecology/animals/天气昼夜）已于 2026-12 整体删除**，旧 Godot 内地图编辑器同步移除；角色立绘走 LibTV 生成流水线（`docs/character_portraits.md`）。

运行 `godot --path game`。纯单机：磁盘持久化 = `user://settings.cfg`、`campaign_saves/`（冒险档案）、`battle_saves/`（战旗存档）、`battlefields/`（导入战场）、`custom_assets/`；调试用 `game/config/startup.cfg`。

## 约定的规则（高优先级）

- **运行**：`godot --path game`。本机 Windows：`D:/Godot/Godot_v4.7.2-stable_win64.exe`（console 版 stdout 全缓冲：管道无输出 ≠ 没输出，看退出码）。主场景 Campaign.tscn；`config/startup.cfg` 可让 F5 直跳最近场景。
- **测试**：默认入口 `python tools/run_contracts.py`（manifest **83 契约 + 5 探针**；`--test/--group/--changed/--all/--jobs/--godot/--backend`）。当前口径 **2026-12-12 Windows 全量基线 pass 76 / fail 3 / env-skip 4**（HEAD `4300c4a4`，3 个 fail 疑与未提交素材迁移改动相关，台账见 `claude/testing-and-quality.md`）。单契约 `godot --headless --path game --script res://tests/<name>_contract.gd`；批量模拟 `tools/run_simulations.gd`；战棋自测 `scenes/SkillTest.tscn`。**地形/素材类契约用固化 SHA-256 快照检测回归——改确定性会挂**。game-archive 侧 `node --test`（server/shared/cli 各模块自带 .test.mjs）。
- **编辑器缓存坑**：运行态验证先确认新代码已加载；出现旧脚本缓存问题时再清理 `game/.godot/editor` 并重启编辑器；纯 headless / 文档改动无需此步骤。tab 缩进；文件名 `snake_case.gd`；顶部带 `## file.gd — 职责` 注释。
- **确定性契约**：内容 ID / 稳定 iconId（skill '01'..'53'、items '01'..'08'、equipment '01'..'11'）**永不重排**；文件路径与显示名绝不能当随机种子；**冒险模式掉落用独立 RNG**（种子=战场 id+出征令牌），不触战斗随机流。
- **装备单一权威 + 双口径**：装备规则（四槽/职业限制/加成/容量）只改 `scripts/core/equipment.gd`；战斗 buff 加成 = base + `stat_bonus`，HP/MP 容量 = base + 装备（**不含 buff**），两口径勿混用；实际武器一律 `WeaponData.unit_weapon()`；equip/unequip 先落盘后内存、幂等。
- **冒险模式磁盘安全**（`docs/campaign_loop.md`）：出征先落盘快照+attempt 再进战斗；`settle_battle(token)` 幂等；购买先落盘后内存；限购周期=通关数；campaign 存档与 battle_saves 隔离（出征 `save_identity` 留空）。
- **结算与表现分离**：`battle_action_resolver.gd` 是共享结算内核，勿在演出层/srpg_battle_adapter/UI 复写结算（预测一律走 CombatSystem/SkillSystem.preview）；沉浸舞台同此约束——纯表现，不碰结算。建筑占用/重叠校验只走 `BuildingLayout`。
- **跨端 schema 一致性**：`game-archive/shared/*.mjs` 与 Godot `battlefield_loader.gd` 是同一战场契约的两端实现，**改字段必须两边同步改**并跑各自测试。
- **studio 链路**：内容解析只走 `seed_content_resolver`（14 文件消费，勿旁路直读 seed JSON）；studio REST 契约见 `plans/game-archive-execution-plan.md` §4。
- **UI 走 DESIGN.md + 组件库**：新界面一律用 `ui/components/` Pixel* 组件（28 件）或 `ui/srpg/`（14 件）+ `component_theme` token，禁裸数字样式值 / 自建 StyleBox / 绝对定位 / 横向滚动（规范见根 `DESIGN.md`）；`tests/ui_contract.gd` 静态扫描禁直建 `Button/CheckButton/OptionButton.new()`。
- **视角只支持 4 正交角度**（0/90/180/270，`isometric_view.gd`）：素材其余角度有拼缝，勿放开连续角度。
- **`story/`（22 篇）是目标态设计 bible**，运行时事实是 `data/` 的 professions/skills/items/equipment JSON + campaign 6 关 + `battlefields/building_demo.json`——勿混用；差距见 `docs/gameplay_gap.md` 与 `docs/roadmap.md`。
- **MCP 运行态调试按会话激活**（详见根 `AGENTS.md` 与 skill `godot-debug`）：工具默认不在工具表里，`tool not found` ≠ 没装 godot MCP，也不允许改用 bash 跑 godot 替代；先选代码测试，确需运行态时 preview-activate → activate；`dbg_launch` 必传 `scene`；验证用 `runtime_assert_*` 自动断言，不要 `print` 后肉眼判断。

> 详细命令、规范与禁忌见 [conventions.md](claude/conventions.md)；agent 工作约束见根 `AGENTS.md`。

## 文件索引

| 文件 | 用途 | 何时阅读 |
| --- | --- | --- |
| [claude/overview.md](claude/overview.md) | 架构总览、子系统边界、关键设计取舍 | **先读** —— 建立全局认知 |
| [claude/conventions.md](claude/conventions.md) | 命令、代码风格、内容规范、调试方法、安全边界 | 动手改代码 / 加内容前 |
| [claude/module-responsibilities.md](claude/module-responsibilities.md) | 子域职责划分、数据流、依赖方向 | 定位"某逻辑在哪/该改哪" |
| [claude/entrypoints.md](claude/entrypoints.md) | 引擎入口、10 autoload、23 场景表、Campaign/Game 启动流程 | 理解启动 / 入口 |
| [claude/public-interfaces.md](claude/public-interfaces.md) | 输入映射、SceneArgs/Settings/GameSession/CampaignSession 契约、studio REST、JSON 战场 schema、信号表 | 理解跨场景/跨模块接口 |
| [claude/dependencies-and-config.md](claude/dependencies-and-config.md) | 依赖（5 vendored 插件）、全部配置文件、game-archive 环境变量 | 改配置 / 排查版本 |
| [claude/data-model.md](claude/data-model.md) | chapter/UnitData/装备双口径/冒险档案/存档模型/共享 schema | 理解运行时数据结构 |
| [claude/testing-and-quality.md](claude/testing-and-quality.md) | 测试机制（83 契约 + runner + autosim + node --test）、基线台账、质量风险 | 跑测试 / 评估改动风险 |
| [claude/file-map.md](claude/file-map.md) | 完整目录树、scripts 文件级地图 | 找具体文件 |
| [claude/faq.md](claude/faq.md) | 常见问题与定位路径（25 问） | 卡住时先查 |
| [claude/report.md](claude/report.md) | **代码自检报告**：结构/重复/可复用资产 + 复用守则 6 条 | 写新功能前先查"有没有现成的" |
| [claude/changelog.md](claude/changelog.md) | 本索引自身的生成/更新记录（最近 5 条） | 查索引何时/how 更新 |
| [DESIGN.md](DESIGN.md) | **UI 设计规范单一事实来源**：token 体系、六薄容器、禁忌、三档分辨率验收 | 写任何新 UI 前 |
| [docs/roadmap.md](docs/roadmap.md) | 后续完善项清单：优先级分层 + 前置依赖 + 验收方式 | 规划下一步工作 |

另有专题文档：`rules/`（4 篇 agent 规则：godot-tools-map 295 工具/49 可激活地图、mcp-debugging、autoplay-hosting、skill-item-system）、`story/`（22 篇目标态设计 bible）、`handoff/`（8 篇专题交接：isometric-rotation / game-sfx-system / immersive-battle-presentation / building-assets-front-back / campaign-save-hub / srpg-ui-prototype / game-archive / ch01-silver-tear-ford-map）、`docs/`（campaign_loop 冒险权威 / asset_entity_migration / character_portraits / building_assets / battle_automation / test_automation / startup_config / user_assets / gameplay_gap / feature_map.json+.html）、`plans/`（game-archive-execution-plan 等 3 篇）、`ui/README.md`（UI 组件库）、`game-archive/README.md`（网页工作台权威自述）。

## 模块索引

本仓库是**单体 Godot 游戏 + 自带网页工作台**，无多包管理器子工作区。源码子域统一在 [claude/module-responsibilities.md](claude/module-responsibilities.md) 描述；vendored 模块见下表。

| 模块 | 职责 | 索引 |
| --- | --- | --- |
| `game/addons/breakpoint_mcp/` | vendored 调试插件（loopback JSON 桥接编辑器 9080 / 运行时 9081，v1.23.0） | [addons/breakpoint_mcp/CLAUDE.md](game/addons/breakpoint_mcp/CLAUDE.md) |
| `game/addons/panku_console/` | vendored 游戏内 `~` REPL 控制台 v1.7.9（autoload `Panku`） | 上游 README |
| `game/addons/at-icons/` | vendored SVG 图标库 v1.6.0（插件未启用） | 上游 README |
| `game/addons/gdtest/` | vendored gdtest Rust CLI 运行时侧（worker + Gdt 断言/mock + gdUnit4 兼容层） | 上游 README |
| `game/addons/godot_autosim/` | vendored 通用对局模拟框架（adapter+bot+runner+report） | 上游 README |
| `game-archive/` | **网页工作台**（Node 22 服务 + 前端 + CLI + 共享 schema） | [game-archive/README.md](game-archive/README.md) |
| `.agents/skills/` | 13 个项目内 agent 素材生成 skill（像素流水线脚本） | 各 skill 目录 |

```mermaid
graph TD
    subgraph 冒险模式（当前主入口）
        Camp[Campaign.tscn + CampaignSession autoload<br/>存档/营地/关卡/商店/装备/出征结算]
        CampScr[scripts/scenes/campaign_*.gd<br/>七屏 UI 全 Pixel* 组件]
    end
    subgraph 战棋战斗子系统
        Core[scripts/core/ 纯逻辑<br/>battlefield_loader/装备/建筑/图标]
        Sys[scripts/systems/<br/>结算+AI难度+背击夹击+交换]
        Battle[scripts/scenes/battle.gd + scripts/battle/<br/>演出/SRPG HUD/行动历史/升级/沉浸舞台/出征桥]
        Iso[scripts/iso/<br/>Camera3D/柱地形/投影/建筑视图]
    end
    subgraph game-archive 网页工作台 + studio 管线
        GA[game-archive Node 22 服务 :4318<br/>maps/levels/story/stages/releases/素材/插件]
        Studio[scripts/studio/ 12 .gd<br/>REST 拉取/安装/seed 解析/离线缓存]
    end
    Campaign[scenes/Campaign.tscn 主入口] --> Camp --> CampScr
    Camp -- "prepare_battle/settle_battle<br/>campaign_battle_bridge" --> Battle
    Battle --> Sys --> Core
    Battle --> Iso
    GA -- "战场 JSON / release blob" --> Studio
    Studio -- "seed 内容（音乐/地形/立绘）" --> Core
    GA -. "共享 schema（battlefield/block_layout/dialogue）" .- Core
```

## 扫描状态

- **更新时间**：2026-12-12（第六轮全量：**世界生态子系统删除 + game-archive/studio 架构大迁移 + SRPG UI**；HEAD `4300c4a4`，Windows，Godot 4.7.2）。
- **已扫描**：根目录全部源码结构（`scripts/` 162 .gd〔studio 12 / battle 32 / scenes 25 / core 21 / systems 14 / iso 18 / campaign 8 / assets 5 / ui 4+gallery 6 / characters 2 / world 2 / audio 2 / 根 6〕、`ui/` components 28 + srpg 14、`tests/` 97 .gd〔manifest 83 契约 + 5 探针〕、23 .tscn、8 .gdshader、5 addons、game-archive 全仓〔server 40+ / shared / cli / src/features 83+ / test〕、`data/`+`config/` JSON、`rules/`+`story/`+`handoff/`+`docs/`+`plans/` 文档级、`.agents/skills/` 13 skill）。
- **运行态验证**：统一 runner **pass 76 / fail 3 / env-skip 4**（`.tmp/init_baseline_2026-12-12/`；fail=asset_entity_migration/dialogue_demo/ui_components，摘要与定性见 `claude/testing-and-quality.md`）；2026-11-19 macOS 旧口径 pass 105 / fail 0 / env-skip 5。
- **功能依赖图谱**：`docs/feature_map.json` + `feature_map.html` 已重建 —— **14 顶级功能类 / 66 功能节点 / 722 代码文件 = 100% 覆盖**（shared 1、vendored 5 目录〔展开 170 文件〕、unmapped 5；`feature_map.py all` check 全过，HTML 615476 字节）。新顶级类：studio 📡 / vendored 🧩 / agent_skills 🤖；已删 world 大类。
- **跳过**：`.godot/`（引擎生成）；`.tmp/`（跨机调试工作目录，剩余 5 条已入 unmapped）；二进制素材 `.png`/`.mp3`；引擎生成物 `.import`/`.uid`。
- **下一步建议**：① 复核 3 个 fail 契约（watchtower 迁移中间态收尾后应转绿）；② battle.gd 记录 Tab 拆分与 `campaign_settlement` 抽取（`claude/report.md` §1）；③ 跨端 schema 变更流程固化（shared/*.mjs 先行）；④ roadmap 按 2026-12-12 事实刷新（大量 P0/P1 已随世界删除失效）。
