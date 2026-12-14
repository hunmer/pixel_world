## iso/unit_sprite.gd — 真实 3D 等距单位立绘、HP 条与头顶文本
##
## 保留 UnitSprite3D 类名及 setup/update_state/move_along_path/fade_alpha API。
## 立绘、HP 与 Label3D 均进入深度缓冲，统一使用 Camera3D 投影。
## 角色图集优先于职业默认图集，移动使用三向循环。
class_name UnitSprite3D
extends Node3D

const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")
const Sheet = preload("res://scripts/characters/free_character_sheet.gd")
const Animator = preload("res://scripts/characters/free_character_animator.gd")
const SHORT_ATTACK_TIMELINE := [0, 0, 1, 1, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 5]

var unit: Dictionary
var portrait: Sprite3D
var show_profession_icon := false
## 战场本体受光，演出代理和血条仍保持原有亮度。
var portrait_receives_battle_light := false
var battle_sun: DirectionalLight3D
var _board: IsoBoard
var _battle_foot_shadow: Sprite3D
var _hp_bar: Sprite3D
var _name_label: Label3D
var _hp_bar_y: float = 0.06
var _head_y: float = _VISIBLE_TOP_FALLBACK
var _hover_marker: Node3D
var _hover_material: StandardMaterial3D
var _hover_phase := 0.0
var _attack_preview_active := false
var _attack_preview_phase := 0.0
## 上次头顶锚点的立绘签名；换姿态后只更新伤害数字和指针位置。
var _hp_bar_y_key := ""
## 常驻血条默认显示，编辑器中的单位预览可以关闭。
var hold_death_visual := false
var _persistent_bar_visible := true
var _level_fn: Callable = Callable()
# 沉浸舞台模式：独立 SubViewport 相机（纯演出代理）。
var _stage_camera: Camera3D = null
var _stage_visual_facing := Vector3.ZERO
var _character_id: StringName
var _animator: FreeCharacterAnimator
# P3 自定义角色素材：StudioUnitVisual.resolve_frame 的结果（texture/atlas/
# frame_width/frame_height/cols/frame_count/scale/anchor/actions）。setup 前注入；
# 非空时立绘走自定义帧（无动画器），缺失/失败时不注入 → 安全走内置图集路径。
# anchor（render.pivot 解析出的帧内锚点像素）落在单位原点；actions 为声明的
# 动作帧（未声明的姿态回落帧 0，run 按 fps 轮播）。
var _studio_frame: Dictionary = {}
const WeaponVisual = preload("res://scripts/iso/weapon_visual.gd")
var _held: WeaponVisual
var _attack_frame := 0
var _native_pixel_size := 0.0
var _studio_loop_elapsed := 0.0
var _pose: StringName = CharacterSheet.POSE_IDLE
var _has_diagonal_atlas := false
var _diagonal_clip := Vector3i.ZERO
var _pose_elapsed := 0.0
const STEP_SECONDS := 0.18
var strolling := false
var _run_sample := Vector3.INF
var _diagonal_cell := -1
# 世界空间朝向（水平），由相机投影解析成屏幕朝向。
var _facing_world := Vector3(0.0, 0.0, 1.0)
var _last_camera_yaw := 1.0e20
# 头顶状态图标行（buff/debuff → StatusIcons 图标 + 剩余回合数字）。
var _status_badges: UnitStatusBadges = null

const FACTION_COLOR := {
	player = Color(0.376, 0.647, 0.980),
	enemy = Color(0.973, 0.443, 0.443),
	ally = Color(0.290, 0.867, 0.502),
	other = Color(0.984, 0.749, 0.141),
}
const FACTION_NAME := {
	player = "我方",
	enemy = "敌方",
	ally = "友军",
	other = "中立",
}
const _HP_BAR_W := 18
const _HP_BAR_H := 2
const _HP_BAR_TRACK := Color(0.07, 0.07, 0.07)
## 血条与"可见头顶"的间距（像素，32px=1 世界单位）。血条 Y 不再用整张画布高度
## 定位，而是按立绘 alpha 实际可见范围计算。
const _HP_BAR_GAP_PX := 8.0
## 立绘 alpha 扫描阈值（0-255）：低于此视为透明留白/压缩噪声。
const _VISIBLE_ALPHA_MIN := 13
## 无立绘/扫描失败时的头顶兜底高度（世界单位）。
const _VISIBLE_TOP_FALLBACK := 1.0
const _LABEL_Y := 66.0
const _FOOT_SHADOW_LIFT := 0.012

static var _hp_bar_textures: Dictionary = {}
static var _foot_shadow_texture: GradientTexture2D

func _enter_tree() -> void:
	add_to_group("building_occlusion_units")


func setup(p_unit: Dictionary, board: IsoBoard, p_level_fn := Callable()) -> void:
	unit = p_unit
	_board = board
	_level_fn = p_level_fn
	_build_visual()
	if portrait != null:
		_battle_foot_shadow = _add_foot_shadow(IsoProjection.GRID_STEP * 0.8)

## 沉浸舞台代理初始化：坐标走 IsoProjection.grid_to_world(level 0)，
## 相机取舞台 SubViewport 的独立相机；unit 为舞台持有的深拷贝，不写回真实数据。
func setup_stage(p_unit: Dictionary, p_camera: Camera3D, visual_facing := Vector3.ZERO, chapter: Dictionary = {}) -> void:
	unit = p_unit
	_stage_camera = p_camera
	_stage_visual_facing = visual_facing
	_board = null
	_build_visual()
	if portrait != null:
		var shadow := _add_foot_shadow(0.95)
		shadow.scale.y = 0.8
		# 手持层只属于沉浸式舞台代理，随代理一起销毁。
		if portrait.texture.get_size() == Vector2(64, 64):
			var equipment := WeaponVisual.resolve(unit, chapter)
			if not equipment.is_empty():
				_held = WeaponVisual.new()
				_held.setup(equipment, portrait)
				_held.sync(portrait, _pose, 0)

func _add_foot_shadow(diameter: float) -> Sprite3D:
	if _foot_shadow_texture == null:
		var gradient := Gradient.new()
		gradient.colors = PackedColorArray([Color(0.04, 0.05, 0.03, 0.55), Color(0.04, 0.05, 0.03, 0.0)])
		_foot_shadow_texture = GradientTexture2D.new()
		_foot_shadow_texture.gradient = gradient
		_foot_shadow_texture.fill = GradientTexture2D.FILL_RADIAL
		_foot_shadow_texture.fill_from = Vector2(0.5, 0.5)
		_foot_shadow_texture.fill_to = Vector2(1.0, 0.5)
	var shadow := Sprite3D.new()
	shadow.name = "FootShadow"
	shadow.texture = _foot_shadow_texture
	shadow.pixel_size = diameter / float(_foot_shadow_texture.get_width())
	shadow.rotation.x = -PI * 0.5
	shadow.position.y = _FOOT_SHADOW_LIFT
	shadow.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	shadow.render_priority = -1
	add_child(shadow)
	return shadow


func _sync_battle_foot_shadow() -> void:
	if _battle_foot_shadow == null or not _level_fn.is_valid():
		return
	# 跨高低格移动时，角色高度会插值，阴影仍落在脚下地块顶面。
	var cell := IsoProjection.world_to_grid(global_position)
	var surface_y := _b2_cell_world(cell).y + _FOOT_SHADOW_LIFT
	if not is_equal_approx(_battle_foot_shadow.global_position.y, surface_y):
		_battle_foot_shadow.global_position.y = surface_y

func _b2_cell_world(pos: Vector2i) -> Vector3:
	var lvl := 0
	if _level_fn.is_valid():
		lvl = int(_level_fn.call(pos.x, pos.y))
	return IsoProjection.grid_to_world(pos, float(lvl))

func setup_placed(placed: Dictionary, board: IsoBoard) -> void:
	var stats: Dictionary = placed.get(&"stats", {})
	var adapted := {
		id = placed.get(&"id"),
		classId = placed.get(&"classId"),
		characterId = placed.get(&"characterId", &""),
		faction = placed.get(&"faction"),
		stats = stats,
		hp = placed.get(&"currentHp", stats.get(&"hp", 1)),
		position = Vector2i(int(placed.get(&"cellX", 0)), int(placed.get(&"cellY", 0))),
		hasActed = false,
		isDead = false,
	}
	setup(adapted, board)

func _configure_billboard(sprite: Sprite3D) -> void:
	sprite.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	sprite.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
	sprite.alpha_cut = SpriteBase3D.ALPHA_CUT_DISCARD
	sprite.shaded = false


func _configure_studio_normal_material() -> void:
	if portrait == null:
		return
	var albedo_atlas: Variant = _studio_frame.get("albedo_atlas")
	var normal_atlas: Variant = _studio_frame.get("normal_atlas")
	if not (albedo_atlas is Texture2D and normal_atlas is Texture2D):
		return
	var material := StandardMaterial3D.new()
	material.albedo_texture = albedo_atlas
	material.normal_enabled = true
	material.normal_texture = normal_atlas
	material.normal_scale = 1.0
	material.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
	material.shading_mode = BaseMaterial3D.SHADING_MODE_PER_PIXEL if portrait.shaded else BaseMaterial3D.SHADING_MODE_UNSHADED
	material.metallic_specular = 0.0
	material.roughness = 1.0
	material.vertex_color_use_as_albedo = true
	material.cull_mode = BaseMaterial3D.CULL_DISABLED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
	material.alpha_scissor_threshold = 0.1
	material.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	# Sprite3D already supplies atlas UVs for the current AtlasTexture region.
	portrait.material_override = material


## 注入自定义角色立绘帧（必须在 setup/setup_world/setup_stage 之前调用）：
## frame = StudioUnitVisual.resolve_frame(...) 的成功结果。空字典 = 不注入。
## 有动作声明时使用其 run/attack 帧序，其他姿态沿用代表帧。
func set_studio_frame(frame: Dictionary) -> void:
	_studio_frame = frame if frame.get("texture", null) is Texture2D else {}

func copy_battle_visual(original: UnitSprite3D) -> void:
	if not original._studio_frame.is_empty():
		var visual := original._studio_frame.duplicate()
		# The stage must not advance the board portrait's mutable atlas region.
		if visual.texture is AtlasTexture:
			visual.texture = visual.texture.duplicate()
		set_studio_frame(visual)


func _build_visual() -> void:
	_character_id = Sheet.character_for_unit(unit)
	if not _studio_frame.is_empty():
		# 自定义角色按当前姿态初始化，未声明动作时使用帧 0。显示高度对齐内置
		# 64px 帧语义（frame_height 归一到内置 FRAME_HEIGHT 的世界高度）。
		var fh := maxi(1, int(_studio_frame.get("frame_height", Sheet.FRAME_HEIGHT)))
		var fw := maxi(1, int(_studio_frame.get("frame_width", fh)))
		var anchor: Vector2 = _studio_frame.get("anchor", Vector2(float(fw) * 0.5, float(fh) - 1.0))
		portrait = Sprite3D.new()
		portrait.texture = _studio_frame["texture"]
		_apply_studio_pose_frame()
		portrait.pixel_size = Sheet.pixel_size() * float(Sheet.FRAME_HEIGHT) / float(fh) \
				* float(_studio_frame.get("scale", 1.0))
		# 锚点像素（render.pivot/pivot_space 解析）落在单位原点：
		# position = (anchor - frame/2) * pixel_size。
		# 默认 anchor = (fw/2, fh-1)，与内置 foot_anchor [w/2, h-1] 数值一致
		# （fh=64 时 position.y = (h/2-1)*ps，与内置公式完全对齐）。
		portrait.position = Vector3(
			(anchor.x - float(fw) * 0.5) * portrait.pixel_size,
			(anchor.y - float(fh) * 0.5) * portrait.pixel_size, 0.0)
		_configure_billboard(portrait)
		portrait.shaded = portrait_receives_battle_light and _stage_camera == null
		_configure_studio_normal_material()
		add_child(portrait)
		_head_y = _visible_top_world() + _HP_BAR_GAP_PX / 32.0
	elif Sheet.sheet_exists(_character_id):
		_animator = Animator.new(_character_id)
		_has_diagonal_atlas = CharacterSheet.has_diagonal_atlas(_character_id)
		portrait = Sprite3D.new()
		portrait.texture = CharacterSheet.character_frame(_character_id, CharacterSheet.FRAME_FRONT)
		portrait.pixel_size = Sheet.pixel_size()
		portrait.position.y = Sheet.foot_offset().y * portrait.pixel_size
		_configure_billboard(portrait)
		portrait.shaded = portrait_receives_battle_light and _stage_camera == null
		add_child(portrait)
		_head_y = _visible_top_world() + _HP_BAR_GAP_PX / 32.0
	if portrait != null:
		_native_pixel_size = portrait.pixel_size
	_hp_bar = Sprite3D.new()
	_hp_bar.pixel_size = 1.0 / 32.0
	_hp_bar.position = Vector3(0.0, _hp_bar_y, 0.0)
	_hp_bar.offset.y = -4.0
	_configure_billboard(_hp_bar)
	_hp_bar.alpha_cut = SpriteBase3D.ALPHA_CUT_DISABLED
	_hp_bar.no_depth_test = true
	_hp_bar.render_priority = 2
	add_child(_hp_bar)
	_name_label = Label3D.new()
	_name_label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	_name_label.no_depth_test = false
	_name_label.pixel_size = 1.0 / 32.0
	_name_label.font_size = 12
	_name_label.outline_size = 3
	_name_label.outline_modulate = Color.BLACK
	_name_label.position = Vector3(0.0, _LABEL_Y / 32.0, 0.0)
	# 任务要求隐藏头顶名称标签：节点保留（update_state 仍写文本以兼容外部调用），仅不渲染。
	_name_label.visible = false
	add_child(_name_label)
	_status_badges = UnitStatusBadges.new()
	_status_badges.name = "StatusBadges"
	add_child(_status_badges)
	_sync_status_badges_anchor()
	update_state()

## 立绘"可见头顶"的世界高度：从贴图顶部向下找第一行有效 alpha，
## 透明留白不计入高度。
func _visible_top_world() -> float:
	if portrait == null or portrait.texture == null:
		return _VISIBLE_TOP_FALLBACK
	var tex := portrait.texture as Texture2D
	var image: Image = null
	var region := Rect2i(Vector2i.ZERO, Vector2i(tex.get_width(), tex.get_height()))
	if tex is AtlasTexture:
		# Sprite3D 把 AtlasTexture 的 region 当作整张四边形绘制，头顶行需换算回大图坐标。
		var atlas_tex := tex as AtlasTexture
		if atlas_tex.atlas == null:
			return _VISIBLE_TOP_FALLBACK
		image = atlas_tex.atlas.get_image()
		region = Rect2i(atlas_tex.region)
	else:
		image = tex.get_image()
	if image == null or image.is_empty() or region.size.x <= 0 or region.size.y <= 0:
		return _VISIBLE_TOP_FALLBACK
	var tex_h := tex.get_height()
	# 行优先向下扫，行内隔 2px 采样即够定位头顶行。
	for y in range(region.position.y, region.end.y):
		var x := region.position.x
		while x < region.end.x:
			if image.get_pixel(x, y).a8 > _VISIBLE_ALPHA_MIN:
				var local_y := float(y - region.position.y)
				return portrait.position.y + (tex_h * 0.5 - local_y) * portrait.pixel_size
			x += 2
	return _VISIBLE_TOP_FALLBACK

## 将当前血量和空槽合在一张纹理中，避免叠放的底条盖住阵营色。
static func _hp_bar_texture(fill_width: int, faction_color: Color) -> Texture2D:
	var textures: Dictionary = _hp_bar_textures.get_or_add(faction_color, {})
	if not textures.has(fill_width):
		var image := Image.create(_HP_BAR_W, _HP_BAR_H, false, Image.FORMAT_RGBA8)
		image.fill(_HP_BAR_TRACK)
		if fill_width > 0:
			image.fill_rect(Rect2i(0, 0, fill_width, _HP_BAR_H), faction_color)
		textures[fill_width] = ImageTexture.create_from_image(image)
	return textures[fill_width]

func _build_name_label(u: Dictionary) -> String:
	var faction_key: StringName = u[&"faction"]
	var faction_text: String = FACTION_NAME.get(faction_key, "")
	var prof_name: String = ProfessionData.profession_name(u[&"classId"])
	var lv: int = int(u.get(&"level", 1))
	return "%s · %s Lv.%d" % [faction_text, prof_name, lv]

func _process(delta: float) -> void:
	_sync_battle_foot_shadow()
	_refresh_hp_bar_y()
	_track_camera_yaw()
	var pose_delta := delta
	if _run_sample.is_finite():
		# 自由移动按水平路程推进。每格切换 tween 时不计入停顿或高度差。
		var travel := global_position - _run_sample
		pose_delta = Vector2(travel.x, travel.z).length() / IsoProjection.GRID_STEP * STEP_SECONDS
		_run_sample = global_position
	if _diagonal_clip.y > 0:
		_pose_elapsed += pose_delta
		_apply_diagonal_frame()
	elif _pose == CharacterSheet.POSE_RUN:
		if _animator != null:
			if _animator.advance(pose_delta):
				portrait.texture = _animator.current_texture()
		else:
			_advance_studio_loop(pose_delta)
	elif strolling and _pose == CharacterSheet.POSE_IDLE and not _studio_frame.is_empty():
		_advance_studio_loop(delta)
	if portrait != null and _attack_preview_active and not bool(unit.get(&"isDead", false)):
		_attack_preview_phase += delta * TAU * 4.0
		var pulse := 0.5 + 0.5 * sin(_attack_preview_phase)
		var base := _portrait_brightness()
		portrait.modulate = Color(base, base * (0.28 + pulse * 0.48), base * (0.28 + pulse * 0.48), portrait.modulate.a)
	elif portrait != null:
		var base := _portrait_brightness()
		portrait.modulate = Color(base, base, base, portrait.modulate.a)
	if _held != null:
		_held.sync(portrait, _pose, _attack_frame)
	if _hover_marker != null and _hover_marker.visible:
		_hover_phase += delta * TAU
		# 指针跳动基准锚在有状态图标时抬到状态行上方，指针不遮挡图标/数字。
		_hover_marker.position.y = _hover_anchor_y() + 0.32 + sin(_hover_phase) * 0.06
		var camera := _active_camera()
		if camera != null:
			_hover_marker.rotation.y = camera.global_rotation.y
		if bool(unit.get(&"isDead", false)):
			_hover_marker.visible = false


func _portrait_brightness() -> float:
	var base := 0.58 if bool(unit.get(&"hasActed", false)) else 1.0
	if portrait.shaded and is_instance_valid(battle_sun):
		# 为白天的直射光预留高光空间，夜间直射归零时恢复原亮度。
		base *= 1.0 - clampf(battle_sun.light_energy * 0.24, 0.0, 0.15)
	return base


## 攻击预览目标的轻量红色闪烁，与行动灰度叠加。
func set_attack_preview(value: bool) -> void:
	value = value and not bool(unit.get(&"isDead", false))
	if _attack_preview_active == value:
		return
	_attack_preview_active = value
	if _attack_preview_active:
		_attack_preview_phase = 0.0
	elif portrait != null:
		var base := _portrait_brightness()
		portrait.modulate = Color(base, base, base, portrait.modulate.a)


func is_attack_preview_active() -> bool:
	return _attack_preview_active


## 复用体素路径箭头，立起后尖端朝下；只在第一次悬浮时创建。
func set_hovered(value: bool, attack_target := false) -> void:
	value = value and not bool(unit.get(&"isDead", false))
	if not value:
		if _hover_marker != null:
			_hover_marker.visible = false
		return
	if _hover_marker == null:
		_hover_marker = Node3D.new()
		_hover_marker.name = "HoverPointer"
		_hover_marker.visible = false
		add_child(_hover_marker)
		var arrow := MeshInstance3D.new()
		arrow.mesh = preload("res://assets/markers/path_marker.obj")
		arrow.rotation.x = -PI * 0.5
		arrow.scale = Vector3.ONE * 0.16
		arrow.position = -(arrow.transform.basis * arrow.mesh.get_aabb().get_center())
		_hover_material = StandardMaterial3D.new()
		_hover_material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		_hover_material.no_depth_test = true
		_hover_material.cull_mode = BaseMaterial3D.CULL_DISABLED
		arrow.material_override = _hover_material
		arrow.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_hover_marker.add_child(arrow)
	if not _hover_marker.visible:
		_hover_phase = 0.0
		_hover_marker.position.y = _hover_anchor_y() + 0.32
	_hover_material.albedo_color = FACTION_COLOR[&"enemy"] if attack_target else Color(1.0, 0.82, 0.2)
	_hover_marker.visible = true


## 按立绘在屏幕上的真实矩形拾取，角色身体上方也能悬浮命中。
func hit_test_screen(screen_pos: Vector2) -> bool:
	var camera := _active_camera()
	if camera == null or portrait == null or not visible or bool(unit.get(&"isDead", false)):
		return false
	if camera.is_position_behind(global_position):
		return false
	var feet := camera.unproject_position(global_position)
	var head := camera.unproject_position(global_position + Vector3.UP * _head_y)
	var height := absf(feet.y - head.y)
	var half_width := maxf(height * 0.3, 8.0)
	return Rect2(Vector2(feet.x - half_width, head.y), Vector2(half_width * 2.0, height + 4.0)).has_point(screen_pos)


## 相机旋转后按同一世界朝向重选屏幕方向。
func _track_camera_yaw() -> void:
	if _animator == null or (not _has_diagonal_atlas and _pose != CharacterSheet.POSE_IDLE):
		return
	var camera := _active_camera()
	if camera == null:
		return
	var yaw: float = camera.rotation.y
	if absf(yaw - _last_camera_yaw) < 0.001:
		return
	_last_camera_yaw = yaw
	_refresh_pose_texture()


func _active_camera() -> Camera3D:
	if _stage_camera != null and is_instance_valid(_stage_camera):
		return _stage_camera
	if _board != null:
		return _board.camera
	return null


## 立绘签名（贴图 id + pixel_size + position.y）变化时重算可见头顶。
func _refresh_hp_bar_y() -> void:
	if portrait == null or portrait.texture == null:
		return
	var key := "%s:%.6f:%.6f" % [
		portrait.texture.get_instance_id(),
		portrait.pixel_size,
		portrait.position.y,
	]
	if key == _hp_bar_y_key:
		return
	_hp_bar_y_key = key
	_head_y = _visible_top_world() + _HP_BAR_GAP_PX / 32.0
	_sync_status_badges_anchor()


## 头顶姿态变化（换帧/换立绘）重算 _head_y 后，状态行锚点跟随头顶。
func _sync_status_badges_anchor() -> void:
	if _status_badges != null:
		_status_badges.position.y = _status_badges.anchor_y(_head_y)


## hover 指针参考高度：头顶有图标时抬到图标行上方。
func _hover_anchor_y() -> float:
	if _status_badges != null:
		return _status_badges.top_world_y(_head_y)
	return _head_y

## 常驻血条显隐开关，恢复时按当前 HP 刷新纹理。
func set_persistent_bar_visible(visible_: bool) -> void:
	_persistent_bar_visible = visible_
	if _hp_bar != null:
		_refresh_hp_bar()


func _refresh_hp_bar() -> void:
	var max_hp := maxi(1, EquipmentData.capacity_hp(unit))
	var hp := clampi(int(unit.get(&"hp", 0)), 0, max_hp)
	_hp_bar.visible = _persistent_bar_visible and hp > 0
	if not _hp_bar.visible:
		return
	var width := _HP_BAR_W
	if hp < max_hp:
		width = clampi(roundi(float(hp) / max_hp * _HP_BAR_W), 1, _HP_BAR_W - 1)
	var faction_color: Color = FACTION_COLOR.get(unit.get(&"faction", &"other"), Color.WHITE)
	_hp_bar.texture = _hp_bar_texture(width, faction_color)

## 常驻血条位于脚底；伤害数字与指针使用独立头顶锚点。
func get_head_y() -> float:
	_refresh_hp_bar_y()
	return _head_y

## 可见身高（世界单位）：脚底原点到可见头顶，不含头顶血条间隙
## （_head_y 已含 _HP_BAR_GAP_PX/32，此处扣除）。取缓存值——签名未变不重扫图像，
## 换帧/换立绘时由 _refresh_hp_bar_y 按签名刷新；含立绘 pixel_size 与节点 Y 缩放。
## 供表现层按角色真实可见尺寸等比缩放特效，勿用整帧高度（会把透明留白也算进去）。
func visible_body_height() -> float:
	_refresh_hp_bar_y()
	return maxf(0.0, (_head_y - _HP_BAR_GAP_PX / 32.0) * maxf(scale.y, 0.0))

func get_bar_y() -> float:
	return _hp_bar_y


func update_state() -> void:
	if hold_death_visual and unit.get("isDead", false):
		_refresh_hp_bar()
		return
	if _stage_camera != null or _board != null:
		global_position = _b2_cell_world(unit[&"position"])
	else:
		return
	_sync_battle_foot_shadow()
	_refresh_hp_bar()
	var faction_key: StringName = unit[&"faction"]
	_name_label.modulate = FACTION_COLOR.get(faction_key, Color.WHITE)
	_name_label.text = _build_name_label(unit)
	# ALPHA_CUT_DISCARD 会裁掉半透明像素；存活单位始终不透明，仅用RGB区分已行动。
	_set_children_alpha(1.0)
	# 无立绘单位（classId 无素材的 fallback 路径）没有可灰度对象，跳过而非崩溃。
	if portrait != null:
		var base := _portrait_brightness()
		portrait.modulate = Color(base, base, base, 1.0)
	visible = not bool(unit[&"isDead"])
	# 头顶状态行：死亡清理不残留；存活按 buffs 顺序刷新（签名未变不重建节点）。
	if _status_badges != null:
		if bool(unit.get(&"isDead", false)):
			_status_badges.clear()
		else:
			var profession_icon: Texture2D = null
			if show_profession_icon:
				profession_icon = ProfessionVisual.profession_icon(unit[&"classId"])
			_status_badges.refresh(unit.get(&"buffs", []), profession_icon)

func _set_children_alpha(a: float) -> void:
	for c in get_children():
		if c is Sprite3D or c is Label3D:
			c.modulate.a = a
	# 状态行是 Node3D 容器，单独联动图标、文字及描边的淡出。
	if _status_badges != null:
		_status_badges.set_alpha(a)

func fade_alpha(a: float) -> void:
	_set_children_alpha(a)

## 记录移动方向并用相机投影选择图集朝向。
func face_movement(target: Vector3) -> void:
	set_facing_world(target - global_position)


func move_along_path(path: Array, on_done: Callable, on_step := Callable(),
		continuous := false, speed_scale := 1.0) -> void:
	if path.is_empty():
		on_done.call()
		return
	# 移动时按屏幕朝向播放循环，结束切回站姿。
	# 自定义 studio 帧同样进入（有 actions 声明时 run 轮播，否则静态）。
	if (_animator != null or not _studio_frame.is_empty()) and not bool(unit.get(&"isDead", false)):
		if continuous and not _run_sample.is_finite():
			_run_sample = global_position
		if not continuous or _pose != CharacterSheet.POSE_RUN:
			set_pose(CharacterSheet.POSE_RUN)
	var tween := create_tween().set_speed_scale(speed_scale)
	for cell in path:
		var target := _b2_cell_world(cell)
		tween.tween_callback(func(): face_movement(target))
		tween.tween_property(self, "global_position", target, 0.65 if strolling else STEP_SECONDS)
		if on_step.is_valid():
			tween.tween_callback(on_step.bind(cell))
	tween.tween_callback(func():
		if not continuous and (_animator != null or not _studio_frame.is_empty()):
			set_pose(CharacterSheet.POSE_IDLE)
		update_state()
		on_done.call()
	)

func get_facing_world() -> Vector3:
	return _facing_world

func set_facing_world(facing_dir: Vector3) -> void:
	var flat := Vector3(facing_dir.x, 0.0, facing_dir.z)
	if flat.length_squared() <= 0.0:
		return
	_facing_world = flat.normalized()
	_refresh_pose_texture()

## 站立、跑步、受击和倒地优先使用双斜向动画。
## facing_dir 为世界空间水平朝向；省略时保持当前 _facing_world。
func set_pose(pose: StringName, facing_dir := Vector3.INF) -> void:
	if facing_dir != Vector3.INF:
		var flat := Vector3(facing_dir.x, 0.0, facing_dir.z)
		if flat.length_squared() > 0.0:
			_facing_world = flat.normalized()
	if _animator == null:
		# 自定义 studio 帧（无动画器）也消费姿态：换代表帧 / 触发 run 轮播。
		if _studio_frame.is_empty():
			return
	if pose != CharacterSheet.POSE_RUN:
		_run_sample = Vector3.INF
	if pose == CharacterSheet.POSE_ATTACK:
		_attack_frame = 0
	elif _pose == CharacterSheet.POSE_ATTACK:
		portrait.pixel_size = _native_pixel_size
		portrait.offset = Vector2.ZERO
		if not _studio_frame.is_empty():
			portrait.flip_h = false
	if _pose != pose or pose == CharacterSheet.POSE_HURT:
		_pose_elapsed = 0.0
		_studio_loop_elapsed = 0.0
	_pose = pose
	_refresh_pose_texture()

func get_pose() -> StringName:
	return _pose

## 按当前姿态和相机朝向刷新图集帧。
func attack_impact() -> int:
	return _held.impact if _held != null else 6


func set_attack_frame(value: float) -> void:
	if _pose != CharacterSheet.POSE_ATTACK:
		return
	_attack_frame = clampi(roundi(value), 0, CharacterSheet.ATTACK_COUNT - 1)
	_refresh_pose_texture()


func _apply_attack_frame() -> bool:
	if not _studio_frame.is_empty():
		var frames: PackedInt32Array = _studio_frame.get("actions", {}).get("attack", {}).get("frames", PackedInt32Array())
		if frames.size() == 6:
			# 72 帧图集将攻击收在一行。沿用舞台的 16 拍时序，第 6 拍进入出击帧。
			_apply_studio_frame_index(frames[SHORT_ATTACK_TIMELINE[_attack_frame]])
		elif frames.size() == CharacterSheet.ATTACK_COUNT:
			_apply_studio_frame_index(frames[_attack_frame])
		else:
			return false
	else:
		var tex := Sheet.atlas_cell(_character_id, CharacterSheet.ATTACK_START_ROW + _attack_frame / 6, _attack_frame % 6)
		if tex == null:
			return false
		portrait.texture = tex
	var facing := _facing_world if _stage_visual_facing == Vector3.ZERO else _stage_visual_facing
	portrait.flip_h = CharacterSheet.facing_screen_delta(_active_camera(), global_position, facing).x < 0
	portrait.pixel_size = _native_pixel_size * 0.86
	portrait.offset.y = 28.0 - 31.0 / 0.86
	if _held != null:
		_held.sync(portrait, _pose, _attack_frame)
	return true


func _refresh_pose_texture() -> void:
	if _pose == CharacterSheet.POSE_ATTACK and _apply_attack_frame():
		_diagonal_clip = Vector3i.ZERO
		_diagonal_cell = -1
		return
	if _animator == null:
		# 行营居民有独立的分方向步行动作。
		if _studio_frame.is_empty():
			return
		var resident_idle := strolling and _pose == CharacterSheet.POSE_IDLE
		if resident_idle or (_pose == CharacterSheet.POSE_RUN and (strolling or _studio_loop_elapsed > 0.0)):
			_advance_studio_loop(0.0)
		else:
			if strolling:
				portrait.flip_h = false
			_apply_studio_pose_frame()
		return
	var visual_facing := _facing_world if _stage_visual_facing == Vector3.ZERO else _stage_visual_facing
	var delta := CharacterSheet.facing_screen_delta(_active_camera(), global_position, visual_facing)
	if _has_diagonal_atlas:
		var clip_direction := delta
		# 横向对峙使用朝镜头的斜向待机，左右仍按原朝向镜像。
		if _stage_camera != null and _pose == CharacterSheet.POSE_IDLE and absf(delta.y) <= 0.0001:
			clip_direction.y = absf(delta.x)
		_diagonal_clip = CharacterSheet.diagonal_clip(_pose, clip_direction)
		if _diagonal_clip.y > 0:
			portrait.flip_h = delta.x < 0.0
			_apply_diagonal_frame()
			return
		_diagonal_cell = -1
	var running := _pose == CharacterSheet.POSE_RUN
	_animator.set_locomotion(running, delta)
	if running:
		portrait.texture = _animator.current_texture()
		portrait.flip_h = _animator.current_flip_h()
		return
	var resolved := CharacterSheet.resolve_pose(_pose, delta)
	var frame: int = resolved[&"frame"]
	portrait.flip_h = resolved[&"flip"]
	portrait.texture = CharacterSheet.character_frame(_character_id, frame)


func _apply_diagonal_frame() -> void:
	var frame := int(_pose_elapsed * _diagonal_clip.z)
	if _pose == CharacterSheet.POSE_IDLE or _pose == CharacterSheet.POSE_RUN:
		frame %= _diagonal_clip.y
	else:
		frame = mini(frame, _diagonal_clip.y - 1)
	var cell := _diagonal_clip.x + frame
	if cell != _diagonal_cell:
		_diagonal_cell = cell
		portrait.texture = CharacterSheet.diagonal_frame(_character_id, cell)


# ---------------------------------------------------------------------------
# P3 自定义角色帧（studio）：姿态代表帧选择与 run 轮播。
# ---------------------------------------------------------------------------

## studio 自定义帧的姿态代表帧：已声明的 pose → frames[0]；未声明 → 帧 0
## （不猜动作分组）。移动与居民待机由 _process/_advance_studio_loop 推进。
func _apply_studio_pose_frame() -> void:
	if portrait == null:
		return
	var actions: Dictionary = _studio_frame.get("actions", {})
	var decl: Variant = actions.get(String(_pose), {})
	var frames := PackedInt32Array()
	if decl is Dictionary:
		var raw: Variant = (decl as Dictionary).get("frames", PackedInt32Array())
		if raw is PackedInt32Array:
			frames = raw
	_apply_studio_frame_index(frames[0] if not frames.is_empty() else 0)


## 切换自定义帧的图集 region（idx = 行优先帧索引，锚点沿用帧 0 的解析结果：
## 帧格约定各帧同格，锚定稳定）。无帧格整图只有帧 0，不切。
func _apply_studio_frame_index(idx: int) -> void:
	if portrait == null:
		return
	var fw := maxi(1, int(_studio_frame.get("frame_width", Sheet.FRAME_HEIGHT)))
	var fh := maxi(1, int(_studio_frame.get("frame_height", fw)))
	var cols := maxi(1, int(_studio_frame.get("cols", 1)))
	var frame_count := maxi(1, int(_studio_frame.get("frame_count", 1)))
	idx = clampi(idx, 0, frame_count - 1)
	var region := Rect2i((idx % cols) * fw, (idx / cols) * fh, fw, fh)
	if portrait.texture is AtlasTexture:
		var atlas_tex := portrait.texture as AtlasTexture
		if atlas_tex.region != Rect2(region):
			atlas_tex.region = Rect2(region)


## 漫游居民的步行和待机共用朝向，右侧镜像左侧。旧图集回退通用姿态。
func _advance_studio_loop(delta: float) -> void:
	if portrait == null or _studio_frame.is_empty():
		return
	var actions: Dictionary = _studio_frame.get("actions", {})
	var decl: Variant = actions.get(String(_pose), {})
	if strolling:
		var facing := CharacterSheet.facing_screen_delta(_active_camera(), global_position, _facing_world)
		var side := absf(facing.x) > absf(facing.y)
		var direction := "left" if side else ("up" if facing.y < 0 else "down")
		var action := ("idle_" if _pose == CharacterSheet.POSE_IDLE else "walk_") + direction
		portrait.flip_h = side and facing.x > 0 and actions.has(action)
		decl = actions.get(action, decl)
	if not (decl is Dictionary):
		return
	var frames: Variant = (decl as Dictionary).get("frames", PackedInt32Array())
	if not (frames is PackedInt32Array) or (frames as PackedInt32Array).is_empty():
		return
	_studio_loop_elapsed += delta
	var fps := maxf(0.1, float((decl as Dictionary).get("fps", 8.0)))
	var idx := int(_studio_loop_elapsed * fps) % (frames as PackedInt32Array).size()
	_apply_studio_frame_index((frames as PackedInt32Array)[idx])
