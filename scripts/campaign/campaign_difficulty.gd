## 冒险难度。原型的评分轴仅用于展示，正式规则以预设及玩家覆盖项为准。
class_name CampaignDifficulty
extends RefCounted

const PATH := "res://data/campaign_difficulties.json"
const RULES := {"permadeath": "阵亡规则", "enemyLevel": "敌军成长", "undo": "悔棋限制"}
const ENEMY_LEVEL := [-3, 0, 2, 4, 6]
const UNDO_LIMITS := [-1, 3, 1, 0]

static var _data: Dictionary


static func catalog() -> Dictionary:
	if _data.is_empty():
		_data = JSON.parse_string(FileAccess.get_file_as_string(PATH))
	return _data


static func preset(id: String) -> Dictionary:
	for entry: Dictionary in catalog()["presets"]:
		if str(entry["id"]) == id:
			return entry
	return {}


static func validate_overrides(id: String, raw: Variant) -> bool:
	if raw is not Dictionary:
		return false
	if raw.is_empty():
		return true
	if preset(id).is_empty():
		return false
	var options: Dictionary = catalog()["options"]
	for key: Variant in raw:
		if not options.has(key):
			return false
		var index: Variant = raw[key]
		if not (index is int or index is float) or not is_finite(float(index)):
			return false
		if index != int(index) or int(index) < 0 or int(index) >= (options[key] as Array).size():
			return false
	return true


static func effective_rules(entry: Dictionary, overrides: Dictionary) -> Dictionary:
	var rules: Dictionary = entry.get("rules", {}).duplicate()
	rules.merge(overrides, true)
	return rules


static func apply_chapter(chapter: Dictionary, preset_id: String, overrides: Dictionary) -> void:
	var entry := preset(preset_id)
	if entry.is_empty() or chapter.is_empty():
		return
	var rules := effective_rules(entry, overrides)
	chapter["undo_limit"] = UNDO_LIMITS[int(rules["undo"])]
	chapter["tactical_enemy_positioning"] = bool(entry["tactical"])
	var level_delta: int = ENEMY_LEVEL[int(rules["enemyLevel"])]
	for unit: Dictionary in chapter.get("enemyUnits", []):
		_adjust_level(unit, level_delta)
	for wave: Dictionary in chapter.get("reinforcements", []):
		wave["turn"] = maxi(1, int(wave["turn"]) - int(entry.get("reinforcement_advance", 0)))
		for unit: Dictionary in wave.get("units", []):
			_adjust_level(unit, level_delta)
	var turn_limit := int(entry.get("turn_limit", 0))
	if turn_limit > 0:
		var victory: Dictionary = chapter.get("victory", {&"type": &"rout"})
		victory[&"turn_limit"] = maxi(turn_limit, int(victory.get(&"turns", 0)))
		chapter["victory"] = victory


static func _adjust_level(unit: Dictionary, delta: int) -> void:
	if delta == 0:
		return
	var old_level := int(unit["level"])
	var level := maxi(1, old_level + delta)
	var stats: Dictionary = unit["stats"]
	# 按职业成长率的累计期望调整属性，使用固定取整，不引入额外随机流。
	for key: StringName in unit["growths"]:
		var rate := float(unit["growths"][key]) / 100.0
		var gain := floori((level - 1) * rate) - floori((old_level - 1) * rate)
		var minimum := 1 if key == &"hp" else 0
		stats[key] = maxi(minimum, int(stats.get(key, 0)) + gain)
	unit["level"] = level
	unit["hp"] = stats[&"hp"]
	unit["mp"] = stats[&"mp"]


static func permanent_losses(preset_id: String, overrides: Dictionary) -> bool:
	var rules := effective_rules(preset(preset_id), overrides)
	return int(rules.get("permadeath", 0)) >= 2


static func initial_inventory(inventory: Array, preset_id: String) -> Array:
	var supply := int(preset(preset_id).get("supply", 100))
	var counts := {}
	var result: Array = []
	for item: Dictionary in inventory:
		var id := StringName(item["id"])
		var occurrence := int(counts.get(id, 0)) + 1
		counts[id] = occurrence
		var copies := _scaled_count(occurrence, supply) - _scaled_count(occurrence - 1, supply)
		for i in copies:
			result.append(item.duplicate())
	return result


static func adjust_rewards(rewards: Dictionary, preset_id: String) -> Dictionary:
	var supply := int(preset(preset_id).get("supply", 100))
	if supply == 100:
		return rewards
	var result := rewards.duplicate(true)
	result["gold"] = _scaled_count(int(result["gold"]), supply)
	result["loot_rolls"] = _scaled_count(int(result.get("loot_rolls", 0)), supply)
	for item: Dictionary in result["items"]:
		item["count"] = _scaled_count(int(item["count"]), supply)
	result["items"] = (result["items"] as Array).filter(func(item: Dictionary) -> bool: return int(item["count"]) > 0)
	return result


static func _scaled_count(count: int, percent: int) -> int:
	return roundi(count * percent / 100.0)
