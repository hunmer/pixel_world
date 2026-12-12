# 入口与启动

> 游戏路径相对 `game/`；宿主命令相对仓库根。

## 引擎入口

- **主场景**：`res://scenes/Campaign.tscn`（`project.godot` run/main_scene；冒险模式默认入口）。
- 运行：`godot --path game`。macOS：`/Applications/Godot.app/Contents/MacOS/Godot`（实测 4.7.1，不在 PATH）；Windows：`D:/Godot/Godot_v4.7.2-stable_win64.exe`（console 版 stdout 全缓冲：管道无输出 ≠ 没输出）。
- **autoload（10 个，project.godot [autoload]）**：SceneArgs、GameSession、CampaignSession、Settings、GameCursor、Sfx（scripts/audio/game_sfx.gd）、Bgm（scripts/audio/game_bgm.gd）、BreakpointRuntimeBridge（addons/breakpoint_mcp，uid 引用）、Panku（addons/panku_console）、LoadingScreen（scenes/LoadingScreen.tscn）。

## 调试启动配置（`config/startup.cfg`）

F5 直跳最近场景；`scripts/scenes/startup_config.gd` 消费。带参运行：`scripts/core/cmd_args.gd` 解析 `--key / --key=value / --no-key`（如 `--battlefield <file>` 显式进某战场、重置战旗档案）。

## 场景表（scenes/ 23 个 .tscn）

| 场景 | 脚本 | 用途 |
| --- | --- | --- |
| Campaign.tscn | campaign_main.gd | **主入口**：存档选择 → 营地 Hub → 关卡 → 出征 → 结算 |
| Game.tscn | game_entry.gd | 战旗会话路由（开发入口）：startup.cfg / 固定战场列表 / 继续与重置 |
| HomeEntry.tscn | home_entry.gd | 游戏入场页：home-background.png 全屏等比 + 纵向菜单（不叠标题文字） |
| Title.tscn | title.gd | 标题界面（背景/音乐经 seed_content_resolver） |
| Battle.tscn | battle.gd | 战棋 B2（无参单挑示例 + 沉浸演出，可切演出背景） |
| StudioProjects.tscn | studio_projects.gd(+_view) | 工作室项目：下载 / 本地同步 / 离线安装记录 / 战斗转场 |
| CharacterCompendium.tscn | character_compendium.gd | 角色图鉴：立绘/职业路线/精灵图动作/语音（extends SrpgView） |
| ImmersiveStage.tscn / ImmersiveStagePreview.tscn | battle/immersive_stage.gd 等 | 沉浸舞台与预览 |
| 5×BattleStage（AncientGrove/BroadleafPath/FlowerMeadow/Forest/PineClearing） | battle/battle_stage_scene.gd | 群系战斗舞台背景 |
| FlowerMeadowBattleTest.tscn | — | 群系舞台战斗测试 |
| SkillTest.tscn / SkillList.tscn | — | 技能自测（44/44）/ 技能列表 |
| DialogueDemo.tscn | dialogue_demo.gd | 对话演示（台词顺序/逐字推进/重播） |
| LightingTest.tscn / Isometric3DTest.tscn | lighting_test.gd 等 | 光照/等距 3D 测试台 |
| LoadingScreen.tscn | — | autoload 加载屏 |
| UIComponentGallery.tscn | ui_component_gallery.gd | UI 组件画廊 |

## 冒险模式启动链（默认主链）

Campaign.tscn 冷启动 → campaign_save_select（多档案）→ campaign_hub（营地）→ campaign_levels（6 关 + 难度）→ campaign_shop / campaign_equipment → 出征：CampaignSession.prepare_battle（先落盘快照+attempt）→ SceneArgs.battle_args{campaign_token} → Battle.tscn → settle_battle(token) 幂等结算 → 回营地。

## game-archive 服务端启动（Node 22.12+）

```bash
cd game-archive && npm ci && npm run dev
# http://localhost:5173（Vite 代理 /api → 默认端口 4318）
# npm run build && npm start：Node 同端口提供页面 + API
```

- `.env`（复制 `.env.example`）：`STUDIO_PORT`（API 端口+代理目标）、`STUDIO_DATABASE`（projects.json 绝对路径）、`STUDIO_MAPS_ROOT`、`STUDIO_PLUGINS_ROOT`。进程环境变量优先。
- 数据根：系统用户数据目录 `pixel_world/game-archive/`（Windows `%APPDATA%%`、macOS `~/Library/Application Support/`）；默认根未创建且仓库有 `server_data/projects.json` 时自动复制。服务仅监听本机，单进程独占写。
- 档案按 UUID 隔离；地图草稿/关卡写 `projects/<projectId>/maps|levels/`。

## 构建导出

`game/export_presets.cfg` 存在；导出流程未在本轮扫描验证（见 docs/roadmap.md）。

## 运行时初始化注意

- 运行态验证先确认已加载新代码；编辑器旧脚本缓存问题 → 清 `.godot/editor` 并重启编辑器（纯 headless/文档改动无需）。
- `dbg_launch` 必传 `scene`（Godot MCP，见根 AGENTS.md 与 `rules/godot-tools-map.md`）。
- game-archive 网页与 API 分属 5173/4318 两端口，联调时确认 Vite 代理生效。
