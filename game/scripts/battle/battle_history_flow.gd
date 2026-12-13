## battle_history_flow.gd — 【记录】Tab 的记录/回退接线簇（battle.gd 功能拆分）。
##
## 职责：把玩家行动写进 BattleActionHistory（含 baseline），驱动 battle_ui 的
## 【记录】Tab 刷新，并执行「点记录回退」的快照回写（单位数据/grid 占位/掉落/
## sprite 表现层）。历史数据本体在 battle_action_history.gd；本模块只做接线与
## 回写编排，不做 IO、不碰结算内核。回写后状态机复位（mode/selected_unit/
## 高亮清空）由 battle.gd 经回调完成——状态机仍归场景所有。
## 契约兼容：battle._action_history 实例仍由 battle.gd 声明持有（测试直戳
## labels()/rewinds_remaining/entries），本模块经 setup 收同一实例引用。
extends RefCounted


var _history = null
var _grid = null
var _turn = null
var _chapter: Dictionary = {}
var _unit_sprites: Dictionary = {}
var _result_stage = null
var _drop_ctx: Dictionary = {}
var _battle_ui = null

## battle.gd 注入回调：
var _sync_facing_fn: Callable
var _reset_state_fn: Callable
var _cancel_handoff_fn: Callable
var _commit_snapshot_fn: Callable


func setup(history, grid, turn, chapter: Dictionary, unit_sprites: Dictionary, result_stage, drop_ctx: Dictionary, battle_ui, sync_facing_fn: Callable, reset_state_fn: Callable, cancel_handoff_fn: Callable, commit_snapshot_fn: Callable) -> void:
	_history = history
	_grid = grid
	_turn = turn
	_chapter = chapter
	_unit_sprites = unit_sprites
	_result_stage = result_stage
	_drop_ctx = drop_ctx
	_battle_ui = battle_ui
	_sync_facing_fn = sync_facing_fn
	_reset_state_fn = reset_state_fn
	_cancel_handoff_fn = cancel_handoff_fn
	_commit_snapshot_fn = commit_snapshot_fn


## 首个玩家回合开始记 baseline（整场战斗累积，跨回合可回退）并刷新【记录】Tab。
func ensure_baseline() -> void:
	if _history == null:
		return
	_history.ensure_baseline(_turn.units, _drop_ctx.get(&"loot", []), _chapter.get("reinforcements", []), _turn.turn_number)
	refresh_ui()


## 记一条玩家行动（battle.gd 委托调用；battle_ui 注入回调 _on_ui_record_action 同入口）。
func record(label: String) -> void:
	if _history == null:
		return
	_history.record(label, _turn.units, _drop_ctx.get(&"loot", []), _chapter.get("reinforcements", []), _turn.turn_number)
	refresh_ui()


## 刷新【记录】Tab（headless 契约测试无 battle_ui 时跳过）。
func refresh_ui() -> void:
	if _history == null or _battle_ui == null:
		return
	_battle_ui.refresh_action_history(_history.labels(), _history.rewinds_remaining)


## 点【记录】Tab 第 index 条（0-based）→ 恢复到该行动开始之前。
## 第 1 条回退到战斗开始（baseline）；支持跨回合回退（整场战斗累积历史）。
## 状态守卫（胜负/回合/演出/托管）在 battle.gd 委托里先行判断。
func rewind(index: int) -> void:
	if _history == null:
		return
	var snap: Dictionary = _history.consume_rewind(index)
	if snap.is_empty():
		return
	_cancel_handoff_fn.call()
	var labels: Array = _history.labels()
	print("[history] 回退玩家行动 #%d（%s）→ 回到 T%d" % [index + 1, labels[index] if index < labels.size() else "?", int(snap.get(&"turn", 1))])
	if _battle_ui != null:
		_battle_ui.cancel_action_preview()
		_battle_ui.close_menu()
	_apply_snapshot(snap)
	_history.truncate_after_rewind(index)
	refresh_ui()
	_commit_snapshot_fn.call()


## 就地回写快照：单位 Dictionary 被 grid/turn/sprite 共享引用，clear+merge
## 后所有持有者自动一致；再重建 grid 占位、回写掉落、恢复 sprite 表现层。
## 跨回合回退时一并恢复回合数、增援波次，并移除快照之后刷入的增援单位。
## 回写完成后由 battle.gd 回调复位状态机（selected_unit/高亮/mode/全单位刷新）。
func _apply_snapshot(snap: Dictionary) -> void:
	var snap_units: Dictionary = snap.get(&"units", {})
	# 0) 恢复回合数（restore_state 只赋 phase/turn_number，不动单位数据）
	var snap_turn := int(snap.get(&"turn", _turn.turn_number))
	if snap_turn != _turn.turn_number:
		_turn.restore_state(&"player", snap_turn)
		if _battle_ui != null:
			_battle_ui.set_phase_text("第 %d 轮 · 我方行动" % snap_turn, Color(0.29, 0.87, 0.50))
	# 0.1) 移除快照之后刷入的增援单位（id 不在快照里 = 快照后 spawn_due 追加的）：
	#      从 turn.units / chapter 两阵营数组 erase；sprite 释放；
	#      grid 占位随后全清重建，无需单独 remove_unit。
	var removal: Array = []
	for u in _turn.units:
		if not snap_units.has(u[&"id"]):
			removal.append(u)
	for u in removal:
		(_turn.units as Array).erase(u)
		(_chapter.get("playerUnits", []) as Array).erase(u)
		(_chapter.get("enemyUnits", []) as Array).erase(u)
		var us: UnitSprite3D = _unit_sprites.get(u[&"id"])
		if us != null:
			us.queue_free()
			_unit_sprites.erase(u[&"id"])
	# 0.2) 恢复未刷的增援波次（spawn_due 整组替换消费，无共享引用，可整组回写）
	_chapter["reinforcements"] = (snap.get(&"reinforcements", []) as Array).duplicate(true)
	# 1) 单位数据就地回写（duplicate(true) 防 baseline 快照被后续修改污染）
	for u in _turn.units:
		var s: Dictionary = snap_units.get(u[&"id"], {}) as Dictionary
		if s.is_empty():
			continue
		u.clear()
		u.merge(s.duplicate(true))
	# 2) 重建 grid 占位（place_unit 原地重放 delta 为零，不动已恢复的朝向）
	_grid.units.clear()
	for y in range(_grid.height):
		for x in range(_grid.width):
			_grid.cell_to_unit[y][x] = null
	for u in _turn.units:
		if bool(u.get(&"isDead", false)):
			continue
		var pos: Vector2i = u[&"position"]
		_grid.place_unit(u, pos.x, pos.y)
	# 3) 掉落列表就地回写（_drop_ctx.loot 与 chapter.pending_loot 同引用）
	var loot_arr: Array = _drop_ctx.get(&"loot", []) as Array
	loot_arr.clear()
	loot_arr.append_array((snap.get(&"loot", []) as Array).duplicate(true))
	# 4) 表现层：位置同步 / 死亡复活（杀死亡 tween+还原淡出）/ 朝向 / 血条
	for u in _turn.units:
		var us: UnitSprite3D = _unit_sprites.get(u[&"id"])
		if us == null:
			continue
		if not bool(u.get(&"isDead", false)):
			var raw_tw = _result_stage.tweens.get(u[&"id"])
			if raw_tw != null and (raw_tw as Tween).is_valid():
				(raw_tw as Tween).kill()
			_result_stage.tweens.erase(u[&"id"])
			us.visible = true
			us.fade_alpha(1.0)
			us.scale = Vector3.ONE
		var pos: Vector2i = u[&"position"]
		us.global_position = us._b2_cell_world(pos)
		_sync_facing_fn.call(u)
		us.update_state()
	# 5) 状态机复位（battle.gd 回调）：回到空闲态，玩家重新选择
	_reset_state_fn.call()
