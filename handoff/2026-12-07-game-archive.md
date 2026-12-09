# Tactics Studio 交接 · 2026-12-07

在 `E:\pixel_world` 打开新会话，先看[执行计划](<../plans/game-archive-execution-plan.md>)第 4–8 节，再用 `git status --short` 核对工作树。实现和测试目前在同一工作树，包含尚未跟踪的新模块、场景和契约，尚未提交。`.tmp/` 下的浏览器烟测脚本和导出产物仅在本机保留。

## 已实现和验收

- **P2** 网页从固定地图修订发布。Godot 可读取目录、下载并按哈希安装、离线游玩。同名关卡在不同项目间的存档隔离已通过 A → B → A 接缝测试。[发布服务](<../game-archive/server/releases.mjs>) · [玩家入口](<../scenes/StudioProjects.tscn>)
- **P3** 四类素材工作台、地图摆放、等距编辑、移动预览与离线 ZIP 已接通。Chrome 验证过建筑上传、旋转摆放、撤销、保存和下载。Godot 使用版本固定的素材快照，角色锚点和动作帧已覆盖契约。[地图工作区](<../game-archive/src/features/maps/MapWorkspace.tsx>) · [ZIP 安装器](<../scripts/studio/studio_package.gd>)
- **P4** 支持关卡编排、战前分支对话、战役发行和项目规则快照。真实 Node → Godot 接缝验证两个项目各结算两关、切换并恢复、旧版读档以及退出后恢复内置规则。最新技能面板可编辑名称、威力、MP 消耗和冷却，编辑值随本次战役发布固化。接缝验证自定义治疗试算及实际结算均恢复 14 HP、消耗 7 MP、设置 2 回合冷却。技能编辑在未发布时随工作区生命周期，尚无持久草稿。[技能面板](<../game-archive/src/features/campaigns/SkillSnapshotEditor.tsx>) · [战役接缝探针](<../tests/studio_campaign_probe.gd>)
- **P5** 账号、协作者、版本历史、推荐版本、结构化批次和素材生成已接通。状态文件由单个 Node 进程独占写入。生成目前有确定性的本地实现和适配器接口，结果进入草稿库。Windows 正式 EXE 和 PCK 已导出，空档案启动通过。发行预设保留正式角色选择和演出依赖，排除旧地图编辑器与主要测试场景。[工作室说明](<../game-archive/README.md>) · [Windows 发行预设](<../export_presets.cfg>)

## 已跑验证

在 `game-archive/` 执行以下命令（目录由 tactics-studio 改名而来）。全套 304 项通过，其中 3 项使用真实 Godot。生产构建通过，Vite 报 556.58 kB 的 JS 分块体积警告。

```bash
GODOT='D:/Godot/Godot_v4.7.2-stable_win64_console.exe' npm test
npm run build
```

只验 Node → Godot 的三条接缝可运行下列命令。Web 侧技能控件本轮验证到生产构建，技能发布和结算由真实引擎接缝覆盖。[接缝测试](<../game-archive/test/seam_godot.test.mjs>)

```bash
GODOT='D:/Godot/Godot_v4.7.2-stable_win64_console.exe' node --test test/seam_godot.test.mjs
```

## 新窗口从这里续做

1. 优先完成正式 Windows 包验收。重新导出当前工作树，在干净档案下填写临时工作室服务 URL，用浏览器制作的两个剧本验证下载、游玩、存档、切换和离线恢复。已安装匹配的 Godot 4.7.2 Windows x86_64 官方导出模板。此前空档案启动退出码为 0，日志有 `ERROR: Failed to read the root certificate store.`，远程 HTTPS 仍需实测。[执行计划第 7 节](<../plans/game-archive-execution-plan.md#L185>)
2. 完成背景和站位预览、关卡演出配置，以及对话立绘和真实游戏画面对照。涉及游戏画面时按项目 `godot-debug` 流程操作。上次 `json-godot` 为 `host-tools-pending`，预览激活时 Host 尚未观察到 `mcp__godot__runtime_call_method`。[迁移清单](<../plans/game-archive-execution-plan.md#L195>)
3. 原团队 `team_mxcm99wl1ln4a` 使用 `zhipu/glm-5.3`、`max`。交接时没有在跑的成员工单。sidecar 曾多次重启，导致成员显示 `interrupted`，部分工单由 Lead 接管或关闭。续跑先查看团队 DAG 和工作树，再按剩余交付派发。原会话目标 `goal-24f22c33-0114-4d50-9980-461c1a8bdc14` 当前未自动续跑，新窗口以本交接和执行计划为准。
