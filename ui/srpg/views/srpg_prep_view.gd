## srpg_prep_view.gd — 出征名册、五页签与角色检查器；装备/部署仅发出请求
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const TABS: Array[Dictionary] = [
	{"id": "units", "label": "单位", "icon": "icon_shield.png"},
	{"id": "equipment", "label": "装备", "icon": "icon_swords.png"},
	{"id": "skills", "label": "技能", "icon": "icon_flame.png"},
	{"id": "inventory", "label": "背包", "icon": "icon_potion.png"},
	{"id": "deploy", "label": "部署", "icon": "icon_flags.png"},
]

var _chapter: Label
var _deployment: Label
var _roster: PixelVBox
var _tabs: PixelHBox
var _tab_content: PixelVBox
var _inspector: PixelVBox
var _launch: SrpgButton


func _init() -> void:
	super._init()
	screen_id = "prep"
	var margin := PixelMargin.new()
	margin.set_margin_all(ComponentThemeScript.SRPG_SCREEN_MARGIN)
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(margin)
	var page := Ui.vbox(ComponentThemeScript.SPACE_SM)
	margin.add_child(page)
	var header := Ui.hbox()
	page.add_child(header)
	var titles := Ui.vbox(ComponentThemeScript.SPACE_XS)
	header.add_child(titles)
	titles.add_child(Ui.label("出征准备", ComponentThemeScript.SRPG_TITLE))
	_chapter = Ui.label("", ComponentThemeScript.SRPG_GOLD)
	titles.add_child(_chapter)
	header.add_child(Ui.spacer(false))
	_deployment = Ui.label("", ComponentThemeScript.SRPG_CAPTION)
	header.add_child(_deployment)
	var skilltree := Ui.button("星盘", "icon_crystal.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	skilltree.pressed.connect(func() -> void: emit_action("prep.skilltree", {"unit_id": str(model.get("selected_unit_id", ""))}))
	header.add_child(skilltree)
	var shop := Ui.button("商店", "icon_potion.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	shop.pressed.connect(func() -> void: emit_action("prep.shop", {"chapter_id": str(model.get("chapter", {}).get("id", ""))}))
	header.add_child(shop)
	_launch = Ui.button("开始出征", "icon_flags.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	_launch.pressed.connect(func() -> void: emit_action("prep.launch", {
		"chapter_id": str(model.get("chapter", {}).get("id", "")),
		"unit_ids": _deployed_ids(),
	}))
	header.add_child(_launch)
	page.add_child(Ui.divider())
	var content := Ui.hbox(ComponentThemeScript.SPACE_MD)
	content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(content)
	var roster_frame := Ui.frame()
	roster_frame.name = "PrepRoster"
	roster_frame.custom_minimum_size.x = ComponentThemeScript.SRPG_ROSTER_WIDTH
	roster_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(roster_frame)
	var roster_scroll := Ui.scroll()
	roster_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	roster_frame.get_content_slot().add_child(roster_scroll)
	_roster = Ui.vbox()
	_roster.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	roster_scroll.add_child(_roster)
	var center_frame := Ui.frame()
	center_frame.name = "PrepDetail"
	center_frame.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	center_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(center_frame)
	_tabs = Ui.hbox(ComponentThemeScript.SPACE_XS)
	center_frame.get_content_slot().add_child(_tabs)
	center_frame.get_content_slot().add_child(Ui.divider())
	var tab_scroll := Ui.scroll()
	tab_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	center_frame.get_content_slot().add_child(tab_scroll)
	_tab_content = Ui.vbox()
	_tab_content.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	tab_scroll.add_child(_tab_content)
	var inspector_frame := Ui.frame()
	inspector_frame.name = "PrepInspector"
	inspector_frame.custom_minimum_size.x = ComponentThemeScript.SRPG_SIDEBAR_WIDTH
	inspector_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(inspector_frame)
	var inspector_scroll := Ui.scroll()
	inspector_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	inspector_frame.get_content_slot().add_child(inspector_scroll)
	_inspector = Ui.vbox()
	_inspector.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	inspector_scroll.add_child(_inspector)


func _rebuild() -> void:
	var chapter: Dictionary = model.get("chapter", {})
	_chapter.text = str(chapter.get("name", "未选择章节"))
	_launch.disabled = not bool(model.get("can_launch", false))
	var selected := _selected_unit()
	_rebuild_roster()
	_rebuild_tabs()
	_rebuild_inspector(selected)
	var count := _deployed_ids().size()
	_deployment.text = "出战 %d / %s" % [count, str(model.get("deployment_limit", "—"))]


func _selected_unit() -> Dictionary:
	if model.get("selected_unit") is Dictionary and not model.get("selected_unit", {}).is_empty():
		return model["selected_unit"]
	var selected_id := str(model.get("selected_unit_id", ""))
	for value: Variant in model.get("units", []):
		if value is Dictionary and str(value.get("id", "")) == selected_id:
			return value
	return {}


func _deployed_ids() -> Array[String]:
	var ids: Array[String] = []
	for value: Variant in model.get("units", []):
		if value is Dictionary and bool(value.get("deployed", false)):
			ids.append(str(value.get("id", "")))
	return ids


func _rebuild_roster() -> void:
	Ui.clear_children(_roster)
	var units: Array = model.get("units", [])
	if units.is_empty():
		_roster.add_child(Ui.placeholder("暂无可出战单位"))
		return
	for value: Variant in units:
		if not value is Dictionary:
			continue
		var unit: Dictionary = value
		var unit_id := str(unit.get("id", ""))
		var selected := unit_id == str(model.get("selected_unit_id", ""))
		var skin := ComponentThemeScript.SRPG_PLAQUE_BUTTON if selected else ComponentThemeScript.SRPG_PLAQUE_SECONDARY
		var button := Ui.button("", "", skin)
		button.custom_minimum_size.y = ComponentThemeScript.SRPG_RING_HEAD_ACTIVE + ComponentThemeScript.SPACE_SM
		button.tooltip_text = str(unit.get("name", unit_id))
		button.pressed.connect(func() -> void:
			model["selected_unit_id"] = unit_id
			emit_action("prep.select_unit", {"unit_id": unit_id})
			_rebuild()
		)
		_roster.add_child(button)
		var row := Ui.hbox()
		row.mouse_filter = Control.MOUSE_FILTER_IGNORE
		button.add_child(row)
		var head := Ui.portrait(str(unit.get("portrait", unit_id)), false, "left", true, Vector2.ONE * ComponentThemeScript.SRPG_RING_HEAD)
		row.add_child(head)
		var labels := Ui.vbox(ComponentThemeScript.SPACE_XS)
		labels.mouse_filter = Control.MOUSE_FILTER_IGNORE
		row.add_child(labels)
		labels.add_child(Ui.label(str(unit.get("name", "未命名")), ComponentThemeScript.SRPG_TEXT))
		labels.add_child(Ui.label("%s · Lv.%s" % [str(unit.get("class_name", "—")), str(unit.get("level", "—"))], ComponentThemeScript.SRPG_CAPTION))
		labels.add_child(Ui.label("HP %s/%s" % [str(unit.get("hp", "—")), str(unit.get("max_hp", "—"))], ComponentThemeScript.SRPG_CAPTION))
		if bool(unit.get("deployed", false)):
			_roster.add_child(Ui.label("已编入出战", ComponentThemeScript.SRPG_BLUE))


func _rebuild_tabs() -> void:
	Ui.clear_children(_tabs)
	Ui.clear_children(_tab_content)
	var active := str(model.get("active_tab", "units"))
	for tab: Dictionary in TABS:
		var tab_id := str(tab["id"])
		var skin := ComponentThemeScript.SRPG_PLAQUE_BUTTON if tab_id == active else ComponentThemeScript.SRPG_TAB
		var button := Ui.button(str(tab["label"]), str(tab["icon"]), skin)
		button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		button.pressed.connect(func() -> void:
			model["active_tab"] = tab_id
			emit_action("prep.tab", {"tab_id": tab_id})
			_rebuild_tabs()
		)
		_tabs.add_child(button)
	var unit := _selected_unit()
	if unit.is_empty():
		_tab_content.add_child(Ui.placeholder("从名册选择单位"))
		return
	match active:
		"equipment":
			_rebuild_equipment(unit)
		"skills":
			_rebuild_entries(unit.get("skills", []), unit, "技能数据未接入")
		"inventory":
			_rebuild_inventory(unit)
		"deploy":
			_rebuild_deploy()
		_:
			_rebuild_stats(unit)


func _rebuild_stats(unit: Dictionary) -> void:
	_tab_content.add_child(Ui.label("基础属性", ComponentThemeScript.SRPG_GOLD))
	var stats: Variant = unit.get("stats", {})
	if stats is Dictionary and not stats.is_empty():
		var grid := Ui.grid(2)
		_tab_content.add_child(grid)
		for key: Variant in stats:
			grid.add_child(Ui.label(str(key), ComponentThemeScript.SRPG_CAPTION))
			grid.add_child(Ui.label(str(stats[key]), ComponentThemeScript.SRPG_TEXT))
	else:
		_tab_content.add_child(Ui.placeholder("属性数据未接入"))
	_tab_content.add_child(Ui.divider("divider_07.png"))
	_tab_content.add_child(Ui.label(str(unit.get("description", "暂无角色介绍")), ComponentThemeScript.SRPG_TEXT, true))


func _rebuild_equipment(unit: Dictionary) -> void:
	var equipment: Variant = unit.get("equipment", {})
	if equipment is Dictionary and not equipment.is_empty():
		for slot: Variant in equipment:
			var entry: Variant = equipment[slot]
			if not entry is Dictionary:
				continue
			var row := Ui.hbox()
			_tab_content.add_child(row)
			var caption := Ui.label("%s · %s" % [str(entry.get("slot_label", slot)), str(entry.get("name", "空槽"))], ComponentThemeScript.SRPG_TEXT, true)
			caption.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			row.add_child(caption)
			var unequip := Ui.button("卸下", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
			unequip.disabled = str(entry.get("id", "")).is_empty() or not bool(entry.get("can_unequip", true))
			unequip.pressed.connect(func() -> void: emit_action("prep.unequip", {"unit_id": str(unit.get("id", "")), "slot": str(slot)}))
			row.add_child(unequip)
	else:
		_tab_content.add_child(Ui.placeholder("当前装备未接入"))
	_tab_content.add_child(Ui.divider())
	_tab_content.add_child(Ui.label("装备目录", ComponentThemeScript.SRPG_GOLD))
	_rebuild_entries(unit.get("catalog", model.get("inventory", [])), unit, "装备目录未接入", true)


func _rebuild_inventory(unit: Dictionary) -> void:
	_rebuild_entries(model.get("inventory", []), unit, "背包数据未接入")
	_tab_content.add_child(Ui.label("选择仅发出查询请求；装备与卸下均由真实规则确认后落盘。", ComponentThemeScript.SRPG_CAPTION, true))


func _rebuild_entries(items: Variant, unit: Dictionary, empty_text: String, equippable: bool = false) -> void:
	if not items is Array or items.is_empty():
		_tab_content.add_child(Ui.placeholder(empty_text))
		return
	for value: Variant in items:
		if not value is Dictionary:
			_tab_content.add_child(Ui.label(str(value), ComponentThemeScript.SRPG_TEXT))
			continue
		var entry: Dictionary = value
		var entry_id := str(entry.get("id", ""))
		var row := Ui.hbox()
		_tab_content.add_child(row)
		var select := Ui.button(str(entry.get("name", entry_id)), entry.get("icon", entry.get("icon_id", "")), ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
		select.name = "SelectEntry_%s" % entry_id
		select.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		select.pressed.connect(func() -> void: emit_action("prep.select_entry", {"unit_id": str(unit.get("id", "")), "entry_id": entry_id}))
		row.add_child(select)
		if equippable:
			var equip := Ui.button("装备", "", ComponentThemeScript.SRPG_PLAQUE_BUTTON)
			equip.name = "EquipEntry_%s" % entry_id
			equip.disabled = not bool(entry.get("can_equip", false))
			equip.tooltip_text = str(entry.get("reason", "需要真实装备规则确认"))
			equip.pressed.connect(func() -> void: emit_action("prep.equip", {"unit_id": str(unit.get("id", "")), "entry_id": entry_id}))
			row.add_child(equip)
		_tab_content.add_child(Ui.label(str(entry.get("description", entry.get("desc", ""))), ComponentThemeScript.SRPG_CAPTION, true))


func _rebuild_deploy() -> void:
	_tab_content.add_child(Ui.label(str(model.get("deployment_notice", "部署由出征系统确认")), ComponentThemeScript.SRPG_TEXT, true))
	for value: Variant in model.get("units", []):
		if not value is Dictionary:
			continue
		var unit: Dictionary = value
		var button := Ui.button(("%s · " % str(unit.get("name", "未命名"))) + ("撤出" if bool(unit.get("deployed", false)) else "编入"), "icon_flags.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
		button.disabled = not bool(unit.get("can_change_deployment", true))
		button.pressed.connect(func() -> void: emit_action("prep.toggle_deploy", {"unit_id": str(unit.get("id", ""))}))
		_tab_content.add_child(button)
	if model.get("units", []).is_empty():
		_tab_content.add_child(Ui.placeholder("暂无部署数据"))


func _rebuild_simple_list(items: Variant, empty_text: String) -> void:
	if items is Dictionary:
		for key: Variant in items:
			_tab_content.add_child(Ui.label("%s · %s" % [str(key), str(items[key])], ComponentThemeScript.SRPG_TEXT, true))
		if items.is_empty():
			_tab_content.add_child(Ui.placeholder(empty_text))
		return
	if not items is Array or items.is_empty():
		_tab_content.add_child(Ui.placeholder(empty_text))
		return
	for value: Variant in items:
		if value is Dictionary:
			_tab_content.add_child(Ui.label(str(value.get("name", value.get("id", "未命名"))), ComponentThemeScript.SRPG_TEXT))
			_tab_content.add_child(Ui.label(str(value.get("description", "")), ComponentThemeScript.SRPG_CAPTION, true))
		else:
			_tab_content.add_child(Ui.label(str(value), ComponentThemeScript.SRPG_TEXT))


func _rebuild_inspector(unit: Dictionary) -> void:
	Ui.clear_children(_inspector)
	if unit.is_empty():
		_inspector.add_child(Ui.placeholder("角色检查器\n等待名册数据"))
		return
	var portrait_value := str(unit.get("portrait", unit.get("id", "")))
	var head := Ui.portrait(portrait_value, false, "left", true, Vector2.ONE * ComponentThemeScript.SRPG_INSPECTOR_HEAD)
	head.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	_inspector.add_child(head)
	_inspector.add_child(Ui.label(str(unit.get("name", "未命名")), ComponentThemeScript.SRPG_TITLE))
	_inspector.add_child(Ui.label("%s · Lv.%s" % [str(unit.get("class_name", "—")), str(unit.get("level", "—"))], ComponentThemeScript.SRPG_GOLD))
	_inspector.add_child(Ui.label("HP %s/%s" % [str(unit.get("hp", "—")), str(unit.get("max_hp", "—"))], ComponentThemeScript.SRPG_TEXT))
	_inspector.add_child(Ui.progress(float(unit.get("hp", 0)), float(unit.get("max_hp", 1))))
	_inspector.add_child(Ui.label("MP %s/%s" % [str(unit.get("mp", "—")), str(unit.get("max_mp", "—"))], ComponentThemeScript.SRPG_TEXT))
	_inspector.add_child(Ui.progress(float(unit.get("mp", 0)), float(unit.get("max_mp", 1)), ComponentThemeScript.SRPG_MP_BAR))
	var deploy := Ui.button("撤出编队" if bool(unit.get("deployed", false)) else "加入编队", "icon_flags.png", ComponentThemeScript.SRPG_BLADE_BUTTON)
	deploy.disabled = not bool(unit.get("can_change_deployment", true))
	deploy.pressed.connect(func() -> void: emit_action("prep.toggle_deploy", {"unit_id": str(unit.get("id", ""))}))
	_inspector.add_child(deploy)
