## town_bubbles.gd — 自由漫步 NPC 对白气泡调度（campaign_town 专属）
##
## 数据源：chapter.user_assets[assetId].profile.dialogues（角色素材【对话】组）：
##   {id, name, conditions: [{type: "level"|"map", value}], messages: [{senderId, text}]}
## - level 条件值 = CampaignSession.get_last_opened_level().id（最近一次成功
##   出征；未出征不命中）；map 条件值 = chapter.id（地图正文 id，非档案 UUID）。
##   全部条件满足才命中；conditions 缺失/空数组不限；未知条件类型不命中（静默）。
## - unit.dialogueId（battlefield_loader 从 unit.dialogue_id 透传）：固定组 id
##   有效（组存在且有可显示消息）时忽略条件直接采用；缺失/失效回落到条件
##   命中组里随机一个候选。
## - 组内消息按序播放：senderId 空串 = 组所属 NPC 本人（优先），其余按
##   角色素材 asset_id 匹配（本人 → 地图上的队长 → 场上首个存活 NPC），缺席
##   跳过该条；素材无 dialogues / 无候选静默不显示（旧档零气泡）。
## 计时全部走 tick(delta)：campaign 模式由 campaign_main 轮询 town.poll_movement、
## studio 预览由 town._process 驱动——共用同一入口，不另挂计时器（勿双计时）。
## 交谈（_talking）或输入被挡（模态）时冻结时序；画面可见性由 town_bubble
## 逐帧自判，_talk 开始时经 interrupt() 掐断当前组（交谈互斥）。随机等待间隔
## 与候选选择用独立 RNG（不与漫步 _wander_rng 混流，测试可播种复现）。
## 镜头外规则：发起者到期时若头顶投影在精确视口外（与气泡显示共用的
## head_anchor_visible 口径），选组前短延重试、不占任何播放位；组内逐句
## 跳过离屏发件人；正在发言者出镜即结束本组并释放时段（不回放残句，
## 镜头/角色回移不恢复旧气泡，重新到期才触发全新一组）。
## 保持 town 到气泡之间的 CanvasItem 可见性传递，切屏停用处理后也能同步隐藏。
extends Node2D

const BubbleScript = preload("res://scripts/scenes/town_bubble.gd")
## 首个气泡前的随机等待（秒）。
const FIRST_WAIT := Vector2(4.0, 10.0)
## 一组播完后的随机等待（秒）。
const NEXT_WAIT := Vector2(10.0, 22.0)
## 正在播放时他组到点 / 到期者头顶在镜头外的短延重试间隔（秒）。
const RETRY_WAIT := Vector2(0.4, 1.2)
## 单条消息时长（秒）= 基础 + 每字加成，封顶。
const MSG_BASE_SECONDS := 2.2
const MSG_PER_CHAR_SECONDS := 0.05
const MSG_MAX_SECONDS := 5.5
## 组内消息之间的空档（秒）。
const MSG_GAP_SECONDS := 0.4

## 独立随机流：等待间隔 + 候选选择；测试播种复现。
var rng := RandomNumberGenerator.new()

var _town: Node
var _chapter: Dictionary
var _assets: Dictionary
var _map_id := ""
var _level_id := ""
var _level_resolved := false
var _waits := {}
var _bubble: BubbleScript
var _owner := {}
var _messages: Array = []
var _index := -1
## 0 = 空闲；1 = 显示一条消息；2 = 消息间空档。
var _state := 0
var _timer := 0.0


func setup(p_town: Node) -> void:
	_town = p_town
	_chapter = p_town.chapter
	var raw_assets: Variant = _chapter.get("user_assets", {})
	_assets = raw_assets if raw_assets is Dictionary else {}
	_map_id = String(_chapter.get("id", ""))
	_bubble = BubbleScript.new()
	_bubble.town = p_town
	add_child(_bubble)
	for npc: Dictionary in _chapter.get("npcUnits", []):
		if bool(npc.get(&"isDead", false)):
			continue
		_waits[npc.id] = rng.randf_range(FIRST_WAIT.x, FIRST_WAIT.y)


## 唯一计时入口：由 campaign_town.poll_movement 驱动（勿再挂计时器双计时）。
func tick(delta: float) -> void:
	if _town == null or not is_instance_valid(_town):
		return
	# 交谈互斥 / 输入被挡（模态）：冻结时序；画面由 town_bubble 逐帧自判隐藏。
	if bool(_town.get("_talking")) or _blocked():
		return
	if _state != 0:
		_advance_playback(delta)
	for id in _waits:
		_waits[id] = float(_waits[id]) - delta
		if float(_waits[id]) > 0.0:
			continue
		var npc: Dictionary = _town.grid.units.get(id, {})
		if npc.is_empty():
			continue
		if _state != 0:
			_waits[id] = rng.randf_range(RETRY_WAIT.x, RETRY_WAIT.y)
			continue
		# 镜头外发起者不触发也不占播放位：选组前短延重试。
		if not _initiator_visible(id):
			_waits[id] = rng.randf_range(RETRY_WAIT.x, RETRY_WAIT.y)
			continue
		_fire(npc)


func message_seconds(text: String) -> float:
	return minf(MSG_BASE_SECONDS + text.length() * MSG_PER_CHAR_SECONDS, MSG_MAX_SECONDS)


## 交谈开始（campaign_town._talk）时掐断当前组：隐藏气泡并按组结束重置等待。
func interrupt() -> void:
	if _state != 0:
		_finish()


func _blocked() -> bool:
	var blocked: Variant = _town.get("input_blocked")
	return blocked is Callable and (blocked as Callable).is_valid() and bool((blocked as Callable).call())


## 发起者是否在镜头内（精灵缺席视为镜头外）。
func _initiator_visible(unit_id: Variant) -> bool:
	var sprite: UnitSprite3D = _town._unit_sprites.get(unit_id, null)
	return _speaker_visible(sprite)


## 头顶投影是否落在精确视口内：与 town_bubble 的显示/隐藏共用
## head_anchor_visible 口径（同一根窗口尺寸），保证「调度判定可见」与
## 「气泡实际显示」两侧一致。
func _speaker_visible(sprite: UnitSprite3D) -> bool:
	if sprite == null:
		return false
	var viewport: Viewport = _town.get_viewport()
	if viewport == null:
		return false
	return BubbleScript.head_anchor_visible(_town.board.camera, sprite,
			viewport.get_visible_rect().size)


## 大步长（测试 / 掉帧追赶）时按「消息到时 → 空档 → 下一条」次序连续推进。
## 正在发言者移出镜头：立即结束本组并释放播放时段（不回放残句）。
func _advance_playback(delta: float) -> void:
	if _state == 1 and not _speaker_visible(_bubble.speaker):
		_finish()
		return
	_timer -= delta
	if _state == 1 and _timer > 0.0:
		# 复用消息倒计时，超长句加速打完，保留基础时长供阅读。
		var typing_seconds := message_seconds(_bubble.bubble_text()) - MSG_BASE_SECONDS
		_bubble.reveal_text(1.0 - maxf(0.0, _timer - MSG_BASE_SECONDS) / typing_seconds)
	for i in range(64):
		if _timer > 0.0 or _state == 0:
			return
		if _state == 1:
			_bubble.displayed = false
			_state = 2
			_timer += MSG_GAP_SECONDS
		else:
			_step_message()


func _fire(npc: Dictionary) -> void:
	var group := _select_group(npc)
	if group.is_empty():
		_waits[npc.id] = rng.randf_range(NEXT_WAIT.x, NEXT_WAIT.y)
		return
	_owner = npc
	_messages = group.get("messages", [])
	_index = -1
	_step_message()
	if _state == 0:
		_waits[npc.id] = rng.randf_range(NEXT_WAIT.x, NEXT_WAIT.y)


## 组内按序推进：跳过空文本与缺席/镜头外发件人，播完收尾。
func _step_message() -> void:
	_index += 1
	while _index < _messages.size():
		var raw: Variant = _messages[_index]
		if not (raw is Dictionary):
			_index += 1
			continue
		var message: Dictionary = raw
		var text := String(message.get("text", ""))
		if text.strip_edges().is_empty():
			_index += 1
			continue
		var sender := _resolve_sender(_owner, String(message.get("senderId", "")))
		if sender.is_empty():
			_index += 1
			continue
		var sprite: UnitSprite3D = _town._unit_sprites.get(sender.get(&"id", &""), null)
		if sprite == null or not _speaker_visible(sprite):
			# 发件人缺席或已移出镜头：跳过该条，不占显示时段。
			_index += 1
			continue
		_bubble.show_text(text, sprite, _town.board.camera)
		_bubble.displayed = true
		_state = 1
		_timer = message_seconds(text)
		return
	_finish()


func _finish() -> void:
	_bubble.displayed = false
	var owner_id: Variant = _owner.get(&"id", &"")
	if not _owner.is_empty() and _waits.has(owner_id):
		_waits[owner_id] = rng.randf_range(NEXT_WAIT.x, NEXT_WAIT.y)
	_owner = {}
	_messages = []
	_index = -1
	_state = 0
	_timer = 0.0


## 组选择：固定 dialogueId 有效（存在且有可显示消息）→ 忽略条件直接采用；
## 否则取条件命中的组随机一个；无候选返回 {}（静默）。
func _select_group(npc: Dictionary) -> Dictionary:
	var asset_id := str(npc.get("assetId", ""))
	if asset_id.is_empty():
		return {}
	var descriptor: Variant = _assets.get(asset_id, null)
	if not (descriptor is Dictionary):
		return {}
	var profile: Variant = (descriptor as Dictionary).get("profile", null)
	if not (profile is Dictionary):
		return {}
	var raw: Variant = (profile as Dictionary).get("dialogues", null)
	if not (raw is Array) or (raw as Array).is_empty():
		return {}
	var dialogues: Array = raw
	var fixed_id := str(npc.get(&"dialogueId", ""))
	if not fixed_id.is_empty():
		for entry in dialogues:
			if entry is Dictionary and String((entry as Dictionary).get("id", "")) == fixed_id \
					and _has_playable(entry as Dictionary):
				return entry
	var candidates: Array = []
	for entry in dialogues:
		if entry is Dictionary and _group_matches(entry as Dictionary) \
				and _has_playable(entry as Dictionary):
			candidates.append(entry)
	if candidates.is_empty():
		return {}
	return candidates[rng.randi_range(0, candidates.size() - 1)]


## conditions 缺失视为空数组（不限）；未知条件类型 / 非法结构不命中（静默）。
func _group_matches(group: Dictionary) -> bool:
	var raw: Variant = group.get("conditions", null)
	if raw == null:
		return true
	if not (raw is Array):
		return false
	for entry in raw:
		if not (entry is Dictionary):
			return false
		var condition: Dictionary = entry
		var kind := String(condition.get("type", ""))
		var value := String(condition.get("value", ""))
		if kind == "level":
			var level := _last_level_id()
			if level.is_empty() or value != level:
				return false
		elif kind == "map":
			if value != _map_id:
				return false
		else:
			return false
	return true


func _has_playable(group: Dictionary) -> bool:
	var raw: Variant = group.get("messages", null)
	if not (raw is Array) or (raw as Array).is_empty():
		return false
	for entry in raw:
		if entry is Dictionary and not String((entry as Dictionary).get("text", "")).strip_edges().is_empty():
			return true
	return false


## 发件人解析：空串 = 组所属 NPC（本人优先）；其余先匹配本 NPC 自身的
## asset_id（本人优先于同名其他 NPC），再匹配队长（玩家方角色素材 asset_id，
## 头顶跟随队长立绘），最后按场上存活 NPC；缺席返回 {}（该条跳过）。
func _resolve_sender(owner: Dictionary, sender_id: String) -> Dictionary:
	if sender_id.is_empty() or sender_id == str(owner.get("assetId", "")):
		return owner
	var players: Array = _chapter.get("playerUnits", [])
	if not players.is_empty():
		var hero: Dictionary = players[0]
		if str(hero.get("assetId", "")) == sender_id:
			return hero
	for npc: Dictionary in _chapter.get("npcUnits", []):
		if not bool(npc.get(&"isDead", false)) and str(npc.get("assetId", "")) == sender_id:
			return npc
	return {}


## 懒解析一次最近出征关卡 id（CampaignSession 未挂 / 未出征 → ""，level 条件不命中）。
func _last_level_id() -> String:
	if not _level_resolved:
		_level_resolved = true
		var session: Node = _town.get_tree().root.get_node_or_null("CampaignSession")
		if session != null and session.has_method("get_last_opened_level"):
			_level_id = str((session.get_last_opened_level() as Dictionary).get("id", ""))
	return _level_id
