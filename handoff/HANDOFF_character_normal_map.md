# Handoff：角色精灵图法线贴图

## 目标与状态

用户要求使用 `/libtv-cli` 的 LibTV General Image 3 为角色动画 sheet 生成法线图，并给 game-archive 角色描述符增加独立法线字段，让上传、发布、本地安装和角色受光渲染都能使用它。用户后来要求快速收尾，随后执行 `/handoff`。

目标尚未完成：代码接入已做，`game-archive` CLI 上传和回读还没做；运行时灯光画面也未验证。goal `goal-808a5d77-9640-4329-b327-7d2401c0be7e` rev1 仍开放。没有改档案数据库或上传 normal blob。

## 已生成资源

- 源角色图：[hero.png](game-archive/server/seed/content/characters/story_cast/hero.png)，384×1408 RGBA，SHA256 `28477fdb0644869800c76c1523f2519f60164dbb641b68f8e962a7592e97a63f`。
- LibTV General Image 3（`nebula-3`）候选先生成 512×2048，再用 `.tmp/libtv_normal_review/normalize_normal.py` 归一到源尺寸、重采样和归一化法线向量，并强制复制源图 alpha。结果：[char_hero_normal_aligned.png](.tmp/libtv_normal_review/char_hero_normal_aligned.png)，384×1408 RGBA，SHA256 `7ec3a8dcc590850a57154fa2d55f574dc5fb9e3076ae2c9f97e3e1bbb8b751cc`。此前逐像素检查确认 alpha 与源图一致。
- 模型会重绘部分帧细节；尺寸和 alpha 对齐不等于逐帧像素完美。尚未在游戏灯光下检查法线方向、错位或明暗断层。生成结果应作为可替换候选，并在档案中记录 `normal_map.source`。
- LibTV 操作已按 `libtv-cli` skill 使用官方 CLI 完成；不要通过 HTTP 或网页操作 LibTV。

## 已实现源码

- 描述符：`game-archive/src/features/assets/descriptor.mjs`、`descriptor.d.mts` 与 `server/assets.mjs` 添加可选角色字段 `normal_map:{sha256,bytes,width,height,mime,source?}`。PNG-only，尺寸必须等于主精灵图；客户端与服务端校验镜像。
- 字节 API：`server/assets.mjs` 新增 `POST/GET /api/v1/projects/:projectId/assets/:assetId/normal-map/blob`，校验 PNG、SHA、尺寸和替换并发标记，上传后保存库并重建 live sync。
- 前端：`src/features/assets/api.mjs`、`api.ts`、`api.d.mts`、`useAssets.ts` 增加上传/地址 API、尺寸预检、上传和移除；新增 `src/features/assets/editor/NormalMapUploadPanel.tsx`，并接到角色动画页 `CharacterAssetEditor.tsx`。移除需点编辑器底部“保存”。
- CLI：`game-archive/cli/commands.mjs` 新增 `assets.normal-map.upload` / `assets.normal-map.download`。
- 发布：`game-archive/server/releases.mjs` 的 `planAssetFiles` 验证并收集法线 blob，按 SHA 去重；同时修正了重复主图时提前 `continue` 导致跳过子资源的问题。Installer 本身遍历 manifest 所有文件，因此无需增加下载分支。
- Godot：`game/scripts/studio/studio_release_assets.gd` 校验法线文件清单、大小、类型和尺寸；`studio_unit_visual.gd` 可选解码 normal atlas；`game/scripts/iso/unit_sprite.gd` 给角色 Sprite3D 设置 `StandardMaterial3D` 法线材质，并按动画帧同步 `uv1_offset/scale`。无 normal 字段时回退旧路径。该文件原本已有用户改动 `move_along_path(...,on_step)`，当前 diff 保留了它。
- 文档：[docs/character_portraits.md](docs/character_portraits.md) 增加法线生成、alpha、OpenGL +Y、运行时验收和字段说明。

## 验证

- `game-archive` 的 `npm run build` 第二次通过（`tsc --noEmit && vite build`）；先前构建暴露 `api.ts` 门面漏导出的问题，已补 `uploadNormalMapBlob` 和 `normalMapBlobUrl` 后通过。构建仅有既有 Vite 配置、chunk 大小和 React directive 警告。
- 未运行测试，也未运行 Godot。
- `api.mjs` 曾意外重复定义 `assetBlobUrl`，已删除重复项。
- 还需复核最终 diff；目前源码没有执行 Godot 解析检查。

## 下一步（从这里继续）

1. 启动 game-archive 本地开发服务后，用 CLI 先读最新实体，再上传、回读。`mcp__procm-mcp__process` 当前显示没有运行中的服务。此前启动调用未成功；正确的 managed process 参数应包含 `script:"npm"` 和 `args:["run","dev"]`，cwd `E:/pixel_world/game-archive`，端口 API 4318（Vite 5173）。不要启动第二个服务。
2. CLI 语法见 `game-archive/cli/index.mjs`；字节命令使用 `--input <path> --content-type image/png`，下载使用 `--output <new path>`。先运行 `node cli/index.mjs assets.get --project-id 2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a --asset-id char_hero` 获取当前描述符。
3. 上传候选：`node cli/index.mjs assets.normal-map.upload --project-id 2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a --asset-id char_hero --input .tmp/libtv_normal_review/char_hero_normal_aligned.png --content-type image/png`。然后 GET 确认 `normal_map` 字段。
4. 用 `assets.save` 在最新描述符上补 `normal_map.source`（例如 `LibTV General Image 3 (nebula-3); resized/vector-normalized and source-alpha aligned`），再 GET 回读；用 `assets.normal-map.download` 下载到新路径并核对 SHA/尺寸。档案写入必须走 game-archive CLI，遵守已加载 `game-archive-cli` skill 的先读后写、写后回读流程。
5. 若时间允许，检查 manifest/live sync 与 Godot 运行时效果；不要删除 `.tmp/libtv_normal_review`。完成后审阅最终 diff、更新 goal 为 complete，并向用户说明构建通过、未跑测试和视觉验证限制。

## 需保留的既有用户改动

不得覆盖或清理这些原有改动：`game-archive/server/seed/content/audio/sfx/terrain/sfx_step_forest.mp3`、`sfx_step_fort.mp3`、`sfx_step_mountain.mp3`、`sfx_step_plain.mp3`、`sfx_step_snow.mp3`、`sfx_step_water.mp3`、`game-archive/server/seed/content/media_manifest.json`、`game-archive/server/seed/content/resources.index.json`、`game/scripts/battle/turn_director.gd`、`game/scripts/scenes/battle.gd`、`game/tests/battle_movement_contract.gd`、`game/tests/game_sfx_contract.gd`，以及 `game/scripts/iso/unit_sprite.gd` 中的路径步进 callback 改动。

## 建议技能

- `game-archive-cli`：档案实体/字节上传、下载和回读。
- `libtv-cli`：如果需要重生成法线，所有画布操作只走官方 CLI。
- `create-game-assets`：检查法线尺寸、alpha、帧对齐、来源和灯光表现。
- `godot-debug`：仅在需要运行态或画面验收时加载；按项目约定选择最小验证流程。
