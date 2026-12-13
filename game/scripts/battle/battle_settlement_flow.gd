## battle_settlement_flow.gd — campaign 结算收据 + 结果演出接线簇（battle.gd 功能拆分）。
##
## 职责：持有战役侧收据（receipt/result），调 CampaignBattleBridge 落盘并幂等缓存，
## 组装结算演出的数据（loot/exp/gold/survivors/defeated），驱动 battle_ui.play_result
## 与演出结束后的收尾（恢复姿态 → 幂等结算 → 清 SceneArgs → 章回 post_battle 幕 →
## 切回 return_to_scene）。胜负判定（_check_battle_end 的状态机部分）仍留 battle.gd：
## 先判胜负、置结束标志、终局快照落盘，再调本模块 present_result。
## 契约兼容：battle._settle_campaign/_units_by_life/_on_result_presentation_finished
## 为薄委托（tests/ 直戳）；receipt/result 状态本体移到本模块，battle.gd 经
## campaign_result()/has_receipt() 读取。
extends Node

const CampaignBattleBridgeScript = preload("res://scripts/battle/campaign_battle_bridge.gd")


var _turn = null
var _grid = null
var _chapter: Dictionary = {}
var _battle_ui = null
var _campaign_token: String = ""
var _standalone_debug := false
var _return_to_scene: String = ""

## campaign 侧收据（W2 落地后含 loot/gold/level_ups）；非 campaign 战斗恒空。
var _campaign_receipt: Dictionary = {}
## 已分胜负的结果（win/lose/abandon），由 present_result 记录。
var _campaign_result: StringName = &""

## battle.gd 注入回调：恢复结算演出姿态（BattleResultStage.restore 委托）、
## 章回 post_battle 幕（异步；播过/已看过直接跳过）。
var _restore_visuals_fn: Callable
var _play_post_battle_story_fn: Callable


func setup(turn, grid, chapter: Dictionary, battle_ui, campaign_token: String, standalone_debug: bool, return_to_scene: String, restore_visuals_fn: Callable, play_post_battle_story_fn: Callable) -> void:
	_turn = turn
	_grid = grid
	_chapter = chapter
	_battle_ui = battle_ui
	_campaign_token = campaign_token
	_standalone_debug = standalone_debug
	_return_to_scene = return_to_scene
	_restore_visuals_fn = restore_visuals_fn
	_play_post_battle_story_fn = play_post_battle_story_fn


## 已记录的胜负结果（battle.gd 退出按钮取用：已分胜负按记录值，否则按 abandon）。
func campaign_result() -> StringName:
	return _campaign_result


## 是否已有 campaign 收据（battle.gd 退出 flush 兜底的判断：无收据 = 尚未结算）。
func has_receipt() -> bool:
	return not _campaign_receipt.is_empty()


## seize 条件：目标格当前是否有存活玩家单位（回合结束时由 battle.gd 查询）。
func seize_cell_held() -> bool:
	var v: Dictionary = _turn.victory
	if String(v.get(&"type", &"rout")) != "seize":
		return false
	var cell: Vector2i = v.get(&"cell", Vector2i(-1, -1))
	for u in _grid.units.values():
		if u.faction == &"player" and not u.isDead and u.position == cell:
			return true
	return false


## 统计存活单位数（按 faction）。L1 埋点辅助用。
func alive_count(faction: StringName) -> int:
	var n := 0
	for u in _grid.units.values():
		if not u.isDead and u.faction == faction:
			n += 1
	return n


## 结果名单（存活/阵亡）：死亡单位已从 grid.units 移除，必须遍历 chapter 的
## 权威单位数组（playerUnits + enemyUnits 含增援）。
func units_by_life(faction: StringName, alive: bool) -> Array:
	var units: Array = []
	for unit in _chapter.playerUnits + _chapter.enemyUnits:
		if unit.faction == faction and (not unit.isDead) == alive:
			units.append(unit)
	return units


## campaign 幂等结算：已有收据直接成功；否则走 Bridge.settle 落盘并缓存。
## 失败弹 toast（用户可点退出重试），返回 false 由调用方阻断后续退出。
func settle(result: StringName) -> bool:
	if not _campaign_receipt.is_empty():
		return true
	var receipt: Dictionary = CampaignBattleBridgeScript.settle(
		get_tree(), _campaign_token, result, _chapter)
	if not bool(receipt.get("ok", false)):
		_battle_ui.show_toast("冒险保存失败：%s。请点击退出战斗重试。" % String(receipt.get("error", "")))
		return false
	_campaign_receipt = receipt
	print("[campaign] settled result=%s token=%s" % [String(result), _campaign_token])
	return true


## 结算演出（battle.gd 判定胜负后与恢复局共用）：先幂等结算拿收据，再组装数据
## 并驱动 battle_ui.play_result；演出结束走 _on_result_finished（CONNECT_ONE_SHOT）。
func present_result(result: StringName) -> void:
	_campaign_result = result
	if not _campaign_token.is_empty():
		settle(result)
	var data := {
		# campaign 模式严格只信 receipt（战场掉落字段名固定为 loot，固定通关
		# 奖励 items/items_awarded 由 Hub 收据展示，两处分行不合并）；W2 落地
		# 前 receipt 无 loot 键 → 空数组 → 演出省略掉落行，不虚构奖励。
		# 非 campaign（世界战斗）保持 chapter 顶层 loot 原数据来源不变。
		"loot": (
			_campaign_receipt.get("loot", [])
			if not _campaign_token.is_empty()
			else _chapter.get("loot", [])
		),
		"exp": int(_chapter.get("exp", 0)),
		"gold": int(_campaign_receipt.get("gold", _chapter.get("gold", 0))),
		"chapter_end": bool(_chapter.get("chapterEnd", false)),
		"chapter_title": String(_chapter.get("title", "")),
		"return_hint": "重新开始" if _standalone_debug else (
			"返回营地" if not _campaign_token.is_empty() else "返回世界"
		),
		# 升级差分随成功 receipt 发布；非 campaign receipt 为空 → 空数组，
		# 演出层按空省略成长分节，不虚构成长。
		"level_ups": _campaign_receipt.get("level_ups", []),
	}
	var survivors: Array = units_by_life(
		&"player" if result == &"win" else &"enemy", true
	)
	var defeated: Array = units_by_life(
		&"enemy" if result == &"win" else &"player", false
	)
	_battle_ui.result_finished.connect(_on_result_finished, CONNECT_ONE_SHOT)
	_battle_ui.play_result(result, data, survivors, defeated)


## 结算演出结束：恢复姿态 → campaign 幂等结算 → 清出征 SceneArgs → 胜利补播
## 章回 post_battle 幕 → 切回 return_to_scene。skipped 只影响显示时间轴，不落盘。
func _on_result_finished(result: StringName, skipped: bool) -> void:
	_restore_visuals_fn.call()
	if not _campaign_token.is_empty():
		if not settle(result):
			return
		SceneArgs.battle_args = {}
	# 章回剧情幕：胜利后、离开战斗场景回战役结算前播 post_battle 幕
	# （幂等：播过/已看过直接跳过；失败/撤退不播）。
	if result == &"win":
		await _play_post_battle_story_fn.call()
	print("[battle] ResultFinished result=%s skipped=%s" % [String(result), str(skipped)])
	var tree := get_tree()
	if tree != null and not _return_to_scene.is_empty():
		tree.change_scene_to_file(_return_to_scene)
