## battle_entry_transition.gd — 将会话决策交给战斗场景。
extends RefCounted

const BATTLE_SCENE := "res://scenes/Battle.tscn"


static func enter(tree: SceneTree, entry: Dictionary, return_to: String) -> Error:
	var chapter: Dictionary = entry.get("chapter", {})
	if chapter.is_empty():
		return ERR_INVALID_DATA
	var identity := String(entry.get("identity", ""))
	var args := {
		"chapter": chapter,
		"return_to": return_to,
		"hosting": bool(entry.get("hosting", false)),
		"save_identity": identity,
	}
	var state: Dictionary = entry.get("state", {})
	if not state.is_empty():
		args["save_state"] = state
	var notice := String(entry.get("notice", ""))
	if not notice.is_empty():
		args["save_notice"] = notice
	var error := tree.change_scene_to_file(BATTLE_SCENE)
	if error != OK:
		return error
	GameSession.open_battle(identity, String(entry.get("kind", "")),
		String(entry.get("source", "")), entry.get("initial", chapter))
	SceneArgs.battle_args = args
	return OK
