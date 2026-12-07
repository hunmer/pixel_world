## core/items.gd — 物品系统（仿 skills.gd 的 JSON + 懒加载模式）
## 从 res://data/items.json 加载。ItemData 用 Dictionary 表达（全 StringName key）。
##
## 物品字段：
##   id, name, desc, type(consumable/throwable/equip/buff),
##   target(self/ally/enemy/aoe_enemy), effect(heal_hp/heal_mp/damage/buff/cleanse/equip),
##   power, range:[min,max], uses, stat, buffValue, buffTurns, equipStat, equipValue,
##   iconId（可选）：物品图标稳定 ID（数字字符串 "01".."08"，见 core/item_icons.gd）；
##   缺/空/null 归一为 ItemIcons.DEFAULT_ICON_ID（物品菜单兜底默认图），
##   未知非空 ID 原样保留，由 ItemIcons.get_texture 告警回退（可判「声明了但不在目录」）

class_name ItemData
extends RefCounted

static var _config: Dictionary = {}
static var _items: Dictionary = {}        # { id -> item dict }
static var _list: Array = []              # [item dict, ...]（保持 json 顺序）
static var _default_id: StringName = &"hpPotion"
static var _loaded := false


static func _ensure_loaded() -> void:
	if _loaded or _context_active:
		return
	_loaded = true
	var path := "res://data/items.json"
	var text := ""
	if FileAccess.file_exists(path):
		var f := FileAccess.open(path, FileAccess.READ)
		if f != null:
			text = f.get_as_text()
	if text.is_empty():
		push_error("ItemData: 无法加载 %s" % path)
		return
	var json := JSON.new()
	var err := json.parse(text)
	if err != OK:
		push_error("ItemData: items.json 解析失败: %s" % json.get_error_message())
		return
	_apply_config(json.data)


## 把整份物品配置（内置 json 或项目快照）应用进静态表。
## 内置装载与 set_context 注入共用此路径。
static func _apply_config(config: Dictionary) -> void:
	_config = config
	_default_id = StringName(_config.get("defaultItem", "hpPotion"))
	_list = _config.get("items", [])
	_items.clear()
	for it in _list:
		var d := _normalize(it)
		_items[d[&"id"]] = d
	_list = _list.map(_normalize)


static func _normalize(s: Dictionary) -> Dictionary:
	var g := func(k: String): return s.get(k)
	var r: Array = g.call("range") if g.call("range") != null else [0, 0]
	var d := {
		id = StringName(g.call("id")),
		name = String(g.call("name")),
		desc = String(g.call("desc")),
		type = StringName(g.call("type")),
		target = StringName(g.call("target")),
		effect = StringName(g.call("effect")),
		power = int(g.call("power")) if g.call("power") != null else 0,
		range = [int(r[0]), int(r[1])],
		uses = int(g.call("uses")) if g.call("uses") != null else 1,
		stat = StringName(g.call("stat")) if g.call("stat") != null else &"",
		buffValue = int(g.call("buffValue")) if g.call("buffValue") != null else 0,
		buffTurns = int(g.call("buffTurns")) if g.call("buffTurns") != null else 0,
		equipStat = StringName(g.call("equipStat")) if g.call("equipStat") != null else &"",
		equipValue = int(g.call("equipValue")) if g.call("equipValue") != null else 0,
		iconId = _normalize_icon_id(g.call("iconId")),
	}
	return d


## iconId 归一：缺/空/null → DEFAULT_ICON_ID（物品菜单兜底默认图）；
## 未知非空 ID 原样保留，由 ItemIcons.get_texture 告警回退（契约可判「声明了但不在目录」）。
static func _normalize_icon_id(value) -> StringName:
	if value == null:
		return ItemIcons.DEFAULT_ICON_ID
	var s := String(value)
	if s.is_empty():
		return ItemIcons.DEFAULT_ICON_ID
	return StringName(s)


static func get_item(item_id: StringName) -> Dictionary:
	_ensure_loaded()
	if _items.has(item_id):
		return _items[item_id]
	return _items.get(_default_id, {})


static var ITEM_LIST: Array:
	get:
		_ensure_loaded()
		return _list


static func item_name(item_id: StringName) -> String:
	_ensure_loaded()
	if _items.has(item_id):
		return _items[item_id][&"name"]
	return String(item_id)


## 物品 → 图标纹理（iconId 绑定见 items.json；纹理解析/缓存/兜底见 core/item_icons.gd）。
## 未知物品 / 未配置 iconId 返回默认物品图标（与技能不同：物品菜单兜底不返回
## null；ItemIcons 默认图加载失败时仍给非 null 应急纹理）。
static func item_icon(item_id: StringName) -> Texture2D:
	_ensure_loaded()
	if not _items.has(item_id):
		return ItemIcons.get_texture(ItemIcons.DEFAULT_ICON_ID)
	var icon_id: StringName = _items[item_id].get(&"iconId", &"")
	if icon_id == &"":
		return ItemIcons.get_texture(ItemIcons.DEFAULT_ICON_ID)
	return ItemIcons.get_texture(icon_id)


## 背包里「当前可用」的物品条目（uses > 0，且非装备类）。
## 返回 [{entry: {id,uses}, def: item dict}, ...]，供战斗菜单/AI 使用。
static func usable_items(unit: Dictionary) -> Array:
	_ensure_loaded()
	var out: Array = []
	for entry in unit.get(&"items", []):
		var eid = entry.get(&"id", &"")
		var uses: int = int(entry.get(&"uses", 0))
		if uses <= 0 or not _items.has(eid):
			continue
		var idef: Dictionary = _items[eid]
		# 装备类不在战斗中「使用」，单独走 equip 流程
		if idef[&"type"] == &"equip":
			continue
		out.append({ &"entry": entry, &"def": idef })
	return out


## 装备类物品条目（供装备菜单）。
static func equipable_items(unit: Dictionary) -> Array:
	_ensure_loaded()
	var out: Array = []
	for entry in unit.get(&"items", []):
		var eid = entry.get(&"id", &"")
		var uses: int = int(entry.get(&"uses", 0))
		if uses <= 0 or not _items.has(eid):
			continue
		var idef: Dictionary = _items[eid]
		if idef[&"type"] == &"equip":
			out.append({ &"entry": entry, &"def": idef })
	return out


## 给新建单位一份默认初始背包（每职业通用，消耗品为主）。
const DEFAULT_ITEMS := [
	{ id = &"hpPotion", uses = 2 },
	{ id = &"mpPotion", uses = 1 },
]


# =====================================================================
# 项目上下文注入（P4 计划 §6.3；由 GameContentContext 统一驱动，勿手工散调）
# =====================================================================

static var _context_active := false
static var _context_id := ""

const KNOWN_TYPES := [
	&"consumable", &"throwable", &"equip", &"buff",
]
const KNOWN_TARGETS := [
	&"self", &"ally", &"enemy", &"aoe_enemy",
]
const KNOWN_EFFECTS := [
	&"heal_hp", &"heal_mp", &"damage", &"buff", &"cleanse", &"equip",
]

## 注入一份项目物品表（schema 与 res://data/items.json 相同）。
## 先整体校验，全部通过才替换静态表；config 深拷贝后持有。
## 返回 {ok: bool, errors: Array[String]}。
static func set_context(config: Dictionary, context_id: String = "") -> Dictionary:
	var check := validate_context(config)
	if not bool(check.get("ok", false)):
		return check
	_context_active = true
	_context_id = context_id
	_loaded = true
	_apply_config(config.duplicate(true))
	return { ok = true, errors = [] }


## 退出注入态：清空静态表并复位 _loaded，下一次访问自动重读内置 json。
static func clear_context() -> void:
	_context_active = false
	_context_id = ""
	_loaded = false
	_config = {}
	_items = {}
	_list = []
	_default_id = &"hpPotion"


static func has_context() -> bool:
	return _context_active


## 注入状态摘要（调试 / 契约断言用）。
static func context_status() -> Dictionary:
	_ensure_loaded()
	return {
		active = _context_active,
		context_id = _context_id,
		default_id = _default_id,
		count = _items.size(),
	}


static func _is_int(v: Variant) -> bool:
	if v is bool:
		return false
	if v is int:
		return true
	return v is float and is_finite(v) and float(int(v)) == v


## 校验一份物品表快照（结构 + 值域），零副作用。
## 校验锚：内置 res://data/items.json 必须恒通过本函数（契约锁定）。
## buff 类物品要求 stat 非空（item_system apply_buff 需要）。
static func validate_context(config: Dictionary) -> Dictionary:
	var errors: Array = []
	var items: Variant = config.get("items", null)
	if items is not Array or (items as Array).is_empty():
		return { ok = false, errors = ["items: 缺少非空 items 数组"] }
	var seen := {}
	for i in (items as Array).size():
		var raw: Variant = (items as Array)[i]
		if raw is not Dictionary:
			errors.append("items[%d]: 条目必须是对象" % i)
			continue
		var it: Dictionary = raw
		var iid := String(it.get("id", ""))
		if iid == "":
			errors.append("items[%d]: 缺少 id" % i)
			continue
		if seen.has(iid):
			errors.append("items[%d]: id 重复 %s" % [i, iid])
			continue
		seen[iid] = true
		if String(it.get("name", "")) == "":
			errors.append("items %s: 缺少 name" % iid)
		# 内置数据恒携带 desc（_normalize 无条件 String()），快照同构必填。
		if String(it.get("desc", "")) == "":
			errors.append("items %s: 缺少 desc" % iid)
		var t := StringName(String(it.get("type", "")))
		if not KNOWN_TYPES.has(t):
			errors.append("items %s: type 未知值 %s（合法: %s）" % [
				iid, String(t),
				", ".join(KNOWN_TYPES.map(func(x): return String(x))),
			])
		var tgt := StringName(String(it.get("target", "")))
		if not KNOWN_TARGETS.has(tgt):
			errors.append("items %s: target 未知值 %s（合法: %s）" % [
				iid, String(tgt),
				", ".join(KNOWN_TARGETS.map(func(x): return String(x))),
			])
		var eff := StringName(String(it.get("effect", "")))
		if not KNOWN_EFFECTS.has(eff):
			errors.append("items %s: effect 未知值 %s（合法: %s）" % [
				iid, String(eff),
				", ".join(KNOWN_EFFECTS.map(func(x): return String(x))),
			])
		# 内置锚：equip 类戒指（armorRing/powerRing）不带 range/power，字段可选，
		# 存在才校验形状（缺省值由 _normalize 补 [0,0]/0/1）。
		var r: Variant = it.get("range", null)
		if r != null:
			var r_ok: bool = r is Array and (r as Array).size() == 2 \
				and _is_int((r as Array)[0]) and _is_int((r as Array)[1]) \
				and int((r as Array)[0]) >= 0 and int((r as Array)[1]) >= int((r as Array)[0])
			if not r_ok:
				errors.append("items %s: range 必须是 [min,max] 且 0 <= min <= max" % iid)
		for num_key in ["power", "uses"]:
			var num_val: Variant = it.get(num_key, null)
			if num_val != null and (not _is_int(num_val) or int(num_val) < 0):
				errors.append("items %s: %s 必须是 >= 0 的整数" % [iid, num_key])
		if eff == &"buff":
			if StringName(String(it.get("stat", ""))) == &"":
				errors.append("items %s: buff 类物品必须提供 stat" % iid)
			var bt: Variant = it.get("buffTurns", null)
			if not _is_int(bt) or int(bt) < 1:
				errors.append("items %s: buff 类物品 buffTurns 必须是 >= 1 的整数" % iid)
			var bv: Variant = it.get("buffValue", null)
			if not _is_int(bv) or int(bv) == 0:
				errors.append("items %s: buff 类物品 buffValue 必须是非零整数" % iid)
		if t == &"equip":
			var es := StringName(String(it.get("equipStat", "")))
			if es == &"":
				errors.append("items %s: equip 类物品必须提供 equipStat" % iid)
			var ev: Variant = it.get("equipValue", null)
			if not _is_int(ev) or int(ev) == 0:
				errors.append("items %s: equip 类物品 equipValue 必须是非零整数" % iid)
	var def_id := String(config.get("defaultItem", "hpPotion"))
	if not seen.has(def_id):
		errors.append("items: defaultItem '%s' 未定义于本表" % def_id)
	return { ok = errors.is_empty(), errors = errors }
