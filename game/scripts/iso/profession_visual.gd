## 职业图标、职业默认半身像及角色专属半身像。
class_name ProfessionVisual
extends RefCounted

const Sheet = preload("res://scripts/characters/free_character_sheet.gd")
const SeedResolver = preload("res://scripts/studio/seed_content_resolver.gd")
const Assets = preload("res://ui/srpg/srpg_assets.gd")
const CLASS_ICONS := {
	&"swordsman": "icon_swords.png",
	&"knight": "icon_helmet.png",
	&"archer": "icon_bow.png",
	&"mage": "icon_flame.png",
	&"berserker": "icon_axe.png",
	&"assassin": "icon_skull.png",
	&"lancer": "icon_lance.png",
	&"priest": "icon_heart.png",
	&"recruitKnight": "icon_shield.png",
	&"soldier": "icon_mail.png",
	&"pegasusKnight": "gen/levelup_wing_badge.png",
	&"bishop": "icon_scroll.png",
}

static var _icons: Dictionary = {}


static func profession_icon(class_id: StringName) -> Texture2D:
	var file: String = CLASS_ICONS.get(class_id, "icon_flags.png")
	if not _icons.has(file):
		_icons[file] = Assets.ui_texture(Assets.UI_DIR + file)
	return _icons[file]


static func portrait_path(class_id: StringName) -> String:
	return String(Sheet.character_entry(Sheet.character_for_class(class_id)).get("bust", ""))


static func portrait_exists(class_id: StringName) -> bool:
	return SeedResolver.exists(portrait_path(class_id))


static func unit_portrait_path(unit: Dictionary) -> String:
	var path := String(Sheet.character_entry(Sheet.character_for_unit(unit)).get("bust", ""))
	return path if SeedResolver.exists(path) else ""
