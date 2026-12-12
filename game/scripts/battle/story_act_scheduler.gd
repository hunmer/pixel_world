## story_act_scheduler.gd — 章回剧情幕的触发调度（纯逻辑，无场景依赖）。
##
## 输入：StoryCaptions 解析产物（captions dict）。职责：按 trigger 声明把四类
## 事件（pre_battle / turn_start / boss_engage / battle_won）映射到应播的幕，
## 并做一次性去重（本局内播过/已标记的幕不再返回）。不做任何 IO 与节点操作
## ——battle.gd 表现层拿调度结果自行播放，结算内核不受影响。
class_name StoryActScheduler
extends RefCounted

const Captions := preload("res://scripts/story/story_captions.gd")


var _captions: Dictionary = {}
var _scene_by_trigger: Dictionary = {}
var _played: Dictionary = {}


func _init(captions: Dictionary = {}) -> void:
	setup(captions)


## 按触发器建索引（后出现的幕覆盖先出现的：同 trigger 多幕时以文件顺序最后
## 一幕为准——章回文件约定每 trigger 一幕）。
func setup(captions: Dictionary) -> void:
	_captions = captions
	_scene_by_trigger = {}
	_played = {}
	for scene: Variant in captions.get("scenes", []):
		var record: Dictionary = scene
		_scene_by_trigger[str(record.get("trigger", ""))] = record


## 已看幕（来自战役侧持久化标记）注入：直接视为已播。
func mark_seen(scene_ids: Array) -> void:
	for scene_id: Variant in scene_ids:
		_played[str(scene_id)] = true


## 战前应播的幕（未播过时返回场景 dict，否则 {}）。
func pre_battle_act() -> Dictionary:
	return _claim(_scene_by_trigger.get(Captions.TRIGGER_PRE_BATTLE, {}))


## 第 N 回合开始应播的幕（turn_<N>_start；已播/已看过返回 {}）。
func act_for_turn(turn_number: int) -> Dictionary:
	if turn_number < 1:
		return {}
	return _claim(_scene_by_trigger.get("%s%d%s" % [Captions.TRIGGER_TURN_PREFIX, turn_number, Captions.TRIGGER_TURN_SUFFIX], {}))


## boss 接战（被攻击/成为目标）时应播的幕：boss_engage_or_turn_<N>。
## turn_number >= 1 时只考虑 N <= turn_number 的兜底条件（第 N 回合还没到就
## 不靠回合兜底命中）；boss 接战传入 turn_number=-1 表示无视回合门槛。
## 由调用方在「boss 接战」或「第 N 回合」两条件先到先调；播过一个即不再播。
func boss_engage_act(turn_number: int = -1) -> Dictionary:
	var chosen := ""
	var best := -1
	for trigger: Variant in _scene_by_trigger.keys():
		var trigger_text := str(trigger)
		if not trigger_text.begins_with(Captions.TRIGGER_BOSS_PREFIX):
			continue
		var number := Captions.trigger_boss_turn_number(trigger_text)
		if number < 1:
			continue
		if turn_number >= 1 and number > turn_number:
			continue  # 回合兜底条件未到，不播
		if number >= best:
			best = number
			chosen = trigger_text
	if chosen.is_empty():
		return {}
	return _claim(_scene_by_trigger[chosen])


## boss 接战或第 turn_number 回合（先到先播）——battle 表现层统一入口：
## 返回该播的幕（两条件命中同一个 boss 幕族，播过一个即不再播）。
func act_for_boss_or_turn(turn_number: int) -> Dictionary:
	var boss_act := boss_engage_act(turn_number)
	if not boss_act.is_empty():
		return boss_act
	return act_for_turn(turn_number)


## 战斗胜利后应播的幕。
func post_battle_act() -> Dictionary:
	return _claim(_scene_by_trigger.get(Captions.TRIGGER_POST_BATTLE, {}))


## 幕是否已经播过/标记过（测试用）。
func has_played(scene_id: String) -> bool:
	return _played.has(scene_id)


## 取走一幕：未播过则登记并返回；已播过返回 {}（幂等）。
func _claim(scene: Variant) -> Dictionary:
	if not scene is Dictionary or (scene as Dictionary).is_empty():
		return {}
	var record: Dictionary = scene
	var scene_id := str(record.get("id", ""))
	if scene_id.is_empty() or _played.has(scene_id):
		return {}
	_played[scene_id] = true
	return record
