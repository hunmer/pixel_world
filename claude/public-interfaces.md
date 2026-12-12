# 对外接口

> 游戏路径相对 `game/`；game-archive 相对仓库根。输入映射与 autoload 契约以 `project.godot` 与源码头注释为准。

## 玩家输入映射（project.godot [input]）

- **战斗（battle.gd + project.godot [input]）**：移动/攻击/技能/物品/待机/取消、回合结束、镜头旋转（4 正交角度）、行动历史【记录】Tab、快进演出等（键位以 input 段为准）。
- **冒险模式（campaign_* 屏）与标题**：鼠标/键盘导航（Pixel* 组件焦点流）。
- **调试启动快捷键**：`startup_config.gd` 消费 startup.cfg；Game.tscn 侧固定战场列表选择。
- 旧世界探索按键（P 就地战斗 / O 选 JSON 战场）已随世界引擎删除——JSON 战场入口改走 Game.tscn 列表 / `--battlefield` 参数 / studio 安装内容。

## 跨场景代码契约

### `SceneArgs`（autoload）— 唯一的跨场景传参通道

`battle_args`：campaign 出征带 `campaign_token`；studio 章节带安装内容引用；显式战场带 battlefield 路由。详情以 `scripts/scenes/scene_args.gd` 头注释为准。

### `GameSession`（autoload）— 战旗会话路由与持久化

固定战场列表（继续/进入/重置）、战斗入口参数准备、`commit()` 逐战场旧存档（`user://battle_saves/`）。

### `CampaignSession`（autoload，1248 行）★ 冒险模式会话

档案生命周期、prepare_battle（快照+attempt 先落盘）、`settle_battle(token)` 幂等、奖励/掉落（独立 RNG，种子=战场 id+出征令牌）、`level_ups` 升级差分、限购（周期=completed_levels.size()）、难度（campaign_difficulties.json：default/presets/axes/levels/options）。权威契约 `docs/campaign_loop.md`。

### `Settings`（autoload）— 用户偏好

`battle_inline_mode`（B1/B2，JSON 战场固定 B2）、`battle_immersive_presentation`（沉浸舞台开关）等；`user://settings.cfg` 持久化。

### 表现层 autoload

`Sfx`/`Bgm`（scripts/audio/）、`GameCursor`、`LoadingScreen`。

## Studio 客户端接口（scripts/studio/）

- `StudioClient`（Node 子节点，UI 挂载）：
  - `await fetch_catalog(base_url)` / `await install_release(base_url, server_id, project_id, version)` / `cancel()`
  - 离线：`list_installed(server_id)` / `load_installed_chapter(server_id, project_id, version)`
  - REST 三端点：`GET /api/v1/catalog`、`GET /api/v1/catalog/:projectId/releases/:version/manifest`（不可变清单 v1）、`GET /api/v1/blobs/:sha256`
  - signal `download_progress(current, total, path)`；限响应 256KB/超时 15s/UUID 严校验
- `StudioInstaller.install`：同步安装，fetch Callable 只从 blob 缓存取字节（网络层不进安装层）。
- `seed_content_resolver`：内置 seed 内容（game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/）解析，14 文件消费（title 等）。
- `studio_local_sync`：本机数据根直挂（默认根有数据免手动同步）。
- `studio_dialogue` / `studio_unit_visual`：对话与单位视觉表现消费。

## game-archive 服务端 HTTP（server/*.mjs，本机监听）

模块化路由（app.mjs 装配）：projects / maps（草稿+发布）/ levels / story / stages / releases（不可变 manifest + blob）/ media-library / resource-tree / access（权限）/ live-sync（WebSocket 实时同步）/ godot-preview（Godot 地形预览）/ editor-plugins / generations / trash / seed-builtin / seed-placeables / map-bundle-seed / legacy-map-document。数据模型见 `game-archive/README.md` 与 `plans/game-archive-execution-plan.md`。

## 共享 schema（game-archive/shared/*.mjs）

前后端共享：`battlefield.mjs`（战场 JSON schema，Godot battlefield_loader 的网页侧对偶）、`block_layout.mjs`、`dialogue.mjs`、`stages.mjs`、`storyGraph.mjs`、`terrainColors.mjs`、`aiBatch.mjs`、`paging.mjs`——改字段两边同步，带 .d.mts 与 .test.mjs。

## 归档插件协议（iframe 隔离）

静态网页构建产物 + 根目录 `plugin.json`（apiVersion:1 / id / label / entry）；安装到当前档案（≤2000 文件、32MB）或公共 `plugins/<id>/`（STUDIO_PLUGINS_ROOT）。入口 URL 提供 `projectId` 参数；平台登录凭据与档案写接口**不**经插件协议暴露。`srpg-map` 为内置战旗地图编辑器插件 id。

## UI 组件库（ui/）

- `ui/components/`：28 个 Pixel* 组件（button/check_button/dropdown/option_button/line_edit/text_area/spin_box/slider/tabs(+vertical)/frame/panel/popup/ninepatch_frame/grid/h_box/v_box/margin/center/scroll/icon/image/nameplate/avatar_frame/progress_bar/audio_player/video_player）。
- `ui/srpg/`：SRPG 子库——srpg_button/frame/screen/view/minimap/portrait(+gdshader)/magic_circle/combat_forecast/forecast_gauge/progress_bar/ring_avatar/battle_hud/assets/ui（SrpgUi 装配工厂：不在业务层创建样式）+ views/。
- token 唯一实现 `ui/theme/component_theme.gd`；规范根 `DESIGN.md`。

## 战斗自动化 CLI（tools/battle_cli.gd）

```bash
godot --headless --path game --script res://tools/battle_cli.gd -- --scenario-json '<inline>'
# 退出码 0–4；scenario 含 battlefield/seed/factions{mode:ai}
```

## 统一契约测试 runner（tools/run_contracts.py）

`python tools/run_contracts.py [--test NAME…|--group G|--changed|--all] [--jobs N] [--timeout s] [--out dir] [--backend native|gdtest] [--godot 路径] [--run-env-skip] [--junit]`。manifest：`game/tests/contract_manifest.json`（83 契约 + 5 探针）。五种状态：pass/fail/timeout/environment-skip/executor-error。

## 批量战斗模拟（tools/run_simulations.gd + simulation_batch.gd）

addons/godot_autosim 框架；adapter/bot/runner/report 见 `docs/battle_automation.md`。

## JSON 战场加载契约（scripts/core/battlefield_loader.gd）★ loader 是唯一权威校验点

- 静态严校验：非法整卡拒绝（不部分加载）；声明式 `victory`（rout/defend_turns/seize）与 `reinforcements`（按回合波次）。
- `BuildingLayout` 是编辑器保存与 loader 共用的占用/重叠唯一校验实现。
- 建筑素材契约（`assets/buildings/*/recipe.json`）：4:1 四方向 sheet、footprint 1..8、SHA-256 固化 `docs/building_assets.md`。
- `user://battlefields/` 放 game-archive 导出的战场 JSON（唯一文件名避免与内置同名冲突；见 game-archive/README.md「编辑战场并进入游戏」）。
