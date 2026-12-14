## 营地居民按素材身份选择招呼语，与角色档案的日语 sample 对应。
extends RefCounted

const GREETINGS := {
	"npc_traveling_peddler": "要翻过山口？来双厚袜子吧，夜里脚底可凉得很。",
	"npc_appraiser": "您瞧这枚印记。它的来头，可比银子本身值钱多了。",
	"npc_merchant": "听说桥塌了。下一批货，得等到什么时候才能到呢？",
	"npc_mystic_shopkeeper": "今晚，一枚金币换一个古老的秘密，如何？",
	"npc_coachman": "坐稳喽！先按住帽子，再管你的行李！",
	"npc_blacksmith": "从我爹那代起，这炉火就没熄过。",
	"npc_fletcher": "用这种颜色的箭羽，傍晚也一眼就能找着。",
	"npc_leatherworker": "肩膀磨得疼？我给你把那一块换成软皮。",
	"npc_quartermaster": "还差三条毛毯，名册上可没写这几个人。",
	"npc_camp_cook": "喂，趁热！把大伙儿那几份也捎过去！",
	"npc_guard": "营门要到天亮才开，请在这儿稍候。",
	"npc_messenger": "过河的孩子们全都平安到啦！一个都没落下！",
	"npc_healer": "哪里疼？轻轻指给我看看就好。",
	"npc_alchemist": "真奇怪，月亮一出来，只有这瓶水会变蓝。",
	"npc_herbalist": "清早摘下的草药，闻起来就是这么香。",
	"npc_nun": "要是夜里睡不着，我就在这儿陪你祈祷。",
	"npc_astromancer": "星辰的位置不会变，走哪条路却由你来选。",
	"npc_drill_instructor": "今天能赢过昨天的自己，就挺起胸膛回去吧！",
	"npc_scholar": "看这页边的字，竟比正文还早了一百年！",
	"npc_innkeeper": "炉火边那个位子，我给你留着呢。",
	"npc_elder": "我小时候，那棵松树也就这么高。",
	"npc_noble": "等议会回信，也是做生意的一部分。",
	"npc_villager": "明年要是还能在这块地上种麦子就好了。",
	"npc_refugee": "哪怕只有今晚也好，能让孩子们睡在屋檐下吗？",
}

const VENDORS := [
	"npc_traveling_peddler", "npc_appraiser", "npc_merchant", "npc_mystic_shopkeeper",
	"npc_blacksmith", "npc_fletcher", "npc_leatherworker", "npc_alchemist", "npc_innkeeper",
]


static func greeting_audio(chapter: Dictionary, asset_id: String) -> AudioStream:
	var asset: Dictionary = chapter.get("user_assets", {}).get(asset_id, {})
	var sample: Dictionary = asset.get("profile", {}).get("voices", {}).get("sample", {})
	var sha := str(sample.get("sha256", ""))
	if sha.length() != 64 or not sha.is_valid_hex_number():
		return null
	var root := str(chapter.get("studio_blob_root", ""))
	var path := root.path_join("blobs").path_join(sha)
	if root.is_empty():
		root = str(chapter.get("studio_asset_root", "user://custom_assets"))
		path = root.path_join("blobs").path_join(sha.left(2)).path_join(sha)
	if not FileAccess.file_exists(path):
		return null
	return AudioStreamWAV.load_from_buffer(FileAccess.get_file_as_bytes(path))


static func preview_stock() -> String:
	var catalog := ShopCatalog.load_catalog()
	if not catalog.ok:
		return str(catalog.error)
	var lines := PackedStringArray(["地图预览中仅供浏览，请在战役中交易。"])
	for item: Dictionary in catalog.catalog.stock:
		lines.append("%s　%d 金币" % [ItemData.item_name(item.id), item.price])
	return "\n".join(lines)
