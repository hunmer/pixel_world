extends Node3D
## 一个战场一个风场，避免编辑器和独立演出视口互相修改参数。

var direction := Vector2(1.0, 0.35).normalized()
var strength := 1.0
var elapsed := 0.0
var wind := direction
var materials: Array[ShaderMaterial] = []


func advance(delta: float) -> void:
	elapsed += delta
	var gust := 0.85 + 0.28 * sin(elapsed * 0.79) + 0.12 * sin(elapsed * 1.93)
	wind = direction.normalized() * maxf(strength, 0.0) * gust
	for material in materials:
		material.set_shader_parameter("wind", wind)


func _process(delta: float) -> void:
	advance(delta)


var canopies := {}


func canopy(texture: Texture2D) -> ShaderMaterial:
	if not canopies.has(texture):
		var material := ShaderMaterial.new()
		material.shader = preload("res://shaders/battle_canopy.gdshader")
		material.set_shader_parameter("leaves", texture)
		canopies[texture] = material
		materials.append(material)
	return canopies[texture]
