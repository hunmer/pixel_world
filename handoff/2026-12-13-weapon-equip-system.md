# Handoff: 武器穿戴系统与动作序列帧工具链

- **日期**: 2026-12-13
- **工作区**: `tools/weapon_equip/`
- **复用 Skill**: `.agents/skills/weapon-equip-system/`
- **LibTV 画布分组**: `g-mbZY5V4QQY`（「武器穿戴系统-ash_berserker」）

---

## 1. 背景与目标

当前通过 `/octopath-sprite-sheet-72` 生成的角色精灵图（如 `ash_berserker.png`）不包含带武器攻击动作。为了避免「每个角色 × 每把武器」组合爆炸，本阶段搭建了一套**角色空手动作序列帧 + 独立武器贴图 + 逐帧挂点变换与局部遮罩**的武器穿戴生产管线与实时 HTML 编辑器，支持导入导出 JSON 数据与融合精灵条，后续可直接接入 Godot 运行时或通过动作迁移套用到具体角色。

---

## 2. 已完成交付物

### 2.1 常见武器像素素材（9 把透明 PNG）
- 生成方式：`Seedream 5.5`（2K、`1:1`、`background=transparent`，节点 `i-hiptHRStz9`），参照 `ash_berserker` 的 16-bit HD-2D 像素画风。
- 切分与元数据：
  - 原生像素武器 PNG：`tools/weapon_equip/assets/weapons/*.png`
  - 暗底预览：`tools/weapon_equip/assets/weapons/weapons_preview_dark.png`
  - 武器清单与握柄锚点：`tools/weapon_equip/assets/weapons/weapons_manifest.json`
  - 包含 9 类：`iron_sword`（铁剑）、`greatsword`（双手大剑）、`iron_lance`（铁枪）、`battle_axe`（战斧）、`dagger`（匕首）、`longbow`（长弓）、`magic_staff`（魔法杖）、`war_hammer`（战锤）、`knight_shield`（骑士盾）。

### 2.2 素体小人两阶段动作视频（HappyWan 480P）
- 素体底图已归档至 `.agents/skills/weapon-equip-system/resources/`：
  - `mannequin_sheet_4dir.jpeg`（原始 576×256 四向素体表）
  - `mannequin_idle_right_64.png`（朝右站立 64×64 透明素体）
  - `mannequin_grid_3x3_1080.png`（1080×1080 3×3 安全区首帧图，LibTV 节点 `i-S1n4ldaMcC`）
- **第一轮（带武器生成，动作发力自然）**：
  - 模型：`HappyWan` 480P `mixed2video`（640×640，24fps，5.04s，节点 `v-8JUokxon5L`）
  - 本地视频与拆格审查：`tools/weapon_equip/videos/mannequin_weapons_3x3_hw480_r1.mp4`、`tools/weapon_equip/review_mannequin_r1/`
- **第二轮（视频编辑精准移除武器）**：
  - 模型：`HappyWan` 480P `videoEdit2video`（引用 `v-8JUokxon5L`，节点 `v-MMkgiloCuV`）
  - 本地视频与拆格审查：`tools/weapon_equip/videos/mannequin_weapons_3x3_hw480_r2_noweapon.mp4`、`tools/weapon_equip/review_mannequin_r2/`
  - 结果：9 个格子全部武器 100% 干净擦除，手部与躯干像素自然补全，动作节奏与第一轮完全一致。

### 2.3 16 帧 64×64 透明像素序列帧（R2 空手 + R1 带武器参考 1:1 对齐）
- 空手透明序列帧：`tools/weapon_equip/assets/sprites/`（每动作均已均匀抽帧限制为 **16 帧 `F0–F15`**，含单帧 PNG、水平精灵条 `*_strip.png` 与 `sprites_manifest.json`）
- R1 带武器对齐参考帧：`tools/weapon_equip/assets/sprites_r1/`（同比例、同锚点、同 16 帧采样索引，用于自动拟合与视觉对齐对比）

### 2.4 自动拟合、融合导出与三行对比脚本
- `tools/weapon_equip/compare_and_export.py`：
  - `--auto-fit <action|all>`：利用 `R1 - R2` 武器剪影差自动拟合每帧 `{x, y, rot, scale, visible}`。
  - `--action <action|all>`：根据 `weapon_attach_data.json`（含 `keyframes` 与逐帧 `masks`）融合人物与武器，导出透明水平精灵条 `exports/<action>_merged_strip.png` 与 3 行对比图 `exports/compare_<action>.png`（R1 原图 / 融合结果 / 蓝影叠加对齐）。
- `tools/weapon_equip/calibrate_tracks.py`：已修正 9 组轨迹的 180° 翻转、首尾持握、战斧/战锤肩后 `zOrder: behind`、长弓/骑士盾质心偏移，结果保存在 `tools/weapon_equip/weapon_attach_data.json`。

### 2.5 实时交互式 HTML 武器卡帧 & 局部遮罩编辑器
- 入口：`tools/weapon_equip/editor.html`（由 `tools/weapon_equip/editor_assets.js` 离线打包全部 9 武器 + 9 动作 + R1 参考帧 + 默认校准数据）
- 启动方式：`python3 -m http.server 8765 --directory tools/weapon_equip` → 访问 `http://localhost:8765/editor.html`
- 已实现功能：
  - 选择武器自动联动对应动作（可勾选/取消「联动动作」）
  - 直接拖拽移动、拖绿柄/滚轮/`Q`/`E` 旋转、`W/A/S/D` 1px 微调、`Z` 切换全局前后层、`K` 打/删关键帧、`Space` 播放、`←`/`→` 切帧
  - **逐帧局部遮罩绘制**（`B` 遮罩画笔 / `X` 橡皮 / `1-5px` 笔刷 / 复制上帧遮罩 / 清空遮罩）：仅将涂抹区域内的人物非透明像素盖在武器上方，解决握柄被手遮挡或长柄穿身透视问题
  - **R1 原图参考残影**开关、洋葱皮、像素网格、1× / 2× 游戏实寸实时预览
  - 支持导入外部武器 PNG / 外部动作条 PNG
  - 支持导入/导出/复制 `weapon_attach_data.json`（含稀疏 `keyframes`、逐帧 `masks` 与逐帧 `bakedFrames`）以及一键**导出融合精灵条 PNG**

---

## 3. 关键经验与已知坑

1. **首帧持握问题（重要）**：本次 Round 1 使用空手素体 3×3 图作为视频首帧，导致 R1 前 2–3 帧呈现「凭空掏出武器」。下次新建动作集时，**应先用生图模型（Seedream 5.5）把 3×3 首帧图的每个格子都画成已手持对应武器的预备站姿**，再进 HappyWan 生成视频。
2. **「握空气」直接生图/生视频容易触发武器幻觉**：直接用 MAGI-2 生成带武器名词的提示词会凭空画出武器；采用「第一轮带武器自然生成 → 第二轮 `videoEdit2video` 擦除武器」两阶段方案，动作发力感远优于纯空手哑剧且擦除非常干净。
3. **帧数控制**：视频 10–12fps 原始提取会有 25–46 帧，卡帧成本过高；`video_to_sprites.py` 已默认 `--max-frames 16`，统一控制在 16 帧以内。
4. **浏览器缓存 Key**：更新默认 `weapon_attach_data.json` 后需重新运行 `build_editor_bundle.py`，如用户浏览器已有旧 `localStorage` 缓存，需点「重置本动作」或升级 `editor.html` 中的 `STORAGE_KEY`。

---

## 4. 下一步建议（待办）

1. **逐个动作精修与遮罩绘制**：在 `editor.html` 中开启「R1参考」，按动作逐一微调关键帧并用 `B` 遮罩画笔涂抹握柄处的手部遮挡，导出更新后的 `weapon_attach_data.json`，再跑 `compare_and_export.py --action all` 验收对比图。
2. **迁移到实际游戏角色**：用 `/octopath-sprite-sheet-72` 的 `transfer.py` 将 `tools/weapon_equip/assets/sprites/` 的素体动作迁移到 `ash_berserker` 等故事角色上，验证同一套 `weapon_attach_data.json` 的复用效果。
3. **接入 Godot 运行时**：在 `game/` 战斗单位渲染节点中读取 `weapon_attach_data.json` 的 `bakedFrames`（位置、旋转、缩放、翻转、`zOrder`）与 `masks`（可用 CanvasItem/Shader 遮罩贴图或叠加遮罩层实现局部遮挡），联动 `game/scripts/core/weapons.gd` 当前装备武器自动换装。
