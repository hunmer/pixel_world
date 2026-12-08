# 素材实体迁移（服务端种子内容单一持有）

> 2026-12-08 起生效。结论：**位图实体只有一份**，由战棋工作室服务端种子内容持有；
> Godot 仓库只保留小型「静态能力」资产（registry/manifest/recipe）。本文是布局契约、
> 消费入口与验证命令的单一事实来源。

## 动机

- 旧布局把同一份位图放两处（Godot `res://assets/…` 经引擎 import；tactics-studio 服务端
  又各自持副本），字节漂移无从约束，导出包体积也随之翻倍。
- 战棋工作室是这些素材的唯一权威发布方（固定档案播种、发布、live 视图），
  服务端持有字节即持有权威；Godot 侧需要的只是「能原位读到字节」。

## 布局契约

| 内容 | 旧位置（已迁移） | 新位置（唯一实体） | 游戏侧保留 |
| --- | --- | --- | --- |
| 16 张角色 64px 图集 | `assets/characters/story_cast/<id>.png` | `tactics-studio/server/seed/content/characters/story_cast/<id>.png` | `assets/characters/story_cast/manifest.json`（帧几何）、`assets/character_art_registry.json`（registry，含 sha256 与 file 名） |
| 中世纪瞭望塔 sheet | `assets/buildings/medieval_watchtower/sheet.png` | `tactics-studio/server/seed/content/buildings/medieval_watchtower/sheet.png` | `assets/buildings/medieval_watchtower/recipe.json`（生成配方留档） |
| 宽敞单层房屋 sheet | `assets/buildings/spacious_house/sheet.png` | `tactics-studio/server/seed/content/buildings/spacious_house/sheet.png` | `assets/buildings/spacious_house/recipe.json`（生成配方留档） |

- `tactics-studio/.gdignore` 覆盖整个目录：种子内容**不经 Godot import**（无 `.import`、
  无纹理流），Godot 消费一律 `FileAccess` 原位读字节。
- registry 的 `sha256` 与迁移后种子字节**零漂移**（`asset_entity_migration` 契约硬校验）；
  老存档/老战场的内容寻址引用因此天然成立。
- 立绘（`assets/characters/busts/`）与表情（`assets/characters/expressions/`）**不在
  本次迁移范围**，仍在游戏侧。

## 消费入口（改了哪几条路径）

| 入口 | 行为 |
| --- | --- |
| `scripts/characters/free_character_sheet.gd` | `default_sheet_dir()` 指向种子内容（globalize 后的绝对路径，目录存在才启用；缺失回退旧 `res://` 包路径便于诊断）；`sheet_path()` 非注入态从该目录解析，`_load_external_texture` 走 FileAccess 解码。 |
| `scripts/assets/builtin_building_assets.gd` / `builtin_house_assets.gd` | `SHEET_PNG` 直接指向种子内容；`ensure()` 的 import 经 `FileAccess.get_file_as_bytes` 原位读（字节 → 哈希 → 用户库登记不变）。导出包未随附该目录时返回 `sheet_source_missing` / `house_sheet_missing`。 |
| `scripts/assets/user_asset_visual_adapter.gd` | 描述符 `image` 兜底映射：历史来源标识 `res://assets/buildings/…` 与迁移后 `res://tactics-studio/server/seed/content/buildings/…` 都映射到种子内容；仍先经 `sha256` 核对再解码，哈希不符给占位（完整性门不变）。 |
| `tools/prepare_building_demo.gd` | `--sheet` 允许前缀扩展为 `res://assets/buildings/` 与种子内容 buildings/（默认取内置 SHEET_PNG）。 |

服务端侧：`tactics-studio/server/seed-builtin.mjs` 以 `contentRoot`（默认
`server/seed/content`，env `STUDIO_SEED_CONTENT` 可注入隔离目录）读取全部素材字节；
角色 descriptor 的 `image` 字段写历史来源标识（纯字符串，不参与读取）。

## 导出包供给（边车包 seed_content.pck）

`res://tactics-studio/` 在 .gdignore 域内：主包（`export_presets.cfg` 的
「Windows Player」预设）**不携带**素材位图实体——这是刻意设计，位图唯一持有方
是服务端种子内容。正式分发用**种子内容边车包**补齐：

- 构建入口：`python3 tools/build_player_pack.py`（`--seed-only` 只出边车）。
  产出 `pixel_world_player.pck`（主包）与 `seed_content.pck`（边车包，与可执行
  文件同目录分发）。边车包构建方式：staging 一个最小工程（复制 seed/content
  树 + 为每个 png 写 `importer="keep"` 旁车 + 专用 SeedPack 导出预设），
  `--export-pack` 产出——keep 旁车让位图以原始字节进包，不经导入管线。
- 运行时挂载：`scripts/studio/seed_content_pack.gd` 的
  `ensure_mounted()`（幂等静态），由消费入口（`default_sheet_dir` /
  `seed_content_building_path` / 两个 builtin `ensure`）自动触发。候选路径顺序：
  `SEED_CONTENT_PCK` 环境变量（测试注入）→ 可执行文件目录 → `res://` → `user://`。
  开发模式源码树自带种子目录，挂载为无操作；`replace_files=false`，不覆盖
  任何既有 res:// 解析。
- 消费兼容：`sheet_texture` 对 res:// 路径在 `ResourceLoader` 不识别（种子位图
  无 .import 重映射）时回退 FileAccess 原字节解码；`seed_content_building_path`
  在纯包运行态（globalize 返回相对路径）显式返回 res:// 形式——FileAccess 与
  DirAccess 对 res:// 与相对路径（按 res:// 解析）均有效。
- 构建脚本内置自检：空工程嵌套 Godot 挂载边车包，断言 FileAccess 字节、SHA-256、
  PNG 解码、ImageTexture 构造，以及私数据负向断言（projects.json / index.mjs /
  main.gd 不得出现在边车包）。
- 契约：`tests/seed_pack_export_contract.gd`（PCKPacker 现场构造边车 + 挂载 +
  消费链触发 ensure_mounted + 开发模式无操作，21 检查）。

## 验证命令

```bash
# 布局 + 完整性 + 消费入口契约（纯 headless）
/Applications/Godot.app/Contents/MacOS/Godot --headless --path . \
  --script res://tests/asset_entity_migration_contract.gd

# 边车包供给契约（PCKPacker + 挂载 + 消费链触发）
python3 tools/run_contracts.py --test seed_pack_export --out .tmp/contract_out

# 正式分发构建 + 内嵌空工程探针自检（字节/SHA/解码/纹理/无私数据）
python3 tools/build_player_pack.py

# 两次真实进程启动：固定档案幂等播种、发布字节与种子内容逐字节一致
node tools/seed_content_e2e_driver.mjs

# 相关契约组回归
python3 tools/run_contracts.py --group user-assets --out .tmp/contract_out
python3 tools/run_contracts.py --group tactics-studio --out .tmp/contract_out

# 服务端全套
cd tactics-studio && npm test
```

## 迁移清单（执行记录）

- `git mv` 16 张角色图集 + 2 张建筑 sheet 至 `tactics-studio/server/seed/content/`，
  同步 `git rm` 各自 `.import`。
- 服务端 `seed-builtin.mjs` 改读 `contentRoot`；`index.mjs` 接 `STUDIO_SEED_CONTENT`。
- 游戏侧消费入口按上表改路径（`free_character_sheet` / 两个 builtin / visual adapter /
  prepare_building_demo）。
- 契约夹具更新：`project_content_context_contract.gd` 的 pack_dir 用
  `default_sheet_dir()`；`studio_local_sync_contract.gd` 的 sheet 夹具源改种子内容路径。
- 新契约 `tests/asset_entity_migration_contract.gd`（manifest 注册，group user-assets）。
- 服务端测试：`seed-builtin.test.mjs` 新增 contentRoot 独立注入用例；
  `seam_godot.test.mjs` 采样图改读种子内容。
- 导出供给（第二轮）：`tools/build_player_pack.py`（主包 + 边车包 + 内嵌探针自检）、
  `scripts/studio/seed_content_pack.gd`（运行时挂载）、`sheet_texture` 的
  FileAccess 回退与 `seed_content_building_path` 的纯包路径形态、
  `tests/seed_pack_export_contract.gd`（manifest 注册，group tactics-studio）。
