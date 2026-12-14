## studio_live_diff.gd — P1 实时差异检查：识别当前关卡的「有效」内容变化。
##
## 输入（applied）：会话侧记录的实时来源快照（studio_local_sync.load_project 的
## 结果 + root + level_id；见 CampaignSession.studio_live_source）。输出：
##   status: "none"       本关数据与本关实际引用的素材均无有效变化；
##   status: "reload"     本关数据或素材变化（fingerprint 不同）——chapter 为已校验、
##                        已解析、未部署的候选章节，installed 为新一代来源（root +
##                        level_id，供会话端主线程重新走权威加载）；
##   status: "reenter"    战役上下文变化（关卡列表/顺序、全局字段、内容快照、来源
##                        身份）——禁止套用旧序号，需返回选关重新载入；
##   status: "unavailable" 暂时无法确认（清单缺失/损坏/字节校验失败/依赖无法确认），
##                        旧快照与存档保持不变。
##   另附 reason / fingerprint（本关内容+素材指纹）/ detail（分项指纹与变化素材）。
##
## 设计边界：
##   - 只读：只从 root 下的磁盘读取，绝不写盘、不改全局（GameContentContext 会切
##     全局规则表，watcher 在后台线程调本检查——故不复用 load_project 的安装器管线，
##     权威校验与规则注入由会话端 prepare_live_reload 在主线程完成）；
##   - 线程安全：不触碰节点 / autoload / ProjectSettings / OS 全局；
##   - 本关判定：关卡按 ID 查找（绝不按序号套用）；「有效变化」= 本关正文（剥掉
##     整库 user_assets）+ 本关实际引用的描述符（覆盖裁切/锚点/原图/法线/立绘等），
##     排除时间戳与无关素材——只有 B 关变化时 A 关不报告；
##   - 素材引用口径（与 server/live-sync.mjs 的 live_level_index 按构造一致）：
##     正文引用（建筑/道具/地块覆盖/单位/援军/对话立绘语音）+ 全武器规则；
##     无索引或索引过期时在客户端从本关引用推导（回退），无法确认依赖则明确提示。
extends RefCounted

const Manifest := preload("res://scripts/studio/studio_manifest.gd")
const LocalSyncScript := preload("res://scripts/studio/studio_local_sync.gd")
const LoaderScript := preload("res://scripts/core/battlefield_loader.gd")

## 实时视图版本名（与 server/live-sync.mjs / studio_local_sync.gd 同一契约）。
const LIVE_VERSION := "live"
const CAMPAIGN_ENTRY_PATH := "campaign/campaign.json"
const CONTENT_PATH := "campaign/content.json"
## 描述符参与指纹时剔除的无关字段（名称/标签/编辑器状态/来源路径/时间戳；
## 原图与子资源由 sha256 覆盖，裁切/锚点等由 render/profile 覆盖）。
const DESCRIPTOR_VOLATILE_KEYS := ["name", "tags", "saved", "image", "updated_ms", "created_ms", "created_at"]
## campaign.json 关卡条目中参与本关数据指纹的字段（index/source 是位置信息，
## 位置变化由战役上下文指纹判定为 reenter）。
const ENTRY_CONTENT_KEYS := ["id", "name", "mapType", "isDefault", "rewards"]


## 主入口：检查 applied（已应用实时来源）对应关卡的当前变化。见类头注释。
static func check(applied: Dictionary) -> Dictionary:
	var root := String(applied.get("root", ""))
	var pid := String(applied.get("project_id", ""))
	var level_id := String(applied.get("level_id", ""))
	if root.is_empty() or pid.is_empty():
		return _unavailable("实时来源缺少数据根或档案 ID，无法检查差异。")
	if level_id.is_empty():
		return _unavailable("实时来源缺少关卡 ID，无法检查差异。")
	if String(applied.get("version", LIVE_VERSION)) != LIVE_VERSION:
		return _unavailable("来源不是实时视图（%s），不在热更新范围。" % String(applied.get("version", "")))
	if not (applied.get("manifest") is Dictionary) or not (applied.get("campaign_document") is Dictionary):
		return _unavailable("已应用快照缺少清单或战役文档，无法比较。")

	var sync: RefCounted = LocalSyncScript.new(root)
	var live_dir := root.path_join("releases").path_join(pid).path_join(LIVE_VERSION)

	# ---- 候选清单：只读 → 身份 → 规范化 → 逐文件字节校验（缺 blob/半写在此暴露）。
	var manifest_file := live_dir.path_join("manifest.json")
	if not FileAccess.file_exists(manifest_file):
		return _unavailable("实时清单暂不可读（可能正在重建，稍后重试）：%s" % manifest_file)
	var manifest_bytes := FileAccess.get_file_as_bytes(manifest_file)
	var raw: Variant = JSON.parse_string(manifest_bytes.get_string_from_utf8())
	if not raw is Dictionary:
		return _unavailable("实时清单 JSON 暂不可读（可能正在写入，稍后重试）。")
	var raw_manifest: Dictionary = raw
	if String(raw_manifest.get("projectId", "")) != pid:
		return _reenter("来源不匹配：实时清单属于其他档案（%s）。" % String(raw_manifest.get("projectId", "")))
	var validated: Dictionary = Manifest.validate_manifest(raw_manifest)
	if not bool(validated.get("ok", false)):
		return _unavailable("实时清单校验失败：%s" % String(validated.get("error", "")))
	var m: Dictionary = validated["manifest"]
	if String(m.get("version", "")) != LIVE_VERSION:
		return _unavailable("实时清单版本异常（%s）。" % String(m.get("version", "")))
	sync._activate_blob_dirs(m)
	var verified: Dictionary = sync._verify_all_files(m)
	if not bool(verified.get("ok", false)):
		return _unavailable("实时字节校验失败（旧快照不受影响）：%s" % String(verified.get("error", "")))

	# ---- 候选战役文档与本关条目（按 ID 查找，绝不套用旧序号）。
	var campaign_doc := _read_json_entry(sync, m, CAMPAIGN_ENTRY_PATH)
	if campaign_doc.is_empty():
		return _unavailable("实时战役文档暂不可读（可能正在写入，稍后重试）。")
	var installed := _build_installed(sync, root, pid, level_id, m, campaign_doc)
	var candidate_entry := {}
	for raw_level: Variant in campaign_doc.get("levels", []):
		if raw_level is Dictionary and String((raw_level as Dictionary).get("id", "")) == level_id:
			candidate_entry = raw_level as Dictionary
			break
	if candidate_entry.is_empty():
		return _reenter("本关（%s）已不在战役清单中：关卡被移除，请返回选关重新载入档案。" % level_id)

	# ---- 战役上下文：关卡列表/顺序 + 全局字段 + 内容快照（变化 → reenter）。
	var applied_context := _context_fingerprint(applied.get("campaign_document", {}) as Dictionary, applied.get("manifest", {}) as Dictionary)
	var candidate_context := _context_fingerprint(campaign_doc, m)
	if applied_context != candidate_context:
		return _reenter("战役配置已变化（关卡列表/顺序、全局奖励或内容快照），请返回选关重新载入档案。", installed, _level_fingerprint_or_empty(sync, m, candidate_entry))

	# ---- 本关文档：applied 侧从其捕获清单的字节库读（blob 永不回收，稳定）。
	var applied_entry := {}
	for raw_level: Variant in (applied.get("campaign_document", {}) as Dictionary).get("levels", []):
		if raw_level is Dictionary and String((raw_level as Dictionary).get("id", "")) == level_id:
			applied_entry = raw_level as Dictionary
			break
	if applied_entry.is_empty():
		return _unavailable("已应用快照中找不到本关条目（%s）。" % level_id)
	var applied_doc := _read_json_entry(sync, applied.get("manifest", {}) as Dictionary, String(applied_entry.get("source", "")))
	if applied_doc.is_empty():
		return _unavailable("已应用快照的本关文档暂不可读（%s）。" % String(applied_entry.get("source", "")))
	var candidate_doc := _read_json_entry(sync, m, String(candidate_entry.get("source", "")))
	if candidate_doc.is_empty():
		return _unavailable("候选本关文档暂不可读（%s）。" % String(candidate_entry.get("source", "")))

	# ---- 引用收集：优先服务器索引（按清单字节哈希关联，防过期）；否则回退推导。
	var manifest_sha := Manifest.sha256_hex(manifest_bytes)
	var index_used := false
	var candidate_refs: Array = []
	var index_entry := _lookup_index(live_dir, manifest_sha, pid, level_id, String(candidate_entry.get("source", "")), m)
	if not index_entry.is_empty():
		candidate_refs = index_entry.get("refs", [])
		index_used = true
	else:
		candidate_refs = _collect_refs(candidate_doc)
	var applied_refs: Array = _collect_refs(applied_doc)

	# ---- 依赖确认：本关引用必须能从各自快照的 user_assets 找到描述符（兼容限制明确提示）。
	var applied_missing := _missing_refs(applied_doc, applied_refs)
	if not applied_missing.is_empty():
		return _unavailable("已应用快照无法确认素材依赖（缺失：%s）——保持现状不提示更新。" % ", ".join(PackedStringArray(applied_missing)))
	var candidate_missing := _missing_refs(candidate_doc, candidate_refs)
	if not candidate_missing.is_empty():
		return _unavailable("候选内容无法确认素材依赖（缺失：%s）——按暂不可更新处理。" % ", ".join(PackedStringArray(candidate_missing)))

	var applied_fp := _level_fingerprint(applied_doc, applied_entry, applied_refs)
	var candidate_fp := _level_fingerprint(candidate_doc, candidate_entry, candidate_refs)
	var changed: Array = _changed_assets(applied_fp, candidate_fp)
	var data_changed := String(applied_fp["data"]) != String(candidate_fp["data"])
	var assets_changed := String(applied_fp["assets"]) != String(candidate_fp["assets"])
	if not data_changed and not assets_changed:
		return {
			"status": "none",
			"reason": "本关数据与本关实际引用的素材无有效变化。",
			"fingerprint": String(candidate_fp["fingerprint"]),
			"installed": installed,
			"chapter": {},
			"detail": _detail(candidate_fp, applied_fp, index_used, level_id, changed),
		}

	# ---- reload：解析并校验候选章节（未部署；素材根指向 live 字节库）。
	var source := String(candidate_entry.get("source", ""))
	var battle: Dictionary = LoaderScript.load_battlefield_inline(candidate_doc, source)
	if not bool(battle.get("ok", false)):
		return _unavailable("候选关卡校验失败（旧快照不受影响）：%s" % String(battle.get("error", "")))
	var chapter: Dictionary = battle["chapter"]
	sync._attach_asset_roots(chapter, m)
	return {
		"status": "reload",
		"reason": _reload_reason(data_changed, assets_changed, changed),
		"fingerprint": String(candidate_fp["fingerprint"]),
		"installed": installed,
		"chapter": chapter,
		"detail": _detail(candidate_fp, applied_fp, index_used, level_id, changed),
	}


# ============================================================
# 结果组装
# ============================================================

static func _unavailable(reason: String) -> Dictionary:
	return {
		"status": "unavailable",
		"reason": reason,
		"fingerprint": "",
		"installed": {},
		"chapter": {},
		"detail": {},
	}


static func _reenter(reason: String, installed: Dictionary = {}, fingerprint := "") -> Dictionary:
	return {
		"status": "reenter",
		"reason": reason,
		"fingerprint": fingerprint,
		"installed": installed,
		"chapter": {},
		"detail": {},
	}


## 新一代来源（与会话侧 studio_live_source 同构；权威加载与规则注入由会话端在
## 主线程完成，此处仅提供只读身份与结构信息）。
static func _build_installed(sync: RefCounted, root: String, pid: String, level_id: String, m: Dictionary, campaign_doc: Dictionary) -> Dictionary:
	return {
		"ok": true,
		"local": true,
		"root": root,
		"server_id": String(sync.server_id()),
		"project_id": pid,
		"version": LIVE_VERSION,
		"version_dir": root.path_join("releases").path_join(pid).path_join(LIVE_VERSION),
		"entry_path": CAMPAIGN_ENTRY_PATH,
		"kind": "campaign",
		"manifest": m.duplicate(true),
		"campaign_document": campaign_doc.duplicate(true),
		"level_id": level_id,
	}


static func _detail(candidate: Dictionary, applied: Dictionary, index_used: bool, level_id: String, changed: Array) -> Dictionary:
	return {
		"data_fingerprint": String(candidate.get("data", "")),
		"assets_fingerprint": String(candidate.get("assets", "")),
		"applied_data_fingerprint": String(applied.get("data", "")),
		"applied_assets_fingerprint": String(applied.get("assets", "")),
		"changed_assets": changed,
		"index_used": index_used,
		"level_id": level_id,
	}


static func _changed_assets_text(changed: Array) -> String:
	if changed.is_empty():
		return ""
	var shown: Array = changed.slice(0, 3)
	return "（涉及素材：%s%s）" % [", ".join(PackedStringArray(shown)), " 等" if changed.size() > 3 else ""]

## reload 提示原因：数据变化与素材变化分别措辞，纯数据变化不提及素材。
static func _reload_reason(data_changed: bool, assets_changed: bool, changed: Array) -> String:
	if data_changed and not assets_changed:
		return "本关数据已更新。"
	if assets_changed and not data_changed:
		return "本关素材已更新%s。" % _changed_assets_text(changed)
	return "本关数据与素材已更新%s。" % _changed_assets_text(changed)


# ============================================================
# 指纹
# ============================================================

## 本关指纹 = 数据（正文剥整库 user_assets + 条目内容字段）+ 素材（本关引用的
## 描述符，剔除无关字段）。全部经排序键序列化，任何一侧同内容必同指纹。
static func _level_fingerprint(document: Dictionary, entry: Dictionary, refs: Array) -> Dictionary:
	var body := document.duplicate(true)
	body.erase("user_assets")
	var entry_view := {}
	for key: String in ENTRY_CONTENT_KEYS:
		if entry.has(key):
			entry_view[key] = entry[key]
	var assets_view := {}
	var user_assets: Dictionary = document.get("user_assets", {}) as Dictionary
	for raw_id: Variant in refs:
		var id := String(raw_id)
		var descriptor: Variant = user_assets.get(id, null)
		if descriptor is Dictionary:
			assets_view[id] = _sanitize_descriptor(descriptor as Dictionary)
	var data_fp := Manifest.sha256_hex(JSON.stringify({"entry": entry_view, "data": body}, "", true, true).to_utf8_buffer())
	var assets_fp := Manifest.sha256_hex(JSON.stringify({"assets": assets_view}, "", true, true).to_utf8_buffer())
	var fingerprint := Manifest.sha256_hex(JSON.stringify({"data": data_fp, "assets": assets_fp}, "", true, true).to_utf8_buffer())
	return {
		"fingerprint": fingerprint,
		"data": data_fp,
		"assets": assets_fp,
		"assets_view": assets_view,
	}


## 战役上下文指纹：关卡 ID 有序列表 + 全局字段（剥 levels）+ 内容快照哈希。
## B 关改名/改奖励不影响 A 关（ids 不变）；删关/加关/换序/全局变化 → reenter。
static func _context_fingerprint(campaign_doc: Dictionary, m: Dictionary) -> String:
	if campaign_doc.is_empty():
		return ""
	var ids: Array = []
	for raw_level: Variant in campaign_doc.get("levels", []):
		if raw_level is Dictionary:
			ids.append(String((raw_level as Dictionary).get("id", "")))
	var scalars := campaign_doc.duplicate(true)
	scalars.erase("levels")
	var content_sha := ""
	for raw_file: Variant in m.get("files", []):
		if raw_file is Dictionary and String((raw_file as Dictionary).get("path", "")) == CONTENT_PATH:
			content_sha = String((raw_file as Dictionary).get("sha256", ""))
			break
	return JSON.stringify({"ids": ids, "scalars": scalars, "content": content_sha}, "", true, true)


## 描述符净化：只保留影响运行时表现的字段（sha256/几何/render/动画/武器/法线/
## 档案），剔除名称/标签/编辑器状态/来源路径/时间戳。
static func _sanitize_descriptor(descriptor: Dictionary) -> Dictionary:
	var sanitized := descriptor.duplicate(true)
	for key: String in DESCRIPTOR_VOLATILE_KEYS:
		sanitized.erase(key)
	return sanitized


static func _changed_assets(applied: Dictionary, candidate: Dictionary) -> Array:
	var changed: Array = []
	var applied_view: Dictionary = applied.get("assets_view", {})
	var candidate_view: Dictionary = candidate.get("assets_view", {})
	for id: String in candidate_view:
		if not applied_view.has(id):
			changed.append(id)
		elif JSON.stringify(applied_view[id], "", true, true) != JSON.stringify(candidate_view[id], "", true, true):
			changed.append(id)
	for id: String in applied_view:
		if not candidate_view.has(id):
			changed.append(id)
	changed.sort()
	return changed


static func _level_fingerprint_or_empty(sync: RefCounted, m: Dictionary, entry: Dictionary) -> String:
	var doc := _read_json_entry(sync, m, String(entry.get("source", "")))
	if doc.is_empty():
		return ""
	return String(_level_fingerprint(doc, entry, _collect_refs(doc))["fingerprint"])


# ============================================================
# 读取与索引
# ============================================================

## 经字节校验读取清单内 JSON 文件（campaign 文档 / 本关文档）。失败返回 {}。
static func _read_json_entry(sync: RefCounted, m: Dictionary, path: String) -> Dictionary:
	var file: Dictionary = sync._file_entry(m, path)
	if file.is_empty() or String(file.get("media_type", "")) != "application/json":
		return {}
	var verified: Dictionary = sync._verify_file(file)
	if not bool(verified.get("ok", false)):
		return {}
	var bytes: PackedByteArray = sync._read_file_bytes(file)
	var parsed: Variant = JSON.parse_string(bytes.get_string_from_utf8())
	return parsed if parsed is Dictionary else {}


## 服务器关卡引用索引：live/index/<清单字节哈希>.json。仅当索引自身完整、指向
## 当前清单、且本关条目的 path/fileSha256 与候选清单一致（防轮转竞态的过期索引）
## 时采用；否则返回 {} 由调用方回退推导。
static func _lookup_index(live_dir: String, manifest_sha: String, pid: String, level_id: String, source: String, m: Dictionary) -> Dictionary:
	var index_path := live_dir.path_join("index").path_join("%s.json" % manifest_sha)
	if not FileAccess.file_exists(index_path):
		return {}
	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(index_path))
	if not parsed is Dictionary:
		return {}
	var index: Dictionary = parsed
	if String(index.get("kind", "")) != "live_level_index" or String(index.get("manifestSha256", "")) != manifest_sha:
		return {}
	if String(index.get("projectId", "")) != pid:
		return {}
	var file_entry: Dictionary = _manifest_file_entry(m, source)
	var file_sha := String(file_entry.get("sha256", ""))
	for raw_level: Variant in index.get("levels", []):
		if not raw_level is Dictionary:
			continue
		var level: Dictionary = raw_level as Dictionary
		if String(level.get("id", "")) != level_id:
			continue
		if String(level.get("path", "")) != source or String(level.get("fileSha256", "")) != file_sha:
			return {}
		var refs: Array = level.get("refs", [])
		if not (refs is Array) or refs.is_empty():
			return {}
		return level
	return {}


static func _manifest_file_entry(m: Dictionary, path: String) -> Dictionary:
	for raw_file: Variant in m.get("files", []):
		if raw_file is Dictionary and String((raw_file as Dictionary).get("path", "")) == path:
			return raw_file as Dictionary
	return {}


# ============================================================
# 引用收集（与 server/assets.mjs collectReferencedAssetIds 同源语义）
# ============================================================

## 回退口径：本关正文引用（剥整库 user_assets 键）+ 全武器规则（战斗可装备任意
## 已登记武器，字节变化影响所有关卡）。与 live_level_index 的 refs 按构造一致。
static func _collect_refs(document: Dictionary) -> Array:
	var refs := {}
	var record := func(asset_id: String) -> void:
		if not asset_id.is_empty():
			refs[asset_id] = true
	for raw_entry: Variant in document.get("buildings", []):
		if raw_entry is Dictionary and (raw_entry as Dictionary).get("asset_id", null) is String:
			record.call(String((raw_entry as Dictionary)["asset_id"]))
	for raw_entry: Variant in document.get("props", []):
		if raw_entry is Dictionary and not (raw_entry as Dictionary).has("texture") \
				and (raw_entry as Dictionary).get("asset_id", null) is String:
			record.call(String((raw_entry as Dictionary)["asset_id"]))
	var overrides: Variant = document.get("tile_overrides", {})
	if overrides is Dictionary:
		for key: Variant in overrides:
			var raw_entry: Variant = (overrides as Dictionary)[key]
			if raw_entry is Dictionary and (raw_entry as Dictionary).get("asset_id", null) is String:
				record.call(String((raw_entry as Dictionary)["asset_id"]))
	_visit_units(document.get("initialRoster", []), record)
	if document.get("difficultyUnits") is Dictionary:
		for group: Variant in document.difficultyUnits.values():
			if group is Dictionary:
				_visit_units(group.get("playerUnits", []), record)
				_visit_units(group.get("enemyUnits", []), record)
	_visit_units(document.get("playerUnits", []), record)
	_visit_units(document.get("enemyUnits", []), record)
	_visit_units(document.get("npcUnits", []), record)
	for raw_wave: Variant in document.get("reinforcements", []):
		if raw_wave is Dictionary:
			_visit_units((raw_wave as Dictionary).get("units", []), record)
	for raw_node: Variant in document.get("dialogues", []):
		if not raw_node is Dictionary:
			continue
		for ref_key: String in ["left_portrait", "right_portrait", "voice"]:
			if not (raw_node as Dictionary).has(ref_key):
				continue
			var value: Variant = (raw_node as Dictionary)[ref_key]
			if not (value is String):
				continue
			var asset_id := _split_asset_ref(String(value))
			# 非法格式按原串记录（与服务器口径一致，由依赖确认层暴露）。
			record.call(asset_id if not asset_id.is_empty() else String(value))
	# 全武器规则：所有已登记且已上传字节的武器参与每关依赖。
	var user_assets: Variant = document.get("user_assets", {})
	if user_assets is Dictionary:
		var stage_id := str(document.get("backdrop", ""))
		var stage_asset: Variant = user_assets.get(stage_id)
		if stage_asset is Dictionary and stage_asset.get("kind") == "stage":
			record.call(stage_id)
		for raw_id: Variant in user_assets:
			var descriptor: Variant = (user_assets as Dictionary)[raw_id]
			if descriptor is Dictionary and String((descriptor as Dictionary).get("kind", "")) == "weapon" \
					and (descriptor as Dictionary).get("weapon", null) is Dictionary \
					and not String((descriptor as Dictionary).get("sha256", "")).is_empty():
				record.call(String(raw_id))
	var sorted: Array = refs.keys()
	sorted.sort()
	return sorted


static func _visit_units(units: Variant, record: Callable) -> void:
	if not (units is Array):
		return
	for raw_unit: Variant in units:
		if raw_unit is Dictionary and (raw_unit as Dictionary).has("asset_id") \
				and (raw_unit as Dictionary)["asset_id"] is String:
			record.call(String((raw_unit as Dictionary)["asset_id"]))


## 复合引用解析（与 shared/dialogue.mjs splitAssetRef 同口径的宽松模式）：
## <assetId> | <assetId>#avatar | <assetId>#expression:<key> | <assetId>#voice:<key>。
## 非法返回 ""（调用方按原串记录）。
static func _split_asset_ref(value: String) -> String:
	var hash_at := value.find("#")
	var id_part := value if hash_at < 0 else value.substr(0, hash_at)
	if not _valid_asset_id(id_part):
		return ""
	if hash_at < 0:
		return id_part
	var slot := value.substr(hash_at + 1)
	if slot == "avatar":
		return id_part
	for prefix: String in ["expression:", "voice:"]:
		if slot.begins_with(prefix):
			return id_part if _valid_asset_id(slot.substr(prefix.length())) else ""
	return ""


static func _valid_asset_id(value: String) -> bool:
	if value.is_empty() or value.length() > 64:
		return false
	var first := value[0]
	if not (first >= "a" and first <= "z"):
		return false
	for i in range(1, value.length()):
		var c := value[i]
		var ok := (c >= "a" and c <= "z") or (c >= "0" and c <= "9") or c == "_" or c == "." or c == "-"
		if not ok:
			return false
	return true


## 依赖确认：引用必须能在本快照的 user_assets 中找到描述符（索引回退与推导同判）。
static func _missing_refs(document: Dictionary, refs: Array) -> Array:
	var user_assets: Variant = document.get("user_assets", {})
	if not (user_assets is Dictionary):
		return ["(无素材库)"] if not refs.is_empty() else []
	var missing: Array = []
	for raw_id: Variant in refs:
		if not (user_assets as Dictionary).has(String(raw_id)):
			missing.append(String(raw_id))
	missing.sort()
	return missing
