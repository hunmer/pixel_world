## campaign_town_bubbles_contract.gd — 自由漫步 NPC 对白气泡契约
##
## 目标：锁定「角色素材对话组 → 战场加载透传 → campaign_town 气泡调度」链路：
##   1. loader：unit.dialogue_id 宽松透传为 unit.dialogueId（缺失/非字符串/空串
##      忽略），与 assetId 透传互不影响；
##   2. 条件匹配：level=CampaignSession.get_last_opened_level().id（未出征不
##      命中）、map=chapter.id（地图正文 id）；全满足才命中；未知条件不命中；
##      conditions 缺失不限；
##   3. 固定组：unit.dialogueId 有效（存在且有可显示消息）时忽略条件；失效
##      （不存在/空消息组）回落自动候选；
##   4. 组内按序 + 发件人切换（空 senderId=本人，其他=asset_id 对应 NPC，
##      缺席跳过）+ 气泡跟随真实发件人头顶 + 长文换行 + 忽略输入；
##   5. 时序：单条时长/组内空档/组结束重置等待；交谈、输入被挡时冻结；
##   6. 交谈互斥：_talk 开始即掐断当前组；结束后可再次触发；漫步与移动不受
##      干扰（回归保护：对既有移动/建筑行为零侵入）。
##   7. 镜头外：发起者到期离屏不触发不占播放位（短延重试）；组内逐句跳过
##      离屏发件人；正在发言者出镜即结束本组并释放时段；镜头/角色回移不
##      恢复旧气泡（重新到期触发全新一组）。
##   8. 布局尺寸：首句两行、短→长、长→短的真实布局高度（高度被顶到 361px
##      不回缩的回归；首帧即正确、尺寸=综合最小值、逐帧稳定）。
## 临时档案战役夹具：tests/fixtures/campaign/legacy_campaign.json（首关
## plains_skirmish 恒解锁，作为 level 条件值）。
## 运行：godot --headless --path game --script res://tests/campaign_town_bubbles_contract.gd
extends SceneTree

const CampaignFixture := preload("res://tests/fixtures/campaign_fixture.gd")
## 调度器脚本本体：静态读取 RETRY_WAIT / NEXT_WAIT 口径常量做断言。
const TownBubblesScript := preload("res://scripts/scenes/town_bubbles.gd")
## 夹具战役首关（index 0 恒解锁）与非首关，用作 level 条件值。
const LEVEL_A := "plains_skirmish"
const LEVEL_B := "river_crossing"
## 地图正文 id（doc.id → chapter.id，非档案 UUID）。
const MAP_ID := "mapA"

var failed := false
var _main: Node
var _checks := 0


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, label: String) -> void:
	_checks += 1
	if not ok:
		failed = true
		printerr("FAIL: " + label)


func _set_session(session: Node, level_id: String) -> void:
	session._state = {"id": "test", "name": "test", "gold": 400, "inventory": [],
		"roster": [], "completed_levels": [], "saved_at": 0.0, "last_opened_level": level_id}


func _group(id: String, conditions: Array, messages: Array) -> Dictionary:
	return {"id": id, "name": id, "conditions": conditions, "messages": messages}


## 场景地图文档：守卫/商人/游民三 NPC；守卫对话组与固定 dialogue_id 可注入。
## 商人默认 profile 空、游民不在素材表——两者作为「无配置静默」基线。
func _doc(guard_dialogues: Array, guard_fixed := "", merchant_dialogues: Array = []) -> Dictionary:
	var guard: Dictionary = {"class": "soldier", "name": "守卫", "asset_id": "npc_guard", "x": 0, "y": 0}
	if guard_fixed != "":
		guard["dialogue_id"] = guard_fixed
	var merchant: Dictionary = {"profile": {}}
	if not merchant_dialogues.is_empty():
		merchant = {"profile": {"dialogues": merchant_dialogues}}
	return {
		"mapType": "scene", "id": MAP_ID, "name": "气泡镇",
		"rows": ["......", "......", "......", "....w."],
		"playerUnits": [{"class": "swordsman", "x": 0, "y": 1, "asset_id": "npc_captain"}],
		"npcUnits": [guard,
			{"class": "soldier", "name": "商人", "asset_id": "npc_merchant", "x": 4, "y": 1},
			{"class": "soldier", "name": "游民", "asset_id": "npc_drifter", "x": 4, "y": 2}],
		"user_assets": {
			"npc_guard": {"profile": {"dialogues": guard_dialogues}},
			"npc_merchant": merchant,
		},
	}


## 建一个挂到主界面上的 town（复用 main；冻结漫步与他组气泡计时，只驱动目标 NPC）。
func _make_town(doc: Dictionary) -> Node:
	var loaded: Dictionary = BattlefieldLoader.load_battlefield_inline(doc)
	_check(bool(loaded.get("ok", false)), "战场加载失败: " + str(loaded.get("error", "")))
	var town = load("res://scripts/scenes/campaign_town.gd").new()
	town.chapter = loaded.get("chapter", {})
	town.facility_requested.connect(_main._use_facility)
	town.dialogue_mount = _main.mount_overlay
	_main._town = town
	_main._screens.add_child(town)
	_main._show_town()
	await process_frame
	await process_frame
	town._bubbles.rng.seed = 20261214
	for id in town._waits:
		town._waits[id] = 1.0e9
	for id in town._bubbles._waits:
		town._bubbles._waits[id] = 1.0e9
	return town


## 让第一个 NPC（守卫）立即到点触发一次气泡。
func _fire_first(town: Node) -> void:
	var guard_id: Variant = town.chapter.npcUnits[0].id
	town._bubbles._waits[guard_id] = 0.05
	town.poll_movement(0.06)


func _run() -> void:
	var fixture: Dictionary = CampaignFixture.setup()
	_check(bool(fixture.get("ok", false)), "战役夹具注入失败: " + str(fixture.get("error", "")))
	_test_loader_passthrough()
	_main = load("res://scenes/Campaign.tscn").instantiate()
	_main.srpg_ui = false
	root.add_child(_main)
	_main.srpg_ui = true
	var session := root.get_node("CampaignSession")
	await _test_auto_conditions(session)
	await _test_fixed_group()
	await _test_no_config_silent()
	await _test_sequence_and_follow()
	await _test_hero_sender()
	await _test_wrap_and_input_ignore()
	await _test_layout_sizes()
	await _test_suppression()
	await _test_offscreen()
	await _test_real_scene_talk()
	_main.queue_free()
	await process_frame
	CampaignFixture.teardown()
	if failed:
		print("CAMPAIGN_TOWN_BUBBLES_CONTRACT_FAIL")
		quit(1)
	else:
		print("CAMPAIGN_TOWN_BUBBLES_CONTRACT_OK checks=%d" % _checks)
		quit(0)


# ============================================================
# 1. loader 透传
# ============================================================

func _test_loader_passthrough() -> void:
	var base_units := [{"class": "soldier", "name": "守卫", "asset_id": "npc_guard", "x": 0, "y": 0}]
	var variants := [
		[{"dialogue_id": "welcome"}, "welcome", "dialogue_id 透传为 dialogueId"],
		[{}, false, "缺失 dialogue_id 不写入键"],
		[{"dialogue_id": 42}, false, "非字符串 dialogue_id 忽略"],
		[{"dialogue_id": ""}, false, "空串 dialogue_id 忽略"],
	]
	for entry in variants:
		var npc_data: Dictionary = (entry[0] as Dictionary).duplicate()
		npc_data.merge({"class": "soldier", "name": "守卫", "asset_id": "npc_guard", "x": 0, "y": 0}, true)
		var loaded: Dictionary = BattlefieldLoader.load_battlefield_inline({
			"mapType": "scene", "rows": ["......", "......"],
			"playerUnits": [{"class": "swordsman", "x": 0, "y": 1}],
			"npcUnits": [npc_data],
		})
		_check(bool(loaded.get("ok", false)), "战场加载失败（dialogue 变体）")
		if not bool(loaded.get("ok", false)):
			continue
		var npc: Dictionary = loaded.chapter.npcUnits[0]
		if entry[1] is String:
			_check(String(npc.get(&"dialogueId", "")) == entry[1], str(entry[2]))
		else:
			_check(not npc.has(&"dialogueId"), str(entry[2]))
		_check(String(npc.get(&"assetId", "")) == "npc_guard", "assetId 透传不受影响")


# ============================================================
# 2. 自动条件匹配（level / map）
# ============================================================

func _test_auto_conditions(session: Node) -> void:
	# level 条件：命中唯一候选（其他组全部不命中 → 确定性）
	_set_session(session, LEVEL_A)
	var town: Node = await _make_town(_doc([
		_group("level_hit", [{"type": "level", "value": LEVEL_A}], [{"text": "远征归来，旗帜如新。"}]),
		_group("level_miss", [{"type": "level", "value": LEVEL_B}], [{"text": "BAD 关卡不符"}]),
		_group("map_miss", [{"type": "map", "value": "other_map"}], [{"text": "BAD 地图不符"}]),
		_group("unknown", [{"type": "mood", "value": "sunny"}], [{"text": "BAD 未知条件"}]),
	]))
	_check(town._bubbles != null and town._bubbles.get_parent() == town, "气泡调度器挂在 town 子树")
	_check(town._bubbles._bubble != null and town._bubbles._bubble.get_parent() == town._bubbles,
		"气泡控件挂在调度器下")
	_check(town._bubbles._bubble.town == town, "气泡控件持有 town 引用")
	_fire_first(town)
	_check(town._bubbles._bubble.displayed and town._bubbles._bubble.visible, "level 命中后气泡显示")
	_check(town._bubbles._bubble.bubble_text() == "远征归来，旗帜如新。", "level 条件命中唯一候选")
	_check(town._bubbles._bubble.speaker == town._unit_sprites[town.chapter.npcUnits[0].id],
		"空 senderId = 组所属 NPC 本人")
	# map 条件：唯一候选
	var town2: Node = await _make_town(_doc([
		_group("map_miss", [{"type": "map", "value": "other_map"}], [{"text": "BAD 地图不符"}]),
		_group("unknown", [{"type": "mood", "value": "sunny"}], [{"text": "BAD 未知条件"}]),
		_group("map_hit", [{"type": "map", "value": MAP_ID}], [{"text": "镇上的钟敲了三下。"}]),
	]))
	_fire_first(town2)
	_check(town2._bubbles._bubble.bubble_text() == "镇上的钟敲了三下。", "map 条件按 chapter.id 命中")
	# 未出征：level 条件不命中且无其他候选 → 静默
	_set_session(session, "")
	var town3: Node = await _make_town(_doc([
		_group("level_hit", [{"type": "level", "value": LEVEL_A}], [{"text": "BAD 未出征不该出现"}]),
	]))
	_fire_first(town3)
	town3.poll_movement(30.0)
	_check(not town3._bubbles._bubble.displayed and town3._bubbles._state == 0,
		"未出征时 level 条件不命中，静默无气泡")


# ============================================================
# 3. 固定 dialogueId（有效忽略条件 / 失效回落）
# ============================================================

func _test_fixed_group() -> void:
	var guard_units := [
		_group("pinned", [{"type": "level", "value": LEVEL_B}], [{"text": "被钉住的闲聊"}]),
		_group("free", [], [{"text": "闲话一则"}]),
	]
	var town: Node = await _make_town(_doc(guard_units, "pinned"))
	_fire_first(town)
	_check(town._bubbles._bubble.bubble_text() == "被钉住的闲聊", "有效固定组忽略条件（该组 level 条件不命中）")
	var town2: Node = await _make_town(_doc(guard_units.duplicate(true), "ghost"))
	_fire_first(town2)
	_check(town2._bubbles._bubble.bubble_text() == "闲话一则", "失效固定 id（不存在）回落自动候选")
	var town3: Node = await _make_town(_doc([
		_group("empty", [], []),
		_group("free", [], [{"text": "闲话一则"}]),
	], "empty"))
	_fire_first(town3)
	_check(town3._bubbles._bubble.bubble_text() == "闲话一则", "固定 id 指向空消息组视为失效回落")


# ============================================================
# 4. 无配置 NPC 静默 + 有配置 NPC 正常触发
# ============================================================

func _test_no_config_silent() -> void:
	# 守卫素材 profile 无 dialogues（旧档形态）；商人有一组。
	var doc := _doc([], "", [
		_group("market", [], [{"text": "新货到啦！"}]),
	])
	doc["user_assets"]["npc_guard"] = {"profile": {}}
	var town: Node = await _make_town(doc)
	_fire_first(town)
	town.poll_movement(30.0)
	_check(not town._bubbles._bubble.displayed, "素材无 dialogues 的 NPC 静默")
	var merchant_id: Variant = town.chapter.npcUnits[1].id
	town._bubbles._waits[merchant_id] = 0.05
	town.poll_movement(0.06)
	_check(town._bubbles._bubble.bubble_text() == "新货到啦！", "有配置的其他 NPC 正常触发")
	_check(town._bubbles._bubble.speaker == town._unit_sprites[merchant_id], "触发者即组所属 NPC")


# ============================================================
# 5. 组内按序、发件人切换、缺席跳过、头顶跟随、组结束
# ============================================================

func _test_sequence_and_follow() -> void:
	var chat := _group("chat", [{"type": "map", "value": MAP_ID}], [
		{"senderId": "", "text": "早安，商人！"},
		{"senderId": "npc_merchant", "text": "早安，守卫！"},
		{"senderId": "npc_absent", "text": "我不在场"},
		{"senderId": "", "text": "今天风不错。"},
	])
	var town: Node = await _make_town(_doc([chat], "chat"))
	var manager: Node = town._bubbles
	var bubble: PanelContainer = manager._bubble
	var guard_sprite: UnitSprite3D = town._unit_sprites[town.chapter.npcUnits[0].id]
	var merchant_sprite: UnitSprite3D = town._unit_sprites[town.chapter.npcUnits[1].id]
	_fire_first(town)
	_check(bubble.bubble_text() == "早安，商人！", "组内第 1 条")
	var label: Label = bubble.get_node("BubbleText")
	_check(label.visible_characters == 1, "首字立即显示")
	manager.tick(0.12)
	_check(label.visible_characters == 3, "按每秒 20 字逐字显示")
	manager.tick(0.2)
	_check(label.visible_characters == label.text.length(), "打字结束后全文保留")
	_check(bubble.speaker == guard_sprite, "第 1 条发件人=本人")
	await process_frame
	await process_frame
	_check(bubble.get_node("BubbleText").get_line_count() == 1, "短文单行")
	_check(bubble.size.x <= 200.0, "短文按自然宽度收缩（不保持长文宽度）")
	town.poll_movement(3.0)
	_check(bubble.bubble_text() == "早安，守卫！", "组内按序推进到第 2 条")
	_check(label.visible_characters == 1, "新消息重新从首字开始")
	_check(bubble.speaker == merchant_sprite, "senderId 切换到真实发件人 NPC")
	await process_frame
	await process_frame
	var camera: Camera3D = town.board.camera
	var merchant_head: Vector3 = merchant_sprite.global_position + Vector3.UP * merchant_sprite.get_head_y()
	var merchant_anchor: Vector2 = camera.unproject_position(merchant_head)
	var guard_anchor: Vector2 = camera.unproject_position(
		guard_sprite.global_position + Vector3.UP * guard_sprite.get_head_y())
	var bottom: Vector2 = bubble.position + Vector2(bubble.size.x * 0.5, bubble.size.y)
	_check(bottom.distance_to(merchant_anchor) <= 15.0, "气泡底边对齐发件人头顶（含尾巴间隙）")
	_check(bottom.distance_to(guard_anchor) >= 60.0, "跟随的是真实发件人而非组所属 NPC")
	town.poll_movement(3.0)
	_check(bubble.bubble_text() == "今天风不错。", "缺席发件人（senderId 指向不在场 NPC）的消息被跳过")
	_check(bubble.speaker == guard_sprite, "回到本人继续组内最后一条")
	town.poll_movement(3.0)
	var guard_id: Variant = town.chapter.npcUnits[0].id
	_check(not bubble.displayed and not bubble.visible, "组播完气泡自动消失")
	_check(manager._state == 0, "播放结束回到空闲")
	var wait_after: float = float(manager._waits[guard_id])
	_check(wait_after >= manager.NEXT_WAIT.x and wait_after <= manager.NEXT_WAIT.y,
		"组结束后重置该 NPC 的随机等待")


# ============================================================
# 6. 队长发件人（玩家方角色素材）
# ============================================================

func _test_hero_sender() -> void:
	var town: Node = await _make_town(_doc([
		_group("hero_chat", [{"type": "map", "value": MAP_ID}], [
			{"senderId": "npc_captain", "text": "都让一让，队长巡逻。"},
		]),
	]))
	_fire_first(town)
	_check(town._bubbles._bubble.speaker == town.actor, "senderId 可指向队长（玩家方角色素材）")
	_check(town._bubbles._bubble.bubble_text() == "都让一让，队长巡逻。", "队长发件的消息正常显示")
	var town2: Node = await _make_town(_doc([
		_group("self_explicit", [], [{"senderId": "npc_guard", "text": "点名自己。"}]),
	]))
	_fire_first(town2)
	_check(town2._bubbles._bubble.speaker == town2._unit_sprites[town2.chapter.npcUnits[0].id],
		"显式 senderId=本人 asset_id 仍解析为本 NPC（本人优先）")


# ============================================================
# 7. 长文换行 + 忽略输入
# ============================================================

func _test_wrap_and_input_ignore() -> void:
	var long_text := "今晚换岗之后，我们在这条街的尽头再碰一次头——带上那封没有写完的信，还有你从渡口捎回来的那包干粮，就当是给冬天留个念想。"
	var town: Node = await _make_town(_doc([
		_group("long", [], [{"text": long_text}]),
	], "long"))
	_fire_first(town)
	await process_frame
	await process_frame
	var bubble: PanelContainer = town._bubbles._bubble
	_check(bubble.get_node("BubbleText").get_line_count() >= 2, "长文自动换行")
	_check(bubble.size.x <= 268.0, "换行宽度受上限约束（240 文本 + 卡片边距）")
	_check(bubble.size.x > 100.0, "气泡按内容收缩而非撑满屏宽")
	_check(bubble.mouse_filter == Control.MOUSE_FILTER_IGNORE, "气泡忽略鼠标命中")
	_check(bubble.get_node("BubbleText").mouse_filter == Control.MOUSE_FILTER_IGNORE, "文本忽略鼠标命中")


# ============================================================
# 7.5 真实布局尺寸回归（首句 / 短→长 / 长→短）
# ============================================================

## show_text 的尺寸落定策略回归：气泡高度一旦被换文本瞬间按旧窄宽度折出
## 的过高最小尺寸顶大（361px），PanelContainer 不会自动回缩。锁定三条：
##   1) 气泡的「第一条消息」就是两行长文时，首个渲染帧即正确高度；
##   2) 短文后换长文，高度按新文本行数重定（不残留窄宽度折行高度）；
##   3) 长文后换短文，宽高同时回缩（不保持长文尺寸）；
##   且逐帧稳定、尺寸=综合最小尺寸（不被缓存顶大）。
func _test_layout_sizes() -> void:
	var two_line_text := "进来歇脚吧，靠窗的位子刚空出来。"
	var four_line_text := "今晚换岗之后，我们在这条街的尽头再碰一次头——带上那封没有写完的信，还有你从渡口捎回来的那包干粮，就当是给冬天留个念想。"
	var town: Node = await _make_town(_doc([
		_group("idle_never_fires", [], [{"text": "占位（计时冻结不触发）"}]),
	], "idle_never_fires"))
	var bubble: PanelContainer = town._bubbles._bubble
	var guard_sprite: UnitSprite3D = town._unit_sprites[town.chapter.npcUnits[0].id]
	var camera: Camera3D = town.board.camera
	# 1) 首条消息即两行长文：show_text 后的第一个渲染帧就是正确高度。
	bubble.show_text(two_line_text, guard_sprite, camera)
	bubble.displayed = true
	await process_frame
	var first: Vector2 = bubble.size
	_check(first.y > 45.0 and first.y < 80.0, "首句两行高度≈61px（非 1 字/行折出的 361px）")
	_check(absf(bubble.size.y - bubble.get_combined_minimum_size().y) <= 1.0,
		"首句尺寸=综合最小尺寸（未被旧缓存顶大）")
	_check(bubble.get_node("BubbleText").get_line_count() == 2, "首句按 240px 宽折成 2 行")
	var stable := true
	for i in 3:
		await process_frame
		stable = stable and bubble.size.y < 80.0
	_check(stable, "首句高度逐帧稳定（不先大后缩）")
	# 2) 短文 → 长文：高度按新文本重定，不残留短文状态下的错误折行。
	bubble.show_text("好", guard_sprite, camera)
	await process_frame
	_check(bubble.size.y < 50.0 and bubble.size.x < 60.0, "换成短文后宽高同时回缩")
	bubble.show_text(two_line_text, guard_sprite, camera)
	await process_frame
	_check(bubble.size.y > 45.0 and bubble.size.y < 80.0, "短→长后高度回到两行高度（无 361px 残留）")
	_check(absf(bubble.size.y - bubble.get_combined_minimum_size().y) <= 1.0,
		"短→长后尺寸=综合最小尺寸")
	# 3) 长文行数自适应：四行文本对应四行高度，且同样不被缓存顶大。
	bubble.show_text(four_line_text, guard_sprite, camera)
	await process_frame
	_check(bubble.size.y > 70.0 and bubble.size.y < 110.0, "四行长文高度≈98px（按实际行数自适应）")
	_check(bubble.get_node("BubbleText").get_line_count() == 4, "四行长文按 240px 宽折成 4 行")
	_check(absf(bubble.size.y - bubble.get_combined_minimum_size().y) <= 1.0,
		"四行文本尺寸=综合最小尺寸")
	# 4) 长文 → 短文：不保持长文宽度（复测回缩方向）。
	bubble.show_text("好", guard_sprite, camera)
	await process_frame
	_check(bubble.size.x < 60.0 and bubble.size.y < 50.0, "长→短后宽高回缩到短文尺寸")
	bubble.displayed = false


# ============================================================
# 8. 抑制与冻结（交谈 / 输入被挡 / 场景隐藏）
# ============================================================

func _test_suppression() -> void:
	var long_text := "今晚换岗之后，我们在这条街的尽头再碰一次头——带上那封没有写完的信，还有你从渡口捎回来的那包干粮，就当是给冬天留个念想。"
	var town: Node = await _make_town(_doc([
		_group("long", [], [{"text": long_text}]),
	], "long"))
	_fire_first(town)
	await process_frame
	var manager: Node = town._bubbles
	var bubble: PanelContainer = manager._bubble
	var timer_before: float = manager._timer
	town._talking = true
	await process_frame
	_check(not bubble.visible and bubble.displayed, "交谈时气泡隐藏、消息状态保留")
	manager.tick(1.0)
	_check(manager._timer == timer_before, "交谈时冻结消息时序（tick 直调也不推进）")
	town._talking = false
	await process_frame
	_check(bubble.visible and bubble.bubble_text() == long_text, "交谈结束恢复显示同一条消息")
	town.input_blocked = func() -> bool: return true
	await process_frame
	_check(not bubble.visible, "输入被挡（模态/出征确认）时隐藏")
	var frozen_timer: float = manager._timer
	var label: Label = bubble.get_node("BubbleText")
	var typed := label.visible_characters
	town.poll_movement(1.0)
	_check(label.visible_characters == typed, "弹窗期间暂停打字")
	_check(manager._timer == frozen_timer, "输入被挡时冻结时序")
	town.input_blocked = Callable()
	await process_frame
	_check(bubble.visible, "解除阻挡恢复显示")
	manager.tick(0.2)
	_check(label.visible_characters > typed, "解除阻挡后继续打字")
	# 切到世界地图时先停用漫步处理，再隐藏场景，气泡无法靠下一帧自行隐藏。
	town.process_mode = Node.PROCESS_MODE_DISABLED
	town.visible = false
	_check(not bubble.is_visible_in_tree() and bubble.displayed, "切屏立即隐藏气泡并保留消息")
	_main._show_town()
	_check(bubble.is_visible_in_tree(), "返回漫步恢复气泡")
	town.visible = false
	await process_frame
	_check(not bubble.visible, "场景隐藏时气泡隐藏")
	town.visible = true
	await process_frame
	_check(bubble.visible, "场景恢复时气泡恢复")
	# 7 秒 > 封顶时长 5.5 + 空档 0.4（消息必消失），且 < 组间等待下限 10（不会立刻再触发下一组）。
	town.poll_movement(7.0)
	_check(not bubble.displayed and manager._state == 0, "消息到时自动消失（长文封顶时长）")


# ============================================================
# 9. 镜头外：不触发、不占时段、不恢复
# ============================================================

func _test_offscreen() -> void:
	# 9.1 同帧到期竞争：离屏先到期者不触发也不占播放位，镜内 NPC 拿到时段。
	var town: Node = await _make_town(_doc(
		[_group("g_far", [], [{"text": "镜外的守卫闲话"}])], "",
		[_group("m_near", [], [{"text": "镜内的商人闲话"}])]))
	var guard_id: Variant = town.chapter.npcUnits[0].id
	var merchant_id: Variant = town.chapter.npcUnits[1].id
	var guard_sprite: UnitSprite3D = town._unit_sprites[guard_id]
	var guard_home: Vector3 = guard_sprite.global_position
	guard_sprite.global_position = Vector3(9999.0, 0.0, 9999.0)
	for id in town._bubbles._waits:
		town._bubbles._waits[id] = 0.01
	town.poll_movement(0.02)
	var bubble: PanelContainer = town._bubbles._bubble
	_check(bubble.displayed and bubble.speaker == town._unit_sprites[merchant_id],
		"同帧到期时镜内 NPC 拿到播放位（离屏者未抢组）")
	_check(bubble.bubble_text() == "镜内的商人闲话", "镜内触发显示商人消息")
	_check(bubble.visible, "镜内气泡可见（精确视口内）")
	var guard_retry: float = float(town._bubbles._waits[guard_id])
	_check(guard_retry >= TownBubblesScript.RETRY_WAIT.x - 0.001
			and guard_retry <= TownBubblesScript.RETRY_WAIT.y + 0.001,
		"离屏发起者选组前短延重试（不进入播放）")
	guard_sprite.global_position = guard_home

	# 9.2 离屏回复：组内逐句跳过离屏发件人，不占显示时段。
	var town2: Node = await _make_town(_doc([
		_group("reply", [], [
			{"text": "第一句在场。"},
			{"senderId": "npc_merchant", "text": "离屏回复被跳过。"},
			{"text": "第三句回到本人。"},
		]),
	]))
	var guard2_sprite: UnitSprite3D = town2._unit_sprites[town2.chapter.npcUnits[0].id]
	var merchant_sprite: UnitSprite3D = town2._unit_sprites[town2.chapter.npcUnits[1].id]
	var merchant_home: Vector3 = merchant_sprite.global_position
	merchant_sprite.global_position = Vector3(9999.0, 0.0, 9999.0)
	_fire_first(town2)
	_check(town2._bubbles._bubble.bubble_text() == "第一句在场。", "在屏发件人的句子正常显示")
	town2.poll_movement(4.0)
	_check(town2._bubbles._bubble.displayed and town2._bubbles._bubble.speaker == guard2_sprite,
		"离屏发件人的回复逐句跳过（组未中断）")
	_check(town2._bubbles._bubble.bubble_text() == "第三句回到本人。",
		"跳过离屏句后按序进入下一在屏句")
	merchant_sprite.global_position = merchant_home

	# 9.3 正在发言者出镜：结束本组并释放时段；回移不恢复旧气泡。
	var town3: Node = await _make_town(_doc([
		_group("cut", [], [
			{"text": "说到一半走出镜头。"},
			{"text": "残句不该回放。"},
		]),
	]))
	var guard3_sprite: UnitSprite3D = town3._unit_sprites[town3.chapter.npcUnits[0].id]
	var guard3_home: Vector3 = guard3_sprite.global_position
	_fire_first(town3)
	_check(town3._bubbles._bubble.displayed, "出镜前消息在播")
	guard3_sprite.global_position = Vector3(9999.0, 0.0, 9999.0)
	await process_frame
	_check(not town3._bubbles._bubble.visible, "发言者出镜后气泡立即隐藏")
	town3.poll_movement(0.02)
	_check(not town3._bubbles._bubble.displayed and town3._bubbles._state == 0,
		"发言者出镜即结束本组并释放播放时段")
	var owner_wait: float = float(town3._bubbles._waits[town3.chapter.npcUnits[0].id])
	_check(owner_wait >= TownBubblesScript.NEXT_WAIT.x - 0.5 and owner_wait <= TownBubblesScript.NEXT_WAIT.y + 0.5,
		"出镜结束后按组结束口径重置等待（时段已让出）")
	guard3_sprite.global_position = guard3_home
	await process_frame
	town3.poll_movement(0.02)
	_check(not town3._bubbles._bubble.displayed, "镜头/角色回移不恢复旧气泡")
	town3._bubbles._waits[town3.chapter.npcUnits[0].id] = 0.05
	town3.poll_movement(0.06)
	_check(town3._bubbles._bubble.displayed
			and town3._bubbles._bubble.bubble_text() == "说到一半走出镜头。",
		"回镜后重新到期触发全新一组（从头播放，而非回放残句）")


# ============================================================
# 10. 真实交谈链路互斥 + 既有行为零侵入
# ============================================================

func _test_real_scene_talk() -> void:
	var chat := _group("chat", [{"type": "map", "value": MAP_ID}], [
		{"senderId": "", "text": "早安，商人！"},
		{"senderId": "npc_merchant", "text": "早安，守卫！"},
	])
	var town: Node = await _make_town(_doc([chat], "chat"))
	_fire_first(town)
	_check(town._bubbles._bubble.displayed, "交谈前气泡在显示")
	town.interact()
	await process_frame
	await process_frame
	_check(town._talking and _main.modal_open(), "interact 打开守卫交谈（原有链路）")
	_check(not town._bubbles._bubble.visible and town._bubbles._state == 0,
		"交谈开始即掐断当前组（互斥）")
	var modal = _main._modal_layer.get_child(0)
	modal._advance.pressed.emit()
	await process_frame
	await process_frame
	_check(not town._talking, "关闭交谈恢复操作")
	var merchant_id: Variant = town.chapter.npcUnits[1].id
	town._waits[merchant_id] = 0.05
	town.poll_movement(0.06)
	var merchant_wait: float = float(town._waits[merchant_id])
	_check(merchant_wait >= 3.0 and merchant_wait <= 7.0, "漫步等待照常重置（零侵入）")
	_fire_first(town)
	_check(town._bubbles._bubble.bubble_text() == "早安，商人！", "交谈结束后可再次触发（组从头播放）")
	_check(town.step(Vector2i.DOWN), "队长移动不受影响")
