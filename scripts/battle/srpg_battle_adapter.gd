## scripts/battle/srpg_battle_adapter.gd — SRPG 全幅 HUD 只读模型适配器（战斗侧）
##
## 把战棋权威状态（TurnManager / GridSystem / chapter / CombatSystem.preview /
## SkillSystem.preview 的结果）翻译成 ui/srpg/srpg_battle_hud.gd 与
## srpg_combat_forecast.gd 消费的 Dictionary。纯静态、无状态、不做任何结算：
## 预测数值全部来自调用方传入的权威 preview 结果（UI 不新造公式）。
## 行动序列按「当前阶段可行动单位 → 已行动 → 对方阵营」排列，保持 turn.units
## 原顺序（本作战棋没有速度行动序，不伪造）。
class_name SrpgBattleAdapter
extends RefCounted

const EquipmentDataScript = preload("res://scripts/core/equipment.gd")
const ProfessionDataScript = preload("res://scripts/core/professions.gd")
const WeaponDataScript = preload("res://scripts/core/weapons.gd")
const FacingRulesScript = preload("res://scripts/systems/facing_rules.gd")
const ProfessionVisualScript = preload("res://scripts/iso/profession_visual.gd")
const CampaignAdapter = preload("res://scripts/campaign/srpg_campaign_adapter.gd")
## 职业无真实立绘时的原型占位（按阵营稳定映射，不改身份；模型标 portrait_placeholder=true）。
const PLACEHOLDER_PORTRAIT := {
	TEAM_ALLY: "elwin",
	TEAM_ENEMY: "enemy_lancer",
}

const TEAM_ALLY := "ally"
const TEAM_ENEMY := "enemy"
## 命令 id（battle.gd 据此分发；与 HUD 按钮 payload.command_id 对应）
const CMD_ATTACK := "attack"
const CMD_SKILL := "skill"
const CMD_ITEM := "item"
const CMD_WAIT := "wait"
const CMD_CANCEL := "cancel"
const CMD_PANEL := "panel"

const PHASE_LABELS := {
	&"player": "我方行动",
	&"enemy": "敌方行动",
}


static func team_of(unit: Dictionary) -> String:
	return TEAM_ENEMY if StringName(unit.get(&"faction", &"")) == &"enemy" else TEAM_ALLY


static func class_name_of(unit: Dictionary) -> String:
	var class_id := StringName(unit.get(&"classId", &""))
	if ProfessionDataScript.has_profession(class_id):
		return String(ProfessionDataScript.profession_name(class_id))
	return String(class_id)


static func phase_label(phase: StringName) -> String:
	return String(PHASE_LABELS.get(phase, phase))


## 胜利条件文案（与 battle_ui_hud._refresh_objective 同口径，不含虚构条件）。
static func objective_text(victory: Dictionary, turn_number: int) -> String:
	var description := _objective_description(victory, turn_number)
	var limit := int(victory.get(&"turn_limit", 0))
	return "%s · 第 %d 回合前完成" % [description, limit + 1] if limit > 0 else description


static func _objective_description(victory: Dictionary, turn_number: int) -> String:
	match StringName(victory.get(&"type", &"rout")):
		&"defend_turns":
			return "坚守 %d 回合（当前第 %d 轮）" % [int(victory.get(&"turns", 0)), turn_number]
		&"seize":
			var cell: Vector2i = victory.get(&"cell", Vector2i.ZERO)
			return "占领 (%d, %d)" % [cell.x, cell.y]
		_:
			return "歼灭全部敌军"


## 真实立绘：res://assets/ui/portraits/class-<classId>.png（ProfessionVisual，战场单位精灵
## 同源）；职业缺图时回退原型占位 key（按阵营稳定），并标 portrait_placeholder。
static func portrait_for(unit: Dictionary) -> Dictionary:
	var class_id := StringName(unit.get(&"classId", unit.get(&"class_id", &"")))
	if ProfessionVisualScript.portrait_exists(class_id):
		return {"portrait": ProfessionVisualScript.portrait_path(class_id), "portrait_placeholder": false}
	return {"portrait": String(PLACEHOLDER_PORTRAIT.get(team_of(unit), "elwin")), "portrait_placeholder": true}


## HUD 行动序列用单位摘要。
static func unit_hud_model(unit: Dictionary) -> Dictionary:
	var portrait := portrait_for(unit)
	return {
		"id": String(unit.get(&"id", "")),
		"name": String(unit.get(&"name", "")),
		"class_name": class_name_of(unit),
		"level": int(unit.get(&"level", 1)),
		"hp": int(unit.get(&"hp", 0)),
		"max_hp": int(EquipmentDataScript.capacity_hp(unit)),
		"team": team_of(unit),
		"acted": bool(unit.get(&"hasActed", false)),
		"dead": bool(unit.get(&"isDead", false)),
		"deployed": true,
		"portrait": portrait.portrait,
		"portrait_placeholder": portrait.portrait_placeholder,
	}


## 行动序列：当前阶段阵营（未行动 → 已行动）→ 对方阵营；组内保持 units 原顺序。
static func turn_order_ids(units: Array, phase: StringName) -> Array:
	var own := TEAM_ALLY if phase != &"enemy" else TEAM_ENEMY
	var own_ready: Array = []
	var own_acted: Array = []
	var others: Array = []
	for value: Variant in units:
		if not value is Dictionary:
			continue
		var unit: Dictionary = value
		if bool(unit.get(&"isDead", false)):
			continue
		var id := String(unit.get(&"id", ""))
		var team := team_of(unit)
		if team == own:
			if bool(unit.get(&"hasActed", false)):
				own_acted.append(id)
			else:
				own_ready.append(id)
		else:
			others.append(id)
	var order: Array = []
	order.append_array(own_ready)
	order.append_array(own_acted)
	order.append_array(others)
	return order


## 缩略图：地形格（森林/山地/水域着色）+ 单位点；坐标来自 grid 与 chapter 尺寸。
static func minimap_model(grid, chapter: Dictionary, selected_unit_id: String = "") -> Dictionary:
	var columns := int(chapter.get(&"width", 0)) if not chapter.is_empty() else 0
	var rows := int(chapter.get(&"height", 0)) if not chapter.is_empty() else 0
	if grid != null:
		columns = int(grid.width)
		rows = int(grid.height)
	var cells: Array = []
	if grid != null:
		for y: int in rows:
			for x: int in columns:
				var tile: Dictionary = grid.tile_at(x, y)
				var terrain := ""
				match StringName(tile.get(&"type", &"")):
					&"forest":
						terrain = "forest"
					&"mountain":
						terrain = "mountain"
					&"water":
						terrain = "water"
				var cell := {"x": x, "y": y, "terrain": terrain}
				var unit: Dictionary = grid.unit_at(x, y)
				if not unit.is_empty() and not bool(unit.get(&"isDead", false)):
					cell["team"] = team_of(unit)
					cell["unit_id"] = String(unit.get(&"id", ""))
					cell["selected"] = String(unit.get(&"id", "")) == selected_unit_id
				cells.append(cell)
	return {"columns": maxi(columns, 1), "rows": maxi(rows, 1), "cells": cells}


## 完整 HUD 模型。commands 由 battle.gd 按状态机生成（[{id,label,icon,enabled}]）。
static func hud_model(
	turn,
	grid,
	chapter: Dictionary,
	selected_unit: Dictionary,
	commands: Array,
	can_end_turn: bool,
	can_undo: bool,
	can_host: bool,
	hosting: bool
) -> Dictionary:
	var units: Array = []
	for value: Variant in (turn.units if turn != null else []):
		if value is Dictionary:
			units.append(unit_hud_model(value as Dictionary))
	var phase: StringName = turn.phase if turn != null else &"player"
	var turn_number := int(turn.turn_number) if turn != null else 0
	var selected_id := String(selected_unit.get(&"id", ""))
	var model := {
		"turn": turn_number,
		"phase": phase_label(phase),
		"phase_key": String(phase),
		"objective": objective_text(chapter.get(&"victory", {}) if not chapter.is_empty() else {}, turn_number),
		"units": units,
		"turn_order": turn_order_ids(turn.units if turn != null else [], phase),
		"selected_unit_id": selected_id,
		"commands": commands,
		"minimap": minimap_model(grid, chapter, selected_id),
		"can_end_turn": can_end_turn,
		"can_undo": can_undo,
		"can_host": can_host,
		"hosting": hosting,
	}
	model["forecast"] = {}
	return model


## 指令清单（仅文案与可用性；执行由 battle.gd 状态机决定）。
static func commands_model(
	unit: Dictionary,
	attack_targets: Array,
	has_skills: bool,
	has_items: bool,
	panel_enabled: bool
) -> Array:
	var selected := not unit.is_empty()
	return [
		{"id": CMD_ATTACK, "label": "攻击" if attack_targets.size() != 1 else "攻击（1 目标）",
			"icon": "icon_swords.png", "enabled": selected and not attack_targets.is_empty()},
		{"id": CMD_SKILL, "label": "技能", "icon": "icon_flame.png", "enabled": selected and has_skills},
		{"id": CMD_ITEM, "label": "物品", "icon": "icon_potion.png", "enabled": selected and has_items},
		{"id": CMD_WAIT, "label": "待机", "icon": "icon_shield.png", "enabled": selected},
		{"id": CMD_CANCEL, "label": "取消", "icon": "icon_close.png", "enabled": selected},
		{"id": CMD_PANEL, "label": "情报面板", "icon": "icon_scroll.png", "enabled": panel_enabled},
	]


static func _terrain_model(grid, unit: Dictionary) -> Dictionary:
	var pos: Vector2i = unit.get(&"position", Vector2i.ZERO)
	var tile: Dictionary = grid.tile_at(pos.x, pos.y) if grid != null else {}
	var type_name := StringName(tile.get(&"type", &"plain"))
	return {
		"name": String(CampaignAdapter.TERRAIN_LABELS.get(type_name, type_name)),
		"def": int(tile.get(&"def_bonus", 0)),
		"avoid": int(tile.get(&"avoid_bonus", 0)),
	}


static func _combatant_model(grid, unit: Dictionary, damage: int, hit: int, crit: int, remaining_hp: int) -> Dictionary:
	var weapon: Dictionary = WeaponDataScript.unit_weapon(unit)
	var hp := int(unit.get(&"hp", 0))
	var portrait := portrait_for(unit)
	return {
		"id": String(unit.get(&"id", "")),
		"name": String(unit.get(&"name", "")),
		"class_name": class_name_of(unit),
		"level": int(unit.get(&"level", 1)),
		"hp": hp,
		"max_hp": int(EquipmentDataScript.capacity_hp(unit)),
		"mp": int(unit.get(&"mp", 0)),
		"max_mp": int(EquipmentDataScript.capacity_mp(unit)),
		"remaining_hp": remaining_hp,
		"damage": damage,
		"hit": hit,
		"crit": crit,
		"weapon": String(weapon.get(&"name", "")),
		"portrait": portrait.portrait,
		"portrait_placeholder": portrait.portrait_placeholder,
		"terrain": _terrain_model(grid, unit),
		"skills": skills_model(unit),
		"skills_empty_text": "战技待接入",
	}


## 技能类型 → 原型 UI 图标文件名（仅外观；真实技能纹理见 icon_texture / icon_id）。
const SKILL_TYPE_ICONS := {
	"damage": "icon_flame.png", "aoe": "icon_vortex.png", "heal": "icon_heart.png",
	"buff": "icon_crystal.png", "debuff": "icon_skull.png",
}


## 战技槽展示映射（仅展示，不参与结算）：真实已拥有技能 SkillData.owned_skills(unit)，
## 可用性沿用 SkillData.usable_skills 口径（MP / 冷却）并给禁用原因；确认预览阶段
## 不提供切换技能的状态机入口，selectable=false（UI 禁用并提示经战技菜单选择）。
static func skills_model(unit: Dictionary) -> Array:
	var out: Array = []
	var usable_ids: Array = []
	for usable_value: Variant in SkillData.usable_skills(unit):
		usable_ids.append(String((usable_value as Dictionary).get(&"id", "")))
	var cooldowns: Dictionary = unit.get(&"skillCooldowns", {})
	for skill_value: Variant in SkillData.owned_skills(unit):
		var sk: Dictionary = skill_value
		var sid := String(sk.get(&"id", ""))
		var cooldown_left := int(cooldowns.get(StringName(sid), 0))
		var mp_cost := int(sk.get(&"mpCost", 0))
		var reason := ""
		if cooldown_left > 0:
			reason = "冷却 %d 回合" % cooldown_left
		elif mp_cost > int(unit.get(&"mp", 0)):
			reason = "MP 不足（需 %d）" % mp_cost
		out.append({
			"id": sid,
			"name": String(sk.get(&"name", sid)),
			"type": String(sk.get(&"type", "")),
			"icon": SKILL_TYPE_ICONS.get(String(sk.get(&"type", "")), "icon_crystal.png"),
			"icon_id": String(sk.get(&"iconId", "")),
			"icon_texture": SkillData.skill_icon(StringName(sid)),
			"mp_cost": mp_cost,
			"cooldown": int(sk.get(&"cooldown", 0)),
			"cooldown_left": cooldown_left,
			"range": (sk.get(&"range", []) as Array).duplicate(),
			"power": int(sk.get(&"power", 0)),
			"desc": String(sk.get(&"desc", "")),
			"usable": usable_ids.has(sid),
			"disabled_reason": reason,
			"selectable": false,
			"select_hint": "确认预览阶段不可切换战技：请取消后经左侧战技菜单选择",
		})
	return out


## 普通攻击预测 → 底部预测条模型。prev 必须是 CombatSystem.preview 的权威结果；
## can_attack=true 时显示「攻击交锋」确认键（battle.gd 走 confirm_attack 立即结算）。
## 余量 HP 严格按结算内核 CombatSystem.execute 的攻击序列逐步推演（假定全部命中、不含必杀）：
##   ① 攻方首击 → 目标倒下即结束（无反击/追击/夹击）
##   ② 目标存活且守方射程覆盖攻方（法杖不构成反击；0 伤害反击仍是反击）→ 反击一次 → 攻方倒下即结束
##      （execute 只实现攻方追击，未实现守方追击：preview.defenderDouble 不改变守方伤害/余量）
##   ③ 攻方存活且 doubleAttack → 攻方追击
##   ④ 夹击追击按 resolver._apply_pincer 口径：主攻击命中且目标在整场普通交锋后仍存活
##      （target.hp > 0，不额外要求攻方存活）才追加 partner 伤害
static func forecast_combat(attacker: Dictionary, defender: Dictionary, prev: Dictionary, grid, can_attack: bool = true) -> Dictionary:
	var atk_dmg := int(prev.get(&"atkDmg", 0))
	var def_dmg := int(prev.get(&"defDmg", 0))
	var double_attack := bool(prev.get(&"doubleAttack", false))
	var pincer: Dictionary = prev.get(&"pincer", {})
	var pincer_active := bool(pincer.get(&"active", false))
	var pincer_damage := int(pincer.get(&"damage", 0)) if pincer_active else 0
	var def_hp := int(defender.get(&"hp", 0))
	var atk_hp := int(attacker.get(&"hp", 0))
	# 反击可用性与结算内核同口径：CombatSystem.can_counter（守方自身射程覆盖攻方 且 守方非法杖）；
	# 内核对 0 伤害反击仍发出反击 impact，所以这里不以 def_dmg>0 作为反击前提。
	var defender_weapon_type := StringName(WeaponDataScript.unit_weapon(defender).get(&"type", &""))
	var can_counter := CombatSystem.can_counter(attacker, defender)
	var defender_remaining := maxi(0, def_hp - atk_dmg)            # ① 首击
	var first_strike_ko := def_hp > 0 and defender_remaining <= 0
	var attacker_remaining := atk_hp
	if defender_remaining > 0 and can_counter:                      # ② 反击
		attacker_remaining = maxi(0, atk_hp - def_dmg)
	var counter_ko := attacker_remaining <= 0 and atk_hp > 0
	var second_landed := false
	if double_attack and defender_remaining > 0 and attacker_remaining > 0:   # ③ 追击
		defender_remaining = maxi(0, defender_remaining - atk_dmg)
		second_landed = true
	var pincer_applied := pincer_active and defender_remaining > 0     # ④ 夹击追击（target.hp > 0 口径）
	if pincer_applied:
		defender_remaining = maxi(0, defender_remaining - pincer_damage)
	var shown_attacker_damage := atk_dmg * (2 if second_landed else 1) + (pincer_damage if pincer_applied else 0)
	# 守方只反击一次（execute 未实现守方追击）；首击已倒则整场无反击。
	var shown_defender_damage := def_dmg if (can_counter and not first_strike_ko) else 0
	var notes: Array = ["假定命中 · 不含必杀"]
	if first_strike_ko:
		notes.append("首击可击倒 · 无反击")
	if double_attack:
		notes.append("追击 ×2" if second_landed else ("追击（首击已倒则不发生）" if first_strike_ko else "追击（攻方倒下则不发生）"))
	if bool(prev.get(&"atkBackstab", false)):
		notes.append("背击 · 伤害 ×%s" % String.num(FacingRulesScript.BACKSTAB_DAMAGE_MULTIPLIER, 2))
	if pincer_active:
		var partner_name := "友军"
		var partner_id = pincer.get(&"partner_id", null)
		if grid != null and partner_id != null and (grid.units as Dictionary).has(partner_id):
			partner_name = String((grid.units as Dictionary)[partner_id].get(&"name", "友军"))
		if pincer_applied:
			notes.append("夹击追击 · %s" % partner_name)
		else:
			notes.append("夹击候选 · %s（目标已倒，不追击）" % partner_name)
	if int(prev.get(&"atkHit", 0)) >= 100:
		notes.append("必中")
	var advantage := " · ".join(notes)
	var counter_text := "无法反击"
	if first_strike_ko:
		counter_text = "首击击倒 · 目标无法反击"
	elif can_counter:
		counter_text = "反击 命中 %d%% · 伤害 %d" % [int(prev.get(&"defHit", 0)), def_dmg]
		if def_dmg <= 0:
			counter_text += "（无法击穿防御）"
		if counter_ko:
			counter_text += " · ⚠ 反击可能使攻方倒下"
	elif defender_weapon_type == &"staff":
		counter_text = "目标持法杖 · 无法反击"
	elif not CombatSystem._in_range(attacker, defender):
		counter_text = "目标射程不及 · 无法反击"
	var triangle := WeaponDataScript.triangle_modifier(WeaponDataScript.unit_weapon(attacker).get(&"type", &""), defender_weapon_type)
	var model := {
		"attacker": _combatant_model(grid, attacker, shown_attacker_damage, int(prev.get(&"atkHit", 0)), int(prev.get(&"atkCrit", 0)), attacker_remaining),
		"defender": _combatant_model(grid, defender, shown_defender_damage, int(prev.get(&"defHit", 0)) if can_counter else 0, 0, defender_remaining),
		"can_attack": can_attack,
		"can_change_weapon": false,
		"advantage_text": advantage,
		"counter_text": counter_text,
		"triangle": triangle,
		"pincer_damage": pincer_damage if pincer_applied else 0,
		"attack_label": "攻击交锋",
		"assumption_text": "假定全部命中，不含必杀",
		"kind": "combat",
		"pincer_applied": pincer_applied,
		"first_strike_ko": first_strike_ko,
		"counter_ko": counter_ko,
		"second_strike_landed": second_landed,
	}
	return model


## 技能预测 → 预测条模型。skill_preview 必须是 SkillSystem.preview 的权威结果。
static func forecast_skill(caster: Dictionary, target: Dictionary, skill_id: StringName, skill_preview: Dictionary, grid) -> Dictionary:
	var skill: Dictionary = SkillData.get_skill(skill_id)
	var hp_delta := int(skill_preview.get(&"hp_delta", 0))
	var hit := int(skill_preview.get(&"hit", 100))
	var is_heal := hp_delta > 0
	var target_hp := int(target.get(&"hp", 0))
	var target_remaining := target_hp
	if is_heal:
		target_remaining = mini(int(EquipmentDataScript.capacity_hp(target)), target_hp + hp_delta)
	elif hp_delta < 0:
		target_remaining = maxi(0, target_hp + hp_delta)
	var notes: Array = [String(skill_preview.get(&"desc", String(skill.get(&"name", skill_id))))]
	if skill_preview.has(&"buff_desc"):
		notes.append(String(skill_preview[&"buff_desc"]))
	var model := {
		"attacker": _combatant_model(grid, caster, 0, 100, 0, int(caster.get(&"hp", 0))),
		"defender": _combatant_model(grid, target, -hp_delta if not is_heal else 0, hit, 0, target_remaining),
		"can_attack": false,
		"can_change_weapon": false,
		"advantage_text": " · ".join(notes),
		"counter_text": "技能预测 · MP %d" % int(skill.get(&"mpCost", 0)),
		"attack_label": "%s → %s" % [String(skill.get(&"name", skill_id)), String(target.get(&"name", ""))],
		"kind": "skill",
		"heal": is_heal,
	}
	return model
