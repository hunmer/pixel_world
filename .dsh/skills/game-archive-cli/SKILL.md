---
name: game-archive-cli
description: "使用 Pixel World 的 game-archive CLI 查询或编辑档案、地图、战役关卡、素材、媒体、资源、编辑器插件和发布版本。需要通过 AI 或脚本调用网页 API、处理修订冲突、上传下载文件或运行 CLI 集成测试时使用。"
---

# Game Archive CLI

从 `pixel_world/game-archive` 运行以下命令。CLI 使用网页同一套 `/api/v1`，所得项目 ID、草稿修订号和版本号可直接用于后续命令。

## 发现命令与连接服务

```sh
node cli/index.mjs commands
node cli/index.mjs describe maps.save
node cli/index.mjs session
node cli/index.mjs projects.list
```

- `commands` 和 `describe` 可离线运行。使用返回的 `schemaVersion`、`params`、`query`、`requiredQuery`、`body` 和 `response` 构造调用。`params` 列出精确 CLI flag，JSON 负载的业务字段以服务端 API 契约为准。[CLI 文档](../../../game-archive/README.md#cli)
- 默认服务地址是 `http://127.0.0.1:4318`。`--base-url` 优先于 `STUDIO_BASE_URL`。本地服务未运行时，可在 `game-archive` 目录用 `npm start` 启动。账号模式通过环境变量 `STUDIO_TOKEN` 提供 Bearer 令牌，避免把令牌写入命令参数、日志或文件示例。
- 用 `projects.list` 获取目标项目的 `id`。按名称匹配时，确认命中的档案唯一。地图、关卡、素材和生成任务均用各自列表取得实际 ID。

## 常用操作

| 操作 | 命令和关键参数 |
| --- | --- |
| 地图草稿 | `maps.list`、`maps.get`、`maps.create`、`maps.save`、`maps.export`。创建传 `{document}`，保存传 `{revision, document}`。 |
| 战役关卡 | `levels.list`、`levels.get`、`levels.create`、`levels.save`。关卡文档里的 `mapId` 和 `mapRevision` 指向具体地图修订。 |
| 素材和文件 | `assets.list` 可按 `kind` 分页筛选。用 `assets.save` 写入素材描述符，再用 `assets.upload` 上传字节。用 `resources.tree` 和 `resources.search` 找到资源路径，再用 `resources.download` 读取。 |
| 生成任务 | `generations.create` 传 `{kind, prompt, count?}`。用 `generations.get` 有界轮询至 `completed` 或 `failed`。`generations.retry` 只接受失败任务。 |
| 战役发布 | `releases.publish` 传按出场顺序排列的 `{levelIds}`。用 `releases.list` 查看历史，`catalog.manifest` 核对指定版本，`catalog.package` 下载 ZIP。 |

```sh
node cli/index.mjs maps.get --project-id "$PROJECT_ID" --map-id "$MAP_ID"
node cli/index.mjs maps.save --project-id "$PROJECT_ID" --map-id "$MAP_ID" --json-file update.json
node cli/index.mjs assets.list --project-id "$PROJECT_ID" --query kind=building --query limit=20
node cli/index.mjs resources.download --project-id "$PROJECT_ID" --query 'path=art/角色.png' --output copied.png
node cli/index.mjs catalog.package --project-id "$PROJECT_ID" --version "$VERSION" --output release.zip
```

- 写入地图或关卡前先读取最新信封，保留既有文档字段并使用返回的 `revision`。收到 `409` 后重新读取，对照新版内容合并改动，再用新修订保存。成功后用 `get` 核对目标字段和修订号。
- 小段 JSON 用 `--json`，较大负载用 `--json-file`。两者选其一。`--json-file -` 可读管道。原始字节上传用 `--input <路径>` 以及 `--content-type <MIME>`，也可以通过 `--input -` 读管道。
- 原始字节下载要给 `--output` 指定新文件。GET 的 JSON 响应也可以原样存盘。上传和下载时使用完整实际路径，带空格或中文的参数用引号包住。
- 删素材、删资源、安装插件、发布和设置推荐版本前，从对应读命令核对目标和用户指定的范围。写操作超时后先读取服务端状态，再判断是否需要重试。

## 按区域修正导入后的地图

使用 [地图逐区复核](../../../game-archive/README.md#逐区复核-ai-生成的地图) 的计划格式。项目和地图 UUID 从编辑页的 `project` 和 `map` 获取。指定原图、目标格区和原图像素裁切。已有计划时按计划顺序执行：

1. `node cli/map-review.mjs inspect --plan "$PLAN"`。同时查看输出的原图裁切、现状渲染和格点标注，读基线中的地形、站立高度和现有贴图。
2. 为有证据的格子生成批次，带该基线的 `baseRevision`。用 `node cli/map-review.mjs preview --plan "$PLAN" --baseline "$BASELINE" --batch "$BATCH"` 生成候选图，再按原图和现状复检。可多次试算，优先处理岸线、高度台阶和道路接缝，再处理贴图。
3. 用户授权写入且候选符合验收条件时，使用 `node cli/map-review.mjs accept --plan "$PLAN" --review "$CANDIDATE" --note "$理由"`。区域本身已经通过时，也可传 `baseline.json`。遮挡或差异暂时无法判断时，用 `defer` 记录理由。继续 `inspect` 取下一块。必要时用 `inspect --region ID` 回看待复核区域。
4. 若发生修订冲突，基于新基线重新看图和生成补丁。桥、建筑或交战配置需要单独的编辑任务。此流程的视觉决策由调用 CLI 的 AI 或用户给出。

## 解析结果和失败

业务命令成功时，stdout 输出一行 JSON，形如 `{ "ok": true, "status": 200, "data": ... }`。`204` 的 `data` 为 `null`。下载结果的 `data` 含 `file`、`bytes` 和 `contentType`。失败时从 stderr 解析一行 JSON，查看 `error.code`、`error.message`，以及 HTTP 错误保留的 `status` 和 `data`。脚本调用时分别捕获 stdout、stderr 和退出码。

| 退出码 | 处理方式 |
| --- | --- |
| `0` | 检查业务返回值。校验接口可能在 HTTP 成功时返回 `data.ok: false`。 |
| `1` | 根据 `error.code` 检查命令参数、JSON 输入或本地文件。目标文件已存在时换用新路径。 |
| `2` | 检查 HTTP 状态和服务端错误字段。`401` 或 `403` 时核对会话和权限，`404` 时核对目标 ID 或路径，修订冲突时读取 `data.revision`。 |
| `3` | 核对地址、服务状态、超时和响应类型。`--timeout` 使用毫秒，默认 `30000`。 |

## 验证 API 或 CLI 改动

```sh
npm run test:cli
```

该命令使用临时数据和随机本地端口，通过真实 CLI 子进程验证 API。新增业务路由时，同时更新命令清单，并补充对应集成场景。用路由覆盖断言检查缺漏。[命令清单](../../../game-archive/cli/commands.mjs) · [路由覆盖测试](../../../game-archive/test/cli-contract.test.mjs)
