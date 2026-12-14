## core/professions.gd — 职业系统（对应 src/data/professions.ts）
## 从 res://data/professions.json 加载。ProfessionData 用 Dictionary 表达。
##
## 约定（与 TS 版一致）：
##   power 统一表示主攻击属性，apply_profession 按武器类型写入 str（物理）或 mag（魔法）。
##   agility → spd。attack_range 是职业固有属性，优先于武器射程。
##   growths 键与运行时九键一致（hp,mp,str,mag,skl,spd,luk,def,res）：power→str/mag、
##   agility→spd 映射同样适用于成长表；缺键逐键回退 DEFAULT_GROWTHS（见 _GROWTH_FALLBACK）。

class_name ProfessionData
extends RefCounted

static var _config: Dictionary = {}        # 解析后的整份 json
static var _professions: Dictionary = {}    # { id -> ProfessionData dict }
static var _list: Array = []                # [ProfessionData dict, ...]（保持 json 顺序）
static var _default_id: StringName = &"swordsman"
static var _loaded := false

## 成长表固定九键（与 UnitData.growths 一致；mov 不参与升级掷骰）
const GROWTH_KEYS := [
	&"hp", &"mp", &"str", &"mag", &"skl", &"spd", &"luk", &"def", &"res",
]

## 职业 growths 缺键时的逐键回退，值与 UnitFactory.DEFAULT_GROWTHS 逐键一致
##（契约 tests/profession_growths_contract.gd 锁定两者相等，勿单边改动）。
## 本地持有副本以避免 professions.gd ↔ unit.gd 的 class_name 循环引用。
const _GROWTH_FALLBACK := {
	&"hp": 70, &"mp": 20, &"str": 45, &"mag": 15, &"skl": 45, &"spd": 45,
	&"luk": 40, &"def": 30, &"res": 25,
}


static func _ensure_loaded() -> void:
	if _loaded or _context_active:
		return
	_loaded = true
	var path := "res://data/professions.json"
	var text := ""
	if FileAccess.file_exists(path):
		var f := FileAccess.open(path, FileAccess.READ)
		if f != null:
			text = f.get_as_text()
	if text.is_empty():
		push_error("ProfessionData: 无法加载 %s" % path)
		return
	var json := JSON.new()
	var err := json.parse(text)
	if err != OK:
		push_error("ProfessionData: professions.json 解析失败: %s" % json.get_error_message())
		return
	_apply_config(json.data)


## 把整份 professions 配置（内置 json 或项目快照）应用进静态表。
## 内置装载与 set_context 注入共用此路径；config 归调用方所有（注入路径已深拷贝）。
static func _apply_config(config: Dictionary) -> void:
	_config = config
	_default_id = StringName(_config.get("defaultProfession", "swordsman"))
	_list = _config.get("professions", [])
	_professions.clear()
	for p in _list:
		# 把 json 的字符串 key 归一化：attackRange/weaponType/moveType 等转 StringName
		var d := _normalize(p)
		_professions[d[&"id"]] = d
	_list = _list.map(_normalize)


## 把 json 里的一条职业 dict 重建为「全部 StringName key」的结构。
## json 解析出的 key 是 String，全文用 &"x" 访问，必须统一。
static func _normalize(p: Dictionary) -> Dictionary:
	var g := func(s: String): return p.get(s)           # 取原始 String key 的值
	var ar: Array = g.call("attackRange") if g.call("attackRange") != null else [1, 1]
	# animations 数组归一化（name 转 StringName，其余 frame 参数保留）
	var anims_out: Array = []
	var anims_in: Array = g.call("animations") if g.call("animations") != null else []
	for a in anims_in:
		var ad: Dictionary = a
		var an := {}
		for k in ad.keys():
			if k == "name":
				an[&"name"] = StringName(ad[k])
			else:
				an[StringName(k)] = ad[k]
		anims_out.append(an)
	# growths 归一化：只保留九键内的数字项（夹取 0–100）；缺键交给 growths_for 回退
	var growths_in: Dictionary = g.call("growths") if g.call("growths") is Dictionary else {}
	var growths_out := {}
	for k in GROWTH_KEYS:
		var gv: Variant = growths_in.get(String(k), null)
		if gv is int or gv is float:
			growths_out[k] = clampi(int(gv), 0, 100)
	return {
		id = StringName(g.call("id")),
		name = String(g.call("name")),
		title = String(g.call("title")),
		hp = int(g.call("hp")),
		power = int(g.call("power")),
		agility = int(g.call("agility")),
		attackRange = [int(ar[0]), int(ar[1])],
		weaponType = StringName(g.call("weaponType")),
		defaultSkills = p.get("defaultSkills", []) if p.get("defaultSkills") is Array else [],
		moveType = StringName(g.call("moveType")),
		skl = int(g.call("skl")),
		luk = int(g.call("luk")),
		def = int(g.call("def")),
		res = int(g.call("res")),
		mov = int(g.call("mov")),
		growths = growths_out,
		image = String(g.call("image")),
		defaultAnimation = StringName(g.call("defaultAnimation")) if g.call("defaultAnimation") != null else &"",
		animations = anims_out,
	}


## 获取职业（缺失回退默认职业）
static func get_profession(class_id: StringName) -> Dictionary:
	_ensure_loaded()
	if _professions.has(class_id):
		return _professions[class_id]
	return _professions.get(_default_id, {})


## 职业 id 是否存在（battlefield_loader 等 JSON 入口用，避免静默回退默认职业）
static func has_profession(class_id: StringName) -> bool:
	_ensure_loaded()
	return _professions.has(class_id)


static var DEFAULT_PROFESSION: Dictionary:
	get:
		_ensure_loaded()
		return _professions.get(_default_id, {})


static var PROFESSION_LIST: Array:
	get:
		_ensure_loaded()
		return _list


## 职业池（玩家/敌人当前相同）
static func player_pool() -> Array:
	_ensure_loaded()
	return _list

static func enemy_pool() -> Array:
	_ensure_loaded()
	return _list


static func random_profession(pool: Array = []) -> Dictionary:
	_ensure_loaded()
	var p := pool if not pool.is_empty() else _list
	if p.is_empty():
		return DEFAULT_PROFESSION
	return p[randi() % p.size()]


## 职业成长表：返回九键齐全的**全新字典**。prof.growths 缺键/非法值逐键回退
## _GROWTH_FALLBACK（= UnitFactory.DEFAULT_GROWTHS）；prof 无 growths（空 dict/旧数据）
## 时返回纯默认表。与职业表/常量零共享引用，调用方可安全修改。
static func growths_for(prof: Dictionary) -> Dictionary:
	var src: Variant = prof.get(&"growths", null)
	var table: Dictionary = src if src is Dictionary else {}
	var out := {}
	for k in GROWTH_KEYS:
		var gv: Variant = table.get(k, null)
		if gv is int or gv is float:
			out[k] = clampi(int(gv), 0, 100)
		else:
			out[k] = _GROWTH_FALLBACK[k]
	return out


## 把职业属性写入 UnitData（mutates unit dict）。
## 对应 professions.ts 的 applyProfession；同时写入九键职业成长表 growths。
static func apply_profession(unit: Dictionary, prof: Dictionary) -> Dictionary:
	var physical := WeaponData.is_physical(prof[&"weaponType"])
	unit[&"classId"] = prof[&"id"]
	unit[&"moveType"] = prof[&"moveType"]
	var ar: Array = prof[&"attackRange"]
	unit[&"attackRange"] = [ar[0], ar[1]]
	var stats: Dictionary = unit[&"stats"]
	stats[&"hp"] = prof[&"hp"]
	stats[&"spd"] = prof[&"agility"]
	stats[&"str"] = prof[&"power"] if physical else 0
	stats[&"mag"] = 0 if physical else prof[&"power"]
	stats[&"skl"] = prof[&"skl"]
	stats[&"luk"] = prof[&"luk"]
	stats[&"def"] = prof[&"def"]
	stats[&"res"] = prof[&"res"]
	stats[&"mov"] = prof[&"mov"]
	unit[&"hp"] = prof[&"hp"]
	unit[&"growths"] = growths_for(prof)
	return unit


## 返回 [min, max] 攻击范围（职业固有优先，回退武器射程）
static func unit_attack_range(unit: Dictionary) -> Array:
	if unit.has(&"attackRange") and unit[&"attackRange"] != null:
		var r: Array = unit[&"attackRange"]
		return [r[0], r[1]]
	var w: Dictionary = WeaponData.unit_weapon(unit)
	var wr: Array = w[&"range"]
	return [wr[0], wr[1]]


static func profession_name(class_id: StringName) -> String:
	_ensure_loaded()
	if _professions.has(class_id):
		return _professions[class_id][&"name"]
	return String(class_id)


## 职业 → 默认武器 id（chapter1 / UnitFactory 共用）
static func default_weapon_for_class(class_id: StringName) -> StringName:
	var prof := get_profession(class_id)
	if prof.is_empty():
		return &"ironSword"
	return WeaponData.default_weapon_for_type(prof[&"weaponType"])


# =====================================================================
# 项目上下文注入（P4 计划 §6.3；由 GameContentContext 统一驱动，勿手工散调）
# =====================================================================

## 注入态标记：true 时 _ensure_loaded 永不读内置 res://data/professions.json。
static var _context_active := false
static var _context_id := ""

const KNOWN_WEAPON_TYPES := [
	&"sword", &"lance", &"axe", &"bow", &"anima", &"dark", &"staff",
]
const KNOWN_MOVE_TYPES := [
	&"foot", &"armor", &"cavalry", &"flying",
]

## 注入一份项目职业表（schema 与 res://data/professions.json 相同）。
## 先整体校验，全部通过才替换静态表；config 深拷贝后持有，调用方后续修改不影响本表。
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


## 退出注入态：清空静态表并把 _loaded 复位，下一次访问自动重读内置 json。
static func clear_context() -> void:
	_context_active = false
	_context_id = ""
	_loaded = false
	_config = {}
	_professions = {}
	_list = []
	_default_id = &"swordsman"


static func has_context() -> bool:
	return _context_active


## 注入状态摘要（调试 / 契约断言用）。
static func context_status() -> Dictionary:
	_ensure_loaded()
	return {
		active = _context_active,
		context_id = _context_id,
		default_id = _default_id,
		count = _professions.size(),
	}


## JSON 数值语义统一：拒 bool；int 或整值 float 均可。
static func _is_int(v: Variant) -> bool:
	if v is bool:
		return false
	if v is int:
		return true
	return v is float and is_finite(v) and float(int(v)) == v


## 校验一份职业表快照（结构 + 值域），零副作用。
## 校验锚：内置 res://data/professions.json 必须恒通过本函数（契约锁定）。
## 返回 {ok: bool, errors: Array[String]}。
static func validate_context(config: Dictionary) -> Dictionary:
	var errors: Array = []
	var profs: Variant = config.get("professions", null)
	if profs is not Array or (profs as Array).is_empty():
		return { ok = false, errors = ["professions: 缺少非空 professions 数组"] }
	var seen := {}
	for i in (profs as Array).size():
		var raw: Variant = (profs as Array)[i]
		if raw is not Dictionary:
			errors.append("professions[%d]: 条目必须是对象" % i)
			continue
		var p: Dictionary = raw
		var pid := String(p.get("id", ""))
		if pid == "":
			errors.append("professions[%d]: 缺少 id" % i)
			continue
		if seen.has(pid):
			errors.append("professions[%d]: id 重复 %s" % [i, pid])
			continue
		seen[pid] = true
		if String(p.get("name", "")) == "":
			errors.append("professions %s: 缺少 name" % pid)
		# title/image 是 _normalize 的无条件 String() 输入，缺失会在注入期崩溃，
		# 内置数据恒携带，快照必须同构（缺失在此提前拦截）。
		if String(p.get("title", "")) == "":
			errors.append("professions %s: 缺少 title" % pid)
		if String(p.get("image", "")) == "":
			errors.append("professions %s: 缺少 image" % pid)
		var wt := StringName(String(p.get("weaponType", "")))
		if not KNOWN_WEAPON_TYPES.has(wt):
			errors.append("professions %s: weaponType 未知值 %s（合法: %s）" % [
				pid, String(wt),
				", ".join(KNOWN_WEAPON_TYPES.map(func(t): return String(t))),
			])
		var mt := StringName(String(p.get("moveType", "")))
		if not KNOWN_MOVE_TYPES.has(mt):
			errors.append("professions %s: moveType 未知值 %s（合法: %s）" % [
				pid, String(mt),
				", ".join(KNOWN_MOVE_TYPES.map(func(t): return String(t))),
			])
		for num_key in ["hp", "power", "agility", "skl", "luk", "def", "res", "mov"]:
			if not _is_int(p.get(num_key, null)) or int(p[num_key]) < 0:
				errors.append("professions %s: %s 必须是 >= 0 的整数" % [pid, num_key])
		var ar: Variant = p.get("attackRange", null)
		var ar_ok: bool = ar is Array and (ar as Array).size() == 2 \
			and _is_int((ar as Array)[0]) and _is_int((ar as Array)[1]) \
			and int((ar as Array)[0]) >= 1 and int((ar as Array)[1]) >= int((ar as Array)[0])
		if not ar_ok:
			errors.append("professions %s: attackRange 必须是 [min,max] 且 1 <= min <= max" % pid)
		var growths: Variant = p.get("growths", null)
		if growths != null and growths is not Dictionary:
			errors.append("professions %s: growths 必须是对象" % pid)
		elif growths is Dictionary:
			var g: Dictionary = growths
			for k in g.keys():
				var kstr := String(k)
				var known := false
				for gk in GROWTH_KEYS:
					if String(gk) == kstr:
						known = true
						break
				if not known:
					errors.append("professions %s: growths 含未知键 %s（九键之外）" % [pid, kstr])
				elif not _is_int(g[k]) or int(g[k]) < 0 or int(g[k]) > 100:
					errors.append("professions %s: growths.%s 必须是 0-100 整数" % [pid, kstr])
	var def_id := String(config.get("defaultProfession", "swordsman"))
	if not seen.has(def_id):
		errors.append("professions: defaultProfession '%s' 未定义于本表" % def_id)
	return { ok = errors.is_empty(), errors = errors }
