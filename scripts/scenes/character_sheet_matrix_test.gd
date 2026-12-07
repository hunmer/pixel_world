## 精灵图一览：角色 × 动作对照矩阵。行 = 登记表角色，列 = 基础图集动作行；
## 全场同一时钟播放，每格播完一轮停驻两秒再重播，帧数与清单不符的格子标红，用于快速核对全体角色的动作一致性。
extends SrpgView

const Ui = preload("res://ui/srpg/srpg_ui.gd")
const Palette = preload("res://scripts/ui/ui_theme.gd")
const Sheet = preload("res://scripts/characters/free_character_sheet.gd")

## 基础图集动作行的展示名（与图鉴画廊一致）；其余行显示「动作 NN」。
const RUN_LABELS := {
	Sheet.RUN_DOWN_ROW: "跑步·下",
	Sheet.RUN_LEFT_ROW: "跑步·左",
	Sheet.RUN_UP_ROW: "跑步·上",
}
## 单元格边长 = 64px 原生帧，不缩放（像素完整、列宽一致）。
const CELL := 64

var _grid: PixelGrid
var _summary: Label
var _pause: Button
var _cells: Array[Dictionary] = []
var _coverage: Array[int] = []
var _characters: Array[String] = []
var _rows: Array[Dictionary] = []
var _elapsed := 0.0
var _paused := false


func _ready() -> void:
	_build_page()
	_rebuild_matrix()


func _build_page() -> void:
	var page := Ui.menu_page(self, "精灵图一览", "SHEET MATRIX", Palette.SRPG_LEY_BLUE)
	var info := Ui.hbox(10)
	page.add_child(info)
	_summary = Ui.label("", ComponentThemeScript.SRPG_GOLD)
	_summary.name = "MatrixSummary"
	_summary.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	info.add_child(_summary)
	_pause = Ui.button("暂停", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	_pause.name = "MatrixPause"
	_pause.toggle_mode = true
	_pause.toggled.connect(_on_pause_toggled)
	info.add_child(_pause)
	var panel := Ui.frame()
	panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	page.add_child(panel)
	var scroll := Ui.scroll()
	scroll.name = "SheetMatrixScroll"
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	panel.get_content_slot().add_child(scroll)
	_grid = Ui.grid(1)
	_grid.name = "SheetMatrixGrid"
	_grid.h_gap = 2
	_grid.v_gap = 2
	scroll.add_child(_grid)
	var footer := Ui.hbox()
	page.add_child(footer)
	var back := Ui.button("返回主菜单", "", ComponentThemeScript.SRPG_PLAQUE_SECONDARY)
	back.pressed.connect(_return_to_menu)
	footer.add_child(back)
	footer.add_child(Ui.spacer(false))
	footer.add_child(Ui.label("整列同步：播完一轮停驻 2 秒再重播 · 红色 = 帧数与清单不一致 · Esc 返回", ComponentThemeScript.SRPG_CAPTION))


## 重建矩阵：表头行 + 每角色一行 + 覆盖统计行；列 = 角色名 + 全部动作行。
func _rebuild_matrix() -> void:
	Ui.clear_children(_grid)
	_cells.clear()
	_characters = _sheet_characters()
	_rows = _sheet_rows()
	_grid.columns = 1 + _rows.size()
	_coverage.resize(_rows.size())
	_coverage.fill(0)
	if _characters.is_empty():
		_summary.text = "登记表中没有可用精灵图角色"
		_summary.theme_type_variation = ComponentThemeScript.SRPG_RED
		return
	var mismatches := 0
	_grid.add_child(_column_label("角色", ComponentThemeScript.SRPG_GOLD))
	for entry: Dictionary in _rows:
		_grid.add_child(_column_label(
			"%s\n%d帧" % [str(entry["label"]), int(entry["expected"])],
			ComponentThemeScript.SRPG_GOLD))
	for id: String in _characters:
		var name_label := Ui.label(_display_name(id), ComponentThemeScript.SRPG_CAPTION, true)
		name_label.custom_minimum_size = Vector2(CELL, 0)
		name_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		name_label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		_grid.add_child(name_label)
		for index: int in _rows.size():
			mismatches += _add_cell(id, index)
	_grid.add_child(_column_label("覆盖", ComponentThemeScript.SRPG_GOLD))
	for index: int in _rows.size():
		var covered := _coverage[index] == _characters.size()
		_grid.add_child(_column_label(
			"%d/%d" % [_coverage[index], _characters.size()],
			ComponentThemeScript.SRPG_GOLD if covered else ComponentThemeScript.SRPG_RED))
	var verdict := "全部一致" if mismatches == 0 else "%d 处不一致" % mismatches
	_summary.text = "%d 角色 × %d 动作 · %s" % [_characters.size(), _rows.size(), verdict]
	_summary.theme_type_variation = (
		ComponentThemeScript.SRPG_GOLD if mismatches == 0 else ComponentThemeScript.SRPG_RED)
	set_process(true)


## 单元格：按图集实际能裁出的可用帧循环；帧数与清单不符记一处不一致（含整行动作缺失）。
func _add_cell(character_id: String, row_index: int) -> int:
	var entry: Dictionary = _rows[row_index]
	var row := int(entry["row"])
	var expected := int(entry["expected"])
	var frames: Array[int] = []
	for frame: int in Sheet.valid_frames(row):
		if Sheet.atlas_cell(StringName(character_id), row, frame) != null:
			frames.append(frame)
	var box := Ui.vbox(0)
	box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var sprite := Ui.icon("", Color.WHITE, CELL)
	sprite.name = "MatrixCell_%s_%02d" % [character_id, row]
	sprite.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	if not frames.is_empty():
		sprite.texture = Sheet.atlas_cell(StringName(character_id), row, frames[0])
	box.add_child(sprite)
	var consistent := frames.size() == expected
	var caption := Ui.label(
		"%d帧" % frames.size(),
		ComponentThemeScript.SRPG_MUTED if consistent else ComponentThemeScript.SRPG_RED)
	caption.name = "MatrixFrames_%s_%02d" % [character_id, row]
	caption.custom_minimum_size = Vector2(CELL, 0)
	caption.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(caption)
	_grid.add_child(box)
	if not frames.is_empty():
		_cells.append({
			"rect": sprite, "id": character_id, "row": row, "frames": frames,
			"fps": float(entry["fps"]), "frame": 0,
		})
	if consistent:
		_coverage[row_index] += 1
		return 0
	return 1


## 全场同一时钟推进；每格按自身行 fps 播完一轮后停驻在末帧两秒，再从头重播。
func _process(delta: float) -> void:
	if _paused:
		return
	_elapsed += delta
	for cell: Dictionary in _cells:
		var frames: Array[int] = cell["frames"]
		var index := Sheet.replay_index(_elapsed, frames.size(), float(cell["fps"]))
		if index != int(cell["frame"]):
			cell["frame"] = index
			(cell["rect"] as TextureRect).texture = Sheet.atlas_cell(
				StringName(str(cell["id"])), int(cell["row"]), frames[index])


func _sheet_characters() -> Array[String]:
	var ids: Array[String] = []
	for id: StringName in Sheet.character_ids():
		if Sheet.sheet_exists(id):
			ids.append(String(id))
	return ids


## 基础图集动作行（含帧数与 fps），按行号升序。
func _sheet_rows() -> Array[Dictionary]:
	var rows: Array[Dictionary] = []
	for value: Variant in Sheet.manifest().get("rows", []):
		var spec: Dictionary = value
		var row := int(spec.get("row", -1))
		var expected := Sheet.valid_frames(row).size()
		if row < 0 or expected == 0:
			continue
		rows.append({
			"row": row,
			"label": str(RUN_LABELS.get(row, "动作 %02d" % row)),
			"expected": expected,
			"fps": float(spec.get("fps", 8.0)),
		})
	rows.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a["row"]) < int(b["row"]))
	return rows


func _display_name(id: String) -> String:
	return str(Sheet.character_entry(StringName(id)).get("name_cn", id))


func _column_label(text: String, variation: StringName) -> Label:
	var column := Ui.label(text, variation)
	column.custom_minimum_size = Vector2(CELL, 0)
	column.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	column.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	return column


func _on_pause_toggled(pressed: bool) -> void:
	_paused = pressed
	_pause.text = "继续" if pressed else "暂停"


func _return_to_menu() -> void:
	get_tree().change_scene_to_file("res://scenes/Campaign.tscn")


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_return_to_menu()
