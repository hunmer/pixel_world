// trash.mjs — 把路径移入操作系统回收站（Windows 回收站 / macOS 废纸篓 / Linux gio trash）。
// 删除档案等高危操作走这里，绝不静默 rm：平台不支持或调用失败时抛错，由调用方决定如何反馈。
import { execFile } from "node:child_process"
import { lstatSync } from "node:fs"
import { promisify } from "node:util"

const exec = promisify(execFile)
const TIMEOUT_MS = 30_000

// PowerShell 单引号字面量内的单引号翻倍转义。
function powershellQuote(value) {
	return value.replaceAll("'", "''")
}

function windowsArgs(targets) {
	const statements = targets.map(({ path, directory }) =>
		directory
			? `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${powershellQuote(path)}', 'OnlyErrorDialogs', 'SendToRecycleBin')`
			: `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${powershellQuote(path)}', 'OnlyErrorDialogs', 'SendToRecycleBin')`,
	)
	const script = `Add-Type -AssemblyName Microsoft.VisualBasic\n${statements.join("\n")}`
	// -EncodedCommand 收 UTF-16LE Base64：彻底绕开 shell 引号与中文路径编码问题。
	const encoded = Buffer.from(script, "utf16le").toString("base64")
	return { file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded] }
}

// AppleScript 字符串内的反斜杠与双引号转义。
function applescriptQuote(value) {
	return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')
}

async function trashOnMacos(target) {
	const script = `tell application "Finder" to delete (POSIX file "${applescriptQuote(target)}")`
	await exec("osascript", ["-e", script], { timeout: TIMEOUT_MS })
}

// Linux 无系统级回收站 API：依次尝试 freedesktop 生态的常见工具。
async function trashOnLinux(target) {
	const candidates = [
		{ file: "gio", args: ["trash", target] },
		{ file: "trash-put", args: [target] },
		{ file: "kioclient", args: ["move", target, "trash:/"] },
	]
	let lastError = null
	for (const candidate of candidates) {
		try {
			await exec(candidate.file, candidate.args, { timeout: TIMEOUT_MS })
			return
		} catch (error) {
			lastError = error
		}
	}
	throw new Error(`未找到可用的回收站工具（gio / trash-put / kioclient）：${lastError?.message ?? lastError}`)
}

/**
 * 把多个绝对路径移入操作系统回收站。
 * 不存在的路径直接跳过（视为无需处理）；其余路径逐个移入，任一失败即抛错——
 * 已移入回收站的部分保持原状（可从回收站找回），调用方重试时剩余路径继续。
 * @param {string[]} paths 绝对路径列表（文件或目录）。
 * @returns {Promise<string[]>} 实际移入回收站的路径。
 */
export async function movePathsToTrash(paths) {
	const targets = []
	for (const path of paths) {
		let stat
		try {
			stat = lstatSync(path)
		} catch (error) {
			if (error.code === "ENOENT") continue
			throw error
		}
		targets.push({ path, directory: stat.isDirectory() })
	}
	if (targets.length === 0) return []

	if (process.platform === "win32") {
		const { file, args } = windowsArgs(targets)
		try {
			await exec(file, args, { timeout: TIMEOUT_MS, windowsHide: true })
		} catch (error) {
			throw new Error(`移入回收站失败（PowerShell）：${error.stderr?.trim() || error.message}`)
		}
		return targets.map(({ path }) => path)
	}

	if (process.platform === "darwin") {
		for (const { path } of targets) await trashOnMacos(path)
		return targets.map(({ path }) => path)
	}

	for (const { path } of targets) await trashOnLinux(path)
	return targets.map(({ path }) => path)
}
