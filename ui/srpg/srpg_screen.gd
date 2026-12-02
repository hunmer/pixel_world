## srpg_screen.gd — SRPG 界面路由；model 注入、action 回传
class_name SrpgScreen
extends Control

signal action_requested(action: String, payload: Dictionary)
signal screen_changed(screen_id: String)

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
const BattleHud = preload("res://ui/srpg/srpg_battle_hud.gd")
const TitleView = preload("res://ui/srpg/views/srpg_title_view.gd")
const NewAdventureView = preload("res://ui/srpg/views/srpg_new_adventure_view.gd")
const WorldmapView = preload("res://ui/srpg/views/srpg_worldmap_view.gd")
const PrepView = preload("res://ui/srpg/views/srpg_prep_view.gd")
const ShopView = preload("res://ui/srpg/views/srpg_shop_view.gd")
const SkilltreeView = preload("res://ui/srpg/views/srpg_skilltree_view.gd")
const DialogueView = preload("res://ui/srpg/views/srpg_dialogue_view.gd")
const ResultsView = preload("res://ui/srpg/views/srpg_results_view.gd")
const SavesView = preload("res://ui/srpg/views/srpg_saves_view.gd")
const SettingsView = preload("res://ui/srpg/views/srpg_settings_view.gd")
const UikitView = preload("res://ui/srpg/views/srpg_uikit_view.gd")

const SCREEN_IDS: Array[String] = ["title", "new_adventure", "worldmap", "prep", "shop", "skilltree", "battle", "dialogue", "results", "saves", "settings", "uikit"]

var _current_screen: String = ""
var _views: Dictionary = {}
var _models: Dictionary = {}
var _background: ColorRect
var transition_enabled: bool = true


func _init() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	theme = ComponentThemeScript.create()


func _ready() -> void:
	if _background != null:
		return
	_background = ColorRect.new()
	_background.color = UIThemeScript.SRPG_DEEP_INK
	_background.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_background.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_background)
	move_child(_background, 0)
	for view: Control in _views.values():
		if view.get_parent() == null:
			_mount_view(view)


func show_screen(id: String, screen_model: Dictionary = {}, refresh: bool = false) -> void:
	if not SCREEN_IDS.has(id):
		push_warning("Unknown SRPG screen: %s" % id)
		return
	_models[id] = screen_model.duplicate(true)
	var view := _ensure_view(id)
	if refresh and id == _current_screen and view is ShopView:
		view.set_model(screen_model)
		screen_changed.emit(id)
		return
	if refresh and id == _current_screen and view is PrepView:
		view.refresh_content(screen_model, not transition_enabled or bool(screen_model.get("reduce_motion", false)))
		view.call_deferred("focus_first")
		screen_changed.emit(id)
		return
	for key: Variant in _views:
		var candidate: Control = _views[key]
		candidate.visible = key == id
		candidate.mouse_filter = Control.MOUSE_FILTER_IGNORE if key != id else Control.MOUSE_FILTER_PASS
	_current_screen = id
	if view.has_method("set_model"):
		view.set_model(screen_model)
	if view.has_method("animate_in"):
		view.set("reduce_motion", not transition_enabled or bool(screen_model.get("reduce_motion", false)))
		view.animate_in()
	elif transition_enabled:
		view.modulate.a = 0.0
		create_tween().tween_property(view, "modulate:a", 1.0, ComponentThemeScript.SRPG_TRANSITION_SECONDS)
	if view.has_method("focus_first"):
		view.call_deferred("focus_first")
	screen_changed.emit(id)


func get_current_screen() -> String:
	return _current_screen


func get_view(id: String) -> Control:
	return _views.get(id) as Control


func get_screen_model(id: String) -> Dictionary:
	return (_models.get(id, {}) as Dictionary).duplicate(true)


func _ensure_view(id: String) -> Control:
	if _views.has(id):
		return _views[id]
	var view: Control
	match id:
		"title": view = TitleView.new()
		"new_adventure": view = NewAdventureView.new()
		"worldmap": view = WorldmapView.new()
		"prep": view = PrepView.new()
		"shop": view = ShopView.new()
		"skilltree": view = SkilltreeView.new()
		"battle": view = BattleHud.new()
		"dialogue": view = DialogueView.new()
		"results": view = ResultsView.new()
		"saves": view = SavesView.new()
		"settings": view = SettingsView.new()
		"uikit": view = UikitView.new()
	view.visible = false
	view.theme = theme
	_views[id] = view
	if is_node_ready():
		_mount_view(view)
	else:
		add_child(view)
	if view.has_signal("action_requested"):
		view.connect("action_requested", _forward_action)
	return view


func _mount_view(view: Control) -> void:
	if view.get_parent() == null:
		add_child(view)
	view.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	view.theme = theme


func _forward_action(action: String, payload: Dictionary) -> void:
	var enriched := payload.duplicate(true)
	if not enriched.has("screen_id"):
		enriched["screen_id"] = _current_screen
	action_requested.emit(action, enriched)
