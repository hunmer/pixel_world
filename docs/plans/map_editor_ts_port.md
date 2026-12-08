# 战场地图编辑器 Godot → tactics-studio 完全移植矩阵

源：`scripts/scenes/map_editor.gd`（1093 行 facade）+ `scripts/editor/` 23 模块（9882 行）。
目标：`tactics-studio/src/features/maps/`（当前 5175 行，纯前端 + server 持久化）。
基线日期：2026-12-08。本文是移植差距矩阵与实施顺序，实施完成后逐项勾销。

## 状态总览

| Godot 能力 | TS 现状 | 差距 |
| --- | --- | --- |
| 14 工具（select/terrain/prop/tile/unit/h±/fill/replace/pick/building/region/paste/move） | 6 工具（select/terrain/place/h±/asset） | 缺 fill/replace/pick/建筑放置/区域移动；prop+tile 合并在 asset 工具 |
| 3D 等距画布：缩放/平移/4 角旋转/悬停/Ctrl 框选 | SVG 画布：象限旋转 ✓、overflow 滚动 | 缺缩放、拖拽平移、悬停格读数、Ctrl+拖框（框选填充） |
| 撤销+重做（标签化） | 撤销单栈 100（无标签） | 缺重做、缺标签 |
| 地形页=地形+植物+建筑（素材混合调色板） | 11 地形单选 | 缺素材地形块选择（fg 槽 kind=asset） |
| 高度笔刷（±1，0..16） | ✓ | 无（已对齐） |
| 单位：等级/名字/boss 编辑+删除+点选 | 列表+点选 | 缺等级/名字编辑、删除 |
| 区域：z 上下界/复制/剪切/粘贴(有效域)/连续放置/移动(方向键+碰撞校验)/清空/体积填充/预设(存/装/改名/删) | 复制/粘贴/地形填充/预设(存/装/删) | 缺剪切、z 界、移动、清空、高度填充、预设改名、连续放置 |
| 填充桶（同地形连通域）+ 框选填充 | 无 | 全缺 |
| 替换地形（区域/全图 old→new） | 无 | 全缺 |
| 取色（地形/素材/贴图三元组） | 无 | 全缺 |
| 生成（尺寸/种子/权重/水域/铺路校验） | 无（server 也无端点） | 全缺，纯前端实现 |
| 建筑放置（4 朝向、T 旋转、连续放置、足印校验） | 单击放置+朝向按钮 | 缺连续放置、T 旋转、hover 预览跟随 |
| 快捷键全集（数字工具/B/F/E/T/箭头/Ctrl+CVXZY/A/G/?） | Esc+方向键 | 全缺 + ? 帮助浮层 |
| 保存校验、user:// 列表、另存 | server CRUD+导入导出+409 冲突 | 无（TS 形态已等价甚至更强） |
| 批量 AI 指令 | BatchPanel | TS 独有，保留 |

## 已核实的 Godot 关键语义（移植必须逐字对齐）

- 填充/生成/清空/移动的 **z 体积语义**、水面抬升与 walkable 逻辑：见 `scripts/editor/battlefield_doc.gd`（generate、fill）、`scripts/editor/model_ops.gd`（clear_region、move_region、fill 通道）。实现时重读源码对齐，勿凭记忆。
- 粘贴有效性 = 区域界内 + 单位放置合法（`region_clipboard.gd` `is_valid_at`）。
- 区域移动 = 抓取后方向键逐格平移，碰撞/出界即拒绝并提示（`model_ops.gd` move 通道）。
- 替换 = 区域内（无区域=全图）old terrain → new，逐格 setTerrain。
- 生成种子 = 显式 seed 字符串（非文件名/路径——确定性契约）。

## 实施顺序（每步配 node --test）

1. **shared/battlefield.mjs 扩展**：removeUnit、setUnitMeta（name/level/boss）、generateDocument（移植 battlefield_doc.generate 全语义）、clearRegion、区域移动/nudge、框选填充。
2. **regionOps.mjs 扩展**：cut、clear、z 上下界（snapshot z 层）、applyRegionMove（碰撞拒绝）、fillRegion（地形+高度体积填充）、连续放置模式所需的 is_valid_at 等价物。
3. **useMapEditor.ts**：重做栈（与撤销对称，编辑即清空重做）、undo 标签、applyEdit(label)。
4. **EditorTool 扩展**：fill / replace / pick；asset 工具增加建筑连续放置状态机 + T 旋转。
5. **画布**：滚轮缩放、空格/右键拖拽平移、hover 格读数、Ctrl+拖框（fill 的矩形模式）、建筑 hover 预览。
6. **面板**：TerrainPalette 分组（地形+植物素材+建筑）；UnitsPanel 编辑/删除；RegionPanel 剪切/清空/z 界/移动/高度填充/预设改名；新 ReplacePanel；GenerateDialog。
7. **快捷键 + ? 帮助浮层**（对齐 Godot key map，web 环境去掉与浏览器冲突的键）。
8. **测试**：generate 固定种子快照、fill/replace/clear/move 语义、preset 周期、undo/redo、removeUnit 校验（node --test，走 shared/ 与 features/maps 的 .mjs）。

## 明确不做（形态差异，非缩水）

- 3D 柱渲染（TS 用 SVG 顶面+侧壁等价表达，已有 MapIsoGridView）。
- user:// 磁盘列表 → server 持久化 + 409 冲突三选（TS 已有）。
- 沉浸式演出 / 战斗侧能力（编辑器范围外）。

## 完成状态（2026-12-08 实施完毕）

全部差距项已实施并通过验证（tsc 0 错、node --test 374/375 通过、`npm run test:seam` 3/3、`npm run build` 绿）。落点：

| 能力 | 落点 |
| --- | --- |
| 14 工具全集 | `types.ts` EditorTool（select/terrain/asset/h+/h-/place/fill/replace/pick/region/paste/move=方向键模式）+ MapWorkspace TOOLS（数字键 1-9/0 切换） |
| 撤销+重做 | `useMapEditor.ts`（编辑即清空重做栈、label 通知） |
| 填充桶/框选填充 | `paintOps.mjs` floodFillTerrain / fillRegion（z 上下界体积语义、多 z 层覆盖） |
| 替换（区域/全图） | `paintOps.mjs` matchCells+writeCells + `ReplacePanel.tsx`（点击取色源） |
| 取色（地形/贴图/道具） | MapWorkspace pick 分支（优先 tile_override→prop→terrain） |
| 生成 | `paintOps.mjs` generateBattlefieldDocument（种子字符串哈希 + blob 随机游走，语义对齐 `battlefield_doc.gd` generate）+ `GenerateDialog` |
| 单位元数据 | `UnitsPanel.tsx` UnitMetaEditor（名字/等级 1-9/boss）+ removeUnit/setUnitMeta（shared/battlefield.mjs） |
| 区域五件套 | `regionOps.mjs`：剪切/清空（含单位）/z 界快照/移动（碰撞拒绝+方向键）/体积填充；`RegionPanel.tsx` 对应控件 |
| 预设 | `presetStore.mjs`（改名 upsert、localStorage 持久、测试覆盖） |
| 快捷键+帮助 | MapWorkspace 全局 effect（Ctrl+Z/Y/C/X/V、数字、T/B/F/G/?、方向键=移动、Esc 取消）+ HelpOverlay |
| 画布交互 | 两画布：Ctrl/⌘+拖框选区域、hover 坐标/地形/高度读数；iso 画布：滚轮缩放 0.5×–2.5×、中/右键拖拽平移、缩放重置 |
| 素材混合调色板 | 以 asset 工具 + AssetBrushPanel（植物/贴图/建筑/连续放置）等价承载，非混合面板形态 |
| 保存校验/列表/另存 | TS 原有（server 严格校验 + 409 冲突 + 另存/导入导出），未动 |

形态差异（保留 TS 形态）：3D 柱渲染 → SVG 等距（MapIsoGridView，含 4 象限旋转）；user:// 磁盘 → server 持久化。
已知环境噪音：`server/live-sync.test.mjs`（并行工作流的未跟踪新文件）在清洁 HEAD 上同样偶发失败，与本移植无关。

## 三维化（2026-12-08 第二轮）

用户追加要求：不要简笔画（SVG 等距），用 three.js 渲染同一张战场地图。

- 新增 `tactics-studio/src/features/maps/Map3DView.tsx`：three@0.187 真 3D 正交 dimetric 画布。
  - 柱地形 InstancedMesh（轴对齐盒 + 烘焙面色：顶 1.0 / +X 0.72 / +Z 0.58 × 地形 instanceColor，无灯光复现 Godot 平面色柱观感）；柱高 = `visualTopLevelAt × 10/32`，最低 0.14 薄板；水面与邻格顶平齐（复用 isoProjection.mjs 同一高度函数，不重写契约）。
  - 正交相机 yaw 45° / pitch atan(0.5)；象限旋转旋转 world 组而非相机（烘焙明暗不随象限漂移）。
  - 拾取 = 柱体 InstancedMesh raycast（遮挡/侧壁命中语义与 SVG 等距一致）；单位/树/建筑不参与拾取。
  - 覆盖层（笔刷/带状/区域/粘贴/预览）= 复用容量的 InstancedMesh 半透明 quad；移动可达/路径直接改柱色（#7dd3fc/#1e40af）；pathKey 字符串稳定化防悬停重刷。
  - 实体：树锥、建筑体块 + 四坡顶（占地含旋转展宽，与移动预览同换算）、胶囊/锥形单位棋子（boss 加大）、选中环、目标格八面体标记、hover 线框。
  - 交互与 MapIsoGridView 同构：左键绘制/点击抑制、Ctrl/⌘ 框选、滚轮缩放（0.5–2.5×）、中/右键平移、ResizeObserver 自适应取景；WebGL 失败与空网格降级文案。
- `MapWorkspace.tsx`：viewMode 增加 "3d" 且为默认；radio 增「3D 视图」；旋转按钮条件改 `viewMode !== "top"`；新增 `sceneBuildings` memo（docBuildings × footprints × rotation%2 交换宽深）喂 3D 画布。
- 验收：`tsc -b .` 0 错误；`npm test` 376 pass / 0 fail / 1 env-skip；`vite build` 绿（three 增量 ~1.24MB / 347KB gzip）；浏览器实测（Vite HMR 实例）：gl.readPixels 像素探针确认柱面色（水顶 #a7c8e4 + 侧壁精确 ×0.78 烘焙明暗）、hover 拾取读数（行/列/地形/高度层）、象限旋转改变可见面分布、3D 画布直接绘制（水域→要塞）并撤销还原、控制台零错误。
