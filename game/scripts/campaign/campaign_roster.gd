## campaign_roster.gd — 冒险队伍纯逻辑（初始构建 / 出征部署 / 胜利导入）
##
## 全部为静态纯函数：输入输出显式传递，不读全局状态；deploy 会消费 inventory
## （就地扣减出征物品），其余函数不修改入参（import_victory 对终局 chapter 只读）。
##
## Hub 归一化约定（_normalize_hub_unit）：满 HP/MP、清除 isDead/hasMoved/hasActed、
## buffs 与技能冷却清空 —— 队伍在 Hub 永远是"满状态待命"。

class_name CampaignRoster
extends RefCounted

const Loader := preload("res://scripts/core/battlefield_loader.gd")
const Buildings := preload("res://scripts/core/building_layout.gd")
const ItemDataScript := preload("res://scripts/core/items.gd")
const CampaignConfigScript := preload("res://scripts/campaign/campaign_config.gd")
const TerrainDataScript := preload("res://scripts/core/terrain.gd")
const ProfessionDataScript := preload("res://scripts/core/professions.gd")
const EquipmentDataScript := preload("res://scripts/core/equipment.gd")


## 从首关战场确定性重建初始队伍。
## 返回 {ok, roster, templates, inventory} 或 {ok:false, error}。
## - roster：单位 id 重编为 r_0..r_n（稳定跨存档），items 清空（物品汇总进公共库存）。
## - templates：按 roster 序的携带方案 [[{id:StringName, count:int}], ...]。
## - inventory：初始物品实例（uses 沿用战场单位自带值）。
static func build_initial(first_level_id: String, preset := "") -> Dictionary:
	var level: Dictionary = CampaignConfigScript.get_level(first_level_id)
	if level.is_empty():
		return {"ok": false, "error": "未知关卡：%s" % first_level_id}
	var probe: Dictionary = CampaignConfigScript.load_level_source(str(level.source))
	if not probe.get("ok", false):
		return {"ok": false, "error": "战场装载失败：%s" % str(probe.get("error", ""))}
	var selected := Loader.select_formation(probe.chapter, preset)
	if not selected.ok:
		return selected
	return build_initial_from_chapter(selected.chapter)


## 编辑器测试直接使用未保存的地图快照。
static func build_initial_from_chapter(chapter: Dictionary) -> Dictionary:
	var source_units: Array = chapter.get("playerUnits", [])
	if source_units.is_empty() and chapter.get("initialRoster", []).is_empty():
		return {"ok": false, "error": "首关没有玩家单位，无法构建队伍"}
	var initial := Loader.initial_units(chapter)
	if not initial.ok:
		return initial
	source_units = initial.units
	var roster: Array = []
	var templates: Array = []
	var inventory: Array = []
	for i in source_units.size():
		var src: Dictionary = source_units[i]
		var unit: Dictionary = src.duplicate(true)
		# 战场防护由本关出场位提供，不带入下一关。
		unit.erase("resistances")
		unit.erase("immunities")
		unit["id"] = StringName("r_%d" % i)
		for entry in unit.get("weaponBag", []):
			if entry.get("owner", "") == String(src.id):
				entry.owner = String(unit.id)
		var tmpl: Array = []
		for raw_item: Variant in src.get("items", []):
			if raw_item is not Dictionary:
				continue
			var iid := StringName(String(raw_item.get("id", "")))
			if iid == &"" or ItemDataScript.get_item(iid).get("id", &"") != iid:
				continue
			var entry: Dictionary = {}
			for existing in tmpl:
				if StringName(existing.id) == iid:
					entry = existing
					break
			if entry.is_empty():
				entry = {"id": iid, "count": 0}
				tmpl.append(entry)
			entry["count"] = int(entry.count) + 1
			inventory.append({"id": iid, "uses": int(raw_item.get("uses", 0))})
		unit["items"] = []
		# 新档成长分化：只写职业成长表（不重新 apply_profession，避免重置单位已带
		# stats/武器/技能）；职业未知（手搓夹具缺 classId）时保留单位原 growths。
		var prof_id := StringName(String(unit.get("classId", unit.get("class", ""))))
		if prof_id != &"" and ProfessionDataScript.has_profession(prof_id):
			unit["growths"] = ProfessionDataScript.growths_for(ProfessionDataScript.get_profession(prof_id))
		_normalize_hub_unit(unit)
		roster.append(unit)
		templates.append(tmpl)
	return {
		"ok": true,
		"error": "",
		"roster": roster,
		"templates": templates,
		"inventory": inventory,
	}


## 有上限的地图先按角色身份匹配剧情单位。缺席的剧情角色作为临时友军，
## 用 -1 表示，不消耗档内携带方案。旧地图继续按队伍原顺序填槽。
static func deployment_order(chapter: Dictionary, roster: Array) -> Array[int]:
	var order: Array[int] = []
	if chapter.has("deploymentLimit"):
		for slot: Dictionary in chapter.playerUnits:
			var found := -1
			for i in roster.size():
				if i in order:
					continue
				var member: Dictionary = roster[i]
				var key := "name"
				for field in ["characterId", "assetId"]:
					if not str(slot.get(field, "")).is_empty():
						key = field
						break
				if str(slot.get(key, "")) == str(member.get(key, "")):
					found = i
					break
			order.append(found)
	for i in roster.size():
		if order.size() >= int(chapter.get("deploymentLimit", roster.size())):
			break
		if i not in order:
			order.append(i)
	return order


static func deploy(chapter: Dictionary, roster: Array, inventory: Array, templates: Array, preset := "") -> Dictionary:
	var selected := Loader.select_formation(chapter, preset)
	if not selected.ok:
		return selected
	chapter = selected.chapter
	var slots: Array = chapter.get("playerUnits", [])
	if slots.is_empty() and not chapter.has("deploymentLimit"):
		return {"ok": false, "error": "战场没有玩家槽位"}
	if roster.is_empty():
		return {"ok": false, "error": "档内队伍为空"}
	var out_chapter: Dictionary = chapter.duplicate(true)
	var map: Array = chapter.get("map", [])
	var width := int(chapter.get("width", 0))
	var height := int(chapter.get("height", 0))
	if map.is_empty() or width <= 0 or height <= 0:
		return {"ok": false, "error": "战场缺少地图数据，无法全员部署"}
	var deployed: Array = []
	var extra_ids: Array = []
	var occupied := Buildings.occupancy(chapter.get("buildings", []), chapter.get("user_assets", {}))
	for wave: Dictionary in chapter.get("reinforcements", []):
		for enemy: Dictionary in wave.units:
			occupied[Buildings.cell_key(enemy.position.x, enemy.position.y)] = true
	for raw_enemy: Variant in chapter.get("enemyUnits", []):
		if raw_enemy is Dictionary and not bool(raw_enemy.get("isDead", false)):
			var pos: Variant = raw_enemy.get("position")
			if pos is Vector2i:
				occupied["%d,%d" % [pos.x, pos.y]] = true
	var anchors := slots
	if anchors.is_empty():
		anchors = [{"position": Vector2i(1, height >> 1)}]
	var order := deployment_order(chapter, roster)
	var sit_out: Array = []
	for i in roster.size():
		if i not in order:
			sit_out.append(str(roster[i].id))
	for i in order.size():
		var index := order[i]
		var unit: Dictionary = (roster[index] if index >= 0 else slots[i]).duplicate(true)
		if index < 0:
			unit["storyGuest"] = true
		_normalize_hub_unit(unit)
		unit["items"] = []
		if i < slots.size():
			var slot: Dictionary = slots[i]
			for field in ["resistances", "immunities"]:
				if slot.has(field):
					unit[field] = slot[field].duplicate()
			unit["position"] = slot.get("position", Vector2i.ZERO)
			occupied["%d,%d" % [unit.position.x, unit.position.y]] = true
		else:
			var cell := _find_free_cell(unit, map, width, height, occupied, anchors)
			if cell == Vector2i(-1, -1):
				return {
					"ok": false,
					"error": "战场空格不足，无法全员部署：%s（%s）没有可站立格" % [String(unit.get("name", "?")), String(unit.get("id", "?"))],
				}
			unit["position"] = cell
			occupied["%d,%d" % [cell.x, cell.y]] = true
			extra_ids.append(String(unit.get("id", "")))
		deployed.append(unit)
	# 补给发放
	for i in deployed.size():
		var index := order[i]
		var tmpl: Array = templates[index] if index >= 0 and index < templates.size() else []
		for entry: Variant in tmpl:
			if entry is not Dictionary:
				continue
			var iid := StringName(String(entry.get("id", "")))
			var need := int(entry.get("count", 0))
			for c in need:
				var found := _take_inventory_instance(inventory, iid)
				if found.is_empty():
					break
				deployed[i]["items"].append(found)
	out_chapter["playerUnits"] = deployed
	return {
		"ok": true,
		"error": "",
		"chapter": out_chapter,
		"deployed_count": deployed.size(),
		"extra_ids": extra_ids,
		"sit_out_ids": sit_out,
	}


## 为补位单位找空格：可行走（cost < 99）+ 非敌占 + 不与已部署重叠；
## 候选按（与最近声明槽位的曼哈顿距离, y, x）确定性排序取首个。
static func _find_free_cell(unit: Dictionary, map: Array, width: int, height: int, occupied: Dictionary, anchor_slots: Array) -> Vector2i:
	var move_type := StringName(String(unit.get("moveType", "foot")))
	var best := Vector2i(-1, -1)
	var distance := 1 << 30
	for y in mini(height, map.size()):
		var row: Array = map[y]
		for x in mini(width, row.size()):
			if occupied.has(Buildings.cell_key(x, y)) or TerrainDataScript.cost(row[x], move_type) >= 99:
				continue
			var d := _min_anchor_dist({"x": x, "y": y}, anchor_slots)
			if d < distance:
				distance = d
				best = Vector2i(x, y)
	return best


static func _min_anchor_dist(cell: Dictionary, slots: Array) -> int:
	if slots.is_empty():
		return 0
	var best := 1 << 30
	for raw: Variant in slots:
		if raw is not Dictionary:
			continue
		var pos: Variant = raw.get("position")
		if pos is Vector2i:
			best = mini(best, absi(int(cell.x) - pos.x) + absi(int(cell.y) - pos.y))
	return best


## 胜利导入：按单位 id 匹配，把终局战场的成长（level/exp/stats/growths/weapon/skills）
## 吸收进档内队伍，全员 Hub 归一化（复活/满血蓝/清临时态），并回收剩余物品
## （uses>0 的实例，夹到物品最大充）。
## 终局 chapter 只读，绝不修改（battle 演出层还要用）。
## 返回 {ok, roster_new, recovered, matched} 或 {ok:false, error}。
static func import_victory(final_chapter: Dictionary, roster: Array, permanent_losses := false) -> Dictionary:
	var units: Variant = final_chapter.get("playerUnits", [])
	if units is not Array or units.is_empty():
		return {"ok": false, "error": "终局战场缺少我方单位数据"}
	var by_id := {}
	for raw: Variant in units:
		if raw is Dictionary:
			var uid := String(raw.get("id", ""))
			if uid != "" and not by_id.has(uid):
				by_id[uid] = raw
	var out: Array = []
	var recovered: Array = []
	var matched := 0
	for src: Variant in roster:
		if src is not Dictionary:
			return {"ok": false, "error": "档内队伍单位不是对象"}
		var unit: Dictionary = src.duplicate(true)
		var final_unit: Variant = by_id.get(String(src.get("id", "")), null)
		if final_unit is Dictionary:
			matched += 1
			_absorb_final(unit, final_unit)
			for raw_item: Variant in final_unit.get("items", []):
				if raw_item is not Dictionary:
					continue
				var iid := StringName(String(raw_item.get("id", "")))
				if iid == &"" or ItemDataScript.get_item(iid).get("id", &"") != iid:
					continue
				var uses := int(raw_item.get("uses", 0))
				var max_uses := int(ItemDataScript.get_item(iid).get("uses", 0))
				uses = clampi(uses, 0, maxi(1, max_uses))
				if uses > 0:
					recovered.append({"id": iid, "uses": uses})
		if permanent_losses and final_unit is Dictionary and bool(final_unit.get("isDead", false)):
			continue
		_normalize_hub_unit(unit)
		unit["items"] = []
		out.append(unit)
	if matched == 0 and not units.all(func(u): return u is Dictionary and u.get("storyGuest", false)):
		return {"ok": false, "error": "终局战场与档内队伍没有匹配单位（id 不一致）"}
	return {
		"ok": true,
		"error": "",
		"roster_new": out,
		"recovered": recovered,
		"matched": matched,
	}


## 把终局单位的成长吸收进档内单位（副本）。只吸收成长性字段；位置/临时态不吸收。
static func _absorb_final(unit: Dictionary, final_unit: Dictionary) -> void:
	unit["level"] = maxi(1, int(final_unit.get("level", unit.get("level", 1))))
	unit["exp"] = maxi(0, int(final_unit.get("exp", unit.get("exp", 0))))
	var src_stats: Dictionary = unit.get("stats", {})
	var final_stats: Variant = final_unit.get("stats")
	if final_stats is Dictionary:
		for key in src_stats:
			var k := String(key)
			if final_stats.has(k):
				src_stats[k] = int(final_stats[k])
		unit["stats"] = src_stats
	var src_growths: Dictionary = unit.get("growths", {})
	var final_growths: Variant = final_unit.get("growths")
	if final_growths is Dictionary:
		for key in src_growths:
			var k := String(key)
			if final_growths.has(k):
				src_growths[k] = int(final_growths[k])
		unit["growths"] = src_growths
	var final_weapon: Variant = final_unit.get("weapon")
	if final_weapon is Dictionary and not (final_weapon as Dictionary).is_empty():
		unit["weapon"] = (final_weapon as Dictionary).duplicate(true)
	if final_unit.has("weaponBag"):
		unit["weaponBag"] = final_unit.weaponBag.duplicate(true)
		WeaponData.clear_missing_equipment(unit)
	if final_unit.has("classMastery"):
		unit.classMastery = final_unit.classMastery.duplicate()
	var final_skills: Variant = final_unit.get("skills")
	if final_skills is Array:
		var skills_out: Array = []
		for sid: Variant in final_skills:
			skills_out.append(StringName(String(sid)))
		unit["skills"] = skills_out
	# 装备槽不吸收：营地档是装备的唯一权威（战内不发生装卸），import_victory
	# 保留 camp 档槽位、不从 battle snapshot 回写；成长照常吸收。


## Hub 归一化（对传入单位原地生效，调用方负责传副本）：
## 满 HP/MP（容量=base+装备）、复活、清行动标记/增益/技能冷却。
static func _normalize_hub_unit(unit: Dictionary) -> void:
	var stats: Dictionary = unit.get("stats", {})
	unit["hp"] = EquipmentDataScript.capacity_hp(unit) if int(stats.get("hp", 0)) > 0 else int(unit.get("hp", 1))
	unit["mp"] = EquipmentDataScript.capacity_mp(unit) if int(stats.get("mp", 0)) > 0 else int(unit.get("mp", 0))
	unit["isDead"] = false
	unit["hasMoved"] = false
	unit["hasActed"] = false
	unit["buffs"] = []
	unit["skillCooldowns"] = {}


## 从库存取走第一个匹配 id 的实例（就地删除）；无货返回 {}。
static func _take_inventory_instance(inventory: Array, iid: StringName) -> Dictionary:
	for i in inventory.size():
		var raw: Variant = inventory[i]
		if raw is Dictionary and StringName(String(raw.get("id", ""))) == iid:
			var inst: Dictionary = raw
			inventory.remove_at(i)
			return {"id": iid, "uses": int(inst.get("uses", 0))}
	return {}
