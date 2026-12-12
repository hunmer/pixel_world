# 战棋工作室实施与交接计划

## 接续开发

先读项目约束与 [工作室 README](../game-archive/README.md)，并检查 `git status --short`。按各阶段的交付记录和第 8 节的迁移清单确定剩余工作，在原工作区保留现有修改。P1 工单保留在第 3 节，供追溯旧地图契约和验收样例。

本轮已完成本地工作室至 Windows 正式包的发布和验收闭环。截图发现的战前对话遮挡已修复，5 项相关 Godot 契约通过；用修复后的正式包再次通过 [40 项在线、5 项离线断言](../.tmp/studio-lead-visual-release.log#L198-L225)。公开部署仍有前置条件：当前存储只支持单 Node 进程独占写入，HTTPS 未验证；AI 批量编辑已验证本地确定性来源，不代表已启用外部模型服务。

## 1. 目标、现状与范围

创作者在网页制作角色、地皮、建筑、植物、地图、关卡和战役，并发布可玩的版本。玩家在通用 Godot 客户端填写服务器地址，选择剧本，由客户端通过 HTTP 下载、校验、安装并进入游戏。各剧本的内容与存档独立，已安装版本可以离线游玩。

| 项目 | 当前状态 |
| --- | --- |
| 前端 | `game-archive/src/App.tsx`（目录由 tactics-studio 改名而来） 已支持创建、选择和编辑游戏档案。角色、地图等六个工作区暂为静态展示 |
| 后端 | `game-archive/server/app.mjs` 已有 `GET/POST /api/v1/projects` 和 `PATCH /api/v1/projects/:id`。默认本机单用户，JSON 保存在用户数据目录 `pixel_world/game-archive/projects.json` |
| 启动 | `npm run dev` 同时启动 Vite 和 Node，默认端口 5173 和 4318。已有构建、持久化和浏览器验证 |
| Godot | `BattlefieldLoader` 可将旧 JSON 转为 B2 独立战场，扫描内置目录与 `user://battlefields`。原生编辑器仍可使用 |
| 工作树 | 写本文时工作室目录（现 `game-archive/`，原名 tactics-studio）尚未跟踪，工作区还有用户的 Godot 改动。新会话应打开同一工作区。若使用基于提交的新工作树，需先确保骨架和计划也在该检出中 |

首轮仅处理 B2 独立战场。主世界生态、程序地形和 minimap 仍按 Godot 现有架构运行。遵守内容 ID、`stream_key` 和 legacy `placement_seed` 的确定性契约。当前工作树的 `project.godot` 有既有改动，按明确的函数、场景或契约入口验证，保留其启动配置。新增逻辑放入独立模块，遵守 `AGENTS.md` 关于 `main.gd`、运行态验证与测试的要求。

## 2. 里程碑

| 阶段 | 交付 | 完成条件 |
| --- | --- | --- |
| P0 · 骨架 | 工作室与多档案 | 已完成 |
| P1 · 战场 JSON 编辑闭环 | 旧图导入、草稿、俯视编辑、导出 | 真实 Godot 加载器通过旧图和编辑样例，浏览器刷新能恢复草稿 |
| P2 · 最小远程闭环 | 用内置资源发布两个单关剧本，Godot 选择、下载、启动与切换 | 同一客户端完成 A → B → A，坏下载保留可用版本，已安装版本能离线游玩 |
| P3 · 素材与高级地图 | 地皮、建筑、植物、角色素材、等距编辑和离线包 | 空素材库能离线打开带自定义贴图的地图，同名素材不会跨项目串图 |
| P4 · 战役与通用运行时 | 章节、对话、战斗规则数据、角色进度与存档 | 两个有不同职业、技能和素材的剧本各能完成至少两关，切换后数据独立 |
| P5 · 创作者发布与 AI | 权限、发布历史、AI 批量编辑和素材生成 | 不同作者可发布，玩家只能读取发布内容，AI 修改可预览、校验和撤销 |

P2 提前验证 HTTP 分发和切换，先共用内置素材与规则。P5 完成公开服务的写入权限后再对外部署。每阶段交付时更新实际接口、通过的用例和下一项待办。

## 3. P1 执行工单

### P1.1 · 明确旧地图的数据契约

| 查阅入口 | 用于确认 |
| --- | --- |
| [battlefield_loader.gd](../scripts/core/battlefield_loader.gd) | `load_battlefield(path)`、`load_battlefield_inline(d, fallback_id)`、默认图例、地形和目标校验 |
| [battlefield_doc.gd](../scripts/editor/battlefield_doc.gd) | 旧编辑器模型和序列化行为 |
| [map_editor_file_io.gd](../scripts/editor/map_editor_file_io.gd) | 存取与 `user_assets` 描述符快照 |
| [professions.json](../data/professions.json) | 首版职业选项 |
| [game_hud_battlefield_panel.gd](../scripts/hud/game_hud_battlefield_panel.gd) | 现有战场选择入口 |

原始 JSON 对象为草稿数据，网页从中派生网格与单位索引。坐标按零基 `x/y`，网格索引是 `[y][x]`。地形有三种形状，字符 `rows`、二维 `map`、空格分隔字符串组成的 `map`。分别以原来的形状导出。若同时有两种顶层字段，以 Godot 优先读取的 `rows` 为准，并提示另一字段未参与编辑。字符图优先使用已有图例映射；新增映射需兼容默认图例和地图自定义 `legend`。

仅修改明确编辑过的字段。保留 `characterId`、`classId`、`is_boss`、`drop_table`、`reinforcements`、`props`、`tile_overrides`、`block_layout`、`buildings`、`user_assets` 及未知嵌套字段。移动单位只改坐标，保留属性和数组次序。含显式 `block_layout` 的地图在 P1 可以打开和往返，地形与高度先设为只读，等 P3 能同步更新布局后再开放。文件名、地图内容 ID、档案 UUID 和草稿 UUID 分开。

### P1.2 · 实现草稿 API

在现有 Express 应用注册地图草稿路由。以下接口挂在 `/api/v1/projects/:projectId/maps`。

| 方法和相对路径 | 行为 |
| --- | --- |
| `GET /` | 返回轻量列表，包含 `id`、`name`、`revision`、`updatedAt` |
| `POST /` | 接收 `{document}`，创建 UUID 草稿，返回 `201`、文档和修订号 |
| `GET /:mapId` | 返回 `{id, revision, updatedAt, document}` |
| `PUT /:mapId` | 接收 `{revision, document}`，版本一致时原子写入并递增修订号，过期返回 `409` 与当前版本 |
| `GET /:mapId/export` | 下载最近保存修订的战场 JSON |

建议按档案及草稿 UUID 存为独立文件，例如用户数据根下的 `projects/<projectId>/maps/<mapId>.json`，沿用单进程、临时文件与原子替换的写法。保留现有 `STUDIO_DATABASE` 行为，增加可注入的地图存储位置，测试只用临时目录。项目或地图不存在、跨项目访问均返回 `404`。结构错误返回 `400` 与字段位置，地图负载设独立上限。当前项目 API 的 JSON 解析上限是 16 KB，地图路由需要相应调整解析器作用域。

当前实现以 `{maps}` 包装列表，创建修订从 `1` 开始，冲突响应为 `{error, revision}`，结构错误为 `{error, path}`。地图请求体上限为 2 MB，档案仍为 16 KB。`STUDIO_MAPS_ROOT` 可覆盖地图存储根，默认取 `STUDIO_DATABASE` 同级的 `projects/` 目录。导出响应体直接是最近保存版本的战场 JSON，文件名优先使用清理后的地图内容 ID。

客户端区分保存成功、可修复的草稿错误和过期修订。冲突时保留未提交编辑，明确提示重新加载或另存。网页做结构及即时编辑校验，Godot 加载器负责最终兼容判定。P1 先采用显式保存。

### P1.3 · 接入网页编辑器

1. 将「地图」卡片接入当前档案的地图工作区，页面包含地图列表、JSON 导入、俯视网格、地形工具、单位面板、关卡目标、保存和下载。URL 记录所选项目及地图，刷新可继续。
2. 地形支持单格绘制，单位支持敌我放置和移动，显示职业与坐标。及时提示越界、站在禁止地形和跨阵营重叠。职业选择复用仓库数据。
3. 关卡目标首版支持全灭 `rout`、坚守 `defend_turns` 和占领 `seize`。导入的 `defeat_boss` 保留并显示其首领依赖，恰好一个初始敌方单位被标为首领。复杂增援和放置字段先保留原值。
4. 网格 UI 与文档编辑逻辑分开。用共享的纯函数处理 `setTerrain`、`placeUnit`、`moveUnit` 和 `setVictory`，整次有效修改可以撤销。导出前保存当前草稿，发生修订冲突时提示用户并暂停下载。
5. 沿用 React、shadcn/ui 和现有极简风格。P1 先让一张小图可编辑、可进入游戏，等距渲染、批量工具、素材生成和远程发布按后续阶段实现。

建议划分为 `game-archive/src/features/maps/`、`game-archive/server/maps.mjs` 和测试。名称可按实现调整，公共编辑逻辑保持单一。源样例只读，导入后对草稿做修改。

### P1.4 · 执行验收

| 输入 | 断言 |
| --- | --- |
| [arena_1v1.json](../data/battlefields/arena_1v1.json) | 改一格并移动一个单位，只有对应字段变化，Godot 加载后的关卡仍可进入 |
| [river_crossing.json](../data/battlefields/river_crossing.json) | 空格分隔地图行可编辑往返，传奇角色、首领与胜负条件保留 |
| 一份最小二维矩阵夹具 | 导出仍是二维矩阵，使用非方阵防止横纵坐标互换 |
| [ambush_reinforce.json](../data/battlefields/ambush_reinforce.json) | 增援轮次、单位描述、落点顺序和胜利条件往返保留 |
| [building_demo.json](../data/battlefields/building_demo.json) | 图例、建筑朝向、占地描述符和 `block_layout` 无损保留，尚未开放的编辑有提示 |
| 错误与冲突夹具 | 不等宽、未知地形、越界、重叠、跨项目访问及过期修订可明确区分 |
| 浏览器 | 从空档案导入、编辑、保存、刷新、切换档案、下载。下载内容对应当前已保存修订 |

增加 Node API 用例和一个 **Node → Godot 接缝测试**。Node 用临时服务导出真实 JSON，到临时路径后调用 Godot headless，直接用 `BattlefieldLoader.load_battlefield()` 断言尺寸、编辑坐标、单位和关卡字段。新增的 GDScript 契约按项目约定登记 `tests/contract_manifest.json`，并记录联合调用命令。相关旧链路用以下命令验证。

```bash
npm --prefix "game-archive" test
npm --prefix "game-archive" run build
python3 "tools/run_contracts.py" --test battlefields --out "$(mktemp -d)"
python3 "tools/run_contracts.py" --test game_archive_battlefield --out "$(mktemp -d)"
```

手动验收可将唯一文件名的 JSON 放入 `user://battlefields` 并从现有入口进入。同名内置文件会覆盖列表中的用户文件，验收时使用独立文件名。自动化使用临时目录，避免写玩家数据。只有需要验证真实渲染或画布命中时才开游戏，按 `AGENTS.md` 的 Godot 调试流程执行。

### P1.5 · 交付止点

P1 已交付。入口为工作室总览的「地图」卡片，导入、保存、下载和运行导出战场的命令见 [工作室 README](../game-archive/README.md)。

- `npm --prefix game-archive test` 通过 30 项。HTTP 接缝从临时服务下载五份 JSON，交由真实 Godot 加载器校验。旧 `battlefields` 和新增 `tactics_studio_battlefield` 契约（后随目录改名为 `game_archive_battlefield`）分别通过。生产构建及 Vite 职业数据读取均通过。
- Chromium 生产构建通过空档案导入、绘制、单位移动与放置、撤销、保存、刷新、档案隔离、下载校验及双页修订冲突恢复。五档视口没有页面横向溢出，网格命中复测通过 143 条断言。桌面双栏网格顶部对齐的改法已在浏览器实测，随后已写入源码。 [浏览器验收报告](../.tmp/p14-visual-qa/REPORT.md)
- 脏页面刷新或关闭时的浏览器原生提示在自动化环境中未稳定确认。工作室内离开编辑页的确认对话框已验证。10×12 建筑图在较矮的桌面视口仍可通过滚动查看完整网格。

P2 从发布一份通过 Godot 加载验证的草稿修订开始。

## 4. P2 最小远程发布与加载

首轮发布一张 B2 JSON，沿用内置职业和素材。发布固定草稿修订，先写完内容，再写 manifest，最后更新公共目录。相同草稿修订可返回同一产物。草稿继续编辑时，已发布版本不变。

| 接口 | 具体行为 |
| --- | --- |
| `POST /api/v1/projects/:projectId/releases` | 工作室侧发布指定 `mapId` 和 `revision`，返回版本号与验证结果 |
| `GET /api/v1/catalog` | 返回协议版本、持久化的服务器 ID、项目名称、ID 和推荐版本 |
| `GET /api/v1/catalog/:projectId/releases/:version/manifest` | 返回指定不可变版本的发布清单 |
| `GET /api/v1/blobs/:sha256` | 返回指定内容哈希对应的原始字节 |

清单 v1 首轮结构示意。

```json
{
  "schemaVersion": 1,
  "projectId": "<project-uuid>",
  "version": "1",
  "draftRevision": 5,
  "requires": ["battlefield.b2.v1", "builtin.content.v1"],
  "entry": { "kind": "battlefield", "path": "maps/entry.json" },
  "files": [
    {
      "path": "maps/entry.json",
      "sha256": "<64 lowercase hex characters>",
      "size": 1024,
      "mediaType": "application/json"
    }
  ]
}
```

- **入口**。检查 [game_entry.gd](../scripts/scenes/game_entry.gd)、[game_session.gd](../scripts/scenes/game_session.gd) 及实际启动路由。新增远程项目界面，输入基础 URL，显示已发布和已安装项目。下载和安装逻辑放独立模块。
- **安装**。按 读取清单 → 校验协议、能力、路径和大小 → 命中缓存或下载 → 核对字节数和哈希 → 加载器验证入口 → 原子登记 → 激活 的顺序运行。客户端下载来自该服务的 blob 接口，发布清单中的路径只作规范化相对引用。远程入口用 `load_battlefield_inline()` 构建 B2 chapter，沿用现有战斗会话。
- **身份**。服务器 ID 生成后持久化，地址变动不改变服务身份。缓存键用哈希，安装状态按服务器、项目、版本隔离。存档按服务器和项目隔离，记录可恢复的版本和入口 ID，已有内置存档照原路径读取。建议目录为 `user://studio_cache/blobs/`、`user://studio_projects/` 和 `user://studio_saves/`。
- **验收**。两个项目故意使用相同的关卡内容 ID。走 A → B → A，验证项目、战斗会话和继续索引独立。再覆盖哈希错误、缺文件、未知能力、断网、取消、缓存复用、安装中断与重试。失败时保留旧安装版本。自动验证用本地 Node 服务和临时 Godot 存储，相关既有契约为 `battlefields`、`game_session`。

### P2 交付与验证

Godot 的标题和战略地图已提供「工作室项目」入口。输入服务地址可查看目录、下载安装，已安装版本可离线游玩。网页地图工作区发布指定的已保存修订，现有内置剧本继续使用原入口和存档。

- Node 生产构建成功，自动测试通过 68 项。接缝测试用临时 Node 服务发布两个使用相同战场 ID 的项目，Godot 下载后按 A → B → A 离线打开并验证身份。测试入口见 [工作室 README](../game-archive/README.md)。
- Godot 的 `studio_install`、`studio_http`、`studio_session`、`game_archive_battlefield`、`battlefields`、`game_session` 和 `ui` 契约通过，覆盖安装失败、缓存、HTTP 取消及项目存档隔离。

## 5. P3 素材、地图与离线包

| 工作区 | 编辑内容 | 验收 |
| --- | --- | --- |
| 地皮 | 地形类型、贴图覆盖、高度、显式 `block_layout` 及通行属性 | 只换贴图时保持原通行；调整高度后网格和落点与 Godot 一致 |
| 建筑 | 四方向精灵图、裁切、锚点、占地、阻挡、室内配置和放置朝向 | 四向图可见，奇数旋转换宽高，校验单位与建筑的碰撞 |
| 植物 | 分类、贴图、缩放、锚点和布置位置 | 预览与 Godot 落脚对齐，素材替换可撤销 |
| 角色 | 稳定 ID、职业引用、头像、立绘、动作帧、锚点与地图单位引用 | 编辑角色后地图引用稳定。新职业规则在 P4 接入运行时 |
| 高级地图 | 等距相机、拾取、笔刷拖动、区域选择、填充、复制粘贴和预设 | 一笔拖动记一步，可回退。非零高度、旋转视角和遮挡与 Godot 对照 |

复用 [user_asset_catalog.gd](../scripts/assets/user_asset_catalog.gd) 的描述符，以及 [user_asset_visual_adapter.gd](../scripts/assets/user_asset_visual_adapter.gd) 的解码、烘焙和四方向语义。当前 baked 缓存依赖素材 ID，跨剧本时需按项目隔离，或用素材哈希、渲染参数和烘焙版本共同命名。离线包使用 ZIP，由 manifest、现有战场 JSON 和引用到的原图组成，与远程发布共用 hash 与资源类型约定。导入先校验引用、路径、校验和及解包后的大小，再提交。空素材库离线导入带四向建筑的地图后要能开战。相关契约包括 `building_layout`、`user_asset_runtime`、`battlefield_render`。

### P3 已验证的交付

- 网页档案可打开素材库，创建和编辑地皮、植物、建筑、角色描述符，上传原图和查看预览。高级地图已支持等距旋转与拾取、高度、贴图覆盖、整笔撤销、框选与区域预设。
- 发布时按素材引用固化描述符与原图。清单和 ZIP 使用同一组内容哈希，客户端按版本复核文件并加载素材。已发布版本可从清单窗口下载 ZIP，也可在 Godot 的「工作室项目」中离线导入。
- 自动验证覆盖真实 Node HTTP 发布、Godot 下载与独立缓存导入 ZIP，以及两个同名关卡和素材项目的 A → B → A 切换。`studio_zip` 已纳入契约清单。Chrome 生产构建通过建筑素材建档、上传四方向图、切换预览以及刷新后重新读取。网页地图可摆放四类素材。浏览器实测建筑以 90° 放置，撤销后草稿回到未修改状态，重新放置并保存后服务端返回正确坐标、朝向和素材 ID，并可下载 ZIP。角色原图和帧格随版本发布，Godot 可从远程安装和离线 ZIP 解析出战斗立绘的首帧。`studio_unit_visual` 覆盖底部锚定、内置贴图回退及存档恢复。网页角色素材工作台可配置五种动作的帧序与 FPS，并预览播放。动作描述符专项 30 项通过。`studio_presentation_scene` 在真实战斗场景中验证角色帧格、落脚锚点、移动时切换到奔跑和结束时回待机。`battlefield_render` 与 `building_layout` 通过多高度拾取、遮挡排序和建筑占地回归。Godot 图形实测中，自定义测试帧底边落在目标格面上；截图见第 8 节。

## 6. P4 战役与通用运行时

1. 地图提供地形、布局和静态摆放。关卡引用地图，增加战斗单位、目标、增援、对话、奖励和解锁。发布时按关卡合成现有加载器可读的数据。验收同一张地图可以搭两个不同目标的关卡。
2. 复用 [campaign_config.gd](../scripts/campaign/campaign_config.gd) 的 `parse_config()`，扩展关卡来源。用 [campaign_session.gd](../scripts/campaign/campaign_session.gd) 的 `configure_store_dir()` 接入项目存档，并检查 [battle_save_store.gd](../scripts/core/battle_save_store.gd) 的继续索引和版本记录。旧存档优先用所需的已安装版本恢复。
3. 梳理 [professions.gd](../scripts/core/professions.gd)、[skills.gd](../scripts/core/skills.gd)、[items.gd](../scripts/core/items.gd)、[equipment.gd](../scripts/core/equipment.gd)、[shop_catalog.gd](../scripts/campaign/shop_catalog.gd) 与 [free_character_sheet.gd](../scripts/characters/free_character_sheet.gd) 中的内置路径与静态缓存。将其从固定路径读取调整为支持项目上下文注入，内置内容仍作为默认上下文。发布时校验跨表引用。
4. 切换顺序为准备并校验新上下文、退出旧运行态、释放缓存和订阅、启用新上下文、恢复对应存档。新上下文初始化失败时恢复上一版本。外部版本由 JSON、图像和音频等声明式内容组成，规则能力由客户端版本提供。
5. A、B 使用同名角色、职业和素材 ID，但配置不同。分别打完至少两关、存档、切换并恢复，检查关卡、贴图、技能数值、角色进度和继续索引。最后回内置剧本，跑 `campaign`、`game_session` 和受影响的规则契约。

项目规则上下文已实现，支持校验、激活、回滚和回到内置数据。上下文契约及七项内置规则回归通过。服务端六表快照校验的 22 项测试通过，覆盖跨表引用、非法字段类型和图集路径。服务端已支持关卡草稿、固定地图修订和战役发布。六项服务端测试通过，覆盖同图双目标、ZIP 哈希、与单战场版本共存，以及改关卡目标后发布新版本并保留旧版。真实接缝测试通过，覆盖从 Node 发布到 Godot 通过 HTTP 安装、从独立缓存通过 ZIP 导入，以及离线重读两个目标不同的关卡。`campaign`、`studio_install` 和 `studio_zip` 契约均通过。浏览器使用同一张地图创建清剿和占领两关，保存占领目标格后从网页发布，回读清单中的两份关卡产物确认目标各自生效。玩家可从工作室项目页打开已安装战役。真实接缝测试覆盖建档、首关胜利解锁第二关、出征中断恢复，以及安装新版后选回旧版继续旧档。存档按服务器、项目和版本隔离，离开工作室战役后恢复内置档案目录。Node → Godot 接缝另验证了两个项目各结算两关。A → B → A 切换时，同 ID 的职业规则按项目恢复，档案和出征记录独立。角色动作帧已通过 Godot 契约验证，游戏画面对照已通过，见第 8 节。

战役发布会固定规则快照。真实 Node → Godot 接缝通过 HTTP 和 ZIP 安装带自定义职业名的战役，验证版本切换时职业规则和档案一起切换，重新打开旧版恢复旧职业规则，退出回到内置规则。两个项目还使用同 ID 的治疗技能，A → B → A 切换时分别断言治疗量、MP 消耗和冷却，无覆盖的版本恢复内置数值。

## 7. P5 创作者发布与 AI

- **多人写入与存储**。公开部署前将档案、修订、版本和权限迁至支持事务的存储。素材继续按内容哈希保存。区分作者、协作者和玩家访问权限，公共目录只读已发布版本。测试跨账号访问、保存冲突和发布中断。
- **版本管理**。支持草稿预览、发布、版本历史和回滚推荐版本。已有安装和存档继续引用原版本，回滚只更新目录推荐指针。
- **AI 编辑**。沿用人工编辑的命令结构。输入项目、草稿修订、选区和可用素材，返回结构化变更、错误位置、差异与按需生成的截图。先试算后应用，一批修改可整体撤销。修订冲突时在新版本重算。
- **素材生成**。后端提交任务，网页查看状态。生成结果先进入草稿库，再通过显式素材替换命令应用。CLI 可复用同一套命令批量布图。
- **发行验收**。两个从浏览器制作的独立剧本，玩家从干净安装填写服务器 URL 后能下载、游玩、存档和切换。常用流程替代完成后，从正式发行范围与入口排除旧编辑器和测试场景，保留内置模板及引擎契约。

服务端权限和发布回归已通过 21 项，覆盖作者及协作者访问、匿名读取已发布内容、旧档案迁移、乐观锁冲突、发布中断补登记、推荐指针切换和旧版清单及下载。状态库在写盘成功后提交内存副本，写盘和修改函数抛错均保持已提交状态，相关权限与事务专项测试 11 项通过。现有部署支持单个 Node 进程独占写入目录。结构化批次已接入网页地图和 CLI，复用人工编辑命令。网页生产构建中实测框选两格、试算时保持草稿、应用后一步撤销。共享引擎及 CLI 共 27 项测试通过，覆盖字段定位、选区越界、过期修订和 HTTP 409。当前提供本地确定性模板和可注入的命令来源。网页已接入账号登录、协作者管理、发布历史和推荐版本。Chrome 生产构建验证了账号登录后创建档案、预览私有素材、保存地图、发布并下载 ZIP，以及生成任务完成后新增草稿素材。工作室回归通过 315 项，含三个真实 Godot 接缝、地图移动预览、战前对话和自定义技能结算。独立的正式包测试按需运行。正式 Windows EXE 从隔离的空档案目录启动成功。对照夹具通过同一正式 PCK 下载两个有独立规则的剧本，四关均经真实战斗并落盘，在线 A → B → A 共 40 项断言，停止服务器后离线恢复共 5 项断言。生产网页已从两个项目发布各含两关的独立剧本，核对了下载清单、ZIP、舞台 ID、对话与角色素材。重新导出 Windows Player 后，用这批网页产物从空档案通过 HTTP 下载并游玩，四关均在正式 PCK 中完成真实战斗和结算。A → B → A 在线通过 40 项断言，本地安装的离线恢复通过 5 项断言，EXE 无界面启动冒烟通过。复跑入口与操作证据见 [发行验收记录](../.tmp/release_qa/browser2/FINAL_REPORT.md)。实际游戏画面对照已通过，见第 8 节。

## 8. 测试场景迁移清单

| 现有场景 | 网页功能与阶段 | Godot 负责验收 |
| --- | --- | --- |
| `MapEditor.tscn`、`Isometric3DTest.tscn` | P1 地图导入导出，P3 等距画布、拾取和格点调试 | B2 加载、相机、层高和遮挡 |
| `CharacterSelectTest.tscn`、`CharacterSheetMatrixTest.tscn` | P3 角色选择、动作矩阵和素材预览 | 锚点、帧序与播放 |
| `CharacterMovementTest.tscn` | 地图工作台的俯视和等距画布已接入只读移动范围和路径预览，使用内置职业、地形费用及初始单位占位。建筑暂按完整占地阻挡，室内通行和实际移动以 Godot 为准。Chrome 生产构建验证了俯视选单位和指向目标、点击保持单位位置，以及切到等距视图后保留路径显示。 | 实际移动、寻路和占位 |
| `FlowerMeadowBattleTest.tscn`、`ImmersiveStagePreview.tscn` | 关卡表单可选择五种内置演出背景，预览背景和双方站位。保存与发布使用稳定背景 ID。 | `stage_backdrop` 验证目录和引擎映射，`immersive_battle_integration` 在真实战斗中验证松林背景的实例化、显隐和关闭沉浸时的行为。图形实测确认松林场景与双方代理角色正确构图。 |
| `SkillTest.tscn` | 战役发布面板可从内置技能创建本次发布的快照，编辑名称、MP、冷却和威力，并用固定属性试算。编辑暂保存在当前工作区，发布时随版本固化。 | 真实 Node → Godot 接缝中，同 ID 治疗技能在 A 为 14 HP、7 MP、2 回合冷却，在 B 为 18 HP、4 MP、1 回合冷却。切回 A 后恢复 A 数值，无覆盖版本恢复内置 21 HP、5 MP、0 回合冷却。 |
| `DialogueDemo.tscn` | 网页关卡表单可编辑台词与分支、从首节预览，并从当前项目选择左右两侧角色立绘。仅由对话引用的素材同样随发布版本和 ZIP 保留。 | Node → Godot 接缝覆盖战前对话，`studio_dialogue_portrait` 覆盖左右立绘、角色素材解析与缺图回退，`studio_presentation_scene` 确认对话期间 HUD 隐藏、结束后恢复并进入战斗。图形实测确认左右立绘及继续/跳过不被遮挡。 |
| `UIComponentGallery.tscn`、`PixelFxGallery.tscn` | P3 工作室组件和资源预览。游戏专属效果按需迁移配置界面 | Godot 主题、着色器和粒子表现 |

每项先指定一个旧样例作对照。网页负责创作和预览，真实引擎行为以自动断言和退出码验收。涉及实际输入、焦点、画布命中或运行态画面时，按项目运行时调试流程验证。

本轮清理后，标题页的角色图鉴使用正式场景 `CharacterCompendium.tscn`，旧角色选择和动作矩阵测试场景已移除。此前的发行依赖审计确认，正式主场景进入工作室项目页，战斗依赖沉浸演出及其正式背景场景。Windows Player 预设排除了旧地图编辑器和主要测试场景。存档页的开发入口仅在调试构建显示。已从独立目录加载导出的 PCK，验证战役、工作室项目、战斗和角色选择场景及内置规则数据，并确认旧地图编辑器、技能测试、对话演示和测试探针未打入包。安装匹配的 Godot 4.7.2 官方 Windows 模板后，正式 EXE 成功导出，从空档案目录启动并进入战役主场景。空目录启动日志报告 Windows 根证书读取失败，HTTPS 尚未验证。正式包下载、真实战斗、存档和项目切换的自动验收见第 7 节。图形验收通过：在真实战斗场景中检查了 [自定义帧落脚](../.tmp/studio-visual-acceptance/final-unit.png)、[战前双立绘与按钮](../.tmp/studio-visual-acceptance/final-portrait.png)、[松林舞台与双方站位](../.tmp/studio-visual-acceptance/final-backdrop.png)。截图使用 [专用验收场景](../tests/studio_visual_probe.tscn)，不随正式包发布。
