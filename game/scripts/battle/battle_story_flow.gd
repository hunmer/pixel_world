## battle_story_flow.gd — 章回剧情幕（story/captions 幕/lines 通道）表现编排。
##
## 从 battle.gd 拆出的功能件：装配（绑定表匹配 → captions 解析 → 触发调度器）
## 与四类钩子（战前/回合/BOSS 接战/胜利后）的播放。播一幕期间 mode=ANIMATING
## 锁输入并隐藏战斗 HUD，播完精确恢复；幕标记播放前经 CampaignSession 落盘
## （幂等：崩溃/重试/读档不重播）。纯表现层：不写战斗状态与随机流，素材缺失
## 一律降级不阻断。与 studio_dialogue（graph nodes 通道）并行，互不复用。
##
## 组合模式（battle_save.gd 同款）：装配参数与 HUD/mode 回调由 battle.gd 注入，
## 不持有本场景（battle.gd）引用；scheduler 管触发与幂等，本模块管遮挡与播放。
extends Node

const StoryBindingsScript = preload("res://scripts/story/story_bindings.gd")
const StoryCaptionsLoaderScript = preload("res://scripts/story/story_captions_loader.gd")
const StoryActSchedulerScript = preload("res://scripts/battle/story_act_scheduler.gd")
const StoryCaptionsOverlayScript = preload("res://scripts/battle/story_captions_overlay.gd")

## captions 解析产物（空 = 未装配，各钩子零行为）。
var _captions: Dictionary = {}
var _scheduler = null
var _chapter_id := ""
var _battle_ui: CanvasLayer = null
var _mode_now: Callable
var _set_mode: Callable
var _animating_mode := -1


## 装配剧情幕：campaign 战斗按绑定表（campaign_level_id > 战场 id > 名称包含）
## 定位章回 captions 并解析（绑定表 res://data/story_bindings.json）。非
## campaign、绑定未命中、文件缺失/解析失败 → 保持空装配（各钩子零行为），
## 缺失 push_warning 登记，不阻断战斗。
func setup_captions(chapter: Dictionary, campaign_token: String) -> void:
	if campaign_token.is_empty():
		return
	var campaign_level_id := String(SceneArgs.battle_args.get("campaign_level_id", ""))
	var binding: Dictionary = StoryBindingsScript.match(chapter, campaign_level_id)
	if binding.is_empty():
		return
	var loaded: Dictionary = StoryCaptionsLoaderScript.load_for_binding(binding)
	if not bool(loaded.get("ok", false)):
		push_warning("[story] 章回剧情幕禁用：%s" % String(loaded.get("error", "")))
		return
	var captions: Dictionary = loaded["captions"]
	var chapter_id := String(captions.get("chapter_id", ""))
	if chapter_id.is_empty():
		return
	var scheduler = StoryActSchedulerScript.new(captions)
	# 幂等底座：战役侧已看标记注入调度器（读档/重试不重播）。
	var session := get_tree().root.get_node_or_null("CampaignSession")
	if session != null and session.has_method("story_seen_scenes"):
		scheduler.mark_seen(session.story_seen_scenes(chapter_id))
	_captions = captions
	_scheduler = scheduler
	_chapter_id = chapter_id
	print("[story] 章回剧情幕已装配 chapter=%s scenes=%d" % [
		chapter_id, (captions.get("scenes", []) as Array).size()])


## 表现接线：HUD 遮挡与 mode 锁经回调（状态机仍属 battle.gd；animating_mode
## 传 battle.gd 的 Mode.ANIMATING 值，避免反向依赖枚举定义）。
func setup_presentation(hud: CanvasLayer, mode_now: Callable, set_mode: Callable, animating_mode: int) -> void:
	_battle_ui = hud
	_mode_now = mode_now
	_set_mode = set_mode
	_animating_mode = animating_mode


func pre_battle_act() -> void:
	if _scheduler == null:
		return
	await _play_act(_scheduler.pre_battle_act(), "开始战斗")


func turn_act(turn_num: int) -> void:
	if _scheduler == null:
		return
	await _play_act(_scheduler.act_for_boss_or_turn(turn_num))


func boss_engage_act(attacker: Dictionary, defender: Dictionary) -> void:
	if _scheduler == null:
		return
	if not (bool(attacker.get("is_boss", false)) or bool(defender.get("is_boss", false))):
		return
	# boss 接战无视回合门槛（turn -1）：接战本身即命中条件。
	await _play_act(_scheduler.boss_engage_act(-1))


func post_battle_act() -> void:
	if _scheduler == null:
		return
	await _play_act(_scheduler.post_battle_act())


## 播一幕（空字典直接返回）：幕标记在播放前落盘（战役侧 sidecar，崩溃/
## 重试/读档都不重播，跳过也算已看）；幕期间 mode=ANIMATING 锁输入并隐藏
## 战斗 HUD（与 graph 战前对话同一遮挡理由：HUD layer 101 高于对话层 40 且
## 参与命中测试），播完精确恢复。纯表现层，不写战斗状态与随机流。
func _play_act(scene: Dictionary, end_label: String = "继续") -> void:
	if scene.is_empty() or _captions.is_empty() or _battle_ui == null:
		return
	var session := get_tree().root.get_node_or_null("CampaignSession")
	if session != null and session.has_method("mark_story_scene_seen"):
		session.mark_story_scene_seen(_chapter_id, String(scene.get("id", "")))
	var hud_visible := _battle_ui.visible
	_battle_ui.visible = false
	var previous_mode: int = _mode_now.call()
	_set_mode.call(_animating_mode)
	var overlay := StoryCaptionsOverlayScript.new()
	add_child(overlay)
	overlay.play(_captions, scene, end_label)
	await overlay.finished
	if not is_inside_tree():
		return
	_battle_ui.visible = hud_visible
	_set_mode.call(previous_mode)
