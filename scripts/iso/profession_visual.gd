## 职业默认半身像及角色专属半身像。
class_name ProfessionVisual
extends RefCounted

const Sheet = preload("res://scripts/characters/free_character_sheet.gd")


static func portrait_path(class_id: StringName) -> String:
	return String(Sheet.character_entry(Sheet.character_for_class(class_id)).get("bust", ""))


static func portrait_exists(class_id: StringName) -> bool:
	return ResourceLoader.exists(portrait_path(class_id), "Texture2D")


static func unit_portrait_path(unit: Dictionary) -> String:
	var path := String(Sheet.character_entry(Sheet.character_for_unit(unit)).get("bust", ""))
	return path if not path.is_empty() and ResourceLoader.exists(path, "Texture2D") else ""
