## studio_legacy_gate.gd — 本地同步读取通道的按项目回退开关（计划§九 P7 切换点）。
##
## 用途：SDK 迁移期，单个项目可切回旧（legacy）原位读取通道，其他项目继续走
## 新（sdk）通道。两通道同一数字版结果一致、坏哈希均被拒
## （tests/studio_legacy_gate_contract.gd）。
##
## 指定方式（优先级从高到低；未指定的项目一律走新通道）：
##   1. 调用方注入：sync.legacy_overrides = {"<项目UUID>": true}（测试/临时回退，
##      值 false 可在环境变量命中时强制该项目走新通道）。
##   2. 环境变量 STUDIO_SYNC_LEGACY_PROJECTS：逗号分隔的项目 UUID 列表，
##      大小写不敏感、空白容忍，例如
##      STUDIO_SYNC_LEGACY_PROJECTS=2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a
##      （适合启动前整批回退；进程内 OS.set_environment 立即生效）。
## 开关只影响 studio_local_sync 的字节读取通道（load_project/load_level），
## 不影响 catalog 列表、版本选择（live 优先）与素材根注入。
class_name StudioLegacyGate
extends RefCounted

## 环境变量名（与 STUDIO_SYNC_ROOT 同风格）。
const LEGACY_PROJECTS_ENV := "STUDIO_SYNC_LEGACY_PROJECTS"


## 项目是否走旧读取通道。overrides 键为项目 UUID（值真=旧通道，假=新通道）。
static func uses_legacy(project_id: String, overrides: Dictionary = {}) -> bool:
	var key := project_id.strip_edges()
	if key.is_empty():
		return false
	if overrides.has(key):
		return bool(overrides[key])
	return parse_legacy_list(OS.get_environment(LEGACY_PROJECTS_ENV)).has(key.to_lower())


## 解析环境变量列表为小写 UUID 集合（纯函数，便于契约测试）。
static func parse_legacy_list(raw: String) -> Array[String]:
	var out: Array[String] = []
	if raw.strip_edges().is_empty():
		return out
	for token in raw.split(",", false):
		var item := String(token).strip_edges().to_lower()
		if not item.is_empty():
			out.append(item)
	return out
