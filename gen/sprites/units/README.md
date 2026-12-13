# 完整 72 帧战斗单位 NPC 清单（`gen/sprites/units/`，`384×832` · 6×13 · `64×64`/格）

从 `/Users/Zhuanz/Documents/sync/ai-characters/2d角色三视图/` 裁切单人三视图（保存于 `gen/refs/units/`），由 `/octopath-sprite-sheet-72` 生成完整 **72 帧（Sheet A 战斗/待机/受击/攻击/互动 + Sheet B 三向走跑）**，与 `gen/sprites/` 中 17 套主线有名角色的 `frames64_384x832.png` 格式 100% 兼容。

## 战斗单位清单（6 类）

| # | ID | 阵营 / 兵种定位 | 来源三视图 | 72 帧完整精灵图（384×832 RGBA） | 暗底 2× 预览 | `borderHaloPct` |
| ---: | --- | --- | --- | --- | --- | ---: |
| 1 | `unit_imperial_soldier` | 帝国/常规红袍步兵 | `NPC-士兵.webp` (3×3, r0,c2) | `unit_imperial_soldier/unit_imperial_soldier_frames64_384x832.png` | `unit_imperial_soldier/unit_imperial_soldier_frames64_2x_dark_preview.png` | `0.0%` |
| 2 | `unit_imperial_halberdier` | 帝国重甲戟兵 | `戟兵halberdier-重甲.webp` (3×3, r1,c0) | `unit_imperial_halberdier/unit_imperial_halberdier_frames64_384x832.png` | `unit_imperial_halberdier/unit_imperial_halberdier_frames64_2x_dark_preview.png` | `0.0%` |
| 3 | `unit_heavy_knight` | 精英重装板甲骑士 | `将军general-重甲.webp` (3×2, r0,c0) | `unit_heavy_knight/unit_heavy_knight_frames64_384x832.png` | `unit_heavy_knight/unit_heavy_knight_frames64_2x_dark_preview.png` | `0.0%` |
| 4 | `unit_theocracy_cleric` | 神权国白袍圣裁司祭 | `祭司cleric-男性.webp` (3×3, r0,c1) | `unit_theocracy_cleric/unit_theocracy_cleric_frames64_384x832.png` | `unit_theocracy_cleric/unit_theocracy_cleric_frames64_2x_dark_preview.png` | `0.0%` |
| 5 | `unit_crossbowman` | 轻装弓弩手 | `弩手crossbowman-男性.webp` (3×3, r0,c0) | `unit_crossbowman/unit_crossbowman_frames64_384x832.png` | `unit_crossbowman/unit_crossbowman_frames64_2x_dark_preview.png` | `0.0%` |
| 6 | `unit_bandit_raider` | 荒野山匪 / 劫掠者 | `NPC2-山匪.webp` (3×3, r0,c0) | `unit_bandit_raider/unit_bandit_raider_frames64_384x832.png` | `unit_bandit_raider/unit_bandit_raider_frames64_2x_dark_preview.png` | `0.0%` |
