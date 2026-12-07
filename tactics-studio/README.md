# 战棋工作室

面向战棋创作者的独立工具。一个游戏档案对应一个剧本，包含角色、地图、地皮、建筑、植物、关卡和发布版本。目标是让创作者能用浏览器做出自己的战棋游戏，玩家在同一个 Godot 客户端里通过服务器目录选择和切换剧本。

## 启动

使用 Node.js 22.12 及以上版本，在仓库根目录运行。

```bash
cd "tactics-studio"
npm ci
npm run dev
```

打开 [本地工作室](http://localhost:5173)。Vite 将 `/api` 请求代理到默认端口 `4318`。开发时可以通过 `STUDIO_PORT` 同时修改 API 端口和代理目标。执行 `npm run build` 后可用 `npm start` 由 Node.js 在同一端口提供页面和 API。

当前可新建、选择、重命名和编辑多个档案的简介。档案按 UUID 隔离，同名档案可并存。档案默认保存在 `.local/projects.json`，可用 `STUDIO_DATABASE` 指定其他文件。地图草稿默认写到该文件同级的 `projects/<projectId>/maps/`，可用 `STUDIO_MAPS_ROOT` 指定地图目录。服务仅监听本机。状态文件采用同步事务（写盘成功才提交到内存），由单个 Node 进程独占写入目录——不要用多个进程指向同一份数据目录同时写入。

## 编辑战场并进入游戏

1. 新建或选择一个游戏档案，打开「地图」，导入 `data/battlefields/arena_1v1.json`。也可以导入自己的 Godot 战场 JSON。工作室会创建一份独立草稿。
2. 在俯视或等距画布上绘制地形、放置或移动单位，以及调整关卡目标。坐标从 `(0, 0)` 开始，`x` 向右、`y` 向下。带显式 `block_layout` 的地图支持编辑高度和单位，地形类型由布局生成。
3. 保存后刷新页面，URL 中的 `project` 与 `map` 参数会打开该档案的已保存草稿。发生版本冲突时，可以重新加载服务器版本或将当前编辑另存为新草稿。「导出文件」会先保存未提交的编辑，再下载服务器上最近保存的战场 JSON。
4. 将导出的 JSON 放入 Godot 的 `user://battlefields/`。可以从 Godot 编辑器的「项目 → 打开用户数据文件夹」找到 `user://`，缺少 `battlefields` 时新建该子目录。给导出文件取一个唯一文件名，例如 `studio_arena_review.json`，避免同名内置文件优先显示。
5. 在仓库根目录用显式战场入口启动，`--battlefield` 填实际文件名，并确认游戏打开的是导出的地图。

   ```bash
   godot --path . res://scenes/Game.tscn -- --battlefield=studio_arena_review.json
   ```

   macOS 上如果 `godot` 不在 `PATH`，可用 `/Applications/Godot.app/Contents/MacOS/Godot`。也可以直接运行世界场景，按 `O` 在战场列表中选择导出的地图。

## 发布并安装战场

1. 在地图页保存草稿，然后在「发布」面板发布当前修订。面板会显示版本号及验证结果。再次发布同一保存修订会返回已有版本。
2. 从 Godot 标题页或战略地图打开「工作室项目」，输入服务基础地址。本机默认可用 `http://127.0.0.1:4318`。选择「读取目录」，再下载对应项目的推荐版本。
3. 从「已安装」选择版本游玩。成功安装后可离线进入。同一服务器中各项目分别保留自己的继续记录，同名关卡也能独立恢复。

## 测试

从仓库根目录运行。

```bash
npm --prefix tactics-studio test
npm --prefix tactics-studio run build
python3 tools/run_contracts.py --test battlefields --out "$(mktemp -d)"
```

### Node → Godot 战场接缝（test:seam）

`npm --prefix tactics-studio run test:seam`（也包含在 `npm test` 中）启动使用临时数据的 HTTP 服务，创建草稿、保存编辑并下载 5 个战场。随后将下载原件交给 headless Godot 的 `tests/tactics_studio_battlefield_contract.gd`，由真实加载器断言编辑坐标、角色、胜负条件、增援与建筑。单独执行 `python3 tools/run_contracts.py --test tactics_studio_battlefield --out "$(mktemp -d)"` 也可以验证 Godot 加载器与内置样例。

接缝测试还通过真实发布接口创建两个关卡 ID 相同的项目，由 Godot 下载并安装，再从本地按 A → B → A 加载。下载、清单和会话的单独契约可用 `python3 tools/run_contracts.py --test studio_install studio_http studio_session` 执行。

可用 `GODOT` 指定 Godot 可执行文件，macOS 默认使用 `/Applications/Godot.app/Contents/MacOS/Godot`，其他平台默认从 `PATH` 查找 `godot`。

### Godot 呈现契约

在仓库根目录运行 `python3 tools/run_contracts.py --test studio_unit_visual studio_presentation_scene studio_dialogue_portrait stage_backdrop immersive_battle_integration`。契约在真实战斗中验证角色帧格、落脚锚点、移动动画与战前对话时序，并覆盖左右立绘、缺图回退、舞台背景的选择与显隐。

在工作室的关卡表单可以编辑战前对话分支、预览对话并选择左右角色立绘，也可以从五种内置演出背景中选择并预览双方站位。发布版本包含对话所引用的自定义素材。

### 正式 Windows 包验收

安装与本机 Godot 版本一致的 Windows 导出模板，在仓库根目录执行下列命令。发布验收使用临时服务、独立客户端数据目录和导出的正式包。

```bash
godot --headless --path . --export-release "Windows Player"
GODOT=/path/to/godot npm --prefix tactics-studio run test:release
# 或显式指定包目录（缺产物直接失败）：
RA_PACKAGE_DIR=/path/to/pack GODOT=/path/to/godot node --test tactics-studio/test/release_acceptance.test.mjs
```

验收覆盖包内容、HTTP 下载、真实战斗结算（A/B 两剧本共四关默认全走真实战斗与真实结算链路）、项目间存档隔离及停服后的离线恢复。胜负夹具使用受支持的公开难度设置：建档难度档 `profile_difficulty`（默认 `squire`，敌方 novice AI + 敌军降级）与托管玩家 AI `host_ai`（默认 `hard`），均可经 spec/env 覆盖。

正式包只在两条显式路径被消费：`npm run test:release`（默认导出目录 `.tmp/export/win_player`）或 `RA_PACKAGE_DIR=<包目录>`；两者缺必要产物时测试直接失败。`npm test` 默认跳过正式包验收。调试开关：`RA_SKIP_BATTLE=1` 全部回退模拟结算，`RA_A2_SIMULATED=1` 仅 A 二关回退模拟结算。

要用浏览器实际发布的剧本复跑，设置 `RA_EXTERNAL_BASE`、`RA_EXTERNAL_PROJECT_A` 和 `RA_EXTERNAL_PROJECT_B`。可用 `RA_EXTERNAL_VERSION_A/B` 选择版本（默认 1），用 `RA_EXTERNAL_LEVELS_A/B` 指定各项目按发布顺序排列的两关 ID，用 `RA_PROF_NAME_A/B` 指定各项目的剑士职业预期名称。外部服务由调用方管理，离线探针只读取本地安装和存档。

## API

档案 API 为 `GET /api/v1/projects`、`POST /api/v1/projects` 和 `PATCH /api/v1/projects/:id`。

地图草稿 API 位于 `/api/v1/projects/:projectId/maps`。`GET /` 列出草稿，`POST /` 用 `{document}` 创建草稿，`GET /:mapId` 读取草稿，`PUT /:mapId` 用 `{revision, document}` 保存，`GET /:mapId/export` 下载已保存的战场 JSON。保存时用 `revision` 检查并发更新，过期申请返回 `409` 和服务器当前修订号。

### 素材生成任务

生成任务挂在素材路由下（`POST` 在 `/assets/:assetId` 之前注册，列表路径不会被当成 assetId）：

- `POST /api/v1/projects/:projectId/assets/generations` 提交 `{kind, prompt, count?}`（`kind` 同素材档案四类，`prompt` 1–500 字符，`count` 1–8 默认 1），返回 `201 {task}`。任务是异步的，提交时通常还是 `queued`。
- `GET /api/v1/projects/:projectId/assets/generations` 列出本项目任务（新任务在前）。
- `GET .../generations/:taskId` 查询单个任务：`status ∈ queued | running | completed | failed`，完成后 `assets` 列出 `{id, name, sha256}`。
- `POST .../generations/:taskId/retry` 重试失败任务（仅 `failed` 可重试，否则 `409`）；`seed` 保留，确定性适配器重试结果与首次一致。

生成结果经与手工上传相同的通道（魔数探测 → 描述符校验 → 内容寻址 blob → 入库）进入草稿库，`id` 由服务端分配（`gen.<任务前缀>.<序号>`），适配器只提供业务字段与字节。生成适配器可注入：`createApp({ generator })`，协议为 `{id, async generate({projectId, taskId, kind, prompt, count, seed, attempt}) → {assets: [{descriptor, bytes}]}}`；默认 `createLocalGenerator()` 是纯本地确定性合成（无网络、不消耗第三方额度），服务端不会自动调用任何外部服务。网页端夹具可直接用默认适配器提交 `{kind:"plant", prompt:"测试", count:1}` 轮询到 `completed`。

## 实施计划

执行顺序、第一阶段工单、API 与测试样例见 [实施与交接计划](../plans/tactics-studio-execution-plan.md)。新会话可直接使用该文开头的交接提示。
