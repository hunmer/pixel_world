// reveal.mjs — 在系统资源管理器中定位物理路径（素材资源树与地图草稿列表共用）。
// 文件 = 选中该项，目录 = 直接打开；返回 false = spawn 异常（打不开资源管理器）。
// detached + stdio ignore + unref：资源管理器是长驻进程，不等待也不收输出；
// explorer.exe 成功时退出码也常为 1，故不检查退出码（打不开时用户直接看到没反应）。
import { spawn } from "node:child_process"
import { statSync } from "node:fs"
import { dirname } from "node:path"

export function revealInFileExplorer(physical) {
	const isDirectory = statSync(physical).isDirectory()
	let command = null
	let args = null
	if (process.platform === "win32") {
		command = "explorer"
		args = isDirectory ? [physical] : [`/select,${physical}`]
	} else if (process.platform === "darwin") {
		command = "open"
		args = isDirectory ? [physical] : ["-R", physical]
	} else {
		// Linux 无统一"选中"协议：退化为打开所在目录。
		command = "xdg-open"
		args = [isDirectory ? physical : dirname(physical)]
	}
	try {
		spawn(command, args, { detached: true, stdio: "ignore" }).unref()
		return true
	} catch {
		return false
	}
}
