## plugin.gd — SDK 组装根：按配置字典构建安装器 / HTTP 客户端（纯工厂）。
## 无 autoload、无副作用、不注册任何场景；宿主（如战棋 StudioInstaller 兼容层）
## 自行决定策略并持有实例。引用一律走 preload 路径，不依赖全局 class 缓存。
## config 键（全部可选）：
##   projects_dir      String            安装根目录
##   cache             ContentSdkBlobCache 缓存实例（优先于 cache_dir）
##   cache_dir         String            新建缓存的 base_dir
##   known_capabilities Array             能力白名单（Array[String] 或普通 Array）
##   entry_kinds       Array             接受的入口类型
##   entry_kind_error  String            入口类型不匹配文案
##   entry_validator   Callable          (m, document, read) -> {ok, …}
## http 配置追加：
##   request_timeout   float             单请求超时（秒）

class_name GameContentSdk
extends RefCounted

const InstallerScript := preload("res://addons/game_content_sdk/storage/installer.gd")
const BlobCacheScript := preload("res://addons/game_content_sdk/storage/blob_cache.gd")
const HttpClientScript := preload("res://addons/game_content_sdk/transfer/http_client.gd")
const ZipPackageScript := preload("res://addons/game_content_sdk/transfer/zip_package.gd")


## 构建配置化安装器。cache 传入实例则直接持有；否则 cache_dir 新建；都缺省用 SDK 默认。
static func create_installer(config: Dictionary = {}):
	var installer := InstallerScript.new()
	if config.has("projects_dir"):
		installer.projects_dir = String(config["projects_dir"])
	if config.get("cache") != null:
		installer.cache = config["cache"]
	elif config.has("cache_dir"):
		var cache := BlobCacheScript.new()
		cache.base_dir = String(config["cache_dir"])
		installer.cache = cache
	if config.has("known_capabilities"):
		installer.known_capabilities = _string_array(config["known_capabilities"])
	if config.has("entry_kinds"):
		installer.entry_kinds = _string_array(config["entry_kinds"])
	if config.has("entry_kind_error"):
		installer.entry_kind_error = String(config["entry_kind_error"])
	if config.has("entry_validator"):
		installer.entry_validator = config["entry_validator"]
	return installer


## 构建挂到宿主 Client（未入树；调用方 add_child 后 _ready 才建 HTTPRequest）。
## installer 由宿主传入（通常是 create_installer 的产物或其子类）。
## request_timeout 在 add_child 之前设置同样有效（SDK 只在请求发起时读取）。
static func create_http_client(installer, config: Dictionary = {}):
	var client := HttpClientScript.new()
	client.installer = installer
	if config.has("request_timeout"):
		client.request_timeout = float(config["request_timeout"])
	return client


## 普通数组 → Array[String]（宿主配置常以字面量数组传入）。
static func _string_array(v) -> Array[String]:
	var out: Array[String] = []
	if v is Array:
		for item in v:
			out.append(String(item))
	return out
