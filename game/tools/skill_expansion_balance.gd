## skill_expansion_balance.gd — 技能扩充平衡模拟（base/A/B 对比，不改生产代码）
extends SceneTree

const PROFESSION_IDS := [
	&"swordsman", &"knight", &"archer", &"mage", &"berserker", &"assassin",
	&"lancer", &"priest", &"recruitKnight", &"soldier", &"pegasusKnight", &"bishop",
]
const DEFAULT_PHASES := ["base", "a", "b"]
const DEFAULT_SEEDS := [
	1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
	11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
]
const BOARD_SIZE := 7
const DEFAULT_MAX_TURNS := 80
const DEFAULT_MAX_STEPS := 2400


## 继承正式 BattleRunner，仅增加平衡观测；事件/结算/相位推进全部沿用父类。
class BalanceRunner extends "res://scripts/battle/automation/battle_runner.gd":
	var casts: Array = []
	var skill_casts: Dictionary = {}
	var lost_actions: Array = []
	var lost_actions_total: int = 0
	var first_mp_exhaust: Dictionary = {}
	var heal_overflow_total: int = 0
	var heal_overflow_by_skill: Dictionary = {}

	func reset_stats() -> void:
		casts = []
		skill_casts = {}
		lost_actions = []
		lost_actions_total = 0
		first_mp_exhaust = {}
		heal_overflow_total = 0
		heal_overflow_by_skill = {}

	## 相位开始时父类已复位本阵营 flags 并结算眩晕/冻结；super 前 hasActed=true 即失去行动。
	func _run_phase(faction: StringName, cfg: Dictionary) -> void:
		var skipped: Array = []
		for u in _alive_units(faction):
			if bool(u.get(&"hasActed", false)):
				skipped.append(String(u[&"id"]))
		if not skipped.is_empty():
			skipped.sort()
			lost_actions_total += skipped.size()
			lost_actions.append({
				"turn": int(_turn.turn_number) if _turn != null else 0,
				"phase": String(faction),
				"units": skipped,
				"count": skipped.size(),
			})
		super._run_phase(faction, cfg)

	func _emit_skill_event(caster: Dictionary, skill_id: StringName, outcome: Dictionary, source: StringName) -> void:
		super._emit_skill_event(caster, skill_id, outcome, source)
		var turn := int(_turn.turn_number) if _turn != null else 0
		var sk: Dictionary = SkillData.get_skill(skill_id)
		var raw_heal := int(sk.get(&"power", 0)) + SkillSystem._heal_bonus(caster)
		var overflow := 0
		var healed: Array = (outcome.get(&"skill", {}) as Dictionary).get(&"healed", [])
		for h in healed:
			if h is Dictionary:
				var hp_delta := int((h as Dictionary).get(&"hp_delta", 0))
				var over := raw_heal - hp_delta
				if over > 0:
					overflow += over
		var sid := String(skill_id)
		if overflow > 0:
			heal_overflow_total += overflow
			heal_overflow_by_skill[sid] = int(heal_overflow_by_skill.get(sid, 0)) + overflow
		skill_casts[sid] = int(skill_casts.get(sid, 0)) + 1
		casts.append({
			"turn": turn,
			"actor": String(caster[&"id"]),
			"skill": sid,
			"mp_after": int(caster[&"mp"]),
		})
		if first_mp_exhaust.is_empty() and int(caster[&"mp"]) == 0:
			first_mp_exhaust = {
				"turn": turn,
				"actor": String(caster[&"id"]),
				"skill": sid,
			}


func _initialize() -> void:
	call_deferred("_main")


func _main() -> void:
	var opts := _parse_args()
	var phases: Array = opts["phases"]
	var seeds: Array = opts["seeds"]
	var repeat := int(opts["repeat"])
	var max_turns := int(opts["max_turns"])
	var max_steps := int(opts["max_steps"])
	var exit_code := 0
	if phases.is_empty():
		print("SKILL_BALANCE_BAD_PHASES")
		quit(2)
		return
	if seeds.is_empty():
		print("SKILL_BALANCE_BAD_SEEDS")
		quit(2)
		return
	print("SKILL_BALANCE_START phases=%s seeds=%d repeat=%d max_turns=%d max_steps=%d" % [
		",".join(phases), seeds.size(), repeat, max_turns, max_steps])
	for phase in phases:
		var phase_name := String(phase)
		var fixture_path := _fixture_path(phase_name)
		if not FileAccess.file_exists(fixture_path):
			print("SKILL_BALANCE_PHASE_MISSING phase=%s path=%s" % [phase_name, fixture_path])
			exit_code = maxi(exit_code, 2)
			continue
		var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(fixture_path))
		if not (parsed is Dictionary):
			print("SKILL_BALANCE_PHASE_INVALID phase=%s path=%s" % [phase_name, fixture_path])
			exit_code = maxi(exit_code, 2)
			continue
		var table: Dictionary = parsed as Dictionary
		var context_id := "skill-expansion-balance-%s" % phase_name
		var set_res: Dictionary = SkillData.set_context(table, context_id)
		if not bool(set_res.get(&"ok", false)):
			print("SKILL_BALANCE_PHASE_REJECTED phase=%s errors=%s" % [
				phase_name, str(set_res.get(&"errors", []))])
			SkillData.clear_context()
			exit_code = maxi(exit_code, 2)
			continue
		var lineups := _build_lineups()
		var records: Array = []
		for seed_value in seeds:
			var record := _run_seed(phase_name, int(seed_value), lineups, repeat, max_turns, max_steps)
			records.append(record)
			print("SEED_METRIC " + JSON.stringify(record))
			if bool(record.get("failed", false)) or not bool(record.get("reproducible", true)):
				exit_code = maxi(exit_code, 1)
		var summary := _summarize_phase(phase_name, records)
		print("PHASE_SUMMARY " + JSON.stringify(summary))
		SkillData.clear_context()
	print("SKILL_BALANCE_DONE exit=%d" % exit_code)
	quit(exit_code)


func _parse_args() -> Dictionary:
	var opts := {
		"phases": ",".join(DEFAULT_PHASES),
		"seeds": "",
		"repeat": "1",
		"max_turns": str(DEFAULT_MAX_TURNS),
		"max_steps": str(DEFAULT_MAX_STEPS),
	}
	var argv := OS.get_cmdline_user_args()
	var i := 0
	while i < argv.size():
		var arg := String(argv[i])
		if arg.begins_with("--"):
			var body := arg.substr(2)
			var key := body
			var val := ""
			var eq := body.find("=")
			if eq >= 0:
				key = body.substr(0, eq)
				val = body.substr(eq + 1)
			else:
				i += 1
				if i < argv.size():
					val = String(argv[i])
			if opts.has(key):
				opts[key] = val
			else:
				print("SKILL_BALANCE_UNKNOWN_ARG " + arg)
		i += 1
	var phase_list: Array = []
	for raw_phase in String(opts["phases"]).split(",", false):
		var p := raw_phase.strip_edges().to_lower()
		if p in DEFAULT_PHASES:
			if not phase_list.has(p):
				phase_list.append(p)
		else:
			print("SKILL_BALANCE_UNKNOWN_PHASE " + p)
	var seed_list: Array = []
	var seeds_raw := String(opts["seeds"]).strip_edges()
	if seeds_raw == "":
		seed_list = DEFAULT_SEEDS.duplicate()
	else:
		for raw_seed in seeds_raw.split(",", false):
			var s := raw_seed.strip_edges()
			if s.is_valid_int():
				if not seed_list.has(int(s)):
					seed_list.append(int(s))
			else:
				print("SKILL_BALANCE_BAD_SEED " + s)
	var repeat := 1
	if String(opts["repeat"]).strip_edges().is_valid_int():
		repeat = maxi(1, int(String(opts["repeat"]).strip_edges()))
	var max_turns := DEFAULT_MAX_TURNS
	if String(opts["max_turns"]).strip_edges().is_valid_int():
		max_turns = maxi(1, int(String(opts["max_turns"]).strip_edges()))
	var max_steps := DEFAULT_MAX_STEPS
	if String(opts["max_steps"]).strip_edges().is_valid_int():
		max_steps = maxi(1, int(String(opts["max_steps"]).strip_edges()))
	return {
		"phases": phase_list,
		"seeds": seed_list,
		"repeat": repeat,
		"max_turns": max_turns,
		"max_steps": max_steps,
	}


func _fixture_path(phase: String) -> String:
	var game_dir := ProjectSettings.globalize_path("res://")
	return game_dir.path_join("..").path_join(".tmp").path_join("skill-expansion").path_join("%s.json" % phase).simplify_path()


func _build_lineups() -> Dictionary:
	var player_units: Array = []
	var enemy_units: Array = []
	for i in range(PROFESSION_IDS.size()):
		var prof_id: StringName = PROFESSION_IDS[i]
		var prof: Dictionary = ProfessionData.get_profession(prof_id)
		var p_pos := _spawn_position(&"player", i)
		var p_unit: Dictionary = UnitFactory.create_random_unit(
			StringName("p_%s" % String(prof_id)), String(prof_id), &"player", 1, p_pos, prof)
		p_unit[&"position"] = p_pos
		player_units.append(p_unit)
		var e_pos := _spawn_position(&"enemy", i)
		var e_unit: Dictionary = UnitFactory.create_random_unit(
			StringName("e_%s" % String(prof_id)), String(prof_id), &"enemy", 1, e_pos, prof)
		e_unit[&"position"] = e_pos
		enemy_units.append(e_unit)
	return {"player": player_units, "enemy": enemy_units}


func _spawn_position(faction: StringName, index: int) -> Vector2i:
	var back_row := index < 6
	var col := (index % 6) + 1
	if faction == &"player":
		return Vector2i(col, 6 if back_row else 5)
	return Vector2i(col, 0 if back_row else 1)


func _plain_map() -> Array:
	var rows: Array = []
	for y in range(BOARD_SIZE):
		var row: Array = []
		for x in range(BOARD_SIZE):
			row.append(&"plain")
		rows.append(row)
	return rows


func _copy_units(units: Array) -> Array:
	var out: Array = []
	for u in units:
		out.append((u as Dictionary).duplicate(true))
	return out


func _build_scenario(phase: String, seed_value: int, lineups: Dictionary, max_turns: int, max_steps: int) -> Dictionary:
	var chapter := {
		"width": BOARD_SIZE,
		"height": BOARD_SIZE,
		"map": _plain_map(),
		"playerUnits": _copy_units(lineups["player"]),
		"enemyUnits": _copy_units(lineups["enemy"]),
	}
	var ai_cfg := {"mode": &"ai", "ai_pref": {"difficulty": &"normal"}}
	return {
		"version": 1,
		"id": "skill_expansion_balance_%s_s%d" % [phase, seed_value],
		"source": "skill_expansion_balance",
		"seed": seed_value,
		"chapter": chapter,
		"factions": {
			&"player": ai_cfg.duplicate(true),
			&"enemy": ai_cfg.duplicate(true),
		},
		"overrides": {},
		"limits": {"max_turns": max_turns, "max_steps": max_steps},
		"stop_after_steps": 0,
		"assertions": [],
	}


func _run_seed(phase: String, seed_value: int, lineups: Dictionary, repeat: int, max_turns: int, max_steps: int) -> Dictionary:
	var digests: Array = []
	var first_metrics: Dictionary = {}
	var failure_runs: Array = []
	for r in range(repeat):
		var runner := BalanceRunner.new()
		runner.reset_stats()
		var scenario := _build_scenario(phase, seed_value, lineups, max_turns, max_steps)
		var run: Dictionary = runner._run(scenario)
		var events: Array = run.get("events", [])
		var result: Dictionary = run.get("result", {})
		var outcome: Dictionary = result.get("outcome", {})
		var event_digest := JSON.stringify(events).sha256_text()
		var metric_payload := {
			"casts": runner.casts,
			"skill_casts": runner.skill_casts,
			"lost_actions": runner.lost_actions,
			"first_mp_exhaust": runner.first_mp_exhaust,
			"heal_overflow_total": runner.heal_overflow_total,
			"heal_overflow_by_skill": runner.heal_overflow_by_skill,
		}
		var metric_digest := JSON.stringify(metric_payload).sha256_text()
		var run_digest := event_digest + ":" + metric_digest
		digests.append(run_digest)
		var exit_code := int(run.get("exit_code", -1))
		var stop_reason := String(outcome.get("stop_reason", ""))
		var failed := exit_code != 0 or not (stop_reason in ["victory", "defeat"])
		var metrics := {
			"phase": phase,
			"seed": seed_value,
			"repeat_index": r,
			"exit_code": exit_code,
			"winner": String(outcome.get("winner", "")),
			"battle_over": bool(outcome.get("battle_over", false)),
			"stop_reason": stop_reason,
			"turns": int(outcome.get("turns", 0)),
			"steps": int(outcome.get("steps", 0)),
			"error": String(result.get("error", "")),
			"failed": failed,
			"events_count": events.size(),
			"event_digest": event_digest,
			"metric_digest": metric_digest,
			"run_digest": run_digest,
			"skill_casts": runner.skill_casts.duplicate(true),
			"cast_total": runner.casts.size(),
			"casts": runner.casts.duplicate(true),
			"first_mp_exhaust": runner.first_mp_exhaust.duplicate(true),
			"lost_actions_total": runner.lost_actions_total,
			"lost_actions": runner.lost_actions.duplicate(true),
			"heal_overflow_total": runner.heal_overflow_total,
			"heal_overflow_by_skill": runner.heal_overflow_by_skill.duplicate(true),
		}
		if failed:
			failure_runs.append({
				"repeat_index": r,
				"exit_code": exit_code,
				"stop_reason": stop_reason,
				"error": String(result.get("error", "")),
			})
		if r == 0:
			first_metrics = metrics
	var reproducible := true
	for d in digests:
		if d != digests[0]:
			reproducible = false
			break
	first_metrics["repeat_count"] = repeat
	first_metrics["reproducible"] = reproducible
	first_metrics["digests"] = digests
	first_metrics["failed_runs"] = failure_runs
	if not failure_runs.is_empty():
		first_metrics["failed"] = true
	return first_metrics


func _summarize_phase(phase: String, records: Array) -> Dictionary:
	var count := records.size()
	var winners: Dictionary = {}
	var turns: Array = []
	var steps_total := 0
	var skill_casts: Dictionary = {}
	var cast_total := 0
	var mp_exhaust_seeds := 0
	var mp_exhaust_turns: Array = []
	var lost_total := 0
	var overflow_total := 0
	var overflow_by_skill: Dictionary = {}
	var stop_reasons: Dictionary = {}
	var failed_seeds: Array = []
	var failed_details: Array = []
	var non_reproducible: Array = []
	for rec in records:
		var r: Dictionary = rec
		var w := String(r.get("winner", ""))
		winners[w] = int(winners.get(w, 0)) + 1
		turns.append(int(r.get("turns", 0)))
		steps_total += int(r.get("steps", 0))
		var rec_casts: Dictionary = r.get("skill_casts", {})
		for sid in rec_casts:
			skill_casts[String(sid)] = int(skill_casts.get(String(sid), 0)) + int(rec_casts[sid])
		cast_total += int(r.get("cast_total", 0))
		var exhaust: Dictionary = r.get("first_mp_exhaust", {})
		if not exhaust.is_empty():
			mp_exhaust_seeds += 1
			mp_exhaust_turns.append(int(exhaust.get("turn", 0)))
		lost_total += int(r.get("lost_actions_total", 0))
		overflow_total += int(r.get("heal_overflow_total", 0))
		var rec_overflow: Dictionary = r.get("heal_overflow_by_skill", {})
		for sid in rec_overflow:
			overflow_by_skill[String(sid)] = int(overflow_by_skill.get(String(sid), 0)) + int(rec_overflow[sid])
		var sr := String(r.get("stop_reason", ""))
		stop_reasons[sr] = int(stop_reasons.get(sr, 0)) + 1
		if bool(r.get("failed", false)):
			failed_seeds.append(int(r.get("seed", 0)))
			failed_details.append({
				"seed": int(r.get("seed", 0)),
				"stop_reason": sr,
				"exit_code": int(r.get("exit_code", -1)),
				"error": String(r.get("error", "")),
				"failed_runs": r.get("failed_runs", []),
			})
		if not bool(r.get("reproducible", true)):
			non_reproducible.append(int(r.get("seed", 0)))
	turns.sort()
	var median := 0.0
	if not turns.is_empty():
		var mid := int(turns.size() / 2)
		if turns.size() % 2 == 0:
			median = float(int(turns[mid - 1]) + int(turns[mid])) / 2.0
		else:
			median = float(int(turns[mid]))
	return {
		"phase": phase,
		"seeds": count,
		"winner_counts": winners,
		"player_win_rate": (float(int(winners.get("player", 0))) / float(count)) if count > 0 else 0.0,
		"enemy_win_rate": (float(int(winners.get("enemy", 0))) / float(count)) if count > 0 else 0.0,
		"turns_median": median,
		"turns_min": int(turns[0]) if not turns.is_empty() else 0,
		"turns_max": int(turns[turns.size() - 1]) if not turns.is_empty() else 0,
		"steps_total": steps_total,
		"cast_total": cast_total,
		"skill_casts": skill_casts,
		"mp_exhaust_seeds": mp_exhaust_seeds,
		"mp_exhaust_first_turns": mp_exhaust_turns,
		"lost_actions_total": lost_total,
		"heal_overflow_total": overflow_total,
		"heal_overflow_by_skill": overflow_by_skill,
		"stop_reasons": stop_reasons,
		"failed_seeds": failed_seeds,
		"failed_details": failed_details,
		"non_reproducible_seeds": non_reproducible,
	}
