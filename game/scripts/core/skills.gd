## core/skills.gd — 技能系统（仿 professions.gd 的 JSON + 懒加载模式）
## 战役快照优先，其次为正式档案，仅缺库或旧库回退 res://data/skills.json。SkillData 用 Dictionary 表达（全 StringName key）。
##
## 技能字段：
##   id, name, desc, type(damage/heal/aoe/buff/debuff), element,
##   range:[min,max], targetType(self/ally/enemy/aoe_ally/aoe_enemy),
##   mpCost, cooldown, power, hitBonus,
##   stat(str/mag/def/...), buffValue, buffTurns（buff/debuff 用）
##   anim（可选）：slash / projectile:<variant> / burst:<variant> / beam:<variant>
##   iconId（可选）：SkillIcons 稳定图标 ID（数字字符串 "01".."53"，见 core/skill_icons.gd）

class_name SkillData
extends RefCounted

const AREA_NAMES := {"diamond": "菱形", "line": "直线", "cone": "扇形", "rectangle": "矩形", "ring": "环形"}

static var _config: Dictionary = {}
static var _skills: Dictionary = {}      # { id -> skill dict }
static var _list: Array = []              # [skill dict, ...]（保持 json 顺序）
static var _default_id: StringName = &""
static var _loaded := false
static var _archive_mtime := 0


static func _ensure_loaded() -> void:
	if _loaded or _context_active:
		return
	_loaded = true
	_archive_mtime = _library_mtime()
	var library := PixelEffectLibrary.load_skills()
	if library.get("managed", false):
		_apply_config(_archive_config(library.battle_skills))
		return
	var path := "res://data/skills.json"
	var text := ""
	if FileAccess.file_exists(path):
		var f := FileAccess.open(path, FileAccess.READ)
		if f != null:
			text = f.get_as_text()
	if text.is_empty():
		push_error("SkillData: 无法加载 %s" % path)
		return
	var json := JSON.new()
	var err := json.parse(text)
	if err != OK:
		push_error("SkillData: skills.json 解析失败: %s" % json.get_error_message())
		return
	_apply_config(json.data)


static func _library_mtime() -> int:
	var path := PixelEffectLibrary.builtin_library_path()
	return FileAccess.get_modified_time(path) if not path.is_empty() and FileAccess.file_exists(path) else 0


## 只在新场景装配前刷新默认表，不覆盖战役注入的快照。
static func refresh_builtin() -> void:
	if _loaded and not _context_active and _archive_mtime != _library_mtime():
		clear_context()


## 每个正式条目独立声明，素材 ID 和运行时 ID 可不同。坏条目不能替换成其他招式。
static func _archive_config(entries: Array) -> Dictionary:
	var skills := []
	var seen := {}
	for entry: Dictionary in entries:
		var rule := entry.duplicate()
		var sid := String(rule.get("skillId", ""))
		rule.id = sid
		var check := validate_context({"defaultSkill": sid, "skills": [rule]})
		if seen.has(sid) or not check.ok:
			push_warning("跳过重复或无效的档案技能 %s: %s" % [sid, check.errors])
			continue
		seen[sid] = true
		skills.append(rule)
	return {"defaultSkill": skills[0].id if not skills.is_empty() else "", "skills": skills}


## 把整份技能配置（内置 json 或项目快照）应用进静态表。
## 内置装载与 set_context 注入共用此路径。
static func _apply_config(config: Dictionary) -> void:
	_config = config
	_list = _config.get("skills", [])
	_default_id = StringName(_config.get("defaultSkill", _list[0].id if not _list.is_empty() else ""))
	_skills.clear()
	for s in _list:
		var d := _normalize(s)
		_skills[d[&"id"]] = d
	_list = _list.map(_normalize)


## 把 json 的一条技能 dict 重建为全 StringName key 结构。
static func _normalize(s: Dictionary) -> Dictionary:
	var g := func(k: String): return s.get(k)
	var r: Array = g.call("range") if g.call("range") != null else [1, 1]
	var d := {
		id = StringName(g.call("id")),
		name = String(g.call("name")),
		desc = String(g.call("desc")),
		type = StringName(g.call("type")),
		element = StringName(g.call("element")),
		professionIds = s.get("professionIds"),
		condition = s.get("condition", {}),
		onHit = s.get("onHit", {}),
		areaRadius = int(s.get("areaRadius", 0)),
		areaShape = String(s.get("areaShape", "diamond")),
		effectId = s.get("effectId", ""),
		effectParams = s.get("effectParams", {}),
		anim = StringName(g.call("anim")) if g.call("anim") != null else &"",
		range = [int(r[0]), int(r[1])],
		targetType = StringName(g.call("targetType")),
		mpCost = int(g.call("mpCost")),
		cooldown = int(g.call("cooldown")),
		power = int(g.call("power")),
		hitBonus = int(g.call("hitBonus")) if g.call("hitBonus") != null else 100,
		stat = StringName(g.call("stat")) if g.call("stat") != null else &"",
		buffValue = int(g.call("buffValue")) if g.call("buffValue") != null else 0,
		buffTurns = int(g.call("buffTurns")) if g.call("buffTurns") != null else 0,
		iconId = StringName(g.call("iconId")) if g.call("iconId") != null else &"",
	}
	if not d.condition.is_empty():
		d.desc += " · " + condition_text(d.condition)
	return d


static func condition_text(condition: Dictionary) -> String:
	var label := String(BuffSystem.CONDITIONS[condition.kind])
	if condition.has("amount"):
		label += " 每回合%+d HP" % (int(condition.amount) if condition.kind == "regen" else -int(condition.amount))
	if condition.get("maxStacks", 1) > 1:
		label += " 最多%d层" % condition.maxStacks
	return "%s（%d回合）" % [label, condition.turns]


static func get_skill(skill_id: StringName) -> Dictionary:
	_ensure_loaded()
	return _skills.get(skill_id, {})


static var SKILL_LIST: Array:
	get:
		_ensure_loaded()
		return _list


static func skill_name(skill_id: StringName) -> String:
	_ensure_loaded()
	if _skills.has(skill_id):
		return _skills[skill_id][&"name"]
	return String(skill_id)


## 图标 ID 取当前有效技能表，纹理解析和兜底见 core/skill_icons.gd。
## 未知技能返回 null（不冒充默认技能）；已知技能经 SkillIcons 取纹理，iconId 层兜底默认图标。
static func skill_icon(skill_id: StringName) -> Texture2D:
	_ensure_loaded()
	if not _skills.has(skill_id):
		return null
	var icon_id: StringName = _skills[skill_id].get(&"iconId", &"")
	if icon_id == &"":
		return SkillIcons.get_texture(SkillIcons.DEFAULT_ICON_ID)
	return SkillIcons.get_texture(icon_id)


static func mp_cost(unit: Dictionary, skill: Dictionary) -> int:
	return 0 if unit.get(&"_test_mp", false) else int(skill.get(&"mpCost", 0))


## 该单位已学技能中「当前可用」的（MP 足、冷却为 0）。
## 供战斗菜单/AI 使用。返回 [skill dict, ...]。
static func usable_skills(unit: Dictionary) -> Array:
	if BuffSystem.silenced(unit):
		return []
	_ensure_loaded()
	var out: Array = []
	var cd: Dictionary = unit.get(&"skillCooldowns", {})
	var mp: int = int(unit.get(&"mp", 0))
	for sid in unit.get(&"skills", []):
		if not _skills.has(sid):
			continue
		var sk: Dictionary = _skills[sid]
		if int(cd.get(sid, 0)) > 0:
			continue
		if mp_cost(unit, sk) > mp:
			continue
		out.append(sk)
	return out


## 该单位已学的全部技能（不考虑 MP/冷却），编辑器/信息面板用。
static func owned_skills(unit: Dictionary) -> Array:
	_ensure_loaded()
	var out: Array = []
	for sid in unit.get(&"skills", []):
		if _skills.has(sid):
			out.append(_skills[sid])
	return out


## 未配置的技能保留武器推荐顺序。显式空数组表示取消所有职业的自动授予。
static func default_skills_for(prof: Dictionary) -> Array:
	_ensure_loaded()
	var explicit: Array = prof.get(&"defaultSkills", [])
	var known := func(sid): return _skills.has(StringName(sid))
	if not explicit.is_empty():
		return explicit.filter(known)
	var ids: Array = DEFAULT_SKILLS_BY_WEAPON_TYPE.get(prof.get(&"weaponType", &""), []).filter(known)
	var class_id := String(prof.get(&"id", ""))
	for skill in SKILL_LIST:
		if skill.professionIds == null:
			continue
		if not skill.professionIds.has(class_id):
			ids.erase(skill.id)
		elif not ids.has(skill.id):
			ids.append(skill.id)
	return ids


## 给职业配默认技能（professions.json 的 defaultSkills 字段引用）。
## 这里提供一份「按职业 weaponType 推荐的默认技能」映射，供 create_random_unit 兜底。
const DEFAULT_SKILLS_BY_WEAPON_TYPE := {
	&"anima": [&"fireball", &"blizzard", &"heal"],
	&"dark": [&"weaken"],
	&"staff": [&"heal", &"haste"],
	&"sword": [&"smite"],
	&"lance": [&"smite"],
	&"axe": [&"smite"],
	&"bow": [],
}


# =====================================================================
# 项目上下文注入（P4 计划 §6.3；由 GameContentContext 统一驱动，勿手工散调）
# =====================================================================

static var _context_active := false
static var _context_id := ""

const KNOWN_TYPES := [
	&"damage", &"heal", &"aoe", &"buff", &"debuff",
]
const KNOWN_TARGET_TYPES := [
	&"self", &"ally", &"enemy", &"aoe_ally", &"aoe_enemy",
]

## 注入一份项目技能表（schema 与 res://data/skills.json 相同）。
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
	_skills = {}
	_list = []
	_default_id = &""


static func has_context() -> bool:
	return _context_active


## 注入状态摘要（调试 / 契约断言用）。
static func context_status() -> Dictionary:
	_ensure_loaded()
	return {
		active = _context_active,
		context_id = _context_id,
		default_id = _default_id,
		count = _skills.size(),
	}


static func _is_int(v: Variant) -> bool:
	if v is bool:
		return false
	if v is int:
		return true
	return v is float and is_finite(v) and float(int(v)) == v


const STAT_LABELS := {"str": "力量", "mag": "魔力", "def": "防御", "res": "魔防", "spd": "速度", "skl": "技巧", "luk": "幸运"}


static func _valid_condition(value: Variant, type: StringName) -> bool:
	if value is not Dictionary or not BuffSystem.CONDITIONS.has(value.get("kind")):
		return false
	if (value.kind == "regen") != (type in [&"heal", &"buff"]):
		return false
	if not _is_int(value.get("turns")) or value.turns < 1:
		return false
	if value.kind in ["burn", "poison", "regen"]:
		var limit: Variant = value.get("maxStacks", 1)
		return _is_int(value.get("amount")) and value.amount > 0 and _is_int(limit) and limit >= 1 and limit <= 9
	return not value.has("amount") and not value.has("maxStacks")


static func _valid_on_hit(value: Variant) -> bool:
	if value is not Dictionary:
		return false
	for key in value:
		var v: Variant = value[key]
		match String(key):
			"drainPercent":
				if not _is_int(v) or v < 1 or v > 100:
					return false
			"knockback":
				if not _is_int(v) or v < 1:
					return false
			"status":
				if v is not Dictionary or not STAT_LABELS.has(v.get("stat")):
					return false
				if not _is_int(v.get("value")) or v.value >= 0 or not _is_int(v.get("turns")) or v.turns < 1:
					return false
			_:
				return false
	return true


## 校验一份技能表快照（结构 + 值域），零副作用。
## 校验锚：内置 res://data/skills.json 必须恒通过本函数（契约锁定）。
## element 只要求非空（attack_event 仅做 weakness 表查找，新元素无弱点即自然兼容）；
## buff/debuff 技能要求 stat 非空（apply_buff 需要它）。
static func validate_context(config: Dictionary) -> Dictionary:
	var errors: Array = []
	var skills: Variant = config.get("skills", null)
	if skills is Array and skills.is_empty() and config.get("defaultSkill") == "":
		return {ok = true, errors = []}
	if skills is not Array or (skills as Array).is_empty():
		return { ok = false, errors = ["skills: 缺少非空 skills 数组"] }
	var seen := {}
	for i in (skills as Array).size():
		var raw: Variant = (skills as Array)[i]
		if raw is not Dictionary:
			errors.append("skills[%d]: 条目必须是对象" % i)
			continue
		var s: Dictionary = raw
		var sid := String(s.get("id", ""))
		if sid == "":
			errors.append("skills[%d]: 缺少 id" % i)
			continue
		if seen.has(sid):
			errors.append("skills[%d]: id 重复 %s" % [i, sid])
			continue
		seen[sid] = true
		if String(s.get("name", "")) == "":
			errors.append("skills %s: 缺少 name" % sid)
		# 内置数据恒携带 desc（_normalize 无条件 String()），快照同构必填。
		if String(s.get("desc", "")) == "":
			errors.append("skills %s: 缺少 desc" % sid)
		var t := StringName(String(s.get("type", "")))
		if s.has("condition") and not _valid_condition(s.condition, t):
			errors.append("skills %s: 持续状态无效" % sid)
		if s.has("onHit") and (t not in [&"damage", &"aoe"] or not _valid_on_hit(s.onHit)):
			errors.append("skills %s: 命中附加效果无效" % sid)
		if not KNOWN_TYPES.has(t):
			errors.append("skills %s: type 未知值 %s（合法: %s）" % [
				sid, String(t),
				", ".join(KNOWN_TYPES.map(func(x): return String(x))),
			])
		if StringName(String(s.get("element", ""))) == &"":
			errors.append("skills %s: 缺少 element" % sid)
		var tt := StringName(String(s.get("targetType", "")))
		if not KNOWN_TARGET_TYPES.has(tt):
			errors.append("skills %s: targetType 未知值 %s（合法: %s）" % [
				sid, String(tt),
				", ".join(KNOWN_TARGET_TYPES.map(func(x): return String(x))),
			])
		if s.has("professionIds"):
			var ids: Variant = s.professionIds
			if ids is not Array or not ids.all(func(id): return id is String and not id.is_empty()):
				errors.append("skills %s: professionIds 必须是职业 ID 数组" % sid)
		var radius: Variant = s.get("areaRadius", 0)
		if not _is_int(radius) or int(radius) < 0 or (int(radius) > 0 and tt not in [&"aoe_enemy", &"aoe_ally"]):
			errors.append("skills %s: areaRadius 必须为非负整数，选格仅支持群体目标" % sid)
		if not AREA_NAMES.has(s.get("areaShape", "diamond")):
			errors.append("skills %s: 未知 areaShape" % sid)
		var r: Variant = s.get("range", null)
		# 内置锚：self 型 buff 技能（powerSurge/guard）range 为 [0,0]，min 允许 0。
		# 原地范围：仅 aoe_enemy + 菱形（缺省即 diamond）+ 正整数半径允许最大射程 0（如旋风斩）。
		var range_in_place: bool = tt == &"aoe_enemy" \
			and String(s.get("areaShape", "diamond")) == "diamond" \
			and _is_int(radius) and int(radius) > 0
		var r_ok: bool = r is Array and (r as Array).size() == 2 \
			and _is_int((r as Array)[0]) and _is_int((r as Array)[1]) \
			and int((r as Array)[0]) >= 0 and int((r as Array)[1]) >= int((r as Array)[0]) \
			and (int((r as Array)[1]) > 0 or tt == &"self" or range_in_place) \
			and (tt != &"self" or int((r as Array)[1]) == 0)
		if not r_ok:
			errors.append("skills %s: range 必须是 [min,max] 且 0 <= min <= max；仅自身或原地菱形群体敌军技能允许最大射程 0" % sid)
		for num_key in ["mpCost", "cooldown", "power"]:
			if not _is_int(s.get(num_key, null)) or int(s[num_key]) < 0:
				errors.append("skills %s: %s 必须是 >= 0 的整数" % [sid, num_key])
		var hb: Variant = s.get("hitBonus", null)
		if hb != null and (not _is_int(hb) or int(hb) < 0):
			errors.append("skills %s: hitBonus 必须是 >= 0 的整数" % sid)
		if t == &"buff" or t == &"debuff":
			if StringName(String(s.get("stat", ""))) == &"":
				errors.append("skills %s: %s 类技能必须提供 stat" % [sid, String(t)])
			var bt: Variant = s.get("buffTurns", null)
			if not _is_int(bt) or int(bt) < 1:
				errors.append("skills %s: %s 类技能 buffTurns 必须是 >= 1 的整数" % [sid, String(t)])
			var bv: Variant = s.get("buffValue", null)
			if not _is_int(bv) or int(bv) == 0:
				errors.append("skills %s: %s 类技能 buffValue 必须是非零整数" % [sid, String(t)])
	var def_id := String(config.get("defaultSkill", ""))
	if config.has("defaultSkill") and not seen.has(def_id):
		errors.append("skills: defaultSkill '%s' 未定义于本表" % def_id)
	return { ok = errors.is_empty(), errors = errors }
