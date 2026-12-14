# Rule: 技能 / 物品 / MP / 冷却 系统

> 本规则是 `AGENTS.md` 的展开，讲**数据结构、效果类型、装配路径与自测入口**。

每个单位有自己的技能集、背包、MP、冷却和 buff。静态数据用 JSON + 懒加载（仿 `professions.json`），战斗结算走独立系统；敌方 AI 与玩家托管都会自动使用技能/物品。

群体技能可配置 `areaRadius`。例如暴风雪的 `range: [1, 3]` 限制可选中心，`areaRadius: 1` 覆盖中心及四邻格。中心可为空地，必须覆盖合法目标才能确认。玩家选格和 AI 评分共用 `SkillSystem.area_options`。未配置半径或半径为 0 时沿用原目标规则。

`areaShape` 默认菱形（`diamond`），环形（`ring`）仅保留曼哈顿距离等于半径的外圈。直线（`line`）、扇形（`cone`）、矩形（`rectangle`）从选定格向前延伸 `areaRadius` 格，宽度分别为 1 格、从 1 格开始每排增加 2 格、固定 3 格。朝向取施法者到选定格的主轴，等距优先横向，原地向上。超出地图的格子截断。战役显式技能快照优先。源码工程未注入技能快照时，内置战棋档案中含 skillId 的正式技能独立组成完整技能表。新技能在档案创建并绑定职业即可。战役默认发布当前项目的正式技能，显式快照优先。缺库或旧库未建档才读内置 JSON，删除最后一项后空表保持有效。

## 相关文件

| 文件 | 职责 |
| --- | --- |
| `data/skills.json` / `data/items.json` | 技能/物品静态数据（id/name/type/range/mpCost/cooldown/power/effect…） |
| `scripts/core/skills.gd`（`SkillData`）/ `scripts/core/items.gd`（`ItemData`） | JSON 懒加载 + 查询（`get_skill` / `usable_skills` / `usable_items`）；`DEFAULT_SKILLS_BY_WEAPON_TYPE`（skills.gd:122）、`DEFAULT_ITEMS`（items.gd:123） |
| `scripts/systems/skill_system.gd`（`SkillSystem`） | 技能结算：`can_use` / `targets_for` / `preview` / `execute`，伤害/治疗/AOE/buff |
| `scripts/systems/item_system.gd`（`ItemSystem`） | 物品结算：消耗品/投掷物/装备/buff 道具的 `execute` / `equip` |
| `scripts/systems/buff_system.gd`（`BuffSystem`） | buff 工具（`effective_stat` / `apply_buff` / `tick_buffs` / `cleanse`），零依赖，打破 CombatSystem↔SkillSystem 循环 |
| `scripts/core/enums.gd` | `SKILL_*`（L49-53）/ `ITEM_*`（L59-62）/ `TARGET_*`（L68-73）常量 |
| `scripts/core/unit.gd`（`UnitFactory`） | 单位创建与默认技能/物品装配（`create_random_unit` L40、`_apply_default_skills_and_items` L54） |
| `scripts/tests/test_skills.gd` | 自测脚本，挂在 `scenes/SkillTest.tscn` 上 |

## UnitData 扩展字段（`unit.gd:_base_unit` 起）

```text
mp: int                               # 当前 MP（上限 = stats.mp）
skills: [StringName]                  # 已学技能 id
skillCooldowns: {skillId -> int}      # 剩余冷却回合
items: [{id, uses}]                   # 背包（带耐久；装备后从背包移除）
buffs: [{stat, value, turns, label}]  # 临时属性修改（回合倒计时）
equipped: [StringName]                # 已装备物品 id（防重复装备）
```

MP 上限由职业推导（`unit.gd:default_max_mp_for`）：`anima`/`dark` 30、`staff` 24、其余 12。

## 普攻反击规则（`CombatSystem`）

- **能否反击按守方自身射程**判定（`CombatSystem._in_range` → `ProfessionData.unit_attack_range(defender)`）：守方射程够不着攻方（如近战被弓手隔 2 格打）则不反击；持法杖（`staff`）不可反击。统一入口 `CombatSystem.can_counter(attacker, defender)`，`preview().defHit/defDmg` 同口径归零，AI 评分与战斗预报自动跟随。
- 守方射程不及时 `execute` 跳过整个反击段（不消耗随机数）；法杖在射程内仍走原随机流（与存档回放对齐）。契约：`tests/counter_heal_rules_contract.gd`。

## 技能效果类型（`type`）

- `damage` — 单体伤害（含命中判定，不被反击）
- `heal` — 单体治疗（不超 HP 上限）；**满血单位不是合法目标**（`SkillSystem.targets_for` 过滤，`SkillSystem.needs_healing` 判定，HP 上限走装备口径 `EquipmentData.capacity_hp`）
- `aoe` — 范围伤害（对范围内所有合法目标各结算）
- `buff` — 增益（自身/友方，挂正面 buff）
- `debuff` — 减益（敌方，挂负面 buff）

### 命中附加效果

`damage` 和 `aoe` 可在顶层添加 `"onHit":{"drainPercent":25,"knockback":2,"status":{"stat":"def","value":-3,"turns":2}}`，三个键独立可选。主伤害结束后按目标顺序结算，每个命中目标按实际 HP 损失向下取整吸血，施法者满血即止。仅对存活目标追加属性减益和位移。击退按主轴逐格检查可站立性和占位，保留原朝向。地图飘字锚定受击原格，演出结束后滑到结算格。多段显示不会重复结算。

### 持续状态与退场

技能编辑器的「持续状态」对应顶层 `condition`。每个技能可选一种，仅命中且存活的目标获得状态。重复施加同类状态会刷新数值与时长。

- 伤害、范围伤害和减益可配灼烧或中毒，如 `"condition":{"kind":"burn","turns":2,"amount":4}`。中毒用 `poison`。治疗和增益可用 `regen` 再生。每回合数值均填正整数。
- 敌方目标还可选 `freeze` 冻结、`stun` 眩晕或 `silence` 沉默，如 `"condition":{"kind":"stun","turns":1}`。冻结和眩晕跳过行动，沉默限制技能，保留普攻和物品。
- 灼烧、中毒、再生可加 `maxStacks`（1～9，默认 1）。例如 `"condition":{"kind":"burn","turns":2,"amount":4,"maxStacks":3}`。同类每次命中加一层，达到上限后刷新时长。单层数值、上限、回合数按最后一次施加的配置计算，净化一次清除整个负面状态。
- 在地图编辑器选中战斗单位，展开「技能抗性与状态免疫」。例如单位字段 `"resistances":{"fire":50,"ice":100},"immunities":["burn","stun"]`。抗性为 0～100 的整数百分比，适用于 physical、fire、ice、lightning、wind、holy、dark 七类技能直接伤害，背击后减免并向下取整。普攻、持续扣血不受影响。满抗仍算命中，免疫单独阻止指定负面状态。战役我方出场位配置只作用于本关。
- 目标阵营回合开始时合并持续伤害和恢复，回合结束时扣除已生效状态的剩余回合。头顶图标显示回合数。读档不重复结算。
- 致死命中保留 HP 结算及飘字时间，等待图集和尾粒子结束后再倒地淡出。验收运行 `python3 "tools/run_contracts.py" --test attack_event status_icons immersive_stage immersive_battle_integration immersive_stage_fx_real --no-warmup`。

## 物品类型（`type`）

- `consumable` — 消耗品（回 HP/MP/解毒，`uses -= 1`，归零从背包移除）；`heal_hp` 对满血、`heal_mp` 对满 MP 的单位**不是合法目标**（`ItemSystem.targets_for` 过滤）
- `throwable` — 投掷物（固定伤害，有射程和 uses）
- `equip` — 装备类（`ItemSystem.equip()` 永久改 `stats`，记入 `equipped` 防重复，装备后移出背包）
- `buff` — buff 道具（挂临时 buff，如力量药水 `mightPotion`）

## 技能/物品从哪来（重要）

运行时只有**一条**装配路径：

```text
create_random_unit (unit.gd:40)
  → _base_unit + ProfessionData.apply_profession
  → _apply_default_skills_and_items (unit.gd:54)
      技能：职业 defaultSkills → 否则按各技能的 professionIds 调整武器类型推荐
      物品：professions.json 的 defaultItems → 否则 ItemData.DEFAULT_ITEMS
```

- 当前内置职业未指定 defaultSkills。正式技能在「素材 → 技能 → 战斗」配置所属职业，`professionIds` 缺省沿用武器推荐，空数组取消自动授予。装配只影响新建单位，已有存档保留已学技能。
- 想给某职业固定技能/背包：在 `professions.json` 对应职业里加 `defaultSkills: ["id"...]` / `defaultItems: [{id, uses}]`，`_apply_default_skills_and_items` 会去重后写入。
- **`PlacedUnit.skillIds` / `itemIds` 不是运行时路径**：`unit.gd:130 create_placed_unit` 只在结构里保留这两个字段（L154-155），`reclass()`（L160）重建时也不传，全仓库没有代码把它们展开成 `skills`/`items`。旧文档说 `level_to_chapter.gd` 会展开——该文件与 `BattleTest` 均已不存在（B2 改造后战场由 `WorldToChapter` 从真实世界生成，`test_skills.gd` 的转换用例也已删空）。
- 测试里手动塞技能/物品：

```gdscript
unit[&"skills"].append(&"fireball")
unit[&"mp"] = int(unit[&"stats"][&"mp"])
unit[&"items"].append({ id = &"potion", uses = 3 })
```

## 自动化测试

优先执行相关契约 / headless 夹具，直接调用技能、物品、冷却与 AI 接口并断言结果；战斗流程复现优先 CLI / 自动模拟。测试入口见 `docs/test_automation.md`。

**历史场景自测**：`scenes/SkillTest.tscn` → `scripts/tests/test_skills.gd`，覆盖数据加载、伤害/治疗/AOE、冷却、MP、buff、物品和 AI。历史实现只打印汇总、不设置退出码且不自动退出；因此不能直接当作自动化测试通过的证据，也不要为了看汇总默认打开游戏。需要复用时先检查当前实现，使用能自动断言结果并正确退出的测试夹具；随机用例应固定种子或断言不变量。

仅场景集成无法由代码测试覆盖时，才按 `godot-debug` 启动对应场景，通过函数 / API 驱动并自动断言；读取日志必须带 `levels`，有序号后用 `since_seq` 增量读取。

**托管实战**：按 @rules/autoplay-hosting.md 优先使用测试夹具或函数驱动开启托管，断言技能 / 物品使用与战斗结果，不以观察动画或结束日志代替验收。

## 已知坑

- 技能在 `skills` 里但 `mp` 不够 / 冷却未归零 → `can_use` 拒绝，AI 会改打普攻，看到「不用技能」先查这两个字段。
- `items` 条目是 `{id, uses}`，不是 id 字符串；`ItemSystem.execute` 需要条目字典。
- 装备类改的是 `stats` 基础值（永久），不是 buff；卸装逻辑目前没有，`equipped` 只防重复装备。
- buff 用 `turns` 倒计时，到期由 `BuffSystem.tick_buffs` 清理；`effective_stat` 是唯一正确的读属性入口（直接读 `stats` 会漏 buff）。
- 自测脚本 `_ready` 就跑完，不会自动 `quit`，headless 下需要外部超时或手动关。
