extends CanvasLayer
## celestial_display.gd — 等距光照调试场景的日月贴图，不参与场景受光。

const SUN_TEXTURE := preload("res://assets/lighting/sun.png")
const MOON_TEXTURE := preload("res://assets/lighting/moon.png")
const TRACK_WIDTH := 110.0
const TRACK_END_INSET := 36.0
const TRACK_HORIZON := 91.0
const TRACK_HEIGHT := 39.0

var _sun: Sprite2D
var _moon: Sprite2D
var _progress := 0.5
var _night_amount := 0.0


func _ready() -> void:
	_sun = _add_sprite("SunSprite", SUN_TEXTURE)
	_moon = _add_sprite("MoonSprite", MOON_TEXTURE)
	get_viewport().size_changed.connect(_update_sprites)
	_update_sprites()


func apply_time(progress: float, night_amount: float) -> void:
	_progress = fposmod(progress, 1.0)
	_night_amount = clampf(night_amount, 0.0, 1.0)
	if is_node_ready():
		_update_sprites()


func _add_sprite(sprite_name: String, sprite_texture: Texture2D) -> Sprite2D:
	var sprite := Sprite2D.new()
	sprite.name = sprite_name
	sprite.texture = sprite_texture
	sprite.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	add_child(sprite)
	return sprite


func _update_sprites() -> void:
	var right := get_viewport().get_visible_rect().end.x - TRACK_END_INSET
	_place_sprite(_sun, right, _progress - 0.25, 1.0 - _night_amount)
	_place_sprite(_moon, right, fposmod(_progress - 0.75, 1.0), _night_amount)


func _place_sprite(sprite: Sprite2D, right: float, elapsed: float, blend: float) -> void:
	var arc := clampf(elapsed * 2.0, 0.0, 1.0)
	var elevation := sin(arc * PI)
	var above_horizon := elapsed >= 0.0 and elapsed <= 0.5
	var alpha := blend * smoothstep(0.0, 0.18, elevation) if above_horizon else 0.0
	sprite.visible = alpha > 0.001
	sprite.modulate.a = alpha
	sprite.position = Vector2(right - TRACK_WIDTH * (1.0 - arc), TRACK_HORIZON - TRACK_HEIGHT * elevation).round()
