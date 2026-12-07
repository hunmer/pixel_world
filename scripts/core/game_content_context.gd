## game_content_context.gd — 项目内容上下文编排器（P4 计划 §6.3/§6.4）。
##
## 把一份声明式「项目内容快照」原子地注入六张规则/视觉表
## （professions → skills → items → equipment → shop → characters），
## 内置 res://data/*.json 永远是缺省上下文；注入前整体校验（含跨表引用），
## 任一表失败即全部回滚到注入前的状态，绝不留半套项目数据。
class_name GameContentContext
extends RefCounted

## 快照 schema（与内置 JSON 同构，缺表 = 用内置）：
## {
##   "professions": <data/professions.json 同 schema>,
##   "skills":      <data/skills.json 同 schema>,
##   "items":       <data/items.json 同 schema>,
##   "equipment":   <data/equipment.json 同 schema>,
##   "shop":        <data/shop.json 同 schema>,
##   "characters": { "registry": <character_art_registry.json 同 schema>,
##                   "pack_dir": <图集目录，file 字段相对它解析> }
## }
## weapon_id / iconId / 图集几何（manifest rows）等客户端静态能力不注入。

const TABLE_ORDER := ["professions", "skills", "items", "equipment", "shop", "characters"]

static var _active := false
static var _context_id := ""
static var _last_snapshot: Dictionary = {}
static var _activate_count := 0


## 纯校验零副作用：整体校验快照（单表结构 + 跨表引用闭环），
## 返回 { ok: bool, errors: Array[String], snapshot: Dictionary(深拷贝，失败时为空) }。
static func prepare(snapshot: Dictionary) -> Dictionary:
	var snap := snapshot.duplicate(true)
	var errors := _validate_all(snap)
	if not errors.is_empty():
		return { ok = false, errors = errors, snapshot = {} }
	return { ok = true, errors = [], snapshot = snap }


## 激活一份快照：先整体重校验（防 prepare 后世界已变），再按依赖序注入。
## 语义是「完整切换」：快照未提及的表一律回内置（沿用上一项目是错误语义）。
## 任一步失败 → 清空全部注入表并回滚到激活前的上下文（上一项目或内置）。
## 返回 { ok: bool, errors: Array[String], rolled_back: bool }。
static func activate(snapshot: Dictionary, context_id: String = "") -> Dictionary:
	var prep := prepare(snapshot)
	if not bool(prep["ok"]):
		# 校验失败：世界未被触碰，无需回滚。
		return { ok = false, errors = prep["errors"], rolled_back = false }
	var snap: Dictionary = prep["snapshot"]
	var prev_active := _active
	var prev_id := _context_id
	var prev_snap := _last_snapshot.duplicate(true)
	_clear_all()
	var apply_errors := _apply(snap, context_id)
	if not apply_errors.is_empty():
		# 失败路径：清空全部，再回滚。回滚重注入曾经通过校验的快照，理论必然成功。
		_clear_all()
		if prev_active and not prev_snap.is_empty():
			var redo := _apply(prev_snap, prev_id)
			if not redo.is_empty():
				apply_errors.append("回滚失败（残留内置上下文）：%s" % ", ".join(PackedStringArray(redo)))
		return { ok = false, errors = apply_errors, rolled_back = true }
	_active = true
	_context_id = context_id
	_last_snapshot = snap.duplicate(true)
	_activate_count += 1
	return { ok = true, errors = [], rolled_back = false }


## 在同步校验中切换规则，按需保留成功切换。
static func with_snapshot(snapshot: Dictionary, context_id: String, validate: Callable, keep_on_success := false) -> Dictionary:
	var previous_active := _active
	var previous_id := _context_id
	var previous_snapshot := _last_snapshot.duplicate(true)
	var switched := activate(snapshot, context_id)
	if not switched["ok"]:
		return {"ok": false, "error": ", ".join(PackedStringArray(switched["errors"]))}
	var result: Dictionary = validate.call()
	if keep_on_success and result.get("ok", false):
		return result
	if previous_active:
		var restored := activate(previous_snapshot, previous_id)
		if not restored["ok"]:
			deactivate()
			return {"ok": false, "error": "无法恢复原规则上下文"}
	else:
		deactivate()
	return result


## 退出注入态：六表全部回内置（下次访问按需懒加载 res://data/*.json）。
static func deactivate() -> void:
	_clear_all()
	_active = false
	_context_id = ""
	_last_snapshot = {}


## deactivate 的别名（语义视角：回到内置缺省上下文）。
static func reset_to_builtin() -> void:
	deactivate()


static func has_context() -> bool:
	return _active


## 激活摘要：{ active, context_id, tables: {表名: {active, ...各模块 context_status}} , activate_count }。
static func active_summary() -> Dictionary:
	var tables := {
		"professions": ProfessionData.context_status(),
		"skills": SkillData.context_status(),
		"items": ItemData.context_status(),
		"equipment": EquipmentData.context_status(),
		"shop": ShopCatalog.context_status(),
		"characters": FreeCharacterSheet.context_status(),
	}
	return {
		active = _active,
		context_id = _context_id,
		activate_count = _activate_count,
		tables = tables,
	}


# =====================================================================
# 内部：整体校验 / 注入 / 清空
# =====================================================================

static func _validate_all(snap: Dictionary) -> Array:
	var errors: Array = []
	var check: Dictionary = {}
	# 单表结构校验（各模块自带 validate_context / validate_catalog / validate_registry）。
	if snap.has("professions"):
		check = ProfessionData.validate_context(snap["professions"])
		for e in check.get("errors", []):
			errors.append("professions: %s" % String(e))
	if snap.has("skills"):
		check = SkillData.validate_context(snap["skills"])
		for e in check.get("errors", []):
			errors.append("skills: %s" % String(e))
	if snap.has("items"):
		check = ItemData.validate_context(snap["items"])
		for e in check.get("errors", []):
			errors.append("items: %s" % String(e))
	# equipment：授权职业必须在「快照 professions（若有）」内，且 weaponType 一致。
	if snap.has("equipment"):
		var bridge := _equipment_prof_bridge(snap)
		check = EquipmentData.validate_catalog(snap["equipment"], bridge)
		if not bool(check.get("ok", false)):
			errors.append("equipment: %s" % String(check.get("error", "未知错误")))
	# shop：货品必须在「快照 items（若有）」内。
	if snap.has("shop"):
		var lookup := _shop_item_lookup(snap)
		check = ShopCatalog._parse_catalog_impl(snap["shop"], lookup)
		if not bool(check.get("ok", false)):
			# ShopCatalog 返回单数 error 键（与 parse_catalog 同形状）。
			errors.append("shop: %s" % String(check.get("error", "未知错误")))
	# characters：registry 结构 + class_defaults 引用闭环。
	if snap.has("characters"):
		var chars: Variant = snap["characters"]
		if chars is not Dictionary:
			errors.append("characters: 必须是对象 {registry, pack_dir}")
		else:
			var reg: Variant = (chars as Dictionary).get("registry", null)
			if reg is not Dictionary:
				errors.append("characters: 缺少 registry 对象")
			else:
				var pack_dir := String((chars as Dictionary).get("pack_dir", ""))
				check = FreeCharacterSheet.validate_registry(reg, pack_dir)
				for e in check.get("errors", []):
					errors.append("characters: %s" % String(e))
	return errors


## 按依赖序注入（快照已通过 _validate_all）。返回错误数组（空 = 成功）。
static func _apply(snap: Dictionary, context_id: String) -> Array:
	var errors: Array = []
	var r: Dictionary = {}
	if snap.has("professions"):
		r = ProfessionData.set_context(snap["professions"], context_id)
		if not bool(r.get("ok", false)):
			errors.append("professions 注入失败")
			return errors
	if snap.has("skills"):
		r = SkillData.set_context(snap["skills"], context_id)
		if not bool(r.get("ok", false)):
			errors.append("skills 注入失败")
			return errors
	if snap.has("items"):
		r = ItemData.set_context(snap["items"], context_id)
		if not bool(r.get("ok", false)):
			errors.append("items 注入失败")
			return errors
	if snap.has("equipment"):
		var bridge := _equipment_prof_bridge(snap)
		r = EquipmentData.set_context(snap["equipment"], bridge, context_id)
		if not bool(r.get("ok", false)):
			errors.append("equipment 注入失败")
			return errors
	if snap.has("shop"):
		var lookup := _shop_item_lookup(snap)
		r = ShopCatalog.set_context(snap["shop"], lookup, context_id)
		if not bool(r.get("ok", false)):
			errors.append("shop 注入失败")
			return errors
	if snap.has("characters"):
		var chars: Dictionary = snap["characters"]
		r = FreeCharacterSheet.set_registry(chars.get("registry", {}), String(chars.get("pack_dir", "")), context_id)
		if not bool(r.get("ok", false)):
			errors.append("characters 注入失败")
			return errors
	return errors


static func _clear_all() -> void:
	ProfessionData.clear_context()
	SkillData.clear_context()
	ItemData.clear_context()
	EquipmentData.clear_context()
	ShopCatalog.clear_context()
	FreeCharacterSheet.clear_context()


# =====================================================================
# 跨表桥：快照内引用闭环
# =====================================================================

## equipment 的职业桥：快照有 professions 表时绑快照职业；否则走内置全局。
## 返回 { has: Callable(pid: String) -> bool, get: Callable(pid) -> Dictionary(带 weaponType) }。
static func _equipment_prof_bridge(snap: Dictionary) -> Dictionary:
	if not snap.has("professions"):
		return EquipmentData._builtin_prof_bridge()
	var profs := {}
	for raw in (snap["professions"] as Dictionary).get("professions", []):
		if raw is Dictionary and String((raw as Dictionary).get("id", "")) != "":
			profs[String((raw as Dictionary)["id"])] = raw
	var bridge_has := func(pid: String) -> bool:
		return profs.has(pid)
	var bridge_get := func(pid: String) -> Dictionary:
		return profs.get(pid, {}) as Dictionary
	return { has = bridge_has, get = bridge_get }


## shop 的物品查找：快照有 items 表时绑快照物品集合；否则走内置全局。
static func _shop_item_lookup(snap: Dictionary) -> Callable:
	if not snap.has("items"):
		return Callable()
	var ids := {}
	for raw in (snap["items"] as Dictionary).get("items", []):
		if raw is Dictionary and String((raw as Dictionary).get("id", "")) != "":
			ids[String((raw as Dictionary)["id"])] = true
	return func(item_id: String) -> bool: return ids.has(item_id)
