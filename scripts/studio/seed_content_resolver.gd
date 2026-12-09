## seed_content_resolver.gd — 素材实体共享解析器（旧 res://assets 身份 → 种子内容实体）
##
## 布局契约见 docs/asset_entity_migration.md：位图/音频实体由
## game-archive/server/seed/content 单一持有（.gdignore 域，不经 Godot import）。
## 消费方一律持旧身份路径（res://assets/…，存档/稳定 ID 契约不变），经本类
## 解析为实际可读路径后用 FileAccess 原位读字节解码（开发模式磁盘绝对 /
## res:// 皆可读；导出包形态由 SeedContentPack.ensure_mounted() 自动挂载
## 边车包，幂等）。种子里没有的（未迁/保留域资源）自动回退旧 res:// 路径，
## 已导入资源仍走导入管线。任何一侧都读不到时返回 null / ""，由调用方降级。
##
## 用法（消费方迁移的统一改法）：
##   const Resolver := preload("res://scripts/studio/seed_content_resolver.gd")
##   var tex := Resolver.load_texture("res://assets/ui/items/01.png")   # png/webp/jpg
##   var sfx := Resolver.load_audio("res://assets/audio/sfx/combat/x.mp3")  # mp3/wav/ogg
##   var path := Resolver.resolve("res://assets/bg/home-background.png")
extends RefCounted

const SEED_ROOT := "res://game-archive/server/seed/content"
## 历史来源前缀（目录由 tactics-studio 改名而来）：旧存档/旧战场 JSON 里的
## res://tactics-studio/… 来源标识与此前的种子键同源，兼容剥前缀后照常解析。
const LEGACY_SEED_ROOT := "res://tactics-studio/server/seed/content"
const LEGACY_ASSETS_ROOT := "res://assets/"
const SeedPack := preload("res://scripts/studio/seed_content_pack.gd")


## 归一化为种子内容相对键：res://assets/<rel>、SEED_ROOT/<rel>、历史
## LEGACY_SEED_ROOT/<rel> 与裸相对路径（如 "characters/busts/hero.png"、
## "combat/sfx_axe_swing.mp3"）→ <rel>；其余前缀（markers / music /
## sound_effect / tiles 等保留域）返回 ""。
static func relative_key(path: String) -> String:
	if path.begins_with(LEGACY_ASSETS_ROOT):
		return path.substr(LEGACY_ASSETS_ROOT.length())
	if path.begins_with(SEED_ROOT + "/"):
		return path.substr(SEED_ROOT.length() + 1)
	if path.begins_with(LEGACY_SEED_ROOT + "/"):
		return path.substr(LEGACY_SEED_ROOT.length() + 1)
	if not path.begins_with("res://") and not path.begins_with("user://") \
			and not path.is_absolute_path():
		return path
	return ""


## 身份路径 → 实际可读路径（FileAccess 双形态有效）。种子优先、旧路径回退；
## 两侧皆无返回 ""。未知前缀（保留域 res:// 引用）按原样探测后返回。
static func resolve(path: String) -> String:
	if path.is_empty():
		return ""
	SeedPack.ensure_mounted()
	var key := relative_key(path)
	if key != "":
		var seed_path := SEED_ROOT + "/" + key
		if FileAccess.file_exists(seed_path):
			return seed_path
		var legacy_path := LEGACY_ASSETS_ROOT + key
		if _res_exists(legacy_path):
			return legacy_path
		return ""
	if _res_exists(path):
		return path
	return ""


## 存在性探测（resolve 结果非空）。
static func exists(path: String) -> bool:
	return resolve(path) != ""


## 加载纹理（png/webp/jpg/jpeg）。res:// 已导入资源优先导入管线；种子原始
## 字节走 FileAccess 解码。缺失/解码失败返回 null，调用方自行降级。
static func load_texture(path: String) -> Texture2D:
	var resolved := resolve(path)
	if resolved == "":
		return null
	if ResourceLoader.exists(resolved):
		var imported: Variant = load(resolved)
		if imported is Texture2D:
			return imported
	return _decode_texture(resolved, path)


## 加载音频（mp3/wav/ogg）。res:// 已导入资源优先导入管线；种子原始字节
## 走 FileAccess 解码（AudioStream*.load_from_buffer）。缺失/解码失败返回 null。
## 注意：返回原始流，循环等属性由调用方 duplicate 后自行设置。
static func load_audio(path: String) -> AudioStream:
	var resolved := resolve(path)
	if resolved == "":
		return null
	if ResourceLoader.exists(resolved):
		var imported: Variant = load(resolved)
		if imported is AudioStream:
			return imported
	return _decode_audio(resolved, path)


static func _res_exists(path: String) -> bool:
	return FileAccess.file_exists(path) or ResourceLoader.exists(path)


## identity_path：调用方传入的身份路径（旧 res://assets/...）。解码产物是运行时
## 新建资源，resource_path 为空；标注身份路径让「纹理来自哪个逻辑资源」可追溯
## （契约/UI 按 resource_path 斤斤计较）。注意必须用 take_over_path()：
## 普通属性赋值等价 set_path，会把资源注册进 ResourceCache，同身份路径第二次
## 解码即报 "Another resource is loaded from path … cyclic resource inclusion"
## 且赋值失效；take_over_path 强制接管注册（覆盖旧项，不报错）。
static func _decode_texture(resolved: String, identity_path: String) -> Texture2D:
	var bytes := FileAccess.get_file_as_bytes(resolved)
	if bytes.is_empty():
		return null
	var image := Image.new()
	var err := FAILED
	var lower := resolved.to_lower()
	if lower.ends_with(".png"):
		err = image.load_png_from_buffer(bytes)
	elif lower.ends_with(".webp"):
		err = image.load_webp_from_buffer(bytes)
	elif lower.ends_with(".jpg") or lower.ends_with(".jpeg"):
		err = image.load_jpg_from_buffer(bytes)
	else:
		return null
	if err != OK:
		return null
	var tex := ImageTexture.create_from_image(image)
	if tex != null:
		tex.take_over_path(identity_path)
	return tex


static func _decode_audio(resolved: String, identity_path: String) -> AudioStream:
	var bytes := FileAccess.get_file_as_bytes(resolved)
	if bytes.is_empty():
		return null
	var lower := resolved.to_lower()
	var stream: AudioStream = null
	if lower.ends_with(".mp3"):
		stream = AudioStreamMP3.load_from_buffer(bytes)
	elif lower.ends_with(".wav"):
		stream = AudioStreamWAV.load_from_buffer(bytes)
	elif lower.ends_with(".ogg"):
		stream = AudioStreamOggVorbis.load_from_buffer(bytes)
	if stream != null:
		stream.take_over_path(identity_path)
	return stream
