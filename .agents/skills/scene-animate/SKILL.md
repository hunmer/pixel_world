---
name: scene-animate
description: >-
  Turns any static scene image into a seamless looping animated scene (MP4, GIF, and
  self-contained interactive WebGL2 HTML) with two reusable modes: (1) `pixel` mode —
  rebuilds the scene as lit, layered procedural pixel art via pixelcore; (2) `cutout`
  mode — preserves the original art style (HD-2D, painterly, anime, illustration) by
  extracting transparent RGBA layers and particle sprites via libtv CLI (Seedream 5.5)
  and animating them with a parameterized WebGL2 shader pipeline. Use whenever the user
  wants to make a scene image move / come alive / 让图片动起来 / 场景动态化 / 抠图做动态壁纸
  or asks to animate an image while either converting to pixel art or keeping the original style.
---

# Scene Animate — 图片场景动态化双模式工作流

将任意静态场景图转化为 **6 秒无缝循环动态场景**（输出 `MP4` + `GIF` + 可离线双击打开的单文件 `HTML`）。

## 模式选择（先确认再执行）

若用户未明确指定模式，先根据意图判断或直接询问二选一：

| 模式 | 适用诉求 | 核心技术栈 | 风格结果 | 详细手册 |
| --- | --- | --- | --- | --- |
| **Mode A: `pixel`（转像素风格）** | 想要复古/纯像素风、实时 2D 延迟光照与调色板量化 | `pixelcore` skill（WebGL2 延迟光照 + 程序化表面） | 统一硬像素簇风格（如 640×360 / 480×270 整数倍缩放） | [references/mode-pixel.md](./references/mode-pixel.md) |
| **Mode B: `cutout`（保留原图风格抠图）** | 想保留原图 HD-2D / 厚涂 / 景深虚化 / 原画质感，只让画面活起来 | `libtv` CLI（**Seedream 5.5** 2K 原生透明底拆层）+ 本 skill 的 WebGL2 合成引擎 | 100% 保留原图画风与细节（1080p 实时渲染 + 鼠标视差） | [references/mode-cutout.md](./references/mode-cutout.md) |

## 环境前提

- **Node.js ≥ 22**（内置 `WebSocket`）、**Chrome/Chromium**（Windows 常见路径 `C:\Program Files\Google\Chrome\Application\chrome.exe`，通过 `CHROME` 环境变量传入）、**`ffmpeg`**（在 `PATH` 中）。
- **Mode A (`pixel`)**：需已安装 `pixelcore` skill（`C:\Users\Administrator\.agents\skills\pixelcore` 或项目 `.agents/skills/pixelcore`）。
- **Mode B (`cutout`)**：需已登录 `libtv` CLI（`libtv account info` 校验）；首次运行可自动新建或复用 LibTV 画布。

---

## Mode A：`pixel`（转像素风格）速查流程

完整参数与避坑见 [references/mode-pixel.md](./references/mode-pixel.md)。

1. **初始化项目与分析原图**：
   - 将原图转 PNG 放入 `<proj>/ref/input.png`，用 `pixelcore` 的 `new-project.mjs --size 640x360` 建项并 `round.mjs --start --budget 45` 计时。
   - 运行 `refkit.mjs grid`、`refkit.mjs stats`、`refkit.mjs palette --n 20` 读取原图网格密度、亮度分层与 Oklab 色板。
2. **写规格与计划**：填写 `DECISIONS.md` 与 `brief.json`，运行 `refkit.mjs plan --brief brief.json --out plan.json` 与 `plan-check`。
3. **分层程序化建模 + 实时光照**：
   - 拆为 `sky` / `bg2` / `bg1` / `surface` / `fore`，`palette-spec.js` 用 `mixRamps` / `litRamp` / `airRamps` 控制在 ≤ 256 色。
   - **关键**：重叠摇曳的前景物体（如树冠）必须各自画成独立 `createSprite` 后交给 `createWarp({ art })`，严禁多个重叠 `liftArt` 切出竖向缝隙。
   - 使用 `periodicEnv(env, T)` + `createWind({ loop: T })` + `createLife({ loop: T })` + `loopParticles` 保证 `t = 0 === t = T`。
4. **视觉迭代与导出**（Windows 下需设 `$env:PX_GPU = "vulkan"`）：
   - 多轮 `round.mjs --anchor ref/input.png --plan plan.json --step 60`，肉眼审阅 `sheet.png` 与 `regions.png`。
   - `record.mjs --seconds 6 --check` 校验 `SEAM OK`，最后 `record.mjs --upscale 2 --gif --twice --motion` + `build-single.mjs`。

---

## Mode B：`cutout`（保留原图风格抠图动态）速查流程

本 skill 自带完整可复用脚本与参数化 WebGL2 引擎，完整说明见 [references/mode-cutout.md](./references/mode-cutout.md)。

设 `$SK = "E:\pixel_world\.agents\skills\scene-animate"`（或从项目根目录用相对路径 `.agents/skills/scene-animate`）。

### 1. 用 Seedream 5.5 拆解原图图层与粒子素材
```powershell
node "$SK\scripts\extract-layers.mjs" `
  --input "path\to\scene.webp" `
  --out "tmp\scene_anim" `
  --name "秋日红枫林" `
  --mid-desc "最前排清晰锐利的秋日枫树树冠与树干直到树根底部" `
  --fore-desc "画面最底部约15%高度的暗调虚化前景草叶剪影带与红金叶尖" `
  --particle-desc "秋日红枫叶（深红、绯红、橘橙、金黄），9种翻转与微卷姿态"
```
- 脚本会自动创建/绑定 LibTV 画布、上传原图、并行调用 **Seedream 5.5（2K, `background=opaque/transparent`）** 生成：
  - `assets/bg_clean.png`（去除主动态物体与前景后的纯净背景底图）
  - `assets/mid_cutout.png`（纯透明底主动态层）
  - `assets/fore_cutout.png`（纯透明底前景遮挡层，可选 `--no-fore` 跳过）
  - `assets/particles_3x3.png`（纯透明底 3×3 同画风粒子图集，可选 `--no-particles` 跳过）
- 下载后自动压缩为 1080p RGBA WebP 到 `web/`，并生成 `out/composite_check.png` 静态叠图预览。

### 2. 必须肉眼检查的 2 件事（用 `read_file` 查看图片）
1. **检查 `assets/bg_clean.png` 是否有前排残留**：若背景中仍残留清晰的主前景物体，追加二次清理：
   ```powershell
   node "$SK\scripts\extract-layers.mjs" --clean-bg-only --out "tmp\scene_anim" `
     --clean-bg-prompt "彻底移除画面中所有剩下的清晰锐利前排大树与树干，用柔和朦胧的远景雾林自然填补"
   ```
2. **检查 `out/composite_check.png` 对齐情况**：对比主图层脚部（如树根/建筑底边）与背景地平线是否对齐。若主层偏高或偏低，在 `scene-config.json` 中调整 `mid.yShift`（正数向下移，如 `0.050`）与 `mid.rootY`（贴地锚点 Y，如 `0.688`）。

### 3. 配置动态参数并打包单文件离线 HTML
复制 [templates/scene-config.example.json](./templates/scene-config.example.json) 为 `<out>/scene-config.json`，按场景微调风向、摇曳区域、光束角度、雾带与粒子预设（`leaves` / `petals` / `snow` / `embers` / `sparks`），然后执行：
```powershell
node "$SK\scripts\build-cutout-scene.mjs" --dir "tmp\scene_anim" --config "tmp\scene_anim\scene-config.json"
```
产出 `<out>/out/scene-live.html`（通常 < 1 MB，内嵌全部 WebP 素材，Windows 默认 Chrome D3D11 直接 60 fps 运行，带柔和鼠标 2.5D 视差）。

### 4. 录制 6 秒无缝循环 MP4、GIF 与预览表
```powershell
$env:CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"
node "$SK\scripts\capture-cutout.mjs" --dir "tmp\scene_anim" --seconds 6 --fps 30 --width 1280 --height 720
```
- 自动验证 `t = 0` 与 `t = T` 首尾逐字节一致（`Seam check: PASS`）。
- 输出 `out/scene.mp4`、`out/scene.gif`、`out/scene-still.png`、`out/scene-sheet.png`（4×3 关键帧表）。
- 最后务必打开 `out/scene-still.png` 与 `out/scene-sheet.png` 核验贴地阴影、边缘裁切与粒子观感。

## 交付与校验底线
- 必须汇报实际生成的全部可点击文件路径（MP4、GIF、单文件 HTML、静态预览帧；Mode B 顺带附上 LibTV 画布链接 `https://www.liblib.tv/canvas?projectId=<UUID>`）。
- 必须如实报告无缝循环校验结果、使用的 GPU 后端，以及任何未修复的视觉瑕疵。
