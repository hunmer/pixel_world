# 网页关卡编辑与测试场景迁移差距核对（task_mxcxnhdjygba2d）

对照 `plans/tactics-studio-execution-plan.md` §8 逐行核对，区分：已有入口（文件位置）/ 可运行替代流程 / 尚未替代 / 测试状态。
基线：2026-12-07 15:15，Node 全套 300 tests 296 pass（4 fail 为本机沙箱 spawn EPERM：server/maps 入口 1 + seam_godot 3；接缝在非沙箱环境已通过，见计划文档「289 项通过，含三个真实 Godot 接缝」）。

## 1. MapEditor.tscn / Isometric3DTest.tscn — 基本无缺口

| 项 | 状态 |
| --- | --- |
| 地图 CRUD / 导入导出（P1） | ✅ `src/features/maps/MapWorkspace.tsx` + `shared/battlefield.mjs`；`shared/battlefield.test.mjs` 覆盖导入导出往返 |
| 等距画布 / 拾取 / 旋转（P3） | ✅ `src/features/maps/MapIsoGridView.tsx` + `src/features/maps/isoProjection.mjs`（四视角投影/遮挡排序/拾取）；`isoProjection.test.mjs` 13 项 |
| 高度 / 显式 block_layout（P3） | ✅ MapWorkspace height-raise/lower 工具 + `ensureBlockLayout`/`setBlockHeight`；`block_layout.test.mjs` 11 项 |
| 区域操作 / 预设 / 撤销（P3） | ✅ `RegionPanel.tsx` + `regionOps.mjs` + `presetStore.mjs`（19+6 项测试） |
| 素材引用摆放（P3） | ✅ `AssetBrushPanel.tsx` + `shared/battlefield.mjs` placeProp/placeBuilding/attachUnitAsset/setTileOverride；`battlefield_assets.test.mjs` 12 项 |
| AI 批次（P5） | ✅ `BatchPanel.tsx` + `shared/aiBatch.mjs` + `cli/batch-cli.mjs`（17+10 项） |
| 尚未替代 | 仅编辑器「格点调试」微功能（悬停读出坐标/层数）——建议按需补 tooltip，非阻塞 |
| Godot 验收 | B2 加载/相机/层高遮挡：`test/seam_godot.test.mjs`（HTTP 导出 / 发布离线加载 / 战役两关） |

## 2. CharacterSelectTest.tscn / CharacterSheetMatrixTest.tscn — 创作侧完成

| 项 | 状态 |
| --- | --- |
| 角色素材建档 / 上传 / 帧格 | ✅ `src/features/assets/AssetWorkspace.tsx` + `AssetEditor.tsx` + `useAssets.ts` |
| 动作矩阵（idle/run/attack/hurt/downed 帧序+fps） | ✅ `AssetEditor.tsx`「动作帧」块 + `descriptor.mjs`（validateAnimationActions 严格 / normalizeAnimationActions=Godot `_normalize_actions` 镜像，双端一致性测试）；`descriptor.test.mjs` 30 项 |
| 动作播放预览 | ✅ `AssetPreview.tsx` CharacterPreview（fps 循环 + 总览高亮跟随） |
| Godot 保留的功能 | 标题页仍可打开正式角色图鉴 `CharacterCompendium.tscn`，动作矩阵测试场景已移除。 |

## 3. CharacterMovementTest.tscn — ❌ 最大缺口：移动范围 / 路径预览

- 已有入口：**无**。MapWorkspace 只有摆放与选中高亮，没有任何移动范围/寻路预览。
- 尚需实现（建议 `src/features/maps/` 内新增纯函数 + 画布 overlay）：
  - `movementRange.mjs`：镜像 Godot 移动规则（MOV/AP、地形通行与消耗、阻挡），输出可达格集合与路径；
  - MapWorkspace 选中单位后渲染范围 overlay（俯视 + 等距两画布）；
  - 数值来源：`data/professions.json`（Godot 侧权威）+ 地形表（`shared/battlefield.mjs` TERRAIN_*）。
- 需要 Lead 决策：网页复刻的移动规则口径（是否含背击/夹击占位约束、ZOC 等），建议先对齐 `scripts/systems/` 移动结算的最小闭环。
- 测试：无（功能不存在）。

## 4. FlowerMeadowBattleTest.tscn / ImmersiveStagePreview.tscn — 站位有，演出配置缺

| 项 | 状态 |
| --- | --- |
| 站位预览 | ✅ MapGridView/MapIsoGridView 单位渲染 + CampaignLevelForm 胜利条件 seize 格；`levelLogic.test.mjs` 深校验（水格站位报错）+ seam 战役两关 |
| 战场背景配置（沉浸舞台背景选择） | ❌ 无网页入口。battlefield JSON 保留未知字段（`shared/battlefield.mjs` 不剥离），Godot 端可读，但网页不能编辑/预览。需 Lead 定义字段形状（对照 `battle.gd` 沉浸舞台 + FlowerMeadowBattleStage）后在 MapWorkspace 或 CampaignLevelForm 加结构化入口 |
| 关卡演出配置（P4） | ❌ 无结构化入口。仅 CampaignLevelForm 的 JSON 文本域承载 dialogues 等（见 §6） |
| 测试 | 站位/胜利已验证；背景/演出无功能无测试 |

## 5. SkillTest.tscn — ❌ 完全缺口：技能配置 / 数值预览 / 引擎校验报告

- 已有入口：**无**。网页零技能功能；`src/features/maps/professions.ts` 仅从 `data/professions.json` 读 id/name/title，无数值面板。
- 尚需实现（建议独立 `src/features/skills/`）：
  - `data/skills.json`（Godot 权威 `data/skills.json`）的结构化编辑：消耗 MP/冷却/目标/伤害公式字段；
  - 数值预览：职业 × 技能 × 装备加成的伤害/生存计算面板（对齐 `scripts/core/equipment.gd` 双口径加成规则）；
  - 引擎校验报告：发布前把技能/数值送 Godot 契约跑（`tools/run_contracts.py --test skill*` 或接缝测试），或网页镜像计算 + 报告差异。
- 需要 Lead 决策：技能数据是否进项目库（与素材/地图同级的 CRUD+发布），还是继续共享 Godot `data/` 只做预览。
- 测试：无。

## 6. DialogueDemo.tscn — ❌ 只有原始 JSON 文本域

- 已有入口：`src/features/campaigns/CampaignLevelForm.tsx:375-389`「失败 / 增援 / 对话 / 解锁」JSON 文本域；形状校验在 `levelLogic.mjs` `JSON_FIELDS`（dialogues 必须是数组）。
- 尚需实现：对话结构化编辑器（条目表单：speaker / text / 头像素材引用（可复用 asset_id 选择器）/ 分支选项）+ 对话流预览；触发/跳过行为仍由 Godot 验收。
- 测试：仅 JSON 形状校验，无内容级校验（对话条目字段目前自由）。

## 7. UIComponentGallery.tscn / PixelFxGallery.tscn — 按需，无阻塞

- 已有入口：工作室自身 UI（shadcn 组件 + Tailwind）+ 素材预览即替代创作侧；Godot 主题/着色器/粒子表现按 §8「游戏专属效果按需迁移配置界面」。
- 尚需实现：仅当 Lead 决定开放特效配置（如 pixelfx 参数面板）时才需要；当前无待办。

## 发行排除注意事项（§8 尾部复述，供发行验证工单引用）

1. 标题页的角色图鉴使用 `CharacterCompendium.tscn`，正式包须保留该场景。
2. 正式存档页存在通往 `Game.tscn` 的开发入口 —— 导出预设需验证其发行守卫与旧地图编辑器的传递依赖。
3. 本机未装 Windows 导出模板 —— 干净客户端验收待可运行发行包。

## 结论：网页侧待实现清单（按优先级建议）

| 优先级 | 项 | 规模预估 |
| --- | --- | --- |
| 高 | 移动范围/路径预览（§3，纯函数+两画布 overlay） | 中——规则口径需 Lead 先定 |
| 高 | 对话结构化编辑+预览（§6，CampaignLevelForm 扩展） | 中 |
| 中 | 技能配置+数值预览+引擎校验报告（§5，新模块） | 大——数据归属需 Lead 决策 |
| 中 | 战场背景/演出配置入口（§4，字段形状需 Lead 定义） | 小-中 |
| 低 | 等距画布格点调试读出（§1 tooltip） | 小 |

已验证（自动化测试绿）：§1 全部、§2 全部、§4 站位部分。仅手测：等距画布交互细节（Chrome 生产构建，计划文档已记录）。无测试：§3、§5、§6（功能未实现）。
