## game_bgm.gd — 常驻 BGM 播放器（Music 总线）；默认曲目实体在种子内容域，
## 经 seed_content_resolver 按旧身份路径运行时加载（preload 实体已移出仓库）。
extends AudioStreamPlayer

const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")
const DEFAULT_TRACK_PATH := "res://assets/audio/bgm/bgm_menu_main.mp3"
const VOLUME_DB := -24.0

var _active_worlds := 0


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	bus = &"Music"
	volume_db = VOLUME_DB
	var base := Resolver.load_audio(DEFAULT_TRACK_PATH)
	if base is AudioStreamMP3:
		var looped := base.duplicate() as AudioStreamMP3
		looped.loop = true
		stream = looped
		play()
	else:
		push_warning("game_bgm: 默认曲目缺失或非 MP3（%s），BGM 静默" % DEFAULT_TRACK_PATH)


func yield_to_world(world_audio: Node) -> void:
	world_audio.tree_exited.connect(_on_world_audio_exited, CONNECT_ONE_SHOT)
	_active_worlds += 1
	stream_paused = true


func _on_world_audio_exited() -> void:
	_active_worlds -= 1
	stream_paused = _active_worlds > 0
