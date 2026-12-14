# PIXELFX_LICENSE.md — game-archive/tools 烘焙产物的许可与出处

`pixelfx-bake.mjs` 的渲染源是本机 vendored 的 [pixelfx-studio](https://github.com/patch-gg/pixelfx)
（`game-asset-canvas` 仓库内 `src/vendor/pixelfx-studio/`，`pixelfx@0.3.1`，MIT）。
烘焙产物（描述符内嵌的 PNG atlas / GIF 缩略图）由该 MIT 源码的确定性渲染管线生成，属其衍生作品，
随本仓库按同一 MIT 条款提供。

## 1. pixelfx 上游 MIT License（原文）

```text
MIT License

Copyright (c) 2026 Patch
Copyright (c) 2026 Hugo Duprez

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. pixelfx 上游 NOTICE（原文，出处声明）

```text
# Notices

**Hugo Duprez.** `src/core/sim.js` and the effects that say so at the top of their file adapt Sprite Fusion's
open-source pixel art VFX (https://www.spritefusion.com/pixel-art-vfx), Copyright (c) 2026 Hugo Duprez, MIT License.

**Hollow Crown.** `src/core/act.js` adapts how Hollow Crown plays its skills (poses on 12 fps steps, hit-stops, the springy
straw target), from
https://github.com/rehan-remade/hollow-crown, Copyright (c) 2026 rehan-remade, MIT License.

**Patch Pixel.** The font in `gallery/fonts` is Patch's own and is not covered by this repository's MIT license. See
`gallery/fonts/NOTICE.md`.
```

本烘焙不使用 gallery 字体（渲染走 `bg:'none'` + `actor:false`，无文字 UI）。

## 3. 六款特效的逐款适配来源（源文件头声明）

| 烘焙 ID | pixelfx id | 适配来源（文件头声明） |
| --- | --- | --- |
| fx_sword_slash | melee/sword-slash | 弧光/拖尾/闪光/火花配方适配 Sprite Fusion [slash](https://www.spritefusion.com/pixel-art-vfx/slash)，© 2026 Hugo Duprez，MIT |
| fx_flame_pillar | fire/flame-pillar | 火团/烟/火花/碎屑/地环配方适配 Sprite Fusion [explosion](https://www.spritefusion.com/pixel-art-vfx/explosion) 与 [holy light](https://www.spritefusion.com/pixel-art-vfx/holy-light)，© 2026 Hugo Duprez，MIT |
| fx_frost_nova | ice/frost-nova | pixelfx 原创配方（文件头无适配声明；核心 sim.js 的 Sprite Fusion 通用声明仍适用） |
| fx_lightning_strike | lightning/lightning-strike | 先导/回击/冷却通道/焦痕跟随 Sprite Fusion [lightning](https://www.spritefusion.com/pixel-art-vfx/lightning)，© 2026 Hugo Duprez，MIT |
| fx_heal | holy/heal | pixelfx 原创配方（同上，核心通用声明适用） |
| fx_shield_block | holy/divine-shield | pixelfx 原创配方（同上，核心通用声明适用） |

## 4. 出处与再生成

- vendored 位置：`https://github.com/hunmer/game-asset-canvas` → `src/vendor/pixelfx-studio/`（git commit 记录在各次
  烘焙的 `manifest.json → fxSource.gitCommit`）。
- 上游：`https://github.com/patch-gg/pixelfx`（`pixelfx@0.3.1`，MIT）。
- 再生成命令（字节可复现，见 `PIXELFX.md`）：

  ```bash
  node game-archive/tools/pixelfx-bake.mjs --fx-root <pixelfx-studio 目录> --out <输出目录>
  ```

- 量化说明：烘焙把 RGBA 渲染量化为 ≤255 色索引 PNG（中位切分 + 逐索引 tRNS alpha），属无损管线外的有损压缩步骤，
  相对原始渲染的合成 PSNR ≥ 34dB（每款实测值在 `manifest.json`）。

## 5. 技能扩充 23 款特效的逐款适配来源（`--skills`）

仅视觉素材，不含音轨（`effect.audio` 为空）。`--skills` 路径同样不叠加或烘焙 stock actor；
life-steal / thunderclap 源会读取 `o.actor` 像素，烘焙时传入空 actor 以只保留特效本身。
复跑命令（默认输出 `.tmp/skill-fx`）：

```bash
node game-archive/tools/pixelfx-bake.mjs --skills
```

事件帧为所选 fps 下实测能量峰值（从 0 计）；`封喉`（shadowstep-execution）从源动画 0.36s 起裁剪，
事件帧按裁剪后的图集编号。pivot 以事件帧实际亮区校准（环绕/地面中心特效保持源 origin）：

| 烘焙 ID | pixelfx id | 适配来源（文件头声明） |
| --- | --- | --- |
| fx_crit_hit | impacts/crit-hit | impact 配方适配 Sprite Fusion [impact](https://www.spritefusion.com/pixel-art-vfx)，© 2026 Hugo Duprez，MIT |
| fx_acid_splash | nature/acid-splash | blood 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_double_slash | melee/double-slash | slash 配方适配 Sprite Fusion [slash](https://www.spritefusion.com/pixel-art-vfx/slash)，© 2026 Hugo Duprez，MIT |
| fx_spin_slash | melee/spin-slash | slash 配方适配 Sprite Fusion [slash](https://www.spritefusion.com/pixel-art-vfx/slash)，© 2026 Hugo Duprez，MIT |
| fx_shield_bash | impacts/shield-block | shield 与 glancing sparks 配方适配 Sprite Fusion [shield](https://www.spritefusion.com/pixel-art-vfx)，© 2026 Hugo Duprez，MIT |
| fx_ground_slam | impacts/ground-slam | explosion 配方适配 Sprite Fusion [explosion](https://www.spritefusion.com/pixel-art-vfx/explosion)，© 2026 Hugo Duprez，MIT |
| fx_scythe_reap | melee/scythe-reap | slash、ice/poison 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_heavy_cleave | melee/heavy-cleave | slash、impact、explosion 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_dagger_flurry | melee/dagger-flurry | slash 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_shadowstep_execution | shadow/shadowstep-execution | pixelfx 原创配方（文件头无适配声明；核心 sim.js 的 Sprite Fusion 通用声明仍适用） |
| fx_thrust | melee/thrust | dash、sparkle 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_spear_sweep | melee/spear-sweep | slash、explosion 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_blunt_hit | impacts/blunt-hit | explosion 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_aura_burst | arcane/aura-burst | holy pillar 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_hit_spark | impacts/hit-spark | impact 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_heavy_landing | impacts/heavy-landing | explosion 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_feather_burst | holy/feather-burst | pixelfx 原创配方（文件头无适配声明；核心 sim.js 的 Sprite Fusion 通用声明仍适用） |
| fx_meteor | fire/meteor | explosion 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_thunderclap | lightning/thunderclap | lightning、explosion 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_heal_aoe | holy/heal-aoe | pixelfx 原创配方（文件头无适配声明；核心 sim.js 的 Sprite Fusion 通用声明仍适用） |
| fx_healing_bloom | nature/healing-bloom | heal 配方适配 Sprite Fusion，© 2026 Hugo Duprez，MIT |
| fx_life_steal | shadow/life-steal | pixelfx 原创配方（文件头无适配声明；核心 sim.js 的 Sprite Fusion 通用声明仍适用） |
| fx_grand_cross | holy/grand-cross | pixelfx 原创配方（文件头无适配声明；核心 sim.js 的 Sprite Fusion 通用声明仍适用） |


## 音效来源

音频独立于上游 PixelFX 图集。使用 LibTV 画布 `8f05da05e6c942508e62ce7b4fd35806` 中的 Seed Audio 1.0 音效模式生成。以下为裁剪和混音后的单声道成品，采样率 24 kHz。采样偏移从音轨开始计算。

| 文件 | LibTV 节点 | 冲击采样偏移 |
| --- | --- | --- |
| sword_slash.wav | a-ER0IMr8nZE | 0 |
| flame_pillar.mp3 | a-bAtEDxpupi | 0、34000 |
| frost_nova.wav | a-6M7VqFRUgy | 0 |
| lightning_strike.wav | a-houOvqvSZn | 0、12000、18000 |
| heal.wav | a-SBgQop8jVn | 0、15000 |
| shield_block.wav | a-VX187hYcwO | 0 |
