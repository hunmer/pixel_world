# 角色外观提示词（Character Identity Prompts）

> 依据：`gen/turnarounds/` 下 17 张角色三视图（正面/侧面/背面 + 半身特写），结合 `story/04_characters.md` 角色定位与 `story/13_art_style.md` 美术总纲整理。
>
> 用途：每条 **identity 段** = 角色定位一句话 + `full body (...)` 外观清单（分号分隔：体型五官 / 发色发型 / 服装层次 / 饰品徽记 / 持物持法 / 负向排除）。
>
> **Hover title**：每个角色附一行悬停标题文案——「称号 · 一句话定位」，中英双语；中文版供游戏 UI tooltip / 角色卡使用，英文版可作生图流水线的 title / caption 字段。
>
> **纯外观原则**：identity 段只描述外观事实（长相、发色、服装形制、材质、徽记、持物），**不含任何画风 / 渲染 / 质感风格词**——换画风（赛璐璐 / 厚涂 / 像素 / 3D）时 identity 一字不动，只替换单独拼接的画风锁（见下节）。段内的材质词（`plate armor`、`leather belt`、`cloth` 等）描述装备本身的构成，属外观事实而非渲染风格。
> - **文生图（master still）**：`subject + identity + pose + facing right + hero framing + hd finish`；
> - **图生视频（动作 clip）**：将 identity 段一字不改填入六段式骨架的 `<IDENTITY>` 位（见 skill `video2d-sprite-prompts`）。
> - 三视图为自然站姿；动作 prompt 中持械姿势按动作段覆盖。

---

## 画风锁（可选拼接段，与 identity 分离）

> 以下风格词**不属于**任何角色的 identity prompt，仅在目标模型 / 用途需要锁风格时按需拼接在末尾；更换美术风格时只改本节，17 条 identity 不动。当前内容取自 `story/13_art_style.md` §1.3（本作默认画风）。

```
Japanese anime style, 2D cel shading, clean crisp lineart (colored line trace, no pure black),
flat base colors with hard-edged 2-tone shadows, stylized anime proportions, expressive eyes,
dark fantasy medieval tone, desaturated grim palette, war-worn details rendered as line-art
damage marks and flat stains, single hard-edged light source, readable silhouette.
NEGATIVE: photorealistic, oil painting, impasto brush strokes, soft airbrush gradients,
3D render, pixel art, chibi, moe, oversaturated neon.
```

---

## 1. 主角（中立国保卫者 · 见习骑士→圣骑士）

**中文速览**：银灰色短碎发、蓝灰眼的沉稳青年骑士，左颊细小疤痕；银白雕纹全身板甲 + 深蓝金边罩袍，左胸白盾金鹰徽；腰悬深蓝鞘金柄长剑。

**Hover title**：`灰烬义旗 · 沉稳守诺的义勇军统帅` / `Bearer of the Ash Banner · steadfast young commander of the volunteers`

**Identity prompt**（源图 `gen/turnarounds/主角_角色设定图.png`）：

```
a resolute young knight in his early twenties, full body (medium athletic build, fair skin,
short ash-gray tousled hair with side-swept bangs, calm blue-gray eyes, a small pale scar on
his left cheek, steady determined expression; full silver-white plate armor with fine engraved
lines, layered pauldrons, armored gauntlets, greaves and plated boots; a deep blue tabard-skirt
with gold trim under the breastplate; a white shield-shaped emblem with a golden eagle on his
left chest; a broad leather waist belt; a long knight's sword hung at his left hip in a deep
blue scabbard with an ornate gold cross-shaped hilt, the scabbard reaching below the knee;
no helmet, no cape)
```

---

## 2. 主角兄长（商会长子 · 贵族骑士）

**中文速览**：暖栗色背头、左颊刀疤的傲气贵族骑士；银白正装板甲配深蓝布袖，肩披深蓝金衬长披风；蓝金盾徽，腰悬银鞘金饰剑。

**Hover title**：`主和派长子 · 傲气冷峻的贵族骑士` / `The Eldest Son · proud noble knight of the peace faction`

**Identity prompt**（源图 `gen/turnarounds/主角兄长_角色设定图.png`）：

```
a proud aristocratic knight in his late twenties, full body (tall upright build, sleek
warm-chestnut hair slicked back, sharp gray-blue eyes, an X-shaped dueling scar on his left
cheek, cold haughty composed expression; ornate silver-white formal plate armor with a high
gorget and deep blue fabric sleeves under the arm plates; a long dark blue cape with golden
lining and gold trim draped from both shoulders; a blue-and-gold heraldic shield emblem on the
chest; a white and gold belt; a sword with a silver scabbard and gold fittings hung at his
left hip; golden cavalry spurs on his boots; no helmet)
```

---

## 3. 主角挚友（名门剑士 · 高敏输出）

**中文速览**：金黄翘发、灰蓝锐眼的外冷内热剑士，左眉骨细战痕；银白流线轻板甲 + 深蓝内衬，右胸红金翼盾徽、腰垂金黄飘带；持蓝丝带金剑穗骑士长剑。

**Hover title**：`名门剑锋 · 外冷内热的毒舌挚友` / `The Noble Blade · sharp-tongued friend, cold outside, loyal within`

**Identity prompt**（源图 `gen/turnarounds/主角挚友_角色设定图.png`，另见 `story/04_characters.md` 角色 2）：

```
a sharp-tongued young swordsman in his early twenties, full body (lean agile build, fair skin,
messy golden-blond short hair with upturned flicked strands, piercing gray-blue eyes, a small
battle scar near his left brow, cool guarded expression; streamlined silver-white light plate
armor over deep blue fabric, layered asymmetric pauldrons; a deep blue single-shoulder cape
cloth and golden-yellow sash streamers hanging from his waist; a red-and-gold winged shield
emblem on his right chest and a silver relief crest at the center of the breastplate; a brown
leather belt; a slender knight's longsword with a blue ribbon and gold sword tassel, sheathed
in a deep blue scabbard; dark trousers under silver greaves and plated boots; no helmet)
```

---

## 4. 精灵同伴（族长唯一后裔 · 法系王牌）

**中文速览**：银白长卷发、尖耳翠绿眼的警觉精灵少女；额中白色菱形母晶，右颊颈有石化纹、腕有镣铐痕；橄榄灰连帽斗篷金衬，银菱胸甲银臂甲，腰挂魔法书与枝杖。

**Hover title**：`族长遗孤 · 背负灭族血仇的额晶精灵` / `The Chieftain's Daughter · crystal-browed elf bearing her people's fate`

**Identity prompt**（源图 `gen/turnarounds/精灵同伴_角色设定图.png`）：

```
a wary young elf woman, full body (slender build, very long wavy silver-white hair reaching
her knees, long pointed elf ears, emerald-green eyes, a white diamond-shaped magic crystal
glowing on the center of her forehead, pale petrification-like streaks on her right cheek and
neck, faint shackle marks on her wrists; an olive-gray hooded traveling cloak with
golden-yellow inner lining; a white diamond chest plate and an ornate silver pauldron on her
right shoulder; a long gray-white dress with a worn, frayed hem; a blue waist sash carrying a
green spellbook and a branch-like wand; white boots; no shoes visible under the hem,
no human round ears)
```

---

## 5. 骑士团副官（正规军重甲参谋 · 主坦克）

**中文速览**：红褐中分短发、金褐眼的严峻纪律派军官；银白厚重正装板甲大层叠肩甲，深蓝罩袍后长前短；金鹰盾徽，腰悬深蓝鞘金十字剑，靴带马刺。

**Hover title**：`铁纪参谋 · 刚直不苟的正规军重甲副官` / `The Iron Adjutant · rigid regular-army officer and staff chief`

**Identity prompt**（源图 `gen/turnarounds/骑士团副官_角色设定图.png`，另见 `story/04_characters.md` 角色 4）：

```
a stern disciplined knight officer in his mid-twenties, full body (solid upright build,
auburn-red center-parted short hair, golden-brown eyes, stern composed no-nonsense expression;
heavy silver-white formal plate armor with large layered pauldrons and a high gorget; a dark
blue surcoat-skirt shorter at the front and longer at the back; a golden eagle shield emblem
on his chest with a small golden ornament above it; a blue belt over a white buckle belt; a
long sword in a deep blue scabbard with golden cross fittings hung at his left hip; silver
greaves and plated boots with cavalry spurs; no helmet, no cape)
```

---

## 6. 老将盾卫（边防重甲老兵 · 巨盾铁壁）

**中文速览**：金发寸头、左颊刀疤的魁梧沧桑老兵；银白重板甲巨层叠肩甲，胸甲金鸢徽，深蓝金纹罩袍；左手白鸢形塔盾（银雕白鹰浮雕），右手长剑拄地。

**Hover title**：`堵门铁壁 · 死守隘口的刀疤老将` / `The Iron Wall · scarred veteran behind a towering kite shield`

**Identity prompt**（源图 `gen/turnarounds/老将盾卫_角色设定图.png`，另见 `story/04_characters.md` P6）：

```
a grim burly veteran shield-bearer in his late forties, full body (massive broad-shouldered
build, blond buzz-cut hair, thick brows, green-brown eyes, a crossed blade scar on his left
cheek, weathered stern face; heavy silver-white plate armor with huge layered pauldrons and
blue fabric underlay; a golden kite-shaped eagle emblem on the chest; a dark blue cloth
surcoat with golden kite-cross motifs; a brown war belt; in his left hand an enormous white
kite-shaped tower shield with silver engraved scrollwork and a white eagle relief; in his
right hand a long silver sword held point-down at his side; silver greaves and heavy plated
boots; no helmet)
```

---

## 7. 佣兵弓手（无国籍老兵 · 远程输出）

**中文速览**：深灰绿乱发、山羊胡茬的玩世不恭佣兵；卡其补丁皮甲 + 深绿衬衫，蓝灰拼色护肩护腕露指手套；多皮带挂箭壶匕首水壶，绿长弓斜背背后，腰垂黄布条。

**Hover title**：`逐利老兵 · 只认金币却重情义的弓手` / `The Coin Archer · pragmatic mercenary who finally shoots for free`

**Identity prompt**（源图 `gen/turnarounds/佣兵弓手_角色设定图.png`）：

```
a sardonic mercenary archer in his early thirties, full body (lean hardened build, messy
dark gray-green shaggy hair, green-hazel eyes, a crooked confident grin with stubble and a
small goatee on his chin; a worn khaki leather brigandine vest with X-stitched patches over a
dark green shirt; mismatched blue-gray steel pauldrons and bracers, fingerless gloves; several
brown belts and a diagonal strap carrying a hip arrow pot, a small dagger and a round canteen;
olive trousers with blue-gray knee plates and puttee wraps, worn tan-and-blue boots; a long
dark green bow and a quiver of blue-gray arrows slung diagonally across his back; a yellow
cloth streamer hanging from his waist)
```

---

## 8. 天马斥候（边境骑士世家 · 飞行先锋）

**中文速览**：金色长麻花辫、翠绿眼的自信少女天马骑士；银白星饰头冠，银白女式板甲 + 深蓝金边战衣战裙，背生白色羽翼，持银色骑士长枪，高跟铁靴。

**Hover title**：`人性温度计 · 冲动护短的天马骑士` / `The Pegasus Heir · hot-blooded winged scout, the party's moral compass`

**Identity prompt**（源图 `gen/turnarounds/天马斥候_角色设定图.png`）：

```
a spirited young pegasus knight woman, full body (slim athletic build, long golden-blonde
hair in a single thick braid with straight bangs and short side locks, bright green eyes, a
confident bright smile; a silver tiara-like spiked headpiece with a star ornament and a small
silver hoop earring; feminine silver plate armor over a deep blue high-necked uniform with
gold trim, layered pauldrons topped with blue star-shaped spikes; a blue waist-skirt with
golden-yellow lining panels; tall silver greaves ending in high-heel sabatons; a pair of
large white feathered wings folded at her back; both hands holding a long silver knight's
lance with a spearhead; no helmet)
```

---

## 9. 随军司祭（学院派导师 · 治疗核心）

**中文速览**：银灰短发络腮胡的温润中年司祭；白法袍白披肩银纹刺绣，左肩深蓝金衬半披，胸前金色十字徽，木念珠腰带；右手拄天然木节长杖。

**Hover title**：`赎罪叛逃者 · 旧仪式亲历的随军导师` / `The Penitent Chaplain · defector priest carrying twenty-year-old sins`

**Identity prompt**（源图 `gen/turnarounds/随军司祭_角色设定图.png`）：

```
a kindly world-weary priest in his fifties, full body (lean gentle build, short silver-gray
hair and a trimmed gray beard, warm golden-brown eyes, gentle wrinkled smile; a floor-length
white cassock under a white shoulder cape embroidered with silver filigree patterns; a deep
blue half-cape with golden-yellow lining draped over his left shoulder; a white collar with
blue trim and gold buttons; a large golden cross emblem on his chest; a belt of large wooden
prayer beads at his waist; white arm wraps with blue patterned cuffs; holds a tall gnarled
wooden staff topped with a natural knob in his right hand; blue sandals under the robe;
no armor, no helmet)
```

---

## 10. 神权国圣座（路线 A 终局 BOSS）

**中文速览**：银白及肩发的老年教皇，眯眼含笑、慈祥 surface 下阴深；华白教皇法袍超大垂袖满布金绣，胸前大金十字纹章；持白金长杖，杖顶蓝白水晶簇。

**Hover title**：`笑面圣座 · 偏执求卷的净世终局 BOSS` / `The Smiling Hierarch · benign-faced tyrant of the purification crusade`

**Identity prompt**（源图 `gen/turnarounds/神权国圣座_角色设定图.png`，另见 `story/04_characters.md` 角色 8）：

```
an elderly theocratic pontiff in his late sixties, full body (gaunt dignified build,
silver-white shoulder-length hair swept back, deeply lined face, narrow eyes always narrowed
in a serene unsettling smile; magnificent floor-length white papal vestments with huge
hanging bell sleeves, lavish golden cross embroidery across the chest, hem and collar, a
white shoulder cape with golden kite-shaped ornaments; white gloves and pointed white shoes;
a golden inner robe visible along the front hem; holds a tall white-and-gold crozier staff
topped with a cluster of pale blue crystal shards in his left hand; no crown, no helmet)
```

---

## 11. 帝国君主（路线 B 终局 BOSS · 铁血枭雄）

**中文速览**：银灰背头短须的威压中年帝王；黑哥特重板甲恶魔翼形尖刺肩甲，胸甲金色双头鹰大徽；黑披风银白内衬锯齿下摆缀金十字星，隐现暗红内衬；腰悬黑柄长剑。

**Hover title**：`铁血枭雄 · 誓以铁骑终结乱世的皇帝` / `The Iron Emperor · steel-willed unifier who ends chaos by conquest`

**Identity prompt**（源图 `gen/turnarounds/帝国君主_角色设定图.png`，另见 `story/04_characters.md` 角色 9）：

```
an iron-willed emperor in his fifties, full body (tall commanding build, silver-gray hair
swept back with shaved sides, sharp gray-blue eyes, a hard jaw with gray stubble, an
authoritative cold glare; black full plate armor with flame-shaped jagged edges on huge blade-like spiked
pauldrons; a large golden double-headed eagle emblem spreading its wings across the
breastplate; golden cross ornaments on the cuirass and faulds; a long black cape with a
silver-white inner lining and a jagged sawtooth hem studded with golden cross-stars, a
glimpse of dark red inner lining at the front; a black-hilted longsword sheathed at his hip;
no helmet, no crown)
```

---

## 12. 帝国旧友（年轻将领 · 固定敌方配角）

**中文速览**：深棕碎发的克制年轻帝国军官；钢青色圆弧板甲缀金鸢花饰，高白领，肩后暗红内衬披风垂金十字饰；棕皮带金饰，腰间佩剑。

**Hover title**：`旧日同窗 · 信奉铁血止战的帝国将领` / `The Old Comrade · young imperial general believing in peace through iron`

**Identity prompt**（源图 `gen/turnarounds/帝国旧友_角色设定图.png`，另见 `story/04_characters.md` P4）：

```
a composed young imperial officer in his early twenties, full body (tall lean build, dark
brown short hair with a neat fringe, calm gray-brown eyes, restrained serious expression;
steel-blue full plate armor with smoothly rounded layered plates and a high gorget over a
white collar; golden kite-flower ornaments on the chest, shoulders and belt; a dark cape with
a deep-red inner lining hanging from both shoulder straps, its hem decorated with golden cross
pendants; a brown leather belt with a golden ornament; gray trousers visible below the
faulds; a sword hilt at his left hip; no helmet)
```

---

## 13. 年轻圣裁骑士（神权国基层军官 · 枪光双修宿敌）

**中文速览**：橘红顺短发、琥珀金眼的忧郁虔诚少年圣骑士；蓝灰板甲 + 白胸甲金十字圆肩甲，胸前垂白圣带金十字与太阳纹；持银金十字太阳权杖长枪拄地。

**Hover title**：`虔诚之枪 · 在信仰与良知间崩塌的圣骑士` / `The Zealot's Lance · devout crusader whose faith cracks at the ash sea`

**Identity prompt**（源图 `gen/turnarounds/年轻圣裁骑士_角色设定图.png`，另见 `story/04_characters.md` P2）：

```
a devout conflicted young crusader in his late teens, full body (slender youthful build,
straight orange-red short hair with neat bangs, amber-gold eyes, a troubled earnest
expression; blue-gray plate armor with a white breastplate bearing a golden kite relief, and
large white rounded pauldrons each marked with a gold cross; a long white ceremonial stole
hanging from his shoulders embroidered with golden crosses and a golden sunburst emblem;
golden-yellow cloth accents at his waist and back; a black belt; blue-gray greaves and
armored boots; both hands resting on a tall silver-gold ceremonial spear-staff topped with a
cross and sun-wheel finial, planted upright on the ground; no helmet)
```

---

## 14. 烬民狂战士（灰潮受难者 · 重斧狂战）

**中文速览**：黑灰炸发的凶悍青年，左颊灰潮石化纹；整条左臂灰白石化带骨刺如天然甲；黑色无袖皮甲兽牙项链，红橙破布腰封黄布条，灰工装裤绑腿凉鞋；巨斧斜背背后。

**Hover title**：`半身石臂 · 以石化之躯硬抗刀锋的狂战` / `The Stone-Armed · berserker whose petrified arm shields the living`

**Identity prompt**（源图 `gen/turnarounds/烬民狂战士_角色设定图.png`，另见 `story/04_characters.md` P1）：

```
a feral ash-folk berserker in his twenties, full body (lean hard-muscled build with bare
arms, spiky unkempt black-gray hair, fierce amber-gold eyes, pale petrification streaks
running from beside his left eye down his cheek; his entire left arm is petrified gray stone,
jagged stone spikes growing from its shoulder and forearm like a natural pauldron and
gauntlet; a black sleeveless leather armor vest with studs, rings and straps; a white
beast-fang pendant on a cord necklace; a dark cloth band on his right upper arm and white
bandage wraps on his right wrist; a ragged red-orange waist sash over multiple brown leather
belts with a pouch, torn yellow cloth streamers at the hip; loose dark-gray cargo trousers
strapped at the shins, white strappy sandals; a huge dark battle-axe strapped diagonally
across his back)
```

---

## 15. 黑市窃贼（碎月湾盗贼 · 夜战侦察）

**中文速览**：黑青蓬松短发、琥珀金眼露齿狡笑的瘦削少年盗贼；深蓝灰破洞连帽短斗篷亮蓝内衬，紧身皮甲多重金扣皮带挂匕首皮袋；米白破布前垂后垂，银护膝短靴露指手套。

**Hover title**：`弃子反水 · 从碎月湾黑市爬出的窃贼` / `The Castaway Cutpurse · black-market thief who bit the hand that sold him`

**Identity prompt**（源图 `gen/turnarounds/黑市窃贼_角色设定图.png`，另见 `story/04_characters.md` P3）：

```
a streetwise young thief in his late teens, full body (slim wiry build, fluffy messy
black-teal short hair, bright amber-gold eyes, a sly toothy grin; a dark blue-gray hooded
capelet with tattered torn edges and a bright blue inner lining, the hood resting on his
back; a dark fitted leather armor bodice; layered dark belts with golden kite-shaped buckles
and a diagonal strap, small pouches and a dagger sheathed at his hip; ragged cream-white
cloth panels hanging from the belt front and back like a torn apron; a small silver pauldron
on his left shoulder, silver bracers and knee plates; dark fitted trousers, laced dark boots,
fingerless gloves)
```

---

## 16. 神秘商店店主（游走战火的神秘行商 · 非战斗 NPC）

**中文速览**：玫紫大波浪长发（发尾渐变蓝紫）、金眼含笑看透世事的成熟大姐姐；深灰黑连帽长大衣超大垂袖，满袖金鸢十字刺绣背印大金徽；束腰马甲腰挂玻璃药瓶，深蓝高跟短靴金鞋头。

**Hover title**：`战火行商 · 只认金币不站队的神秘大姐姐` / `The Wandering Merchant · knowing trader who sells to every side`

**Identity prompt**（源图 `gen/turnarounds/神秘商店店主_角色设定图.png`，另见 `story/04_characters.md` P5）：

```
a serene mysterious merchant woman, full body (voluptuous mature figure, long voluminous
wavy magenta-purple hair fading to violet-blue at the ends, golden eyes, a knowing gentle
smile; a long dark gray-black hooded traveling coat with a high collar, a hood resting on her
back, and huge hanging bell sleeves with frilled cuffs; lavish golden kite-cross embroidery
running down the sleeves, hem and a large golden emblem on the back; a dark gray corset
bodice with front lacing over a high-necked underdress; a white inner skirt visible through
the front slit; a brown belt hung with small glass potion bottles; a golden kite-shaped
collar pin; dark heeled ankle boots with golden toe caps)
```

---

## 17. 恶魔君主（⚠ 历史废弃设定，仅 gen/ 素材保留）

> 注意：`story/04_characters.md` 修订说明已明确**移除「恶魔君主」**，双终局反派改为 [神权国圣座] 与 [帝国君主]。本条仅按现存三视图（`gen/turnarounds/恶魔君主_角色设定图.png`、`gen/busts/恶魔君主_半身像.png`）记录外观，供旧素材归档/重生成比对，**不用于新内容生产**。

**中文速览**：银灰侧分短发、猩红瞳的苍白冷艳魔王；深蓝黑尖刺重甲锯齿甲片，胸甲白鹰浮雕下蔓延熔岩红裂纹；肩甲金鸢徽、腰金十字；肩后垂白色破翼状飘带。

**Hover title**：`（废弃设定）猩眸魔将 · 已移除的旧版终局魔王` / `(Deprecated) The Crimson Demon Lord · removed former final boss`

**Identity prompt**：

```
a cold demon-lord-like dark knight, full body (tall imposing build, pale skin, slicked-back
silver-gray hair with a side part, crimson-red eyes, a cold haughty sneer; dark blue-black
full plate armor with jagged overlapping plates and sharp horn-like spiked pauldrons; a white
eagle relief with spread wings across the breastplate, molten red crack-like veins glowing
beneath and around it; a golden kite emblem on his left pauldron, golden cross ornaments at
the waist; a silver spiked bracer on his left forearm; tattered white wing-like cloth
streamers hanging from his shoulders down to his calves like broken wings)
```
