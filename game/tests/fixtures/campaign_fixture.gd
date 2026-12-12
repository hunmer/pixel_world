## campaign_fixture.gd — 契约测试的内置战役夹具
##
## 内置 res://data/campaign.json 已退役（游戏内容改走 studio 安装注入），
## CampaignConfig.load_config 在无注入上下文时会返回「冒险配置缺失」。
## 契约测试通过本夹具把 tests/fixtures/campaign/legacy_campaign.json
## 注入 CampaignConfig 上下文（等价于 studio 安装战役的运行态路径），
## 复刻原内置 6 关的奖励 / 掉落 / 解锁语义；关卡 source 统一指向
## tests/fixtures/battlefields/building_demo.json。
## 用法：_run() 开头 CampaignFixture.setup()，需要验证「无配置」行为时
## 先 teardown()。进程退出即释放，无需强制收尾。
extends RefCounted

const CampaignConfigScript := preload("res://scripts/campaign/campaign_config.gd")
const FIXTURE_PATH := "res://tests/fixtures/campaign/legacy_campaign.json"


## 读取夹具并注入配置上下文（可重复调用，后一次覆盖前一次）。
## 返回 {ok:true} 或 {ok:false, error}。
static func setup(context_id := "contract-campaign") -> Dictionary:
	var text := FileAccess.get_file_as_string(FIXTURE_PATH)
	if text.is_empty():
		return {"ok": false, "error": "战役夹具缺失：%s" % FIXTURE_PATH}
	var parsed: Variant = JSON.parse_string(text)
	if parsed is not Dictionary:
		return {"ok": false, "error": "战役夹具 JSON 解析失败"}
	var result: Dictionary = CampaignConfigScript.set_context(parsed, context_id)
	if not bool(result.get("ok", false)):
		return {"ok": false, "error": "战役夹具配置非法：%s" % str(result.get("error", ""))}
	return {"ok": true}


## 清除注入，回到「无内置配置」的运行态。
static func teardown() -> void:
	CampaignConfigScript.clear_context()
