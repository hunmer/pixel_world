## story_flow_preview_contract.gd — 真实 Theora 与章回对话混播、路线选择和隔离。
extends SceneTree

const Preview := preload("res://scenes/StoryFlowPreview.tscn")
const Data := preload("res://scripts/story/story_flow_preview_data.gd")
const Player := preload("res://scripts/scenes/story_flow_preview.gd")
# Synthetic 64 × 48 color clip, generated with FFmpeg's color source and libtheora.
const VIDEO := "res://tests/fixtures/story_flow_preview.ogv"

var _fails := 0


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var payload := _payload()
	var data := Data.new(payload)
	_check(data.error.is_empty() and data.starts == ["video"], "explicit edges determine start, not node order")
	_check(data.next_for("video")[0]["id"] == "dialogue", "legacy map bridges without playback")
	_check(data.next_for("dialogue") == [{"id": "left", "label": "走左边"}, {"id": "right", "label": "路线乙"}], "choice and explicit edge labels")
	_check(data.dialogue("dialogue")["ok"], "flow accepts non-battle scene trigger")
	_check(payload["chapters"][0]["scenes"][0]["trigger"] == "mid_event", "never mutate chapter source")
	var order_payload := payload.duplicate(true)
	order_payload["flow"]["edges"] = []
	var ordered := Data.new(order_payload)
	_check(ordered.insertion_order and ordered.starts == ["right"], "unlinked steps follow insertion order")
	_check(ordered.next_for("right")[0]["id"] == "video", "unlinked order omits legacy nodes")
	var start_payload := payload.duplicate(true)
	start_payload["flow"]["nodes"].append({"id": "extra", "kind": "scene", "refId": "left"})
	_check(Data.new(start_payload).starts == ["video", "extra"], "linked paths preserve disconnected starts")

	var chain := {
		"flow": {"id": "prologue", "nodes": [{"id": "a", "kind": "scene", "refId": "left"}], "edges": [], "transitions": [{"to": "first"}]},
		"nextFlows": [{"id": "first", "name": "第一章", "nodes": [{"id": "b", "kind": "scene", "refId": "right"}, {"id": "m", "kind": "map", "refId": "ford"}], "edges": []}],
		"chapters": payload.chapters,
	}
	for skip in [false, true]:
		var run: Player = Preview.instantiate()
		run.embedded = true
		root.add_child(run)
		chain.skipFirst = skip
		run.start_preview(chain)
		if not skip:
			_check(run.current_step == "a", "新存档从序章开始")
			run._dialogue.get_child(0).emit_action("dialogue.advance", {})
		await process_frame
		await process_frame
		_check(run.state == "dialogue" and run.chapter_name == "第一章" and run.current_step == "b", "序章结束或旧档接续后进入第一章")
		_check(run.destination_map == "ford", "沿用第一章地图")
		run.free()

	# Use a process-specific external path as the archive endpoint does; don't load an imported resource.
	var temp_path := ProjectSettings.globalize_path("user://story-flow-preview-test-%s.ogv" % OS.get_process_id())
	var copy := FileAccess.open(temp_path, FileAccess.WRITE)
	if copy == null:
		_check(false, "open temporary video path")
		quit(1)
		return
	copy.store_buffer(FileAccess.get_file_as_bytes(VIDEO))
	copy.close()
	payload["videos"] = {"clip": temp_path}
	var player := _player(payload)
	_check(player.state == "video" and player.current_step == "video", "real Theora stream starts")
	await process_frame
	await process_frame
	var toolbar := player._video_toolbar as PixelMargin
	var skip := toolbar.get_child(0) as Control
	_check(toolbar.get_child_count() == 1, "视频播放时只显示跳过按钮")
	_check(skip.get_rect().end.is_equal_approx(toolbar.size - Vector2(toolbar.margin_right_v, toolbar.margin_bottom_v)), "跳过按钮位于右下角")
	var deadline := Time.get_ticks_msec() + 3500
	while player.state in ["video", "transition"] and Time.get_ticks_msec() < deadline:
		await create_timer(0.02).timeout
	_check(player.state == "dialogue" and player.current_step == "dialogue", "native finished starts dialogue automatically")
	var dialogue := player.get_node_or_null("PreviewDialogue")
	if dialogue != null:
		var view := dialogue.get_child(0) as SrpgView
		_check(view.model["text"] == "1st line", "uses real SRPG dialogue view with first line")
		view.emit_action("dialogue.advance", {})
		_check(view.model["text"] == "2nd line" and view.model["choices"].size() == 2, "last line offers the authored routes")
		view.emit_action("dialogue.choice", {"choice_id": "right"})
		await process_frame
		await process_frame
		_check(player.state == "dialogue" and player.current_step == "right", "choosing a route starts only its target")
		var next := player._dialogue.get_child(0) as SrpgView
		next.emit_action("dialogue.advance", {})
		await process_frame
		await process_frame
		_check(player.state == "finished", "terminal node ends preview")
	player.free()
	DirAccess.remove_absolute(temp_path)

	var isolated := payload.duplicate(true)
	isolated["nodeId"] = "dialogue"
	player = _player(isolated)
	_check(player.current_step == "dialogue", "isolated action ignores earlier video")
	var isolated_view := player.get_node("PreviewDialogue").get_child(0) as SrpgView
	isolated_view.emit_action("dialogue.advance", {})
	_check(isolated_view.model["choices"].is_empty(), "isolated dialogue does not offer graph branches")
	isolated_view.emit_action("dialogue.advance", {})
	await process_frame
	await process_frame
	_check(player.state == "finished", "isolated action never follows graph links")
	player.free()

	player = _player(payload)
	_check(player.state == "error", "missing video reports an error instead of pausing or silently advancing")
	player.free()
	var invalid := FileAccess.open(temp_path, FileAccess.WRITE)
	if invalid != null:
		invalid.store_string("Not an Ogg file")
		invalid.close()
		player = _player(payload)
		_check(player.state == "error", "invalid Theora file reports an error")
		player.free()
		DirAccess.remove_absolute(temp_path)
	else:
		_check(false, "create invalid video for negative case")
	if _fails == 0:
		print("STORY_FLOW_PREVIEW_CONTRACT_OK")
	quit(0 if _fails == 0 else 1)


func _player(payload: Dictionary) -> Player:
	var player: Player = Preview.instantiate()
	root.add_child(player)
	player.start_preview(payload)
	return player


func _payload() -> Dictionary:
	return {
		"flow": {
			"id": "flow", "name": "Mixed media",
			"nodes": [
				{"id": "right", "kind": "scene", "refId": "right"},
				{"id": "legacy", "kind": "map", "refId": "old_map"},
				{"id": "video", "kind": "video", "refId": "clip"},
				{"id": "dialogue", "kind": "scene", "refId": "dialogue"},
				{"id": "left", "kind": "scene", "refId": "left"},
			],
			"edges": [
				{"id": "1", "from": "video", "to": "legacy"},
				{"id": "2", "from": "legacy", "to": "dialogue"},
				{"id": "3", "from": "dialogue", "to": "left"},
				{"id": "4", "from": "dialogue", "to": "right", "label": "路线乙"},
			],
		},
		"chapters": [{
			"chapter_id": "chapter", "speakers": {"a": {"name": "Speaker"}},
			"scenes": [
				{"id": "dialogue", "trigger": "mid_event", "lines": [
					{"speaker": "a", "text": "1st line"}, {"speaker": "a", "text": "2nd line"},
				], "choices": [{"id": "left_choice", "label": "走左边", "next_scene": "left"}]},
				{"id": "left", "lines": [{"speaker": "a", "text": "Left"}]},
				{"id": "right", "lines": [{"speaker": "a", "text": "Right"}]},
			],
		}],
	}


func _check(ok: bool, label: String) -> void:
	if not ok:
		_fails += 1
		push_error("story_flow_preview: " + label)
