## story_captions_overlay.gd — 复用 SRPG 对话视图播放章回 captions 幕（幕/lines
## 格式）。与 studio_dialogue_overlay（graph nodes 格式）并行：本通道消费
## StoryCaptions 解析产物，按 speakers.side 摆左右立绘、narrator 居中，跳过/快
## 进走 srpg_dialogue_view 既有能力。纯表现层：不碰结算内核，素材缺失一律
## 降级（无立绘/不切 BGM）并 push_warning 登记，不阻断。
extends CanvasLayer

signal finished
signal choice_selected(choice_id: String)

const DialogueView = preload("res://ui/srpg/views/srpg_dialogue_view.gd")
const Captions := preload("res://scripts/story/story_captions.gd")
const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")

const BGM_PATH_FORMAT := "res://assets/audio/bgm/%s.mp3"

var _view: SrpgView
var _captions: Dictionary
var _scene: Dictionary
var _index: int = 0
var _end_label: String = "继续"
var _preview_options: Dictionary
var _done := false
var _portrait_cache: Dictionary
var _bgm_player: AudioStreamPlayer
var _bgm_prev_stream: AudioStream
var _bgm_prev_playing := false


## 播放一幕：captions 为 StoryCaptions 解析产物，scene 为其中一幕 dict。
## end_label 为最后一行的推进按钮文案（战前幕可传“开始战斗”）。
## preview_options 仅由独立预览传入；可将流程分支显示在最后一行。
func play(captions: Dictionary, scene: Dictionary, end_label: String = "继续", preview_options: Dictionary = {}) -> void:
	layer = 40
	_captions = captions
	_scene = scene
	_index = 0
	_end_label = end_label
	_preview_options = preview_options
	_view = DialogueView.new()
	add_child(_view)
	_view.action_requested.connect(_on_action)
	_swap_bgm(str(scene.get("bgm", "")))
	_show_line()


## 手动收尾（外部不再等待时安全调用；幂等）。
func stop() -> void:
	_finish()


func _show_line() -> void:
	var lines: Array = _scene.get("lines", [])
	if _index >= lines.size():
		_finish()
		return
	var line: Dictionary = lines[_index]
	var speakers: Dictionary = _captions.get("speakers", {})
	var speaker_key := str(line.get("speaker", ""))
	var speaker: Dictionary = speakers.get(speaker_key, {}) if speakers.has(speaker_key) else {}
	var model := {
		"chapter_title": str(_scene.get("title", "")),
		"speaker": Captions.speaker_display_name(speaker),
		"speaker_title": str(speaker.get("title", "")),
		"text": str(line.get("text", "")),
		"can_skip": true,
		"advance_text": _end_label if _index == lines.size() - 1 else "继续",
	}
	if not _preview_options.is_empty():
		model["show_back"] = false
		if _index == lines.size() - 1:
			model["choices"] = _preview_options.get("choices", [])
	var color: Variant = speaker.get("color", null)
	if color is Color:
		model["speaker_color"] = color
	var side := str(speaker.get("side", "center"))
	var portrait := _resolve_speaker_portrait(speaker_key, speaker)
	if side == "left":
		if portrait != null:
			model["left_texture"] = portrait
		model["active_side"] = "left"
	elif side == "right":
		if portrait != null:
			model["right_texture"] = portrait
		model["active_side"] = "right"
	# center（含旁白）：无立绘、双侧不高亮。
	_view.set_model(model)
	_view.focus_first()


func _on_action(action: String, payload: Dictionary) -> void:
	if _done:
		return
	match action:
		"dialogue.skip":
			_finish()
		"dialogue.advance":
			if not (_view.model.get("choices", []) as Array).is_empty():
				return
			_index += 1
			_show_line()
		"dialogue.choice":
			var choice_id := str(payload.get("choice_id", ""))
			for choice: Dictionary in _view.model.get("choices", []):
				if choice["id"] == choice_id:
					choice_selected.emit(choice_id)
					_finish()
					return


## 说话人立绘：portrait 为 res:// 路径（busts 半身像），走 seed 内容解析通道；
## 缺失/解码失败返回 null（该侧不显示，不阻断），缓存含失败 null。
func _resolve_speaker_portrait(speaker_key: String, speaker: Dictionary) -> Texture2D:
	var path := str(speaker.get("portrait", ""))
	if path.is_empty():
		return null
	if _portrait_cache.has(path):
		return _portrait_cache[path]
	var texture: Texture2D = Resolver.load_texture(path)
	if texture == null:
		push_warning("story: 说话人立绘缺失（%s -> %s），该侧无立绘" % [speaker_key, path])
	_portrait_cache[path] = texture
	return texture


## 幕 BGM：bgm 为素材 id（约定 res://assets/audio/bgm/<id>.mp3）。缺失登记
## 警告不阻断；存在则经 Bgm autoload（Music 总线）切曲，幕毕恢复原曲。
func _swap_bgm(bgm_id: String) -> void:
	if bgm_id.is_empty():
		return
	var stream: AudioStream = Resolver.load_audio(BGM_PATH_FORMAT % bgm_id)
	if stream == null:
		push_warning("story: 幕 BGM 资产缺失（%s -> %s），保持当前音乐" % [bgm_id, BGM_PATH_FORMAT % bgm_id])
		return
	var bgm := _bgm_node()
	if bgm == null:
		return
	_bgm_player = bgm
	_bgm_prev_stream = bgm.stream
	_bgm_prev_playing = bgm.playing
	var looping: AudioStream = stream.duplicate()
	if "loop" in looping:
		looping.loop = true
	bgm.stream = looping
	bgm.play()


func _restore_bgm() -> void:
	if _bgm_player == null:
		return
	_bgm_player.stream = _bgm_prev_stream
	if _bgm_prev_playing and _bgm_prev_stream != null:
		_bgm_player.play()
	else:
		_bgm_player.stop()
	_bgm_player = null


func _bgm_node() -> AudioStreamPlayer:
	var root := get_tree().root if get_tree() != null else null
	if root == null:
		return null
	var node := root.get_node_or_null("Bgm")
	return node if node is AudioStreamPlayer else null


func _finish() -> void:
	if _done:
		return
	_done = true
	if _view != null:
		_view.hide()
	_restore_bgm()
	finished.emit()
	queue_free()
