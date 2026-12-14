---
name: building-shadow-check
description: 检查 pixel_world 等距建筑的地基阴影、悬浮、占地缺失和四向错位。按地图与建筑 ID 输出 PNG、接地点命中和冲突报告，比较锚点、缩放、不规则占地及 NPC 移位方案。适用于装备铺、营火等组合建筑。
---

# 建筑阴影检查

从仓库根运行。使用 Node 22 和本机 Chrome，可用 CHROME_BIN 指定浏览器。仅离线读取地图和原图，不调用生成服务。脚本只写输出目录。

## 定位并绘图

从当前项目地图的 buildings 找到 asset_id 和 instance_id，核对 user_assets 中的素材名称。优先读项目最新 info.json 及同目录 blocks.json，也支持 tactical_maps 下的独立战场 JSON。多座同类建筑用 --instance 选定，否则预览首座。脚本按地图快照的 SHA-256 校验图集，可用 --sheet 指定本地路径。

```sh
S=".agents/skills/building-shadow-check"
M="game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/maps/39bc1e21-5e2b-48a1-b1db-ee66c86b96a7/info.json"
node "$S/scripts/check.mjs" --map "$M" --asset pine_forge --instance pine_forge_12_31 --out "tmp/shadows/current"
node "$S/scripts/check.mjs" --map "$M" --asset pine_forge --plan "$S/forge.json" --out "tmp/shadows/plan"
```

先查看 views.png，左栏仅模拟平地接触阴影，右栏为占地和锚点。四个视角分别按相机与实例相对旋转取帧。仅支持 2048×512、frame 锚点、已校准地面宽度的室外建筑。`render.shadow_mode` 为 `alpha` 时按四向帧的透明通道模拟物件投影，网格和采样命中只表示阻挡范围。大型建筑默认使用 `footprint`，按 Godot 地基外缘内收 0.14 格、羽化 0.50 格、最多压暗 28% 模拟阴影。游戏中另有随太阳移动的方向阴影，按占地格或直立轮廓投射。检查时间变化时用同一机位对照 08:24、12:00、15:36，核对早晚方向相反、正午投影缩短。邻楼阴影、高差和天气须另行复核。

## 指定修复方案

参考 [装备铺示例](forge.json)，为目标建筑另存 JSON。不要套用其他建筑的格子。

- asset 写素材 ID。contacts 用帧号 0–3 作键，每帧手工标记桌腿、柱脚、轮子、桶底等接地点的 [x,y]，像素坐标相对该 512×512 帧左上角。不要采屋顶或投射阴影。没有标记时只做视觉检查，不报告命中率。
- render 仅写需替换的渲染字段。整组同向偏移先调 pivot，四边都外溢再调 ground_width_px，增大该值会缩小贴图。局部外伸或镂空写完整 footprint，保留基准 w、h，cells 用未旋转局部格，每边最多外扩两格。报告中的 cell 为相机旋转后的格，只有帧 0 且实例缩放为 1 时可直接照抄。阴影格也会阻挡通行，避免把空地一并填满。
- 先不写 npcMoves 检查重叠。确需移位时写 name、from、to，使用零基地图坐标。脚本在内存中模拟移动，检查建筑、单位、增援、空洞与地形。仍需按游戏规则核对走道和交互距离。
- 复跑后查看 compare.png 的当前与建议、views.png 的全部朝向和 report.json 的 conflicts、points。可用 `{"render":{"shadow_mode":"alpha"}}` 比较两种投影。红点表示标注落在占地外，绿点仅表示格内命中。单帧偏差很大时单独校准该帧的物件位置，避免扩大所有朝向的阻挡。
- 向用户展示对比图，给出参数差异、未命中点、NPC 调整与适用范围。只要求检查和建议时保留原数据。获得修改指示后再同步素材库、地图快照和生成源，并检查其他引用地图。
