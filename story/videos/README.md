# 《余烬与四卷》过场动画视频脚本索引（story/videos/）

> 本目录存放面向游戏内嵌过场动画（类《火焰纹章：风花雪月 / 觉醒》Anime Cutscene）的 **10 组核心视频脚本**（含 1 支标题开场世界观混战 OP + 9 组剧情关键节点 CG），全部取材自 [story/01_worldview.md](../01_worldview.md)、[story/02_nations.md](../02_nations.md) 与 [story/captions/](../captions/README.md) 关键高光节点，视觉与音画规范严格对齐 [13_art_style.md](../13_art_style.md) 与 [12_audio_design.md](../12_audio_design.md)。

---

## 一、全作过场动画规划总表

| 编号 | 脚本文件 | 标题 | 所属路线 | 插入章节 & 触发点 | 时长 | 戏剧定位（类火纹） |
|---|---|---|---|---|---|---|
| `CV00` | [cv00_world_conflict_opening.md](cv00_world_conflict_opening.md) | 艾尔迦德的黄昏 | 全局 OP | 标题画面 `Title.tscn` 前 / 待机轮播 | ~75s | **标题开场世界观与混战 OP**：大陆版图、灰潮、四卷导火索、多国陆空法混战、战争主题定格 |
| `CV01` | [cv01_prologue_ash_snow.md](cv01_prologue_ash_snow.md) | 灰雪之夜 · 未竟仪式 | 共通 | `ch00` 序章开场（覆盖 `ch00_prologue_ritual`~`parting`） | ~65s | **开场序幕灾变 CG**：四卷反噬、灰潮起源、双祭司决裂 |
| `CV02` | [cv02_ch01_silver_tear_fire.md](cv02_ch01_silver_tear_fire.md) | 银泪河的烽火 | 共通 | `ch01` `ch01_pre_battle` 尾声 → 开战前 | ~45s | **起兵 / 家园沦陷 CG**：封地焚毁、父亲遗剑、挚友破火驰援 |
| `CV03` | [cv03_ch04_glimmer_in_cage.md](cv03_ch04_glimmer_in_cage.md) | 铁罩之下的微光 | 共通 | `ch04` `ch04_post_unmask` 战后 | ~45s | **核心同伴觉醒 CG**：月光摘罩、银白母晶初现、双关诀别伏笔 |
| `CV04` | [cv04_ch09_stele_of_ash_sea.md](cv04_ch09_stele_of_ash_sea.md) | 石碑上的名字 | 共通 | `ch09` `ch09_mid_truth` 战中触发 | ~50s | **中盘世界观反转 CG**：先代圣座石化真相、年轻圣裁骑士信仰崩塌 |
| `CV05` | [cv05_ch11_behemoths_clash.md](cv05_ch11_behemoths_clash.md) | 吞噬彼此的巨兽 | 分水岭 | `ch11` `ch11_pre_battle` 战前 + `route_a/b_end` 霸主登台 | ~60s | **战略分水岭大战 CG**：帝国 vs 神权国对撞、双霸主登台变体 |
| `CV06` | [cv06_ch14a_sacred_grove_elegy.md](cv06_ch14a_sacred_grove_elegy.md) | 圣林挽歌 · 自选的微光 | 路线 A | `ch14a` `ch14a_mid_sacrifice` ~ `post_battle` | ~75s | **★ 路线 A 情感巅峰 CG**：精灵自愿献祭母晶、粉碎定位阵、「一点也不冷」 |
| `CV07` | [cv07_ch15a_white_embers_duel.md](cv07_ch15a_white_embers_duel.md) | 汉白玉阶 · 血亲死斗 | 路线 A | `ch15a` `ch15a_mid_brother_duel` 战中触发 | ~55s | **路线 A 宿命对决 CG**：圣城长阶兄弟死斗、父亲遗剑贯胸、推开圣门 |
| `CV08` | [cv08_ch15b_silver_wings_ash.md](cv08_ch15b_silver_wings_ash.md) | 铁都灰雪 · 银光折翼 | 路线 B | `ch15b` `ch15b_mid_elf_sacrifice` 战中高潮 | ~70s | **★ 路线 B 情感巅峰 CG**：精灵挡帝国君主重剑、自愿启动灵语、「不落灰雪的海」 |
| `CV09` | [cv09_ch16_epilogue_endings.md](cv09_ch16_epilogue_endings.md) | 活下来的人（四结局尾声） | 终局 | `ch16` `ending_1` ~ `ending_4` | 4×25s | **四结局收束 CG**：断脉插剑 / 春雪斗篷 / 残阳退军 / 孤王倒影 |

---

## 二、全局美术与制作锁定（对齐 `13_art_style.md`）

1. **画幅与技术规格**：
   - 分辨率：`1280×720`（16:9，母版可渲染 1920×1080 后压制 `ogv` / `webm` 供 Godot `VideoStreamPlayer` 播放）。
   - 帧率：`24fps` 动画节奏（战斗快切拍二/拍一，情感长镜头拍三，保留日式 TV/剧场版动画质感）。
   - 字幕：默认游戏引擎外挂双语/中文软字幕（与 `captions/*.json` 同步替换占位符），视频画面本身不压死文字，方便后期一键实名替换。
2. **统一画风（暗色系日漫二次元赛璐璐）**：
   - 清晰暗调色线（`#1A1A24` / 同色深阶，禁用纯黑死线）+ 平涂 + 硬边二级阴影。
   - **暖底冷锋原则**：日常火光、鲜血、铁锈为低饱和暖暗色（铁灰 `#2B2B3A` / 夜墨 `#1A1A24` / 血红 `#8B1A1A`）；源脉魔法与精灵母晶永远是**稀有、冷冽、刺眼**的银白 / 源脉蓝 `#7FDBFF` / 源晶紫 `#7B4FC8`。
   - 四国色指纹：黑铁帝国（纯黑+暗红+断剑铁砧）/ 神权国（象牙白+圣金+深紫+流泪源眼）/ 中立国（海蓝+帆白+碎月天平）/ 烬民（灰褐+石化灰+余烬橙）。
3. **AI 视频 / 关键帧通用风格前缀（Style Lock）**：

```text
STYLE_PREFIX:
Japanese dark fantasy anime cutscene, 2D cel-shading in the style of Fire Emblem: Three Houses and ufotable dark drama, clean crisp colored lineart (dark slate #1A1A24, no pure black), flat base colors with sharp hard-edged 2-tone shadows, desaturated medieval grim palette (iron gray, night ink, blood rust) contrasted with rare piercing cold ley-line cyan/silver glow, 16:9 widescreen cinematic framing, 24fps anime motion feel.

NEGATIVE:
photorealistic, 3D CGI render, Unreal Engine, oil painting, soft airbrush gradients, chibi, moe, overly bright saturation, neon rainbow fireworks, western comic style, watermark, subtitle text.
```

---

## 三、游戏引擎接入规范（Godot 4.7）

- **播放容器**：独立场景 `CutscenePlayer.tscn`（`CanvasLayer` + `VideoStreamPlayer` + 外挂字幕层 + 长按 `ESC/Space` 跳过提示）。
- **静音与衔接**：播放前淡出当前战场 BGM（0.5s），视频自带混音轨（或按脚本同步触发 `AudioManager`）；播放完毕或玩家跳过时，淡黑 0.4s 无缝切回对应 `dialogue_scene` 或战棋回合。
- **回看解锁**：与 `14_achievements.md` 图鉴系统联动，`CV00` 默认解锁，其余首次触发后在标题界面「回忆录 / 影像馆」解锁对应 `CV01`~`CV09`。
- **占位符同步**：所有台词与字幕保持 `[主角]`、`[精灵同伴]`、`[好战国]`、`[神权国]`、`[中立国]` 等统一占位符，待正式定名后与 `story/captions/` 同步批量替换。
