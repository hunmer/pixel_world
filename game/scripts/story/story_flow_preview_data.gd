## story_flow_preview_data.gd — 预览步骤图与临时对话数据（不使用战斗触发器）。
extends RefCounted

const Captions := preload("res://scripts/story/story_captions.gd")
const PLAYABLE := ["scene", "video"]

var title := "章回流程预览"
var error := ""
var starts: Array[String] = []
var steps: Dictionary = {}
var routes: Dictionary = {}
var insertion_order := false
var videos: Dictionary = {}
var _backgrounds: Dictionary = {}
var _video_names: Dictionary = {}
var _scenes: Dictionary = {}


func _init(payload: Dictionary) -> void:
	var flow: Variant = payload.get("flow")
	if not flow is Dictionary or not flow.get("nodes") is Array or not flow.get("edges") is Array:
		error = "预览文件缺少有效的流程节点或连线。"
		return
	title = _text(flow.get("name"), title)
	var ordered: Array[String] = []
	var edges: Dictionary = {}
	for value: Variant in flow["nodes"]:
		if not value is Dictionary:
			error = "流程节点格式不正确。"
			return
		var id := _text(value.get("id"))
		var kind := _text(value.get("kind"))
		if id.is_empty() or edges.has(id) or kind not in ["scene", "video", "chapter", "map"]:
			error = "流程节点无效或重复：%s" % id
			return
		edges[id] = []
		if kind in PLAYABLE:
			steps[id] = value
			ordered.append(id)
	if ordered.is_empty():
		error = "流程没有可播放的 Video 或 Dialogue 步骤。"
		return
	if payload.get("videos") is Dictionary:
		videos = payload["videos"]
	if payload.get("videoNames") is Dictionary:
		_video_names = payload["videoNames"]
	if payload.get("backgrounds") is Dictionary:
		_backgrounds = payload["backgrounds"]
	_index_chapters(payload.get("chapters"))
	var node_id := _text(payload.get("nodeId"))
	if not node_id.is_empty():
		if not steps.has(node_id):
			error = "找不到可单独播放的步骤：%s" % node_id
		else:
			starts.append(node_id)
		return
	for value: Variant in flow["edges"]:
		if not value is Dictionary or not edges.has(value.get("from")) or not edges.has(value.get("to")):
			error = "流程连线指向不存在的节点。"
			return
		(edges[value["from"]] as Array).append(value)
	_build_routes(ordered, edges)


func _build_routes(ordered: Array[String], edges: Dictionary) -> void:
	var incoming: Dictionary = {}
	for id: String in ordered:
		var next := _playable_successors(id, edges)
		if not next.is_empty():
			routes[id] = next
			for route: Dictionary in next:
				incoming[route["id"]] = true
	if routes.is_empty():
		insertion_order = true
		starts.append(ordered[0])
		for index: int in range(ordered.size() - 1):
			routes[ordered[index]] = [{"id": ordered[index + 1], "label": ""}]
		return
	var reachable: Dictionary = {}
	for id: String in ordered:
		if not incoming.has(id):
			starts.append(id)
			_mark_reachable(id, reachable)
	# A closed authored loop has no source; allow one stable entry into each such region.
	for id: String in ordered:
		if not reachable.has(id):
			starts.append(id)
			_mark_reachable(id, reachable)


func _playable_successors(id: String, edges: Dictionary) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	var seen: Dictionary = {}
	var pending: Array = (edges[id] as Array).duplicate()
	var index := 0
	while index < pending.size():
		var route: Dictionary = pending[index]
		index += 1
		var target: String = route["to"]
		if seen.has(target):
			continue
		seen[target] = true
		var label := _text(route.get("label"))
		if steps.has(target):
			result.append({"id": target, "label": label})
		else:
			# Legacy nodes preserve connectivity without starting campaigns or battles.
			for edge: Dictionary in edges[target]:
				pending.append({"to": edge["to"], "label": _text(label, _text(edge.get("label")))})
	return result


func _mark_reachable(id: String, seen: Dictionary) -> void:
	var pending: Array[String] = [id]
	while not pending.is_empty():
		var current: String = pending.pop_back()
		if seen.has(current):
			continue
		seen[current] = true
		for route: Dictionary in routes.get(current, []):
			pending.append(route["id"])


func _index_chapters(value: Variant) -> void:
	if not value is Array:
		return
	for chapter: Variant in value:
		if not chapter is Dictionary or not chapter.get("scenes") is Array:
			continue
		for scene: Variant in chapter["scenes"]:
			if scene is Dictionary and scene.get("id") is String and not _scenes.has(scene["id"]):
				_scenes[scene["id"]] = {"chapter": chapter, "scene": scene}


func dialogue(ref_id: String) -> Dictionary:
	if not _scenes.has(ref_id):
		return {"ok": false, "error": "找不到对话：%s" % ref_id}
	var entry: Dictionary = _scenes[ref_id]
	var chapter: Dictionary = (entry["chapter"] as Dictionary).duplicate()
	var scene: Dictionary = (entry["scene"] as Dictionary).duplicate()
	# The flow itself triggers this scene. Preserve campaign trigger validation and source JSON.
	scene["trigger"] = Captions.TRIGGER_PRE_BATTLE
	chapter["scenes"] = [scene]
	var result := Captions.parse_document(chapter)
	if result.ok:
		result.captions["backgrounds"] = _backgrounds
	return result


func label_for(id: String) -> String:
	var step: Dictionary = steps[id]
	var ref_id := _text(step.get("refId"), id)
	if step["kind"] == "scene":
		var entry: Dictionary = _scenes.get(ref_id, {})
		var scene: Dictionary = entry.get("scene", {})
		return _text(scene.get("title"), ref_id)
	return "视频：%s" % _text(_video_names.get(ref_id), ref_id)


func next_for(id: String) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	var step: Dictionary = steps[id]
	var entry: Dictionary = _scenes.get(step.get("refId"), {}) if step["kind"] == "scene" else {}
	var scene: Dictionary = entry.get("scene", {})
	for route: Dictionary in routes.get(id, []):
		var target: Dictionary = steps[route["id"]]
		var label: String = route["label"]
		var options: Variant = scene.get("choices")
		if label.is_empty() and target["kind"] == "scene" and options is Array:
			for choice: Variant in options:
				if choice is Dictionary and choice.get("next_scene") == target.get("refId"):
					label = _text(choice.get("label"), _text(choice.get("id")))
					break
		result.append({"id": route["id"], "label": _text(label, label_for(route["id"]))})
	return result


static func _text(value: Variant, fallback: String = "") -> String:
	return value if value is String and not value.strip_edges().is_empty() else fallback
