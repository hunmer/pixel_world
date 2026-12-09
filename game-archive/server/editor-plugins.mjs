// editor-plugins.mjs — 外部编辑器插件：目录发现 + 沙箱静态资源。
//
// 传输接口（与 Lead 约定，勿改）：
//   GET /api/v1/editor-plugins
//     → 200 {plugins: [{id, label, entryUrl}]}，按 id 升序；entryUrl 的路径逐段
//       encodeURIComponent。目录缺失或为空 → 空列表。
//   GET/HEAD /api/v1/editor-plugins/:id/files/<entry 及构建产物>
//     → 已验证插件目录内的文件；每个文件响应统一带 CSP sandbox
//       allow-scripts allow-downloads（HTML/SVG/XML 可作为独立文档打开；JS 模块
//       响应的 CSP 不参与脚本执行，模块加载不受影响）、X-Content-Type-Options:
//       nosniff 与 Access-Control-Allow-Origin: *（无 credentials——沙箱 iframe
//       的 opaque origin 需要能读 ES 模块/字体/分片；平台 /api/v1 业务接口不配
//       CORS）。OPTIONS 回预检头。
//
// 插件根目录：STUDIO_PLUGINS_ROOT 覆盖，默认 <database 同级>/plugins/。每个一级
// 子目录一个 plugin.json：{apiVersion: 1, id, label, entry}，id 为 ^[a-z][a-z0-9-]*$
// 且等于目录名（共享契约的内置插件 id 为 srpg-map；/:id/files/*splat 的字面段
// files 与插件 id 天然不冲突，无需额外保留字）。entry 为目录内相对 HTML 路径，
// 且经符号链接解析后的真实路径（realpath）仍收敛在插件目录内——坏入口不会出
// 现在导航列表。符号链接插件目录（readdir dirent 非目录）与越界符号链接一律
// 拒绝。静态路由复用 discovery 的同一套校验（目录/manifest/entry），列表与文件
// 行为永不分叉。坏插件只告警跳过，不影响其他插件；未验证目录的内容绝不公开。
// 没有缓存——每次请求重新发现，增删插件无需重启服务。

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path"
import express from "express"

export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9-]*$/
const MANIFEST_NAME = "plugin.json"
const HTML_EXTENSIONS = new Set([".html", ".htm"])
const SANDBOX_CSP = "sandbox allow-scripts allow-downloads"
const MAX_INSTALL_BYTES = 32 * 1024 * 1024

const MIME_TYPES = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".webp": "image/webp",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".bmp": "image/bmp",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".wasm": "application/wasm",
	".txt": "text/plain; charset=utf-8",
	".xml": "text/xml; charset=utf-8",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".oga": "audio/ogg",
	".mp4": "video/mp4",
	".webm": "video/webm",
}

function mimeOfName(name) {
	return MIME_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream"
}

function isSafeRelativePath(path) {
	if (typeof path !== "string" || path.length === 0 || path.length > 512) return false
	if (path.includes("\\")) return false
	const segments = path.split("/")
	for (const segment of segments) {
		if (segment === "" || segment === "." || segment === "..") return false
	}
	return true
}

// 安全收敛 entry：目录内相对 HTML（接受 "./index.html"，拒绝绝对/越界/非 HTML）。
function convergeEntry(entry, pluginRoot) {
	if (typeof entry !== "string" || entry.length === 0 || entry.length > 512) return null
	if (!isSafeRelativePath(entry.replace(/^\.\//, "")) || /^[a-z]:/i.test(entry)) return null
	const absolute = resolve(pluginRoot, entry)
	const inner = relative(pluginRoot, absolute)
	if (isAbsolute(inner) || inner === "" || inner.startsWith(`..${sep}`) || inner === "..") return null
	if (!HTML_EXTENSIONS.has(extname(inner).toLowerCase())) return null
	return inner.split(sep).join("/")
}

function isDirectoryId(id) {
	return typeof id === "string" && id !== "srpg-map" && id.length <= 64 && PLUGIN_ID_PATTERN.test(id)
}

function isPlainLabel(label) {
	return typeof label === "string" && label.trim() !== "" && label.length <= 64
}

function encodeEntryUrl(id, entry) {
	return `/api/v1/editor-plugins/${id}/files/${entry.split("/").map(encodeURIComponent).join("/")}`
}

// discovery 是唯一校验源：列表端点与静态路由共用（manifest 损坏、id/目录不符、
// 缺失入口、entry 越界或真实路径越界、入口文件不存在；符号链接插件目录因
// dirent 非目录被跳过）。
async function discoverPlugins(pluginsRoot, warn = () => {}) {
	const entries = await readdir(pluginsRoot, { withFileTypes: true })
	const found = []
	for (const entry of entries) {
		// 符号链接插件根（dirent 为 symlink）与普通文件条目一律跳过。
		if (!entry.isDirectory()) continue
		if (!isDirectoryId(entry.name)) continue
		const id = entry.name
		const pluginRoot = join(pluginsRoot, id)
		try {
			const manifest = JSON.parse(await readFile(join(pluginRoot, MANIFEST_NAME), "utf8"))
			if (manifest.apiVersion !== 1) {
				warn(`插件 ${id} manifest apiVersion=${JSON.stringify(manifest.apiVersion)} ≠ 1，跳过`)
				continue
			}
			if (typeof manifest.id !== "string" || manifest.id !== id) {
				warn(`插件 ${id} manifest id=${JSON.stringify(manifest.id)} 与目录名不符，跳过`)
				continue
			}
			if (!isPlainLabel(manifest.label)) {
				warn(`插件 ${id} label 缺失或为空/超长，跳过`)
				continue
			}
			const entryPath = convergeEntry(manifest.entry, pluginRoot)
			if (entryPath == null) {
				warn(`插件 ${id} entry 未收敛到目录内相对 HTML，跳过`)
				continue
			}
			const entryStats = await stat(join(pluginRoot, entryPath)).catch(() => null)
			if (entryStats == null || !entryStats.isFile()) {
				warn(`插件 ${id} 入口文件 ${entryPath} 缺失，跳过`)
				continue
			}
			// 真实根锚定（与静态路由同口径）：entry 经符号链接解析后的真实路径必须
			// 仍在该插件目录内。指向目录外的入口（符号链接逃逸）绝不进入导航列表。
			const realPluginRoot = await realpath(pluginRoot)
			const realEntry = await realpath(join(pluginRoot, entryPath))
			const realInner = relative(realPluginRoot, realEntry)
			if (realInner === "" || realInner.startsWith(`..${sep}`) || realInner === "..") {
				warn(`插件 ${id} entry 真实路径越界，跳过`)
				continue
			}
			found.push({ id, label: manifest.label, entry: entryPath, entryUrl: encodeEntryUrl(id, entryPath) })
		} catch (error) {
			warn(`插件 ${id} 无法读取/解析 manifest（${MANIFEST_NAME}）：${error.code ?? error.message}，跳过`)
		}
	}
	found.sort((left, right) => (left.id < right.id ? -1 : 1))
	return found
}

// 静态路由按 id 查插件：直接跑一遍 discovery（同一套校验），列表/文件行为不分叉。
async function findPluginById(pluginsRoot, id, warn) {
	if (!isDirectoryId(id)) return null
	const plugins = await discoverPlugins(pluginsRoot, warn)
	return plugins.find((plugin) => plugin.id === id) ?? null
}

export function defaultPluginsRoot(database) {
	return join(dirname(database), "plugins")
}

function unpackFolder(files) {
	if (!Array.isArray(files) || files.length === 0 || files.length > 2000) return null
	const contents = new Map()
	const paths = new Set()
	let size = 0
	for (const file of files) {
		const { path, data } = file ?? {}
		if (!isSafeRelativePath(path) || /[\x00-\x1f:<>"|?*]/.test(path) || path.split("/").some(
			(segment) => /[. ]$/.test(segment) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment),
		)) return null
		const key = path.normalize("NFC").toLowerCase()
		if (paths.has(key) || typeof data !== "string" || data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data)) return null
		const bytes = Buffer.from(data, "base64")
		if (bytes.toString("base64") !== data) return null
		size += bytes.length
		if (size > MAX_INSTALL_BYTES) return null
		paths.add(key)
		contents.set(path, bytes)
	}
	for (const path of paths) {
		for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1)) {
			if (paths.has(path.slice(0, slash))) return null
		}
	}
	return contents
}

async function listPlugins(root, warn) {
	try {
		return await discoverPlugins(root, warn)
	} catch (error) {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return []
		throw error
	}
}

export function registerEditorPluginRoutes(app, options = {}) {
	const pluginsRoot = resolve(options.pluginsRoot ?? ".")
	const warn = options.log ?? (() => {})
	const router = express.Router()
	const projectRoot = (id) => join(pluginsRoot, ".projects", id)
	// 项目插件的 iframe 无法携带账号请求头。签名仅允许读取指定插件的静态文件。
	const signingKey = randomBytes(32)
	const assetKey = (projectId, id) => createHmac("sha256", signingKey).update(`${projectId}:${id}`).digest("hex")

	router.get("/", async (_request, response) => {
		const plugins = await listPlugins(pluginsRoot, warn)
		response.json({ plugins: plugins.map(({ id, label, entryUrl }) => ({ id, label, entryUrl })) })
	})

	if (options.projectExists && options.authorize) {
		const projectAccess = (permission) => (request, response, next) => {
			const { projectId } = request.params
			if (!options.projectExists(projectId)) return response.status(404).json({ error: "档案不存在。" })
			if (options.authorize[permission](request, response, projectId)) next()
		}
		router.get("/projects/:projectId", projectAccess("preview"), async (request, response) => {
			const { projectId } = request.params
			const plugins = await listPlugins(projectRoot(projectId), warn)
			response.set("Cache-Control", "no-store").json({ plugins: plugins.map(({ id, label, entryUrl }) => ({
				id, label,
				entryUrl: entryUrl.replace("/editor-plugins/", `/editor-plugins/projects/${projectId}/${assetKey(projectId, id)}/`),
			})) })
		})
		router.post("/projects/:projectId", projectAccess("write"), express.json({ limit: "48mb" }), async (request, response) => {
			const contents = unpackFolder(request.body?.files)
			if (!contents) return response.status(400).json({ error: "插件文件夹无效，最多支持 2000 个文件，总大小不超过 32 MB。" })
			let manifest
			try {
				manifest = JSON.parse(contents.get(MANIFEST_NAME)?.toString("utf8") ?? "")
			} catch {
				return response.status(400).json({ error: "文件夹根目录需要有效的 plugin.json。" })
			}
			const { id, label, entry, apiVersion } = manifest ?? {}
			const root = projectRoot(request.params.projectId)
			const path = isDirectoryId(id) ? convergeEntry(entry, join(root, id)) : null
			if (apiVersion !== 1 || !isPlainLabel(label) || !path || !contents.has(path)) {
				return response.status(400).json({ error: "请检查插件 ID、名称、接口版本和 HTML 入口。" })
			}
			if ((await listPlugins(pluginsRoot, warn)).some((plugin) => plugin.id === id)) {
				return response.status(409).json({ error: "此插件 ID 已由公共插件使用。" })
			}
			await mkdir(root, { recursive: true })
			const staging = await mkdtemp(join(root, ".install-"))
			try {
				for (const [name, bytes] of contents) {
					const file = join(staging, name)
					await mkdir(dirname(file), { recursive: true })
					await writeFile(file, bytes, { flag: "wx" })
				}
				await rename(staging, join(root, id))
				response.status(201).json({ id, label })
			} catch (error) {
				if (["EEXIST", "ENOTEMPTY"].includes(error.code)) {
					return response.status(409).json({ error: "当前档案已安装此插件 ID。" })
				}
				throw error
			} finally {
				await rm(staging, { recursive: true, force: true })
			}
		})
	}

	// 沙箱预检：与静态读取同路由（预检不进业务处理器）。
	const fileRoutes = ["/:id/files/*splat", "/projects/:projectId/:key/:id/files/*splat"]
	router.options(fileRoutes, (_request, response) => {
		response.status(204)
			.set({
				"Access-Control-Allow-Origin": "*",
				"Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
				"Access-Control-Allow-Headers": "*",
				"Access-Control-Max-Age": "86400",
			})
			.end()
	})

	router.get(fileRoutes, async (request, response) => {
		const { id, splat, projectId, key } = request.params
		if (projectId && (!options.projectExists?.(projectId) || !/^[a-f0-9]{64}$/.test(key) ||
			!timingSafeEqual(Buffer.from(key, "hex"), Buffer.from(assetKey(projectId, id), "hex")))) {
			return response.status(404).json({ error: "未知插件。" })
		}
		const root = projectId ? projectRoot(projectId) : pluginsRoot
		const requested = Array.isArray(splat) ? splat.join("/") : splat
		try {
			const plugin = await findPluginById(root, id, warn)
			if (plugin == null) {
				response.status(404).json({ error: "未知插件。" })
				return
			}
			if (!isSafeRelativePath(requested)) {
				response.status(404).json({ error: "非法资源路径。" })
				return
			}
			const filePath = join(root, id, requested)
			const innerPath = relative(join(root, id), filePath)
			if (innerPath === "" || innerPath.startsWith(`..${sep}`) || innerPath === "..") {
				response.status(404).json({ error: "资源路径越界。" })
				return
			}
			const fileStats = await stat(filePath).catch(() => null)
			if (fileStats == null || !fileStats.isFile()) {
				response.status(404).json({ error: "资源不存在。" })
				return
			}
			// realpath 收敛：以 realpath(插件目录) 为锚，文件（含目录内符号链接）
			// 解析后的真实路径必须仍在该插件目录内——目录内互链可用，指向任何
			// 目录外目标（含插件根下其他目录）一律拒绝。
			const realPluginRoot = await realpath(join(root, id))
			const realFile = await realpath(filePath)
			const realInner = relative(realPluginRoot, realFile)
			if (realInner === "" || realInner.startsWith(`..${sep}`) || realInner === "..") {
				response.status(404).json({ error: "资源路径越界。" })
				return
			}
			const content = await readFile(realFile)
			response
				.set({
					"Content-Type": mimeOfName(requested),
					"Content-Length": String(content.byteLength),
					"Cache-Control": "private, no-cache",
					"X-Content-Type-Options": "nosniff",
					"Access-Control-Allow-Origin": "*",
					// 所有响应统一 CSP sandbox：SVG/XML 可作为独立文档打开，HTML 同理；
					// JS/CSS 等子资源响应的 CSP 不参与脚本执行，模块加载不受影响。
					"Content-Security-Policy": SANDBOX_CSP,
				})
				.send(content)
		} catch (error) {
			if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
				response.status(404).json({ error: "资源不存在。" })
				return
			}
			throw error
		}
	})

	return app.use("/api/v1/editor-plugins", router)
}
