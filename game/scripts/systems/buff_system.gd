## systems/buff_system.gd — buff/属性修正工具（全静态）
##
## 从 SkillSystem 抽出来的低层模块，打破 CombatSystem ↔ SkillSystem 的循环依赖：
##   CombatSystem 取属性时要算 buff → 依赖 SkillSystem；
##   SkillSystem 又是上层 → 形成 class_name 编译期循环。
## 解法：把 effective_stat / apply_buff / tick_buffs / cleanse 放到这里（不依赖任何战斗类），
##   CombatSystem 和 SkillSystem 都只单向依赖 BuffSystem。
##
## 依赖：仅 core 数据目录（EquipmentData，读 data/equipment.json 的装备加成）。
## HP/MP 容量不走这里：EquipmentData.capacity_hp/capacity_mp = base+装备（不含 buff）。
##
## buff 数据结构（挂在 unit.buffs）：{ stat:StringName, value:int, turns:int, label:String }

class_name BuffSystem
extends RefCounted


const CONDITIONS := {"burn": "灼烧", "poison": "中毒", "regen": "再生", "freeze": "冻结", "stun": "眩晕", "silence": "沉默"}


const ELEMENTS := ["physical", "fire", "ice", "lightning", "wind", "holy", "dark"]


static func valid_defenses(resistances: Variant, immunities: Variant) -> bool:
	if resistances is not Dictionary or immunities is not Array:
		return false
	for element in resistances:
		var percent: Variant = resistances[element]
		if element not in ELEMENTS or typeof(percent) not in [TYPE_INT, TYPE_FLOAT] or not is_finite(percent) or percent != floor(percent) or percent < 0 or percent > 100:
			return false
	var seen := {}
	for kind in immunities:
		if not CONDITIONS.has(kind) or kind == "regen" or seen.has(kind):
			return false
		seen[kind] = true
	return true


static func silenced(unit: Dictionary) -> bool:
	for buff in unit.get("buffs", []):
		if buff.get("stat") == "silence" and buff.get("turns", 0) > 0:
			return true
	return false


## 同阵营阶段开始时合并生命变化。标记本阶段生效的状态，避免刚施放就扣回合。
static func start_conditions(unit: Dictionary) -> int:
	var delta := 0
	for buff in unit.get("buffs", []):
		if not CONDITIONS.has(buff.get("stat")):
			continue
		buff.active = true
		match String(buff.stat):
			"burn", "poison", "regen":
				delta += int(buff.value)
			"freeze", "stun":
				unit.hasActed = true
				unit.hasMoved = true
	if delta == 0:
		return 0
	var before := int(unit.hp)
	unit.hp = clampi(before + delta, 0, maxi(before, EquipmentData.capacity_hp(unit)))
	unit.isDead = unit.hp == 0
	return int(unit.hp) - before


static func end_conditions(unit: Dictionary) -> void:
	var buffs: Array = unit.get("buffs", [])
	for i in range(buffs.size() - 1, -1, -1):
		var buff: Dictionary = buffs[i]
		if CONDITIONS.has(buff.get("stat")) and buff.erase("active"):
			buff.turns = int(buff.turns) - 1
			if buff.turns <= 0:
				buffs.remove_at(i)


## 取单位某项属性的「实际值」= 基础 stats + 装备加成 + 所有 buff 累计。
## HP/MP 容量语义独立（base+装备，不含 buff），见 EquipmentData.capacity_hp/mp。
static func effective_stat(unit: Dictionary, stat: StringName) -> int:
	var base: int = int(unit[&"stats"].get(stat, 0))
	var total: int = base + EquipmentData.stat_bonus(unit, stat)
	for b in unit.get(&"buffs", []):
		if b.get(&"stat", &"") == stat:
			total += int(b.get(&"value", 0))
	return total


## 给单位挂一个 buff/debuff（同属性同 label 刷新时长并覆盖值）。
static func apply_buff(unit: Dictionary, stat: StringName, value: int, turns: int, label: String = "", stacks: int = 1) -> void:
	var buffs: Array = unit.get(&"buffs", [])
	for b in buffs:
		if b.get(&"stat", &"") == stat and b.get(&"label", &"") == label:
			b[&"value"] = value
			if stacks > 1:
				b.stacks = stacks
			else:
				b.erase("stacks")
			b.erase("active")
			b[&"turns"] = turns
			return
	var buff := { stat = stat, value = value, turns = turns, label = label }
	if stacks > 1:
		buff.stacks = stacks
	buffs.append(buff)
	unit[&"buffs"] = buffs


## 每回合开始对所有单位的 buff 倒计时，turns<=0 的移除。
static func tick_buffs(units: Array) -> void:
	for u in units:
		if u.get(&"isDead", false):
			continue
		var buffs: Array = u.get(&"buffs", [])
		var remain: Array = []
		for b in buffs:
			if CONDITIONS.has(b.get("stat")):
				remain.append(b)
				continue
			b[&"turns"] = int(b.get(&"turns", 0)) - 1
			if int(b[&"turns"]) > 0:
				remain.append(b)
		u[&"buffs"] = remain


## 清除单位所有 debuff（value<0），返回移除数。
static func cleanse_debuffs(unit: Dictionary) -> int:
	var buffs: Array = unit.get(&"buffs", [])
	var remain: Array = []
	var removed := 0
	for b in buffs:
		if int(b.get(&"value", 0)) < 0:
			removed += 1
		else:
			remain.append(b)
	unit[&"buffs"] = remain
	return removed
