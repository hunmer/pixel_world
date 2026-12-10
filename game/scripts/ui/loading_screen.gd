## ui/loading_screen.gd — 全局可共用加载遮罩（project.godot autoload: LoadingScreen）
##
## 全屏加载遮罩，右下角显示五角星进度。
##   LoadingScreen.show_loading()                      # 默认文字「加载中…」
##   LoadingScreen.show_loading("编译地图…")            # 自定义文字
##   await get_tree().process_frame                    # 至少 1-2 帧，让遮罩真正上屏
##   …同步重活…
##   LoadingScreen.hide_loading()
##
## 约定：
##   - show/hide 幂等，重复调用无副作用；hide 后文字复位为默认值。
##   - 默认遮罩只反馈进度。切屏可用 cover_scene 全屏遮盖并拦截鼠标。
##   - 不拥有任何业务状态；失败/取消路径由调用方负责 hide（战斗侧在 battle.gd _exit_tree 兜底）。
extends CanvasLayer

const DEFAULT_TEXT := "加载中…"
const Palette = preload("res://scripts/ui/ui_theme.gd")
const LoadingStar = preload("res://scripts/ui/loading_star.gd")

@onready var _backdrop: ColorRect = $Backdrop
@onready var _label: Label = $LoadingLabel
@onready var _star: LoadingStar = $LoadingStar

var _shown := false
var _pulse_time := 0.0


func _ready() -> void:
	# autoload 常驻：进场即确保隐藏，任何场景（世界探索/标题/战斗）默认无遮罩。
	hide_loading()


## 显示遮罩。text 非空时覆盖当前文字（空串保留现有文字）；重复调用只更新文字。
func show_loading(text := "", cover_scene := false) -> void:
	if not text.is_empty():
		_label.text = text
	_backdrop.color = Palette.SRPG_DEEP_INK if cover_scene else Color(0, 0, 0, 0.55)
	_backdrop.mouse_filter = Control.MOUSE_FILTER_STOP if cover_scene else Control.MOUSE_FILTER_IGNORE
	visible = true
	_shown = true
	set_process(_star.progress < 0.0)


## 隐藏遮罩并复位文字。重复调用为 no-op。
func hide_loading() -> void:
	visible = false
	_shown = false
	set_process(false)
	if _backdrop != null:
		_backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if _label != null:
		_label.text = DEFAULT_TEXT
	if _star != null:
		_star.progress = -1.0
		_star.modulate.a = 1.0
	_pulse_time = 0.0


func set_loading_progress(value: float) -> void:
	_star.progress = clampf(value, 0.0, 1.0)
	_star.modulate.a = 1.0
	set_process(false)


func _process(delta: float) -> void:
	_pulse_time += delta
	_star.modulate.a = 0.70 + 0.30 * cos(_pulse_time * TAU)


## 展示期间修改文字（等价 show_loading 的 text 参数，供长任务分阶段更新）。
func set_loading_text(text: String) -> void:
	if not text.is_empty():
		_label.text = text


## 运行态断言用：是否处于展示态。
func is_loading_shown() -> bool:
	return _shown and visible
