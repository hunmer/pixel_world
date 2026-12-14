## battle/battle_fx.gd — 战斗演出特效（飘字 / 抖动）
##
## 职责：
##   - 通用飘字（伤害红 / 治疗绿 / buff 黄 / 回 MP 蓝，ActionAnim 与物品路径共用）
##   - 单位受击抖动（相机右方向 4 美术像素）
##
## 设计：从 scenes/battle.gd 抽出的 Node（create_tween/await 需要 Node）。
## 不持有父场景引用：grid / unit_sprites 由 battle.gd 在 setup() 注入；
## 单位脚点屏幕坐标（cell_screen_fn）/ 飘字容器（float_container_fn）
## 经 Callable 回交，B1/B2 差异由 battle.gd 的适配方法吸收（与拆分前分支逐行等价）。
##
## 公开 API（battle.gd 调用）：
##   setup(grid, unit_sprites, cell_screen_fn, float_container_fn)
##   spawn_action_float_text(unit_id, text, color, font_size)  # ActionAnim 飘字回调
##   spawn_float_text(u, text, color, font_size)
##   shake_sprite(us)

class_name BattleFx
extends Node

const UIFactoryScript = preload("res://scripts/ui/ui_factory.gd")

## grid 允许 duck-type：真实 GridSystem 或舞台代理网格（只需 units: {id -> unit dict}）。
var grid
var unit_sprites: Dictionary
var impact_cells: Dictionary = {} # 击退后逻辑位置先变，地图飘字仍锚定受击原格。
## 战场局部 cell → 屏幕坐标（默认站立/可见顶面层；battle.gd 的 _float_cell_to_screen）。
var cell_screen_fn: Callable
## 飘字容器（battle_ui.get_float_text_container）。
var float_container_fn: Callable


func setup(
	p_grid,
	p_unit_sprites: Dictionary,
	p_cell_screen_fn: Callable,
	p_float_container_fn: Callable
) -> void:
	grid = p_grid
	unit_sprites = p_unit_sprites
	cell_screen_fn = p_cell_screen_fn
	float_container_fn = p_float_container_fn


## ActionAnim 每个 impact 只回调一次，按权威单位 id 取当前格位，避免重复订阅飘字信号。
func spawn_action_float_text(unit_id: StringName, text: String, color: Color, font_size: int) -> void:
	var unit: Dictionary = grid.units.get(unit_id, {})
	if unit.is_empty():
		return
	if impact_cells.has(unit_id):
		unit = {position = impact_cells[unit_id]}
	spawn_float_text(unit, text, color, font_size)


## 通用飘字（ActionAnim/物品用：伤害红、治疗绿、buff 黄、回 MP 蓝）。
func spawn_float_text(u: Dictionary, text: String, color: Color, font_size: int = 18) -> void:
	var lbl := UIFactoryScript.outline_label(text, font_size, color, 4)
	# 单位脚点由注入的坐标适配投影到屏幕，再抬升 50px。
	var screen: Vector2 = cell_screen_fn.call(u.position.x, u.position.y)
	lbl.position = screen + Vector2(0, -50) - Vector2(20, 30)
	(float_container_fn.call() as CanvasItem).add_child(lbl)
	var tw := create_tween()
	tw.tween_property(lbl, "position:y", lbl.position.y - 30, 0.7)
	tw.parallel().tween_property(lbl, "modulate:a", 0.0, 0.7)
	tw.tween_callback(lbl.queue_free)


func shake_sprite(us: Node3D) -> void:
	# 在相机右方向水平抖动 4 个美术像素。
	var orig: Vector3 = us.global_position
	var camera := get_viewport().get_camera_3d()
	var right := camera.global_basis.x if camera != null else Vector3.RIGHT
	var tw := create_tween()
	for i in range(4):
		tw.tween_property(us, "global_position", orig + right * (4.0 / 32.0) * (1.0 if i % 2 == 0 else -1.0), 0.04)
	tw.tween_property(us, "global_position", orig, 0.04)
