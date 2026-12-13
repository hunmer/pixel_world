## 64px 剧情图集的战斗姿态适配。
class_name CharacterSheet
extends RefCounted

const Sheet = preload("res://scripts/characters/free_character_sheet.gd")
const FRAME_FRONT := 0
const FRAME_SIDE := 1
const FRAME_BACK := 2
const FRAME_ATTACK := 3
const FRAME_HURT := 4
const FRAME_RUN := 5
const FRAME_DOWNED := 6
const FRAME_POTION := 7
const FRAME_ORDER: Array[StringName] = [
	&"front", &"side", &"back", &"attack", &"hurt", &"run", &"downed", &"potion",
]
const POSE_CELLS: Array[Vector2i] = [
	Vector2i(0, Sheet.IDLE_FRONT_ROW), Vector2i(0, 11), Vector2i(0, 12), Vector2i(3, 1),
	Vector2i(0, 0), Vector2i(2, 8), Vector2i(0, 4), Vector2i(1, 5),
]

const POSE_IDLE := &"idle"
const POSE_RUN := &"run"
const POSE_ATTACK := &"attack"
const POSE_HURT := &"hurt"
const POSE_DOWNED := &"downed"

const DIAGONAL_START_ROW := 13
const DIAGONAL_COLUMNS := 6
const DIAGONAL_DIRECTION_FRAMES := 25
const ATTACK_START_ROW := 22
const ATTACK_COUNT := 16
const DIAGONAL_ATLAS_HEIGHT := (ATTACK_START_ROW + 3) * Sheet.FRAME_HEIGHT
# 起始帧、帧数、每秒帧数。右下段之后紧接右上段，水平镜像得到左侧两向。
const DIAGONAL_CLIPS := {
	POSE_IDLE: Vector3i(0, 4, 6),
	POSE_RUN: Vector3i(4, 8, 10),
	POSE_HURT: Vector3i(12, 6, 30),
	POSE_DOWNED: Vector3i(18, 7, 24),
}

static func has_diagonal_atlas(character_id: StringName) -> bool:
	var texture := Sheet.sheet_texture(character_id)
	return texture != null and texture.get_width() == DIAGONAL_COLUMNS * Sheet.FRAME_WIDTH \
		and texture.get_height() >= ATTACK_START_ROW * Sheet.FRAME_HEIGHT


static func diagonal_clip(pose: StringName, screen_delta: Vector2) -> Vector3i:
	if is_zero_approx(screen_delta.x) or is_zero_approx(screen_delta.y):
		return Vector3i.ZERO
	var clip: Vector3i = DIAGONAL_CLIPS.get(pose, Vector3i.ZERO)
	if clip.y > 0 and screen_delta.y < 0.0:
		clip.x += DIAGONAL_DIRECTION_FRAMES
	return clip


static func diagonal_frame(character_id: StringName, cell: int) -> AtlasTexture:
	if cell < 0 or cell >= DIAGONAL_DIRECTION_FRAMES * 2:
		return null
	@warning_ignore("integer_division")
	var row := DIAGONAL_START_ROW + cell / DIAGONAL_COLUMNS
	return Sheet.atlas_cell(character_id, row, cell % DIAGONAL_COLUMNS)


static func sheet_path(class_id: StringName) -> String:
	return Sheet.sheet_path(Sheet.character_for_class(class_id))


static func sheet_exists(class_id: StringName) -> bool:
	return Sheet.sheet_exists(Sheet.character_for_class(class_id))


static func sheet_texture(class_id: StringName) -> Texture2D:
	return Sheet.sheet_texture(Sheet.character_for_class(class_id))


static func frame_texture(class_id: StringName, frame: int) -> AtlasTexture:
	return character_frame(Sheet.character_for_class(class_id), frame)


static func character_frame(character_id: StringName, frame: int) -> AtlasTexture:
	if frame < 0 or frame >= POSE_CELLS.size():
		return null
	var cell := POSE_CELLS[frame]
	return Sheet.frame_texture(character_id, cell.y, cell.x)


static func pixel_size() -> float:
	return Sheet.pixel_size()


## 屏幕位移 → 朝向帧。等距约定（4 正交相机 yaw + 4 向网格移动的几何事实：
## 四个移动方向的屏幕位移恒为两条对角线，|dx|>|dy|，按最近屏幕主轴量化会恒 side）：
## 按位移符号把两条对角轴分开——
##   dx/dy 同号（朝向/远离相机的对角轴）：dy>0（朝向相机）→ front，否则 → back；
##   dx/dy 异号（横切对角轴）→ side，flip = dx>0（side 原图朝左）。
## 退化（对角世界朝向/未来 8 向移动）：dy≈0 → side；dx≈0 → front/back。
## 映射表（yaw=PI/4 运行时实测）：E(+x)=front、W(-x)=back、S(+z)=side 不翻、
## N(-z)=side flip；相机每转 90° 同一世界方向换屏侧，映射随屏幕位移自动跟随。
static func resolve_facing(screen_delta: Vector2) -> Dictionary:
	var dx := screen_delta.x
	var dy := screen_delta.y
	if absf(dy) <= 0.0001:
		return { &"frame": FRAME_SIDE, &"flip": dx > 0.0 }
	if absf(dx) <= 0.0001:
		return { &"frame": FRAME_FRONT if dy > 0.0 else FRAME_BACK, &"flip": false }
	if (dx > 0.0) == (dy > 0.0):
		# 同号：朝向/远离相机轴。dy>0 = 屏幕下方 = 朝向相机。
		return { &"frame": FRAME_FRONT if dy > 0.0 else FRAME_BACK, &"flip": false }
	# 异号：横切轴，side 按屏幕水平方向镜像。
	return { &"frame": FRAME_SIDE, &"flip": dx > 0.0 }


## 姿态+屏幕位移 → 帧与镜像（调用方统一入口）。
## run 只有侧向单帧：当移动落在朝向/远离相机轴（front/back）时不得用 side  run
## 帧覆盖三视图，改用 front/back 帧；横切轴才用 run 帧+镜像。
static func resolve_pose(pose: StringName, screen_delta: Vector2) -> Dictionary:
	if pose == POSE_IDLE:
		return resolve_facing(screen_delta)
	if pose == POSE_RUN:
		var resolved := resolve_facing(screen_delta)
		var frame: int = resolved[&"frame"]
		if frame == FRAME_FRONT or frame == FRAME_BACK:
			return { &"frame": frame, &"flip": false }
		return { &"frame": FRAME_RUN, &"flip": pose_flip(POSE_RUN, screen_delta.x) }
	return { &"frame": pose_frame(pose), &"flip": pose_flip(pose, screen_delta.x) }


## 姿态 → 固定帧；idle 由朝向解析（resolve_facing），不在此列。
static func pose_frame(pose: StringName) -> int:
	match pose:
		POSE_RUN:
			return FRAME_RUN
		POSE_ATTACK:
			return FRAME_ATTACK
		POSE_HURT:
			return FRAME_HURT
		POSE_DOWNED:
			return FRAME_DOWNED
	return FRAME_FRONT


## 侧向姿态原图朝左，dx>0 时翻转。
static func pose_flip(pose: StringName, screen_dx: float) -> bool:
	match pose:
		POSE_RUN, POSE_DOWNED, POSE_ATTACK, POSE_HURT:
			return screen_dx > 0.0
	return false


## 世界朝向在相机屏幕空间的投影位移；相机旋转后同一世界朝向可能换帧/镜像。
static func facing_screen_delta(camera: Camera3D, origin: Vector3, dir_world: Vector3) -> Vector2:
	if camera == null or not camera.is_inside_tree():
		return Vector2.ZERO
	var from := camera.unproject_position(origin)
	var to := camera.unproject_position(origin + dir_world)
	if camera.is_position_behind(origin + dir_world):
		# 相机正后方时 unproject 返回镜像坐标，退化为只用水平分量符号。
		return Vector2(to.x - from.x, 0.0)
	return to - from
