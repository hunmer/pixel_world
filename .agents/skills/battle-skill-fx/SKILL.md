---
name: battle-skill-fx
description: 为 pixel_world 创建或修改战棋技能、PixelFX 像素特效、音效时间轴和伤害或治疗事件。适用于把技能分配给职业、配置群体选格、将档案特效接入 Godot 战棋与沉浸式战斗、排查预览与实战差异及发布验收。
---

# 战斗技能与特效

从仓库根执行命令，Godot 的 `res://` 对应 `game/`。先读根目录 `AGENTS.md` 和 `rules/skill-item-system.md`。按用户要求完成相应阶段。仅调音或重做演出时保留原数值、目标和装配。仅要求设计或预览时说明尚未接入的部分。

## 1. 定义交付目标

先查同类技能、职业、特效 ID 和生效的战役配置，记录复用项及改动范围。可从 `game/data/skills.json` 的 `fireball`、`heal`、`blizzard` 入手。确定以下内容。

- 谁能用，配什么武器，消耗多少 MP、冷却几回合，影响哪些属性。
- 目标阵营、施法射程、覆盖形状、合法中心、命中次数与显示段数。
- 动画的起手、命中、余韵，音轨起点，每次伤害、治疗或状态提示的事件帧。
- 交付到档案预览、内置实战或指定战役。确认当前工作区未提交的相关改动，保留用户已有数据。

区分三层标识。以暴风雪为例，实战 ID 为 `blizzard`，素材 ID 为 `fx_frost_nova`，可选演示技能为 `demo_frost_nova`。两种技能均可通过 `effectId` 引用同一特效。先检查复用该 ID 的其他技能。只需改色、附加粒子或战棋倍率时优先改技能的 `effectParams`。独立修改事件或音轨会影响共享该特效的所有技能，必要时分配新特效 ID。

## 2. 创建技能并赋予使用者

1. 在「素材 → 新建素材 → 技能」选择单体伤害、范围伤害、治疗、增益或减益。填写唯一稳定 ID 和名称。仅需演示时选「演示技能」。正式技能在「战斗」填写描述、元素、目标、数值和职业，按需在「范围」与「特效」设置表现。保存并回读。无需修改 Godot 内置技能表或注册图标绑定测试。
2. 程序化创建用 `game-archive/src/features/assets/descriptor.mjs` 的 `defaultDescriptor({id, kind: "skill", name, skillType})` 创建基础声明，按 `game-archive/shared/battle_skill.mjs` 校验。新条目用同一稳定 ID 填写 id 与 skillId，保留旧条目 power_surge 对应 powerSurge 的映射。选择官方头像 iconId，保留前导零。用 professionIds 指定职业，空数组不自动授予。缺少 skillId 的演示技能不参与战斗。
3. `type` 支持 damage、aoe、heal、buff、debuff。目标按语义选 self、enemy、ally、aoe_enemy、aoe_ally。治疗跳过满血目标，ally 排除自身。增减益填写有效的 `stat`、非零 `buffValue` 和正整数 `buffTurns`。保留合适的 `anim` 作为缺失图集时的演出。核对 `game/scripts/systems/skill_system.gd` 中的预览和实际结算。
4. 检查 `game/scripts/core/unit.gd` 的 `_apply_default_skills_and_items`。职业在 `game/data/professions.json` 有非空 `defaultSkills` 时优先采用该列表，否则由 `game/scripts/core/skills.gd` 的 `default_skills_for` 合并职业归属与武器推荐。给单一职业新增显式列表时保留原先应有的推荐技能。只给特定单位时用实际构建路径写入 `unit.skills`，不要依赖摆放数据的 `skillIds`。用新建单位检查，单独评估已有存档。
5. 对照 `game/scripts/battle/battle_ui_unit_menu.gd` 的 `_matches_weapon` 检查背包、耐久与可用武器。物理技能匹配物理武器，其他技能可用 anima 或 dark，staff 仅匹配非物理 heal 或 buff。检查实际 MP 上限、当前 MP、冷却和合法目标。

现有暴风雪条目可作为结构示例。

```json
{
  "id": "blizzard", "skillId": "blizzard", "kind": "skill", "professionIds": ["mage", "bishop"],
  "name": "暴风雪", "iconId": "31",
  "desc": "选择 1～3 格内的中心，对覆盖范围内的敌人造成冰冻伤害",
  "type": "aoe", "element": "ice", "anim": "burst:ice",
  "targetType": "aoe_enemy", "range": [1, 3],
  "areaShape": "diamond", "areaRadius": 1,
  "mpCost": 12, "cooldown": 2, "power": 7, "hitBonus": 85,
  "effectId": "fx_frost_nova",
  "effectParams": { "color": "#bceaff", "particleDensity": 18, "boardScale": 0.55 }
}
```

### 可选的命中附加效果

单体伤害和范围伤害在「战斗 → 命中附加效果」可同时勾选吸血、击退、附加减益。以下为技能顶层字段片段，关闭某项就省略对应键。

```json
{
  "onHit": {
    "drainPercent": 25,
    "knockback": 2,
    "status": { "stat": "def", "value": -3, "turns": 2 }
  }
}
```

每个命中目标按实际损失生命吸血 1～100%，逐个向下取整并受施法者生命上限限制。存活目标可附加一项属性减益，编辑器输入正的降低量，JSON 存负整数。相同名称与属性的减益刷新。击退沿施法者指向目标的主轴逐格推进，遇边界、建筑、障碍或单位停止。直接调用 SkillSystem.execute 或 preview 时传入 grid 才能计算真实位移。伤害事件帧只负责展示，避免为吸血再发起一次施法。用 attack_event 和 immersive_battle_integration 契约验收。

### 持续状态与退场

技能编辑器的「持续状态」对应顶层 `condition`。每个技能可选一种，仅命中且存活的目标获得状态。重复施加同类状态会刷新数值与时长。

- 伤害、范围伤害和减益可配灼烧或中毒，如 `"condition":{"kind":"burn","turns":2,"amount":4}`。中毒用 `poison`。治疗和增益可用 `regen` 再生。每回合数值均填正整数。
- 敌方目标还可选 `freeze` 冻结、`stun` 眩晕或 `silence` 沉默，如 `"condition":{"kind":"stun","turns":1}`。冻结和眩晕跳过行动，沉默限制技能，保留普攻和物品。
- 灼烧、中毒、再生可加 `maxStacks`（1～9，默认 1）。例如 `"condition":{"kind":"burn","turns":2,"amount":4,"maxStacks":3}`。同类每次命中加一层，达到上限后刷新时长。单层数值、上限、回合数按最后一次施加的配置计算，净化一次清除整个负面状态。
- 在地图编辑器选中战斗单位，展开「技能抗性与状态免疫」。例如单位字段 `"resistances":{"fire":50,"ice":100},"immunities":["burn","stun"]`。抗性为 0～100 的整数百分比，适用于 physical、fire、ice、lightning、wind、holy、dark 七类技能直接伤害，背击后减免并向下取整。普攻、持续扣血不受影响。满抗仍算命中，免疫单独阻止指定负面状态。战役我方出场位配置只作用于本关。
- 目标阵营回合开始时合并持续伤害和恢复，回合结束时扣除已生效状态的剩余回合。头顶图标显示回合数。读档不重复结算。
- 致死命中保留 HP 结算及飘字时间，等待图集和尾粒子结束后再倒地淡出。验收运行 `python3 "tools/run_contracts.py" --test attack_event status_icons immersive_stage immersive_battle_integration immersive_stage_fx_real --no-warmup`。

## 3. 配置群体选格

仅对 aoe_enemy 或 aoe_ally 设置正整数 `areaRadius`。省略或设为 0 沿用原目标规则。`range` 限制施法者到中心的曼哈顿距离。中心可以为空地，实际覆盖必须包含合法目标。超出地图的格子截断，覆盖可伸出施法射程。

| areaShape | 以选定格为起点的覆盖 |
| --- | --- |
| diamond | 默认菱形，距离不超过半径，半径 1 为十字五格 |
| ring | 仅距离等于半径的外圈，中心为空 |
| line | 包含起点，向前延伸指定格数，宽 1 格 |
| cone | 从 1 格起，每向前一排增加 2 格 |
| rectangle | 包含起始排，固定宽 3 格，向前延伸指定格数 |

方向取施法者指向中心的主轴，等距优先横向，原地向上。网页方向示例朝上。新增形状时同步 `SkillData.AREA_NAMES`、`SkillSystem.area_contains`、`game-archive/shared/skill_area.mjs` 和编辑器。检查 AI 的 `area_options`、地图的 `BattleThreatData.area_tiles`、确认时的 `targets_for` 一致。改变覆盖形状不会自动拉伸图集或分波结算。

## 4. 制作特效、音效并绑定

制作、导入或调整卡点时按 [特效与音轨操作单](references/pixelfx.md) 执行。复用现有特效时核对内置库中的真实载荷、事件类型和帧号即可。

- 在「素材 → 特效 → 动画」保存特效。按需创建「素材 → 技能」，在「特效」选择同档案的素材，在「范围」预览。该演示技能不会自动添加到单位菜单。
- 实战技能写入准确的 `effectId`。`effectParams.color` 为 #RRGGBB 乘色，`particleDensity` 为每次事件附加的 0～100 个粒子，`boardScale` 仅调整战棋倍率，范围 0.25～2，默认 1。确认 `game/scripts/studio/pixel_effect_library.gd` 能从内置战棋档案读取该 ID。
- `SkillSystem.execute` 结算并生成 attack_event。由 `game/scripts/scenes/battle.gd` 选择演出，`game/scripts/battle/action_anim.gd` 和 `pixel_fx_player.gd` 负责地图演出和事件表现。已有机制能表达的技能优先用数据。需要真正逐段命中、分波死亡或新状态时，同步修改结算、预览、事件、AI 与契约，避免在飘字回调中重复扣血。

## 5. 接入战役与验收

1. 战役显式技能快照优先。默认发布自动固化该项目的全部正式技能，也可在「战役技能」从项目创建本次发布的定制快照。已发布版本需重新发布才会更新。源码工程的默认战斗直接读取内置战棋档案。缺库或从未建立正式技能的旧库才用 `game/data/skills.json` 兜底。主动清空后保留空表。
2. 检查 `game-archive/server/project-content.mjs` 与 `game/scripts/core/skills.gd` 的校验，核对 `game/scripts/core/game_content_context.gd` 加载的实际表。只有任务包含发布时才向目标项目发布。发布后回读对应版本的 content 指针、技能条目和职业绑定，重新载入战役。技能快照不承载图集，另查内置库。避免直接修改已发布历史文件。
3. 按 [验收与排错](references/verification.md) 选择相关测试。覆盖真实单位选技、确认与取消、目标和费用、事件帧、音画同步、两种战斗模式和演出结束。新增玩法加可复用断言。
4. 交付时列出技能及特效 ID、可用职业与武器、关键帧和秒数、改动路径、保存或发布状态、测试结果与最短复现步骤。明确哪些只经过数据或 headless 验证，哪些已实际看过或听过。
