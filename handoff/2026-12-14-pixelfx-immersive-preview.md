# PixelFX 素材与沉浸式战斗试玩交接

2026-12-14 · 验收版本 `40790c22`

## 当前状态

内置战棋档案 `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a` 导入前有 333 条素材。增量导入了剑击斩痕、火焰立柱、霜寒新星、雷霆轰击、治疗辉光、圣盾守护及对应的六个演示技能。导入后回读共 345 条，原有记录未变。素材库见 [library.json](../game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json)。

- [火焰立柱特效](http://127.0.0.1:4318/?project=2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a&view=asset-editor&asset=fx_flame_pillar) 的预览器下方有「在 Godot 测试」。已建档的特效可直接测试尚未保存的动画，无需绑定技能。临时快照随预览进程退出清理。
- [火焰立柱演示技能](http://127.0.0.1:4318/?project=2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a&view=asset-editor&asset=demo_flame_pillar) 通过 `effectId` 引用特效。直接运行 [ImmersiveStagePreview.tscn](../game/scenes/ImmersiveStagePreview.tscn) 时默认无特效，可刷新技能、选择命中特效并开始战斗。网页快照启动时自动演出一次，可手动重播。
- 本次验收范围为独立预览场景。演示技能只影响画面，未改战斗结算。

## 实现索引

| 提交 | 入口与约束 |
| --- | --- |
| `aad4bf6f` | [素材工作区](../game-archive/src/features/assets/AssetEditorWorkspace.tsx)、[技能编辑器](../game-archive/src/features/assets/editor/SkillAssetEditor.tsx)、[共用动画校验](../game-archive/shared/pixel_effect.mjs)。网页和 Godot 播放同一份预烘焙图集。原始 JS 算法变更后需重新烘焙，操作见 [PixelFX 导入说明](../game-archive/tools/PIXELFX.md)。 |
| `1dff5178` | [特效编辑器](../game-archive/src/features/assets/editor/EffectAssetEditor.tsx) → [预览接口](../game-archive/server/assets.mjs) → [Godot 启动器](../game-archive/server/godot-preview.mjs) → [独立场景脚本](../game/scripts/scenes/immersive_stage_preview.gd)。HTTP 204 表示进程已启动，播放结果由场景契约验证。 |
| `40790c22` | [舞台投影](../game/scripts/battle/immersive_stage.gd)、[角色可见身高](../game/scripts/iso/unit_sprite.gd)、[特效播放器](../game/scripts/battle/pixel_fx_player.gd)。图集 Pivot 对齐角色脚底，等比倍率为屏幕可见身高除以 64，排除血条间距。初帧和后续帧均按目标及相机更新。 |

## 验收记录

从仓库根目录运行，Godot 可执行文件路径按本机安装位置指定。

```sh
python3 tools/run_contracts.py --test immersive_stage_fx_real studio_effect_preview immersive_stage_fx immersive_stage immersive_battle_integration battle_presentation_hooks --godot /Applications/Godot.app/Contents/MacOS/Godot
```

- 隔离其他未提交改动后，六项契约全部通过。战役脚本的类型推断错误修复后，当前工作区复跑 `immersive_stage_fx_real`、`immersive_battle_integration`、`battle_presentation_hooks` 三项均通过。
- [真实素材契约](../game/tests/immersive_stage_fx_real_contract.gd) 使用相机独立投影脚点、扫描立绘可见头顶，检查脚点误差小于 2 px、缩放误差容限 5%（最小绝对容差 0.01）、镜头平移与缩放、角色放大 1.5 倍、末帧及跳过清理。[网页快照契约](../game/tests/studio_effect_preview_contract.gd) 覆盖自动播放、自然播完、重播及异常快照。
- 网页素材测试 153 项通过，素材接口、地图和 CLI 测试 45 项通过，类型检查及生产构建通过。此前网页全量测试仍有 5 项失败，涉及 CLI 契约、关卡与缺失的地图夹具。
- Godot 验收使用 headless 自动化与投影数值。脚底和尺寸修正后未做图形窗口人工观感验收。

## Suggested skills

- `game-archive-cli` 用于档案素材查询、增量导入和回读。
- `godot-debug` 用于独立场景运行态、画面和断点验证。
