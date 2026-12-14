## scenes/scene_args.gd — 场景间传参（autoload 单例）
## Godot change_scene 不带参，用一个全局单例暂存待传递的数据。

extends Node

const StartupConfigScript = preload("res://scripts/scenes/startup_config.gd")
var startup_config := StartupConfigScript.new()
var startup_consumed: bool = false
var pending_project_id := ""


func enter_project(project_id: String) -> Error:
	pending_project_id = project_id
	var result := get_tree().change_scene_to_file(StartupConfigScript.GAME_SCENE)
	if result != OK:
		pending_project_id = ""
	return result


func _ready() -> void:
	get_tree().scene_changed.connect(_record_current_scene)
	# F6 直接运行场景也应记录；初始场景不一定触发 scene_changed。
	_record_current_scene.call_deferred()


func _record_current_scene() -> void:
	if not CmdArgs.get_string("studio-map-preview", "").is_empty():
		return
	var scene: Node = get_tree().current_scene
	if scene == null or scene.scene_file_path in [StartupConfigScript.GAME_SCENE, "res://scenes/StoryFlowPreview.tscn"]:
		return
	startup_consumed = true
	startup_config.record_scene(scene.scene_file_path)

## 战斗参数（Campaign.tscn → Battle.tscn，组装见 campaign_battle_bridge.gd）：
##   普通出征:  { chapter, return_to, campaign_token, campaign_level_id,
##               save_identity:"", difficulty }
##   恢复中断:  + { save_state, campaign_resume: true }
##   热重载交接(battle_hot_reload.apply_candidate 换场景): + { save_notice, hot_reload: true }
##               —— 旧战场已被会话端 commit_live_reload 原子取代，不再写回存档。
var battle_args: Dictionary = {}
## 关卡选择传给 LevelPreload 的 levelId
var pending_level_id: String = ""

## LevelSelect 用：编辑器传回的来源场景
var level_select_return_to: String = "res://scenes/Title.tscn"
