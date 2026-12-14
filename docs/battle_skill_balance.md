# 技能扩充平衡与契约验证记录（2026-12-15）

本记录覆盖 `base` / `a` / `b` 三批技能表的契约验证与固定场景 20 种子平衡模拟。原始逐种子输出保存在 `.tmp/skill-expansion/`，本次未修改任何游戏数值。

## 一、测试环境与复跑命令

- Godot：4.7.1.stable（headless）
- 夹具：`.tmp/skill-expansion/{base,a,b}.json`，分别为 base 8 项、A 20 项、B 32 项技能
- 契约：`game/tests/skill_expansion_contract.gd`
- 模拟工具：`game/tools/skill_expansion_balance.gd`

沙箱中 Godot 写 `user://` 日志会被拦截，复跑前把 `HOME` 指向临时目录：

```sh
node game-archive/tools/battle-skill-expansion.mjs tables

mkdir -p "$TMPDIR/ghome"
GODOT=/Applications/Godot.app/Contents/MacOS/Godot

for phase in base a b; do
  SKILL_EXPANSION_PHASE=$phase HOME="$TMPDIR/ghome" \
    "$GODOT" --headless --path game --script res://tests/skill_expansion_contract.gd
done

HOME="$TMPDIR/ghome" "$GODOT" --headless --path game \
  --script res://tools/skill_expansion_balance.gd -- --phases base,a,b \
  > .tmp/skill-expansion/balance_20seeds.txt

# 复跑校验（每个种子连续运行两次，并比较事件摘要）
HOME="$TMPDIR/ghome" "$GODOT" --headless --path game \
  --script res://tools/skill_expansion_balance.gd -- --phases base,a,b --repeat 2 \
  > .tmp/skill-expansion/balance_20seeds_repeat2.txt
```

模拟固定为：7×7 全 plain 地图，双方各 12 个职业（1 级）、相同阵容、AI normal 难度、固定种子 1–20，`max_turns=80`、`max_steps=2400`。注入对应技能表（`SkillData.set_context`）后，按强制指定的职业创建双方单位；随后每局由 BattleRunner 按该局种子运行，每批结束后 `clear_context`。

## 二、契约结果

| 阶段 | 技能数 | 契约结果 | 检查数 | 日志 |
| --- | ---: | --- | ---: | --- |
| base | 8 | OK | 473 | `.tmp/skill-expansion/contract_base.log` |
| a | 20 | OK | 1010 | `.tmp/skill-expansion/contract_a.log` |
| b | 32 | OK | 1602 | `.tmp/skill-expansion/contract_b.log` |

B 批覆盖：32 项逐项图标与预测一致性、12 职业实际默认装备、原地旋风斩四邻/仅施法者格/无目标禁用、扇形与矩形边缘裁切、击退占位与边界、敌友过滤、空中心、封喉沉默仍可普攻、毒刃/剧毒箭交替叠层（3/6/9/9）与一次净化、满血再生不溢出、6 人完整回合（MP、耐久、冷却、行动标志、状态跨回合）。

## 三、20 种子 × 3 阶段实测指标

| 指标 | base | A | B |
| --- | ---: | ---: | ---: |
| 玩家胜率 | 65% (13/20) | 70% (14/20) | 85% (17/20) |
| 敌方胜率 | 35% (7/20) | 30% (6/20) | 15% (3/20) |
| 回合数中位数 | 7.0 | 6.0 | 5.5 |
| 回合数最小–最大 | 5–16 | 5–18 | 4–16 |
| 总施放次数 | 196 | 502 | 439 |
| 发生 MP 首次耗尽的种子数 | 4 | 7 | 2 |
| 失去行动总次数 | 0 | 1 | 0 |
| 治疗溢出总量 | 12 | 0 | 7 |
| 总步数 | 1393 | 1532 | 1313 |
| 失败种子 | 无 | 无 | 无 |
| 停止原因 | victory 13 / defeat 7 | victory 14 / defeat 6 | victory 17 / defeat 3 |

所有对局均以 victory/defeat 正常结束，未触发 `max_turns`/`max_steps`。`--repeat 2` 复跑中 60/60 种子 `reproducible=true`、`failed=0`，三阶段 PHASE_SUMMARY 与首次运行完全一致；逐种子事件摘要在两个输出文件里保存。

### 3.1 各阶段技能施放次数

- **base（196）**：blizzard 65、fireball 59、haste 34、smite 32、heal 6
- **A（502）**：guard 146、powerSurge 76、blizzard 53、haste 41、flame_meteor 40、piercing_arrow 39、smite 39、armor_break 25、fireball 23、soul_drain 5、cross_slash 3、diving_strike 3、mass_heal 2、piercing_thrust 2、shield_bash 2、driving_blow 1、heal 1、weaken 1
- **B（439）**：guard 106、powerSurge 81、haste 40、holy_judgment 36、blizzard 35、piercing_arrow 35、flame_meteor 23、ground_smash 19、brave_heart 10、wing_sweep 10、healing_bloom 9、earth_cleave 7、venom_arrow 7、cross_slash 5、armor_break 4、fireball 4、whirlwind_slash 2、spear_sweep 2、blood_cleave 1、diving_strike 1、smite 1、weaken 1

### 3.2 未施放技能

- **base**：guard、powerSurge、weaken
- **A**：blood_cleave、venom_blade
- **B**：driving_blow、heal、mass_heal、piercing_thrust、shield_bash、soul_drain、stagger_blow、throat_cut、thunderclap、venom_blade

B 批新增 12 项中，stagger_blow、throat_cut、thunderclap 在 20 局内未被 AI 施放（仅在契约中直接验证）；A 批的 venom_blade 以及 heal、mass_heal、piercing_thrust、shield_bash、soul_drain、driving_blow 也未在这 20 局被选用。未施放不代表技能不可用，只说明该固定阵容/AI 没有选中它们。

### 3.3 MP 首次耗尽时点

| 阶段 | 种子（首次耗尽回合 / 施法者 / 技能） |
| --- | --- |
| base | 10（13 / e_bishop / fireball）、13（10 / p_knight / smite）、17（12 / e_bishop / fireball）、19（6 / e_bishop / blizzard） |
| A | 1（6 / e_berserker / smite）、10（14 / e_knight / guard）、11（4 / e_recruitKnight / smite）、14（5 / p_bishop / blizzard）、15（8 / p_knight / guard）、18（11 / p_knight / guard）、20（4 / e_recruitKnight / smite） |
| B | 5（7 / p_archer / venom_arrow）、14（5 / p_pegasusKnight / diving_strike） |

### 3.4 失去行动

- base：0
- A：1 次，种子 15 敌方第 6 回合 `e_soldier` 被眩晕跳过
- B：0

### 3.5 治疗溢出

- base：总量 12（均为 `heal`）；种子 9/10/19 各 4
- A：0
- B：总量 7（均为 `healing_bloom`）；种子 10 为 2、15 为 1、17 为 4

溢出只统计 `_emit_skill_event` 中 `outcome.skill.healed[].hp_delta` 与 `sk.power + SkillSystem._heal_bonus(caster)` 的差额；再生/解毒等状态 tick 不计入该指标。

## 四、阈值对比与异常种子复盘

按计划 `plans/2026-12-15-battle-skill-expansion.md:228` 的建议排查线：胜率变化超过 15 个百分点，或回合数中位数变化超过 25%。

- 胜率：base 65% → A 70%（+5pp）；A 70% → B 85%（+15pp，未超过）；**base 65% → B 85%（+20pp，超过 15pp 排查线）**。
- 回合中位数：base 7.0 → A 6.0（-14.3%）；A 6.0 → B 5.5（-8.3%）；base 7.0 → B 5.5（-21.4%，未超过 25%）。

因此重点复盘 base→B 的胜负翻转种子。胜者发生变化的种子如下（括号内为回合数；base→B 翻转的 8 个种子加粗）：

| 种子 | base | A | B | 备注 |
| ---: | --- | --- | --- | --- |
| **1** | enemy(7) | enemy(7) | player(7) | B 施放 ground_smash/holy_judgment/brave_heart |
| **2** | enemy(5) | player(6) | player(10) | B 回合数较 base +5，施放 earth_cleave/whirlwind_slash |
| 3 | enemy(16) | player(6) | enemy(4) | A↔B 翻转，B 阶段由敌方在 4 回合获胜 |
| 4 | player(5) | enemy(6) | player(4) | A↔B 翻转 |
| **5** | enemy(9) | player(16) | player(7) | B 种子 5 的 p_archer 第 7 回合首次耗尽 MP；A 回合数 16 |
| **6** | player(5) | player(5) | enemy(5) | base→B 反向翻转（B 变负） |
| 7 | player(9) | enemy(5) | player(6) | A↔B 翻转 |
| **8** | enemy(5) | player(6) | player(16) | B 回合数较 A +10，较 base +11 |
| **9** | player(9) | enemy(5) | enemy(4) | base→B 反向翻转；base 有 heal 溢出 4 |
| **10** | enemy(14) | player(18) | player(6) | base 有 heal 溢出 4 且 e_bishop 第 13 回合 MP 耗尽；B 有 healing_bloom 溢出 2；A 回合数 18 |
| **16** | enemy(7) | player(5) | player(5) | — |
| 17 | player(14) | enemy(6) | player(6) | base 有 e_bishop 第 12 回合 MP 耗尽；B 有 healing_bloom 溢出 4 |
| 18 | player(6) | enemy(18) | player(5) | A 回合数 18，A↔B 翻转 |

base→B 胜负翻转共 8 个种子：基线负转 B 胜为 1、2、5、8、10、16（6 个）；基线胜转 B 负为 6、9（2 个）；净增 4 个玩家胜场（13→17），对应 +20pp。A↔B 另有 3、4、7、17、18 等翻转。翻转种子的回合数波动明显（如种子 2、8、10、18），且 B 的部分胜场同时伴随新增范围技能（holy_judgment、ground_smash、wing_sweep、earth_cleave、whirlwind_slash）的施放；但这些是相关性观察，20 个种子的样本不足以把胜率变化归因到单个技能或证明平衡。

## 五、局限

1. 固定单一 7×7 全 plain 地图、12 职业 1 级、正常 AI，未覆盖不同地形、等级、装备、AI 难度和战役关卡。
2. 20 个种子仅用于回归与趋势检查，不能作为平衡结论的统计证明；胜率变化超过建议阈值仅触发人工复盘，不自动改数值。
3. 部分技能未被 AI 选中，未施放技能的实际影响只能由契约覆盖，不能从本次胜率差异推断。
4. 治疗溢出只统计直接治疗事件的 `healed` 列表，不包含状态 tick、吸血或其他来源；MP 首次耗尽只记录每局第一次归零。
