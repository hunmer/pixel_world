window.SRPGData = {
  chapters: [
    {
      id: "ch1",
      num: "第一章",
      name: "学院的陷落",
      region: "维兰瑟 · 圣城艾尔萨外围",
      type: "撤退战 (Retreat)",
      recLv: "Lv.1",
      mapSize: "14 × 10",
      x: 24,
      y: 66,
      status: "cleared",
      icon: "icon_scroll.png",
      banner: "banner_06.png",
      victory: "全员抵达东侧银泪古道撤离点",
      defeat: "主角凯尔阵亡 / 第 8 回合未能撤离",
      boss: "葛雷翁帝国重骑副官",
      terrainNote: "学院废墟走廊 + 焦土林带（回避+20）",
      summary: "葛雷翁黑铁军团突袭皇家源脉学院，夺取古纪元秘法残卷。见习骑士凯尔率残部掩护流亡精灵学徒突围。"
    },
    {
      id: "ch2",
      num: "第二章",
      name: "流亡之路 · 银泪渡口",
      region: "银泪河中游浅滩",
      type: "护卫战 (Escort)",
      recLv: "Lv.3",
      mapSize: "14 × 10",
      x: 38,
      y: 52,
      status: "cleared",
      icon: "icon_shield.png",
      banner: "banner_08.png",
      victory: "护送 3 名平民渡过银泪河石桥",
      defeat: "任一平民阵亡 / 凯尔阵亡",
      boss: "帝国枪骑巡逻队长",
      terrainNote: "河流浅滩（步兵移动消耗↑，天马骑士无视地形）",
      summary: "追兵封锁银泪渡口。随军牧师摩根携珍贵的治疗锡杖汇合，首次考验队伍在法力受限下的阵线维持。"
    },
    {
      id: "ch3",
      num: "第三章",
      name: "碎月关血战",
      region: "苍脊山脉西麓 · 碎月隘口",
      type: "遭遇/守隘战 (Encounter)",
      recLv: "Lv.5",
      mapSize: "8 × 7",
      x: 53,
      y: 38,
      status: "current",
      icon: "icon_swords.png",
      banner: "banner_04.png",
      victory: "击破敌将瓦尔德，或坚守碎月要塞 6 回合",
      defeat: "凯尔或莉雅阵亡",
      boss: "黑铁先锋统领 · 瓦尔德 (Lv.7 重骑士)",
      terrainNote: "碎月要塞(防+3 回避+20) · 苍脊林地(防+1 回避+20) · 山崖(回避+30)",
      summary: "通往碎月城邦的唯一咽喉。黑铁重甲军团压境，物理刀剑难以洞穿重铠，唯有依托隘口地形并以魔法破甲。"
    },
    {
      id: "ch4",
      num: "第四章",
      name: "灰潮之下",
      region: "烬海北缘 · 枯竭源井",
      type: "伏击夜战 (Ambush)",
      recLv: "Lv.7",
      mapSize: "16 × 12",
      x: 69,
      y: 56,
      status: "locked",
      icon: "icon_lock.png",
      banner: "banner_02.png",
      victory: "截获神权国秘法押运车队",
      defeat: "押运车队逃脱 / 我方全灭",
      boss: "神权国异端审判官",
      terrainNote: "灰潮石化荒地 + 沙丘高地",
      summary: "曾被神级魔法抽干的源井废墟，大地化作灰白石海。在此见证滥用源脉秘法不可逆转的惨烈代价。"
    },
    {
      id: "ch_side",
      num: "外传支线",
      name: "回声深渊的遗响",
      region: "苍脊山脉地下溶洞",
      type: "遗迹探索 (Side)",
      recLv: "Lv.6",
      mapSize: "10 × 8",
      x: 58,
      y: 20,
      status: "available",
      icon: "icon_crystal.png",
      banner: "banner_01.png",
      victory: "夺取矮人古源脉晶石并全员生还",
      defeat: "凯尔阵亡",
      boss: "失控古代石像守卫",
      terrainNote: "地下源晶矿脉（站在源井格微幅共鸣）",
      summary: "矮人故土深处残留着未枯竭的微弱源晶，是晋升圣骑士与贤者不可或缺的转职圣物。"
    },
    {
      id: "ch_final",
      num: "终章预警",
      name: "黑铁王座与恶魔契约",
      region: "葛雷翁帝都 · 铁冠城",
      type: "决战 (Climax)",
      recLv: "Lv.15",
      mapSize: "20 × 16",
      x: 82,
      y: 30,
      status: "locked",
      icon: "icon_skull_emblem.png",
      banner: "banner_07.png",
      victory: "终结恶魔契约君主，决定源脉卷轴去留",
      defeat: "全军覆没",
      boss: "噬源君主 · 玛尔斯",
      terrainNote: "多层城垣要塞 + 崩裂源脉祭坛",
      summary: "集齐数卷神级秘法的君主正滑向恶魔傀儡的深渊。战争没有赢家，只有活下来的人。"
    }
  ],

  roster: [
    {
      id: "kyle",
      name: "凯尔",
      enName: "KYLE",
      roleTag: "主角 · 碎月守卫",
      nation: "碎月城邦联盟",
      portrait: "kyle",
      classId: "swordsman",
      className: "剑士",
      weaponType: "sword",
      weaponLabel: "剑 (Sword)",
      moveType: "步兵 (Foot)",
      lv: 5,
      exp: 74,
      hp: 22,
      maxHp: 24,
      mp: 4,
      maxMp: 6,
      stats: { power: 9, agility: 9, skl: 8, luk: 6, def: 6, res: 2, mov: 5, range: "1" },
      deployed: true,
      weaponId: "wp_silver_edge",
      armorId: "ar_iron_mail",
      relicId: "rl_moon_crest",
      skills: ["sk_slash", "sk_double_edge"],
      items: ["it_hp_potion", "it_vulnerary"],
      buffs: ["士气鼓舞：力量+2 (2回合)"],
      promoPath: [
        { id: "swordsman", name: "剑士", tier: "基础阶", req: "初始职业", bonus: "高敏捷 · 剑术追击", current: true },
        { id: "swordmaster", name: "剑豪", tier: "高阶转职", req: "Lv.10 + 烈风之纹章", bonus: "速+4 技+4 必杀+15%", target: true },
        { id: "paladin_alt", name: "王都圣卫", tier: "分支统帅", req: "Lv.15 + 圣银纹章 + 源脉晶石", bonus: "防+4 魔防+3 移动+2", target: false }
      ]
    },
    {
      id: "liya",
      name: "莉雅",
      enName: "LIYA",
      roleTag: "源裔精灵 · 秘法继承者",
      nation: "精灵流亡者",
      portrait: "liya",
      classId: "mage",
      className: "魔导师",
      weaponType: "anima",
      weaponLabel: "元素魔法 (Anima)",
      moveType: "步兵 (Foot)",
      lv: 4,
      exp: 52,
      hp: 15,
      maxHp: 16,
      mp: 12,
      maxMp: 20,
      stats: { power: 11, agility: 7, skl: 8, luk: 5, def: 2, res: 7, mov: 5, range: "1-2" },
      deployed: true,
      weaponId: "wp_ley_tome",
      armorId: "ar_silk_robe",
      relicId: "rl_sacred_scroll",
      skills: ["sk_fireball", "sk_frost_touch", "sk_blizzard", "sk_scroll_cataclysm"],
      items: ["it_ley_draught"],
      buffs: ["源晶共鸣：魔攻+2"],
      promoPath: [
        { id: "mage", name: "魔导师", tier: "基础阶", req: "初始职业", bonus: "元素破甲 · 克制重装", current: true },
        { id: "sage", name: "贤者", tier: "高阶秘法王牌", req: "Lv.15 + 源脉晶石 + 智者之书", bonus: "射程1-3 · 可承载神级秘法卷轴", target: true }
      ]
    },
    {
      id: "hilde",
      name: "希尔德",
      enName: "HILDE",
      roleTag: "老将副官 · 铁壁",
      nation: "碎月城邦联盟",
      portrait: "hilde",
      classId: "knight",
      className: "重骑士",
      weaponType: "lance",
      weaponLabel: "枪 (Lance)",
      moveType: "重装 (Armor)",
      lv: 6,
      exp: 30,
      hp: 31,
      maxHp: 34,
      mp: 0,
      maxMp: 0,
      stats: { power: 9, agility: 3, skl: 6, luk: 4, def: 12, res: 1, mov: 4, range: "1" },
      deployed: true,
      weaponId: "wp_heavy_lance",
      armorId: "ar_fortress_plate",
      relicId: "rl_iron_oath",
      skills: ["sk_shield_wall", "sk_lance_thrust"],
      items: ["it_hp_potion"],
      buffs: ["隘口镇守：物理减伤+2"],
      promoPath: [
        { id: "soldier", name: "重甲兵", tier: "基础阶", req: "已晋升", bonus: "防线基石", current: false },
        { id: "knight", name: "重骑士", tier: "高阶重装", req: "当前职业 (大地之纹章)", bonus: "HP 34 · 防御 12 移动城墙", current: true }
      ]
    },
    {
      id: "seran",
      name: "瑟兰",
      enName: "SERAN",
      roleTag: "苍脊天马斥候",
      nation: "碎月城邦联盟",
      portrait: "seran",
      classId: "pegasusKnight",
      className: "天马骑士",
      weaponType: "lance",
      weaponLabel: "枪 (Lance)",
      moveType: "飞行 (Fly)",
      lv: 5,
      exp: 65,
      hp: 20,
      maxHp: 20,
      mp: 4,
      maxMp: 6,
      stats: { power: 7, agility: 11, skl: 9, luk: 8, def: 4, res: 7, mov: 8, range: "1" },
      deployed: true,
      weaponId: "wp_wing_spear",
      armorId: "ar_feather_guard",
      relicId: "rl_wind_plume",
      skills: ["sk_dive_strike"],
      items: ["it_hp_potion"],
      buffs: ["高空机动：无视山河阻隔 (惧怕弓箭)"],
      promoPath: [
        { id: "pegasusKnight", name: "天马骑士", tier: "机动特职", req: "初始职业", bonus: "移动力 8 · 无视地形", current: true },
        { id: "falconKnight", name: "圣天马统领", tier: "高阶飞骑", req: "Lv.15 + 天空纹章 + 源脉晶石", bonus: "速+3 魔防+3 奇袭再移动", target: true }
      ]
    },
    {
      id: "elwin",
      name: "艾尔文",
      enName: "ELWIN",
      roleTag: "无国籍佣兵猎手",
      nation: "自由佣兵",
      portrait: "elwin",
      classId: "archer",
      className: "猎手",
      weaponType: "bow",
      weaponLabel: "弓 (Bow)",
      moveType: "步兵 (Foot)",
      lv: 4,
      exp: 40,
      hp: 18,
      maxHp: 18,
      mp: 2,
      maxMp: 4,
      stats: { power: 7, agility: 8, skl: 9, luk: 5, def: 3, res: 1, mov: 5, range: "2-3" },
      deployed: false,
      weaponId: "wp_ash_bow",
      armorId: "ar_leather_coat",
      relicId: "rl_hawk_ring",
      skills: ["sk_sky_breaker"],
      items: ["it_hp_potion"],
      buffs: ["对空特攻：对飞行系伤害×1.5"],
      promoPath: [
        { id: "archer", name: "猎手", tier: "基础阶", req: "初始职业", bonus: "射程 2-3 安全压制", current: true },
        { id: "sniper", name: "神射手", tier: "高阶远程", req: "Lv.10 + 鹰眼之纹章", bonus: "射程扩展至 2-4 · 必杀+10%", target: true }
      ]
    },
    {
      id: "morgan",
      name: "摩根",
      enName: "MORGAN",
      roleTag: "叛教随军牧师",
      nation: "旧维兰瑟学派",
      portrait: "morgan",
      classId: "priest",
      className: "牧师",
      weaponType: "staff",
      weaponLabel: "圣杖 (Staff)",
      moveType: "步兵 (Foot)",
      lv: 4,
      exp: 88,
      hp: 18,
      maxHp: 18,
      mp: 12,
      maxMp: 14,
      stats: { power: 5, agility: 6, skl: 7, luk: 8, def: 2, res: 9, mov: 5, range: "1-2" },
      deployed: false,
      weaponId: "wp_mend_staff",
      armorId: "ar_silk_robe",
      relicId: "rl_saint_bead",
      skills: ["sk_heal_light", "sk_purify"],
      items: ["it_ley_draught", "it_hp_potion"],
      buffs: ["圣光祈祷：邻接友军魔防+2"],
      promoPath: [
        { id: "priest", name: "牧师", tier: "基础阶", req: "初始职业", bonus: "远程治愈 · 状态净化", current: true },
        { id: "bishop", name: "司祭", tier: "高阶圣职", req: "Lv.10 + 圣光之纹章", bonus: "射程 1-3 · 对不死/恶魔特攻", target: true }
      ]
    }
  ],

  equipmentDB: {
    wp_silver_edge:  { id: "wp_silver_edge",  slot: "weapon", name: "碎月银剑", atk: 6, hit: 95, crit: 5,  def: 0, desc: "轻巧锋利的城邦制式银剑 · 克制斧兵", icon: "icon_swords.png" },
    wp_armor_slayer: { id: "wp_armor_slayer", slot: "weapon", name: "破甲重剑", atk: 9, hit: 82, crit: 0,  def: -1, desc: "沉重锯齿剑刃 · 对重装额外破防", icon: "icon_swords.png" },
    wp_gale_blade:   { id: "wp_gale_blade",   slot: "weapon", name: "疾风细剑", atk: 4, hit: 100,crit: 15, def: 0, desc: "极轻剑身，更容易触发追击双击(×2)", icon: "icon_swords.png" },
    wp_ley_tome:     { id: "wp_ley_tome",     slot: "weapon", name: "源脉导言书", atk: 7, hit: 90, crit: 5, def: 0, desc: "记载基础四元素回路的魔导典籍", icon: "icon_flame.png" },
    wp_heavy_lance:  { id: "wp_heavy_lance",  slot: "weapon", name: "黑铁重枪", atk: 8, hit: 85, crit: 0,  def: 1, desc: "重装骑士长枪 · 克制剑士", icon: "icon_lance.png" },
    wp_wing_spear:   { id: "wp_wing_spear",   slot: "weapon", name: "白羽投枪", atk: 6, hit: 92, crit: 8,  def: 0, desc: "天马骑士专用轻枪，兼顾突刺与投掷", icon: "icon_lance.png" },
    wp_battle_axe:   { id: "wp_battle_axe",   slot: "weapon", name: "黑铁双刃斧", atk: 10,hit: 78, crit: 5,  def: 0, desc: "重型破阵战斧 · 克制枪兵", icon: "icon_axe.png" },
    wp_ash_bow:      { id: "wp_ash_bow",      slot: "weapon", name: "烬木长弓", atk: 7, hit: 90, crit: 10, def: 0, desc: "射程 2-3 · 对飞行单位伤害 ×1.5", icon: "icon_bow.png" },
    wp_mend_staff:   { id: "wp_mend_staff",   slot: "weapon", name: "圣银愈合杖", atk: 2, hit: 100,crit: 0, def: 0, desc: "提升治愈术恢复量 +4 HP", icon: "icon_heart.png" },

    ar_iron_mail:      { id: "ar_iron_mail",      slot: "armor", name: "精锻锁子甲", atk: 0, hit: 0, crit: 0, def: 3, desc: "均衡防护步兵锁甲", icon: "icon_helmet.png" },
    ar_fortress_plate: { id: "ar_fortress_plate", slot: "armor", name: "苍脊重板甲", atk: 0, hit: -5,crit: 0, def: 6, desc: "极高物理防御，微降闪避", icon: "icon_shield.png" },
    ar_silk_robe:      { id: "ar_silk_robe",      slot: "armor", name: "星纹秘法袍", atk: 1, hit: 0, crit: 0, def: 1, desc: "魔防+3 · 施法回路稳定", icon: "icon_crystal.png" },
    ar_feather_guard:  { id: "ar_feather_guard",  slot: "armor", name: "风语轻胸甲", atk: 0, hit: 5, crit: 0, def: 2, desc: "不影响天马升空重量的轻甲", icon: "icon_shield.png" },
    ar_leather_coat:   { id: "ar_leather_coat",   slot: "armor", name: "灰狼皮甲",   atk: 0, hit: 5, crit: 5, def: 2, desc: "荒野猎手惯用的悄声软甲", icon: "icon_helmet.png" },

    rl_moon_crest:    { id: "rl_moon_crest",    slot: "relic", name: "碎月守护徽章", atk: 1, hit: 5, crit: 0, def: 1, desc: "城邦骑士信物，攻守兼备", icon: "icon_crown.png" },
    rl_sacred_scroll: { id: "rl_sacred_scroll", slot: "relic", name: "残缺天崩卷轴", atk: 3, hit: 0, crit: 0, def: 0, desc: "解锁古纪元禁术，伴随石化代价", icon: "icon_scroll.png" },
    rl_iron_oath:     { id: "rl_iron_oath",     slot: "relic", name: "老兵铁誓戒",   atk: 0, hit: 5, crit: 0, def: 2, desc: "HP低于50%时防御额外+2", icon: "icon_shield.png" },
    rl_wind_plume:    { id: "rl_wind_plume",    slot: "relic", name: "苍穹风羽",     atk: 1, hit: 10,crit: 5, def: 0, desc: "回避率+10%", icon: "icon_vortex.png" },
    rl_hawk_ring:     { id: "rl_hawk_ring",     slot: "relic", name: "鹰眼指环",     atk: 1, hit: 15,crit: 5, def: 0, desc: "远程命中大幅提升", icon: "icon_crown.png" },
    rl_saint_bead:    { id: "rl_saint_bead",    slot: "relic", name: "银泪圣珠",     atk: 0, hit: 0, crit: 0, def: 1, desc: "每章初始 MP 上限+2", icon: "icon_heart.png" }
  },

  skillsDB: {
    sk_slash: {
      id: "sk_slash", name: "破势斩", element: "物理", mpCost: 0, range: "1", power: 12, hit: 95,
      tier: "normal", recommended: false, desc: "稳健的制式剑技，命中+10%"
    },
    sk_double_edge: {
      id: "sk_double_edge", name: "碎月连闪", element: "物理", mpCost: 3, range: "1", power: 16, hit: 90,
      tier: "normal", recommended: true, desc: "消耗少量气力发动高速二连斩"
    },
    sk_fireball: {
      id: "sk_fireball", name: "火球术", element: "火 (Fire)", mpCost: 6, range: "1-3", power: 19, hit: 92,
      tier: "normal", recommended: true, desc: "无视重甲物理防御，按魔防(RES)结算高额伤害"
    },
    sk_frost_touch: {
      id: "sk_frost_touch", name: "寒霜之触", element: "水 (Water)", mpCost: 4, range: "1-2", power: 13, hit: 96,
      tier: "normal", recommended: false, desc: "凝结寒霜迟滞敌军，令目标下回合移动力 -1"
    },
    sk_blizzard: {
      id: "sk_blizzard", name: "极北暴风雪", element: "水 (Water)", mpCost: 15, range: "2-3", power: 24, hit: 85,
      tier: "normal", recommended: false, desc: "大范围冰风暴（当前 MP 不足）"
    },
    sk_scroll_cataclysm: {
      id: "sk_scroll_cataclysm", name: "【神级秘法】天崩地裂", element: "古源脉·土", mpCost: 12, range: "2-4", power: 34, hit: 100,
      tier: "sacred", recommended: false,
      costWarning: "三重代价：消耗 12 MP · 施法者永久石化 -1 HP上限 · 战场化为灰潮荒地",
      desc: "第一纪元编织者遗留的战略级禁术卷轴，足以单发摧毁重装方阵。"
    },
    sk_shield_wall: {
      id: "sk_shield_wall", name: "铁壁架盾", element: "守御", mpCost: 0, range: "自身", power: 0, hit: 100,
      tier: "normal", recommended: true, desc: "本回合受到的物理伤害降低 50%"
    },
    sk_lance_thrust: {
      id: "sk_lance_thrust", name: "贯甲突刺", element: "物理", mpCost: 0, range: "1", power: 14, hit: 88,
      tier: "normal", recommended: false, desc: "利用重枪冲击力击退目标 1 格"
    },
    sk_dive_strike: {
      id: "sk_dive_strike", name: "苍穹急袭", element: "物理", mpCost: 3, range: "1", power: 15, hit: 94,
      tier: "normal", recommended: true, desc: "高空俯冲刺击，攻击后可再移动 2 格"
    },
    sk_sky_breaker: {
      id: "sk_sky_breaker", name: "穿云箭", element: "物理", mpCost: 2, range: "2-3", power: 14, hit: 95,
      tier: "normal", recommended: true, desc: "对飞行单位造成 ×1.5 特攻伤害"
    },
    sk_heal_light: {
      id: "sk_heal_light", name: "圣光治愈", element: "光 (Light)", mpCost: 4, range: "1-2", power: 18, hit: 100,
      tier: "heal", recommended: true, desc: "恢复友军 18 点生命值"
    },
    sk_purify: {
      id: "sk_purify", name: "净罪圣言", element: "光 (Light)", mpCost: 5, range: "1-2", power: 12, hit: 95,
      tier: "heal", recommended: false, desc: "解除友军异常状态，或对恶魔系造成净化伤害"
    }
  },

  convoyItems: [
    { id: "it_hp_potion",   name: "生命药剂",   cat: "恢复药剂", rarity: "普通", stock: "×5", effect: "恢复友军 20 HP", icon: "icon_potion.png" },
    { id: "it_ley_draught", name: "源脉灵药",   cat: "恢复药剂", rarity: "稀有", stock: "×2", effect: "恢复施法者 10 MP", icon: "icon_potion.png" },
    { id: "it_vulnerary",   name: "止血草膏",   cat: "恢复药剂", rarity: "普通", stock: "×6", effect: "恢复自身 12 HP", icon: "icon_heart.png" },
    { id: "it_gale_crest",  name: "烈风之纹章", cat: "转职圣物", rarity: "史诗", stock: "×1", effect: "Lv.10 剑士晋升【剑豪】信物", icon: "icon_crown.png" },
    { id: "it_ley_gem",     name: "古源脉晶石", cat: "转职圣物", rarity: "传说", stock: "×1", effect: "晋升【圣骑士 / 贤者】核心源晶", icon: "icon_crystal.png" },
    { id: "it_cataclysm",   name: "天崩秘法卷轴", cat: "源脉遗物", rarity: "唯一", stock: "×1", effect: "承载源启纪禁术，附带三重代价", icon: "icon_scroll.png" }
  ],

  battleMap: {
    cols: 8,
    rows: 7,
    terrainGrid: [
      ["M", "M", "F", "P", "P", "F", "M", "M"],
      ["M", "P", "P", "T", "P", "P", "F", "M"],
      ["F", "P", "F", "P", "P", "T", "P", "P"],
      ["W", "W", "P", "T", "P", "P", "F", "P"],
      ["W", "P", "P", "P", "F", "P", "P", "P"],
      ["P", "F", "P", "P", "P", "F", "P", "M"],
      ["P", "P", "F", "P", "P", "P", "M", "M"]
    ],
    terrainMeta: {
      P: { code: "plain",    name: "碎石平原", def: 0, avoid: 0,  movCost: 1 },
      F: { code: "forest",   name: "苍脊古林", def: 1, avoid: 20, movCost: 2 },
      M: { code: "mountain", name: "险峻山岩", def: 1, avoid: 30, movCost: 3 },
      T: { code: "fort",     name: "碎月要塞", def: 3, avoid: 20, movCost: 1 },
      W: { code: "water",    name: "银泪寒涧", def: 0, avoid: 10, movCost: 99 }
    },
    units: [
      {
        uid: "u_kyle", rosterId: "kyle", team: "ally", name: "凯尔", cls: "剑士", lv: 5,
        portrait: "kyle", weapon: "碎月银剑", weaponType: "sword",
        col: 3, row: 4, hp: 22, maxHp: 24, mp: 4, maxMp: 6,
        atk: 15, def: 6, res: 2, agility: 11, hit: 95, crit: 8, mov: 3, rangeMin: 1, rangeMax: 1,
        acted: false
      },
      {
        uid: "u_liya", rosterId: "liya", team: "ally", name: "莉雅", cls: "魔导师", lv: 4,
        portrait: "liya", weapon: "火球术", weaponType: "anima",
        col: 2, row: 5, hp: 15, maxHp: 16, mp: 12, maxMp: 20,
        atk: 19, def: 2, res: 7, agility: 7, hit: 92, crit: 6, mov: 3, rangeMin: 1, rangeMax: 2,
        acted: false
      },
      {
        uid: "u_hilde", rosterId: "hilde", team: "ally", name: "希尔德", cls: "重骑士", lv: 6,
        portrait: "hilde", weapon: "黑铁重枪", weaponType: "lance",
        col: 3, row: 3, hp: 31, maxHp: 34, mp: 0, maxMp: 0,
        atk: 17, def: 12, res: 1, agility: 3, hit: 86, crit: 3, mov: 2, rangeMin: 1, rangeMax: 1,
        acted: false
      },
      {
        uid: "u_seran", rosterId: "seran", team: "ally", name: "瑟兰", cls: "天马骑士", lv: 5,
        portrait: "seran", weapon: "白羽投枪", weaponType: "lance",
        col: 1, row: 4, hp: 20, maxHp: 20, mp: 4, maxMp: 6,
        atk: 14, def: 4, res: 7, agility: 12, hit: 94, crit: 10, mov: 4, rangeMin: 1, rangeMax: 1,
        acted: true
      },
      {
        uid: "e_axe1", team: "enemy", name: "黑铁狂斧兵", cls: "重斧兵", lv: 5,
        portrait: "enemy_axe", weapon: "黑铁战斧", weaponType: "axe",
        col: 4, row: 3, hp: 14, maxHp: 22, mp: 0, maxMp: 0,
        atk: 15, def: 5, res: 1, agility: 5, hit: 76, crit: 4, mov: 2, rangeMin: 1, rangeMax: 1,
        acted: false
      },
      {
        uid: "e_lancer1", team: "enemy", name: "帝国重甲枪兵", cls: "重甲兵", lv: 5,
        portrait: "enemy_lancer", weapon: "制式长枪", weaponType: "lance",
        col: 3, row: 2, hp: 18, maxHp: 26, mp: 0, maxMp: 0,
        atk: 14, def: 11, res: 1, agility: 4, hit: 82, crit: 2, mov: 2, rangeMin: 1, rangeMax: 1,
        acted: false
      },
      {
        uid: "e_boss", team: "enemy", isBoss: true, name: "统领瓦尔德", cls: "魔契重骑", lv: 7,
        portrait: "boss_general", weapon: "噬血魔枪", weaponType: "lance",
        col: 5, row: 2, hp: 32, maxHp: 32, mp: 8, maxMp: 8,
        atk: 20, def: 12, res: 4, agility: 6, hit: 88, crit: 9, mov: 2, rangeMin: 1, rangeMax: 2,
        acted: false
      }
    ]
  },

  dialogueLines: [
    {
      speaker: "希尔德",
      title: "碎月老将 · 重骑士",
      side: "left",
      leftPortrait: "hilde",
      rightPortrait: "liya",
      text: "凯尔大人！葛雷翁帝国的重装方阵已经推进到碎月关石桥下，前哨斥候回报——敌将瓦尔德手握恶魔契约魔枪，常规刀剑根本砍不动他们的重板甲！"
    },
    {
      speaker: "莉雅",
      title: "源裔精灵 · 魔导师",
      side: "right",
      leftPortrait: "kyle",
      rightPortrait: "liya",
      text: "关隘下方就是银泪河上游的古源井支脉……如果由我解封《天崩卷轴》引发地脉崩塌，能瞬间葬送整支黑铁先锋。但源井一旦枯竭，下游百里良田都会化作灰潮死地，我的左臂也会开始石化……"
    },
    {
      speaker: "凯尔",
      title: "碎月守卫 · 见习统帅",
      side: "left",
      leftPortrait: "kyle",
      rightPortrait: "liya",
      text: "一边是碎月城邦数万平民的最后防线，一边是永不可逆的大地灰潮与同伴的血肉代价……全军听令，由我做出决断——",
      triggerBranch: true
    }
  ],


  skillTree: {
    initialPoints: 3,
    expProgress: 62,
    branches: [
      { id: "leyline", name: "源脉秘法 · LEYLINE", runes: "ᚦ ᚨ ᚱ ᚲ ᚨ ᚾ", deg: -72, r: 538 },
      { id: "warfare", name: "兵刃武技 · WARFARE", runes: "ᛊ ᚹ ᛟ ᚱ ᛞ ᛉ", deg: 0,   r: 492 },
      { id: "survival",name: "守御生存 · SURVIVAL",runes: "ᛊ ᚺ ᛁ ᛖ ᛚ ᛞ", deg: 72,  r: 538 }
    ],
    nodes: [
      { id: "n_core",   name: "裂空重斩 · OVERHEAD SLASH", cost: 1, tag: "消耗气力 / MP 3", deg: 0,   r: 150, size: 30, icon: "icon_swords.png",  initial: "unlocked", desc: "跃起发动雷霆重劈，对低血量或破防状态敌军造成致命一击。" },
      { id: "n_ley_1",  name: "源脉冥想 · LEY ATTUNE",     cost: 1, tag: "源脉被动",       deg: -56, r: 150, size: 24, icon: "icon_crystal.png", initial: "unlocked", desc: "沟通大地源脉残响，每场战斗初始额外获得 +4 最大 MP。" },
      { id: "n_sur_1",  name: "战地坚韧 · FORTITUDE",      cost: 1, tag: "生存被动",       deg: 56,  r: 150, size: 24, icon: "icon_heart.png",   initial: "unlocked", desc: "强化行军体魄，角色最大生命值永久提升 +4 HP。" },

      { id: "n_war_2c", name: "疾步突刺 · LUNGE",          cost: 1, tag: "消耗 MP 2",      deg: 0,   r: 235, size: 23, icon: "icon_lance.png",   initial: "unlocked", desc: "向前突进 1 格并刺穿目标护甲，无视敌方 20% 物理防御。" },
      { id: "n_war_2l", name: "掠影闪步 · EVASIVE STEP",   cost: 1, tag: "机动被动",       deg: -24, r: 235, size: 22, icon: "icon_vortex.png",  initial: "unlocked", desc: "主动发起攻击时，本回合对敌方反击的闪避率提升 +15%。" },
      { id: "n_war_2r", name: "卸力格挡 · PARRY",          cost: 1, tag: "反制技",         deg: 24,  r: 235, size: 22, icon: "icon_shield.png",  initial: "unlocked", desc: "受到近战物理攻击时，有 25% 概率化解一半伤害。" },

      { id: "n_war_3c", name: "旋风连斩 · WHIRLWIND",      cost: 2, tag: "消耗 MP 5",      deg: 0,   r: 345, size: 25, icon: "icon_swords.png",  initial: "unlocked", desc: "挥舞兵刃横扫周身邻接格，对周围所有敌军造成物理伤害。" },
      { id: "n_war_4r", name: "追魂疾斩 · PURSUIT",        cost: 2, tag: "追击强化",       deg: 13,  r: 405, size: 24, icon: "icon_axe.png",     initial: "unlocked", desc: "触发双击(×2)所需的敏捷差阈值从 4 点降低至 2 点。" },
      { id: "n_war_3l", name: "断空剑气 · GALE BLADE",     cost: 2, tag: "射程扩展 1-2",   deg: -14, r: 355, size: 26, icon: "icon_bow.png",     initial: "available",desc: "将源脉气劲灌注剑锋，使近战普通攻击射程扩展至 2 格。" },
      { id: "n_war_2ll",name: "碎甲重击 · SUNDER",         cost: 1, tag: "破甲减益",       deg: -22, r: 305, size: 21, icon: "icon_axe.png",     initial: "locked",   desc: "命中后击碎目标护甲，令其物防在 2 回合内降低 3 点。" },

      { id: "n_ley_2m", name: "凝神导流 · CHANNEL",        cost: 1, tag: "源脉回流",       deg: -41, r: 225, size: 22, icon: "icon_potion.png",  initial: "unlocked", desc: "使用药剂恢复生命时，同步恢复 3 点 MP。" },
      { id: "n_ley_2o", name: "星芒散射 · ARCANE BURST",   cost: 1, tag: "消耗 MP 4",      deg: -66, r: 235, size: 22, icon: "icon_flame.png",   initial: "unlocked", desc: "释放凝缩元素脉冲，对重装单位造成额外 25% 特攻伤害。" },
      { id: "n_ley_3c", name: "源晶共鸣 · RESONANCE",      cost: 2, tag: "魔攻强化",       deg: -56, r: 335, size: 24, icon: "icon_crystal.png", initial: "available",desc: "邻接格存在友军施法者时，双方魔攻与魔防同时 +2。" },
      { id: "n_ley_4o", name: "苍穹星落 · STARFALL",       cost: 2, tag: "消耗 MP 8",      deg: -62, r: 430, size: 24, icon: "icon_vortex.png",  initial: "unlocked", desc: "召唤远古星芒轰击 2-3 射程目标，附带 15% 必杀加成。" },
      { id: "n_ley_2d", name: "逆脉虹吸 · SIPHON",         cost: 1, tag: "击杀回蓝",       deg: -75, r: 295, size: 25, icon: "icon_hourglass.png",initial: "available",desc: "亲手击破敌方单位后，立即回收 4 点 MP。" },
      { id: "n_ley_3i", name: "秘法障壁 · WARD",           cost: 2, tag: "消耗 MP 4",      deg: -42, r: 335, size: 21, icon: "icon_scroll.png",  initial: "locked",   desc: "展开持续 2 回合的源脉护盾，抵消一次致命魔法伤害。" },
      { id: "n_ley_4i", name: "灰潮禁印 · ASHEN SEAL",     cost: 3, tag: "终极奥义",       deg: -46, r: 425, size: 23, icon: "icon_skull_emblem.png", initial: "locked", desc: "封印目标方圆 2 格内所有敌军的技能施放，持续 1 回合。" },
      { id: "n_ley_4d", name: "时之回溯 · PULSE",          cost: 3, tag: "战略特权",       deg: -76, r: 405, size: 22, icon: "icon_hourglass.png",initial: "locked",   desc: "每章额外增加 1 次无损悔棋回溯次数。" },

      { id: "n_sur_2i", name: "振奋战吼 · RALLY",          cost: 1, tag: "友军增益",       deg: 42,  r: 255, size: 22, icon: "icon_flags.png",   initial: "unlocked", desc: "待命结束回合时，令相邻 1 名友军下回合攻击力 +2。" },
      { id: "n_sur_3c", name: "精钢壁垒 · IRONWALL",       cost: 1, tag: "防御被动",       deg: 56,  r: 325, size: 23, icon: "icon_helmet.png",  initial: "unlocked", desc: "驻守森林或要塞地形时，获得的地形防御加成翻倍。" },
      { id: "n_sur_4o", name: "不灭战魂 · UNDYING",        cost: 2, tag: "绝境保命",       deg: 58,  r: 420, size: 25, icon: "icon_crown.png",   initial: "unlocked", desc: "每场战斗首次受到致死伤害时，强制保留 1 点 HP 不死。" },
      { id: "n_sur_2d", name: "急救包扎 · FIRST AID",      cost: 1, tag: "药效强化",       deg: 68,  r: 280, size: 23, icon: "icon_potion.png",  initial: "unlocked", desc: "使用生命药剂与止血草膏时的恢复量提升 +35%。" },
      { id: "n_sur_3u", name: "反击风暴 · COUNTERSTORM",   cost: 2, tag: "反击必杀",       deg: 44,  r: 390, size: 26, icon: "icon_shield.png",  initial: "available",desc: "敌方回合触发反击时，必杀率额外提升 +20%。" },
      { id: "n_sur_4d", name: "不动如山 · BASTION",        cost: 3, tag: "终极守御",       deg: 75,  r: 410, size: 22, icon: "icon_trophy.png",  initial: "locked",   desc: "免疫一切击退、位移与移动力降低效果。" }
    ],
    links: [
      ["n_ley_1", "n_core", "arc"],
      ["n_core",  "n_sur_1", "arc"],
      ["n_core",  "n_war_2c", "line"],
      ["n_war_2l","n_war_2c", "arc"],
      ["n_war_2c","n_war_2r", "arc"],
      ["n_war_2c","n_war_3c", "line"],
      ["n_war_3c","n_war_4r", "line"],
      ["n_war_2c","n_war_3l", "line"],
      ["n_war_2l","n_war_2ll","line"],

      ["n_ley_1", "n_ley_2m", "line"],
      ["n_ley_1", "n_ley_2o", "line"],
      ["n_ley_1", "n_ley_3c", "line"],
      ["n_ley_2o","n_ley_4o", "line"],
      ["n_ley_2o","n_ley_2d", "line"],
      ["n_ley_2m","n_ley_3i", "line"],
      ["n_ley_3i","n_ley_4i", "line"],
      ["n_ley_2d","n_ley_4d", "line"],

      ["n_sur_1", "n_sur_2i", "line"],
      ["n_sur_1", "n_sur_3c", "line"],
      ["n_sur_3c","n_sur_4o", "line"],
      ["n_sur_3c","n_sur_2d", "line"],
      ["n_sur_2i","n_sur_3u", "line"],
      ["n_sur_2d","n_sur_4d", "line"]
    ]
  },

  // 难度选择页：5 档预设 + 3 条评价轴（每轴 4 段）。ring/circle/icon 均指向 assets/ui 的单色像素素材。
  difficultyAxes: [
    { key: "enemy",    label: "敌军强度", en: "ENEMY" },
    { key: "survival", label: "生存压力", en: "SURVIVAL" },
    { key: "tactics",  label: "战术要求", en: "TACTICS" }
  ],
  difficultyLevels: ["轻松", "标准", "挑战", "严苛"],
  difficulties: [
    {
      id: "squire", name: "见习骑士", en: "SQUIRE", recommended: false,
      ring: "ring_03.png", circle: "magic_circle_09.png", icon: "icon_helmet.png",
      // 选中色：每档难度一种，卡片边框 / 顶栏 / 纹章 / 属性条 / 详情图标都用它
      accent: "#5FB6E8", accentTint: "tint-blue", accentSoft: "rgba(95, 182, 232, 0.16)",
      tagline: "为初次踏上战场者准备的起点。",
      desc: "敌军等级压低、补给充足，倒下的同伴会在战后归队。专注于读懂地形、克制与行动顺位，而不必为损失分心。",
      meters: { enemy: 1, survival: 1, tactics: 1 },
      rules: { permadeath: "阵亡单位战后归队", enemyLevel: "敌军等级 −3", undo: "悔棋无限次" }
    },
    {
      id: "regular", name: "正规军", en: "REGULAR", recommended: false,
      ring: "ring_09.png", circle: "magic_circle_04.png", icon: "icon_shield.png",
      accent: "#3CB371", accentTint: "tint-emerald", accentSoft: "rgba(60, 179, 113, 0.16)",
      tagline: "标准的艾尔迦德征战体验。",
      desc: "敌我等级相当的正面战场。敌军会利用地形与武器克制，但不会主动寻找夹击；阵亡单位在章节结束后归队。",
      meters: { enemy: 2, survival: 2, tactics: 2 },
      rules: { permadeath: "章节结束后归队", enemyLevel: "敌军等级 ±0", undo: "悔棋 3 次 / 关" }
    },
    {
      id: "veteran", name: "老兵", en: "VETERAN", recommended: true,
      ring: "ring_12.png", circle: "magic_circle_02.png", icon: "icon_swords.png",
      accent: "#C9A227", accentTint: "tint-gold", accentSoft: "rgba(201, 162, 39, 0.16)",
      tagline: "经典的战棋体验，在搏杀与谋略之间取得平衡。",
      desc: "敌军等级 +2 并主动寻找背击与夹击，阵亡即永久离队，补给有限。推荐给熟悉战棋规则的指挥官。",
      meters: { enemy: 3, survival: 3, tactics: 3 },
      rules: { permadeath: "永久离队", enemyLevel: "敌军等级 +2", undo: "悔棋 1 次 / 关" }
    },
    {
      id: "hero", name: "英雄", en: "HERO", recommended: false,
      ring: "ring_02.png", circle: "magic_circle_05.png", icon: "icon_crown.png",
      accent: "#BF59FF", accentTint: "tint-violet", accentSoft: "rgba(191, 89, 255, 0.16)",
      tagline: "面向资深指挥官的试炼。",
      desc: "敌军等级 +4、AI 更狡诈、增援波次提前到来，胜利回合数收紧。每一次失误都会被放大。",
      meters: { enemy: 3, survival: 4, tactics: 4 },
      rules: { permadeath: "永久离队", enemyLevel: "敌军等级 +4", undo: "悔棋 1 次 / 关" }
    },
    {
      id: "legend", name: "传奇", en: "LEGEND", recommended: false,
      ring: "ring_08.png", circle: "magic_circle_03.png", icon: "icon_skull_emblem.png",
      accent: "#E05A5A", accentTint: "tint-red", accentSoft: "rgba(224, 90, 90, 0.16)",
      tagline: "灰潮之下，无人幸免。",
      desc: "艾尔迦德最严酷的试炼。敌军等级 +6、永久死亡、资源极度稀缺、无法悔棋——每一步都是终局。",
      meters: { enemy: 4, survival: 4, tactics: 4 },
      rules: { permadeath: "永久离队 · 不可逆", enemyLevel: "敌军等级 +6", undo: "无法悔棋" }
    }
  ],
  difficultyCustomOptions: {
    permadeath:  ["阵亡单位战后归队", "章节结束后归队", "永久离队", "永久离队 · 不可逆"],
    enemyLevel:  ["敌军等级 −3", "敌军等级 ±0", "敌军等级 +2", "敌军等级 +4", "敌军等级 +6"],
    undo:        ["悔棋无限次", "悔棋 3 次 / 关", "悔棋 1 次 / 关", "无法悔棋"]
  },

  // 商店：cat 需与 shopCats 的 id 对应；owned 为当前持有数量（买入 +1 / 卖出 −1）；soldOut = 已售罄，new = 新到货
  shopCats: [
    { id: "items",   name: "道具", en: "ITEMS" },
    { id: "weapons", name: "武器", en: "WEAPONS" },
    { id: "relics",  name: "圣物", en: "RELICS" }
  ],
  shopStock: [
    { id: "it_hp_potion",  name: "生命药剂",   cat: "items", price: 100, icon: "icon_potion.png",  effect: "恢复友军 20 HP",                  rarity: "普通", owned: 5 },
    { id: "it_mp_draught", name: "源脉灵药",   cat: "items", price: 180, icon: "icon_potion.png",  effect: "恢复施法者 10 MP",                rarity: "稀有", owned: 2 },
    { id: "it_vulnerary",  name: "止血草膏",   cat: "items", price: 60,  icon: "icon_heart.png",   effect: "恢复自身 12 HP",                  rarity: "普通", owned: 6 },
    { id: "it_torch",      name: "火把",       cat: "items", price: 40,  icon: "icon_flame.png",   effect: "夜间战斗命中 +5",                 rarity: "普通", owned: 0 },
    { id: "it_ley_gem",    name: "古源脉晶石", cat: "items", price: 900, icon: "icon_crystal.png", effect: "晋升【圣骑士 / 贤者】核心源晶",   rarity: "传说", owned: 1, soldOut: true },

    { id: "wp_silver_edge", name: "碎月银剑",   cat: "weapons", price: 520, icon: "icon_swords.png", effect: "攻击 +6 · 命中 95 · 克制斧兵",   rarity: "稀有", owned: 1 },
    { id: "wp_gale_blade",  name: "疾风细剑",   cat: "weapons", price: 480, icon: "icon_swords.png", effect: "攻击 +4 · 命中 100 · 易触发追击", rarity: "稀有", owned: 0 },
    { id: "wp_heavy_lance", name: "黑铁重枪",   cat: "weapons", price: 600, icon: "icon_lance.png",  effect: "攻击 +8 · 命中 85 · 克制剑士",   rarity: "稀有", owned: 0 },
    { id: "wp_battle_axe",  name: "黑铁双刃斧", cat: "weapons", price: 640, icon: "icon_axe.png",    effect: "攻击 +10 · 命中 78 · 克制枪兵",  rarity: "史诗", owned: 0 },
    { id: "wp_ash_bow",     name: "烬木长弓",   cat: "weapons", price: 560, icon: "icon_bow.png",    effect: "攻击 +7 · 命中 90 · 克制飞行",   rarity: "史诗", owned: 0, new: true },

    { id: "rl_moon_crest", name: "碎月守护徽章", cat: "relics", price: 1200, icon: "icon_crown.png",  effect: "攻击 +1 · 命中 +5 · 防御 +1",   rarity: "史诗", owned: 0 },
    { id: "rl_wind_plume", name: "苍穹风羽",     cat: "relics", price: 980,  icon: "icon_vortex.png", effect: "回避率 +10% · 命中 +10",         rarity: "史诗", owned: 0 },
    { id: "rl_hawk_ring",  name: "鹰眼指环",     cat: "relics", price: 1100, icon: "icon_crown.png",  effect: "远程命中大幅提升 · 暴击 +5",    rarity: "史诗", owned: 0 },
    { id: "rl_saint_bead", name: "银泪圣珠",     cat: "relics", price: 760,  icon: "icon_heart.png",  effect: "每章初始 MP 上限 +2",            rarity: "稀有", owned: 0, new: true }
  ],

  uiAssetGroups: [
    { id: "all", label: "全部素材 (137)", files: [] },
    {
      id: "checkbox_ctrl", label: "复选框与系统控件 (6)",
      usage: "出击勾选框、设置开关、确认勾选、关闭按钮、章节锁、齿轮设置",
      files: ["checkbox_unchecked.png", "checkbox_checked.png", "icon_check.png", "icon_close.png", "icon_lock.png", "icon_settings.png"]
    },
    {
      id: "icon", label: "战棋与兵器图标 (19)",
      usage: "剑/枪/斧/弓武器克制图标、防御盾、头盔、王冠、源晶、沙漏悔棋、秘法卷轴等",
      files: [
        "icon_swords.png", "icon_lance.png", "icon_axe.png", "icon_bow.png",
        "icon_shield.png", "icon_helmet.png", "icon_crown.png", "icon_crystal.png",
        "icon_flags.png", "icon_flame.png", "icon_heart.png", "icon_hourglass.png",
        "icon_mail.png", "icon_potion.png", "icon_scroll.png", "icon_skull.png",
        "icon_skull_emblem.png", "icon_trophy.png", "icon_vortex.png"
      ]
    },
    {
      id: "frame", label: "横版面板框 (8)",
      usage: "对话框、战斗预测框、模态弹窗九宫格边框",
      files: Array.from({ length: 8 }, (_, i) => `frame_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "frame_vertical", label: "竖版立绘卡框 (8)",
      usage: "角色详情立绘框、转职卡、剧情演出卡框",
      files: Array.from({ length: 8 }, (_, i) => `frame_vertical_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "square_frame", label: "方形槽位与光标框 (12)",
      usage: "装备槽、技能格、物品背包、棋盘选中光标框",
      files: Array.from({ length: 12 }, (_, i) => `square_frame_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "button", label: "战棋指令与按钮 (20)",
      usage: "01-08 左侧开口刀锋指令菜单；09-20 对称主按钮与牌匾页签",
      files: Array.from({ length: 20 }, (_, i) => `button_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "banner", label: "势力纹章与指针 (10)",
      usage: "主界面纹章、大地图关卡指针、阶段旗帜徽记",
      files: Array.from({ length: 10 }, (_, i) => `banner_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "corner", label: "哥特四角雕花 (8)",
      usage: "全屏四角压边与大型卷轴面板角花",
      files: Array.from({ length: 8 }, (_, i) => `corner_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "divider", label: "蔓藤纹章分割线 (13)",
      usage: "标题底纹、阶段横幅、属性面板分组装饰线",
      files: Array.from({ length: 13 }, (_, i) => `divider_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "progress_bar", label: "状态进度条 (8)",
      usage: "源脉充能条、行动点菱形格、进度装饰轨",
      files: Array.from({ length: 8 }, (_, i) => `progress_bar_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "ring", label: "圆形头像与罗盘环 (12)",
      usage: "行动顺位条头像框、战斗预测对位头像、战略地图节点环",
      files: Array.from({ length: 12 }, (_, i) => `ring_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "magic_circle", label: "古代源脉魔法阵 (9)",
      usage: "主界面双层旋转星盘、法术地面咏唱阵",
      files: Array.from({ length: 9 }, (_, i) => `magic_circle_${String(i + 1).padStart(2, "0")}.png`)
    },
    {
      id: "fx", label: "星芒与浮窗引线 (4)",
      usage: "推荐项星标闪光、地形详情折线引线框",
      files: ["sparkle_01.png", "sparkle_02.png", "tooltip_bracket_01.png", "tooltip_bracket_02.png"]
    }
  ],

  // ===== 存档槽位（参考 Fire Emblem: Three Houses 存档选择页）=====
  // autosave 固定在最上方；mode 取 difficulty 的 name； difficulty 为 id，用来查颜色。
  saveSlots: [
    {
      id: "autosave", label: "自动存档", en: "AUTOSAVE",
      part: "第一部", partName: "白云之章", chapter: "第三章", chapterName: "碎月关血战",
      location: "碎月关 · 守备营地", lord: "凯尔", difficulty: "veteran", playTime: "002:33", turn: "回合 3 · 玩家阶段",
      units: ["kyle", "hilde", "seran"], savedAt: "2 分钟前", note: "出阵 4 人 · 全员存活"
    },
    {
      id: "slot1", label: "存档 01", en: "FILE 1",
      part: "第一部", partName: "白云之章", chapter: "第三章", chapterName: "碎月关血战",
      location: "碎月关 · 守备营地", lord: "凯尔", difficulty: "regular", playTime: "002:36", turn: "回合 3 · 玩家阶段",
      units: ["kyle", "liya", "hilde", "morgan"], savedAt: "35 分钟前", note: "全队 MP 池 32 · 持有《残缺天崩卷轴》"
    },
    { id: "slot2", label: "存档 02", en: "FILE 2" },
    { id: "slot3", label: "存档 03", en: "FILE 3" },
    { id: "slot4", label: "存档 04", en: "FILE 4" }
  ],

  // ===== 战术指南 Guide（带图弹窗，可左右翻页；参考 Fire Emblem: Three Houses 的说明弹窗）=====
  // 每页：title 中文标题 / en 英文小标 / image 立绘 key（portraits 目录 *_bust）/ tint 立绘染色 / accent 该页强调色 /
  //       caption 图注 / lines 正文若干段 / footer 翻页脚注
  guidePages: [
    {
      id: "arts",
      title: "战技",
      en: "COMBAT ARTS",
      image: "kyle",
      tint: "tint-gold",
      accent: "#C9A227",
      caption: "剑士凯尔 · 碎月连闪",
      lines: [
        "武器熟练度提升后，单位会习得新的战技。战技消耗 MP，威力高于普通攻击，部分附带破甲、追击或位移效果。",
        "理与信仰不属于战技——这两条路线习得的是魔法，分别在技能树的光辉与暗影分支解锁。"
      ],
      footer: "战技在战斗中通过「技能」子面板施放，受射程与 MP 限制。"
    },
    {
      id: "battalion",
      title: "兵团",
      en: "BATTALION",
      image: "hilde",
      tint: "tint-blue",
      accent: "#408CFF",
      caption: "重骑士希尔德 · 铁壁阵",
      lines: [
        "装备兵团后，单位获得额外的体力与护盾，并解锁「兵团战技」。护盾在受到攻击时优先抵消伤害，直到耗尽。",
        "兵团体力随出击与受击消耗，回到营地后自动恢复。"
      ],
      footer: "护盾值显示在单位名字左侧的蓝色条。"
    },
    {
      id: "magic",
      title: "魔法",
      en: "MAGIC",
      image: "liya",
      tint: "tint-violet",
      accent: "#BF59FF",
      caption: "魔导师莉雅 · 极北暴风雪",
      lines: [
        "攻击魔法按属性相克计算伤害：火克冰、冰克雷、雷克风。理学技能等级越高，可施放的魔法阶位越高。",
        "魔法无视地形防御加成，但射程通常比战技短，且消耗更多 MP。"
      ],
      footer: "范围魔法会伤及格内的所有单位，施放前留意友军位置。"
    },
    {
      id: "monster",
      title: "魔物",
      en: "MONSTERS",
      image: "boss_general",
      tint: "tint-red",
      accent: "#E05A5A",
      caption: "魔物将领 · 碎月关守将",
      lines: [
        "魔物拥有多层护甲，外层护甲会大幅削减普通攻击的伤害。使用对应属性的攻击可击碎护甲，使其进入眩晕。",
        "眩晕中的魔物无法行动，且受到的伤害提升。"
      ],
      footer: "护甲被击碎时会有明显的碎裂演出，把握机会集火。"
    },
    {
      id: "teatime",
      title: "茶会",
      en: "TEA PARTY",
      image: "morgan",
      tint: "tint-emerald",
      accent: "#3CB371",
      caption: "牧师摩根 · 午后茶会",
      lines: [
        "邀请角色参加茶会可以提升好感。好感达到一定程度后，战斗中出现支援对话，相邻单位获得命中率与回避加成。",
        "茶会中选择对方感兴趣的话题，能获得更多好感。"
      ],
      footer: "每位角色喜欢的话题不同，多聊几次就能摸清。"
    }
  ],

  // ===== 系统设置 Options（参考 Fire Emblem: Three Houses 的 Options：菱形页签 + 竖排设置行 + 底部说明）=====
  // tabs: 页签；items 每项 { id, label, en, type: "range"|"choice"|"toggle", value, min, max, step, options, desc, disabled? }
  // range 的 value 为 0-100；choice 的 options 为字符串数组；toggle 为 true/false。
  optionsTabs: [
    {
      id: "sound",
      label: "音效",
      en: "SOUND",
      items: [
        { id: "bgmVol", label: "音乐音量", en: "MUSIC VOLUME", type: "range", value: 70, desc: "调整背景音乐的音量。" },
        { id: "sfxVol", label: "音效音量", en: "SFX VOLUME", type: "range", value: 55, desc: "调整除系统提示音之外的所有音效音量。" },
        { id: "sysVol", label: "系统音量", en: "SYSTEM VOLUME", type: "range", value: 80, desc: "调整菜单与系统提示音的音量。" },
        { id: "voiceVol", label: "语音音量", en: "VOICE VOLUME", type: "range", value: 90, desc: "调整角色语音的音量。" },
        { id: "subtitles", label: "字幕", en: "SUBTITLES", type: "toggle", value: true, desc: "在对话与过场中显示字幕。" },
        { id: "rumble", label: "震动", en: "RUMBLE", type: "toggle", value: true, desc: "攻击命中与暴击时手柄震动。" },
        { id: "battleMusic", label: "战斗音乐", en: "BATTLE MUSIC", type: "choice", value: "源脉黄昏", options: ["源脉黄昏", "碎月行军", "艾尔迦德风", "随机"], desc: "选择战斗时播放的曲目。" }
      ]
    },
    {
      id: "game",
      label: "游戏",
      en: "GAME",
      items: [
        { id: "autoAdvance", label: "自动推进对话", en: "AUTO-ADVANCE", type: "toggle", value: false, desc: "对话播放完毕后自动进入下一条。" },
        { id: "animSpeed", label: "战斗动画速度", en: "ANIMATION SPEED", type: "choice", value: "标准", options: ["慢", "标准", "快", "极速"], desc: "调整战斗演出的播放速度。" },
        { id: "gridSpeed", label: "光标移动速度", en: "CURSOR SPEED", type: "choice", value: "标准", options: ["慢", "标准", "快"], desc: "调整地图光标的移动速度。" },
        { id: "permadeath", label: "角色阵亡规则", en: "PERMADEATH", type: "choice", value: "经典", options: ["经典", "休闲"], desc: "经典：阵亡不可复生；休闲：重伤撤退。" },
        { id: "colorblind", label: "色盲辅助图案", en: "COLORBLIND PATTERNS", type: "toggle", value: false, desc: "在战场范围格上叠加几何符号（· / ✕ / ✚）。" },
        { id: "battleSave", label: "战斗中存档", en: "SAVE IN BATTLE", type: "toggle", value: true, desc: "允许在战斗中随时记录进度。" }
      ]
    },
    {
      id: "general",
      label: "通用",
      en: "GENERAL",
      items: [
        { id: "fontScale", label: "界面文字缩放", en: "FONT SCALE", type: "choice", value: "标准", options: ["小", "标准", "大", "特大"], desc: "调整全部界面文字的大小。" },
        { id: "uiLang", label: "界面语言", en: "INTERFACE LANGUAGE", type: "choice", value: "简体中文", options: ["简体中文", "繁體中文", "English", "日本語"], desc: "切换界面显示语言，重启后生效。" },
        { id: "voiceLang", label: "语音语言", en: "VOICE LANGUAGE", type: "choice", value: "日语", options: ["日语", "英语", "汉语普通话"], desc: "切换角色语音语言。" },
        { id: "online", label: "联网功能", en: "ONLINE", type: "toggle", value: true, desc: "允许查看其他玩家的出征记录。" },
        { id: "tips", label: "显示操作提示", en: "CONTROL HINTS", type: "toggle", value: true, desc: "在各界面底部显示键帽操作提示。" },
        { id: "resetHint", label: "恢复默认设置", en: "RESTORE DEFAULTS", type: "action", value: null, desc: "把全部设置恢复为初始值。" }
      ]
    }
  ],
  // 回合结算（升级演出）队列：战斗结束后依次展示每位角色的升级 / 经验获取。
  // statRows 里 before/after 用于属性表显示「旧值 +N」；没有 statRows 的角色表示只涨经验未升级。
  lootDemo: [
    { kind: "item",  label: "获得了", name: "碎月银剑",     count: 1, icon: "icon_swords.png",   tint: "tint-gold" },
    { kind: "item",  label: "获得了", name: "生命药剂",     count: 4, icon: "icon_potion.png",   tint: "tint-emerald" },
    { kind: "item",  label: "获得了", name: "古源脉晶石",   count: 2, icon: "icon_crystal.png",  tint: "tint-violet" },
    { kind: "gold",  label: "获得了", name: "金币",         count: 1200, icon: "icon_trophy.png", tint: "tint-gold" },
    { kind: "note",  label: "",       name: "名声提升了。", count: 0, icon: "icon_crown.png",    tint: "tint-gold" }
  ],
  levelUpQueue: [
    {
      unitId: "kyle",
      lvBefore: 5,
      lvAfter: 6,
      expGained: 48,
      expAfter: 22,
      statRows: [
        { key: "hp", label: "HP", before: 22, after: 24 },
        { key: "str", label: "力量", en: "Str", before: 9, after: 10 },
        { key: "mag", label: "魔力", en: "Mag", before: 2, after: 2 },
        { key: "dex", label: "技巧", en: "Dex", before: 8, after: 8 },
        { key: "spd", label: "敏捷", en: "Spd", before: 9, after: 10 },
        { key: "mov", label: "移动", en: "Mv", before: 5, after: 5 },
        { key: "luk", label: "幸运", en: "Lck", before: 6, after: 7 },
        { key: "def", label: "防御", en: "Def", before: 6, after: 7 },
        { key: "res", label: "魔防", en: "Res", before: 2, after: 3 }
      ],
      quote: "这比想象中要难。不过……我还撑得住。",
      quoteEn: "This is harder than expected.",
      mvp: true,
      kills: 3
    },
    {
      unitId: "liya",
      lvBefore: 4,
      lvAfter: 5,
      expGained: 52,
      expAfter: 8,
      statRows: [
        { key: "hp", label: "HP", before: 18, after: 19 },
        { key: "str", label: "力量", en: "Str", before: 3, after: 3 },
        { key: "mag", label: "魔力", en: "Mag", before: 11, after: 13 },
        { key: "dex", label: "技巧", en: "Dex", before: 6, after: 6 },
        { key: "spd", label: "敏捷", en: "Spd", before: 7, after: 8 },
        { key: "mov", label: "移动", en: "Mv", before: 4, after: 4 },
        { key: "luk", label: "幸运", en: "Lck", before: 5, after: 5 },
        { key: "def", label: "防御", en: "Def", before: 3, after: 3 },
        { key: "res", label: "魔防", en: "Res", before: 8, after: 9 }
      ],
      quote: "魔力的流动……比昨天更清晰了。",
      quoteEn: "The flow of ley is clearer than yesterday.",
      mvp: false,
      kills: 1
    },
    {
      unitId: "hilde",
      lvBefore: 6,
      lvAfter: 6,
      expGained: 30,
      expAfter: 60,
      statRows: [],
      quote: "盾还在，我就在。",
      quoteEn: "As long as my shield stands, so do I.",
      mvp: false,
      kills: 2
    }
  ]
};

window.SRPGData.uiAssetGroups[0].files = window.SRPGData.uiAssetGroups
  .slice(1)
  .flatMap((g) => g.files);
