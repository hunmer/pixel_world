---
name: building-normal-map
description: 在 Pixel World 中用 LibTV General Image 3 给四向等距战棋建筑生成、校验和配置法线贴图。适用于为新建筑接入昼夜与局部灯光、替换旧法线图，或排查光向反转、方向错帧和贴图拉伸。
---

# 建筑四向法线贴图

从仓库根目录执行命令。Godot 工程在 `game/`，`res://` 从该目录解析。战棋使用 **Godot 4.7 GL Compatibility、45° 方位 / 30° 俯角的正交 2:1 投影**：建筑原图已经画成等距视角，应保持四向 billboard、占地和 pivot 规则；不要把原图当固定世界朝向的竖直 Quad 再斜看，也不要另起 `CanvasTexture` / `Light2D` 渲染链。

## 1. 以实际色图为参考，用提示词生图

先确认战场使用的资产 ID、色图来源和内容哈希。四向色图必须是横排四张等大的正方形，顺序 `dir_0` → `dir_3`。内置瞭望塔参考为 `game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/buildings/medieval_watchtower/sheet.png`（2048×512，每帧 512×512）。不要从截图、缩略图或已上光的场景生成。

加载 `libtv-cli` 技能；所有 LibTV 画布／节点／上传操作使用官方 CLI。先用 `libtv account info` 和 `libtv model search "general image 3"` 检查账号与模型。用已有或按 CLI 帮助新建的画布 UUID，下列示例用显式 `-p`，不改变当前仓库的 LibTV 绑定。`-s model=` 填模型名 `General Image 3`（非 `nebula-3`）。

```bash
libtv upload "建筑原图" -p "$CANVAS" -f "$SOURCE_SHEET"
libtv node create "建筑四向法线" -p "$CANVAS" -t image \
  --left "建筑原图" -s "model=General Image 3" -s modeType=image2image \
  --prompt "$PROMPT" --run
```

`PROMPT` 可直接用下面这段，尺寸按实际素材替换；模型若不能输出准确像素数，优先保住 4:1 比例与四格坐标。`--run` 等待终态 JSON，取成功结果 URL 保存原始产物；不要拿任务 ID 当成完成，也不要重复提交或自行轮询。优先生成一张，先验收再批量做。

```text
Convert the connected four-view orthographic building sprite sheet into a tangent-space OpenGL normal map. Keep the 4:1 horizontal layout, exactly four equal square slots, same left-to-right view order, and preserve each view's silhouette, transparent padding, pivot, footprint and pixel alignment with the reference. Output 2048×512 if supported. Encode normals as linear RGB data: +X red to the right, +Y green up, +Z blue toward the viewer; flat surfaces use RGB (128,128,255). Encode roof slopes, walls and restrained relief on stone and trim; do not reproduce albedo, highlights, cast shadows, ambient occlusion, text, labels, or background. Do not redesign, move, mirror, crop or rotate any view.
```

## 2. 后处理和资源检查

- 原始生成图和最终 `normal.png` 分开存放。瞭望塔曾得到 4096×1024：先逐帧确认几何和 padding 对得上，再把各帧按原图尺寸缩放并按原顺序拼回。不要靠拉伸或重贴 alpha 掩盖错位；明显错位应重做。若缩放／混合大幅改变向量，用支持法线的工具重归一化。
- 用原始色图的 alpha 通道替换生成图 alpha。用 Pillow 等工具检查尺寸相同、每方向轮廓与 alpha 一致、透明像素真实存在；以叠图检查屋脊、檐线、墙角和地基是否逐帧对准。法线的偏色是向量编码，不是最终画面；蓝紫色外观也不证明光向正确。
- 输出到 `game/assets/buildings/<building>/normal.png`。记录原图路径与哈希、模型、画布／任务 ID、提示词、尺寸和处理过程，不覆盖原建筑生成配方。历史瞭望塔画布为 `8210131c9b0b4fa5b1928771509de35d`，任务 `20261212110203658412737`。`tools/prepare_lighting_assets.py` 是该样例的一次性处理记录，会就地写瞭望塔法线并重写火把图，不用于通用批处理。

## 3. Godot 导入与建筑接线

1. Import 面板将 `normal.png` 作为普通 `Texture2D` 导入，法线数据保持线性，不当作 sRGB 色图；OpenGL +Y 图不启用 **Normal Map Invert Y**。瞭望塔的 `.import` 示例使用 `compress/mode=0`（无损）、`compress/normal_map=1`、`process/normal_map_invert_y=false`、`mipmaps/generate=false`。改后重新导入；提交源 PNG 和项目追踪的导入配置，不提交 `.godot/` 缓存。最近邻过滤由材质配置。
2. `game/scripts/assets/user_asset_visual_adapter.gd` 的 `_building_visual()` 目前**只为瞭望塔绑定法线**，不是放入 PNG 就自动发现。为新建筑用明确的资产 ID／内容哈希绑定资源；不要改色图身份、快照或占地来识别法线。将同一方向的法线作为该 `visual.directions[i]["normal_texture"]`，缺失或尺寸不符则保留无该贴图的旧渲染路径。
3. `game/scripts/iso/battlefield_renderer.gd` 的 `_building_block_for()` 将方向贴图传到 block（方向为 `(相机象限 - 建筑旋转) mod 4`），`game/scripts/iso/isometric_terrain_3d.gd` 的 `_append_prop()` / `_prop_material()` 把它交给 `StandardMaterial3D`。启用 `normal_enabled` 和逐像素受光，保留 billboard、alpha scissor、原有地基锚点和深度修正；没有法线的旧道具仍走 unshaded。
4. **检查材质的实际 UV，不只检查字段存在。** 当前建筑色帧通常已切为独立纹理，瞭望塔法线则是包住整张图的 `AtlasTexture` 区域；不要假设 3D 材质会自动应用其裁切。接新建筑优先在加载阶段切成同尺寸的独立法线帧并缓存，以相同 `0–1` UV 采样；若用两个完整 atlas，则显式保证色图和法线使用相同格区、偏移和缩放。不要每格刷新时重新切图。

## 4. 验收与调光

```bash
python3 tools/run_contracts.py --test building_visual
# 或直接执行
# godot --headless --path game --script res://tests/building_visual_contract.gd
```

- 代码断言至少覆盖四帧尺寸、帧索引随建筑旋转／相机象限变化、材质绑定及旧无贴图资源回退。不要以单帧或资源非空断言代替四向验收。
- `game/scenes/LightingTest.tscn` 可快速预览单建筑，另外用 `game/data/battlefields/building_demo.json` 对照战场真实摆放路径。保持相同镜头、时刻与位置，对比有／无法线，再分别检查白天、夜晚和暖色侧光下的屋顶与墙面，确认高光／暗面方向、锚点、透明边缘和四象限均正常。若只需降低浮雕感，先调 `normal_scale`，不要靠大幅提高火把亮度掩盖问题。
- 环境光与日照用现有 `SunlightSystem`，暖色点光由火把 `OmniLight3D` 提供。单场景可用检查器「火把光源」分组微调；地图编辑器走「素材 → 光源」火把笔刷，逐格保存 `light_energy`、`light_color`、`light_range`。法线负责表面方向，不负责实体厚度或真实遮挡。
- 真正的 `--headless` Dummy 渲染只能验证代码与数据，不能截图。需要画面时先加载项目 `godot-debug` 技能，按授权流程用 Compatibility/OpenGL 渲染读取视口；未做实际画面检查时明确写「未视觉验收」。
