## srpg_prep_view.gd — 出征名册、三页签与角色检查器；背包网格 + 右栏装备/技能，装备替换走弹层；仅发出请求
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const TABS: Array[Dictionary] = [
	{"id": "deploy", "label": "编队配置", "icon": "icon_flags.png"},
	{"id": "units", "label": "单位", "icon": "icon_shield.png"},
	{"id": "inventory", "label": "背包", "icon": "icon_potion.png"},
]
const STAT_LABELS := {
	"hp": "生命", "mp": "法力", "str": "力量", "mag": "魔力", "skl": "技巧",
	"spd": "速度", "luk": "幸运", "def": "防御", "res": "抗性", "mov": "移动",
}
const EQUIPMENT_SLOT_ORDER: Array[String] = ["weapon", "shield", "staff", "relic"]
const SLOT_ICONS := {
	"weapon": "icon_swords.png", "shield": "icon_shield.png",
	"staff": "icon_crystal.png", "relic": "icon_scroll.png",
}
const SKILL_TYPE_ICONS := {
	"attack": "icon_flame.png", "heal": "icon_heart.png",
	"support": "icon_crystal.png", "debuff": "icon_skull.png",
}
const INVENTORY_CELL_WIDTH := 168
const INVENTORY_CELL_HEIGHT := 76
const INVENTORY_MAX_COLUMNS := 6
const EQUIP_PICKER_WIDTH := 380.0
const EQUIP_PICKER_MAX_HEIGHT := 640.0
const EQUIP_PICKER_LIST_HEIGHT := 260

var _chapter: Label
var _deployment: Label
var _roster: PixelVBox
var _tabs: HFlowContainer
var _tab_content: PixelVBox
var _inspector: PixelVBox
var _launch: SrpgButton
var _party_mp: Label
var _content_transition: Tween
var _inventory_grid: PixelGrid
var _picker_layer: ColorRect
var _picker_frame: Control
var _picker_opener: Control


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
	_tab_content.resized.connect(_update_inventory_columns)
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
	_inventory_grid = null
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


## 背包页签：条目按自适应网格平铺（1–6 列，列数随可用宽度重算）。
func _rebuild_inventory(unit: Dictionary) -> void:
	var items: Variant = model.get("inventory", [])
	if not items is Array or items.is_empty():
		_tab_content.add_child(Ui.placeholder("背包数据未接入"))
		return
	_inventory_grid = Ui.grid(1)
	_inventory_grid.name = "PrepInventoryGrid"
	_inventory_grid.h_gap = ComponentThemeScript.SPACE_MD
	_inventory_grid.v_gap = ComponentThemeScript.SPACE_MD
	_tab_content.add_child(_inventory_grid)
	for value: Variant in items:
		if not value is Dictionary:
			continue
		_inventory_grid.add_child(_make_inventory_cell(value, unit))
	_update_inventory_columns()
	_tab_content.add_child(Ui.label("选择仅发出查询请求；使用由战斗流程确认后落盘。", ComponentThemeScript.SRPG_CAPTION, true))


func _update_inventory_columns() -> void:
	if not is_instance_valid(_inventory_grid) or not _inventory_grid.is_inside_tree():
		return
	var width := _tab_content.size.x
	if width <= 0.0:
		return
	var step := INVENTORY_CELL_WIDTH + _inventory_grid.h_gap
	var columns := clampi(int((width + _inventory_grid.h_gap) / step), 1, INVENTORY_MAX_COLUMNS)
	columns = clampi(columns, 1, maxi(1, _inventory_grid.get_child_count()))
	if _inventory_grid.columns != columns:
		_inventory_grid.columns = columns


func _make_inventory_cell(entry: Dictionary, unit: Dictionary) -> Control:
	var entry_id := str(entry.get("id", ""))
	var button := Ui.button("", "", ComponentThemeScript.SRPG_PICKER_ROW)
	button.name = "SelectEntry_%s" % entry_id
	button.custom_minimum_size = Vector2(INVENTORY_CELL_WIDTH, INVENTORY_CELL_HEIGHT)
	button.tooltip_text = str(entry.get("description", entry.get("desc", "")))
	if button.tooltip_text.is_empty():
		button.tooltip_text = str(entry.get("name", entry_id))
	button.pressed.connect(func() -> void:
		emit_action("prep.select_entry", {"unit_id": str(unit.get("id", "")), "entry_id": entry_id}))
	var margin := PixelMargin.new()
	margin.set_margin_all(8)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	button.add_child(Ui.full_rect(margin))
	var line := Ui.hbox(8)
	line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(line)
	line.add_child(_entry_icon(entry, "icon_potion.png", 40))
	var captions := Ui.vbox(2)
	captions.alignment = BoxContainer.ALIGNMENT_CENTER
	captions.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	line.add_child(captions)
	var name_label := Ui.label(str(entry.get("name", entry_id)))
	name_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	captions.add_child(name_label)
	captions.add_child(Ui.label(_inventory_caption(entry), ComponentThemeScript.SRPG_CAPTION))
	return button


func _inventory_caption(entry: Dictionary) -> String:
	var parts: Array[String] = []
	var count := int(entry.get("count", 1))
	if count > 1:
		parts.append("持有 ×%d" % count)
	var max_uses := int(entry.get("max_uses", -1))
	if max_uses > 0:
		parts.append("耐久 %d/%d" % [maxi(int(entry.get("uses", 0)), 0), max_uses])
	if parts.is_empty():
		parts.append(str(entry.get("type", "物品")))
	return " · ".join(parts)


func _entry_icon(entry: Dictionary, fallback_file: String, extent: int) -> TextureRect:
	var art := Ui.icon(fallback_file, UIThemeScript.SRPG_DARK_GOLD, extent)
	var icon: Variant = entry.get("icon", null)
	if icon is Texture2D:
		art.texture = icon
		art.self_modulate = Color.WHITE
		art.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	return art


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
	_inspector.add_child(Ui.divider("divider_08.png"))
	_add_equipment_section(unit)
	_inspector.add_child(Ui.divider("divider_08.png"))
	_add_skill_section(unit)


## 右栏装备区：四槽一行横向图标，点击打开替换弹层。
func _add_equipment_section(unit: Dictionary) -> void:
	var header := Ui.hbox(8)
	_inspector.add_child(header)
	header.add_child(Ui.icon("icon_swords.png"))
	var title := Ui.label("装备", ComponentThemeScript.SRPG_GOLD)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(title)
	header.add_child(Ui.label("点击替换", ComponentThemeScript.SRPG_CAPTION))
	var equipment: Variant = unit.get("equipment", {})
	if not equipment is Dictionary or equipment.is_empty():
		_inspector.add_child(Ui.placeholder("装备数据未接入"))
		return
	var row := Ui.hbox(8)
	row.alignment = BoxContainer.ALIGNMENT_CENTER
	_inspector.add_child(row)
	for slot: String in _equipment_slots(equipment):
		var entry: Variant = equipment.get(slot, {})
		if not entry is Dictionary:
			entry = {}
		row.add_child(_make_slot_stack(slot, entry, unit))


func _equipment_slots(equipment: Dictionary) -> Array[String]:
	var slots: Array[String] = []
	for slot: String in EQUIPMENT_SLOT_ORDER:
		if equipment.has(slot):
			slots.append(slot)
	for key: Variant in equipment:
		var slot := str(key)
		if not slots.has(slot):
			slots.append(slot)
	return slots


func _make_slot_stack(slot: String, entry: Dictionary, unit: Dictionary) -> Control:
	var stack := Ui.vbox(4)
	stack.alignment = BoxContainer.ALIGNMENT_CENTER
	var slot_label := str(entry.get("slot_label", slot))
	var button := Ui.button("", "", ComponentThemeScript.SRPG_ICON_BUTTON)
	button.name = "PrepSlot_%s" % slot
	button.custom_minimum_size = Vector2(48, 48)
	var equipped_id := str(entry.get("id", ""))
	var current_name := str(entry.get("name", ""))
	if current_name.is_empty() or current_name == "（未装备）":
		current_name = "空槽"
	button.tooltip_text = "%s：%s\n%s" % [slot_label, current_name,
		"点击选择替换装备" if not equipped_id.is_empty() else "点击选择装备"]
	button.pressed.connect(func() -> void: _open_equipment_picker(slot, unit, button))
	var art := _entry_icon(entry, str(SLOT_ICONS.get(slot, "icon_scroll.png")), 32)
	art.name = "PrepSlotIcon_%s" % slot
	if equipped_id.is_empty():
		art.self_modulate = Color(UIThemeScript.SRPG_PARCHMENT, 0.45)
	var margin := PixelMargin.new()
	margin.set_margin_all(6)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	button.add_child(Ui.full_rect(margin))
	margin.add_child(art)
	stack.add_child(button)
	var caption := Ui.label(slot_label, ComponentThemeScript.SRPG_CAPTION)
	caption.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	stack.add_child(caption)
	return stack


## 右栏技能区：左图标右信息的只读列表。
func _add_skill_section(unit: Dictionary) -> void:
	var header := Ui.hbox(8)
	_inspector.add_child(header)
	header.add_child(Ui.icon("icon_flame.png"))
	var title := Ui.label("技能", ComponentThemeScript.SRPG_GOLD)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(title)
	var skills: Variant = unit.get("skills", [])
	if not skills is Array or skills.is_empty():
		header.add_child(Ui.label("0 项", ComponentThemeScript.SRPG_CAPTION))
		_inspector.add_child(Ui.placeholder("技能数据未接入"))
		return
	header.add_child(Ui.label("%d 项" % skills.size(), ComponentThemeScript.SRPG_CAPTION))
	for value: Variant in skills:
		if value is Dictionary:
			_inspector.add_child(_make_skill_row(value))
		else:
			_inspector.add_child(Ui.label(str(value), ComponentThemeScript.SRPG_TEXT))


func _make_skill_row(skill: Dictionary) -> Control:
	var card := Ui.info_card(Color(UIThemeScript.SRPG_PARCHMENT, 0.12), 1, 8)
	card.name = "PrepSkillRow_%s" % str(skill.get("id", ""))
	var body := Ui.hbox(8)
	card.add_child(body)
	body.add_child(_entry_icon(skill, str(SKILL_TYPE_ICONS.get(str(skill.get("type", "")), "icon_scroll.png")), 32))
	var info := Ui.vbox(2)
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	body.add_child(info)
	var title_row := Ui.hbox()
	info.add_child(title_row)
	var name_label := Ui.label(str(skill.get("name", "")))
	name_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	name_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title_row.add_child(name_label)
	title_row.add_child(Ui.label(_skill_caption(skill), ComponentThemeScript.SRPG_GOLD))
	var desc := Ui.label(str(skill.get("desc", "")), ComponentThemeScript.SRPG_CAPTION, true)
	desc.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	desc.max_lines_visible = 2
	desc.tooltip_text = desc.text
	info.add_child(desc)
	return card


func _skill_caption(skill: Dictionary) -> String:
	var parts: Array[String] = []
	var mp := int(skill.get("mp_cost", 0))
	if mp > 0:
		parts.append("MP %d" % mp)
	var cooldown := int(skill.get("cooldown", 0))
	if cooldown > 0:
		parts.append("冷却 %d" % cooldown)
	var range_value: Variant = skill.get("range", null)
	if range_value is Array and not (range_value as Array).is_empty():
		var values: Array = range_value
		if values.size() >= 2 and str(values[0]) == str(values[1]):
			parts.append("射程 %s" % str(values[0]))
		elif values.size() >= 2:
			parts.append("射程 %s-%s" % [str(values[0]), str(values[1])])
		else:
			parts.append("射程 %s" % str(values[0]))
	if parts.is_empty():
		parts.append(str(skill.get("type", "技能")))
	return " · ".join(parts)


## 装备替换弹层：全屏遮罩 + 居中选择面板；卸下/装备行均只发请求并关闭弹层。
func _open_equipment_picker(slot: String, unit: Dictionary, opener: Control = null) -> void:
	_close_equipment_picker()
	var unit_id := str(unit.get("id", ""))
	var equipment: Variant = unit.get("equipment", {})
	var current: Dictionary = {}
	if equipment is Dictionary and equipment.has(slot) and equipment.get(slot) is Dictionary:
		current = equipment.get(slot)
	var slot_label := str(current.get("slot_label", slot))
	var current_id := str(current.get("id", ""))
	var current_name := str(current.get("name", ""))
	if current_name.is_empty() or current_name == "（未装备）":
		current_name = "空槽"
	var layer := ColorRect.new()
	layer.name = "PrepEquipPicker"
	layer.color = Color(UIThemeScript.SRPG_DEEP_INK, 0.74)
	layer.mouse_filter = Control.MOUSE_FILTER_STOP
	layer.mouse_force_pass_scroll_events = false
	add_child(Ui.full_rect(layer))
	layer.gui_input.connect(_on_picker_layer_input)
	_picker_layer = layer
	_picker_opener = opener if opener != null and is_instance_valid(opener) else null
	var frame := Ui.frame(ComponentThemeScript.SRPG_PICKER_PANEL, ComponentThemeScript.SRPG_PANEL_BG, ComponentThemeScript.SPACE_MD)
	frame.name = "PrepEquipPickerPanel"
	layer.add_child(frame)
	_picker_frame = frame
	var fit := func() -> void:
		var available := layer.size - Vector2.ONE * (2.0 * ComponentThemeScript.SRPG_SCREEN_MARGIN)
		frame.size = available.clamp(Vector2.ZERO, Vector2(EQUIP_PICKER_WIDTH, EQUIP_PICKER_MAX_HEIGHT))
		frame.position = (layer.size - frame.size) * 0.5
	layer.resized.connect(fit)
	fit.call()
	var content := frame.get_content_slot()
	var header := Ui.hbox(8)
	content.add_child(header)
	header.add_child(Ui.icon(str(SLOT_ICONS.get(slot, "icon_scroll.png"))))
	var title := Ui.label("%s · 替换装备" % slot_label, ComponentThemeScript.SRPG_GOLD)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	header.add_child(title)
	var close := Ui.button("", "icon_close.png", ComponentThemeScript.SRPG_ICON_BUTTON)
	close.name = "PrepPickerClose"
	close.custom_minimum_size.x = ComponentThemeScript.SRPG_PLAQUE_HEIGHT
	close.tooltip_text = "关闭装备选择"
	close.pressed.connect(_close_equipment_picker)
	header.add_child(close)
	content.add_child(Ui.label("%s · 当前：%s" % [str(unit.get("name", "未命名")), current_name], ComponentThemeScript.SRPG_CAPTION, true))
	content.add_child(Ui.divider())
	var scroll := Ui.scroll()
	scroll.name = "PrepPickerScroll"
	scroll.custom_minimum_size.y = EQUIP_PICKER_LIST_HEIGHT
	content.add_child(scroll)
	var list := Ui.vbox()
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(list)
	if not current_id.is_empty():
		var unequip := Ui.button("卸下当前装备", "", ComponentThemeScript.SRPG_PLAQUE_DANGER)
		unequip.name = "PrepPickerUnequip"
		unequip.tooltip_text = "%s · %s" % [slot_label, current_name]
		unequip.disabled = not bool(current.get("can_unequip", true))
		unequip.pressed.connect(func() -> void:
			_close_equipment_picker()
			emit_action("prep.unequip", {"unit_id": unit_id, "slot": slot}))
		list.add_child(unequip)
	var catalog: Variant = unit.get("catalog", model.get("catalog", []))
	var shown := 0
	if catalog is Array:
		for value: Variant in catalog:
			if not value is Dictionary:
				continue
			var entry: Dictionary = value
			var entry_slot := str(entry.get("slot", ""))
			if not entry_slot.is_empty() and entry_slot != slot:
				continue
			list.add_child(_make_picker_row(entry, unit_id))
			shown += 1
	if shown == 0 and current_id.is_empty():
		list.add_child(Ui.placeholder("该槽位暂无可选装备"))
	close.call_deferred("grab_focus")


func _make_picker_row(entry: Dictionary, unit_id: String) -> Control:
	var entry_id := str(entry.get("id", ""))
	var equipped := bool(entry.get("equipped", false))
	var can_equip := bool(entry.get("can_equip", false))
	var status_text := "可装备"
	var status_variation: StringName = ComponentThemeScript.SRPG_GOLD
	var button := Ui.button("", "", ComponentThemeScript.SRPG_PICKER_ROW)
	button.name = "PrepPick_%s" % entry_id
	button.custom_minimum_size.y = 48
	button.disabled = equipped or not can_equip
	if equipped:
		status_text = "已装备"
		status_variation = ComponentThemeScript.SRPG_GREEN
	elif not can_equip:
		status_text = "不可装备"
		status_variation = ComponentThemeScript.SRPG_MUTED
	button.tooltip_text = str(entry.get("reason", "")) if not can_equip else str(entry.get("description", entry.get("desc", "")))
	button.pressed.connect(func() -> void:
		_close_equipment_picker()
		emit_action("prep.equip", {"unit_id": unit_id, "entry_id": entry_id}))
	var margin := PixelMargin.new()
	margin.set_margin_all(8)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	button.add_child(Ui.full_rect(margin))
	var line := Ui.hbox(8)
	line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(line)
	line.add_child(_entry_icon(entry, str(SLOT_ICONS.get(str(entry.get("slot", "")), "icon_swords.png")), 30))
	var name_label := Ui.label(str(entry.get("name", entry_id)))
	name_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	name_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	line.add_child(name_label)
	var status := Ui.label(status_text, status_variation)
	status.custom_minimum_size.x = 68
	status.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	line.add_child(status)
	return button


func _close_equipment_picker() -> void:
	var opener := _picker_opener
	_picker_opener = null
	if is_instance_valid(_picker_layer):
		var layer := _picker_layer
		_picker_layer = null
		_picker_frame = null
		layer.queue_free()
	if opener != null and is_instance_valid(opener) and opener.is_inside_tree():
		opener.call_deferred("grab_focus")


func _on_picker_layer_input(event: InputEvent) -> void:
	if not is_instance_valid(_picker_layer) or not is_instance_valid(_picker_frame):
		return
	if event is InputEventMouseButton and event.pressed:
		var click := event as InputEventMouseButton
		if not _picker_frame.get_global_rect().has_point(click.global_position):
			_close_equipment_picker()


func _unhandled_input(event: InputEvent) -> void:
	if _picker_layer == null or not visible:
		return
	if event.is_action_pressed(&"ui_cancel"):
		_close_equipment_picker()
		get_viewport().set_input_as_handled()


func _notification(what: int) -> void:
	if what == NOTIFICATION_VISIBILITY_CHANGED and not visible:
		_close_equipment_picker()


func _exit_tree() -> void:
	_close_equipment_picker()
	super._exit_tree()


func _add_meter(caption: String, current: Variant, maximum: Variant, skin: StringName) -> void:
	var labels := Ui.hbox()
	_inspector.add_child(labels)
	labels.add_child(Ui.label(caption, ComponentThemeScript.SRPG_CAPTION))
	labels.add_child(Ui.spacer(false))
	labels.add_child(Ui.label("%s / %s" % [str(current), str(maximum)]))
	_inspector.add_child(Ui.progress(float(current), float(maximum), skin))
