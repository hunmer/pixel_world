# 战棋工作室 → Godot｜发布、读档与资源加载速查

相关计划见[Godot 内容分发 SDK 与开发环境战场热更新执行计划](plans/godot_content_sdk.md)。

**工作室发布战役内容，Godot 在本机保存玩家进度。** 想让远程玩家拿到新内容，发布并确认推荐版本。想在同机预览已发布关卡的草稿，重新打开本地同步档案即可。排查进度丢失时，先核对服务器、项目和版本。

```text
工作室勾选关卡 → Node 合并地图与关卡、校验规则、收集素材
               ├─ 发布数字版本 → catalog + manifest + 共享 blobs → HTTP 下载 / ZIP 导入 / 本地指定版本
               └─ 推荐版的关卡列表 + 当前草稿 + 推荐版规则 → live → 本地同步
两路汇合 → CampaignSession 绑定战役和规则 → 读取本机进度 → 按关卡 source 加载战场 → 渲染
```

## 1. 先找对数据目录

以下用 `D` 表示服务端 `projects.json` 所在目录，`P` 表示项目 ID，`V` 表示数字版本。Godot 的 `res://` 对应仓库 `game/`，`user://` 是客户端用户数据目录。

- 当前工作区的 `game-archive/.env` 设有 `STUDIO_DATABASE=game_data/projects.json`，因此通常 **D = `game-archive/game_data/`**。相对路径从 `game-archive/` 算起。未配置时走系统用户数据目录，首次初始化可从 `server_data/` 复制。项目所有者可用 `GET /api/v1/projects/P/storage` 查看实际路径。
- Godot 工作室页可填数据根的绝对路径，选包含 `projects.json` 的目录。启动时会读取已保存的本地路径。自动选择时优先看 `STUDIO_SYNC_ROOT`，再找同仓库有 `releases/server.json` 的 `game_data/`，最后用系统用户数据目录。HTTP 地址默认 `http://127.0.0.1:4318`。

| 要查什么 | 默认磁盘位置 |
| --- | --- |
| 项目列表、服务器身份 | `D/projects.json`、`D/releases/server.json` |
| 地图与关卡草稿 | `D/projects/P/maps/`、`D/projects/P/levels/` |
| 版本记录、推荐指针 | `D/releases/P/catalog.json` 中的 `releases`、`recommendedVersion` |
| 固定发布版清单与文件字节 | `D/releases/P/releases/V/manifest.json` → `D/releases/blobs/<sha256>` |
| 本地实时清单与文件字节 | `D/releases/P/live/manifest.json` → `D/releases/P/live/blobs/<sha256>` |

**清单中的 `path` 是包内逻辑路径。** 例如要看第一关，在对应清单的 `files` 中找 `campaign/levels/1.json`，取其 `sha256`，打开上表对应的无扩展名文件。修改应从草稿或源素材入手，直接改 blob 会破坏哈希校验。

## 2. 服务端怎么发布

1. 工作室按列表顺序收集勾选的关卡，调用 `POST /api/v1/projects/P/campaign-releases`，提交 `levelIds` 和可选的 `content`。当前地图页有技能快照时会传入 `content.skills`。
2. 服务端按关卡的 `mapId` 找地图，用 `compileLevel()` 合并草稿，校验战场、对白和奖励。再收集引用素材，归一化职业、技能、物品、装备、商店表。缺省规则表取内置值，缺省角色表由客户端使用内置注册表。
3. 生成战役入口 `campaign/campaign.json`、各关 `campaign/levels/<序号>.json`、规则快照 `campaign/content.json`，有素材时附带 `assets/library.json` 和图片等文件。先存字节，再写清单和目录。新版本自动成为推荐版。关卡修订、顺序、依赖和内容指纹均匹配时复用旧版，**复用不会自动切回该推荐版**。手动切换走 `PUT /api/v1/projects/P/recommended`。
4. 发布、切换推荐版及地图、关卡、素材保存会触发 `live` 重建。它沿用推荐版的关卡列表，按当前草稿重编，跳过缺失或无效关卡。**新增关卡要纳入列表、修改规则快照，都需要重新发布。** 普通保存不改数字版本。默认情况下，已打开的本地会话持有旧清单，重新进入档案才读取新清单。开发模式的例外见下文。

## 3. 客户端怎么读档

主入口 [Campaign.tscn](../game/scenes/Campaign.tscn) → [campaign_main.gd](../game/scripts/scenes/campaign_main.gd)。冷启动只恢复上次选中的项目及来源，成功后把项目 ID 传给 [Game.tscn](../game/scenes/Game.tscn)，在标题菜单选择开始、继续或读档。首次启动、原项目不可用或主动切换时走 [StudioProjects.tscn](../game/scenes/StudioProjects.tscn) → [studio_projects.gd](../game/scripts/scenes/studio_projects.gd)。

| 入口 | 读取顺序 |
| --- | --- |
| 本地同步 | `catalog()` 列项目，`load_project()` 未指定版本时优先可用的 `live` 清单，否则取推荐版。指定版本时直接读该版。原位校验并读取，无需安装。 |
| HTTP 下载 | `GET /api/v1/catalog` → `GET /api/v1/catalog/P/releases/V/manifest` → 复用缓存或旧版文件 → 缺失项走 `GET /api/v1/blobs/<sha256>`。缓存位于 `user://studio_cache/blobs/`。 |
| 离线 ZIP | `GET /api/v1/catalog/P/releases/V/package.zip` 导出。客户端从 ZIP 读取清单和文件，复用 HTTP 的安装逻辑。 |

安装器校验清单、文件大小、哈希和战役入口，写入 `user://studio_projects/<服务器>/<项目>/versions/<版本>/`，成功后更新项目下的 `installed.json` 和激活版本。工作室刷新安装列表或恢复已安装项目时，校验最高数字版本，再删除同服务器同项目的旧战役版本目录和登记。地址与启动偏好在 `user://studio_projects.cfg`。

三条路径最终进入 `CampaignSession.open_studio_campaign()`。它用 `GameContentContext` 应用规则快照，向 `CampaignConfig` 注册关卡加载函数。选关时按 `levels[].source` 调用本地 `load_level()` 或安装版 `load_campaign_level()`，由 `BattlefieldLoader` 解析成战场数据 `chapter`。

**玩家进度**默认保存在 `user://campaign_saves/studio/<scope>/`。`scope` 是 `JSON.stringify([server_id, project_id])` 的 SHA-256。同项目的 `live` 和数字版本共用进度。旧版目录由 `_migrate_saves()` 迁入，保留原目录的 `.migrated` 备份。剧情已读标记另存同目录的 `<stem>.story.json`。

**开场剧情**由 `campaignOpening()` 从画布取第一个含视频或对话的分组，将流程和所需对话写入 `campaign.json` 的 `opening`，视频按哈希放在 `campaign/videos/`。实时同步在保存剧情后重建，固定版本需要重新发布。未配置地图的分组播完后沿 `transitions` 进入下一章，多条出线时由玩家选择。遇到地图分组时，播完该组后按地图 ID 匹配已发布场景或战斗关卡。旧存档仅看完序章时可从下一章继续。编辑器运行旧包时，若缺少开场或后续分组，仅从相同服务器和项目的实时清单补读，不替换关卡或规则。导出包不读取本地草稿。

## 4. 资源如何变成画面

- **项目素材**沿着「关卡引用的素材 ID → `chapter.user_assets` 描述符 → 哈希 → 图片字节」查找。发布时收集依赖并写入素材库和关卡快照。本地同步由 `studio_blob_root` 指向所选版本的字节库，`studio_asset_root` 用于本地派生缓存。安装版从版本目录的 `blobs/<哈希前两位>/<完整哈希>` 读取。
- **战场渲染**由 `battle.gd` 把植物、地块覆盖和建筑交给 `UserAssetVisualAdapter`。适配器解码、裁切、缩放并计算锚点偏移，再交给 `BattlefieldRenderer`。缺图出现占位时，先查描述符中的哈希和当前版本的 blob，再查裁切与锚点。单位贴图另走 `studio_unit_visual.gd`。
- **内置图片和音频**保留 `res://assets/…` 等逻辑路径。解析器把它转为相对键，开发时查 `game-archive/game_data/projects/<内置项目ID>/content/`，导出时从可执行文件旁的 `seed_content.pck` 挂载读取。未迁移资源可回退原路径。内置项目 ID 见 [archive_paths.gd](../game/scripts/studio/archive_paths.gd)。详见[素材实体迁移](asset_entity_migration.md)。

## 5. 开发热更新和独立内容分发

开发热更新只适用于编辑器调试游戏中的本机 `live` 战役。开启后以出征时实际加载的清单为基线，按关卡 ID 查找新入口。监听阶段只读，选择「稍后」可保留当前进度。确认重开会丢弃本场站位、血量、回合和未结算掉落，按出征前的状态重新部署。关卡顺序或规则变更需要重新进入档案。遇到异常先关闭开关，重新进入工作室选档。详见[执行与验收计划](plans/godot_content_sdk.md)。

| 消费端 | 内容与来源 | 版本边界 |
| --- | --- | --- |
| 战棋工作室 | 既有 v1 战役，数字版、本机 live、HTTP 或 ZIP | 存档作用域沿用服务器、项目与版本，只有本机 live 可开发监听 |
| 独立示例 | v2 签名清单，按游戏分开的目录和版本化 blob 路由 | 服务器、游戏与项目共同确定身份。启动组完整后激活，第二张地图按需请求 |

通用入口以 `/api/v1/content/{gameId}/catalog` 查询推荐版，再用 `/{projectId}/{version}/manifest` 读取同一游戏下的签名清单。校验签名时使用发布端原始 payload 字节。客户端仅持公钥。发布端需要回退时选择已知兼容版，客户端可用 `rollback()` 恢复上一次安装。该操作只改变内容版本，玩家进度兼容由各游戏自行处理。见[Tide Pool 接入和自动验收](../examples/content_sdk_demo/README.md)。

## 6. 要改哪里

| 修改目标 | 代码入口 |
| --- | --- |
| 服务地址、数据目录、路由装配 | [index.mjs](../game-archive/server/index.mjs) · [data-root.mjs](../game-archive/server/data-root.mjs) · [app.mjs](../game-archive/server/app.mjs) |
| 勾选关卡、发布参数、推荐版本界面 | [MapWorkspaceStates.tsx](../game-archive/src/features/maps/MapWorkspaceStates.tsx) · [levelLogic.mjs](../game-archive/src/features/campaigns/levelLogic.mjs) · [ReleaseHistory.tsx](../game-archive/src/features/releases/ReleaseHistory.tsx) |
| 地图保存、关卡合并、战场字段解析 | [maps.mjs](../game-archive/server/maps.mjs) · [levels.mjs](../game-archive/server/levels.mjs) 的 `compileLevel` · [battlefield_loader.gd](../game/scripts/core/battlefield_loader.gd) |
| 版本、清单、下载接口、实时重建 | [releases.mjs](../game-archive/server/releases.mjs) · [live-sync.mjs](../game-archive/server/live-sync.mjs) · [studio_manifest.gd](../game/scripts/studio/studio_manifest.gd) |
| 规则表与跨表校验 | [project-content.mjs](../game-archive/server/project-content.mjs) 的 `loadBuiltinTables`、`normalizeSnapshot` · [game_content_context.gd](../game/scripts/core/game_content_context.gd) |
| 本地选版、下载、缓存、ZIP、安装 | [studio_local_sync.gd](../game/scripts/studio/studio_local_sync.gd) · [studio_client.gd](../game/scripts/studio/studio_client.gd) · [studio_blob_cache.gd](../game/scripts/studio/studio_blob_cache.gd) · [studio_package.gd](../game/scripts/studio/studio_package.gd) · [studio_installer.gd](../game/scripts/studio/studio_installer.gd) |
| 战役入口、关卡调度、升级继承 | [campaign_session.gd](../game/scripts/campaign/campaign_session.gd) · [campaign_config.gd](../game/scripts/campaign/campaign_config.gd) |
| 玩家存档字段、读写和备份 | [campaign_profile_codec.gd](../game/scripts/campaign/campaign_profile_codec.gd) · [campaign_profile_store.gd](../game/scripts/campaign/campaign_profile_store.gd) · [battle_save_store.gd](../game/scripts/core/battle_save_store.gd) |
| 素材上传、发布依赖、客户端校验 | [assets.mjs](../game-archive/server/assets.mjs) · [releases.mjs](../game-archive/server/releases.mjs) 的 `collectReleaseDependencies`、`planAssetFiles` · [studio_release_assets.gd](../game/scripts/studio/studio_release_assets.gd) |
| 道具与建筑显示、单位贴图、场景接线 | [user_asset_visual_adapter.gd](../game/scripts/assets/user_asset_visual_adapter.gd) · [studio_unit_visual.gd](../game/scripts/studio/studio_unit_visual.gd) · [battle.gd](../game/scripts/scenes/battle.gd) · [battlefield_renderer.gd](../game/scripts/iso/battlefield_renderer.gd) |
| 内置素材路径、挂载和打包 | [seed_content_resolver.gd](../game/scripts/studio/seed_content_resolver.gd) · [seed_content_pack.gd](../game/scripts/studio/seed_content_pack.gd) · [build_player_pack.py](../tools/build_player_pack.py) |
