## town_bubble.gd — 自由漫步 NPC 头顶对白气泡（纯表现件）
##
## 计时、条件匹配与组选择在 town_bubbles.gd（调度器）；本控件只负责呈现：
## - 长文换行：文本超过宽度上限折行（autowrap），短文按自然宽度收缩不占满
##   （长→短用 reset_size 清掉 PanelContainer 的最小尺寸缓存）；
## - 头顶跟随：每帧把气泡底边中心对齐发件人「可见头顶」的屏幕投影，
##   漫步或相机移动时跟随真实发件人；发件人移出精确视口或转到相机背面
##   时隐藏（回到视野自动恢复）；可见性判断与调度器共用
##   head_anchor_visible（见下），镜头内外一个口径；
## - 忽略一切输入（MOUSE_FILTER_IGNORE 全链），不抢地块点击 / 焦点 / 命中测试；
## - 显示抑制（交谈互斥 / 输入被模态挡住 / 场景隐藏）在 _process 逐帧自判，
##   只影响可见性、不碰调度器的消息时序（时序冻结由 town_bubbles.tick 承担）。
## 直接挂在 town（Node2D）子树内随场景可见性级联；不用 CanvasLayer（会脱离
## 场景可见性树）。面板复用组件库 PixelPanel 主题变体（token 取色，不自建
## StyleBox），尾巴颜色取面板底色同源 token。
extends PanelContainer

const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const UIThemeScript = preload("res://scripts/ui/ui_theme.gd")
## 长文换行的文本宽度上限（像素；不含卡片内边距）。
const MAX_TEXT_WIDTH := 240.0
## 尾巴高度（像素）：气泡底边与头顶锚点之间留出的间隙。
const TAIL_HEIGHT := 10.0

## campaign_town 引用（动态读取 _talking / input_blocked / 可见性做抑制）。
var town: Node
## 调度器态：当前有一条消息要显示；被抑制时保留消息内容、只藏画面。
var displayed := false:
	set(value):
		displayed = value
		_refresh()
var camera: Camera3D
var speaker: UnitSprite3D
var _label: Label
var _tail: Polygon2D


func _init() -> void:
	name = "TownBubble"
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	z_index = 50
	theme = ComponentThemeScript.create()
	theme_type_variation = ComponentThemeScript.PANEL_VARIATION
	_label = Label.new()
	_label.name = "BubbleText"
	_label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	# 按全文排版后再逐字显示，避免打字时换行和气泡尺寸跳动。
	_label.visible_characters_behavior = TextServer.VC_CHARS_AFTER_SHAPING
	_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_label.add_theme_font_size_override("font_size", ComponentThemeScript.FONT_BODY)
	_label.add_theme_color_override("font_color", UIThemeScript.TEXT_MAIN)
	add_child(_label)
	_tail = Polygon2D.new()
	_tail.polygon = PackedVector2Array([Vector2.ZERO, Vector2(20, 0), Vector2(10, TAIL_HEIGHT)])
	_tail.color = UIThemeScript.HELP_BG
	add_child(_tail)
	resized.connect(func() -> void:
		_tail.position = Vector2(size.x * 0.5 - 10.0, size.y - 1.0))


func _process(_delta: float) -> void:
	_refresh()


func bubble_text() -> String:
	return _label.text


## 显示一条消息：先把折行宽度钉到「自然宽度封顶 MAX_TEXT_WIDTH」再换文本。
## Label 的折行最小高度按 max(custom_minimum_size.x, size.x) 的宽度计算：先换文本
## 会在旧宽度（短文后可能只剩 1px）下折出十几行的过高最小高度。随后
## reset_size 会把 Label 重排到钉住的宽度上，但 PanelContainer 的最小尺寸缓存
## 不一定会同步跟进（读到旧值就会把面板顶到 361px 下不来）——因此显式读回
## Label 的真实最小高度并钉进 custom_minimum_size（写路径保证缓存向上失效），
## 最后直接把面板尺寸落定到综合最小值：不依赖延迟一帧的容器重排，首个渲染
## 帧就是正确高度，长短切换不闪大、不错位、不截断。
func show_text(text: String, p_speaker: UnitSprite3D, p_camera: Camera3D) -> void:
	speaker = p_speaker
	camera = p_camera
	var font_size: int = _label.get_theme_font_size("font_size")
	var natural: float = _label.get_theme_font("font").get_string_size(
		text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x
	var text_width: float = minf(natural, MAX_TEXT_WIDTH)
	_label.custom_minimum_size = Vector2(text_width, 0.0)
	_label.text = text
	_label.visible_characters = 1
	reset_size()
	var label_min: Vector2 = _label.get_minimum_size()
	_label.custom_minimum_size = Vector2(text_width, label_min.y)
	size = get_combined_minimum_size()


func reveal_text(progress: float) -> void:
	var count := _label.text.length()
	_label.visible_characters = mini(count, 1 + floori(count * progress))


func _refresh() -> void:
	visible = displayed and not _suppressed()
	if visible:
		_follow()


## 显示抑制：交谈互斥（_talking）/ 输入被挡（模态、出征确认）/ 场景隐藏。
func _suppressed() -> bool:
	if town == null or not is_instance_valid(town):
		return true
	if bool(town.get("_talking")):
		return true
	var blocked: Variant = town.get("input_blocked")
	if blocked is Callable and (blocked as Callable).is_valid() and bool((blocked as Callable).call()):
		return true
	return not town.is_visible_in_tree()


## 共用镜头判断：发件人「可见头顶」的屏幕投影是否落在精确视口内（无余量，
## 与 town_bubbles 的触发 / 逐句跳过 / 在播结束判定同一口径）；相机背面与
## 无效引用一律视为不可见。管理器传根窗口 visible_rect 的 size，与本控件
## get_viewport_rect().size 同源（同一根窗口），两边判定完全一致。
static func head_anchor_visible(p_camera: Camera3D, sprite: UnitSprite3D, viewport_size: Vector2) -> bool:
	if sprite == null or not is_instance_valid(sprite) or p_camera == null or not is_instance_valid(p_camera):
		return false
	var head: Vector3 = sprite.global_position + Vector3.UP * sprite.get_head_y()
	if p_camera.is_position_behind(head):
		return false
	var anchor: Vector2 = p_camera.unproject_position(head)
	return anchor.x >= 0.0 and anchor.y >= 0.0 \
		and anchor.x < viewport_size.x and anchor.y < viewport_size.y


## 头顶跟随：气泡底边中心对齐发件人可见头顶的屏幕投影；发件人在相机背面
## 或移出精确视口时临时隐藏，回到视野由下一帧自动恢复。
func _follow() -> void:
	if not head_anchor_visible(camera, speaker, get_viewport_rect().size):
		visible = false
		return
	var anchor: Vector2 = camera.unproject_position(
		speaker.global_position + Vector3.UP * speaker.get_head_y())
	position = Vector2(anchor.x - size.x * 0.5, anchor.y - size.y - TAIL_HEIGHT)
