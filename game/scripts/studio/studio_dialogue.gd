## studio_dialogue.gd — 工作室关卡的无环战前对话数据。
## 立绘/语音支持角色档案复合引用：<assetId>（主图）| <assetId>#avatar
## | <assetId>#expression:<键> | <assetId>#voice:<键>；严格格式由服务端
## validateDialogue 把关，这里做长度与字符集校验（live-sync 数据已过服务端校验）。
extends RefCounted

const _ID_CHARS := "abcdefghijklmnopqrstuvwxyz0123456789_.-"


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
			if node.has(portrait_key) and not _valid_portrait_ref(node[portrait_key], 160):
				return _invalid("对话立绘必须引用角色素材或档案槽位，最多 160 字符")
		if node.has("voice") and not _valid_voice_ref(node["voice"], 160):
			return _invalid("对话语音必须引用角色档案语音槽位，最多 160 字符")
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


## 素材 ID 规则（与服务端 STRICT_ID_PATTERN 同构）：小写字母开头，a-z0-9_.-，≤64。
static func _valid_id(value: String) -> bool:
	if value.is_empty() or value.length() > 64:
		return false
	var first: String = value[0]
	if not (first >= "a" and first <= "z"):
		return false
	for i in range(1, value.length()):
		if not (value[i] in _ID_CHARS):
			return false
	return true


## 立绘校验（服务端 portraitRefPattern 同构）：纯 assetId / #avatar / #expression:键，不允许语音槽。
static func _valid_portrait_ref(value: Variant, limit: int) -> bool:
	if not (value is String):
		return false
	var parsed := parse_asset_ref(String(value))
	if String(value).length() > limit or parsed.is_empty():
		return false
	var slot := String(parsed.get("slot", ""))
	return slot == "" or slot == "avatar" or slot == "expression"


## 语音引用必须带 #voice: 槽位（服务端 voiceRefPattern 同构）。
static func _valid_voice_ref(value: Variant, limit: int) -> bool:
	if not (value is String):
		return false
	var parsed := parse_asset_ref(String(value))
	return bool(parsed.get("slot", "") == "voice" and String(value).length() <= limit)


## 解析复合引用为 { asset_id, slot, key }；无 # 时 slot/key 为空串；格式非法返回空字典。
static func parse_asset_ref(ref: String) -> Dictionary:
	# allow_empty=true：保留空段，"a#" / "#a" / "a##b" 全部落入非法分支。
	var parts: PackedStringArray = ref.split("#", true)
	if parts.size() == 1:
		return { "asset_id": parts[0], "slot": "", "key": "" } if _valid_id(parts[0]) else {}
	if parts.size() != 2:
		return {}
	var slot_parts: PackedStringArray = parts[1].split(":", true)
	if slot_parts.size() == 1 and slot_parts[0] == "avatar":
		return { "asset_id": parts[0], "slot": "avatar", "key": "" } if _valid_id(parts[0]) else {}
	if slot_parts.size() != 2 or not (slot_parts[0] == "expression" or slot_parts[0] == "voice"):
		return {}
	if not _valid_id(parts[0]) or not _valid_id(slot_parts[1]):
		return {}
	return { "asset_id": parts[0], "slot": slot_parts[0], "key": slot_parts[1] }


static func _invalid(error: String) -> Dictionary:
	return {"ok": false, "error": error}
