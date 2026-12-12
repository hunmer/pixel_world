# 「内置战棋内容」素材迁移

固定工作室档案仍叫「内置战棋内容」，UUID 仍为 `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a`。迁移只变更内置媒体的字节来源，不改素材 ID、存档关联，也不重发既有地图版本。

## 哪些文件迁走了

[内置档案素材目录](../game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/)是迁移范围内媒体的唯一受版本控制的字节源。[媒体清单](../game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/media_manifest.json)记录相对路径、字节长度和 SHA-256，供工作室目录、构建与完整性验证共用。

| 媒体 | 内置档案目录（种子根下） |
| --- | --- |
| 角色图集、立绘、表情、设定图 | `characters/story_cast/`、`characters/busts/`、`characters/expressions/`、`characters/turnarounds/` |
| 瞭望塔、房屋图集与变体 | `buildings/` |
| 标题、营地、战斗舞台背景和遮罩 | `bg/` |
| 道具、装备、技能、状态图标 | `ui/items/`、`ui/equipment/`、`ui/skills/`、`ui/status/` |
| 配乐、环境、配音和游戏音效 | `audio/bgm/`、`audio/ambience/`、`audio/voice/`、`audio/sfx/`（通用 UI 音效除外） |

历史工作树缺失的 11 张装备图标从 `2cfbedb6` 的父提交恢复原始字节，直接放入种子目录，不在旧路径落副本。字体、光标、通用 UI 组件图、UI 音效、编辑器预览与注册表/几何/配方 JSON 等不随档案迁移。发布库与本地同步缓存中按哈希保存的版本字节不受本次迁移影响。

## 工作室与游戏如何读取

- 「内置战棋内容 → 素材」同时提供四类可摆放素材与只读「内置媒体」。两者是独立目录；已发布版本继续从对应版本的内容寻址库读取。
- 启动播种向同一个固定档案补齐 11 项地皮和战棋编辑器 `tiles/{trees,plants,decorations}` 的 68 项植物或装饰。地皮 PNG 是 Godot 内置地块的派生图，与地图参考图一起存放在[内置档案 terrain/](../game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/terrain/)；植物直接读取原生贴图，共用的源文件不移动。条目通过 `terrain_*`、`plant_*` 稳定 ID 入库，不覆盖用户版本，不修改现有地图或发布。
- 在地图工作区选「素材摆放」后，地皮写入 `tile_overrides`（仅覆盖外观；通行和地形加成仍由原生地形决定），植物写入 `props`。新发布会按地图引用收录素材快照和字节，玩家无需连回工作室浏览贴图。
- 开发模式下，工作室位于 Godot 工程 `game/` 的同级目录。客户端通过 `FileAccess` 读取 `../game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/` 中的素材字节，按格式解码图像或音频。旧 `res://assets/…` 可作为兼容标识。旧建筑来源标识（含 `res://tactics-studio/…` 历史前缀）仍经过 SHA-256 校验，字节不匹配时使用占位。
- `STUDIO_SEED_CONTENT` 可为工作室服务（播种和内置媒体目录）指定其他种子根；它不改变 Godot 源码模式使用的仓库路径。

## 正式分发

[构建脚本](../tools/build_player_pack.py)生成 `pixel_world_player.pck` 和 `seed_content.pck`（`--seed-only` 只生成边车）。边车收录清单列出的媒体及清单本身，从项目素材目录读取原始字节，沿用 `res://game-archive/server/seed/content/` 作为包内路径和旧地图来源标识。构建会用独立 Godot 工程挂载并检查每项的长度和哈希。把边车放到 Windows 玩家可执行文件旁，由[挂载器](../game/scripts/studio/seed_content_pack.gd)自动加载。已有玩家包升级时应同时更新客户端和边车。

```bash
godot --headless --path game --script res://tools/export_studio_terrain.gd -- --check
python3 tools/run_contracts.py --test asset_entity_migration seed_pack_export
python3 tools/build_player_pack.py --godot /path/to/godot
npm --prefix game-archive test
npm --prefix game-archive run build
node tools/seed_content_e2e_driver.mjs
```
