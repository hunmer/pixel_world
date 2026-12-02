extends AudioStreamPlayer

const DEFAULT_TRACK := preload("res://assets/audio/bgm/bgm_menu_main.mp3")
const VOLUME_DB := -24.0

var _active_worlds := 0


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	var looped := DEFAULT_TRACK.duplicate() as AudioStreamMP3
	looped.loop = true
	bus = &"Music"
	stream = looped
	volume_db = VOLUME_DB
	play()


func yield_to_world(world_audio: Node) -> void:
	world_audio.tree_exited.connect(_on_world_audio_exited, CONNECT_ONE_SHOT)
	_active_worlds += 1
	stream_paused = true


func _on_world_audio_exited() -> void:
	_active_worlds -= 1
	stream_paused = _active_worlds > 0
