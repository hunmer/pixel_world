# 战棋职业技能扩充（A / B 批）

状态（2026-12-15）：A 批 12 项、B 批 12 项及 3 项旧技能的职业补配均已落库到内置战棋项目的真实素材库，正式技能 **32**、演示技能 **6**。本轮技能扩充落库时为 **418** 素材（无 FX）；随后 `pixelfx-skill-import` 为 24 个新增技能绑定 23 个新特效，真实库现为 **441** 素材（29 effect，见 `docs/battle_skill_fx.md`）。工具、测试与本文档可从干净检出重跑，不依赖本机临时脚本；本轮未产生真实发布，未改 catalog / releases / live。

## 数据来源与文件

- 数值唯一来源：`game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json`。工具 `game-archive/tools/battle-skill-expansion.mjs` 只维护 ID、职业归属与回退规则，不保存第二份技能数值。
- 模拟表：从真实素材库通过 `archiveSkillTable` 生成 `base`（8 项基线）、`a`（20 项）、`b`（32 项）；B 批 12 项未完整落库时 `b` 缺失并报告 `bMissing`。
- 回归测试：`game-archive/tools/battle-skill-expansion.test.mjs`（Node 内置 test runner，临时目录 + 临时端口，不触碰真实库或真实发布）。

```bash
# 仓库根目录执行
node --test game-archive/tools/battle-skill-expansion.test.mjs
node game-archive/tools/battle-skill-expansion.mjs check
node game-archive/tools/battle-skill-expansion.mjs tables --out .tmp/skill-expansion
```

- `check` 自动识别无 FX 的 A-only（20 正式 / 406 素材）与 B-complete（32 正式 / 418 素材）、以及绑定 23 个新特效后的对应状态（429 / 441 素材，29 effect），校验正式 ID 清单、职业归属与标签、共享/素材校验、官方图标唯一性、以及 A 的 `piercing_arrow`/`armor_break` 与 B 的 `ground_smash` 描述使用“3 阶段”。带 FX 时还校验旧 6 个 effect 存在、技能 `effectId` 引用目标存在、23 个新 effect 齐全且 24 个绑定与 `pixelfx-skill-import.mjs` 清单一致。
- 兼容无 FX 历史夹具：测试/离线模拟用 `deriveNoFxLibrary(library)` 从当前 441 库派生 418 投影（移除 23 个新增 effect、清除 24 个技能绑定，保留旧 6 个 effect）；`deriveBaselineLibrary` 在其上再移除 A/B 技能并清空 3 项旧技能职业归属。
- `tables` 输出 `base.json` / `a.json` / `b.json`（当前完整态三张表分别为 8 / 20 / 32 项）；命令标准输出只含文件路径与数量，不打印整张模拟表。

增量导入与回退（默认 dry-run；`--apply` 才通过素材服务 PUT 保存；`releasesRoot` 缺省临时目录，不产生真实发布，可重复执行）。所有 `apply` / `retire` 命令都显式用 `--library` 指向完整最终态源库；`retire --apply` 会在写入前把该完整源库另存为唯一新路径的完整源副本并输出 `sourceCopy`，之后恢复必须用 `--library` 指向该副本，不能指向已回退的目标库：

```bash
# 预演（只读，不写入；显式传完整最终态源库）
node game-archive/tools/battle-skill-expansion.mjs apply --stage a \
  --library game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json
node game-archive/tools/battle-skill-expansion.mjs apply --stage b \
  --library game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json
node game-archive/tools/battle-skill-expansion.mjs retire --stage a \
  --library game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json --backup-dir .tmp/skill-expansion/source-copies
node game-archive/tools/battle-skill-expansion.mjs retire --stage b \
  --library game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json --backup-dir .tmp/skill-expansion/source-copies

# 实际写入真实素材库（幂等：一致项跳过，冲突整批拒写）
node game-archive/tools/battle-skill-expansion.mjs apply --stage a --apply \
  --library game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json \
  --database game-archive/game_data/projects.json \
  --assets-root game-archive/game_data/assets
node game-archive/tools/battle-skill-expansion.mjs apply --stage b --apply \
  --library game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json \
  --database game-archive/game_data/projects.json \
  --assets-root game-archive/game_data/assets
```

- 新技能按 `skillId` / `id` 增量：缺失才 create，已一致 skip；任何冲突（ID 被占用、旧技能被第三方改动、既有技能内容不符）都会整批拒写并返回 `aborted:true`，不修改文件。本工具只写技能、不创建 effect：若源技能带 `effectId` 而目标库缺少该 effect（或该素材不是带 `pngBase64` 的 effect），同样整批冲突拒写，避免悬空引用；带 FX 源库需先让目标库具备 23 个 effect 素材。
- `retire --apply` 在写入前保存完整最终态源库副本到唯一新路径（默认 `.tmp/skill-expansion/source-copies/`，可用 `--backup-dir` 指定目录），报告返回 `sourceCopy`；恢复时必须用 `--library` 指向该完整源副本。源批技能职业归属已清空时会明确报错并以非零退出码失败，避免“全部 skip”的假成功。
- 回退不删除素材（见下“安全回退”）。

## 双批清单与图标

图标目录（相对仓库根）：`game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/ui/skills/`，文件名 = `<iconId>.png`。全部复用既有 01–53 官方图标，未新增图标资源；A、B 各 12 个图标彼此及与既有技能图标不重复（正式 32 个技能共 32 个不同 iconId），同职业技能菜单内不重复。

### A 批

新技能职业归属：每个技能挂单个职业，`professionIds` 与 `tags`（`职业技能` + 职业名）同时写入。3 项旧技能补齐职业：`power_surge`→swordsman, berserker；`guard`→knight, soldier；`weaken`→mage, bishop。旧技能其他字段未动。

| 技能 | 职业 | iconId | 缩略图（相对图标目录） | 复用理由 |
| --- | --- | --- | --- | --- |
| piercing_arrow 穿甲箭 | archer | 49 | `49.png` | 红白箭镞/穿刺流光，全套唯一纯箭矢意象，对应弓手破甲箭 |
| cross_slash 十字连斩 | swordsman | 39 | `39.png` | 多道交叉斩痕，贴合“十字连斩”连斩语义 |
| shield_bash 盾击 | knight | 36 | `36.png` | 红色钝器重击意象（**非盾牌**：36 是红色钝器/斧锤形，不是盾形）；选它表达物理猛击与眩晕冲击 |
| blood_cleave 嗜血斩 | berserker | 35 | `35.png` | 战斧 + 血色弧光，体现狂战与吸血斩击 |
| venom_blade 毒刃 | assassin | 50 | `50.png` | 绿色毒雾/毒液，全套唯一绿色毒系 |
| piercing_thrust 贯穿突刺 | lancer | 38 | `38.png` | 枪刃疾刺直击，对应长枪直线贯穿 |
| driving_blow 奋力一击 | recruitKnight | 40 | `40.png` | 金色剑形爆发/冲击，体现全力一击 |
| armor_break 破甲突刺 | soldier | 48 | `48.png` | 蓝金长枪突刺，指向破甲 |
| diving_strike 俯冲突击 | pegasusKnight | 18 | `18.png` | 青色弧形俯冲斩击，贴合天马俯冲 |
| flame_meteor 烈焰陨石 | mage | 12 | `12.png` | 橙色火焰陨石，火焰范围法术 |
| mass_heal 群体治愈 | priest | 33 | `33.png` | 双十字星光，群体治疗语义明确 |
| soul_drain 灵魂汲取 | bishop | 47 | `47.png` | 紫色魂影，对应暗系汲取生命 |

### B 批

B 批 12 项每项挂单个职业；`whirlwind_slash` 使用原地菱形群体范围（`range [0,0]`、`targetType aoe_enemy`、`areaShape diamond`、`areaRadius 1`），依赖第 5 节原地范围跨端支持。

| 技能 | 职业 | iconId | 缩略图（相对图标目录） | 复用理由 |
| --- | --- | --- | --- | --- |
| venom_arrow 剧毒箭 | archer | 07 | `07.png` | 绿色毒焰/幽灵状毒系意象，贴合剧毒箭持续中毒 |
| whirlwind_slash 旋风斩 | swordsman | 44 | `44.png` | 洋红多道交叉斩痕/回旋刀光，贴合以自身为中心的群体斩击 |
| ground_smash 震地猛击 | knight | 23 | `23.png` | 金色爆发冲击波/震地气浪，贴合范围震击 |
| earth_cleave 裂地斩 | berserker | 13 | `13.png` | 橙金斜向斩波，贴合高伤扇形劈斩 |
| throat_cut 封喉 | assassin | 45 | `45.png` | 蓝色能量锁束与人体剪影，贴合封喉沉默 |
| spear_sweep 横扫千军 | lancer | 19 | `19.png` | 红色多方向散射枪影，贴合横扫群体并击退 |
| brave_heart 勇气觉醒 | recruitKnight | 29 | `29.png` | 金色环形能量球，表达勇气/力量觉醒 |
| stagger_blow 震慑 | soldier | 20 | `20.png` | 红白钩形重击弧光，贴合震慑眩晕 |
| wing_sweep 羽翼横扫 | pegasusKnight | 24 | `24.png` | 青色羽翼状横扫，贴合天马羽翼两排横扫 |
| thunderclap 雷霆震荡 | mage | 27 | `27.png` | 蓝色枝状雷电，贴合雷霆震荡眩晕 |
| healing_bloom 生命绽放 | priest | 08 | `08.png` | 绿色旋转花/生命光团，贴合生命绽放再生 |
| holy_judgment 神圣裁决 | bishop | 34 | `34.png` | 蓝白圣剑光束，贴合神圣裁决十字五格 |

### 职业清单与已学技能数

两批及 3 项旧技能补配后，各职业可学技能如下（共 46 条职业授予）：

| 职业 | 技能数 | 技能 ID |
| --- | --- | --- |
| archer 猎手 | 2 | piercing_arrow、venom_arrow |
| swordsman 剑士 | 4 | smite、power_surge、cross_slash、whirlwind_slash |
| knight 重骑士 | 4 | smite、guard、shield_bash、ground_smash |
| berserker 狂战士 | 4 | smite、power_surge、blood_cleave、earth_cleave |
| assassin 影刺客 | 3 | smite、venom_blade、throat_cut |
| lancer 枪骑兵 | 3 | smite、piercing_thrust、spear_sweep |
| recruitKnight 见习骑士 | 3 | smite、driving_blow、brave_heart |
| soldier 士兵 | 4 | smite、guard、armor_break、stagger_blow |
| pegasusKnight 天马骑士 | 3 | smite、diving_strike、wing_sweep |
| mage 魔导师 | 6 | fireball、heal、blizzard、weaken、flame_meteor、thunderclap |
| priest 牧师 | 4 | heal、haste、mass_heal、healing_bloom |
| bishop 主教 | 6 | fireball、heal、blizzard、weaken、soul_drain、holy_judgment |

### 文案与图标修正说明

- `piercing_arrow` 与 `armor_break` 的描述已从“持续 3 回合”改为“持续 3 阶段”。普通属性增减（`onHit.status` 的 def）每次阵营阶段开始递减，按阶段计时，不按一个完整个体回合；不改数值、turns 字段或其他技能文案。
- `ground_smash` 描述按计划使用“持续 3 阶段”（`onHit.status` def −2、turns 3），同样按普通属性阶段语义表述；B 的 buff 技能 `brave_heart` 仍是 `buffTurns=3` 的回合语义（文案“3 回合”），不改数值。
- `shield_bash` 的 iconId `36` 保留，但其选图理由是红色钝器重击，不是盾牌；早期“红色盾形”的说法不准确，已在上表纠正。
- `check` 与测试覆盖三处“3 阶段”描述（`piercing_arrow`、`armor_break`、`ground_smash`）及图标唯一性。

## 版本与证据

| 项 | 值 |
| --- | --- |
| 素材库版本 | `version: 1`，当前 `updated_ms: 1797290071564`（FX 绑定后）；B 批落库时历史值 `updated_ms: 1797268192536` |
| 素材库规模 | 当前 441 素材（基线 394 → A 406 → B 418（无 FX历史）；绑定 23 个新 effect 后 A 429 → B 441，29 effect）；正式技能 32，演示技能 6；正式技能均带职业归属，演示技能保持不变 |
| `library.json` sha256 | 当前 `ad089a67dc44087811e057f04742f45687211fa06413e4a008b6fd3613b6b5b8`（FX 绑定后）；B 落库无 FX 历史值为 `938a92e744ee6cdf9a8faa81de9069dd10ce2a485ef08b6db5ba182dca31e78e`（A 批后为 `eeaae3ec6885fab3d008612426af8abc74785b1ba16ada869d8e0582cfb559f4`） |
| catalog 状态 | `nextVersion: 16`，`recommendedVersion: "15"`；sha256 `53c2e6efa6dc81a9313406fd4695fef605b53131405e7ad5266b9c992ac84f8b` |
| releases | 最新 release 仍为 15；本轮未写入 |
| live manifest | sha256 `b5d2f086b362379207442f7ac33caf35fd66003dbdd11e81b1afbe0823682979`（B 落库前既有文件）；live `campaign/content.json` blob sha256 `9f71967348082223b2795f51300bffb885c16bca8e9b10970f9412ef8affd2f7`（旧版本快照） |

已执行过的验证结果（临时脚本/日志仅本地留存于 `.tmp/skill-expansion/`，不提交；其余可由上述命令与测试重跑）：

- A 批导入：新增 12 × HTTP 201 + 更新 3 × HTTP 200；重复执行 15 条全部 `skip`，净增 0，仍为 406 / 20 / 6。
- B 批导入：新增 12 × HTTP 201；406 / 20 / 6 → **418 / 32 / 6**，`updated_ms: 1797268192536`；重复执行 `apply --stage b --apply` 12 条全部 `skip`、`applied: []`、净增 0；再执行 `apply --stage a --apply` 15 条全部 `skip`、净增 0；两次后 `library.json` sha256 全程保持 `938a92e7…`。B 导入前后 releases 目录摘要未变化。
- B 批临时发布回读：仅在隔离临时目录/端口建临时项目，写入 12 个 B 技能→建地图/关卡→发布 `version 1`（HTTP 201）→下载 zip，`campaign/content.json` 含 12 个 B 技能、`defaultSkill = venom_arrow`（`contentSha256 = a66f9c7d79af2238b94f2f7ffaa7c4673941948e25771cf2c4a6f4a7ba7e31d7`，zip sha256 `9abb565648d0b7df0332b2b229de3fb39daa330659b7104a850cdc33bff5302d`）。Godot headless `SkillData.set_context` 读回通过（退出码 0）：完整 `b.json` 32 技能加载无缺失/错误，12 职业默认授予与新建单位技能一致（archer 2、swordsman 4、knight 4、mage 6、berserker 4、assassin 3、lancer 3、priest 4、recruitKnight 3、soldier 4、pegasusKnight 3、bishop 6）；发布态 12 技能读回中 `whirlwind_slash` 为 `range [0,0]`、`diamond`、`areaRadius 1`、`aoe_enemy`，`ground_smash` 描述含“3 阶段”。未在真实项目产生发布。
- 跨端原地范围前置确认：`game-archive/shared/battle_skill.test.mjs` 5/5 通过；Godot `project_content_context_contract.gd` 通过（94 checks，含原地菱形校验夹具；headless 运行带 `--log-file`）。
- 当前回归测试 **8 项全过**；覆盖真实库 B-complete 检查与 B 完整数值/职业授予数/原地 0–0、A/基线模拟表投影不变、A-only 目标库的 `b` 缺失与 B 按 ID 增量、冲突拒写、临时项目集成导入（A→B）幂等、安全回退与恢复（含双批同时回退后按批恢复），以及隔离临时项目上的 CLI 级测试（`retire` 前保存唯一 `sourceCopy`、同路径回退态作为恢复源报错、`--library` 指向源副本恢复 A/B 并重复执行净增 0、`tables` 输出不含整张表），并断言隔离项目不写真实库与真实发布；另含 441 带 FX 兼容测试（无 FX 历史派生 441→418、缺 effect/悬空引用/参数不符/缺旧 effect 检查报错、无 FX 目标拒写带 FX 源、441 隔离临时项目 A→429→B→441 幂等、回退保留 `effectId`/`effectParams` 后恢复）。
- 带 FX 兼容实测（2026-12-15）：真实 441 库 `check` 通过（`assets:441, formal:32, demo:6, effects:29, fxEffects:23, problems:[]`，sha `ad089a67…`）；用 `deriveNoFxLibrary` 派生的 418 历史夹具 `check --library` 通过（`assets:418, formal:32, demo:6, effects:6, fxEffects:0`）；真实库 sha 运行前后不变。`node --test game-archive/tools/battle-skill-expansion.test.mjs game-archive/tools/pixelfx-skill-import.test.mjs` 共 18 项（8 + 10）全过。

## 安全回退（保留存档中的技能 ID）

不要删除已落库技能：存档与显式内容快照可能引用这些 `skillId`。安全回退使用：

```bash
# 只回退 B 批（12 个新技能清职业归属；A 不受影响）
# 显式传完整最终态源库；工具回退前先另存唯一新路径的完整源副本，并输出 sourceCopy
node game-archive/tools/battle-skill-expansion.mjs retire --stage b --apply \
  --library game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json \
  --backup-dir .tmp/skill-expansion/source-copies \
  --database game-archive/game_data/projects.json \
  --assets-root game-archive/game_data/assets

# 只回退 A 批（12 个新技能 + 3 个旧技能清职业归属；B 不受影响）
node game-archive/tools/battle-skill-expansion.mjs retire --stage a --apply \
  --library game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json \
  --backup-dir .tmp/skill-expansion/source-copies \
  --database game-archive/game_data/projects.json \
  --assets-root game-archive/game_data/assets
```

- 回退只清空对应批次新技能与（A 批的）3 个旧技能的职业归属（`professionIds: []`、`tags: ["未分配职业"]`），保留 `id`、`skillId`、`iconId`、数值、条件、描述与绑定后的 `effectId`/`effectParams`；无 FX 历史库回退后仍为 418 素材 / 32 正式 / 6 演示，当前带 FX 库回退后仍为 441 素材（29 effect）/ 32 正式 / 6 演示，存档引用的 ID 仍可加载，只是不再自动授予给新单位。
- B 回退 12 条（全部 `retire`、HTTP 200），不删除素材；A 不受影响。A 回退 15 条（12 `retire` + 3 `restore-old`），不删除素材；B 不受影响。
- 其他内容被改动时同样整批拒写（`aborted:true`），不会覆盖并行修改。
- 回退前工具输出的 `sourceCopy` 是完整最终态源副本，路径唯一（如 `.tmp/skill-expansion/source-copies/library.final.b.<时间>-<uuid>.json`）；请保存该路径。
- 回退后恢复：必须显式传 `--library` 指向该完整源副本（恢复命令示例见下），不能用已回退的目标库路径；若误把回退态源库传给 `--library`，工具会明确报错并退出 1（不会把“全部 skip”当成恢复成功）。

```bash
# 恢复 B 批：--library 指向 retire 输出的 sourceCopy，而不是已回退的 library.json
node game-archive/tools/battle-skill-expansion.mjs apply --stage b --apply \
  --library .tmp/skill-expansion/source-copies/<sourceCopy>.json \
  --database game-archive/game_data/projects.json \
  --assets-root game-archive/game_data/assets

# 恢复 A 批同理（使用 A 回退时输出的 sourceCopy）
node game-archive/tools/battle-skill-expansion.mjs apply --stage a --apply \
  --library .tmp/skill-expansion/source-copies/<sourceCopy>.json \
  --database game-archive/game_data/projects.json \
  --assets-root game-archive/game_data/assets
```

- 从源副本恢复只允许把本工具产生的回退态恢复为最终态（B 为 12 条 update，A 为 15 条 update），再次执行则为 0 写入；若两批均已回退，可按 `--stage a`、再 `--stage b`（或反向）恢复，另一批仍处回退态时不会误报全量检查，最后一批恢复后执行完整检查。
- 禁止使用删除技能并覆盖旧库文件的旧 `rollback-a.mjs` 脚本（仅本地 `.tmp`，已停用）。

## 未改动范围

- 真实发布、releases、catalog、live 未由本轮写入：最新 release 仍为 15，catalog `nextVersion 16 / recommendedVersion 15`，live 仍是旧版本快照。
- 3 个旧技能（`power_surge` / `guard` / `weaken`）的原有 `desc`、“持续3回合”等历史文案未在本轮修改；只改了 `professionIds` 与 `tags`。
- 未新增图标文件；全部复用 01–53 既有图标。
