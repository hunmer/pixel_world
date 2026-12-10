## studio_live_restart_contract.gd — 两进程重启验收契约（薄壳，编排逻辑在 node 驱动）。
## 场景（验收标准「普通保存、不手动发布，重启 Godot 原位读取固定档案更新」）：
##   node tools/studio_live_restart_driver.mjs 真实启动 game-archive 服务器（隔离
##   临时目录 + 随机端口）→ 嵌套 Godot 进程 1 原位读取固定档案（live 视图）→ 仅走
##   普通保存 PUT 改关卡名（全程不发布）→ 嵌套 Godot 进程 2（模拟重启）再次原位
##   读取 → 断言草稿更新可见、关卡 ID/顺序不变、发布清单与推荐版本零变化、非建筑
##   角色素材仍被真正消费、零客户端内容副本。服务器与两个探针进程由驱动统一编
##   排（启动/等待就绪/回收）；本契约只验证驱动全绿并转发断言计数。
## 依赖：node 在 PATH（服务器与驱动同栈）；--godot 传当前引擎二进制（与 runner
##   选用的同一份）。失败时回显驱动输出尾部辅助定位。
## 运行：godot --headless --path game --script res://tests/studio_live_restart_contract.gd
extends SceneTree

const DRIVER := "../tools/studio_live_restart_driver.mjs"

var _checks := 0
var _fails: Array[String] = []
var _driver_tail := ""


func _initialize() -> void:
	_run()
	_report()


func _run() -> void:
	print("[live restart] 启动 node 驱动：服务器 + 双探针 + 普通保存（约 30-60s）")
	var out: Array = []
	# node 从 PATH 解析；--godot 用当前引擎二进制（与 runner 选用的同一份）。
	# 注：非 0 退出码时 OS.execute 只回收引擎横幅（battle_cli 契约已证），失败细节
	# 依赖驱动的 STDERR 行；退出码 0 时 stdout 含完整 OK 标记。
	var code := OS.execute("node", [
		ProjectSettings.globalize_path("res://").path_join(DRIVER).simplify_path(),
		"--godot", OS.get_executable_path(),
	], out)
	var stdout := "\n".join(out)
	_driver_tail = stdout.substr(maxi(0, stdout.length() - 900))
	_expect(code == 0, "node 驱动进程退出码 0（得到 %d；-1 通常为 node 不在 PATH）" % code)
	_expect(stdout.contains("STUDIO_LIVE_RESTART_DRIVER_OK"), "驱动输出包含 STUDIO_LIVE_RESTART_DRIVER_OK 标记")
	var driver_checks := _driver_checks(stdout)
	_expect(driver_checks >= 20, "驱动断言数 >= 20（得到 %d）" % driver_checks)


func _driver_checks(stdout: String) -> int:
	for line in stdout.split("\n"):
		var trimmed := line.strip_edges()
		if trimmed.begins_with("STUDIO_LIVE_RESTART_DRIVER_OK"):
			var parts := trimmed.split("=")
			if parts.size() >= 2:
				return int(parts[parts.size() - 1])
	return -1


func _expect(condition: bool, label: String) -> void:
	_checks += 1
	if condition:
		print("  [ok] %s" % label)
		return
	_fails.append(label)
	printerr("  [FAIL] %s" % label)


func _report() -> void:
	if _fails.is_empty():
		print("STUDIO_LIVE_RESTART_CONTRACT_OK checks=%d" % _checks)
		quit(0)
		return
	printerr("---- 驱动输出尾部 ----")
	printerr(_driver_tail)
	printerr("STUDIO_LIVE_RESTART_CONTRACT_FAILED checks=%d fails=%d" % [_checks, _fails.size()])
	quit(1)
