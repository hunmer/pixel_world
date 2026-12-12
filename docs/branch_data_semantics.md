# 分支数据语义说明（choices / next_scene / effects / effect / ending_id）

日期 2026-12-13 · 依据 [release_checklist_2026-12-12.md](release_checklist_2026-12-12.md) 07 · 数据源 [story/captions](../story/captions/) 21 章 JSON（2026-12-13 实测提取）

## 1. 现状盘点（数据侧，2026-12-13 实测）

分支数据只出现在 6 章：**ch07、ch10、ch11、ch13B、ch15A、ch15B**。运行时侧现状：`dialogue_demo.gd` / `SrpgDialogueView` **尚未实现 choices 处理**（全 scripts 无 `next_scene`/`choices` 引用），属绿地实现——本说明即为实现规格。

| 字段 | 出现位置 | 实测形态 |
| --- | --- | --- |
| `choices` | 场景级数组（6 章） | 每项 `{id, label, next_scene?, effects?, effect?, ending_id?}` |
| `next_scene` | choice 级字符串 | ch07/ch10/ch11/ch15B：章内分支场景跳转；**ch15B 特例直跳 ch16 结局场景** |
| `effects`（对象） | choice 级（ch10/ch11）与**场景级**（ch07 分支场景） | 结构化后果，见 §3 字段族 |
| `effect`（字符串） | choice 级（ch13B/ch15B） | 扁平 `k=v; k2=v2` 语法：`priest_flag=confessed; morale_stabilized=true`、`ending=ending_1_broken_vein` |
| `ending_id` | choice 级（仅 ch15A 3 项） | 现为 `ending_1_broken_vein` / `ending_2_glimmer_price` / `ending_4_lonely_king`（2026-12-13 修复前前两项为 `ending_1_oath_of_severing` / `ending_2_price_of_glimmer`） |

关键事实：

- ch07 的 effects 挂在**分支场景**上（`ch07_branch_execute`：`chapter10_extra_reinforcements=true`；`ch07_branch_spare`：`has_imperial_intel=true`）——**选择后果跨章生效到 ch10 战斗**。
- ch11 的 choice effects 含 `next_chapter: "ch12a"/"ch12b"`——**章间推进的唯一非线性出口**，其余章节推进一律线性（见 [chapter_registry.md](chapter_registry.md)）。
- 全部 `next_scene` 目标均已解析存在（02 校验）。
- **缺口已修复（2026-12-13，方案 A）**：ch15A 三个 `ending_id` 已直接改为 ch16 场景 ID（`ending_1_broken_vein` / `ending_2_glimmer_price` / `ending_4_lonely_king`），story/captions 与 game-archive 副本同步修改、仍逐字节一致。

## 2. 统一语义

1. **choices（必选停点）**：含 `choices` 的场景播完台词后，玩家必须选中一项才能继续。**快进/跳过必须停在此处**（07 要求）；未选择过的场景不可标记为已读。二周目对已选过的章，按存档记录自动走，不再询问。
2. **next_scene（本层跳转）**：选择（或场景）之后的下一个场景 ID。解析范围=本章 `scenes[].id` ∪ 尾章 ch16 结局场景。**不承担章间推进**。
3. **章间推进**：默认线性（ch00→…→ch11，各线 12x→…→15x→ch16，见登记表）；**唯一分支出口是 ch11 choice effects 的 `next_chapter`**。终章后进 ch16 由 15A/15B 的终局选择触发（§5）。
4. **effects（对象，结构化后果）**：两个生效时机——**choice 级**：确认选择时立即生效；**场景级**：该场景开始播放时生效（用于分支汇入场景的后果落地）。字段族：
   - `flag: string` —— 一次性剧情旗标（幂等布尔）
   - `morale_changes: {speaker: ±n}` —— 好感/士气增量，**只允许应用一次**
   - `ruthlessness: n` 等裸数值 —— 数值通道
   - `cangji_intel` / `has_imperial_intel` / `imperial_friend_bond` —— 情报与关系通道
   - `route` / `hegemon` / `next_chapter` —— 路线决定（ch11）
   - `chapter10_extra_reinforcements: bool` —— **跨章战斗增援**（战斗侧需消费）
5. **effect（字符串）**：扁平旗标语法，是 effects 对象的低配子集。**统一处理：解析为同一键值结构**（`ending=ending_1_broken_vein` → `{ending: "ending_1_broken_vein"}`），运行时只实现一个后果通道。
6. **ending_id（终局指向）**：与 ch15B 的 `next_scene`+`effect ending=` 是同一件事的三种写法。**单一权威：ch16 的 4 个场景 ID**（`ending_1_broken_vein` / `ending_2_glimmer_price` / `ending_3_fractured_pact` / `ending_4_lonely_king`）。

## 3. 存档语义（写入 / 重现 / 幂等）

- **写入时机**：选择确认时立即落盘（选择=剧情 checkpoint）；场景级 effects 在该场景开始播放时落盘。存档键建议：`story.choices.{chapter_id}.{choice_id}` = `{scene, next_scene, ending, effects_kv}`，外加派生键 `story.flags.*` / `story.route` / `story.ending`。
- **重现**：读档后对话从「最后 checkpoint 场景」恢复。**选前档**：读档必须再次停在选项处且效果未生效；**选后档**：读档直接进入记录的 `next_scene`/结局，结果一致。
- **幂等（不叠加）**：同一 `choice_id`（或场景）重复应用：`flag`/布尔保持真值；`morale_changes` 与数值增量**仅首次应用**；重复加载同一场景不得重复发 effects。重复结算判定以存档中 `story.choices.*` 是否已含该 choice_id 为准。

## 4. 快进行为（07 验收项）

跳过已读场景，直到遇到**未选择过的含 choices 场景**必须停；ch13B 的战中选择（无 next_scene）同样停点，选择后留在战斗内（effect 旗标写入存档）。

## 5. 已知缺口与修复方案

| # | 缺口 | 方案（推荐 A） | 归属 |
| --- | --- | --- | --- |
| 1 | ch15A 两个 ending_id 与 ch16 不一致 | ✅ 已修复（2026-12-13，方案 A）：三个 `ending_id` 直接改为 ch16 场景 ID，两份副本同步（B 方案未采用，无旧存档依赖旧 ID） | ✅ 08 |
| 2 | ch15A（ending_id）与 ch15B（next_scene+effect）终局表达不一致 | 统一为「ch16 场景 ID 权威」后，两侧仅是写法差异，运行时按 §2.5/§2.6 解释即可，不改数据 | 运行时实现 |
| 3 | ch13B `effect` 字符串解析 | 按统一解析器（§2.5）处理 | 运行时实现 |
| 4 | ch07 场景级 effects 的 `chapter10_extra_reinforcements` 需战斗侧消费 | ch10 关卡设计时读取该旗标决定增援差异，测试用例登记到 15（卡死排查）与 16（经济） | 样章阶段 |
| 5 | 运行时未实现 choices/存档/快进语义 | 按 §2–§4 实现（dialogue 层 + 存档层），验收用 §6 清单 | 样章阶段 |

## 6. 工程验收清单（留待样章阶段执行）

- [ ] ch07 处决/宽恕：选前、选后各存档 → 读档重现；重复加载 morale 不叠加；execute 线 ch10 出现额外增援
- [ ] ch10 放行/截击：同上；`imperial_friend_bond` 影响 ch11 前情台词（如剧本引用）
- [ ] ch11 路线：选择写 `route`+`next_chapter`，读档不串线（12A/12B 各自推进）
- [ ] ch13B 战中选择：effect 旗标入档，战后 `priest_flag` 可被后续章读取
- [ ] ch15A/ch15B 全部 7 项终局选择进 ch16 对应场景（配合 08 的终局路径表）
- [ ] 快进停在全部必选场景；已选章二周目自动通过
