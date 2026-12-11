---
name: game-archive-map-review
description: "在 Pixel World 中复核导入 Game Archive 的等距战棋地图。用户要按格区对照原图和网页地图、让 AI 试改方块并验收保存，或检查 CLI 保存后的网页 WebSocket 更新时使用。"
---

# Game Archive 地图逐区复核

## 连接并确认草稿

从仓库的 `game-archive` 目录运行下文命令。先在网页导入地图包并打开地图，从地址栏取 `project` 和 `map` 作为 `projectId`、`mapId`。同名地图可能对应多份草稿，以编辑页的草稿 UUID 为准。CLI 和网页必须使用同一个 Game Archive 服务。CLI 默认连接 `http://127.0.0.1:4318`，可用 `--base-url URL` 或 `STUDIO_BASE_URL` 指向其他实例。账号模式从环境变量 `STUDIO_TOKEN` 读取令牌。图片预览需要 Chrome 或 Chromium，可通过 `CHROME_BIN` 指定可执行文件。

```sh
node cli/index.mjs session
node cli/index.mjs maps.get --project-id "$PROJECT_ID" --map-id "$MAP_ID"
```

若用户只要求预览，完成比图与候选渲染后交付候选图和改动摘要。若任务包含写入，验收达到要求即可用 `accept` 保存并推进。范围以用户指定的地图与区域为准。

## 准备复核计划

优先使用用户指定的计划。需要新建时，在地图工作目录写入 `review-plan.json`。以下为桥区示例，替换为实际 UUID、原图文件和选区。

```json
{
  "projectId": "<档案 UUID>",
  "mapId": "<地图草稿 UUID>",
  "reference": "map/source_4k.png",
  "output": "review",
  "regions": [
    {
      "id": "bridge",
      "x": 16,
      "y": 7,
      "width": 9,
      "height": 6,
      "referenceCrop": { "x": 2290, "y": 1040, "width": 1690, "height": 1220 },
      "protect": [{ "x": 17, "y": 8, "width": 7, "height": 4 }]
    }
  ]
}
```

- `reference` 和 `output` 相对计划文件所在目录。新草稿或不同的复核计划使用独立的输出目录，避免混用旧的验收记录。
- `regions` 按复核顺序排列。`x/y` 是从 0 开始的格点坐标，`width/height` 是格数。`referenceCrop` 是原图左上角坐标系里的像素矩形。用桥台、道路交点、岸线等在两张图上可识别的地标定位同一区域。
- `protect` 可选，指定禁止修改的格区。`padding` 可选，默认给渲染裁图留 2 格上下文，允许编辑的范围仍是指定选区。

可用仓库内的通商古道计划查看示例。它指向本机的一张真实草稿，运行前先核对网页中的 UUID。以下两条命令分别读进度和生成基线。[示例计划](../../../tactical_maps/ch02_trade_road_pass/review-plan.json)

```sh
PLAN=../tactical_maps/ch02_trade_road_pass/review-plan.json
node cli/map-review.mjs status --plan "$PLAN"
node cli/map-review.mjs inspect --plan "$PLAN" --region bridge
```

## 一次复核一个区域

1. 运行 `node cli/map-review.mjs inspect --plan "$PLAN"` 选择下一块待处理区域，或追加 `--region ID` 指定区域。用返回的 `baseline` 路径读取 `baseline.json`，同时打开 `reference.png`、`current.png` 和 `current-grid.png`。结合 `cells` 数据定位差异，先检查道路连续性、岸线和高度台阶，再检查贴图。参考图和渲染的角度或比例可能不同，应按对应格点和地标判断。
2. 把有证据的格点改动写到批次 JSON，`baseRevision` 取本次 `inspect` 返回的 `revision`。支持 `setBlockHeight`（`z`）、`setTerrain`（`terrainId`）和 `setTileOverride`（`assetId`）。选区内的建筑地基和单位格只允许换贴图。对于桥梁方向、建筑摆位或遮挡造成的歧义，记录无法确认的具体位置。
3. 用 `preview` 生成候选图。对照原图、现状和候选图，检查目标差异是否已解决、邻区接缝是否连续，并查看 `candidate.json` 的 `diff` 和 `warnings`。如需再试，从同一基线重新生成批次，直到有一个可验收的候选。
4. 把已复检的 `candidate.json` 传给 `accept`，用 `--note` 记录具体依据。原区域已经符合要求时，传 `baseline.json` 即可记录通过，修订号不变。仍无法判断时用 `defer` 记录理由，之后可用 `inspect --region ID` 回查。下一次 `inspect` 读取下一个待处理区域，`status` 可查看整份计划的进度。

示例批次 `review-batch.json`。坐标、修订和高度应来自本次实际复核。

```json
{
  "baseRevision": 1,
  "commands": [{ "op": "setBlockHeight", "x": 24, "y": 7, "z": 1 }]
}
```

```sh
node cli/map-review.mjs preview --plan "$PLAN" --baseline "$BASELINE" --batch "$BATCH"
node cli/map-review.mjs accept --plan "$PLAN" --review "$CANDIDATE" --note '桥头道路连续，岸坡接缝与样图吻合'
node cli/map-review.mjs inspect --plan "$PLAN"
```

`BASELINE` 和 `CANDIDATE` 分别用 `inspect` 和 `preview` 返回的实际 JSON 路径。跳过歧义区域时，可用 `node cli/map-review.mjs defer --plan "$PLAN" --review "$BASELINE" --note '桥面遮住了下方格点，无法确认高度'`。若提示草稿修订、参考图或素材已变化，重新 `inspect` 并据此重做候选。原候选的修订号和文件需保留，以便检查当时的依据。

## 保存后确认网页同步

- `inspect` 和 `preview` 生成本地产物。`accept` 写入候选时和 `maps.save` 共用保存 API。服务端校验修订号后写入草稿信封，再通过 `/api/v1/changes` 通知当前档案的网页。默认草稿位于系统用户数据目录的 `pixel_world/game-archive/projects/<projectId>/maps/<mapId>.json`。直接编辑磁盘文件不会触发同步。
- 保持网页打开在同一张草稿。保存成功后，编辑页自动显示最新修订，地图列表也会更新。网页有未保存修改时会保留本地内容并提示冲突，可选择继续编辑、另存或加载服务器版本。断线后网页会自动重连并重新读取最新数据。
- 页面未更新时，先用 `maps.get` 确认 CLI 返回的修订已落盘，再核对浏览器里的 `project` 和 `map`。如果刚部署实时同步代码，先确认当前服务已加载新版并刷新旧页面一次。需排查连接时，在浏览器开发者工具的网络面板查看 `/api/v1/changes` 是否完成 `ready`，以及保存后是否收到对应地图 ID 和 `revision` 的 `change` 事件。

复核结束时，报告已通过和待复核的区域、实际写入的修订和可复查的图片路径。若只生成预览，报告候选图与证据。完整的计划字段和 WebSocket 协议见 [Game Archive 文档](../../../game-archive/README.md#逐区复核-ai-生成的地图)。常规档案、素材和 API 命令见 [game-archive-cli 技能](../game-archive-cli/SKILL.md)。
