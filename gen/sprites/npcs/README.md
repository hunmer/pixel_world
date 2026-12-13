# 非战斗场景与 NPC 动作资产清单

## 一、非战斗场景地图（`tactical_maps/`，`56×56` · 4K `5440×3060`）

由 `/iso-tactical-map`（General Image 3）基于 `grid_56x56.png` + `tactical_tiles_3x6.png` 生成，无植物/无人物/无裁切：

| 地图名 | 对应剧本 | 尺寸与文件 | 场景要点 |
| --- | --- | --- | --- |
| `scene_ch08_broken_moon_camp` | 第 8 章 · 碎月营火（全局主营地枢纽） | `tactical_maps/scene_ch08_broken_moon_camp.png`（[预览](../../../tactical_maps/scene_ch08_broken_moon_camp_preview.png)） | 中央篝火圆石广场、8 座军用营帐与补给车、北侧碎石高坡、东南断墙悬崖观景台、西南木栅营门 |
| `scene_ch02_greystone_post` | 第 2 章战前 · 灰石关驿站与关外商道 | `tactical_maps/scene_ch02_greystone_post.png`（[预览](../../../tactical_maps/scene_ch02_greystone_post_preview.png)） | 北半区灰石城墙、双塔城门吊桥、议事厅、红顶酒馆、铁匠铺与商铺；南半区关外官道与木马厩 |
| `scene_ch00_white_altar` | 序章 · 纯白祭坛（20 年前完好态） | `tactical_maps/scene_ch00_white_altar.png`（[预览](../../../tactical_maps/scene_ch00_white_altar_preview.png)） | 三层同心白石高台、四向对称长阶、8 根完整雕花石柱与中心源脉法阵（与 `map_09` 遗址呼应） |

---

## 二、全套 24 名非战斗 NPC 移动动作表（`gen/sprites/npcs/`，`384×384` · 6×6 · `64×64`/格）

均由 `/octopath-sprite-sheet-72` 生成 **Sheet B（36 帧三向走跑循环：Row 0-2 奔跑下/左/上，Row 3-5 行走下/左/上）**；引擎水平翻转左侧帧即得完整四向移动。

### 按 5 大营地/城镇设施归档

#### 1. 旅行商店（买卖物品 · 5 名）
| ID | 角色定位 | 来源三视图 | 1× 精灵图（384×384 RGBA） |
| --- | --- | --- | --- |
| `npc_traveling_peddler` | 背包行脚商贩（主店员） | `NPC-行脚商贩.webp` (r0,c1) | `npc_traveling_peddler/npc_traveling_peddler_sheetB_384x384.png` |
| `npc_appraiser` | 收购估价掌柜 | `NPC2-当铺掌柜.webp` (r0,c1) | `npc_appraiser/npc_appraiser_sheetB_384x384.png` |
| `npc_merchant` | 商会大商人 | `NPC-商人.webp` (r0,c2) | `npc_merchant/npc_merchant_sheetB_384x384.png` |
| `npc_mystic_shopkeeper` | 神秘商店店主（设定 P5） | `NPC2-占卜师.webp` (r0,c2) | `npc_mystic_shopkeeper/npc_mystic_shopkeeper_sheetB_384x384.png` |
| `npc_coachman` | 商队马车夫 | `NPC-马车夫.webp` (r1,c0) | `npc_coachman/npc_coachman_sheetB_384x384.png` |

#### 2. 装备铺（装备管理 · 3 名）
| ID | 角色定位 | 来源三视图 | 1× 精灵图（384×384 RGBA） |
| --- | --- | --- | --- |
| `npc_blacksmith` | 锻造铁匠（近战兵器/强化） | `NPC-铁匠.webp` (r0,c0) | `npc_blacksmith/npc_blacksmith_sheetB_384x384.png` |
| `npc_fletcher` | 制箭师（弓弩/远程装备） | `NPC2-制箭师.webp` (r0,c1) | `npc_fletcher/npc_fletcher_sheetB_384x384.png` |
| `npc_leatherworker` | 制革护甲匠（皮甲/防具维护） | `NPC2-制革匠.webp` (r0,c0) | `npc_leatherworker/npc_leatherworker_sheetB_384x384.png` |

#### 3. 兵营（队伍整备 · 4 名）
| ID | 角色定位 | 来源三视图 | 1× 精灵图（384×384 RGBA） |
| --- | --- | --- | --- |
| `npc_quartermaster` | 军需书记官（编成/花名册） | `NPC2-书记官.webp` (r0,c0) | `npc_quartermaster/npc_quartermaster_sheetB_384x384.png` |
| `npc_camp_cook` | 兵营炊事长（营地热汤/士气） | `NPC2-厨师.webp` (r0,c0) | `npc_camp_cook/npc_camp_cook_sheetB_384x384.png` |
| `npc_guard` | 中立国城卫兵（营门/值守） | `NPC-城卫兵.webp` (r0,c2) | `npc_guard/npc_guard_sheetB_384x384.png` |
| `npc_messenger` | 前线信使（军情传令） | `NPC2-信使.webp` (r0,c0) | `npc_messenger/npc_messenger_sheetB_384x384.png` |

#### 4. 医务帐（队员状态 · 4 名）
| ID | 角色定位 | 来源三视图 | 1× 精灵图（384×384 RGBA） |
| --- | --- | --- | --- |
| `npc_healer` | 草药医师（治疗/休整） | `NPC-医师.webp` (r1,c2) | `npc_healer/npc_healer_sheetB_384x384.png` |
| `npc_alchemist` | 药剂炼金师（调药/状态解除） | `NPC-炼金术士.webp` (r0,c1) | `npc_alchemist/npc_alchemist_sheetB_384x384.png` |
| `npc_herbalist` | 随军采药人（草药补给） | `NPC2-采药人.webp` (r0,c1) | `npc_herbalist/npc_herbalist_sheetB_384x384.png` |
| `npc_nun` | 修女（伤兵看护/祈祷） | `NPC-修女.webp` (r0,c2) | `npc_nun/npc_nun_sheetB_384x384.png` |

#### 5. 训练场（技能星盘 · 3 名）
| ID | 角色定位 | 来源三视图 | 1× 精灵图（384×384 RGBA） |
| --- | --- | --- | --- |
| `npc_astromancer` | 星盘导师（技能星盘解锁） | `职业2-时空术士.webp` (r1,c0) | `npc_astromancer/npc_astromancer_sheetB_384x384.png` |
| `npc_drill_instructor` | 重甲格斗教官（战技演练） | `NPC2-角斗士.webp` (r2,c0) | `npc_drill_instructor/npc_drill_instructor_sheetB_384x384.png` |
| `npc_scholar` | 学院学者（卷轴/技能文献） | `NPC-学者.webp` (r0,c0) | `npc_scholar/npc_scholar_sheetB_384x384.png` |

#### 6. 城镇 / 剧情通用 NPC（5 名）
| ID | 角色定位 | 来源三视图 | 1× 精灵图（384×384 RGBA） |
| --- | --- | --- | --- |
| `npc_innkeeper` | 酒馆老板（驿站/情报） | `NPC-酒馆老板.webp` (r0,c0) | `npc_innkeeper/npc_innkeeper_sheetB_384x384.png` |
| `npc_elder` | 老村长（松风村/村镇首领） | `NPC-老村长.webp` (r0,c1) | `npc_elder/npc_elder_sheetB_384x384.png` |
| `npc_noble` | 商会贵族（中立国议会代表） | `NPC-贵族.webp` (r1,c1) | `npc_noble/npc_noble_sheetB_384x384.png` |
| `npc_villager` | 村民（村镇/广场平民） | `NPC-村民.webp` (r1,c2) | `npc_villager/npc_villager_sheetB_384x384.png` |
| `npc_refugee` | 战乱难民（关外/营地流民） | `NPC-乞丐.webp` (r0,c1) | `npc_refugee/npc_refugee_sheetB_384x384.png` |
