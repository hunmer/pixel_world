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

当前可新建、选择、重命名和编辑多个档案的简介。档案按 UUID 隔离，同名档案可并存。档案默认保存在 `.local/projects.json`，可用 `STUDIO_DATABASE` 指定其他文件。地图草稿默认写到该文件同级的 `projects/<projectId>/maps/`，可用 `STUDIO_MAPS_ROOT` 指定地图目录。服务仅监听本机。

## 编辑战场并进入游戏

1. 新建或选择一个游戏档案，打开「地图」，导入 `data/battlefields/arena_1v1.json`。也可以导入自己的 Godot 战场 JSON。工作室会创建一份独立草稿。
2. 在俯视格子上绘制地形、放置或移动单位，或调整关卡目标。坐标从 `(0, 0)` 开始，`x` 向右、`y` 向下。带显式 `block_layout` 的地图可以导入和导出，地形与高度在 P1 中只读。
3. 保存后刷新页面，URL 中的 `project` 与 `map` 参数会打开该档案的已保存草稿。发生版本冲突时，可以重新加载服务器版本或将当前编辑另存为新草稿。「导出文件」会先保存未提交的编辑，再下载服务器上最近保存的战场 JSON。
4. 将导出的 JSON 放入 Godot 的 `user://battlefields/`。可以从 Godot 编辑器的「项目 → 打开用户数据文件夹」找到 `user://`，缺少 `battlefields` 时新建该子目录。给导出文件取一个唯一文件名，例如 `studio_arena_review.json`，避免同名内置文件优先显示。
5. 在仓库根目录用显式战场入口启动，`--battlefield` 填实际文件名，并确认游戏打开的是导出的地图。

   ```bash
   godot --path . res://scenes/Game.tscn -- --battlefield=studio_arena_review.json
   ```

   macOS 上如果 `godot` 不在 `PATH`，可用 `/Applications/Godot.app/Contents/MacOS/Godot`。也可以直接运行世界场景，按 `O` 在战场列表中选择导出的地图。

## 测试

从仓库根目录运行。

```bash
npm --prefix tactics-studio test
npm --prefix tactics-studio run build
python3 tools/run_contracts.py --test battlefields --out "$(mktemp -d)"
```

### Node → Godot 战场接缝（test:seam）

`npm --prefix tactics-studio run test:seam`（也包含在 `npm test` 中）启动使用临时数据的 HTTP 服务，创建草稿、保存编辑并下载 5 个战场。随后将下载原件交给 headless Godot 的 `tests/tactics_studio_battlefield_contract.gd`，由真实加载器断言编辑坐标、角色、胜负条件、增援与建筑。单独执行 `python3 tools/run_contracts.py --test tactics_studio_battlefield --out "$(mktemp -d)"` 也可以验证 Godot 加载器与内置样例。

可用 `GODOT` 指定 Godot 可执行文件，macOS 默认使用 `/Applications/Godot.app/Contents/MacOS/Godot`，其他平台默认从 `PATH` 查找 `godot`。

## API

档案 API 为 `GET /api/v1/projects`、`POST /api/v1/projects` 和 `PATCH /api/v1/projects/:id`。

地图草稿 API 位于 `/api/v1/projects/:projectId/maps`。`GET /` 列出草稿，`POST /` 用 `{document}` 创建草稿，`GET /:mapId` 读取草稿，`PUT /:mapId` 用 `{revision, document}` 保存，`GET /:mapId/export` 下载已保存的战场 JSON。保存时用 `revision` 检查并发更新，过期申请返回 `409` 和服务器当前修订号。

## 实施计划

执行顺序、第一阶段工单、API 与测试样例见 [实施与交接计划](../plans/tactics-studio-execution-plan.md)。新会话可直接使用该文开头的交接提示。
