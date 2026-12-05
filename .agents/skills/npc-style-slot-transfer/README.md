# NPC Style Slot Transfer

**零 LoRA、零训练、纯上下文驱动的游戏角色跨画风迁移 Agent Skill**（基于 `libtv` CLI）。

将任意 7 头身立绘或角色概念图，精准迁移到已有 `M×N` 游戏角色表（复古粗像素、16×24 超低清像素、无黑线辉光像素、日系粗描边 Q 版、1.5 头身涂鸦、软萌贴纸、粉彩水彩、欧美粗墨线奇幻、战棋像素等 **11 种跨维度画风实测全通关**）的统一美术语言里，并自动抠出原生透明底 RGBA 精灵图，甚至可直接产出 2D 骨骼动画（Spine / Live2D）独立拆件包。

![Hero Showcase — 同一角色一键迁移 10+ 跨维度游戏画风](./assets/hero_showcase.jpg)

---

## 核心方法论（为什么这套方案如此稳定？）

传统“单图参考 + 提示词生图”在跨画风（尤其是 **7 头身立绘 → 低清像素 / 极简涂鸦 Q 版**）时经常失败，核心痛点有三：**头身比跨度过大**、**高精铠甲细节保留惯性**、**单样本风格参考导致身份被同化**。

本 Skill 通过四个经过多轮 A/B 实测验证的机制彻底解决这些问题：

1. **两阶段头身比解耦（Two-Stage Proportion Compression）**
   - **Stage 1（`Seedream 5.5`）**：先把 7 头身立绘压缩为干净的 2.5 头身 Mini 角色中间图，消除比例跨度。
   - **Stage 2（`gpt image 2.6`）**：把 Mini 图填入**多样本风格表**的红框空位中，模型只需专注做画风转译。
2. **多样本大表 + 红框槽位上下文（Multi-Sample Slot Context）**
   - 直接在包含 7–19 位同画风、不同造型角色的图集里擦除一格并画红框。多样本让模型学到纯粹的**公共画风统计特征**（像素颗粒、描边粗细、头身比例、阴影方式），而不会被单个参考角色的发型或服饰“吸偏身份”。
   - 同时支持 **Mode A（纯红框空位）** 与 **Mode B（提取已有角色轮廓线 + 平涂色块骨架引导）**。
3. **二次采样迭代（Iterative Two-Pass Sampling, `-Passes 2`）**
   - 面对极简 1.5 头身涂鸦、FGO 无黑线低清像素、16×24 超低清方块像素等极端简化风格，Pass 1 先打破原画比例与面容，再自动抠出 Pass 1 角色重新填入**同一张多样本大表**跑 Pass 2——彻底剥离残留的繁复铠甲、细碎描边和混像素（Mixel），同时保持 **100% 源角色辨识度**。
4. **可选高阶模式：四列部件拆分再合并（4-Column Exploded Parts + Merge）**
   - 先让 AI 为 3 位参考角色生成 5 行骨骼部件拆分表（头/发/饰品、躯干/铠甲/披风、手臂/护手、腿/战靴、武器/特效），再在第 4 列加双红框同时生成目标角色的 5 行零部件与顶部合并全身图——既提升复杂细节精度，又直接附赠一整套可自动切片进 Spine / Live2D / Unity 的透明零部件！

---

## 实测对比与评测

### 1. 两轮 12 组 A/B 模型对比（7 头原图 vs 2.5 头 Mini × 红框空位 vs 轮廓色块）

![Round 1 vs Round 2 12-Condition Benchmark](./assets/exp1_ab_12grid_models.jpg)

| 组合 | `Seedream 5.5` | `nanobanana 2.1` | `gpt image 2.6` |
| :--- | :--- | :--- | :--- |
| **A1**（7H 原图 + 红框空位） | ❌ 退回非像素矢量风 | ⚠️ 偏瘦高 3.5H、像素偏细 | ✅ 无引导即对齐粗像素网格 |
| **B1**（7H 原图 + 轮廓色块） | ⚠️ 强行像素化但混像素 | 🏆 **单阶段最严 1:1 粗像素锁格** | ⚠️ 面部略现亚像素过细 |
| **A2**（2.5H Mini + 红框空位） | ❌ 偷懒直接贴矢量原图 | ✅ 比例拉正、漂移骤降 | 🏆 **零轮廓修图即可直出精品** |
| **B2**（2.5H Mini + 轮廓色块） | ❌ 偷懒盖贴矢量原图 | ✅ 干净精致但略细于 B1 | 🏆 **全场综合画质与粗像素统一冠军** |

> 完整定量分析与更多模型对比见 [references/benchmark.md](./references/benchmark.md)。

### 2. 二次采样迭代（`-Passes 2`）：Pass 1 → Pass 2 深度画风蜕变

在涂鸦 Q 版、FGO 无黑线辉光像素、16×24 超低清像素与 4×5 欧美战棋像素上，二次采样彻底清除了 Pass 1 残留的铠甲刻线、黑边和混像素：

![Pass 1 vs Pass 2 Proof](./assets/exp5_pass1_vs_pass2_proof.jpg)

### 3. 7 种截然不同画风 Pass 2 上下文实测总览（左原图邻居 / 右新生成女武神）

![7 Styles Pass-2 Context Gallery](./assets/exp2_pass2_7styles_context.jpg)

### 4. 可选高阶模式：四列 Spine 拆件 + 合并迁移

既产出更高分辨率的合并全身立绘，又同步产出 17 个零重叠、可直接自动切片为独立透明 PNG 的骨骼动画零部件：

![4-Column Spine Parts & Merge Sheet](./assets/exp3_parts4col_spine_sheet.jpg)

三款模型在四列拆件表上的对比（`gpt image 2.6` 前三列保持度 MAE `9.96` 零串列完胜；`Seedream 5.5` 漏画顶部合并图；`nanobanana 2.1` 发生跨列污染）：

![4-Column 3-Model Comparison](./assets/exp4_parts4col_3models.jpg)

---

## 目录结构

```text
npc-style-slot-transfer/
├── README.md                          # 本说明文档
├── SKILL.md                           # Antigravity / AI Agent Skill 定义与操作手册
├── assets/                            # 实测展示图（供 README 引用）
├── references/
│   └── benchmark.md                   # 完整 12 组 A/B + 跨画风 + 拆件 + 二次采样评测数据
├── templates/
│   ├── stage1_mini_prompt.txt         # Stage 1：7 头身立绘 → 2.5 头身 Mini 中间图
│   ├── stage2_slot_box_prompt.txt     # Stage 2 (Mode A)：红框空位直填
│   ├── stage2_slot_guide_prompt.txt   # Stage 2 (Mode B)：已有 NPC 轮廓 + 平涂色块引导
│   ├── stage2_slot_pass2_prompt.txt   # 二次采样（Pass 2）深度画风简化模板
│   ├── parts4col_step1_prompt.txt     # 四列拆件模式 Step 1（前三列拆件）
│   └── parts4col_step2_prompt.txt     # 四列拆件模式 Step 2（第四列拆件 + 合并）
└── scripts/
    ├── make_slot_ref.py               # 自动检测空位/擦除目标格并绘制对齐红框或轮廓色块（输出 .meta.json）
    ├── prep_next_pass.py              # 二次采样预处理：抠出 Pass N 角色 + 擦除重画红框
    ├── generate.ps1                   # libtv CLI 一键执行脚本（支持 two-stage / mini / slot / -Passes 2 / parts-step1&2）
    ├── extract_slot.py                # 自动裁切目标格、边缘漫水去背、原生像素缩放与并排对比预览
    └── make_parts_4col.py             # 四列拆件模式专用：排 3 角色底图 / 画双红框 / 抠全身并自动切独立零部件 PNG
```

---

## 环境依赖与安装

1. **Python 3.8+**，仅需 `Pillow` 与 `numpy`（无 `scipy`/`opencv` 等重依赖）：
   ```powershell
   pip install pillow numpy
   ```
2. **生图后端（默认 `libtv` CLI，支持无 `libtv` 回退）**：
   - 默认通过 **LibTV CLI（`libtv`）** 调用 `gpt image 2.6` / `nanobanana 2.1` / `Seedream 5.5`：
     ```powershell
     libtv login web
     libtv project use <your-canvas-uuid>
     ```
   - **如果本地没有安装/登录 `libtv`**：本 Skill 的全部预处理、红框标注、二次采样裁切与透明抠图脚本（`scripts/*.py`）以及提示词模板（`templates/*.txt`）均 **不依赖 `libtv`**。Agent 检测到本机无 `libtv` 时会主动提示你提供其他生图渠道（如 OpenAI Image API、Gemini / NanoBanana API、火山引擎 Seedream API、本地 ComfyUI、已安装的 MCP 生图工具，或手动上传网页端生成后再交回脚本抠图）。
3. **作为 Antigravity / Agent Skill 使用**：
   将本目录放到项目的 `.agents/skills/npc-style-slot-transfer`（或全局 `~/.gemini/config/skills/npc-style-slot-transfer`），Agent 会自动识别并在角色风格迁移任务中调用。

---

## 快速上手

以下命令默认在项目根目录（已绑定 `.libtv/project.json`）运行，先设置脚本路径变量：

> **模型名称映射说明**：本文中的 **`gpt image 2.6`** 在 `libtv` CLI 中的参数名为 `"Lib Image 2.6 Pro"`，**`nanobanana 2.1`** 对应的参数名为 `"General image V2.1"`，下方命令已直接使用 CLI 可执行名称。

```powershell
$S = ".agents/skills/npc-style-slot-transfer/scripts"
```

### 方式一：标准两阶段 + 二次采样（推荐，适配绝大多数像素/Q版/涂鸦画风）

```powershell
# 1) 自动在 M×N 风格图上擦除目标格并画出对齐红框（同时生成 ref_box.meta.json）
python "$S/make_slot_ref.py" `
  --sheet path/to/style_sheet.png `
  --out gen/transfer/ref_box.png `
  --mode box --rows 3 --cols 3 --target-slot 3,3 --clear-target --pixel-size 4

# 2) 一键执行：7头原图 → Seedream 5.5 转 Mini → gpt image 2.6 (Lib Image 2.6 Pro) 跑 Pass 1 & Pass 2 二次采样
& "$S/generate.ps1" -Stage two-stage -Mode box -Passes 2 `
  -Char path/to/source_char.png `
  -SheetRef gen/transfer/ref_box.png `
  -Name valkyrie_transfer `
  -Rows 3 -Cols 3 -ExistingCount 8 `
  -Model "Lib Image 2.6 Pro" -Ratio 3:4 -Resolution 2K -LibQuality high `
  -StyleDesc "复古粗像素风格、1px 深色描边、2.2 头身等距站姿" `
  -CharDesc "金色麻花辫、蓝眼、银白羽翼头饰、白蓝铠甲金腰带、白色天使羽翼、银蓝长枪" `
  -OutDir gen/transfer

# 3) 自动抠出透明底原生像素精灵 + 生成与原图 NPC 同比例并排预览图
python "$S/extract_slot.py" `
  --input gen/transfer/valkyrie_transfer.png `
  --meta gen/transfer/ref_box.meta.json `
  --out gen/transfer/valkyrie_native_rgba.png `
  --native-auto --preview gen/transfer/valkyrie_preview.png
```

### 方式二：四列部件拆分再合并（可选高阶模式，同步产出 Spine/Live2D 独立透明零部件）

```powershell
# 1) 从多角色表截取 3 位风格基准角色排入 16:9 四列底图
python "$S/make_parts_4col.py" --step prep-top3 `
  --sheet path/to/sheet_5x8.png --rows 5 --cols 8 --row 5 `
  --out gen/parts/step1_top3.png

# 2) 生成前 3 列 5 行部件拆分表（第 4 列留空）
& "$S/generate.ps1" -Stage parts-step1 `
  -SheetRef gen/parts/step1_top3.png -Name parts_step1 `
  -Model "Lib Image 2.6 Pro" -Ratio 16:9 -Resolution 2K -LibQuality high -OutDir gen/parts

# 3) 在第 4 列绘制顶部合并全身红框 + 下方 5 行拆件红框
python "$S/make_parts_4col.py" --step box-col4 `
  --step1-sheet gen/parts/parts_step1.png --out gen/parts/step2_boxed.png

# 4) 传入两张参考图，一次生成第 4 列全套拆件 + 合并全身立绘
& "$S/generate.ps1" -Stage parts-step2 `
  -SheetRef gen/parts/step2_boxed.png -Char gen/transfer/valkyrie_transfer_mini.png `
  -Name valkyrie_parts -Model "Lib Image 2.6 Pro" -Ratio 16:9 -Resolution 2K -LibQuality high `
  -CharDesc "金色麻花辫、银白羽翼头饰、白蓝铠甲金腰带、左右白色天使羽翼、银蓝长枪" `
  -OutDir gen/parts

# 5) 抠出透明全身图，并将下方所有独立零部件自动切成 part_01.png .. part_NN.png
python "$S/make_parts_4col.py" --step extract-col4 `
  --step2-sheet gen/parts/valkyrie_parts.png `
  --out-dir gen/parts/extracted --prefix valkyrie --slice-parts
```

---

## 踩坑速查（TL;DR）

- **Stage 2 首选 `gpt image 2.6`**（CLI: `Lib Image 2.6 Pro`）：无论像素风还是手绘 Q 版，它的多样本上下文迁移能力最强且零串列；`Seedream 5.5` 更适合 Stage 1（7H → 2.5H Mini 压缩），在 Stage 2 容易偷懒直接原样粘贴参考图。
- **单阶段跳过 Stage 1 时**：可用 `nanobanana 2.1`（CLI: `General image V2.1`）+ Mode B（`make_slot_ref.py --mode guide` 提取已有 NPC 轮廓 + 4px 色块）严格锁死像素网格。
- **原图是极小透明底 PNG（如 `320×304` 战棋素材表）**：先合成纯白/纯色底并用 `Image.NEAREST` 整数倍放大到 `~1280px` 再送进模型，避免低清输入被双线性模糊。
- **PowerShell 5.1 兼容性**：`generate.ps1` 已自动处理中文 UTF-8、引号转义、SHA1 上传缓存（`.libtv/ref_cache.json`）以及单元素数组解包问题。

---

## License

MIT
