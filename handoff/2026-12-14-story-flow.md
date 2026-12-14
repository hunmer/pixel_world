# 游戏流程画布与 Godot 试玩交接

## 当前状态

用户先要求能编排和分支的游戏流程画布，随后明确「一个章节一个分组」，最后要求增加实际可播放的「视频」和「对话」，并复用 Godot 现有对话界面。上述编辑和本机试玩已实现。目标档案 `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a` 已生成 21 个章节分组、83 个对话节点和 9 个地图引用。现有分支包含第 11 章的 A/B 路线，两条路线在第 16 章汇合。验收时项目资源里没有可供编排的 `.ogv`。

试玩目前以一个章节分组或单个节点为范围。组内连线控制推进，有多条出边时提供选择。组内没有可用连线时按节点添加顺序播放。地图和章节引用保留在画布中，也可作为组内连线的中间节点。正式战役接入、跨组连续试玩和视频发布均属于后续范围。若后续任务涉及正式分发，先了解现有战役的本地同步与版本发布链路。[发布与加载速查](../docs/archive_flow.md)

## 接续入口

| 要查什么 | 入口 |
| --- | --- |
| 四个素材标签、拖入分组、保存和试玩按钮 | [StoryWorkspace.tsx](../game-archive/src/features/story/StoryWorkspace.tsx) · [ChapterSidebar.tsx](../game-archive/src/features/story/ChapterSidebar.tsx) · [flowGraph.ts](../game-archive/src/features/story/flowGraph.ts) |
| 持久化格式及现有项目数据 | [storyGraph.mjs](../game-archive/shared/storyGraph.mjs) · [目标档案 story.json](../game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/story.json) |
| `POST /api/v1/projects/:projectId/story/play` 接收 `{ revision, flowId, nodeId? }`，读取已保存数据并启动本机 Godot | [story.mjs](../game-archive/server/story.mjs) · [godot-preview.mjs](../game-archive/server/godot-preview.mjs) · [resource-tree.mjs](../game-archive/server/resource-tree.mjs) |
| 启动参数 `--story-flow-preview=<绝对 JSON 路径>`、视频播放、对话和分支 | [StoryFlowPreview.tscn](../game/scenes/StoryFlowPreview.tscn) · [story_flow_preview.gd](../game/scripts/scenes/story_flow_preview.gd) · [story_flow_preview_data.gd](../game/scripts/story/story_flow_preview_data.gd) · [story_captions_overlay.gd](../game/scripts/battle/story_captions_overlay.gd) |

旧档案的 `kind: "scene"` 就是画布里的「对话」，无需迁移。`kind: "video"` 的 `refId` 是项目资源相对路径，当前使用 Godot 原生支持的 Ogg Theora（`.ogv`）。从网页打开目标档案的「故事分支 → 游戏流程」，保存后即可单独或整组试玩。视频可先在资源管理器上传到项目目录，再返回「视频」标签刷新。工作区有其他并行改动，接手前先核对 `git status` 和所需文件的差异。

## 验证记录

- 在 `game-archive/` 运行 `npm run build` 成功。`node --test shared/storyGraph.test.mjs server/story.test.mjs server/maps.test.mjs server/resource-tree.test.mjs` 共 47 项通过。
- 在仓库根运行 `python3 tools/run_contracts.py --group dialogue --no-warmup --godot <Godot可执行文件>` 共 3 项通过，另跑了 UI 契约。Godot 契约用真实 Theora 文件验证自然播完后进入对话、选择分支、单节点模式和损坏或缺失的视频。另用无界面脚本成功解析目标档案全部 83 个对话引用。[Godot 流程契约](../game/tests/story_flow_preview_contract.gd) · [API 契约](../game-archive/server/story.test.mjs)
- 在现有 `http://127.0.0.1:4318` 工作台确认四个标签、21 个分组和对话草稿添加。Godot 播放验证使用无界面契约，桌面窗口视觉效果未实测。

## Suggested skills

- `game-archive-cli` 用于查询或编辑实时档案和资源，确认项目所在的数据根并处理修订冲突。
- `godot-debug` 用于确需桌面画面、交互或断点的验证。逻辑优先走现有无界面契约。
- `dialogue-systems` 用于扩展对话选择和路线。优先复用现有字幕解析器与 SRPG 对话界面。
- `ego-browser` 用于验证工作台中的拖拽、标签和保存交互。
