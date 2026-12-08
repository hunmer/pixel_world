## studio_dialogue_overlay.gd — 复用 SRPG 对话视图播放战前分支。
extends CanvasLayer

signal finished

const DialogueView = preload("res://ui/srpg/views/srpg_dialogue_view.gd")
const StudioDialogue = preload("res://scripts/studio/studio_dialogue.gd")

var _view: SrpgView
var _nodes: Dictionary
var _current: String
var _title: String
var _asset_root: String
var _snapshot: Dictionary
var _blob_root: String
var _portrait_cache: Dictionary


## assets：{ root: String（发布版本目录或空）, snapshot: Dictionary（user_assets 快照）,
## blob_root: String（本地同步模式的服务器扁平 blob 库根或空） }。
## 节点声明 left_portrait/right_portrait（角色素材 ID）时从 root 解析帧 0 贴图；
## 解析失败该侧不显示立绘，不阻断对话。
func start(graph: Dictionary, title: String, assets: Dictionary = {}) -> void:
	layer = 40
	_nodes = graph["nodes"]
	_title = title
	var root := String(assets.get("root", ""))
	_asset_root = root if not root.is_empty() else "user://custom_assets"
	_blob_root = String(assets.get("blob_root", ""))
	var snapshot: Variant = assets.get("snapshot", {})
	_snapshot = snapshot if snapshot is Dictionary else {}
	_view = DialogueView.new()
	add_child(_view)
	_view.action_requested.connect(_on_action)
	_show_node(graph["first"])


## 立绘引用 → Texture2D。支持复合引用（StudioDialogue.parse_asset_ref 口径）：
## 纯 asset_id = 主图帧 0（旧语义）；#avatar / #expression:键 = 角色档案槽位原图。
## root/snapshot 缺素材、素材非 character 或槽位缺字节时返回 null（不阻断对话）。
## cache 跨节点复用查询结果（含失败 null——运行中 snapshot 不变，失败不会自愈，
## 缓存可避免同一缺失素材在每个节点重复探测磁盘）；空引用不入缓存。
static func resolve_portrait(asset_root: String, snapshot: Dictionary, portrait_ref: String, cache: Dictionary = {}, blob_root := "") -> Texture2D:
	if portrait_ref.is_empty() or asset_root.is_empty():
		return null
	if cache.has(portrait_ref):
		return cache[portrait_ref]
	var result: Texture2D = null
	var parsed := StudioDialogue.parse_asset_ref(portrait_ref)
	if parsed.is_empty():
		cache[portrait_ref] = null
		return null
	var asset_id := String(parsed["asset_id"])
	var slot := String(parsed["slot"])
	var key := String(parsed["key"])
	var descriptor: Variant = snapshot.get(asset_id)
	if descriptor is Dictionary and not descriptor.is_empty():
		if slot.is_empty():
			var frame := StudioUnitVisual.resolve_frame(asset_root, descriptor, blob_root)
			if bool(frame.get("ok", false)):
				var texture: Variant = frame.get("texture")
				if texture is Texture2D:
					result = texture
		else:
			var sha := _profile_sha(descriptor, slot, key)
			if not sha.is_empty():
				var load_result := StudioUnitVisual.load_blob_texture(asset_root, sha, blob_root)
				if bool(load_result.get("ok", false)):
					var slot_texture: Variant = load_result.get("texture")
					if slot_texture is Texture2D:
						result = slot_texture
	cache[portrait_ref] = result
	return result


## 从角色描述符取档案槽位字节哈希；无档案/无槽位/无字节返回空串。
static func _profile_sha(descriptor: Dictionary, slot: String, key: String) -> String:
	var profile: Variant = descriptor.get("profile")
	if not profile is Dictionary:
		return ""
	if slot == "avatar":
		var avatar: Variant = profile.get("avatar")
		return String(avatar.get("sha256", "")) if avatar is Dictionary else ""
	var collection_key := "expressions" if slot == "expression" else "voices"
	var collection: Variant = profile.get(collection_key)
	if not collection is Dictionary or not collection.has(key):
		return ""
	var entry: Variant = collection[key]
	return String(entry.get("sha256", "")) if entry is Dictionary else ""


func _show_node(id: String) -> void:
	_current = id
	if id.is_empty():
		_view.hide()
		finished.emit()
		queue_free()
		return
	var node: Dictionary = _nodes[id]
	var options: Array = []
	var choices: Array = node.get("choices", [])
	for index in range(choices.size()):
		options.append({"id": str(index), "label": choices[index]["text"]})
	var model := {
		"chapter_title": _title, "speaker": node["speaker"], "text": node["text"],
		"choices": options, "show_back": false, "can_skip": true,
		"advance_text": "开始战斗" if not node.has("next") else "继续",
	}
	var left_id := String(node.get("left_portrait", ""))
	var right_id := String(node.get("right_portrait", ""))
	var left_texture := resolve_portrait(_asset_root, _snapshot, left_id, _portrait_cache, _blob_root)
	var right_texture := resolve_portrait(_asset_root, _snapshot, right_id, _portrait_cache, _blob_root)
	if left_texture != null:
		model["left_texture"] = left_texture
	if right_texture != null:
		model["right_texture"] = right_texture
	# 立绘侧即说话人侧：仅右侧立绘时右栏高亮，否则左栏（默认）。
	if left_texture == null and right_texture != null:
		model["active_side"] = "right"
	_view.set_model(model)
	_view.focus_first()


func _on_action(action: String, payload: Dictionary) -> void:
	if _current.is_empty():
		return
	var node: Dictionary = _nodes[_current]
	var choices: Array = node.get("choices", [])
	match action:
		"dialogue.skip":
			_show_node("")
		"dialogue.advance":
			if choices.is_empty():
				_show_node(node.get("next", ""))
		"dialogue.choice":
			var option := str(payload.get("choice_id", ""))
			if option.is_valid_int() and int(option) >= 0 and int(option) < choices.size():
				_show_node(choices[int(option)]["to"])
