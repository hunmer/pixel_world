## studio_dialogue.gd — 工作室关卡的无环战前对话数据。
extends RefCounted


static func parse(raw: Variant) -> Dictionary:
	if not raw is Array or raw.size() > 128:
		return _invalid("对话必须为数组，最多 128 节")
	var nodes: Dictionary = {}
	var first := ""
	for value: Variant in raw:
		if not value is Dictionary:
			return _invalid("对话节必须为对象")
		var node: Dictionary = value
		if not _valid_text(node.get("id"), 64) or nodes.has(node["id"]):
			return _invalid("对话 ID 缺失或重复")
		if not _valid_text(node.get("speaker"), 80) or not _valid_text(node.get("text"), 2000):
			return _invalid("说话者或台词无效")
		if node.has("next") and not _valid_text(node["next"], 64):
			return _invalid("对话后续节点无效")
		for portrait_key in ["left_portrait", "right_portrait"]:
			if node.has(portrait_key) and not _valid_text(node[portrait_key], 64):
				return _invalid("对话立绘必须引用角色素材 ID，最多 64 字符")
		var choices: Variant = node.get("choices", [])
		if not choices is Array or choices.size() > 8 or (node.has("next") and not choices.is_empty()):
			return _invalid("对话节点的选项无效")
		for choice: Variant in choices:
			if not choice is Dictionary or not _valid_text(choice.get("text"), 200) or not _valid_text(choice.get("to"), 64):
				return _invalid("对话选项的文字或目标无效")
		var id: String = node["id"]
		if first.is_empty():
			first = id
		nodes[id] = node.duplicate(true)
	var visited: Dictionary = {}
	if not first.is_empty() and not _visit(first, nodes, visited):
		return _invalid("对话目标缺失或存在循环")
	if visited.size() != nodes.size():
		return _invalid("存在不可达对话")
	return {"ok": true, "first": first, "nodes": nodes}


static func _visit(id: String, nodes: Dictionary, visited: Dictionary) -> bool:
	if visited.has(id):
		return visited[id]
	if not nodes.has(id):
		return false
	visited[id] = false
	var node: Dictionary = nodes[id]
	if node.has("next") and not _visit(node["next"], nodes, visited):
		return false
	for choice: Dictionary in node.get("choices", []):
		if not _visit(choice["to"], nodes, visited):
			return false
	visited[id] = true
	return true


static func _valid_text(value: Variant, limit: int) -> bool:
	return value is String and value.length() <= limit and not value.strip_edges().is_empty()


static func _invalid(error: String) -> Dictionary:
	return {"ok": false, "error": error}
