## srpg_prep_view.gd — 出征名册、五页签与角色检查器；装备/部署仅发出请求
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const TABS: Array[Dictionary] = [
	{"id": "deploy", "label": "编队配置", "icon": "icon_flags.png"},
	{"id": "units", "label": "单位", "icon": "icon_shield.png"},
	{"id": "equipment", "label": "装备", "icon": "icon_swords.png"},
	{"id": "skills", "label": "技能", "icon": "icon_flame.png"},
	{"id": "inventory", "label": "背包", "icon": "icon_potion.png"},
]
const STAT_LABELS := {
	"hp": "生命", "mp": "法力", "str": "力量", "mag": "魔力", "skl": "技巧",
	"spd": "速度", "luk": "幸运", "def": "防御", "res": "抗性", "mov": "移动",
}

var _chapter: Label
var _deployment: Label
var _roster: PixelVBox
var _tabs: HFlowContainer
var _tab_content: PixelVBox
var _inspector: PixelVBox
var _launch: SrpgButton
var _party_mp: Label
var _content_transition: Tween


func _init() -> void:
	super._init()
	screen_id = "prep"
	var margin := Ui.campaign_page_margin()
	margin.margin_top_v = 16
	margin.margin_bottom_v = 16
	add_child(margin)
	var page := Ui.vbox(12)
	margin.add_child(page)
	var header_panel := Ui.frame(ComponentThemeScript.SRPG_PREP_HEADER, ComponentThemeScript.SRPG_PANEL_BG, 12)
	header_panel.custom_minimum_size.y = 76
	page.add_child(header_panel)
	var header := Ui.hbox(12)
	header.size_flags_vertical = Control.SIZE_EXPAND_FILL
	header_panel.get_content_slot().add_child(header)
	header.add_child(Ui.icon("banner_04.png", UIThemeScript.SRPG_DARK_GOLD, 34))
	var titles := Ui.vbox(4)
	titles.alignment = BoxContainer.ALIGNMENT_CENTER
	titles.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(titles)
	titles.add_child(Ui.label("战前整备", ComponentThemeScript.SRPG_GOLD))
	_chapter = Ui.label("", ComponentThemeScript.SRPG_TITLE, true)
	titles.add_child(_chapter)
	var back := Ui.button("返回沙盘", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.pressed.connect(func() -> void: emit_action("prep.back"))
	header.add_child(back)
	var skilltree := Ui.button("星盘", "icon_crystal.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	skilltree.pressed.connect(func() -> void: emit_action("prep.skilltree", {"unit_id": str(model.get("selected_unit_id", ""))}))
	header.add_child(skilltree)
	var shop := Ui.button("商店", "icon_potion.png", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	shop.pressed.connect(func() -> void: emit_action("prep.shop", {"chapter_id": str(model.get("chapter", {}).get("id", ""))}))
	header.add_child(shop)
	_launch = Ui.button("开始出征", "icon_swords.png")
	_launch.name = "PrepLaunchButton"
	_launch.custom_minimum_size = Vector2(180, 52)
	for state: StringName in [&"normal", &"hover", &"pressed", &"hover_pressed", &"disabled"]:
		var plaque := _launch.theme.get_stylebox(state, _launch.skin).duplicate() as StyleBoxTexture
		plaque.content_margin_left = plaque.texture_margin_left
		plaque.content_margin_right = plaque.texture_margin_right
		_launch.add_theme_stylebox_override(state, plaque)
	_launch.pressed.connect(func() -> void: emit_action("prep.launch", {
		"chapter_id": str(model.get("chapter", {}).get("id", "")),
		"unit_ids": _deployed_ids(),
	}))
	header.add_child(_launch)
	var content := Ui.hbox(16)
	content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(content)
	var roster_frame := Ui.frame(ComponentThemeScript.SRPG_PREP_ROSTER, ComponentThemeScript.SRPG_PANEL_BG, 18)
	roster_frame.name = "PrepRoster"
	roster_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(roster_frame)
	var roster_heading := Ui.hbox()
	roster_frame.get_content_slot().add_child(roster_heading)
	roster_heading.add_child(Ui.icon("icon_helmet.png"))
	roster_heading.add_child(Ui.label("出击名册", ComponentThemeScript.SRPG_GOLD))
	roster_heading.add_child(Ui.spacer(false))
	_deployment = Ui.label("", ComponentThemeScript.SRPG_CAPTION)
	roster_heading.add_child(_deployment)
	roster_frame.get_content_slot().add_child(Ui.divider())
	var roster_scroll := Ui.scroll()
	roster_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	roster_frame.get_content_slot().add_child(roster_scroll)
	_roster = Ui.vbox()
	_roster.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	roster_scroll.add_child(_roster)
	var center_frame := Ui.frame(ComponentThemeScript.SRPG_PREP_WORKBENCH, ComponentThemeScript.SRPG_PANEL_BG, 18)
	center_frame.name = "PrepDetail"
	center_frame.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	center_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(center_frame)
	_tabs = HFlowContainer.new()
	_tabs.add_theme_constant_override("h_separation", 8)
	_tabs.add_theme_constant_override("v_separation", 8)
	center_frame.get_content_slot().add_child(_tabs)
	center_frame.get_content_slot().add_child(Ui.divider("divider_02.png"))
	var tab_scroll := Ui.scroll()
	tab_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	center_frame.get_content_slot().add_child(tab_scroll)
	_tab_content = Ui.vbox()
	_tab_content.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	tab_scroll.add_child(_tab_content)
	var inspector_frame := Ui.frame(ComponentThemeScript.SRPG_PREP_INSPECTOR, ComponentThemeScript.SRPG_PANEL_BG, 18)
	inspector_frame.name = "PrepInspector"
	inspector_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(inspector_frame)
	content.resized.connect(func() -> void:
		roster_frame.custom_minimum_size.x = clampf(content.size.x * 0.214, 208.0, 265.0)
		inspector_frame.custom_minimum_size.x = clampf(content.size.x * 0.276, 244.0, 340.0)
	)
	var inspector_scroll := Ui.scroll()
	inspector_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	inspector_frame.get_content_slot().add_child(inspector_scroll)
	_inspector = Ui.vbox()
	_inspector.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	inspector_scroll.add_child(_inspector)
	var footer := Ui.info_card(Color(UIThemeScript.SRPG_LEY_BLUE, 0.35), 1)
	footer.name = "PrepPartyMp"
	page.add_child(footer)
	var footer_content := Ui.hbox(12)
	footer.add_child(footer_content)
	footer_content.add_child(Ui.icon("icon_crystal.png", UIThemeScript.SRPG_LEY_BLUE))
	footer_content.add_child(Ui.label("出击小队法力池", ComponentThemeScript.SRPG_TEXT))
	_party_mp = Ui.label("", ComponentThemeScript.SRPG_BLUE)
	footer_content.add_child(_party_mp)


func animate_in() -> void:
	_finish_content_transition()
	super.animate_in()


func refresh_content(value: Dictionary, reduced: bool) -> void:
	var unit_changed := str(value.get("selected_unit_id", "")) != str(model.get("selected_unit_id", ""))
	var tab_changed := str(value.get("active_tab", "units")) != str(model.get("active_tab", "units"))
	set_model(value)
	reduce_motion = reduced
	if reduce_motion or unit_changed or tab_changed:
		finish_entry_transition()
		_finish_content_transition()
	if reduce_motion or not (unit_changed or tab_changed):
		return
	_content_transition = create_tween().set_parallel()
	_tab_content.modulate.a = 0.0
	_content_transition.tween_property(_tab_content, "modulate:a", 1.0, ComponentThemeScript.SRPG_TRANSITION_SECONDS)
	if unit_changed:
		_inspector.modulate.a = 0.0
		_content_transition.tween_property(_inspector, "modulate:a", 1.0, ComponentThemeScript.SRPG_TRANSITION_SECONDS)


func _finish_content_transition() -> void:
	if _content_transition != null and _content_transition.is_valid():
		_content_transition.kill()
	_tab_content.modulate.a = 1.0
	_inspector.modulate.a = 1.0


func _rebuild() -> void:
	var chapter: Dictionary = model.get("chapter", {})
	_chapter.text = str(chapter.get("name", "未选择章节"))
	if chapter.has("number"):
		_chapter.text = "第 %s 章 · %s" % [str(chapter["number"]), _chapter.text]
	_launch.disabled = not bool(model.get("can_launch", false))
	var selected := _selected_unit()
	_rebuild_roster()
	_rebuild_tabs()
	_rebuild_inspector(selected)
	var count := _deployed_ids().size()
	_deployment.text = "上阵 %d / %s" % [count, str(model.get("deployment_limit", "—"))]
	var current_mp := 0
	var maximum_mp := 0
	for value: Variant in model.get("units", []):
		if value is Dictionary and bool(value.get("deployed", false)):
			current_mp += int(value.get("mp", 0))
			maximum_mp += int(value.get("max_mp", 0))
	_party_mp.text = "可用 MP %d / %d" % [current_mp, maximum_mp]


func _selected_unit() -> Dictionary:
	var selected_id := str(model.get("selected_unit_id", ""))
	var selected: Variant = model.get("selected_unit")
	if selected is Dictionary and not selected.is_empty() and (selected_id.is_empty() or str(selected.get("id", "")) == selected_id):
		return selected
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


## 64px 帧的原生脚点一致。将约 44px 高的有效区域放在预览中心。
func _unit_preview(unit: Dictionary, preview_size := Vector2.ZERO) -> Control:
	var character_id := StringName(unit.get("character_id", ""))
	var frames := FreeCharacterSheet.front_idle_frames(character_id)
	if frames == null:
		return Ui.portrait(str(unit.get("portrait", unit.get("id", ""))), false, "left", true, preview_size)
	var preview := Control.new()
	preview.mouse_filter = Control.MOUSE_FILTER_IGNORE
	preview.clip_contents = true
	preview.custom_minimum_size = preview_size
	var sprite := AnimatedSprite2D.new()
	sprite.name = "IdleSprite"
	sprite.sprite_frames = frames
	sprite.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	sprite.offset.y = -10.0
	preview.add_child(sprite)
	var fit := func() -> void:
		sprite.position = preview.size * 0.5
		sprite.scale = Vector2.ONE * (minf(preview.size.x, preview.size.y) / 44.0)
	preview.resized.connect(fit)
	fit.call()
	sprite.play(&"idle")
	return preview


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
		var skin := ComponentThemeScript.SRPG_ROSTER_SELECTED if selected else ComponentThemeScript.SRPG_ROSTER_ROW
		var button := Ui.button("", "", skin)
		button.name = "PrepUnit_%s" % unit_id
		button.custom_minimum_size.y = 58
		button.tooltip_text = str(unit.get("name", unit_id))
		button.pressed.connect(_select_unit.bind(unit_id))
		_roster.add_child(button)
		var row := Ui.hbox(8)
		row.mouse_filter = Control.MOUSE_FILTER_IGNORE
		button.add_child(row)
		row.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		row.offset_left = 10
		row.offset_right = -8
		var deployed := bool(unit.get("deployed", false))
		var tint := UIThemeScript.SRPG_DARK_GOLD if deployed else Color(UIThemeScript.SRPG_PARCHMENT, 0.45)
		var ring := Ui.icon("ring_04.png", tint, 42)
		ring.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(ring)
		var head := _unit_preview(unit)
		head.name = "PrepRosterPreview_%s" % unit_id
		ring.add_child(head)
		head.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		head.offset_left = 3
		head.offset_top = 3
		head.offset_right = -3
		head.offset_bottom = -3
		head.show_behind_parent = true
		var labels := Ui.vbox(2)
		labels.mouse_filter = Control.MOUSE_FILTER_IGNORE
		labels.alignment = BoxContainer.ALIGNMENT_CENTER
		labels.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(labels)
		var unit_name := Ui.label("%s Lv.%s" % [str(unit.get("name", "未命名")), str(unit.get("level", "—"))])
		unit_name.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		labels.add_child(unit_name)
		var profession := Ui.label(str(unit.get("class_name", "—")), ComponentThemeScript.SRPG_GOLD)
		profession.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		labels.add_child(profession)
		var check := Ui.button("", "", ComponentThemeScript.SRPG_ROSTER_ROW)
		check.name = "DeployCheck_%s" % unit_id
		check.flat = true
		check.custom_minimum_size = Vector2(30, 30)
		check.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		check.disabled = not bool(unit.get("can_change_deployment", true))
		check.tooltip_text = str(model.get("deployment_notice", "切换出击或待命")) if check.disabled else "切换出击或待命"
		check.pressed.connect(func() -> void: emit_action("prep.toggle_deploy", {"unit_id": unit_id}))
		row.add_child(check)
		var check_icon := Ui.icon("checkbox_checked.png" if deployed else "checkbox_unchecked.png", tint, 28)
		check.add_child(Ui.full_rect(check_icon))


func _select_unit(unit_id: String) -> void:
	if str(model.get("selected_unit_id", "")) != unit_id:
		var previous := model
		emit_action("prep.select_unit", {"unit_id": unit_id})
		if is_same(model, previous):
			var next := model.duplicate()
			next["selected_unit_id"] = unit_id
			refresh_content(next, reduce_motion)


func _rebuild_tabs() -> void:
	Ui.clear_children(_tabs)
	Ui.clear_children(_tab_content)
	var active := str(model.get("active_tab", "units"))
	for tab: Dictionary in TABS:
		var tab_id := str(tab["id"])
		var skin := ComponentThemeScript.SRPG_TAB_ACTIVE if tab_id == active else ComponentThemeScript.SRPG_TAB
		var button := Ui.button(str(tab["label"]), str(tab["icon"]), skin)
		button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		button.pressed.connect(func() -> void:
			if tab_id == str(model.get("active_tab", "units")):
				return
			var previous := model
			emit_action("prep.tab", {"tab_id": tab_id})
			if is_same(model, previous):
				var next := model.duplicate()
				next["active_tab"] = tab_id
				refresh_content(next, reduce_motion)
		)
		_tabs.add_child(button)
		if tab_id == active:
			var underline := ColorRect.new()
			underline.color = UIThemeScript.SRPG_DARK_GOLD
			underline.mouse_filter = Control.MOUSE_FILTER_IGNORE
			button.add_child(underline)
			underline.anchor_left = 0.22
			underline.anchor_right = 0.78
			underline.anchor_top = 1.0
			underline.anchor_bottom = 1.0
			underline.offset_top = -5
			underline.offset_bottom = -3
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
	if not stats is Dictionary or stats.is_empty():
		_tab_content.add_child(Ui.placeholder("属性数据未接入"))
		return
	_add_stat_grid(_tab_content, stats)
	var description := str(unit.get("description", ""))
	if not description.is_empty():
		_tab_content.add_child(Ui.label(description, ComponentThemeScript.SRPG_TEXT, true))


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
	var grid := Ui.grid(3)
	var position_index := 0
	_tab_content.add_child(grid)
	for value: Variant in model.get("units", []):
		if not value is Dictionary or not bool(value.get("deployed", false)):
			continue
		var unit: Dictionary = value
		var unit_id := str(unit.get("id", ""))
		var selected := unit_id == str(model.get("selected_unit_id", ""))
		var skin := ComponentThemeScript.SRPG_ROSTER_SELECTED if selected else ComponentThemeScript.SRPG_ROSTER_ROW
		position_index += 1
		var card := Ui.button("", "", skin)
		card.custom_minimum_size.y = 110
		card.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		card.pressed.connect(_select_unit.bind(unit_id))
		grid.add_child(card)
		var body := Ui.vbox(4)
		body.alignment = BoxContainer.ALIGNMENT_CENTER
		body.mouse_filter = Control.MOUSE_FILTER_IGNORE
		card.add_child(Ui.full_rect(body))
		var slot := Ui.label("出击位 %02d" % position_index, ComponentThemeScript.SRPG_GOLD)
		slot.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		body.add_child(slot)
		var portrait := _unit_preview(unit, Vector2(40, 40))
		portrait.name = "PrepDeployPreview_%s" % unit_id
		portrait.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
		body.add_child(portrait)
		var unit_name := Ui.label(str(unit.get("name", "未命名")), ComponentThemeScript.SRPG_TEXT)
		unit_name.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		unit_name.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		body.add_child(unit_name)
	if position_index == 0:
		_tab_content.add_child(Ui.placeholder("暂无出击单位"))
	var notice := str(model.get("deployment_notice", ""))
	if not notice.is_empty():
		_tab_content.add_child(Ui.label(notice, ComponentThemeScript.SRPG_CAPTION, true))


func _add_stat_grid(parent: PixelVBox, stats: Dictionary, columns: int = 4) -> void:
	var grid := Ui.grid(columns)
	grid.h_gap = 6
	grid.v_gap = 6
	parent.add_child(grid)
	for key: Variant in stats:
		var cell := Ui.info_card(Color(UIThemeScript.SRPG_PARCHMENT, 0.12), 1, 6)
		cell.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		grid.add_child(cell)
		var values := Ui.hbox(4)
		cell.add_child(values)
		var caption := Ui.label(str(STAT_LABELS.get(str(key).to_lower(), key)), ComponentThemeScript.SRPG_CAPTION, true)
		caption.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		values.add_child(caption)
		values.add_child(Ui.label(str(stats[key]), ComponentThemeScript.SRPG_TEXT))


func _rebuild_inspector(unit: Dictionary) -> void:
	Ui.clear_children(_inspector)
	if unit.is_empty():
		_inspector.add_child(Ui.placeholder("选择单位查看详情"))
		return
	var portrait_value := str(unit.get("portrait", unit.get("id", "")))
	var portrait_card := Ui.info_card(Color(UIThemeScript.SRPG_DARK_GOLD, 0.22))
	portrait_card.custom_minimum_size.y = 220
	_inspector.add_child(portrait_card)
	var ornament := Ui.icon("frame_02.png", UIThemeScript.SRPG_DARK_GOLD, 0)
	var frame_fit := AspectRatioContainer.new()
	frame_fit.ratio = ornament.texture.get_width() / float(ornament.texture.get_height())
	portrait_card.add_child(frame_fit)
	var portrait_content := Control.new()
	frame_fit.add_child(portrait_content)
	var portrait_window := Control.new()
	portrait_window.name = "PrepInspectorPortraitWindow"
	portrait_window.clip_contents = true
	portrait_content.add_child(Ui.full_rect(portrait_window))
	portrait_window.anchor_left = 0.08
	portrait_window.anchor_top = 0.08
	portrait_window.anchor_right = 0.92
	portrait_window.anchor_bottom = 0.92
	var circle := Ui.icon("magic_circle_04.png", Color(UIThemeScript.SRPG_DARK_GOLD, 0.22), 0)
	portrait_window.add_child(Ui.full_rect(circle))
	var portrait := Ui.portrait(portrait_value, true, "right")
	portrait.name = "PrepInspectorPortrait"
	portrait.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	if portrait.texture == null:
		portrait.texture = Assets.ui_texture("icon_helmet.png")
		portrait.self_modulate = Color(UIThemeScript.SRPG_PARCHMENT, 0.48)
	portrait_window.add_child(Ui.full_rect(portrait))
	ornament.name = "PrepInspectorPortraitFrame"
	portrait_content.add_child(Ui.full_rect(ornament))
	var unit_name := Ui.label(str(unit.get("name", "未命名")), ComponentThemeScript.SRPG_TITLE, true)
	unit_name.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_inspector.add_child(unit_name)
	var profession := Ui.label("%s · Lv.%s" % [str(unit.get("class_name", "—")), str(unit.get("level", "—"))], ComponentThemeScript.SRPG_GOLD, true)
	profession.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_inspector.add_child(profession)
	_inspector.add_child(Ui.divider("divider_08.png"))
	_add_meter("HP 生命", unit.get("hp", 0), unit.get("max_hp", 0), ComponentThemeScript.SRPG_HP_BAR)
	_add_meter("MP 法力", unit.get("mp", 0), unit.get("max_mp", 0), ComponentThemeScript.SRPG_MP_BAR)
	var stats: Variant = unit.get("stats", {})
	if stats is Dictionary and not stats.is_empty():
		_add_stat_grid(_inspector, stats, 2)


func _add_meter(caption: String, current: Variant, maximum: Variant, skin: StringName) -> void:
	var labels := Ui.hbox()
	_inspector.add_child(labels)
	labels.add_child(Ui.label(caption, ComponentThemeScript.SRPG_CAPTION))
	labels.add_child(Ui.spacer(false))
	labels.add_child(Ui.label("%s / %s" % [str(current), str(maximum)]))
	_inspector.add_child(Ui.progress(float(current), float(maximum), skin))
