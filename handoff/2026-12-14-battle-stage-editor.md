# BattleStage 统一渲染与场景素材编辑器交接

2026-12-14 · 工作分支 `main` · 写交接时 HEAD 为 `0083c8fc`

## 接手状态

本轮功能已实现，**仍在工作区，尚未提交**。先看 `git status --short`，新文件不会出现在普通 `git diff` 里。工作区同时有技能、特效、剧情和实时发布数据等其他改动，部分与本功能共用文件。保留现状，按文件和变更块区分，避免整库还原或打包提交。

用户明确取消旧关卡兼容。关卡填写的 `backdrop` 必须引用同项目的 `kind=stage` 素材，发布后由关卡的 `user_assets` 快照解析。缺少引用时报错，即使 ID 恰好是内置预设也一样。留空使用默认花海。不要恢复按关卡 ID 查旧场景文件的逻辑。

指定项目 `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a` 的 [素材库](../game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json) 已写入并通过 API 回读 5 个场景，无需重复导入。服务启动后可直接打开[松林空地](http://127.0.0.1:4318/?project=2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a&view=asset-editor&asset=pine_clearing)。

## 实现入口

- [统一场景](../game/scenes/BattleStage.tscn) 和 [渲染脚本](../game/scripts/battle/battle_stage_scene.gd) 取代 5 个独立场景和森林模板。两端共用[预设 JSON](../game/data/battle_stages.json)，[场景校验](../game-archive/shared/stages.mjs) 定义参数范围。预设图复用项目种子内容，自定义图片按 SHA-256 存储和发布。
- [场景表单](../game-archive/src/features/assets/editor/StageAssetEditor.tsx) 负责预设、图片、风场、相机和站位。[交互预览](../game-archive/src/features/assets/editor/StageWorkbench.tsx) 负责拖拽和遮罩笔迹。[WebGL 适配](../game-archive/src/features/assets/editor/stageWind.ts) 直接复用 Godot 两份风场着色器，修改 shader 声明后需检查网页编译与实际播放。
- [关卡表单](../game-archive/src/features/campaigns/CampaignLevelForm.tsx) 的「胜利与演出 → 演出背景」使用 [AssetPickerDialog](../game-archive/src/features/assets/AssetPickerDialog.tsx)。服务端保存、地图测试、发布和实时同步分别见 `game-archive/server/` 下的 `levels.mjs`、`maps.mjs`、`releases.mjs`、`live-sync.mjs`。
- [测试场景按钮](../game-archive/src/features/assets/editor/AssetEditorShell.tsx) 通过 [素材接口](../game-archive/server/assets.mjs) 和 [Godot 启动器](../game-archive/server/godot-preview.mjs) 将当前表单快照和素材根传给 [沉浸舞台预览](../game/scripts/scenes/immersive_stage_preview.gd)。共用特效试玩入口，相关背景见 [PixelFX 交接](2026-12-14-pixelfx-immersive-preview.md)。

## 操作边界

上传文件、点击「应用遮罩」会立即写入项目。遮罩在应用前是本地草稿，支持撤销和放弃，切换素材会丢失笔迹。草稿未处理时禁止保存和启动 Godot。站位、风场、相机和移除纹理需要另点「保存素材」。有写入的测试优先使用临时项目。

森林可画树冠和前景草遮罩，自定义背景不沿用预设遮罩。花海使用自动识别，原版舞台复用地板。网页动态背景要求 WebGL 2，不可用时回退静态图。编号位置是网格示意，尚未复刻 Godot 相机投影。

## 验证与下一步

- 前一轮网页与服务端相关测试 188 项通过，Godot 的 `stage_backdrop`、`studio_install`、`immersive_battle_integration` 契约通过。按 [AGENTS.md](../AGENTS.md) 从仓库根逐个运行，例如 `python3 "tools/run_contracts.py" --test stage_backdrop`。
- 最后一轮网页改动后，在 `game-archive/` 运行 `npm run build` 成功，以下 10 项测试通过。未重跑全量测试。

```sh
node --test "server/stages.test.mjs" "src/features/assets/AssetPickerDialog.test.mjs" "shared/stages.test.mjs"
```

- 临时项目 Chrome 实测了松林动态画面变化、拖拽吸附、绘制和撤销、清空再画、上传并重载遮罩、花海暂停和调参。临时测试脚本未入库，测试服务未挂接实时通知。未从浏览器实际点击「测试场景」做最终画面对照。
- 若用户继续优化，先对照网页与 Godot 的相机投影和脚点，关注 [immersive_stage.gd](../game/scripts/battle/immersive_stage.gd) 的 `_center_camera`。真实角色精灵预览、多层景深均为候选方向，尚未确认优先级。

## 建议技能（suggested skills）

- 需要 Godot 运行态、画面或断点验证时，先调用 [godot-debug](../.dsh/skills/godot-debug/SKILL.md)，按项目规则选择验证方式。纯契约测试无需激活 MCP。
- 若后续涉及创作新背景，按需调用 [hd2d-battle-scene](../.agents/skills/hd2d-battle-scene/SKILL.md)。仅调整编辑器代码时无需生成图片。
