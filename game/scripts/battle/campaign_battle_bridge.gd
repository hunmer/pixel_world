## campaign_battle_bridge.gd — 冒险出征、战场恢复、热重载交接与结算路由。
extends RefCounted

const HUB_SCENE := "res://scenes/Campaign.tscn"
const BATTLE_SCENE := "res://scenes/Battle.tscn"


## 出征/恢复/热重载共用的 battle_args 组装器。
## prepared: session.prepare_battle / prepare_live_reload / get_interrupted_battle 的结果；
## opts: {resume: bool, save_state: Dictionary, save_notice: String}（缺省即普通出征口径）。
static func battle_args_for(prepared: Dictionary, opts: Dictionary = {}) -> Dictionary:
	var args := {
		"chapter": prepared["chapter"],
		"return_to": HUB_SCENE,
		"campaign_token": String(prepared.get("token", "")),
		"campaign_level_id": String(prepared.get("level_id", "")),
		"save_identity": "",
		# 档案难度档：battle 侧优先于全局设置注入敌方 AI
		"difficulty": String(prepared.get("difficulty", "normal")),
	}
	if bool(opts.get("resume", false)):
		args["save_state"] = opts.get("save_state", {})
		args["campaign_resume"] = true
	var notice := String(opts.get("save_notice", ""))
	if not notice.is_empty():
		args["save_notice"] = notice
	return args


## 战场热重载交接口径（battle_hot_reload.apply_candidate 用）：
## 新出征态 + save_notice 提示 + hot_reload 标记（battle.gd 据此可区分回放口径）。
static func hot_reload_args(prepared: Dictionary) -> Dictionary:
	var args := battle_args_for(prepared, {"save_notice": "战场已更新 · 已从出征前状态重新部署，从第 1 回合继续"})
	args["hot_reload"] = true
	return args


static func resume_battle(tree: SceneTree) -> Dictionary:
	var session: Node = tree.root.get_node_or_null("CampaignSession")
	var args: Node = tree.root.get_node_or_null("SceneArgs")
	if session == null or args == null:
		return {"ok": false, "error": "冒险服务尚未就绪。"}
	var interrupted: Dictionary = session.get_interrupted_battle()
	if interrupted.is_empty() or not interrupted.has("chapter"):
		return {"ok": false, "error": "没有可恢复的战场快照，请选择重新战斗。"}
	var level_id := String(interrupted.get("level_id", ""))
	var resume_args := battle_args_for(interrupted, {"resume": true, "save_state": interrupted.get("state", {})})
	# 恢复口径的难度取档案当前档（prepare_battle 的 prepared 不在手上）。
	resume_args["difficulty"] = String(session.get_profile().get("difficulty", "normal"))
	resume_args["campaign_level_id"] = level_id
	args.battle_args = resume_args
	var err: Error = tree.change_scene_to_file(BATTLE_SCENE)
	if err != OK:
		args.battle_args = {}
		return {"ok": false, "error": "无法恢复战场（%d）。" % err}
	return {"ok": true}


static func enter_battle(tree: SceneTree, level_id: String, restart: bool = false) -> Dictionary:
	var session: Node = tree.root.get_node_or_null("CampaignSession")
	var args: Node = tree.root.get_node_or_null("SceneArgs")
	if session == null or args == null:
		return {"ok": false, "error": "冒险服务尚未就绪。"}
	var prepared: Dictionary = session.restart_interrupted_battle() if restart else session.prepare_battle(level_id)
	if not bool(prepared.get("ok", false)):
		return prepared
	level_id = str(prepared["level_id"])
	args.battle_args = battle_args_for(prepared)
	var err: Error = tree.change_scene_to_file(BATTLE_SCENE)
	if err != OK:
		session.settle_battle(String(prepared["token"]), &"abandon", prepared["chapter"])
		args.battle_args = {}
		return {"ok": false, "error": "无法打开战场（%d）。" % err}
	print("[campaign] enter level=%s token=%s" % [level_id, String(prepared["token"])])
	return {"ok": true}


static func settle(tree: SceneTree, token: String, result: StringName, chapter: Dictionary) -> Dictionary:
	var session: Node = tree.root.get_node_or_null("CampaignSession")
	if session == null:
		return {"ok": false, "error": "冒险服务不可用，请重试保存。"}
	return session.settle_battle(token, result, chapter)
