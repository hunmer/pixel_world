# 战棋环境特效记录

对照 Lumina 的 Wind、GroundDetail、Particles、CameraRig 和 Water。面向 Battle 战场，沿用 Godot GL Compatibility、固定地图、正交选格和现有太阳光。只改变表现，不写入存档或战斗随机序列。

勾选表示实现并完成代码层检查。截图验收单独记录。每项的提交可通过 `git log --oneline -- docs/lumina_effects.md` 查询。

## 环境动态

- [x] 01 共享风向、风力和阵风
- [x] 02 树冠摆动
- [x] 03 立体草丛和草浪
- [x] 04 落叶与花瓣
- [x] 05 空气微尘
- [x] 06 移动云影

## 空间和光照

- [x] 07 远景空气透视
- [x] 08 移轴景深
- [x] 09 林间光束
- [x] 10 水面波光
- [x] 11 沉浸式透视与镜头恢复
- [x] 12 局部光源和泛光

## 环境交互

- [x] 13 昼夜联动
- [x] 14 天气与风场
- [x] 15 角色拨草
- [x] 16 技能冲击
- [x] 17 群系粒子
- [x] 18 树影和建筑投影

## 验收

- [x] 19 固定测试地图与自动断言
- [x] 20 Godot 实机截图检查

重点检查树根和草根、地形边界、遮挡、角色读图、投影切换及恢复。对比不同时间的画面，记录截图位置和未覆盖内容。

## 复现

1. 用 Godot 打开 `game/project.godot`，运行 [LuminaGlade.tscn](../game/tests/LuminaGlade.tscn) 当前场景。
2. 场景读取 [林间渡口](../game/tests/fixtures/battlefields/lumina_glade.json)，通过 Battle 地图预览路径创建 16×12 战场、两名单位、瞭望塔和两支火把。场景自动拍摄后退出，覆盖下列同名 PNG。测试场景已排除在最近启动记录之外。
3. 在仓库根目录执行 `python3 "tools/run_contracts.py" --godot "/Applications/Godot.app/Contents/MacOS/Godot" --test battle_environment` 检查风力、植被分布、光照、命中反馈、镜头恢复、转向和选格。

## 接入说明

- Battle 在渲染前启用 [环境节点](../game/scripts/iso/battle_environment.gd)。树冠使用内置树木目录中的贴图，树桩除外。自定义素材不自动判断为树。草和漂浮物使用按效果合批的四边形，位置以格子顶面为准。
- 在地图 JSON 顶层设置 `"weather": "rain"` 或 `"weather": "snow"`。缺省为 `clear`。天气改变阵风、雾浓度、粒子和屏幕色调。战斗时钟另行控制太阳、林光、萤火、火把和水面。泛光使用火把局部光晕。
- 正常选格保留正交投影。战场内交战与独立舞台按约 28° 视场角构图，推近过程中视场角随取景高度变化。移轴效果按屏幕高度模拟。风场接收战场内的移动和伤害事件，独立舞台不修改真实战场。多个单位同时移动或多目标同时受击时，仅保留最后一个扰动中心。

## 2026-12-13 实机检查

Godot 4.7.1，Apple M1 Max，GL Compatibility。由编辑器运行当前场景，测试脚本通过视口保存原始截图。首轮发现塔顶被裁、火把挡人和草丛轮廓偏方，调整取景与布局，细分草叶轮廓。旋转改用 Battle 的转向入口，建筑换面保留草丛批次。

| 检查 | 画面 | 观察结果 |
| --- | --- | --- |
| 环境运动 | [晴天](lumina/day.png) · [稍后](lumina/wind.png) | 塔顶和地图边界完整。树、草、水面细节随时间变化，角色站位稳定。 |
| 透视 | [交战](lumina/close.png) · [冲击](lumina/impact.png) | 双方与血条可辨，火把在角色两侧。通过表现接口触发一次冲击，未扣实际 HP。 |
| 返回与转向 | [恢复](lumina/restored.png) · [转向](lumina/rotated.png) | 返回原取景，转向后仍能分辨双方。选格和投影由契约断言。 |
| 天气 | [雨](lumina/rain.png) · [雪](lumina/snow.png) | 雨丝和雪点方向、亮度不同，雨天画面偏暗。 |
| 夜间 | [夜景](lumina/night.png) | 两处暖光与周边暗部可辨，水面仍有亮点。 |

截图为人工检查，无黄金图基线。细小粒子和草叶回弹不能靠静帧判断全部时序。此次未测大地图帧率，未检查每张自定义地图的遮挡。

### 契约结果

```sh
python3 "tools/run_contracts.py" --godot "/Applications/Godot.app/Contents/MacOS/Godot" --test battle_environment battlefield_render immersive_stage isometric_column_projection building_visual battle_presentation_hooks battlefields
```

最终串行运行 7 项全部通过，退出码均为 0。日志未出现脚本或着色器错误。部分 headless 测试退出时有 ObjectDB 警告，battlefield_render、immersive_stage、battle_presentation_hooks 还报告资源仍被引用。单独诊断 battle_environment 的两项为 AudioStreamMP3 和 AudioStreamPlaybackMP3。并行诊断期间曾与运行中的契约争用 9081，最终串行套件中没有该错误。未修改音频或调试插件。

## 画面细化

- [x] 21 地表按世界坐标采样，内置草地和疏草地共享色带，保留立体草丛密度差异、柱侧面及自定义地表。

- [x] 22 战棋火把改用像素火盆，保留原火光、底座位置及四向素材回退。火焰每秒更新十次，夜间压暗灯杆。

- [x] 23 远景采用天空、山脊与三层林线。转向、平移、交战时轻微错动，夜间显示月亮星空，雨雪降低色彩饱和度。山谷为默认主题，其他主题见第 24 项。

重新运行林间渡口并检查上方九张截图。草地没有整格褐色拼块，火盆分层和火星在近景可见，远景填满原黑色区域。第二轮打散林线间距并对齐火芯光晕。battle_environment、battlefield_render、building_visual、isometric_column_projection 四项契约通过。未做大地图性能压测。

- [x] 24 战场可在 JSON 顶层指定 `landscape` 为 `forest`、`desert`、`alpine`、`town`。未指定时，村庄、城堡与城墙合计达到有效地块的五分之一优先选城镇，否则沙地或雪地达到三分之一取较多者，其他使用林谷。

- [x] 25 地基外缘添加分层岩壁与谷雾过渡。只生成外露侧面，复用一个 MultiMesh，不参与碰撞或选格。

- [x] 26 沙面添加风纹，积雪加入蓝色阴影，覆雪松树关闭彩色落叶。测试场景复用同一机位和两名角色，按顺序生成原九张截图和 [沙海](lumina/desert.png)、[雪峰](lumina/alpine.png)、[城镇](lumina/town.png)、[城镇夜景](lumina/town_night.png)。三种变体只替换预览数据，正式地图仍按各自的地形和装饰配置渲染。

实机复查 13 张截图，修正了城镇预览树木遮挡和雪地过亮。16×12 林间渡口外圈 56 段岩壁，转向及交战未见断缝。battle_environment、battlefields、battlefield_render、building_visual、isometric_column_projection 五项契约通过。
