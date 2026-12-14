## core/weapons.gd — 武器定义 + 武器三角 + 经验公式
## 对应 src/data/staticData.ts 的 WEAPONS / WEAPON_TRIANGLE / TRIANGLE_MODIFIER / 经验公式

class_name WeaponData
extends RefCounted

# WEAPONS: { weaponId -> Weapon Dictionary }
# Weapon = { id, name, type, might, hit, crit, range:[min,max] or int, weight, uses }
static var WEAPONS: Dictionary = {}

# WEAPON_TRIANGLE: { weaponType -> { strong_vs:[], weak_vs:[] } }
static var WEAPON_TRIANGLE: Dictionary = {}

# TRIANGLE_MODIFIER
static var TRIANGLE_MODIFIER: Dictionary = {}

# 武器类型是否物理（决定 power 写 str 还是 mag）
static var PHYSICAL_TYPES: Array[StringName] = [&"sword", &"lance", &"axe", &"bow"]


static func _static_init() -> void:
	WEAPONS = {
		&"ironSword":  _mk(&"ironSword",  &"铁剑",   &"sword", 5, 90, 0, 1,    5, 46),
		&"steelSword": _mk(&"steelSword", &"钢剑",   &"sword", 8, 80, 0, 1,    8, 30),
		&"ironLance":  _mk(&"ironLance",  &"铁枪",   &"lance", 7, 80, 0, 1,    6, 45),
		&"ironAxe":    _mk(&"ironAxe",    &"铁斧",   &"axe",   8, 70, 0, 1,    10, 45),
		&"ironBow":    _mk(&"ironBow",    &"铁弓",   &"bow",   6, 85, 0, [2,2],5, 45),
		&"fire":       _mk(&"fire",       &"火焰",   &"anima", 5, 90, 0, [1,2],4, 40),
		&"heal":       _mk(&"heal",       &"治疗杖", &"staff", 5, 100,0, [1,2],2, 30),
	}

	# 剑 → 斧 → 枪 → 剑；弓/魔法独立
	WEAPON_TRIANGLE = {
		&"sword": { &"strong_vs": [&"axe"],   &"weak_vs": [&"lance"] },
		&"lance": { &"strong_vs": [&"sword"], &"weak_vs": [&"axe"]   },
		&"axe":   { &"strong_vs": [&"lance"], &"weak_vs": [&"sword"] },
		&"bow":   { &"strong_vs": [],         &"weak_vs": [] },
		&"anima": { &"strong_vs": [],         &"weak_vs": [] },
		&"dark":  { &"strong_vs": [],         &"weak_vs": [] },
		&"staff": { &"strong_vs": [],         &"weak_vs": [] },
	}

	TRIANGLE_MODIFIER = {
		&"advantage":    { &"damage": 1,  &"hit": 15 },   # 相克：+1 伤害 +15 命中
		&"disadvantage": { &"damage": -1, &"hit": -15 },
	}


static func _mk(id: StringName, wname: String, type_: StringName, might: int, hit: int, crit: int, p_range, weight: int, uses: int) -> Dictionary:
	var r: Array[int] = []
	if p_range is Array:
		r = [int(p_range[0]), int(p_range[1])]
	else:
		r = [int(p_range), int(p_range)]
	# 用裸标识符 key：dict 字面量里裸 key 自动成为 StringName 字面量（&"id"）
	return {
		id = id,
		name = wname,
		type = type_,
		might = might,
		hit = hit,
		crit = crit,
		range = r, # [min, max]
		weight = weight,
		uses = uses,
	}


## 武器类型是否物理
static func is_physical(type_: StringName) -> bool:
	return PHYSICAL_TYPES.has(type_)


const QUALITIES := ["普通", "精良", "稀有"]
const MAX_UPGRADE := 3
const MASTERY_STEP := 10
const MAX_MASTERY := 30


static func mastery(unit: Dictionary) -> int:
	return int(unit.get(&"classMastery", {}).get(unit.get(&"classId", &""), 0))


static func rank_for(unit: Dictionary) -> int:
	return floori(float(mastery(unit)) / MASTERY_STEP)


static func mastery_text(unit: Dictionary) -> String:
	return "职业熟练度 %d/%d · 命中 +%d · 治疗 +%d" % [mastery(unit), MAX_MASTERY, rank_for(unit) * 3, rank_for(unit)]


static func owner_matches(unit: Dictionary, entry: Dictionary) -> bool:
	var owner := String(entry.get("owner", ""))
	return owner.is_empty() or owner == String(unit.get("id", ""))


static func bonus(entry: Dictionary) -> int:
	return int(entry.get("quality", 0)) + int(entry.get("upgrade", 0))


static func display_name(entry: Dictionary) -> String:
	var name := String(WEAPONS[entry.id].name)
	var quality := int(entry.get("quality", 0))
	if quality > 0:
		name = QUALITIES[quality] + "·" + name
	if entry.get("upgrade", 0) > 0:
		name += " +%d" % entry.upgrade
	if entry.has("owner"):
		name += "（%s专属）" % entry.get("ownerName", entry.owner)
	return name


static func power_bonus(unit: Dictionary) -> int:
	var slot := current_slot(unit)
	return bonus(unit.weaponBag[slot]) if slot >= 0 else 0


## 每个格子是一件独立武器。旧档只有基础武器和装备槽，首次载入时迁移一次。
static func add_weapon(unit: Dictionary, id: StringName, uses := -1, quality := 0) -> void:
	if not unit.has(&"weaponBag"):
		unit.weaponBag = []
	var maximum := int(WEAPONS[id].uses)
	var entry := {id = id, uses = maximum if uses < 0 else mini(uses, maximum)}
	if quality > 0:
		entry.quality = quality
	if quality == 2:
		entry.owner = String(unit.id)
		entry.ownerName = String(unit.name)
	unit.weaponBag.append(entry)


static func normalize_bag(unit: Dictionary) -> String:
	var base: Dictionary = unit.get(&"weapon", {})
	var equipped := EquipmentData.equipped_weapon_id(unit)
	if not unit.has(&"weaponBag"):
		unit.weaponBag = []
		if WEAPONS.has(base.get(&"id")):
			add_weapon(unit, base.id, int(base.get(&"uses", -1)))
		if equipped != &"" and equipped != base.get(&"id"):
			add_weapon(unit, equipped)
	if unit.weaponBag is not Array:
		return "武器背包必须是数组"
	var entries: Array = []
	for entry in unit.weaponBag:
		if entry is not Dictionary or entry.get("id") is not String and entry.get("id") is not StringName:
			return "武器背包条目无效"
		var id := StringName(entry.id)
		if not WEAPONS.has(id):
			return "未知武器 " + String(id)
		var uses: Variant = entry.get("uses", WEAPONS[id].uses)
		if not (uses is int or uses is float) or uses != int(uses) or uses < 0 or uses > WEAPONS[id].uses:
			return "武器耐久无效 " + String(id)
		var normalized := {id = id, uses = int(uses)}
		for key in ["quality", "upgrade"]:
			var value: Variant = entry.get(key, 0)
			var maximum := MAX_UPGRADE if key == "upgrade" else QUALITIES.size() - 1
			if not (value is int or value is float) or value != int(value) or value < 0 or value > maximum:
				return "武器品质或强化等级无效"
			if value > 0:
				normalized[key] = int(value)
		if entry.has("owner") or normalized.get("quality", 0) == 2:
			if entry.get("owner") is not String or entry.owner.is_empty():
				return "专属武器缺少归属单位"
			normalized.owner = entry.owner
			normalized.ownerName = str(entry.get("ownerName", entry.owner))
		entries.append(normalized)
	if unit.has("classMastery"):
		if unit.classMastery is not Dictionary:
			return "职业熟练度格式无效"
		var progress := {}
		for job in unit.classMastery:
			var points: Variant = unit.classMastery[job]
			if not (job is String or job is StringName) or not ProfessionData.has_profession(StringName(job)) or not (points is int or points is float) or points != int(points) or points < 0 or points > MAX_MASTERY:
				return "职业熟练度无效"
			progress[StringName(job)] = int(points)
		unit.classMastery = progress
	unit.weaponBag = entries
	unit.erase(&"weaponSlot")
	return ""


static func current_slot(unit: Dictionary) -> int:
	var bag: Array = unit.get(&"weaponBag", [])
	if unit.has(&"weaponSlot"):
		var slot := int(unit.weaponSlot)
		return slot if slot >= 0 and slot < bag.size() and owner_matches(unit, bag[slot]) else -1
	var id := EquipmentData.equipped_weapon_id(unit)
	if id == &"":
		id = unit.get(&"weapon", {}).get(&"id", &"")
	var first := -1
	for i in bag.size():
		if bag[i].id == id and owner_matches(unit, bag[i]):
			if bag[i].uses > 0:
				return i
			if first < 0:
				first = i
	return first


static func remaining(unit: Dictionary) -> int:
	if not unit.has(&"weaponBag"):
		return int(unit.get(&"weapon", {}).get(&"uses", 2147483647))
	var slot := current_slot(unit)
	return int(unit.weaponBag[slot].uses) if slot >= 0 and slot < unit.weaponBag.size() else 0


static func spend(unit: Dictionary) -> void:
	if not unit.has(&"weaponBag"):
		if not unit.get(&"weapon", {}).has(&"uses"):
			return
		normalize_bag(unit)
	var slot := current_slot(unit)
	if slot >= 0 and slot < unit.weaponBag.size():
		var entry: Dictionary = unit.weaponBag[slot]
		if entry.uses <= 0:
			return
		entry.uses -= 1
		if unit.has(&"classId"):
			if not unit.has(&"classMastery"):
				unit.classMastery = {}
			unit.classMastery[unit.classId] = mini(MAX_MASTERY, mastery(unit) + 1)


const PRICES := {&"ironSword": 120, &"steelSword": 200, &"ironLance": 140, &"ironAxe": 140,
	&"ironBow": 150, &"fire": 160, &"heal": 120}


static func can_wield(unit: Dictionary, id: StringName) -> bool:
	return id == unit.get(&"weapon", {}).get(&"id") or EquipmentData.can_equip(unit, id).ok


static func repair_price(entry: Dictionary) -> int:
	var maximum := int(WEAPONS[entry.id].uses)
	return ceili(0.5 * PRICES[entry.id] * (maximum - int(entry.uses)) / maximum)


static func emergency_replacement(unit: Dictionary, id: StringName, gold: int) -> bool:
	if id != unit.get(&"weapon", {}).get(&"id") or not stock(unit, id).depleted:
		return false
	for entry in unit.weaponBag:
		if owner_matches(unit, entry) and can_wield(unit, entry.id) and (entry.uses > 0 or repair_price(entry) <= gold):
			return false
	return true


## 战前整备按武器种类汇总，只有该种类全部损坏时才允许补领一件。
static func stock(unit: Dictionary, id: StringName) -> Dictionary:
	var copies: Array = []
	var intact := false
	for entry in unit.get(&"weaponBag", []):
		if entry.id == id and owner_matches(unit, entry):
			copies.append(entry)
			intact = intact or entry.uses > 0
	return {copies = copies, depleted = not copies.is_empty() and not intact}


## 交换转出最后一件同款武器时，不能继续享受对应装备加成。
static func clear_missing_equipment(unit: Dictionary) -> void:
	var id := EquipmentData.equipped_weapon_id(unit)
	if id != &"" and stock(unit, id).copies.is_empty():
		EquipmentData.unequip(unit, &"staff" if WEAPONS[id].type == &"staff" else &"weapon")


static func instance_summary(entry: Dictionary) -> String:
	var label: String = QUALITIES[int(entry.get("quality", 0))]
	if entry.get("upgrade", 0) > 0:
		label += "+%d" % entry.upgrade
	return label + " " + durability_text(entry)


static func durability_text(entry: Dictionary) -> String:
	return "%d/%d%s" % [entry.uses, WEAPONS[entry.id].uses, " 已损坏" if entry.uses == 0 else ""]


## 武器表只读，返回实例剩余耐久，不改模板。
static func unit_weapon(unit: Dictionary) -> Dictionary:
	var equipped := EquipmentData.equipped_weapon_id(unit)
	var weapon: Dictionary = WEAPONS.get(equipped, unit.get(&"weapon", {}))
	if not unit.has(&"weaponBag") or weapon.is_empty():
		return weapon
	var slot := current_slot(unit)
	if slot >= 0 and slot < unit.weaponBag.size():
		var entry: Dictionary = unit.weaponBag[slot]
		if entry.id != weapon.id:
			weapon = WEAPONS[entry.id]
		if bonus(entry) == 0 and rank_for(unit) == 0 and not entry.has("owner") and entry.uses == weapon.uses:
			return weapon
		weapon = weapon.duplicate()
		weapon.name = display_name(entry)
		weapon.might += bonus(entry)
		weapon.hit += rank_for(unit) * 3
		weapon.uses = entry.uses
		return weapon
	weapon = weapon.duplicate()
	weapon.uses = remaining(unit)
	return weapon


## 适配某职业武器类型的所有武器（编辑器武器下拉用）。
## 对应 Phaser UnitFactory.weaponsForClass，返回 [{ id, name }]。
static func weapons_for_class(class_id: StringName) -> Array:
	var prof := ProfessionData.get_profession(class_id)
	if prof.is_empty():
		return []
	var wtype: StringName = prof[&"weaponType"]
	var out: Array = []
	for wid in WEAPONS.keys():
		var w: Dictionary = WEAPONS[wid]
		if w[&"type"] == wtype:
			out.append({ id = w[&"id"], name = String(w[&"name"]) })
	return out


## 武器三角修正：返回 { damage, hit }
static func triangle_modifier(attacker_type: StringName, defender_type: StringName) -> Dictionary:
	var a: Dictionary = WEAPON_TRIANGLE.get(attacker_type, {})
	if a.is_empty():
		return { &"damage": 0, &"hit": 0 }
	if (a[&"strong_vs"] as Array).has(defender_type):
		return (TRIANGLE_MODIFIER[&"advantage"] as Dictionary).duplicate()
	if (a[&"weak_vs"] as Array).has(defender_type):
		return (TRIANGLE_MODIFIER[&"disadvantage"] as Dictionary).duplicate()
	return { &"damage": 0, &"hit": 0 }


# ---------- 经验公式 ----------
static func exp_for_kill(enemy_level: int) -> int:
	return 30 + enemy_level * 3

static func exp_for_hit(enemy_level: int, attacker_level: int) -> int:
	return max(1, 10 + (enemy_level - attacker_level))

static func exp_to_next(level: int) -> int:
	return 50 + level * 30


## 按职业 weaponType 选默认武器 id（chapter1/UnitFactory 共用）
static var DEFAULT_WEAPON_BY_TYPE: Dictionary = {
	&"sword": &"ironSword",
	&"lance": &"ironLance",
	&"axe":   &"ironAxe",
	&"bow":   &"ironBow",
	&"anima": &"fire",
	&"dark":  &"fire",
	&"staff": &"heal",
}

static func default_weapon_for_type(type_: StringName) -> StringName:
	return WeaponData.DEFAULT_WEAPON_BY_TYPE.get(type_, &"ironSword")
