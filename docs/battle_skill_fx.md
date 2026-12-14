# 正式技能 PixelFX 绑定

本文件记录 `game-archive/tools/pixelfx-skill-import.mjs` 的契约、命令与隔离验证证据。它把已烘焙的 23 个带音轨的 PixelFX 特效**在缺失时先创建为 `effect` 素材**，再绑定到 24 个正式技能（A 批 12 + B 批 12）的顶层 `effectId` / `effectParams`，可从未绑定原库一步完成。不新增技能、不改演示素材、不产生发布。

## 技能音轨

2026-12-15 通过 LibTV CLI 在画布 `8f05da05e6c942508e62ce7b4fd35806` 使用 Seed Audio 1.0 的 `soundEffect` 模式生成 23 条音源。节点名为 `PixelFX24·<slug>`。裁去前导静音、调整电平并淡出后，成品保存在 `game-archive/tools/pixelfx-audio/<slug>.wav`（24 kHz、单声道、16 位 PCM）。重烘焙直接读取成品，无需再次生成。

每套图集的 `audio.frame` 对齐首个事件，尾音需在图集结束前播完。十字连斩在 30 fps 下对应第 2、5 帧，第二击已混入同一音轨，间隔 100 ms。两项突刺共用 `fx_thrust` 的音轨。旧无声版本与带音轨版本载荷不同，导入器仍会拒绝覆盖。当前项目素材库已通过素材服务更新。

## 范围与约束

- 契约来源：`plans/2026-12-15-battle-skill-expansion.md` §6 与团队记忆 `fx/contract`。
- 输入：烘焙目录（默认 `.tmp/skill-fx/`）中的 23 个 `<effectId>.json`，每个是标准 `effect` 素材描述符。
- 输出：缺失时创建 23 个 `effect` 素材（`kind: "effect"`，保留其原有 ID，不生成 demo），再更新 24 个既有正式技能的 `effectId` 与 `effectParams` 两个字段；其余所有素材（含 8 个基线正式技能、6 个演示技能、6 个旧特效等）逐项比对不得改动。
- 目标库已存在部分或全部对应 `effect` 时：载荷/来源/事件类型与夹具一致的 `effect` 跳过；已有内容不一致的 `effect` 或引用它的技能记为冲突，整批拒写。不修改已有 6 个旧特效（例如 `fx_shield_block` 仍保持 `status` 事件时间轴）。
- 不创建发布版本，不写 live、推荐版本或快照；内部启动的素材服务使用随机本地端口与显式传入的 `--database` / `--assets-root`，`releasesRoot` 缺省为临时目录。
- 2026-12-15 已按 Lead 授权任务对真实库执行 `--apply`：真实库由 418（32 正式 / 6 演示 / 6 effect）变为 441（32 正式 / 6 演示 / 29 effect），24 个正式技能完成绑定；真实发布、live、推荐版本与快照未改动，详见下文「真实库验收状态」。

## 绑定清单（24 技能 → 23 特效）

`A` = A 批，`B` = B 批。`卡点事件` 是该技能在战斗结算中触发飘字的 PixelFX event 类型，必须与烘焙载荷中的事件一致。

| 批次 | 技能 | 职业 | 烘焙来源 `source` | `effectId` | 卡点事件 | `effectParams` |
|---|---|---|---|---|---|---|
| A | `piercing_arrow` 穿甲箭 | archer | impacts/crit-hit | `fx_crit_hit` | damage | boardScale 0.85, particleDensity 8 |
| A | `cross_slash` 十字连斩 | swordsman | melee/double-slash | `fx_double_slash` | damage | boardScale 0.95, particleDensity 12, color #ffd6c2 |
| A | `shield_bash` 盾击 | knight | impacts/shield-block | `fx_shield_bash` | damage | boardScale 0.9, particleDensity 10, color #ffd9a0 |
| A | `blood_cleave` 嗜血斩 | berserker | melee/scythe-reap | `fx_scythe_reap` | damage | color #c83246, particleDensity 16 |
| A | `venom_blade` 毒刃 | assassin | melee/dagger-flurry | `fx_dagger_flurry` | damage | color #5fd35a, particleDensity 10 |
| A | `piercing_thrust` 贯穿突刺 | lancer | melee/thrust | `fx_thrust` | damage | color #8fd4ff, boardScale 1.0, particleDensity 10 |
| A | `driving_blow` 奋力一击 | recruitKnight | impacts/blunt-hit | `fx_blunt_hit` | damage | color #ffd27a, boardScale 1.05, particleDensity 14 |
| A | `armor_break` 破甲突刺 | soldier | melee/thrust | `fx_thrust` | damage | color #ffb347, boardScale 0.9, particleDensity 12 |
| A | `diving_strike` 俯冲突击 | pegasusKnight | impacts/heavy-landing | `fx_heavy_landing` | damage | color #9ff0e8, boardScale 1.0, particleDensity 12 |
| A | `flame_meteor` 烈焰陨石 | mage | fire/meteor | `fx_meteor` | damage | color #ff8a3d, boardScale 1.25, particleDensity 24 |
| A | `mass_heal` 群体治愈 | priest | holy/heal-aoe | `fx_heal_aoe` | heal | color #8dffb8, boardScale 1.15, particleDensity 18 |
| A | `soul_drain` 灵魂汲取 | bishop | shadow/life-steal | `fx_life_steal` | damage | color #b46cff, boardScale 0.95, particleDensity 16 |
| B | `venom_arrow` 剧毒箭 | archer | nature/acid-splash | `fx_acid_splash` | damage | color #66d95c, boardScale 0.85, particleDensity 10 |
| B | `whirlwind_slash` 旋风斩 | swordsman | melee/spin-slash | `fx_spin_slash` | damage | boardScale 1.05, particleDensity 14 |
| B | `ground_smash` 震地猛击 | knight | impacts/ground-slam | `fx_ground_slam` | damage | color #ffc766, boardScale 1.2, particleDensity 20 |
| B | `earth_cleave` 裂地斩 | berserker | melee/heavy-cleave | `fx_heavy_cleave` | damage | color #e0a458, boardScale 1.05, particleDensity 14 |
| B | `throat_cut` 封喉 | assassin | shadow/shadowstep-execution | `fx_shadowstep_execution` | damage | color #a66bff, boardScale 0.85, particleDensity 8 |
| B | `spear_sweep` 横扫千军 | lancer | melee/spear-sweep | `fx_spear_sweep` | damage | boardScale 1.0, particleDensity 12 |
| B | `brave_heart` 勇气觉醒 | recruitKnight | arcane/aura-burst | `fx_aura_burst` | status | color #ffd870, boardScale 0.9, particleDensity 10 |
| B | `stagger_blow` 震慑 | soldier | impacts/hit-spark | `fx_hit_spark` | damage | color #ffe39a, boardScale 0.85, particleDensity 8 |
| B | `wing_sweep` 羽翼横扫 | pegasusKnight | holy/feather-burst | `fx_feather_burst` | damage | color #d8f3ff, boardScale 1.0, particleDensity 12 |
| B | `thunderclap` 雷霆震荡 | mage | lightning/thunderclap | `fx_thunderclap` | damage | color #9ee7ff, boardScale 1.1, particleDensity 18 |
| B | `healing_bloom` 生命绽放 | priest | nature/healing-bloom | `fx_healing_bloom` | heal | color #9dffb0, boardScale 0.9, particleDensity 12 |
| B | `holy_judgment` 神圣裁决 | bishop | holy/grand-cross | `fx_grand_cross` | damage | color #ffe082, boardScale 1.15, particleDensity 18 |

2026-12-15 真实库落库后，下表 24 项的卡点事件与真实绑定均已逐项核对通过（24/24 完整绑定；23 个新 effect 的事件类型均与清单一致）。

### 两处特别约定

- `shield_bash` 的烘焙来源是 `impacts/shield-block`，可推导 ID 为 `fx_shield_block`；但该 ID 已被旧特效占用且事件时间轴为 `status`，会与盾击的 `damage` 卡点冲突。因此新 ID 固定为 `fx_shield_bash`，不复用旧特效。
- `piercing_thrust` 与 `armor_break` 共享烘焙来源 `melee/thrust`，共用 `fx_thrust` 一个 `effect` 素材；两者通过各自的 `effectParams`（颜色、缩放、粒子密度）区分，载荷只存一份，绑定后两个技能都指向 `fx_thrust`。

## 校验与冲突规则

### 烘焙夹具

`loadFxFixtures` / 计划阶段对每个 `<effectId>.json` 校验：

1. 文件存在且为合法 JSON；`kind === "effect"`、`id === effectId`。
2. `validateAssetDescriptor`（`game-archive/server/assets.mjs`）通过；必须含完整 `effect` 载荷与动画图集。
3. `effect.source` 等于上表来源。
4. `effect.events` 非空，且每个事件的 `type` 都等于该绑定要求的卡点事件类型。
5. 若目标库中对应 `effect` 已存在：必须校验通过、有非空 `pngBase64`、来源和事件类型一致，且 `effect` 载荷与烘焙夹具逐字段相等；相等则跳过，不等则为冲突。若目标库中对应 `effect` 缺失：计划 `create`，由素材服务保存接口创建（不修改其他素材）。

### effect 创建规则

- 23 个 `effect` 与 24 个技能在同一份计划中完成**全量预检**，任何一个 `effect` 或技能存在冲突时 `aborted=true`，一个 effect 也不创建、一个技能也不更新，不生成备份。
- `effect` 的创建请求走素材服务正常保存接口（PUT `/api/v1/projects/:projectId/assets/:assetId`，期望 `201`）；技能更新期望 `200`。
- `effect` 的 ID 固定为烘焙清单中的 `effectId`：`shield_bash` 使用新 ID `fx_shield_bash`，不复用旧 `fx_shield_block`；`piercing_thrust` 与 `armor_break` 共用唯一一份 `fx_thrust`，两者靠 `effectParams` 区分。

### 目标技能

对 24 个技能逐个检查（在 effect 计划之后、同一批次全量预检）：

- 必须是 `kind === "skill"`、`skillId` 等于技能 ID 的正式技能；带 `demo` 标签拒绝。
- 未绑定过（无 `effectId` 且无 `effectParams`）→ `update`，写入清单中的两个字段。
- 已绑定且 `effectId`、`effectParams` 与清单完全一致 → `skip`（对应 effect 已存在且一致时同样 `skip`）。
- 已有其他 `effectId`、有 `effectParams` 无 `effectId`、有 `effectId` 无参数、参数不一致、技能缺失、特效载荷/来源/事件不符 → `conflict`。
- 任何一条冲突都会使 `aborted=true`：**整批拒写**，不生成备份，CLI 退出码 1。

### 写入后回读

`--apply` 写入后重新 GET 素材库并核对：

- `assets` / `effects` 数量等于写入前数量 + 本批创建的 `effect` 数；`formal` / `demo` 数量与写入前相同；
- 新建的每个 `effect` 回读后与烘焙夹具 canonical 相等；原有 `effect` 与所有未在计划中的素材逐项 canonical 相等；
- 24 个技能全部完整绑定；
- 演示技能的 canonical 排序前后一致；
- 不出现未预期新素材。

## 命令

在仓库根目录执行。默认是只读 dry-run，只有显式 `--apply` 才通过素材服务 PUT。

```bash
# 查看用法
node game-archive/tools/pixelfx-skill-import.mjs --help

# 1) 预演（默认也是 dry-run；--dry-run 显式写法）
node game-archive/tools/pixelfx-skill-import.mjs --dry-run \
  --fx-dir .tmp/skill-fx \
  --project-id 2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a \
  --database game-archive/game_data/projects.json \
  --assets-root game-archive/game_data/assets \
  --backup-dir .tmp/skill-fx/backups

# 2) 真实落库：缺失的 23 个 effect 先创建，再绑定 24 个技能（会写库，需等对应任务授权）
node game-archive/tools/pixelfx-skill-import.mjs --apply \
  --fx-dir .tmp/skill-fx \
  --project-id 2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a \
  --database game-archive/game_data/projects.json \
  --assets-root game-archive/game_data/assets \
  --backup-dir .tmp/skill-fx/backups

# 3) 重入验证：再执行一次 --apply，应 47 项 skip（23 effect + 24 技能）、applied=[]、backupPath=null
node game-archive/tools/pixelfx-skill-import.mjs --apply \
  --fx-dir .tmp/skill-fx --project-id 2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a \
  --database game-archive/game_data/projects.json --assets-root game-archive/game_data/assets \
  --backup-dir .tmp/skill-fx/backups

# 4) 自动化测试（只用临时目录 + 真实库的只读夹具投影，不写真实库/发布）
cd game-archive && node --test tools/pixelfx-skill-import.test.mjs
```

参数说明：

- `--dry-run`（默认）与 `--apply` 互斥，同时给出会报错退出。
- `--fx-dir` 默认 `.tmp/skill-fx`；`--backup-dir` 默认 `.tmp/skill-fx/backups`。
- `--project-id` 默认 `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a`；`--database` 默认 `game-archive/game_data/projects.json`；`--assets-root` 默认 `game-archive/game_data/assets`。
- 输出为 JSON 报告：`dryRun`、`aborted`、`conflicts`、`before`、`plan`、`applied`、`backupPath`、`backupSha256`、`after`、`verification`。
- `--apply` 且有创建或更新时，写入前把写入前的库备份为 `library.before-fx-binding.<timestamp>-<uuid>.json`（`--backup-dir`）；冲突或重入（无可写项）不写备份。

### 安全回退

绑定会创建 23 个新 `effect`（其 ID 为约定固定 ID）并更新 24 个技能的顶层两字段，旧项及所有既有素材 ID 原样保留。需要撤销时：

1. 保存报告里的 `backupPath` 文件（写入前库快照，含所有旧字段与旧 ID）。
2. 停止或隔离会写该库的素材服务/编辑器，确认没有并发保存。
3. 用备份覆盖目标库 `game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json`，重新启动服务。备份是写入前快照，会同时移除本批创建的 23 个 `effect` 并恢复 24 个技能原两字段。

回退会同时撤销备份之后的任何其他库改动，因此应在绑定后尽快验收；若备份之后已有其他改动，应仅用备份中 24 个技能的旧描述符逐个走保存接口回退，并确认本批新建的 23 个 effect 是否可安全移除，而不是整库覆盖。不要以"仅删除 `effectParams` 保留 `effectId`"或只清部分字段的方式手工回退。

## 测试覆盖与证据

`game-archive/tools/pixelfx-skill-import.test.mjs` 共 10 个测试，本地运行结果 **10 pass / 0 fail**（约 12 秒，Node 22）：

1. 映射自检：24 技能、23 个唯一 effect、来源推导、前缀、旧特效不重名、参数合法、盾击例外、21 damage + 2 heal + 1 status、演示免疫。
2. 夹具校验：缺失目录/文件、来源不符、卡点类型不符、事件为空均报错。
3. 计划冲突与夹具校验：已有其他 effectId、参数不一致、缺技能/缺素材/来源不符/卡点不符/载荷不符整批拒写；共享 `fx_thrust` 同时报出两个技能；缺失/来源不符/卡点类型不符/事件为空都拒绝。
4. 隔离集成（临时 `createApp` 项目，441 素材夹具 = 真实库 418 投影 + 23 fixture effect）：dry-run 不改文件不建备份；apply 仅更新 24 个技能并备份；备份 canonical 等于写入前；旧素材与演示 canonical 不变；重复 apply 47 项 skip、净增 0、文件字节不变、无备份。
5. 隔离冲突：目标技能已绑其他特效时 apply 拒写、不建备份、库文件字节不变。
6. **从 418 原库一步创建并绑定**：临时项目装入去掉 23 个 effect、清空 24 技能绑定的真实库投影（418 = 32 正式 / 6 演示 / 6 旧 effect）；apply 后 23 个 effect 全 `201`、24 个技能全 `200`，库变 441（32 正式 / 6 演示 / 29 effect / 24 绑定），备份等于原库；核对 `shield_bash`→`fx_shield_bash` 且旧 `fx_shield_block` 仍为 `status`、`piercing_thrust`+`armor_break` 共用唯一 `fx_thrust` 且参数有区分、`mass_heal`→`fx_heal_aoe` 含 `heal` 事件、旧 6 个 effect canonical 不变、6 个演示技能不变；重入 applied=0、skip=47、字节不变、无备份。
7. **部分 effect 已存在**：原库投影加 2 个已存在 fixture effect 后，只创建缺失的 21 个、已有 2 个保持原样，24 技能更新，结果 441。
8. **全量预检冲突**：技能 `cross_slash` 已被绑到其他 `effectId` 时，计划虽列出 23 个待建 effect，但 `aborted=true`、`applied=[]`、无备份，临时库文件字节不变仍 418，23 个新 effect 一个也没建、6 个旧 effect 不变。
9. CLI：默认 dry-run、显式 `--dry-run`、`--dry-run --apply` 互斥退出 1、`--apply` 从 418 写入 47 项与备份、重入 net 0（skip 47）、参数被篡改时冲突退出 1 且不改库；真实库 SHA-256 运行前后一致。
10. 兼容既有扩充工具：对绑定后的 441 库运行 `buildSimulationTables`，A/B 32 个正式技能的 `effectId`/`effectParams` 保留；`deriveBaselineLibrary`、`planImport`、`planRetire` 的 create/update/retire/restore-old/skip 语义保留绑定字段。派生基线不含新增 effect 时，旧扩充工具 `planImport`/`planRetire` 会对带 FX 源技能报“缺少特效/悬空引用”并整批拒写；目标库具备 23 effect 后，A 批增量 12 create（描述符带 binding 的 `effectId`/`effectParams`）可正常计划。

### 与技能扩充工具的兼容（2026-12-15）

- `game-archive/tools/battle-skill-expansion.mjs` 已适配带 FX 库：`check` 支持无 FX（406/418，6 effect）与绑定 23 effect（429/441，29 effect）；`summarizeLibrary` 增加 `effects`/`fxEffects`；`deriveNoFxLibrary` 可从 441 派生 418 历史夹具；带 FX 时校验旧 6 effect、技能 `effectId` 引用与 24 项绑定参数；`planImport`/`planRetire` 对目标缺失/非 effect/无图集的引用拒写。
- 测试：`game-archive/tools/battle-skill-expansion.test.mjs` **8 项** + `pixelfx-skill-import.test.mjs` **10 项**，`node --test` 共 **18 项全过**（约 25 秒，Node 22）。扩充测试覆盖 441 真实库 `check`、441→418 派生、缺 effect/悬空引用/参数不符/缺旧 effect 报错、无 FX 目标拒写、隔离临时项目 441 源 A→429→441 幂等、回退保留绑定后恢复。
- 只读 CLI 核对：真实 441 库 `battle-skill-expansion.mjs check` 通过（441/32/6/29/23）；`deriveNoFxLibrary` 派生的 418 夹具 `check --library` 通过（418/32/6/6/0）；运行前后真实库 SHA-256 仍为 `ad089a67dc44087811e057f04742f45687211fa06413e4a008b6fd3613b6b5b8`，未改真实库与发布。

真实 apply 前的库基线（隔离验证阶段）：`game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json` 为 418 素材、32 正式 + 6 演示 + 6 effect、version 1、updated_ms 1797268192536，SHA-256 `938a92e744ee6cdf9a8faa81de9069dd10ce2a485ef08b6db5ba182dca31e78e`；24 个目标技能均无 `effectId`（未绑定），未产生真实发布。真实 apply 后的状态见「真实库验收状态」。

### 隔离 CLI 端到端证据（418 真实库副本 + 实际 `.tmp/skill-fx`）

在临时目录复制真实 `projects.json` 与库文件（未触碰真实库与发布），以 `--fx-dir .tmp/skill-fx`、`--assets-root`/`--database`/`--releases-root`/`--backup-dir` 全部指向临时目录，连续执行两次 `--apply`：

- 第一次：418（32 正式 / 6 演示 / 6 effect / 0 绑定）→ 441（32 正式 / 6 演示 / 29 effect / 24 绑定）；`applied` 47 项（23 `create` 全 `201` + 24 `update` 全 `200`）；`verification.ok=true`；备份存在。备份 SHA-256 `b06ff43360156912633c2470242c3a2ae77bb2b8295027b82a42ffcc876d6e38`。
- 第二次：`applied=[]`、`skip=47`、`create=0`、`update=0`、`backupPath=null`，仍 441，`verification.ok=true`（净增 0）。
- 回读核对：`shield_bash`→`fx_shield_bash`（params `boardScale 0.9 / particleDensity 10 / color #ffd9a0`）；`piercing_thrust` 与 `armor_break` 均→`fx_thrust` 且全库仅 1 条 `fx_thrust`，参数区分（前者 `color #8fd4ff / boardScale 1.0 / particleDensity 10`，后者 `color #ffb347 / boardScale 0.9 / particleDensity 12`）；`mass_heal`→`fx_heal_aoe`（含 `heal`@14）；`oldSixUnchanged=true`、`fixturesMatch=23/23`、`demoUnchanged=true`。临时库 SHA-256 `2d94c96d044390a49ee46054209613705bcdc60114cef956f702ffb9c3ad2ffe`，真实库前后仍为 `938a92e7…31e78e`。完整报告见 `.tmp/skill-fx-e2e-report.json`（临时验证产物，未纳入提交）。

## 真实库验收状态（2026-12-15）

- 目标：`game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json`
- 导入前 SHA-256：`938a92e744ee6cdf9a8faa81de9069dd10ce2a485ef08b6db5ba182dca31e78e`（已确认）；418 素材（32 正式 / 6 演示 / 6 effect / 0 绑定）。
- 导入前 `--dry-run`：`aborted=false`、`conflicts=[]`、计划 23 个 effect create + 24 个技能 update，`verification.ok=true`。
- `--apply`：退出码 0；`applied=47`（23 create 全 201 + 24 update 全 200）；`verification.ok=true`、`problems=[]`；落库后 441 素材（32 正式 / 6 演示 / 29 effect / 24 绑定，24 完整）。
- 备份：`.tmp/skill-fx/backups/library.before-fx-binding.2026-12-14T23-14-25-809Z-421b8885-c190-495b-afeb-14129085ec29.json`，SHA-256 `b06ff43360156912633c2470242c3a2ae77bb2b8295027b82a42ffcc876d6e38`。
- 落库后库 SHA-256：`ad089a67dc44087811e057f04742f45687211fa06413e4a008b6fd3613b6b5b8`。
- 重入 `--dry-run`：47 项全部 `skip`、`applied=[]`、`backupPath=null`、`verification.ok=true`（净增 0）。
- 逐项核对：441 个描述符全部通过 `validateAssetDescriptor`；原 418 项中仅 24 个目标技能新增 `effectId`/`effectParams`（无其他字段变化、无丢失）；6 个演示技能不变；6 个旧 effect 不变；23 个新 effect 与 `.tmp/skill-fx/<effectId>.json` canonical 一致；24 个目标技能绑定值全部匹配；共享 `fx_thrust` 全库唯一且 `piercing_thrust`/`armor_break` 参数不同；`shield_bash`→`fx_shield_bash`，旧 `fx_shield_block` 仍为 `status`；`mass_heal`→`fx_heal_aoe`（`heal` 事件）。真实库经 `GET /api/v1/projects/<id>/assets` 实测返回 200、441 项。
- 顶层字段仅 `updated_ms` 随保存更新（`version: 1` 不变）；未生成发布、live、推荐版本或快照，未提交。
- 报告文件：`.tmp/skill-fx/import-dryrun-pre.json`、`.tmp/skill-fx/import-apply.json`、`.tmp/skill-fx/import-dryrun-post.json`（临时证据，不纳入提交）。
- 独立解码验收（2026-12-15）：以真实库直接运行 `SkillData.get_skill` + `PixelEffectLibrary.resolve_effect/build_atlas`，24 个正式技能 **24/24 通过**（464 项断言、0 失败）；23 个 effect 的帧数、fps、pivot、事件卡点与 `effectParams` 全部一致；图集透明背景像素与每帧四角透明校验通过。两次复跑逐项输出完全一致。临时断言与输出：`.tmp/skill-fx/verify_real_library.gd`、`.tmp/skill-fx/verify_real_library.run1.out`、`.tmp/skill-fx/verify_real_library.run2.out`。

## 23 款特效实际事件卡点与重烘焙（真实库）

事件帧为烘焙后图集的 0 基帧序号。`pivot` 为真实库实际值（目标脚点/选定格地面或按实际亮区校准，`thunderclap` 为环绕中心 `(144,124)`，`shadowstep_execution` 已裁掉前 11 帧暗影移动段）。23 个 effect 均无演员、带音轨。

| effectId | 烘焙来源 `source` | fps | 帧数 | 事件卡点（类型@帧） | pivot |
|---|---|---:|---:|---|---|
| `fx_crit_hit` | impacts/crit-hit | 30 | 28 | damage@0 | (84,106) |
| `fx_double_slash` | melee/double-slash | 30 | 25 | damage@2, damage@5 | (79,92) |
| `fx_shield_bash` | impacts/shield-block | 30 | 34 | damage@0 | (57,88) |
| `fx_scythe_reap` | melee/scythe-reap | 30 | 64 | damage@12 | (84,98) |
| `fx_dagger_flurry` | melee/dagger-flurry | 30 | 30 | damage@13 | (77,86) |
| `fx_thrust` | melee/thrust | 30 | 24 | damage@3 | (90,62) |
| `fx_blunt_hit` | impacts/blunt-hit | 30 | 28 | damage@0 | (64,72) |
| `fx_heavy_landing` | impacts/heavy-landing | 30 | 49 | damage@8 | (88,60) |
| `fx_meteor` | fire/meteor | 8 | 41 | damage@5 | (150,208) |
| `fx_heal_aoe` | holy/heal-aoe | 20 | 59 | heal@14 | (128,104) |
| `fx_life_steal` | shadow/life-steal | 24 | 54 | damage@1 | (140,92) |
| `fx_acid_splash` | nature/acid-splash | 30 | 85 | damage@9 | (92,100) |
| `fx_spin_slash` | melee/spin-slash | 30 | 25 | damage@6 | (104,84) |
| `fx_ground_slam` | impacts/ground-slam | 15 | 49 | damage@0 | (144,164) |
| `fx_heavy_cleave` | melee/heavy-cleave | 30 | 58 | damage@11 | (97,96) |
| `fx_shadowstep_execution` | shadow/shadowstep-execution | 30 | 56 | damage@4 | (134,96) |
| `fx_spear_sweep` | melee/spear-sweep | 30 | 46 | damage@4 | (126,70) |
| `fx_aura_burst` | arcane/aura-burst | 20 | 61 | status@34 | (72,226) |
| `fx_hit_spark` | impacts/hit-spark | 30 | 16 | damage@0 | (44,64) |
| `fx_feather_burst` | holy/feather-burst | 20 | 61 | damage@5 | (80,60) |
| `fx_thunderclap` | lightning/thunderclap | 20 | 39 | damage@3 | (144,124) |
| `fx_healing_bloom` | nature/healing-bloom | 24 | 80 | heal@23 | (62,108) |
| `fx_grand_cross` | holy/grand-cross | 15 | 49 | damage@10 | (120,156) |

### 重烘焙步骤

在仓库根目录执行（Node 22；PixelFX 源码默认取同级目录 `../game-asset-canvas/src/vendor/pixelfx-studio`，可用 `--fx-root` 指定）：

```bash
# 全量重烘焙 23 款技能特效（无演员、带音轨），输出到默认 .tmp/skill-fx
node game-archive/tools/pixelfx-bake.mjs --skills --out .tmp/skill-fx

# 只重烘焙单款（slug 为 fx_ 后的名称，例如 double_slash）
node game-archive/tools/pixelfx-bake.mjs --skills --out .tmp/skill-fx --only double_slash

# 不重渲染，只校验既有产物
node game-archive/tools/pixelfx-bake.mjs --skills --out .tmp/skill-fx --check-only
```

重烘焙后先核对 `manifest.json` 与 `--check-only` 通过，再用 `pixelfx-skill-import.mjs --dry-run --fx-dir .tmp/skill-fx` 预检；只有预检无冲突后，才在已授权的落库任务中执行 `--apply`（真实库落库命令与安全回退见上文）。若改动了事件帧或 fps，请同步更新上表与 `.tmp/skill-fx/verify_real_library.gd` 的期望值后重跑解码验收。

## 真实落库后事项

- 真实落库已完成；真实发布、live、推荐版本与快照仍未改动。不要再次无条件执行 `--apply`；如需回退使用上述备份并遵守「安全回退」，避免覆盖备份后的其他库改动。旧技能扩充工具的兼容适配见上文「与技能扩充工具的兼容」；真实库当前为 441 素材，`battle-skill-expansion.mjs check` 已按 441 通过。
