## srpg_assets.gd — SRPG 原型 PNG 与立绘路径的唯一解析器；不持有业务状态。
## 立绘加载经 seed_content_resolver：res://assets 旧身份路径自动回退种子
## 内容实体（docs/asset_entity_migration.md），保留域路径仍走导入管线。
class_name SrpgAssets
extends RefCounted

const UI_DIR: String = "res://srpg-ui-prototype/assets/ui/"
const PORTRAIT_DIR: String = "res://srpg-ui-prototype/assets/portraits/"
const RIGHT_FACING_PORTRAITS: Array[String] = ["elwin"]
const SeedResolver := preload("res://scripts/studio/seed_content_resolver.gd")


static func ui_path(file_or_path: String) -> String:
	if file_or_path.begins_with("res://"):
		return file_or_path
	return UI_DIR + file_or_path.get_file()


static func ui_texture(file_or_path: String) -> Texture2D:
	if file_or_path.is_empty():
		return null
	var path := ui_path(file_or_path)
	if not ResourceLoader.exists(path):
		push_warning("SRPG UI texture missing or not imported: %s" % path)
		return null
	return load(path) as Texture2D


static func portrait_path(value: String, bust: bool = false) -> String:
	if value.is_empty():
		return ""
	if value.begins_with("res://"):
		return value
	var key := value.get_file().get_basename()
	key = key.trim_suffix("_head").trim_suffix("_bust")
	return PORTRAIT_DIR + key + ("_bust.png" if bust else "_head.png")


static func portrait(value: String, bust: bool = false) -> Texture2D:
	var path := portrait_path(value, bust)
	if path.is_empty():
		return null
	# 同一半身像在行动序和指令栏共用，避免反复解码种子 PNG。
	var cached := ResourceLoader.get_cached_ref(path) as Texture2D
	return cached if cached != null else SeedResolver.load_texture(path)


static func portrait_key(value: String) -> String:
	return value.get_file().get_basename().trim_suffix("_head").trim_suffix("_bust")


## 原图除 elwin 外均朝左；左栏人物应朝右，右栏人物应朝左。
static func should_flip(value: String, side: String) -> bool:
	var faces_right := portrait_key(value) in RIGHT_FACING_PORTRAITS
	return faces_right if side == "right" else not faces_right


static func list_ui_assets() -> Array[String]:
	var result: Array[String] = []
	for file_name: String in DirAccess.get_files_at(UI_DIR):
		if file_name.get_extension().to_lower() == "png":
			result.append(file_name)
	result.sort()
	return result
