## studio_campaign_fixture.gd — Minimal campaign package shared by install contracts.
extends RefCounted

const ENTRY_PATH := "campaign/campaign.json"
const LEVEL_PATH := "campaign/levels/1.json"

static func entry_text(level_id: String) -> String:
	return JSON.stringify({
		"version": 1,
		"levels": [{"index": 0, "id": level_id, "name": "契约关卡", "source": LEVEL_PATH}],
		"rewards": {},
	})


static func level_text() -> String:
	return JSON.stringify({
		"id": "studio_test_map",
		"name": "契约战场",
		"rows": ["...", "..."],
		"playerUnits": [{"class": "archer", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "berserker", "x": 2, "y": 1}],
	})


static func file_record(path: String, text: String) -> Dictionary:
	var bytes := text.to_utf8_buffer()
	return {"path": path, "sha256": StudioManifest.sha256_hex(bytes), "size": bytes.size(), "mediaType": "application/json"}
