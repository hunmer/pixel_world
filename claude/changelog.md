# 索引变更记录

> 本文件记录 `CLAUDE.md` 索引本身的生成 / 更新，**不是产品 Changelog**。仅保留最近 5 条（倒序）。

## 2026-12-12（第六轮全量：世界生态删除 + game-archive/studio 架构大迁移，83 契约基线）

- **触发**：`/init-project` 增量扫描。自 11-19 基线（e3df43b）以来 163 commits（HEAD `4300c4a4`+未提交 torchBrush 改动），仓库形态巨变。
- **架构巨变**：①**世界生态子系统整体删除**（main.gd/map_editor.gd/scripts/world 大部/ecology/animals/editor/debug、CharacterMovementTest、pixelfx addon、config/ecology、8 个旧示例战场 JSON——scripts .gd 206→162）；②**编辑器迁 game-archive 网页端**（Node 22 本地服务端口 4318：server 40+ 路由模块 + shared 共享 schema + cli + src/features/maps 83 文件 + 插件协议）；③**studio 内容管线**（`game/scripts/studio/` 12 .gd：REST catalog/manifest/blob + installer + seed_content_resolver，素材迁 server/seed/content/ 固定档案 UUID）；④**SRPG UI**（`ui/srpg/` 14 组件 + views 13 + srpg_battle_adapter 只读翻译）；⑤对话系统（data/dialogue + studio_dialogue_overlay + DialogueEditor）；⑥ audio autoload（Sfx/Bgm）与 shaders 8。
- **测试口径**：manifest **83 契约 + 5 探针**（旧 110 大量清理）；**Windows 全量基线 pass 76 / fail 3 / env-skip 4**（Godot 4.7.2，`.tmp/init_baseline_2026-12-12/`）；3 fail=asset_entity_migration（watchtower 迁移中间态）/dialogue_demo（立绘断言）/ui_components（外部类常量解析），疑与未提交改动相关，台账见 `testing-and-quality.md`。
- **feature_map**：**14 大类 / 66 功能节点 / 722 文件 = 100%**（check 全过，HTML 615476 字节）。新增顶级类 **studio 📡 / vendored 🧩（5 插件展开 170 文件）/ agent_skills 🤖（.agents 39 + gen/ 6）**；删除 world 大类；editor 扩容改名"game-archive 网页工作台"（+server/shared/cli/test/web/tooling 6 子节点）；iso/sunlight/材质渲染残留 26 文件归 battle.render/battle.load；shared 1、unmapped 5（.claude/.tmp 残留已随 build 清理重置）。
- **文档更新 13 件**：claude/ 全量——overview/module-responsibilities/entrypoints/public-interfaces/dependencies-and-config/data-model/file-map/report/testing-and-quality/faq（25 问重写）重写；conventions 定点 9 处（83+5 口径、基线行、编辑器段、组件 28、dbg_launch scene 等）；changelog 本条；CLAUDE.md 全量重写。
- **report.md 重写**：新头号风险=跨端 schema 一致性（game-archive/shared ↔ battlefield_loader）；battle.gd 2590/134、campaign_session.gd 1248/52 持续观察；复用计数刷新（ui_theme 58/component_theme 50/ui_factory 28/seed_content_resolver 14/EquipmentDataScript 7/BuildingLayout 4/resolver 3）。
- **环境事实**：Windows 开发机（godot 4.7.2 在 D:/Godot/）；`config/startup.cfg` last_scene=Campaign.tscn；handoff/ 增至 8 篇（+srpg-ui-prototype/game-archive/ch01-silver-tear-ford-map）。

## 2026-11-19（第五轮增量：装备系统 + 免费角色包/移动测试 + 沉浸舞台，110 契约基线）

- **触发**：`/init-project` 增量扫描。自 11-18 基线（e7ed380）以来 253 文件 +11770/−1275，四大主题：①装备系统（四槽 + campaign 装备屏）②免费角色包与职业切片工具 ③人物移动测试场景 ④ImmersiveStage 沉浸舞台 + 物品/装备图标两目录。
- **代码事实**：`core/equipment.gd`(456, EquipmentDataScript 全静态单一权威) + `data/equipment.json`(11 条) + `campaign_equipment.gd`(397 弹层)；`scripts/characters/`（FreeCharacterSheet 169 + Animator 124，20 角色 002..021）+ `tools/slice_profession_sheets.py`(+test)；`scenes/CharacterMovementTest.tscn`（extends main.gd 测试台 + terrain_3d/fauna_streamer 两个子类）；`battle/immersive_stage.gd`(528)+`layout`(208)+`ImmersiveStage.tscn`（SubViewport own_world_3d，battle.gd 2186→2273 接线，`Settings.battle_immersive_presentation` 开关）；图标 `item_icons`(01..08)/`equipment_icons`(01..11) 沿用 skill_icons 模式；campaign_session 973→1044（equip_item@512/unequip_item@540）。
- **feature_map**：新增顶级类 **characters 🧍**（pack + movement）；battle.present/battle.data/battle.icons/campaign.hub/campaign.session/debug.pipeline 扩容；**收录 447/447 = 100%**（`feature_map.py all` check 全过，HTML 582305 字节）。
- **测试口径**：manifest **103→110 项**（+equipment/equipment_integration/equipment_icons/item_icons/free_character_sheet/immersive_stage/character_movement_test，全过）；**macOS 全量基线 pass 105 / fail 0 / env-skip 5 / timeout 0**（Godot 4.7.1，HEAD e3df43b，`.tmp/init_baseline_2026-11-19/`）。**发现：盘上 119 个契约中 8 个未录 manifest**（清单见 faq.md Q34，runner 每次告警；campaign_battle_integration 在 probes 区属误报）。
- **report.md 重写**：装备单一权威零复写（8 文件消费）、新代码无 ≥100 行函数（最长 present 60）；观察项 battle.gd 2273/122 函数（连续两轮 +100 行级）、campaign_session 1044/_settle_win 93 建议抽 campaign_settlement；复用计数刷新（ui_factory 40、resolver 10、BuildingLayout 9、EquipmentDataScript 8、FreeCharacterSheet 5）。
- **文档更新 12 件**：file-map / testing-and-quality / report / data-model / public-interfaces / dependencies-and-config / entrypoints / module-responsibilities / overview / faq(+Q30-Q34) / conventions / CLAUDE.md；feature_map.json+.html。
- **环境事实**：`config/startup.cfg` last_scene=CharacterMovementTest.tscn；`handoff/immersive-battle-presentation.md` 已重写为舞台权威交接；`docs/roadmap.md` 11-19 清理版（P0-1/3、P1-3/4 前半、P3-13 第一波归档）。

## 2026-11-18（第四轮增量：冒险模式 + 建筑子系统入册，103 契约基线）

- **触发**：自上轮（11-17）起 36+ commits / 302 文件变更，最大两项=冒险模式子系统落地（主入口改 `Campaign.tscn`、autoload 8→9）与建筑/室内子系统。
- **后续补记（11-19）**：`docs/roadmap.md` 按本轮事实清理——P0-1/P0-3、P1-3（收口 103 项 pass 98/fail 0/env-skip 5）、P1-4 前半（3→7）、P1-6 大半、P2-10 战役结构、P3-13 第一波拆分**归档**；P2-10 改写为"战役扩容 6→15 章"、P3-13 改写为"装配层持续治理（battle.gd 2186 / campaign_session 973）"、P3-15 收敛为剩余 battle_ui/HUD 迁移面；新增暂不立项项（campaign 是否加 B1 变体）。

- **触发**：`/init-project` 增量扫描。自 2026-11-17 起 36+ commits（302 文件变更）：冒险模式（campaign 六件 + 七屏 + bridge + data）、建筑/室内子系统、背击/夹击规则、行动历史【记录】Tab、升级演出、九键成长、技能/状态图标、图鉴 SkillList、UI 组件 22→27、ui_gallery 六模块拆分、编辑器建筑摆放/角色编辑。
- **主入口变更**：`project.godot` main_scene → `res://scenes/Campaign.tscn`；autoload 8→9（第 3 位 CampaignSession）。全部文档口径同步（Game.tscn 降为开发入口）。
- **feature_map**：新增顶级类 campaign 🏕️（4 子节点）+ buildings 🏰（4 子节点）+ battle.icons + editor.units + ui.components +5 + ui.gallery +6 + assets.tooling +4；**收录 421/421 = 100%**（unmapped 18 条 = .tmp/ 等；`feature_map.py all` build/render/check 全过，HTML 578166 字节）。
- **测试口径**：manifest **103 项**（campaign 4 + 建筑 3 + 战斗规则/演出/图标约 15 新增）；**macOS 全量基线 pass 98 / fail 0 / env-skip 5 / timeout 0**（Godot 4.7.1，HEAD e7ed380，`.tmp/init_baseline_2026-11-18/`）。
- **report.md 重写**：四组自检实测——观察项 battle.gd 2186/116 函数（回涨）、campaign_session 973/38；复用计数刷新（ui_factory 38 文件、resolver 10 文件、BuildingLayout 10 文件）；新列 BattleThreatData/BattleActionHistory 为"可复用未消费"；复用守则 6 条。
- **文档更新 13 件**：overview/entrypoints/module-responsibilities/file-map 全文重写（新数据流 C=Campaign 主链、场景表 16 tscn、scripts 791 .gd 实测地图）；data-model（+冒险档案模型/facing/buildings 层/九键）、public-interfaces（+CampaignSession 接口表/建筑素材契约/图标 ID 契约/信号表）、dependencies-and-config（+campaign.json/shop.json/battlefields 8/buildings）、testing-and-quality（103 分类表+基线行）、conventions（+冒险磁盘安全约定+建筑/图标契约）、faq（+Q27-Q29）、CLAUDE.md。
- **环境事实**：本机 Godot 4.7.1（跨机 E:\pixel_world 同步开发）；docs/campaign_loop.md 与 docs/building_assets.md 为两新子系统权威文档。

## 2026-11-17（known-fail 清零轮：五项全部修复，基线 75/80 全绿）

- **触发**：用户指令「按照优先度和收益，继续派发给团队任务」；按 收益÷风险 排序选定修 5 个 known-fail（基线干净+可能藏真 bug）优先于纯结构拆分，4 成员文件域互斥并行，先定性再修、禁为绿而绿。
- **定性结论（全部实测取证）**：① `isometric_view`＝HUD 侧栏预留列（reserved 56/360px）把光轴平移到舞台中心，原契约"焦点=窗口中心"取样假设失效——探针实证投影/拾取数学无回归，契约改在 `unproject(焦点)` 实际渲染位取样并**新增**"焦点渲染在舞台中心 <0.25px"断言（强化）；② `battle_action_chain`＝飘字断言陈旧（pixelfx 接管后伤害=damage-number+health-bar-hit 两节点），helper 改 `_expected_float_node_count`；③ `battle_presentation_hooks`＝音效断言按素材优先设计改 either-or + 未映射 cue 探针守护程序化回退 + 密闭性修复（本机 `user://settings.cfg` 的 immersive 开关泄入 headless，`_pin/_restore` 固定），**附带修 `game_sfx.gd:84` Nil→Array 类型化赋值真 bug**；④ `map_editor_ui`＝6 项全部断言过时，按实现重锚（侧栏 ≥320 且=combined_minimum_size、单块 0..z 共 7 块、先关弹窗再断隐藏、历史断言前 `_seal_pending()`）；⑤ `user_asset_editor`＝`925fe0c` 吸管功能引入的**真行为回归**——`active_tool` PAINT 前置检查短路素材选中→`Tool.ASSET` 分支（植物素材完全无法放置）、`clear_asset_selection` 不回退前景槽；修复保留吸管特性。
- **验收**：全量 **pass 75 / fail 0 / env-skip 5**（80 契约），manifest 五条 `known_status` 摘除、evidence 记录依据；runner 27 单测绿（known-fail 夹具测试改为无夹具 skip）。
- **Lead 集成修复**：并行成员改同一 manifest 后写互踩（只剩 battle 两条幸存）——Lead 补齐另三条并验证；教训：共享 JSON 文件的并行编辑必须串行或由 Lead 统一收口。
- 同步：CLAUDE.md、docs/test_automation.md §4、claude/testing-and-quality.md（台账+风险节）、docs/roadmap.md（P0-3 ✅）。

## 2026-11-16（深夜收尾轮：report.md 违例清零）

- `main.gd` `_unhandled_input` 键位路由表化：主体 24 行守卫链嵌套=1 + `_key_route`/`_entry_key_route` 双路由表（physical 优先、keycode 兜底），2174→2280 行；terrain SHA 不变，6 契约验证。
- `game_hud.gd` 拆面板：359→178 行装配层，战场/设置面板拆至 `scripts/hud/`（battlefield_panel 134 + settings_panel 94），对外信号/方法名不变（main.gd 零改动）；game_hud/ui/hint_bar 契约全绿。
- feature_map：+2 文件、3 处行数/角色刷新，321/321=100%。
- 同步：module-responsibilities（main.gd 函数行号）、file-map（scripts 166、hud/ 段）、CLAUDE.md、ui_contract 头注释勘误。
- report.md 清理：已处理项移除（保留开放观察项与可复用资产清单），UIFactory 引用数刷新为实测 23 文件。
