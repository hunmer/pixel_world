# 《余烬与四卷》全章剧本与游戏对话数据索引（story/captions/）

> 本目录存放《余烬与四卷》从序章到双终局与四结局的全部 **21 组章节剧本**（共 **83 幕 / 594 条可落地台词**）。
> 每章均配套两份文件：
> - **`.md`**：小说正文与演出分镜脚本（供策划/编剧审阅节奏与文学质感）。
> - **`.json`**：游戏可落地对话数据包（兼容 `data/dialogue/demo_intro.json` 与 `scripts/scenes/dialogue_demo.gd`，已映射 `res://gen/*.png` 立绘与 `*_表情3x4.png`，并包含 `trigger` / `bgm` / `sfx` / `emotion` / `choices` 字段）。

---

## 全章目录

| 卷次 | 章节 ID | 章节名 | 小说剧本（.md） | 游戏对话数据（.json） | 幕数 / 台词 | 关键节点 |
|---|---|---|---|---|---|---|
| 序章 | `ch00` | 序章 · 二十年前的灰雪 | [ch00_prologue_ash_snow.md](ch00_prologue_ash_snow.md) | [ch00_prologue_ash_snow.json](ch00_prologue_ash_snow.json) | 3 / 20 | 强行许愿反噬、灰潮开端、圣座与司祭分道扬镳 |
| 第一卷 | `ch01` | 第一章 · 银泪河的烽火 | [ch01_silver_tear_beacon.md](ch01_silver_tear_beacon.md) | [ch01_silver_tear_beacon.json](ch01_silver_tear_beacon.json) | 4 / 34 | 父亲遗剑与灰潮执念、封地焚毁、挚友/副官汇合、旧友初逢 |
| 第一卷 | `ch02` | 第二章 · 商会的算盘与雇佣兵的枪 | [ch02_merchant_and_mercenary.md](ch02_merchant_and_mercenary.md) | [ch02_merchant_and_mercenary.json](ch02_merchant_and_mercenary.json) | 4 / 28 | 兄长投向神权国决裂、雇佣弓手、司祭与老将入队 |
| 第一卷 | `ch03` | 第三章 · 东境来的白色援军 | [ch03_white_reinforcements.md](ch03_white_reinforcements.md) | [ch03_white_reinforcements.json](ch03_white_reinforcements.json) | 4 / 23 | 天马斥候入队、神权国渗透搜捕精灵、圣裁骑士初登场 |
| 第一卷 | `ch04` | 第四章 · 铁笼里的微光 | [ch04_glimmer_in_cage.md](ch04_glimmer_in_cage.md) | [ch04_glimmer_in_cage.json](ch04_glimmer_in_cage.json) | 3 / 22 | 精灵奴隶营与「净世祭」、救出精灵同伴 |
| 第二卷 | `ch05` | 第五章 · 夹缝中的喘息 | [ch05_between_two_wolves.md](ch05_between_two_wolves.md) | [ch05_between_two_wolves.json](ch05_between_two_wolves.json) | 4 / 35 | 东西两线夹击、两大霸权暗中互防、神秘商店店主初遇 |
| 第二卷 | `ch06` | 第六章 · 河谷要塞与第一片拼图 | [ch06_valley_fortress.md](ch06_valley_fortress.md) | [ch06_valley_fortress.json](ch06_valley_fortress.json) | 4 / 29 | 黑市窃贼反水入队、夺下「裂隙残卷」 |
| 第二卷 | `ch07` | 第七章 · 降将之颈（分支一） | [ch07_captive_general.md](ch07_captive_general.md) | [ch07_captive_general.json](ch07_captive_general.json) | 5 / 37 | **分支抉择 `choices`**：处决或宽恕帝国降将 |
| 第二卷 | `ch08` | 第八章 · 碎月营火 | [ch08_shattered_moon_campfire.md](ch08_shattered_moon_campfire.md) | [ch08_shattered_moon_campfire.json](ch08_shattered_moon_campfire.json) | 4 / 36 | 天马与精灵和解、二周目双关台词、挚友「打醒」之约、司祭认出血脉 |
| 第二卷 | `ch09` | 第九章 · 烬海石碑上的名字 | [ch09_stele_of_ash_sea.md](ch09_stele_of_ash_sea.md) | [ch09_stele_of_ash_sea.json](ch09_stele_of_ash_sea.json) | 3 / 26 | 灰母与烬民狂战士入队、灰潮真相揭晓、精灵「只说一半」 |
| 第二卷 | `ch10` | 第十章 · 暗夜车队（分支二） | [ch10_midnight_convoy.md](ch10_midnight_convoy.md) | [ch10_midnight_convoy.json](ch10_midnight_convoy.json) | 4 / 25 | **分支抉择 `choices`**：放行救旧友或截杀保边镇 |
| 第三卷 | `ch11` | 第十一章 · 吞噬彼此的巨兽（分水岭） | [ch11_cangji_rift.md](ch11_cangji_rift.md) | [ch11_cangji_rift.json](ch11_cangji_rift.json) | 5 / 23 | **战略分水岭 `choices`**：决定进入路线 A 或路线 B |
| 第四卷 A | `ch12a` | 第十二话 A · 圣裁蔽日 | [ch12a_white_eclipse.md](ch12a_white_eclipse.md) | [ch12a_white_eclipse.json](ch12a_white_eclipse.json) | 4 / 34 | 圣林坐标暴露、**结尾告别夜**坦白自愿献祭条件 |
| 第四卷 A | `ch13a` | 第十三话 A · 二十年前的旧账 | [ch13a_old_debts.md](ch13a_old_debts.md) | [ch13a_old_debts.json](ch13a_old_debts.json) | 4 / 31 | 主角失踪、圣座公开审判由司祭自决、挚友兑现「打醒」之约 |
| 第四卷 A | `ch14a` | 第十四话 A · 圣林挽歌 | [ch14a_sacred_grove_elegy.md](ch14a_sacred_grove_elegy.md) | [ch14a_sacred_grove_elegy.json](ch14a_sacred_grove_elegy.json) | 4 / 29 | **★ 路线 A 精灵牺牲高潮**（威逼无效、为守护众人自愿献祭） |
| 第四卷 A | `ch15a` | 第十五话 A · 白色余烬 | [ch15a_white_embers.md](ch15a_white_embers.md) | [ch15a_white_embers.json](ch15a_white_embers.json) | 4 / 22 | 圣城前与兄长死斗（兄长战死）、击败圣座、**终局抉择 `choices`** |
| 第四卷 B | `ch12b` | 第十二话 B · 铁蹄东向 | [ch12b_iron_hooves_east.md](ch12b_iron_hooves_east.md) | [ch12b_iron_hooves_east.json](ch12b_iron_hooves_east.json) | 4 / 40 | 帝国通牒、兄长幻灭来投、**结尾告别夜**坦白自愿献祭条件 |
| 第四卷 B | `ch13b` | 第十三话 B · 二十年前的旧账 | [ch13b_old_debts.md](ch13b_old_debts.md) | [ch13b_old_debts.json](ch13b_old_debts.json) | 4 / 29 | 主角失踪、帝国传单宣传战由司祭自决、挚友兑现「打醒」之约 |
| 第四卷 B | `ch14b` | 第十四话 B · 黑铁壁垒 | [ch14b_iron_bastion.md](ch14b_iron_bastion.md) | [ch14b_iron_bastion.json](ch14b_iron_bastion.json) | 4 / 26 | 主角归队攻坚要塞、挚友卡门惊险生还 |
| 第四卷 B | `ch15b` | 第十五话 B · 铁都灰雪 | [ch15b_iron_capital_ash.md](ch15b_iron_capital_ash.md) | [ch15b_iron_capital_ash.json](ch15b_iron_capital_ash.json) | 4 / 24 | **★ 路线 B 精灵牺牲高潮**（赴世界大树途中挡枪自愿启动灵语残卷）、**终局抉择 `choices`** |
| 尾声 | `ch16` | 尾声 · 活下来的人（四结局） | [ch16_epilogue_endings.md](ch16_epilogue_endings.md) | [ch16_epilogue_endings.json](ch16_epilogue_endings.json) | 4 / 21 | 断脉之誓 / 微光代价 / 断裂的和约 / 孤王之愿（取消同伴散尽） |

---

## 游戏引擎接入说明

1. **兼容现有对话视图**：每个 `.json` 的 `speakers` 与 `scenes[i].lines` 直接对齐 [demo_intro.json](../../data/dialogue/demo_intro.json) 与 [dialogue_demo.gd](../../scripts/scenes/dialogue_demo.gd)，读取指定 `scene` 后即可喂给 `SrpgDialogueView` 逐字播放。
2. **表情与音效扩展**：每条台词均预留了 `emotion`（可映射至 `expression_sheet` 即 `res://gen/*_表情3x4.png` 的格子索引）与可选 `sfx` 字段，每个 scene 预留了 `trigger` 与 `bgm`。
3. **分支跳转**：第 7、10、11、13B、15A、15B 话的抉择场景内置 `choices` 数组（含 `id`、`label`、`next_scene` 等字段），可直接对接游戏分支状态机。
4. **实名替换**：所有角色与国家均保留统一占位符，待正式命名敲定后，批量替换 `speakers.*.name` 与文本占位符即可零成本上线。
