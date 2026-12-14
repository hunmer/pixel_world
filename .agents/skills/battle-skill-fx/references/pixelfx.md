# 特效与音轨操作单

以 `game-archive/tools/PIXELFX.md`、`game-archive/shared/pixel_effect.mjs` 和当前工具代码为准。旧交接文档 `handoff/2026-12-14-pixelfx-immersive-preview.md` 记录的是独立预览阶段。

## 选择制作路径

- **复用**　查内置库中的 effect，确认 anchor、时长和事件。已有图集可直接绑定，按技能单独调整表现参数。
- **已有动画 JSON**　在特效编辑器「动画」导入带 `effect` 的描述符或裸载荷，核对当前表单的 ID、分类和名称。导入后保存才会写入档案。
- **新动画**　检查 `game-archive/tools/pixelfx-bake.mjs` 的 `EFFECTS` 及上游 pixelfx-studio。选择已存在的源效果，或在可编辑的源工程实现并注册原创效果。使用唯一 slug、真实 fxId、fps、名称及标签。按起手、命中峰值、消散设计一轮动画。检查人物脚底或命中点与 pivot 对齐，透明边缘和最后一帧无残影。更新来源及授权记录，参考 `game-archive/tools/PIXELFX_LICENSE.md`。只有现成帧序列时，可直接按下列结构打包透明图集并导入 JSON。

### 载荷核对

`kind: "effect"` 的 `effect` 内含 version 1、frameWidth、frameHeight、columns、frameCount、fps、pivotX、pivotY、pngBase64，按需补 gifBase64、source、events、audio。横向优先排列，宽为 columns × frameWidth，高为 ceil(frameCount / columns) × frameHeight。帧边 1～512，帧数 1～240，列数 1～帧数，fps 1～60，锚点为帧内整数像素。图集单边不超过 4096，面积不超过 8388608 像素。Base64 去掉 data URL 前缀，PNG、GIF、音轨合计最多 491520 个字符。超限优先裁透明边并同步修正 pivot、精简缩略图和压缩音轨，再考虑改帧率并重排事件。

## 时间轴与声音

1. 先逐帧定位视觉峰值，记录「类型、JSON 帧、界面帧、秒数」。界面从 1 开始，JSON 从 0 开始。事件秒数为 frame / fps，音轨在动画时间内播放一次。事件帧范围 0 至 frameCount − 1。同类型同帧不可重复，按时间排序。用 damage、heal 或 status 表示类型，界面按同类顺序显示伤害 1、伤害 2 等。
2. 优先使用已有或用户提供的 WAV、MP3。需要生成且任务允许外部生成时，使用可用的 `libtv-cli` Skill，先用 `libtv model search --type audio` 查 Seed Audio 1.0，再按 CLI 当前模型 schema 和画布上下文创建音频节点、提交、查询完成并取回成品。记录所用模型和来源。沿用已有任务标识查询，避免重复生成。提示词写明材质、起手、冲击时刻、尾音长度、无语音和音乐。模型不可用时保留事件，说明声音缺口。
3. 裁掉多余前导静音，控制峰值避免削波。多次冲击混到同一轨。时间轴整体拖动只能平移音轨，改变两个冲击的间隔需重剪音频。若第一个音峰在音频内第 p 秒，起始帧约为 round(首事件帧 − p × fps)。若为负值，先修剪前导。检查尾音在演出停止前自然结束。
4. 在「动画 → 音效与事件」上传音频，拖动波形上的事件标记和音效起点。逐帧与正常速度分别核对，保存后重新打开或导出回读。保留可复现源文件，避免下次烘焙丢失手工修改。

例如 12 fps 的火柱，JSON 第 7、24 帧分别对应界面第 8、25 帧，约 0.583 秒和 2.000 秒。首峰在音轨开头时，音轨从第 7 帧开始，第二峰在轨内约 1.417 秒。事件片段如下。

```json
{"events":[{"type":"damage","frame":7},{"type":"damage","frame":24}]}
```

同级的 `audio` 由编辑器写入 format、frame、base64。多段伤害或治疗会均分本次整数值，余数从第一段开始分配，零值跳过。状态显示一次。缺匹配事件会回退原有飘字。检查事件总和与结算一致。

## 可复现烘焙与增量导入

工具路线的新 slug 还需更新 `game-archive/tools/pixelfx-cues.mjs` 的 cues。当前函数直接取配置并读同名音频，添加多段时同步 trackFps 和格式分支，把成品放进 `game-archive/tools/pixelfx-audio/`。无音轨时明确返回仅含 events 的载荷，无事件时返回空对象。不要让新 slug 在读取不存在的文件时中断烘焙。

确认 Node、ffmpeg、ffprobe 和源目录可用。可用 `--fx-root` 指定 pixelfx-studio，或设 PIXELFX_ROOT。以下示例从仓库根执行，替换示例 ID。烘焙会处理整个 EFFECTS 表，选用独立输出目录保护已有产物。

```bash
node "game-archive/tools/pixelfx-bake.mjs" --out ".tmp/battle-skill-fx"
node "game-archive/tools/pixelfx-bake.mjs" --out ".tmp/battle-skill-fx" --check-only
node "game-archive/tools/pixelfx-import.mjs" --bake-dir ".tmp/battle-skill-fx" --only "fx_frost_nova" --dry-run
```

检查 manifest、透明 PNG、GIF、事件与音轨。服务未启动时可在 `game-archive` 目录运行 `npm run dev`，默认 API 端口 4318。导入器锁定内置战棋档案。需要演示技能才将过滤参数改为 `--only "fx_frost_nova,demo_frost_nova"`。确认计划和任务范围后去掉 `--dry-run` 写入，先保存 effect，再保存引用它的 skill。相同条目跳过，冲突时比较差异，通过编辑器更新目标或改用新 ID，保留其他引用。回读持久化后的帧、音轨及引用。网页「在 Godot 测试」使用当前表单临时快照，启动成功只说明进程已启动。
