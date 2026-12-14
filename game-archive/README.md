# 游戏档案管理

在浏览器中管理多个游戏档案和素材。平台内置精灵图和地块编辑器，并通过插件接入面向不同游戏的资源编辑器。随项目提供的「战旗地图编辑器」沿用现有的战场草稿和发布流程，发布后的战役可在 Godot 客户端下载和游玩。

## 启动

使用 Node.js 22.12 及以上版本，在仓库根目录运行。

```bash
cd game-archive
npm ci
npm run dev
```

打开 [本地游戏档案管理](http://localhost:5173)。Vite 将 `/api` 请求代理到默认端口 `4318`。服务和 Vite 启动时读取 `game-archive/.env`，同名进程环境变量优先。可将 `.env.example` 复制为 `.env`，用 `STUDIO_PORT` 同时修改 API 端口和代理目标。执行 `npm run build` 后可用 `npm start` 由 Node.js 在同一端口提供页面和 API。

档案按 UUID 隔离，同名档案可并存。默认数据根位于系统用户数据目录的 `pixel_world/game-archive/`，macOS 为 `~/Library/Application Support/pixel_world/game-archive/`，Linux 为 `$XDG_DATA_HOME/pixel_world/game-archive/`（通常是 `~/.local/share/pixel_world/game-archive/`），Windows 为 `%APPDATA%/pixel_world/game-archive/`。默认根尚未创建且仓库内有 `server_data/projects.json` 时，服务会将该目录的归档数据复制到用户数据目录。日常保存写入用户数据目录。

可在 `.env` 用 `STUDIO_DATABASE` 指定 `projects.json` 的路径：绝对路径原样；相对路径相对 `.env` 所在目录（`game-archive/`）解析，与启动 cwd 无关。仓库默认配置（`.env` 已入 git）即用相对路径 `game_data/projects.json`，把全部运行数据放进 `game-archive/game_data/`（`projects.json` 数据库、`projects/` 地图与关卡草稿、`assets/`、`releases/`、`resources/`）。地图草稿和关卡默认分别写到数据库同级的 `projects/<projectId>/maps/` 和 `projects/<projectId>/levels/`，可用 `STUDIO_MAPS_ROOT` 覆盖两者的共同根目录。服务仅监听本机，数据目录由单个 Node 进程独占写入。

## 接入外部编辑器

1. 将独立网页编辑器构建为静态网页。使用 Vite 时可设置 `base: "./"`，使脚本、样式及图片的路径相对于插件入口。
2. 在构建产物的根目录放入 `plugin.json`，再选择一种安装方式。
   - **当前档案**：在顶栏打开「插件」→「加载插件文件夹」，选择构建产物目录。平台把文件复制到当前档案的插件目录，重新打开该档案时自动加载。每次安装最多 2,000 个文件、合计 32 MB。同一档案中的插件 ID 必须唯一。
   - **所有档案**：在数据库同级的 `plugins/<id>/` 放入构建产物和 `plugin.json`。也可通过 `STUDIO_PLUGINS_ROOT` 指定插件根目录。打开档案时平台会扫描公共插件目录。
3. 从顶栏插件列表或档案导航打开编辑器。

例如，把构建产物放到数据根下的 `plugins/dialogue-editor/`，并在该目录保存如下 `plugin.json`。

```json
{
  "apiVersion": 1,
  "id": "dialogue-editor",
  "label": "对话编辑器",
  "entry": "index.html"
}
```

`id` 以小写字母开头，可包含小写字母、数字和连字符。放入公共目录时，目录名须与 `id` 相同。`srpg-map` 由战旗地图编辑器使用。`entry` 是相对于插件目录的 HTML 路径。平台在隔离的 iframe 中加载插件，通过入口 URL 的 `projectId` 参数提供当前档案 UUID。插件可以处理自己的文件导入和导出，或连接自行配置的服务。插件可读取的档案上下文包含该 UUID，平台登录凭据和档案写入接口没有通过此插件协议暴露。

## 编辑战场并进入游戏

1. 新建或选择一个游戏档案，打开「战旗地图编辑器」，导入 `game/data/battlefields/arena_1v1.json`。也可以导入自己的 Godot 战场 JSON。平台会创建一份独立草稿。
2. 在俯视或等距画布上绘制地形、放置或移动单位，以及调整关卡目标。坐标从 `(0, 0)` 开始，`x` 向右、`y` 向下。带显式 `block_layout` 的地图支持编辑高度和单位，地形类型由布局生成。
3. 保存后刷新页面，URL 中的 `project` 与 `map` 参数会打开该档案的已保存草稿。URL 即路由：`view` 参数记录当前工作区（总览为默认，不在 URL 中出现），浏览器的后退/前进可在工作区与地图草稿之间导航；离开有未保存修改的地图时会先弹确认。发生版本冲突时，可以重新加载服务器版本或将当前编辑另存为新草稿。「导出文件」会先保存未提交的编辑，再下载服务器上最近保存的战场 JSON。
4. 将导出的 JSON 放入 Godot 的 `user://battlefields/`。可以从 Godot 编辑器的「项目 → 打开用户数据文件夹」找到 `user://`，缺少 `battlefields` 时新建该子目录。给导出文件取一个唯一文件名，例如 `studio_arena_review.json`，避免同名内置文件优先显示。
5. 在仓库根目录用显式战场入口启动，`--battlefield` 填实际文件名，并确认游戏打开的是导出的地图。

   ```bash
   godot --path game res://scenes/Game.tscn -- --battlefield=studio_arena_review.json
   ```

   macOS 上如果 `godot` 不在 `PATH`，可用 `/Applications/Godot.app/Contents/MacOS/Godot`。也可以直接运行世界场景，按 `O` 在战场列表中选择导出的地图。

## 故事分支连线

1. 选中游戏档案后打开「故事分支」工作区（左侧导航或总览入口）。画布用 ReactFlow 渲染章节数据：每个幕是一个节点，节点颜色区分主线（灰）、A 路线（蓝）、B 路线（红）三条泳道。
2. 只读的派生连线直接来自章节数据：灰色竖直连线是幕次顺序（同一章 `scenes` 数组先后），琥珀色连线是选项 `next_scene` 分支，紫色虚线是 `effects.next_chapter` 跨章路线。这三类连线不可删除——它们反映源数据，改章节 JSON 后刷新页面即更新。
3. 数据里没有的章间主线（例如 ch12a→ch13a 的路线延续、通往 ch16 结局的链路）可以手绘：从节点右侧（或底部）的连接点拖到目标节点的左侧（或顶部）即生成绿色自定义连线。点按连线可编辑标签或删除，拖动节点可调整布局。修改后「保存连线」写入档案，`revision` 乐观锁与地图草稿同语义，冲突时提示重新加载。
4. 故事源＝每个档案自己的导入目录 `<projectId>/story/captions/*.json`：在网页故事工作区点「导入章节 JSON」选择本地文件建立（同名覆盖，服务端每次请求实时读盘）。服务端不读取仓库 `story/captions` 或其它本机目录。每个档案的连线文档（节点坐标 + 自定义连线）保存在 `<projectId>/story.json`，互不影响。

## 发布并安装战役
## 发布并安装战役

1. 在地图页保存草稿，并在战役页选择要发布的关卡。发布会固化战役关卡及项目内容快照；重复发布相同内容会返回已有版本。
2. 从 Godot 标题页或战略地图打开「工作室项目」，输入服务基础地址。本机默认可用 `http://127.0.0.1:4318`。选择「读取目录」，再下载对应项目的推荐战役版本。
3. 从「已安装」选择战役开始游戏。确认档案后进入正常难度选择与战役流程；成功安装后可离线进入。同一服务器中各项目分别保留自己的战役进度。

## 发布通用内容（P5 内容 SDK 通道）

除战役发布外，服务还提供面向 Godot `game_content_sdk` 插件的第二发布协议（清单 `schemaVersion` 2）：按「目录 → 签名清单 → 内容寻址字节」三段式拉取。协议端点（读公开、写走与战役发布相同的 `authorize.write` 权限）：

- `GET /api/v1/content/:gameId/catalog` — 公共目录 `{ schemaVersion, serverId, gameId, publicKeyPem, projects: [{ id, name, recommendedVersion }] }`；`publicKeyPem` 是验签公钥（SPKI PEM）。
- `GET /api/v1/content/:gameId/:projectId/:version/manifest` — 版本清单 `{ payload, signature }`（均 base64）：payload 解码即存盘清单字节（UTF8 JSON），签名是发布端私钥对这些字节的 RSA-SHA256 签名。版本不可变，同内容重发幂等。
- `GET /api/v1/content/:gameId/:projectId/:version/blobs/:sha256` — 版本字节（只读不可变，仅本版本清单登记的哈希可读；媒体类型取清单登记值）。
- `POST /api/v1/content/:gameId/:projectId/publish` — 发布声明（入口/能力/最低 SDK/文件表）；服务端按哈希比对共享池，缺字节 409 引导上传。
- `PUT /api/v1/content/:gameId/:projectId/blobs/:sha256` — 字节上传（原始字节，哈希一致才入池）。
- `PUT /api/v1/content/:gameId/:projectId/recommended` — 推荐指针切换：把内容目录的推荐版本切回任意已发布历史版本（P7 回退入口）。不可变清单与字节不动，公共目录立即反映；发布新版本仍会自然接管指针。

单个文件目录一条龙发布（扫描 → 声明 → 409 缺字节自动补传 → 提交）：

```sh
node cli/content-publish.mjs --project "$PROJECT_ID" --game battle-chess --dir content/
node cli/content-publish.mjs --project "$PROJECT_ID" --game battle-chess --dir content/ \
  --entry items.json --group "map2:maps/**" --note "首版" --json
```

`--entry` 默认 `items.json`；`--capability`（默认 `content.v1`）与 `--group "token:glob"` 可重复，glob 支持 `**` 跨层与 `*` 单段，未匹配文件归默认组 `startup`。退出码：`0` 发布成功；`1` 参数或本地文件错误；`2` 服务端 4xx；`4` 409 且非可补传的缺字节；`5` 网络或服务端 5xx。单个端点也可用通用 CLI（`node cli/index.mjs commands` 查全表）：

```sh
node cli/index.mjs content.catalog --game-id battle-chess
node cli/index.mjs content.manifest --game-id battle-chess --project-id "$PROJECT_ID" --version 1
node cli/index.mjs content.blob --game-id battle-chess --project-id "$PROJECT_ID" --version 1 --sha256 <hash> --output file.json
node cli/index.mjs content.publish --game-id battle-chess --project-id "$PROJECT_ID" --json-file declare.json
node cli/index.mjs content.blob.upload --game-id battle-chess --project-id "$PROJECT_ID" --sha256 <hash> --input file.bin --content-type application/octet-stream
node cli/index.mjs content.recommend --game-id battle-chess --project-id "$PROJECT_ID" --json '{"version":"1"}'
```

推荐版本回退（P7）：发布新版本会自动接管推荐指针；发现问题时用 `content.recommend` 把指针切回历史版本，客户端下次 sync 即回到旧内容——已发布清单与字节永不改动，`content.publish` 重发旧内容也幂等返回既有版本、不顶掉手动指针。

## 本地同步（免发布直读）

Godot 客户端直接读取服务器磁盘上的「live 实时视图」。普通保存（`PUT /levels/:id` 等）后立即更新，重启 Godot 即可看到最新草稿。Godot 默认读取系统用户数据目录下的 `pixel_world/game-archive/`。若服务通过 `.env` 使用了自定义数据库目录，请在 Godot 的进程环境里设置 `STUDIO_SYNC_ROOT`，或在工作室地址栏输入对应的绝对路径。同步根应是含 `projects.json` 和 `releases/` 的目录。

工作室项目入口（`StudioProjects.tscn`）启动时即静默接通本机目录：默认数据存在时无需先点「本地同步」，固定档案直接列为首项可游玩；根目录优先级是「上次显式本地同步写入的 `local/root`（目录仍存在）> 默认根」。已保存自定义远程地址时不自动拉远程、不覆盖地址，本地区仍照常接通；无本机数据是常态——保留占位，点「本地同步」手动重试。

固定档案「内置战棋内容」的媒体字节源是[项目素材目录](game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/)（角色图集、立绘、建筑、图标、背景、音频等）。在该档案打开「素材」可浏览只读「内置媒体」；它不改变四类可摆放素材的编辑和发布规则。内置地形和地图参考图位于同一档案的 [terrain/](game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/terrain/)。Godot 开发模式原位读取同一字节源；正式导出由[构建脚本](../tools/build_player_pack.py)生成 `seed_content.pck` 供游戏自动挂载。详见[迁移契约](../docs/asset_entity_migration.md)。隔离测试可用 `STUDIO_SEED_CONTENT` 注入种子内容根。启动播种默认关闭（内容权威已随 git 落在 `game_data/`，避免重启把已删除的内置战场/关卡补回）；需要重新迁入游戏内置内容时设 `STUDIO_SEED_BUILTIN=1` 再启动服务。

同一固定档案的「素材 → 地皮／植物」提供 11 种内置地块外观和 68 项树木、植物与装饰。它们是可编辑、可在地图上摆放的素材，与「内置媒体」分开。按既有编辑规则，地皮素材覆盖视觉；若要改通行、地形加成，用地图的地形笔刷。

磁盘布局与边界：

- live 视图存放在 `releases/<projectId>/live/`，包含 `manifest.json`、`blobs/`（内容寻址字节，全部在 live 私有库内，包括与发布同哈希的字节）和 `history/`（最近 2 份旧清单的审计线索）。
- 共享库 `releases/blobs/` 只收已发布哈希。普通保存产生的草稿独占哈希**不会**写入共享库，也不经公开路由 `GET /api/v1/blobs/:sha` 提供（返回 `404`）；已发布的哈希仍照常可读。
- **长会话保护（无自动回收）**：live 私有 `blobs/` 里的字节一经写入**永不自动删除**——已打开的游戏会话在启动时捕获 live 清单，此后无论服务端经历多少次普通保存或发布（推荐切换），都能按内存清单按需懒加载它固定的关卡与素材；没有固定代数或时间窗口限制。`history/` 只是审计线索（轮转裁剪不影响任何会话，会话不读磁盘上的 history）。视图失效（如推荐版本被移除）只撤 `manifest.json` 与 `history/`，`blobs/` 原样保留。
- **盘占用取舍**：代价是 live 私有库随「内容真正变化的保存次数」增长（内容寻址，同内容不重复占盘）。回收只能在**明确没有游戏运行**的人工维护中整目录删除 `releases/<projectId>/live/`（含 `blobs/`）；服务器下次启动/写入时会从草稿与发布自愈重建 live 视图。
- 普通保存不影响发布版本：发布清单与推荐版本保持不变，下载安装、ZIP 导出与远程流程照常可用。

本地同步适合本机编辑调试循环（改 → 保存 → 重启游戏看到效果）；要交付给玩家或离线分发时仍走发布。两进程长会话验收链（真实服务器 + 嵌套 Godot 探针 × 2：等待中的旧会话经历四次不同保存与一次发布推荐切换后仍读启动时固定的关卡与素材，新进程读最新；含草稿哈希 404 防御与无自动回收断言）：

```bash
GODOT_BIN=/Applications/Godot.app/Contents/MacOS/Godot \
	node tools/studio_live_restart_driver.mjs
```

## 测试

从仓库根目录运行。

```bash
npm --prefix game-archive test
npm --prefix game-archive run build
python3 tools/run_contracts.py --test battlefields --out "$(mktemp -d)"
```

### Node → Godot 战场接缝（test:seam）

`npm --prefix game-archive run test:seam`（也包含在 `npm test` 中）启动使用临时数据的 HTTP 服务，创建草稿、保存编辑并下载 5 个战场。随后将下载原件交给 headless Godot 的 `tests/game_archive_battlefield_contract.gd`，由真实加载器断言编辑坐标、角色、胜负条件、增援与建筑。单独执行 `python3 tools/run_contracts.py --test game_archive_battlefield --out "$(mktemp -d)"` 也可以验证 Godot 加载器与内置样例。

接缝测试还通过真实战役发布接口创建两个关卡 ID 相同的项目，由 Godot 下载并安装，再从本地按 A → B → A 加载。下载、清单和项目隔离的单独契约可用 `python3 tools/run_contracts.py --test studio_install studio_http studio_local_sync` 执行。

可用 `GODOT` 指定 Godot 可执行文件，macOS 默认使用 `/Applications/Godot.app/Contents/MacOS/Godot`，其他平台默认从 `PATH` 查找 `godot`。

### Godot 呈现契约

在仓库根目录运行 `python3 tools/run_contracts.py --test studio_unit_visual studio_presentation_scene studio_dialogue_portrait stage_backdrop immersive_battle_integration`。契约在真实战斗中验证角色帧格、落脚锚点、移动动画与战前对话时序，并覆盖左右立绘、缺图回退、舞台背景的选择与显隐。

在工作室的关卡表单可以编辑战前对话分支、预览对话并选择左右角色立绘，也可以从五种内置演出背景中选择并预览双方站位。发布版本包含对话所引用的自定义素材。

### 正式 Windows 包验收

安装与本机 Godot 版本一致的 Windows 导出模板，在仓库根目录执行下列命令。发布验收使用临时服务、独立客户端数据目录和导出的正式包。

```bash
godot --headless --path game --export-release "Windows Player"
GODOT=/path/to/godot npm --prefix game-archive run test:release
# 或显式指定包目录（缺产物直接失败）：
RA_PACKAGE_DIR=/path/to/pack GODOT=/path/to/godot node --test game-archive/test/release_acceptance.test.mjs
```

验收覆盖包内容、HTTP 下载、真实战斗结算（A/B 两剧本共四关默认全走真实战斗与真实结算链路）、项目间存档隔离及停服后的离线恢复。胜负夹具使用受支持的公开难度设置：建档难度档 `profile_difficulty`（默认 `squire`，敌方 novice AI + 敌军降级）与托管玩家 AI `host_ai`（默认 `hard`），均可经 spec/env 覆盖。

正式包只在两条显式路径被消费：`npm run test:release`（默认导出目录 `.tmp/export/win_player`）或 `RA_PACKAGE_DIR=<包目录>`；两者缺必要产物时测试直接失败。`npm test` 默认跳过正式包验收。调试开关：`RA_SKIP_BATTLE=1` 全部回退模拟结算，`RA_A2_SIMULATED=1` 仅 A 二关回退模拟结算。

要用浏览器实际发布的剧本复跑，设置 `RA_EXTERNAL_BASE`、`RA_EXTERNAL_PROJECT_A` 和 `RA_EXTERNAL_PROJECT_B`。可用 `RA_EXTERNAL_VERSION_A/B` 选择版本（默认 1），用 `RA_EXTERNAL_LEVELS_A/B` 指定各项目按发布顺序排列的两关 ID，用 `RA_PROF_NAME_A/B` 指定各项目的剑士职业预期名称。外部服务由调用方管理，离线探针只读取本地安装和存档。

## CLI

在 `game-archive` 目录运行 `npm start` 启动服务。CLI 通过网页使用的 `/api/v1` 访问服务，默认连接 `http://127.0.0.1:4318`。通过 `STUDIO_BASE_URL` 或 `--base-url` 指定其他地址，账号模式从 `STUDIO_TOKEN` 读取 Bearer 令牌。

```sh
node cli/index.mjs commands
node cli/index.mjs describe maps.save
node cli/index.mjs projects.create --json '{"name":"示例档案"}'
node cli/index.mjs maps.list --project-id "$PROJECT_ID"
node cli/index.mjs maps.save --project-id "$PROJECT_ID" --map-id "$MAP_ID" --json-file update.json
node cli/index.mjs story.get --project-id "$PROJECT_ID"
node cli/index.mjs story.save --project-id "$PROJECT_ID" --json-file story-layout.json
node cli/index.mjs assets.list --project-id "$PROJECT_ID" --query kind=building --query limit=20
node cli/index.mjs assets.upload --project-id "$PROJECT_ID" --asset-id cabin --input cabin.png --content-type image/png
node cli/index.mjs catalog.package --project-id "$PROJECT_ID" --version 1 --output release.zip
npm run test:cli
```

也可用 `npm run --silent cli -- <命令>`。`commands` 和 `describe` 无需连接服务，返回带 `schemaVersion` 的 JSON，包含 HTTP 方法、路径参数对应的参数名、查询键、请求体类型和响应类型。JSON 请求体沿用服务端字段，例如 `maps.save` 接受 `{ "revision": 1, "document": {...} }`。`--json-file -` 和 `--input -` 从标准输入读取。原始字节下载需要 `--output`，该选项也可用于保存 GET 接口返回的原始 JSON。输出写入新文件，已有文件会保留。

`story.save` 同样接受 `{ revision, document }`。`document.positions` / `document.edges` 保留旧幕图，`document.flows` 保存独立流程（`{ id, name, nodes, edges }` 的数组）。节点为 `{ id, kind, refId, position: { x, y } }`；`kind` 支持 `chapter`（章节 ID）、`scene`（幕 ID）、`map`（同档案的地图草稿 UUID）。流程连线 `{ id, from, to, label? }` 指向组内节点 ID；多条出边表示分支。基于 `story.get` 返回的文档和修订号编辑后提交。旧客户端省略 `flows` 时不会覆盖既有流程，显式传 `[]` 时清空流程。

业务命令成功时在 stdout 输出一行 `{ "ok": true, "status": 200, "data": ... }`。无响应体时 `data` 为 `null`，下载时为含 `file`、`bytes`、`contentType` 的对象。失败时在 stderr 输出一行含 `error.code`、`error.message` 的 JSON，HTTP 错误还保留响应状态和原始 JSON 错误字段，例如冲突时的 `data.revision`。退出码 `0` 表示成功，`1` 表示参数或本地文件错误，`2` 表示 HTTP 错误，`3` 表示连接或响应协议错误。`--timeout` 单位为毫秒，默认 `30000`。

`npm run test:cli` 在临时目录和随机本地端口启动实际服务，通过 CLI 子进程覆盖已注册的业务 API。测试会对照 Express 路由与命令清单，并在新增路由缺少命令或测试时失败。资源定位接口通过缺失路径验证错误响应，避免在自动化测试中打开文件管理器。

## 逐区复核 AI 生成的地图

导入地图包后，从编辑页 URL 取 `project` 和 `map`，填写复核计划。`mapId` 是编辑页的草稿 UUID。同名草稿可以并存。计划示例：

```json
{
  "projectId": "<project UUID>",
  "mapId": "<map UUID>",
  "reference": "map/source_4k.png",
  "output": "review",
  "regions": [
    {
      "id": "bridge",
      "x": 16, "y": 7, "width": 9, "height": 6,
      "referenceCrop": { "x": 2290, "y": 1040, "width": 1690, "height": 1220 },
      "protect": [{ "x": 17, "y": 8, "width": 7, "height": 4 }]
    }
  ]
}
```

`reference` 和 `output` 相对计划文件。选区以 0 为起点，宽高是格数。`referenceCrop` 以原图左上为起点，坐标和宽高单位为像素。先用桥台、道路交点、岸线等对应特征框定原图范围。原图和渲染的角度或比例可能不同，验收时按格子和地标对照。`protect` 可选，用于保护桥面、护栏和桥头接缝。`padding` 默认为 2 格，只为裁图补充邻区上下文。可用 `size: [1920, 1080]` 设置裁切前的画布尺寸。图片渲染需要 Chrome 或 Chromium，可以用 `CHROME_BIN` 指定。

在 `game-archive` 下运行这些命令。各步的 JSON 输出会给出用于下一步的文件路径。

```sh
node cli/map-review.mjs status --plan "$PLAN"
node cli/map-review.mjs inspect --plan "$PLAN"
node cli/map-review.mjs preview --plan "$PLAN" --baseline "$BASELINE" --batch "$BATCH"
node cli/map-review.mjs accept --plan "$PLAN" --review "$CANDIDATE" --note '桥头道路连续，岸边台阶与样图吻合'
node cli/map-review.mjs inspect --plan "$PLAN"
```

1. `inspect` 拉取最新草稿和纹理，输出原图裁切、现状裁切、格点标注、区域格子数据和草稿修订。AI 以原图、现状和坐标图为输入，列出有证据的改动。标注采用渲染格面高度，建筑遮挡下的标签仍是坐标参考。
2. `preview` 接收形如 `{ "baseRevision": 1, "commands": [{ "op": "setBlockHeight", "x": 24, "y": 7, "z": 1 }] }` 的批次。区域只接受 `setBlockHeight`、`setTileOverride`、`setTerrain`。有建筑地基或单位的格子只允许换贴图，保护区禁止这些改动。预览会输出候选图、候选标注、结构变化和候选文档。现状与候选复用相机和裁切框。只需导出通用批次候选时，也可用 `batch-cli.mjs preview --document-out PATH`。
3. AI 用原图复检地形轮廓、道路接缝和区域边界。达到验收条件后用 `accept` 保存候选，随后 `inspect` 会取下一个待处理区域。区域已经吻合时，可把 `baseline.json` 直接交给 `accept`。多轮尝试仍有遮挡或歧义时，用 `defer --review PATH --note TEXT` 记录原因并继续。可用 `inspect --region ID` 回看待复核区域。
4. 保存前会核对草稿修订、参考图、渲染图、素材和候选文档。同一张草稿被网页修改后，重新 `inspect` 并据此出补丁。验收记录写在计划输出目录的 `progress/` 中。

`accept` 和 `maps.save` 共用地图保存 API。服务端核对 `revision` 并写入草稿后，通过档案 WebSocket 通知打开的网页。地图列表和打开的地图会自动读取最新数据。若当前地图有未保存的编辑，页面会保留本地修改并提示版本冲突。`preview` 只生成本地候选产物。磁盘上直接改草稿 JSON 不会触发 WebSocket 通知。

## API

档案 API 为 `GET /api/v1/projects`、`POST /api/v1/projects` 和 `PATCH /api/v1/projects/:id`。

网页在 `/api/v1/changes` 使用一条 WebSocket 订阅当前档案。连接后发送 `{type:"subscribe", projectId, token}`，本地模式的 `token` 可以为空字符串。服务端按草稿预览权限校验并返回 `{type:"ready", projectId}`。后续通知包含 `{type:"change", projectId, resource, id, action, revision}`。地图创建、更新和删除已接入，分别发送 `created`、`updated`、`deleted`。订阅方在收到 `ready` 时重新拉取当前数据，以补齐断线期间错过的更新。

地图草稿 API 位于 `/api/v1/projects/:projectId/maps`。`GET /` 列出草稿，`POST /` 用 `{document}` 创建草稿，`GET /:mapId` 读取草稿，`PUT /:mapId` 用 `{revision, document}` 保存，`GET /:mapId/export` 下载已保存的战场 JSON。保存时用 `revision` 检查并发更新，过期申请返回 `409` 和服务器当前修订号。

故事分支 API 为 `GET /api/v1/projects/:projectId/story`（返回 `{revision, updatedAt, document, source}`；`source.chapters` 是 story/captions 章节数据的归一化视图，`source.derivedEdges` 是派生连线，`source.root` 是源目录）和 `PUT /api/v1/projects/:projectId/story`（`{revision, document}`，`document = {positions, edges}`，`positions` 键与 `edges` 的 `from`/`to` 必须是源数据里存在的幕 id）。从未保存过的档案 `GET` 返回 `revision: 0` 的虚拟信封，首次保存携带 `revision: 0` 创建。

### 素材生成任务

生成任务挂在素材路由下（`POST` 在 `/assets/:assetId` 之前注册，列表路径不会被当成 assetId）：

- `POST /api/v1/projects/:projectId/assets/generations` 提交 `{kind, prompt, count?}`（`kind` 同素材档案四类，`prompt` 1–500 字符，`count` 1–8 默认 1），返回 `201 {task}`。任务是异步的，提交时通常还是 `queued`。
- `GET /api/v1/projects/:projectId/assets/generations` 列出本项目任务（新任务在前）。
- `GET .../generations/:taskId` 查询单个任务：`status ∈ queued | running | completed | failed`，完成后 `assets` 列出 `{id, name, sha256}`。
- `POST .../generations/:taskId/retry` 重试失败任务（仅 `failed` 可重试，否则 `409`）；`seed` 保留，确定性适配器重试结果与首次一致。

生成结果经与手工上传相同的通道（魔数探测 → 描述符校验 → 内容寻址 blob → 入库）进入草稿库，`id` 由服务端分配（`gen.<任务前缀>.<序号>`），适配器只提供业务字段与字节。生成适配器可注入：`createApp({ generator })`，协议为 `{id, async generate({projectId, taskId, kind, prompt, count, seed, attempt}) → {assets: [{descriptor, bytes}]}}`；默认 `createLocalGenerator()` 是纯本地确定性合成（无网络、不消耗第三方额度），服务端不会自动调用任何外部服务。网页端夹具可直接用默认适配器提交 `{kind:"plant", prompt:"测试", count:1}` 轮询到 `completed`。

## 实施计划

执行顺序、第一阶段工单、API 与测试样例见 [实施与交接计划](../plans/game-archive-execution-plan.md)。新会话可直接使用该文开头的交接提示。
