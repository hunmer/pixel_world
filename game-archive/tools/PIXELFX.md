# PIXELFX.md — PixelFX 特效烘焙与导入工具

把 [pixelfx-studio](https://github.com/patch-gg/pixelfx)（vendored 在 `game-asset-canvas`）的特效
烘焙成 game-archive 素材库的**单文件动效描述符**（kind `effect`，透明 PNG atlas + GIF 缩略图内嵌 base64），
并配一个引用它的演示技能（kind `skill`）。两阶段分工：

1. **烘焙（pixelfx-bake.mjs）**：只写本地 `.tmp` 输出目录并自检，不碰素材库——可反复重跑、字节可复现；
2. **导入（pixelfx-import.mjs）**：把烘焙产物写入 game-archive 素材库（走 CLI，可重入：相同跳过、冲突不覆盖）。

许可与逐款出处见 [PIXELFX_LICENSE.md](PIXELFX_LICENSE.md)。

## 快速开始

```bash
# 1) 烘焙六款特效到 .tmp/pixelfx_bake（含自检 190 项）
node game-archive/tools/pixelfx-bake.mjs

# 2) 只校验已有产物（不重新渲染）
node game-archive/tools/pixelfx-bake.mjs --check-only

# 3) 第二阶段：导入素材库（需 game-archive 服务已启动，默认 :4318）
node game-archive/tools/pixelfx-import.mjs            # 实际写入
node game-archive/tools/pixelfx-import.mjs --dry-run  # 只看计划
```

- `--fx-root` 指定 pixelfx-studio 目录（默认 `$PIXELFX_ROOT` 或
  `/Users/Zhuanz/Documents/game-asset-canvas/src/vendor/pixelfx-studio`）；`--out` 指定输出目录。
- 依赖：Node 18+、`ffmpeg`/`ffprobe`（GIF 缩略图与动帧校验）。运行环境记录在 `manifest.json`。

## 产物结构（输出目录）

| 文件 | 内容 |
| --- | --- |
| `fx_<slug>.json` | 特效描述符（kind `effect`，内嵌 `pngBase64`/`gifBase64`） |
| `demo_<slug>.json` | 演示技能描述符（kind `skill`，`effectId` 引用 `fx_<slug>`） |
| `preview/fx_<slug>.png` `.gif` | base64 解码原件（预览用；校验项含「与描述符字节一致」） |
| `manifest.json` | 出处（上游/commit/依赖）、再生成命令、量化质量（PSNR）、逐文件 sha256/大小 |

描述符本体（fx_\*/demo_\* JSON）**确定性生成、跨机字节可复现**（已验证两次全量烘焙 sha256 一致）；
`manifest.json` 含时间戳，仅供溯源。

## 描述符约定（与 `shared/pixel_effect.mjs` 契约一致）

```
effect: { id, kind:'effect', name, tags[], effect:{ version:1, frameWidth, frameHeight,
         columns, frameCount, fps, pivotX, pivotY, pngBase64, gifBase64, source } }
skill:  { id, kind:'skill', name, tags[], effectId:'fx_...' }
```

- 帧边 1..512；`columns` 1..frameCount；帧数 1..240；fps 1..60；pivot 为帧内像素整数（允许边界）；
- atlas 横向优先：宽 = columns × frameWidth，高 = ceil(frameCount/columns) × frameHeight；单边 ≤4096、面积 ≤8388608；
- `pngBase64` 无前缀严格 base64（透明 PNG，color type 3 索引色 + 逐索引 tRNS alpha）；
- `gifBase64` 无前缀 GIF89a 动图缩略图（ffmpeg palettegen/paletteuse 透明）；
- `source` = pixelfx 相对 id（如 `melee/sword-slash`）；
- 描述符 < 480KiB（服务端 512kb 请求体上限留余量；本批最大 fx_flame_pillar ≈ 439KiB）。

## 烘焙规格（六款）

| ID | pixelfx | fps | 帧数 | 帧尺寸 | pivot | PSNR(暗/亮) | 描述符 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| fx_sword_slash | melee/sword-slash | 30 | 24 | 136×104 | (44,92) | 39.2/40.6dB | 30KiB |
| fx_flame_pillar | fire/flame-pillar | 12 | 61 | 184×256 | (92,232) | 42.3/43.1dB | 439KiB |
| fx_frost_nova | ice/frost-nova | 15 | 52 | 288×192 | (144,150) | 38.1/40.9dB | 210KiB |
| fx_lightning_strike | lightning/lightning-strike | 20 | 61 | 240×264 | (120,228) | 40.8/40.4dB | 282KiB |
| fx_heal | holy/heal | 24 | 47 | 80×104 | (40,92) | 34.2/35.9dB | 107KiB |
| fx_shield_block | holy/divine-shield | 15 | 36 | 88×84 | (44,68) | 40.5/47.8dB | 194KiB |

- 帧率按演出节奏逐款选定（光柱类低帧省体积、斩击/雷击保持高帧锐度），均在约定 1..60 内。
- pivot 取 pixelfx `meta.origin`（帧内锚点，整数钳位到帧内）。
- GIF 缩略图：整数倍缩放至 ≤~256px，最多采样 48 帧（等间隔，`-r` 按比例回放保持时序），无限循环。

## 量化（为什么不是 RGBA PNG）

fxlib 透明渲染的光晕带连续半透明渐变（唯一 RGBA 元组 4k–62k），RGBA PNG 超预算（仅 flame-pillar 就
1.8MiB）。烘焙改用量化索引 PNG：

- 全帧精确 RGBA 直方图 → 中位切分 ≤254 色调色板（人口加权）+ 1 个全透明索引（源 alpha<16 并入）；
- 最近邻映射带缓存（同一颜色跨帧同索引，无时间闪烁；可见像素禁止映射到透明项）；
- 质量门槛：量化结果相对原始渲染在暗/亮背景合成的 PSNR（取低者）≥ 30dB，实测 34.2–47.8dB。

## 导入语义（pixelfx-import.mjs）

- 目标档案锁定为内置战棋内容档案 `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a`（`--project-id` 传其他值直接拒绝）；
- 全部服务端交互走 game-archive CLI（`assets.list` 分页拉全量 → `assets.save --json-file`）；
- 分类：库中无此 id → **create**；有且 `id/kind/name/tags/effect|effectId` 深比较相同 → **skip**；
  有但内容不同 → **conflict，不覆盖**（人工决定后先删再导）；
- 写入顺序：**特效先于技能**（服务端 PUT 校验技能 `effectId` 必须命中已存在的 effect 素材）；
- 导入前本地预检描述符结构与大小；`shared/pixel_effect.mjs` 存在时自动接入其契约校验；
- 退出码：0 全部成功（create 或 skip）；2 存在冲突；1 参数/网络/保存失败。`--only id1,id2` 可选子集，`--dry-run` 只看计划。

## 已知限制 / 开放问题

- 约定描述符**无 loop 字段**：`holy/divine-shield` 在 pixelfx 中是循环特效，烘焙后播放器按「帧数 ÷ fps
  播一轮」处理；是否循环由调用方（技能配置/播放器）决定，已作为开放问题上报 Lead。
- fps 为逐款烘焙参数（表见上）；要调整改 `pixelfx-bake.mjs` 的 `EFFECTS` 表后重烘焙即可，ID 不变。
- 换机重跑需保证同版本 Node/ffmpeg 才字节一致（ffmpeg 输出原则上跨大版本可能差异；PNG 部分纯 Node 无此问题）。

## 事件和音轨

在「动画 → 音效与事件」上传 WAV 或 MP3。界面从第 1 帧计数，JSON 从 0 计数，触发秒数为 `frame / fps`。PNG、GIF 和音频的 base64 合计最多 480 KiB。音轨从指定帧播放一次，跟随动画停止。六款内置音效由 LibTV Seed Audio 1.0 生成，已裁剪、调整响度和多段节奏。[pixelfx-cues.mjs](pixelfx-cues.mjs) 烘焙时直接读取 [成品音轨](pixelfx-audio/)，无需再次生成。多段事件的间隔改变后，需同步调整音轨。

```json
{
  "events": [{"type":"damage","frame":7},{"type":"damage","frame":24}],
  "audio": {"format":"wav","frame":7,"base64":"…"}
}
```

`events` 和 `audio` 都是 effect 的可选字段。事件按同类出现顺序编号，支持 damage、heal 和 status。同次命中的伤害或治疗整数均分，余数从第一段开始分配，零值不显示。状态只显示一次。无匹配事件时沿用原命中飘字。事件不重复结算 HP。

技能可写入 `"effectId":"fx_frost_nova","effectParams":{"color":"#bceaff","particleDensity":18,"boardScale":0.55}`。颜色乘在图集上，每次事件另发射 0–100 个粒子。`boardScale` 仅影响战棋地图，范围 0.25–2，缺省为 1。可在「战役技能」快照里按技能调整。演示技能仅用于预览。源码工程中，内置档案带 `skillId` 的正式技能直接组成技能表，无需注册。战役发布默认固化项目档案的正式技能，显式战役技能快照优先。两种实战模式均按 effectId 从内置档案取图集。选格群体技能（如暴风雪）在两种模式下都在战棋地图中心格播放一次，所有目标共用事件帧和音轨。其他技能关闭沉浸式战斗时跟随地图目标播放，多目标共享音轨。缺库或无绑定时回退到原演出。
