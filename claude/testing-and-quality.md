# 测试与质量

> 命令相对仓库根；Windows 本机 godot 在 `D:/Godot/Godot_v4.7.2-stable_win64[_console].exe`（不在 PATH，需 `--godot` 传给 runner 或加 PATH）。

## 测试入口（金字塔）

| 层 | 命令 | 说明 |
| --- | --- | --- |
| 契约统一 runner（默认） | `python tools/run_contracts.py [--test NAME…|--group G|--changed|--all] [--jobs 1-4] [--godot 路径]` | manifest `game/tests/contract_manifest.json`：**83 契约 + 5 探针**；五状态 pass/fail/timeout/environment-skip/executor-error；`--run-env-skip` 强制跑 env-skip 项 |
| 单契约（legacy 直跑） | `godot --headless --path game --script res://tests/<name>_contract.gd` | SceneTree 型，跑完即退 |
| 战斗 CLI | `godot --headless --path game --script res://tools/battle_cli.gd -- --scenario-json '<inline>'` | 退出码 0–4 |
| 批量模拟 | `godot --headless --path game --script res://tools/run_simulations.gd` | addons/godot_autosim 框架（`docs/battle_automation.md`） |
| gdtest 后端 | `python tools/run_contracts.py --backend gdtest` | Rust CLI 持久 worker 试点（tests/gdtest/） |
| Node 单测 | `node --test`（game-archive/server、shared、cli 的 *.test.mjs；根 tools/*.test.mjs） | 服务端/共享 schema/工具链 |
| Python 单测 | `python -m unittest`/`node --test`（tools/slice_*.test.*） | 切片/清单工具 |
| 战棋自测场景 | `scenes/SkillTest.tscn` | 44/44（历史口径）；自动验收限制见 `rules/skill-item-system.md` |

## 基线台账（历史不改写）

| 日期 | 环境 | HEAD | 口径 | 结果 | 日志 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | Windows 4.7.2 | `4300c4a4` + 未提交 torchBrush 改动 | 83 契约 | **pass 76 / fail 3 / env-skip 4** | `.tmp/init_baseline_2026-12-12/` |
| 2026-11-19 | macOS 4.7.1 | `e3df43b` | 旧 110 契约 | pass 105 / fail 0 / env-skip 5 | `.tmp/init_baseline_2026-11-19/` |

### 2026-12-12 失败项（3，均疑与素材迁移中间态/未提交改动相关，待查）

| 契约 | 错误摘要 |
| --- | --- |
| `asset_entity_migration` | `ASSET_ENTITY_MIGRATION_FAIL: no duplicate in assets: buildings/medieval_watchtower/sheet.png`；`legacy watchtower path no longer holds the sheet`——素材迁移断言与盘上状态不一致 |
| `dialogue_demo` | `ERROR: 原立绘已载入且首位角色高亮`——立绘/seed 内容未就位或回归 |
| `ui_components` | `Parse Error: Could not resolve external class member "NAMEPLATE_TEXTURES"/"AVATAR_TEXTURES"/"FRAME_TEXTURES"`——外部类常量解析失败 |

env-skip 4 项含 `user_asset_source_live` 等（依赖本机 HTTP 素材源）。

## Lint / 静态检查

- `tests/ui_contract.gd`：静态扫描业务脚本禁直建 `Button/CheckButton/OptionButton.new()`（PASS 门禁）。
- 地形/素材类契约用固化 SHA-256 快照检测回归（改确定性会挂）。
- game-archive 侧 TypeScript 构建（`npm run build`）+ 每 server/shared 模块自带 .test.mjs。

## 质量风险与观察项

- **battle.gd 2590 行/134 函数**、campaign_session.gd 1248/52：连续增长，拆分建议见 `claude/report.md`。
- **跨端 schema 一致性**：game-archive/shared/*.mjs 与 Godot battlefield_loader 是同一契约的两端实现，改字段必须两边同步改。
- 契约从 110→83：大量旧世界/编辑器契约随子系统删除而清理；manifest 与盘上 97 个 .gd 的对应关系以 `contract_manifest.json` 为准。
- 3 个 fail（上表）在下次提交前应复核——若确由未提交的 torchBrush/迁移改动引入，属预期中间态；否则为回归。
- 拆分护栏沿用：terrain_generation SHA-256 零漂移类快照测试（存档在 docs/plans/split_report_*.md）。
