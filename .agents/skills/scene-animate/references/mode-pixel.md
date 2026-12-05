# Mode A：`pixel`（转像素风格 — pixelcore 工作流）

适用于用户希望将静态参考图**转译为纯像素艺术**，并由 **pixelcore** WebGL2 延迟 2D 光照引擎实时计算光影、阴影、雾化、光柱与整像素循环动态的场景。

## 1. 环境准备

```powershell
$S = "C:\Users\Administrator\.agents\skills\pixelcore"
$env:CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$env:PX_GPU = "vulkan"   # Windows + NVIDIA 下 pixelcore composite 着色器需 Vulkan 后端（D3D11 会链接失败）
node "$S\scripts\selftest.mjs"
```

## 2. 完整步骤

1. **建项与参考图量化分析**
   ```powershell
   node "$S\scripts\new-project.mjs" <proj-dir> --size 640x360
   mkdir "<proj-dir>\ref"
   ffmpeg -y -i "<source-image>" "<proj-dir>\ref\input.png" -loglevel error
   cd "<proj-dir>"
   $env:PX_PORT = "<new-project 打印的端口>"
   node "$S\scripts\round.mjs" --start --budget 45
   node "$S\scripts\refkit.mjs" grid ref/input.png
   node "$S\scripts\refkit.mjs" stats ref/input.png
   node "$S\scripts\refkit.mjs" palette ref/input.png --n 20 --accents 4
   ```
   - 根据 `refkit grid` 的原生单元密度决定内部尺寸（16:9 常用 `640x360` 或 `480x270`）。

2. **编写 `DECISIONS.md` 与 `brief.json` -> `plan.json`**
   - 保留 `DECISIONS.md` 中的 `Deliverable` 与 `Anchor` 行。
   - 用 `refkit.mjs plan --brief brief.json --out plan.json --sheet shots/plan.png` 与 `plan-check plan.json` 校验 0 缺失 0 矛盾。

3. **搭建 `palette-spec.js` 与 `main.js`**
   - 严格遵守 pixelcore 规范：
     - **绝不贴原图位图**，只测量原图构图、色板与光向。
     - **调色板 ≤ 256 色**：除材质渐变外，必须用 `mixRamps` / `litRamp` / `airRamps` 补齐受光色、雾化色与光柱叠加色，防色带断层。
     - **分层深度**：`sky` (z 1.0) → `bg2` (z ~0.86) → `bg1` (z ~0.72) → `surface` (z 0.42–0.56) → `fore` (z ≥ 0.20，避开 `env.frame` < 0.18 的强制单色压平)。
     - **遮挡与受光**：地面与背景墙 `occ: 0`（承接投影）；立面主角（树、柱、建筑）用 `occ: OCC_CAST`（保自身受光又能投射短影）。
     - **摇曳无裂痕关键技巧**：若同一层有多个水平相邻/重叠的摇曳物体（例如一整排枫树树冠），**切勿**用多个重叠区域 `createWarp({ x, y, w, h })` 直接 `liftArt`（相邻盒相交会挖出 1–2 px 竖向裂痕）。正确做法是将每个摇曳部件画入独立的 `createSprite`，再传 `createWarp({ art: sprite, layer, name, ... })`；背景层 `bg1`/`bg2` 和前景层 `fore` 使用单块全宽 `createWarp` 即可。
     - **严格 6 秒无缝循环**：`periodicEnv(env, T)`、`createWind({ loop: T })`、`createLife({ loop: T })`、`loopParticles({ life, T })`，`scene.time(t)` 按 `Math.round(t * 60) % (T * 60)` 从 `life.reset()` 确定性重放。

4. **Look Rounds 视觉迭代**
   ```powershell
   node "$S\scripts\node-run.mjs" main.js --ticks 60 --state
   node "$S\scripts\round.mjs" --anchor ref/input.png --plan plan.json --step 60
   ```
   - 每轮用 `read_file` 查看 `shots/rounds/rNN/sheet.png` 与 `regions.png`（4× 局部放大），用 `round.mjs --note "..." "..." "..."` 记录前 3 大差距并逐项修复（常见调整：地面 `body` 步阶、`light` 视图避免 2–4× 过曝斜线、消除 `treeTrunk` 伸出树冠的细枝、增加个体轮廓差异避免 `twins`）。

5. **无缝校验与最终交付**
   ```powershell
   node "$S\scripts\record.mjs" index.html --out shots/chk.mp4 --seconds 6 --check
   node "$S\scripts\record.mjs" index.html --out out/scene-pixel.mp4 --seconds 6 --upscale 2 --gif --gif-upscale 1 --twice --motion
   node "$S\scripts\shot.mjs" index.html --out out/scene-pixel-still.png --t 1.0 --scale 3
   node "$S\scripts\build-single.mjs" index.html --out out/scene-pixel.html
   node "$S\scripts\serve.mjs" --stop --port $env:PX_PORT
   ```

## Windows 注意事项

- 在本机 Windows Chrome 下，pixelcore 内置的 `composite` 着色器在默认 ANGLE D3D11 上可能链接失败，执行 `shot.mjs` / `round.mjs` / `record.mjs` 时必须设置 `$env:PX_GPU = "vulkan"`。
- 交付单文件 HTML 时提醒用户：若默认 Chrome 打开出现黑屏，可直接观看 MP4/GIF，或在 `chrome://flags` 中将 `Choose ANGLE graphics backend` 改为 `Vulkan`。
