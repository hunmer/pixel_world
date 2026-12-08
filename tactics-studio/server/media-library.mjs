// media-library.mjs — 固定档案的内置媒体目录（只读浏览/预览）。
//
// 数据源是种子内容根（与 seed-builtin.mjs 的 contentRoot 同根）下的
// media_manifest.json：{version:1, files:[{path, sha256, bytes}]}（Lead 生成）。
// manifest 是唯一白名单——目录里列出的条目才能取字节，磁盘上存在但未列
// 出的路径一律 404；自定义测试根没有 manifest 时返回空目录（无附加媒体）。
// 仅 FIXED_PROJECT_ID 档案挂载本目录；权限沿用项目读（preview）。
import { createReadStream, readFileSync, statSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path"
import express from "express"
import { FIXED_PROJECT_ID } from "./seed-builtin.mjs"
import { ensureThumbnail, readThumbnailBytes } from "./thumbnails.mjs"

const MANIFEST_NAME = "media_manifest.json"
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SHA256_PATTERN = /^[0-9a-f]{64}$/
const MEDIA_MIME_TYPES = {
	".png": "image/png",
	".webp": "image/webp",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".oga": "audio/ogg",
	".opus": "audio/ogg",
	".flac": "audio/flac",
	".m4a": "audio/mp4",
}

const PERMIT_ALL = { write: () => true, preview: () => true }

// 分类按 path 首段；characters/ui/buildings/audio 的次级目录作为分组。
const CATEGORY_LABELS = {
	characters: "角色",
	buildings: "建筑",
	bg: "背景",
	ui: "图标",
	audio: "音频",
	misc: "其他",
}

export function defaultMediaContentRoot() {
	return join(dirname(fileURLToPath(import.meta.url)), "seed", "content")
}

function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
	return typeof value === "string" && UUID_PATTERN.test(value)
}

// manifest 条目 path 校验：POSIX 相对路径，拒绝绝对路径/回溯段/反斜杠/空段。
function isSafeRelativePath(path) {
	if (typeof path !== "string" || path.length === 0 || path.length > 512) return false
	if (path.includes("\\")) return false
	const segments = path.split("/")
	if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
		return false
	}
	return true
}

function classifyEntry(path) {
	const segments = path.split("/")
	const top = segments[0]
	if (top === "bg") return { category: "bg", group: "" }
	if (CATEGORY_LABELS[top] !== undefined) {
		return { category: top, group: segments.length > 2 ? (segments[1] ?? "") : "" }
	}
	return { category: "misc", group: "" }
}

function mediaEntry(file) {
	const extension = extname(file.path).toLowerCase()
	const mime = MEDIA_MIME_TYPES[extension] ?? "application/octet-stream"
	const { category, group } = classifyEntry(file.path)
	return {
		path: file.path,
		name: basename(file.path),
		sha256: file.sha256,
		bytes: file.bytes,
		mime,
		category,
		group,
	}
}

// 读 manifest：不存在 → {version:1, files:[]}（无附加媒体）；存在但解析/结构
// 无效 → {error}（清单是权威白名单，损坏时目录与字节端点都拒绝服务）。
function readMediaManifest(contentRoot) {
	const manifestPath = join(contentRoot, MANIFEST_NAME)
	let raw
	try {
		raw = readFileSync(manifestPath, "utf8")
	} catch {
		return { version: 1, files: [] }
	}
	let parsed
	try {
		parsed = JSON.parse(raw)
	} catch {
		return { error: "media_manifest.json 不是合法 JSON。" }
	}
	if (!isPlainObject(parsed) || !Array.isArray(parsed.files)) {
		return { error: "media_manifest.json 结构无效（需要 {version, files}）。" }
	}
	// 条目级校验：无效条目跳过，其余仍可用。
	const files = []
	for (const file of parsed.files) {
		if (
			!isPlainObject(file) ||
			!isSafeRelativePath(file.path) ||
			typeof file.sha256 !== "string" ||
			!SHA256_PATTERN.test(file.sha256) ||
			!Number.isInteger(file.bytes) ||
			file.bytes <= 0
		) {
			continue
		}
		files.push(file)
	}
	return { version: Number.isInteger(parsed.version) ? parsed.version : 1, files }
}

export function registerMediaRoutes(
	app,
	{
		contentRoot = defaultMediaContentRoot(),
		assetsRoot = null,
		projectExists,
		authorize = PERMIT_ALL,
	} = {},
) {
	const root = resolve(contentRoot)
	const permit = (role) => (request, response, next) => {
		if (role(request, response, request.params.projectId)) next()
	}

	const requireProject = (request, response, next) => {
		if (!isUUID(request.params.projectId)) {
			return response.status(400).json({ error: "projectId 必须是 UUID。" })
		}
		if (!projectExists(request.params.projectId)) {
			return response.status(404).json({ error: "找不到游戏档案。" })
		}
		next()
	}

	// 内置媒体目录只挂在固定档案上：其余档案（含 UUID 合法且存在）一律 404。
	const requireFixedProject = (request, response, next) => {
		if (request.params.projectId !== FIXED_PROJECT_ID) {
			return response.status(404).json({ error: "该档案没有内置媒体目录。" })
		}
		next()
	}

	app.get(
		"/api/v1/projects/:projectId/media",
		requireProject,
		requireFixedProject,
		permit(authorize.preview),
		(request, response) => {
			const manifest = readMediaManifest(root)
			if (manifest.error) {
				return response.status(503).json({ error: `内置媒体清单不可用：${manifest.error}` })
			}
			let files = manifest.files.map(mediaEntry)
			const category = request.query.category
			if (typeof category === "string" && category) {
				files = files.filter((file) => file.category === category)
			}
			const group = request.query.group
			if (typeof group === "string" && group) {
				files = files.filter((file) => file.group === group)
			}
			const query = request.query.q
			if (typeof query === "string" && query.trim()) {
				const needle = query.trim().toLowerCase()
				files = files.filter((file) => file.path.toLowerCase().includes(needle))
			}
			response.json({
				version: manifest.version,
				categories: CATEGORY_LABELS,
				files,
			})
		},
	)

	// 字节端点：mediaPath 是相对 content 根的 POSIX 路径经 encodeURIComponent。
	// 只 serve manifest 列出的路径；resolve 后再校验仍在根内（双保险）。
	app.get(
		"/api/v1/projects/:projectId/media/file/:mediaPath",
		requireProject,
		requireFixedProject,
		permit(authorize.preview),
		(request, response) => {
			const manifest = readMediaManifest(root)
			if (manifest.error) {
				return response.status(503).json({ error: `内置媒体清单不可用：${manifest.error}` })
			}
			const requested = request.params.mediaPath
			if (!isSafeRelativePath(requested)) {
				return response.status(404).json({ error: "未知的内置媒体路径。" })
			}
			const entry = manifest.files.find((file) => file.path === requested)
			if (!entry) {
				return response.status(404).json({ error: "未知的内置媒体路径（未列入清单）。" })
			}
			const filePath = resolve(root, entry.path)
			// 路径边界：relative + isAbsolute 判定。startsWith(root) 会被 root-evil
			// 这类同前缀目录绕过，出界一律按未知路径处理。
			const withinRoot = relative(root, filePath)
			if (withinRoot === "" || withinRoot.startsWith("..") || isAbsolute(withinRoot)) {
				return response.status(404).json({ error: "未知的内置媒体路径。" })
			}
			let size = 0
			try {
				const stats = statSync(filePath)
				// statSync 对目录不抛错（size=0 会流出空响应），必须确认是常规文件。
				if (!stats.isFile()) throw new Error("not a regular file")
				size = stats.size
			} catch {
				return response.status(404).json({ error: "内置媒体文件缺失。" })
			}
			const mime = MEDIA_MIME_TYPES[extname(entry.path).toLowerCase()] ?? "application/octet-stream"
			response.status(200)
			response.setHeader("Content-Type", mime)
			response.setHeader("ETag", `"${entry.sha256}"`)
			// 鉴权路由：共享缓存（CDN/代理）不得绕过项目读权限，故 private；
			// no-cache 允许端侧缓存但须带 ETag 重新验证（sha256 不变则 304）。
			response.setHeader("Cache-Control", "private, no-cache")
			response.setHeader("Accept-Ranges", "bytes")

			// 简单单区间 Range 支持：音频预览的拖动进度需要 206。
			const range = request.headers.range
			const match = typeof range === "string" ? /^bytes=(\d+)-(\d*)$/.exec(range.trim()) : null
			if (match) {
				const start = Number(match[1])
				const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
				if (start >= size || start > end) {
					response.status(416)
					response.setHeader("Content-Range", `bytes */${size}`)
					return response.end()
				}
				response.status(206)
				response.setHeader("Content-Range", `bytes ${start}-${end}/${size}`)
				response.setHeader("Content-Length", String(end - start + 1))
				// 流级错误（stat 之后文件被移走等）：摧毁连接，避免悬挂半响应。
				const ranged = createReadStream(filePath, { start, end })
				ranged.on("error", () => response.destroy())
				ranged.pipe(response)
				return
			}
			response.setHeader("Content-Length", String(size))
			const stream = createReadStream(filePath)
			stream.on("error", () => response.destroy())
			stream.pipe(response)
		},
	)

	// 缩略图端点：页面网格/列表统一走这里拿小图（512 PNG，与素材库共用
	// assetsRoot/thumbs 内容寻址缓存，按 manifest 的 sha256 寻址）。
	// 非图片 404；不可处理（webp/jpeg/gif、小尺寸、解码失败）回退原字节。
	app.get(
		"/api/v1/projects/:projectId/media/thumbnail/:mediaPath",
		requireProject,
		requireFixedProject,
		permit(authorize.preview),
		(request, response) => {
			const manifest = readMediaManifest(root)
			if (manifest.error) {
				return response.status(503).json({ error: `内置媒体清单不可用：${manifest.error}` })
			}
			const requested = request.params.mediaPath
			if (!isSafeRelativePath(requested)) {
				return response.status(404).json({ error: "未知的内置媒体路径。" })
			}
			const entry = manifest.files.find((file) => file.path === requested)
			if (!entry) {
				return response.status(404).json({ error: "未知的内置媒体路径（未列入清单）。" })
			}
			const mime = MEDIA_MIME_TYPES[extname(entry.path).toLowerCase()] ?? "application/octet-stream"
			if (!mime.startsWith("image/")) {
				return response.status(404).json({ error: "该媒体不是图片，没有缩略图。" })
			}
			const filePath = resolve(root, entry.path)
			const withinRoot = relative(root, filePath)
			if (withinRoot === "" || withinRoot.startsWith("..") || isAbsolute(withinRoot)) {
				return response.status(404).json({ error: "未知的内置媒体路径。" })
			}
			const sendOriginal = () => {
				try {
					const bytes = readFileSync(filePath)
					response
						.status(200)
						.set("Content-Type", mime)
						.set("ETag", `"${entry.sha256}"`)
						.set("Cache-Control", "private, no-cache")
						.send(bytes)
				} catch {
					response.status(404).json({ error: "内置媒体文件缺失。" })
				}
			}
			if (!assetsRoot || !SHA256_PATTERN.test(entry.sha256 ?? "")) {
				return sendOriginal()
			}
			const cached = readThumbnailBytes(assetsRoot, entry.sha256)
			if (cached) {
				return response
					.status(200)
					.set("Content-Type", "image/png")
					.set("ETag", `"t:${entry.sha256}"`)
					.set("Cache-Control", "private, max-age=31536000, immutable")
					.send(cached)
			}
			try {
				const bytes = readFileSync(filePath)
				const thumbnail = ensureThumbnail(assetsRoot, entry.sha256, bytes)
				if (thumbnail.status === "generated" || thumbnail.status === "exists") {
					const encoded = readThumbnailBytes(assetsRoot, entry.sha256)
					if (encoded) {
						return response
							.status(200)
							.set("Content-Type", "image/png")
							.set("ETag", `"t:${entry.sha256}"`)
							.set("Cache-Control", "private, max-age=31536000, immutable")
							.send(encoded)
					}
				}
			} catch {
				// 缩略图生成失败：走原字节回退。
			}
			sendOriginal()
		},
	)
}
