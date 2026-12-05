## 战棋职业默认图集、角色专属图集和姿态朝向契约。
extends SceneTree

var failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures += 1
		push_error(message)


func _run() -> void:
	for raw in ProfessionData.PROFESSION_LIST:
		var class_id: StringName = raw[&"id"]
		var tex := CharacterSheet.sheet_texture(class_id)
		_expect(tex != null and tex.get_size() == Vector2(384, 832), "%s 职业图集尺寸错误" % class_id)
		for frame in CharacterSheet.FRAME_ORDER.size():
			var atlas := CharacterSheet.frame_texture(class_id, frame)
			_expect(atlas != null and atlas.get_size() == Vector2(64, 64) and atlas.filter_clip,
				"%s 帧 %d 无法裁剪" % [class_id, frame])
			if atlas != null:
				_expect(atlas == CharacterSheet.frame_texture(class_id, frame), "姿态帧应复用图集缓存")
	_expect(CharacterSheet.character_frame(&"emperor", CharacterSheet.FRAME_FRONT) !=
		CharacterSheet.frame_texture(&"knight", CharacterSheet.FRAME_FRONT), "专属角色图应区别于职业默认图")
	_expect(is_equal_approx(CharacterSheet.pixel_size(), 1.0 / 36.0), "保持图集原生比例")

	# 5) 纯逻辑朝向规则（等距约定：dx/dy 同号=朝向/远离相机轴 → front/back；
	#    异号=横切轴 → side+镜像。4 向网格移动在 45° 族 yaw 下恒为对角位移，
	#    最近主轴量化会恒 side，必须按符号分开两条对角轴）。
	# 映射表（yaw=PI/4 运行时实测）：E(+x)=(+,+)→front、W(-x)=(-,-)→back、
	# S(+z)=(-,+)→side 不翻、N(-z)=(+,-)→side flip。
	var diag_down_right := CharacterSheet.resolve_facing(Vector2(10, 4))  # 朝向相机对角
	_expect(diag_down_right[&"frame"] == CharacterSheet.FRAME_FRONT and diag_down_right[&"flip"] == false,
		"resolve_facing(朝相机对角 +,+) 应 front 不翻转")
	var diag_up_left := CharacterSheet.resolve_facing(Vector2(-10, -4))  # 远离相机对角
	_expect(diag_up_left[&"frame"] == CharacterSheet.FRAME_BACK and diag_up_left[&"flip"] == false,
		"resolve_facing(离相机对角 -,-) 应 back 不翻转")
	var diag_up_right := CharacterSheet.resolve_facing(Vector2(10, -4))  # 横切对角
	_expect(diag_up_right[&"frame"] == CharacterSheet.FRAME_SIDE and diag_up_right[&"flip"] == true,
		"resolve_facing(横切对角 +,-) 应 side+flip")
	var diag_down_left := CharacterSheet.resolve_facing(Vector2(-10, 4))  # 横切对角
	_expect(diag_down_left[&"frame"] == CharacterSheet.FRAME_SIDE and diag_down_left[&"flip"] == false,
		"resolve_facing(横切对角 -,+) 应 side 不翻转")
	# 退化（纯屏幕主轴，对角世界朝向/未来 8 向移动）：dy≈0→side；dx≈0→front/back。
	_expect(CharacterSheet.resolve_facing(Vector2(10, 0))[&"frame"] == CharacterSheet.FRAME_SIDE,
		"resolve_facing(纯右) 应 side")
	_expect(CharacterSheet.resolve_facing(Vector2(0, 10))[&"frame"] == CharacterSheet.FRAME_FRONT,
		"resolve_facing(纯下) 应 front")
	_expect(CharacterSheet.resolve_facing(Vector2(0, -10))[&"frame"] == CharacterSheet.FRAME_BACK,
		"resolve_facing(纯上) 应 back")

	var idle_same := CharacterSheet.resolve_pose(CharacterSheet.POSE_IDLE, Vector2(10, 4))
	_expect(idle_same[&"frame"] == CharacterSheet.FRAME_FRONT,
		"resolve_pose(idle) 应与 resolve_facing 一致")
	var attack_pose := CharacterSheet.resolve_pose(CharacterSheet.POSE_ATTACK, Vector2(10, -4))
	_expect(attack_pose[&"frame"] == CharacterSheet.FRAME_ATTACK and attack_pose[&"flip"] == true,
		"resolve_pose(attack,右) 应 attack 帧+flip")


	if failures > 0:
		push_error("character_sheet_contract: %d 项失败" % failures)
		quit(1)
	else:
		print("character_sheet_contract: OK")
		quit(0)
