## story_captions.gd — 章回剧情 captions（幕/lines 格式）解析与校验。
##
## 数据源：game-archive 项目 story/captions/<file>.json（网页工作台 story 编辑器
## 产出；ch01_silver_tear_beacon.json 即第一章「银泪烽烟」四幕对话）。与战前
## graph 对话（studio_dialogue.gd，nodes 图格式）是两种并行格式，互不复用。
##
## 解析严格、呈现容错：结构/字段错误返回 {ok:false,error}（上层禁用剧情演出并
## 记日志，不阻断战斗）；side/color 等纯表现字段非法时降级（center/无色）而不
## 拒绝整份文件。主角方括号称谓（如 "[主角]"）按字面保留——运行时尚无主角名
## 机制（campaign 档案名是存档名，不是主角名），不做运行时替换。
class_name StoryCaptions
extends RefCounted

## 支持的触发器语法（ch01 契约；新语法由后续章节扩展并补测试）：
##   pre_battle / post_battle / turn_<N>_start / boss_engage_or_turn_<N>
const BACKGROUND_TRANSITIONS := ["crossfade", "fade_black", "fade_white", "slide_left", "slide_right"]

const TRIGGER_PRE_BATTLE := "pre_battle"
const TRIGGER_POST_BATTLE := "post_battle"
const TRIGGER_TURN_PREFIX := "turn_"
const TRIGGER_TURN_SUFFIX := "_start"
const TRIGGER_BOSS_PREFIX := "boss_engage_or_turn_"

const SIDES: Array[String] = ["left", "right", "center"]
const EMOTION_MAX_LEN := 32


## JSON 文本 -> {ok, error, captions}。captions 结构：
## {chapter_id, chapter_title, stage_name, speakers:{key:{name,title,side,portrait,expression_sheet,color(Color|null)}},
##  scenes:[{id,title,trigger,location,bgm,lines:[{speaker,emotion,text,voice_slot?,background?,transition?:{type,duration_ms}}]}]}
static func parse_text(json_text: String) -> Dictionary:
	if json_text.strip_edges().is_empty():
		return {"ok": false, "error": "captions 文本为空"}
	var json := JSON.new()
	if json.parse(json_text) != OK:
		return {"ok": false, "error": "JSON 解析失败（行 %d）" % json.get_error_line()}
	if not json.data is Dictionary:
		return {"ok": false, "error": "captions 根节点不是对象"}
	return parse_document(json.data)


## 已解析的 Dictionary -> 规范化结构（同上返回形状）。
static func parse_document(raw: Variant) -> Dictionary:
	if not raw is Dictionary:
		return {"ok": false, "error": "captions 根节点不是对象"}
	var doc: Dictionary = raw
	var chapter_id := str(doc.get("chapter_id", "")).strip_edges()
	if chapter_id.is_empty():
		return {"ok": false, "error": "chapter_id 为空"}
	var chapter_title := str(doc.get("chapter_title", ""))
	var speakers_result := _parse_speakers(doc.get("speakers", null))
	if not speakers_result.get("ok", false):
		return speakers_result
	var scenes_result := _parse_scenes(doc.get("scenes", null), speakers_result["speakers"])
	if not scenes_result.get("ok", false):
		return scenes_result
	var captions := {
		"chapter_id": chapter_id,
		"chapter_title": chapter_title,
		"stage_name": str(doc.get("stage_name", "")),
		"speakers": speakers_result["speakers"],
		"scenes": scenes_result["scenes"],
	}
	return {"ok": true, "error": "", "captions": captions}


## 说话人 -> 展示名：空名（旁白）返回“旁白”，否则按字面返回（含 [主角] 占位）。
static func speaker_display_name(speaker: Dictionary) -> String:
	var name := str(speaker.get("name", ""))
	if name.is_empty():
		return "旁白"
	return name


## 十六进制颜色 -> Color；空/非法返回 null（呈现层降级为默认色，不拒绝）。
static func color_from_hex(hex: Variant) -> Variant:
	var text := str(hex).strip_edges()
	if text.is_empty():
		return null
	if text.length() == 6:
		text = "#" + text
	if not text.begins_with("#") or text.length() != 7:
		return null
	for i in range(1, 7):
		if not text[i].is_valid_hex_number():
			return null
	return Color.html(text)


static func _parse_speakers(raw: Variant) -> Dictionary:
	if not raw is Dictionary or (raw as Dictionary).is_empty():
		return {"ok": false, "error": "speakers 不是非空对象"}
	var speakers: Dictionary = {}
	for key: Variant in (raw as Dictionary).keys():
		var speaker_key := str(key)
		var entry: Variant = (raw as Dictionary)[key]
		if not entry is Dictionary:
			return {"ok": false, "error": "speakers.%s 不是对象" % speaker_key}
		var record: Dictionary = entry
		var side := str(record.get("side", "center"))
		if not SIDES.has(side):
			# 纯表现字段：非法 side 降级为 center（居中无立绘），不拒绝整份文件。
			side = "center"
		var color_value: Variant = record.get("color", null)
		var color: Variant = color_from_hex(color_value) if color_value != null else null
		speakers[speaker_key] = {
			"name": str(record.get("name", "")),
			"title": str(record.get("title", "")),
			"side": side,
			"portrait": str(record.get("portrait", "")),
			"expression_sheet": str(record.get("expression_sheet", "")).strip_edges(),
			"color": color,
		}
	return {"ok": true, "error": "", "speakers": speakers}


static func _parse_scenes(raw: Variant, speakers: Dictionary) -> Dictionary:
	if not raw is Array or (raw as Array).is_empty():
		return {"ok": false, "error": "scenes 不是非空数组"}
	var scenes: Array = []
	var seen_ids: Dictionary = {}
	for index: int in range((raw as Array).size()):
		var value: Variant = (raw as Array)[index]
		if not value is Dictionary:
			return {"ok": false, "error": "scenes[%d] 不是对象" % index}
		var scene: Dictionary = value
		var scene_id := str(scene.get("id", "")).strip_edges()
		if scene_id.is_empty():
			return {"ok": false, "error": "scenes[%d].id 为空" % index}
		if seen_ids.has(scene_id):
			return {"ok": false, "error": "scenes 幕 id 重复：%s" % scene_id}
		seen_ids[scene_id] = true
		var trigger := str(scene.get("trigger", "")).strip_edges()
		if not trigger_is_valid(trigger):
			return {"ok": false, "error": "scenes[%d]（%s）触发器非法：%s" % [index, scene_id, trigger]}
		var lines_result := _parse_lines(scene.get("lines", null), speakers, scene_id)
		if not lines_result.get("ok", false):
			return lines_result
		scenes.append({
			"id": scene_id,
			"title": str(scene.get("title", "")),
			"trigger": trigger,
			"location": str(scene.get("location", "")),
			"bgm": str(scene.get("bgm", "")),
			"lines": lines_result["lines"],
		})
	return {"ok": true, "error": "", "scenes": scenes}


static func _parse_lines(raw: Variant, speakers: Dictionary, scene_id: String) -> Dictionary:
	if not raw is Array or (raw as Array).is_empty():
		return {"ok": false, "error": "幕 %s 的 lines 不是非空数组" % scene_id}
	var lines: Array = []
	for index: int in range((raw as Array).size()):
		var value: Variant = (raw as Array)[index]
		if not value is Dictionary:
			return {"ok": false, "error": "幕 %s lines[%d] 不是对象" % [scene_id, index]}
		var line: Dictionary = value
		var speaker := str(line.get("speaker", "")).strip_edges()
		if speaker.is_empty():
			return {"ok": false, "error": "幕 %s lines[%d].speaker 为空" % [scene_id, index]}
		if not speakers.has(speaker):
			return {"ok": false, "error": "幕 %s lines[%d].speaker 未在 speakers 中声明：%s" % [scene_id, index, speaker]}
		var text := str(line.get("text", ""))
		if text.strip_edges().is_empty():
			return {"ok": false, "error": "幕 %s lines[%d].text 为空" % [scene_id, index]}
		var emotion := str(line.get("emotion", "neutral"))
		if emotion.length() > EMOTION_MAX_LEN:
			# 表现字段：超长情绪名截断，不拒绝（未知情绪使用默认表情）。
			emotion = emotion.substr(0, EMOTION_MAX_LEN)
		var parsed := {"speaker": speaker, "emotion": emotion, "text": text}
		var slot: Variant = line.get("voice_slot")
		if slot is String and not slot.strip_edges().is_empty():
			parsed["voice_slot"] = slot.strip_edges()
		var background: Variant = line.get("background")
		if background is String and not background.strip_edges().is_empty():
			parsed["background"] = background.strip_edges()
			var effect: Variant = line.get("transition")
			if effect is Dictionary and effect.get("type") in BACKGROUND_TRANSITIONS:
				var ms: Variant = effect.get("duration_ms", 600)
				if (ms is int or ms is float) and ms >= 100 and ms <= 5000:
					parsed["transition"] = {"type": effect.type, "duration_ms": int(ms)}
		lines.append(parsed)
	return {"ok": true, "error": "", "lines": lines}


## 触发器语法校验：已知常量 + turn_<N>_start + boss_engage_or_turn_<N>。
static func trigger_is_valid(trigger: String) -> bool:
	if trigger == TRIGGER_PRE_BATTLE or trigger == TRIGGER_POST_BATTLE:
		return true
	if trigger.begins_with(TRIGGER_BOSS_PREFIX):
		var suffix := trigger.substr(TRIGGER_BOSS_PREFIX.length())
		return suffix.is_valid_int() and int(suffix) >= 1
	if trigger.begins_with(TRIGGER_TURN_PREFIX) and trigger.ends_with(TRIGGER_TURN_SUFFIX):
		var middle := trigger.substr(
			TRIGGER_TURN_PREFIX.length(),
			trigger.length() - TRIGGER_TURN_PREFIX.length() - TRIGGER_TURN_SUFFIX.length())
		return middle.is_valid_int() and int(middle) >= 1
	return false


## turn_<N>_start -> N；非该语法返回 -1。
static func trigger_turn_number(trigger: String) -> int:
	if not (trigger.begins_with(TRIGGER_TURN_PREFIX) and trigger.ends_with(TRIGGER_TURN_SUFFIX)):
		return -1
	var middle := trigger.substr(
		TRIGGER_TURN_PREFIX.length(),
		trigger.length() - TRIGGER_TURN_PREFIX.length() - TRIGGER_TURN_SUFFIX.length())
	if not middle.is_valid_int():
		return -1
	return int(middle)


## boss_engage_or_turn_<N> -> N；非该语法返回 -1。
static func trigger_boss_turn_number(trigger: String) -> int:
	if not trigger.begins_with(TRIGGER_BOSS_PREFIX):
		return -1
	var suffix := trigger.substr(TRIGGER_BOSS_PREFIX.length())
	if not suffix.is_valid_int():
		return -1
	return int(suffix)
