// media-library.mjs — 固定档案的内置媒体目录（只读浏览/预览）。
//
// 数据源是种子内容根（与 seed-builtin.mjs 的 contentRoot 同根）下的
// media_manifest.json：{version:1, files:[{path, sha256, bytes}]}（Lead 生成）。
// manifest 是唯一白名单——目录里列出的条目才能取字节，磁盘上存在但未列
// 出的路径一律 404；自定义测试根没有 manifest 时返回空目录（无附加媒体）。
// 仅 FIXED_PROJECT_ID 档案挂载本目录；权限沿用项目读（preview）。
import { spawn, spawnSync } from "node:child_process"
import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path"
import express from "express"
import { BUILTIN_CONTENT_ROOT, FIXED_PROJECT_ID } from "../game-paths.mjs"
import { applyListPaging, parseListPaging } from "../shared/paging.mjs"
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
	".mp4": "video/mp4",
	".m4v": "video/mp4",
	".webm": "video/webm",
	".txt": "text/plain",
	".md": "text/markdown",
	".markdown": "text/markdown",
}

const PERMIT_ALL = { write: () => true, preview: () => true }

// 分类按 path 首段；characters/ui/buildings/audio 的次级目录作为分组。
// audio 再细拆：bgm/sfx/voice/ambience 次级目录提升为独立音频子分类。
const CATEGORY_LABELS = {
	characters: "角色",
	buildings: "建筑",
	bg: "背景",
	ui: "图标",
	audio: "音频",
	"audio-bgm": "BGM",
	"audio-sfx": "特效音",
	"audio-voice": "角色语音",
	"audio-ambience": "环境音",
	video: "视频",
	scripts: "剧本",
	docs: "设定文档",
	misc: "其他",
}

// audio/<sub>/… → 独立音频子分类；未知子目录与 audio 根直接文件回退 audio。
const AUDIO_SUBCATEGORY = {
	bgm: "audio-bgm",
	sfx: "audio-sfx",
	voice: "audio-voice",
	ambience: "audio-ambience",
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
	if (top === "bg" || top === "backgrounds") return { category: "bg", group: segments.length > 2 ? segments[1] : "" }
	if (top === "audio" && segments.length > 2) {
		const subcategory = AUDIO_SUBCATEGORY[segments[1]]
		if (subcategory !== undefined) {
			// 子目录名已进分类，group 让位给更深层目录（如 sfx/combat、voice/cut）。
			return { category: subcategory, group: segments.length > 3 ? (segments[2] ?? "") : "" }
		}
	}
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

// —— 音频频谱缩略图（系统 ffmpeg）----------------------------------------------
// 缩略图端点对音频用 ffmpeg showspectrumpic 生成频谱图（黑底彩色热力图），
// 内容寻址缓存 assets/thumbs/<xx>/wave-<sha256>.png（与图片缩略图同目录、
// 不同前缀）。ffmpeg 缺失/解码失败时端点回退 404，前端卡片回退音频图标。

// ffmpeg 探测：FFMPEG_PATH 显式指定优先，否则用 PATH 里的 ffmpeg。
// 探测结果按探测键（FFMPEG_PATH 值）缓存，env 变化（如测试）会重新探测。
let probedFfmpeg = { key: null, value: null }

function ffmpegExecutable() {
	const key = process.env.FFMPEG_PATH ?? ""
	if (probedFfmpeg.key === key) return probedFfmpeg.value
	let found = null
	for (const candidate of key ? [key] : ["ffmpeg"]) {
		const probe = spawnSync(candidate, ["-version"], { timeout: 5000 })
		if (probe.status === 0) {
			found = candidate
			break
		}
	}
	probedFfmpeg = { key, value: found }
	return found
}

function waveformPath(assetsRoot, sha256) {
	return join(assetsRoot, "waveforms", sha256.slice(0, 2), `wave-${sha256}.json`)
}

function readWaveformCache(assetsRoot, sha256) {
	try {
		const path = waveformPath(assetsRoot, sha256)
		if (!existsSync(path)) return null
		const parsed = JSON.parse(readFileSync(path, "utf8"))
		if (!Array.isArray(parsed.peaks) || !parsed.peaks.length || !Number.isFinite(parsed.durationMs)) {
			return null
		}
		return parsed
	} catch {
		return null
	}
}

// 异步跑 ffmpeg 解码为单声道 8kHz f32 PCM（stdout）；波形提取只需能量包络，
// 8kHz 足够且输出体量小（5 分钟 ≈ 9.6MB）。失败/超时/空输出 → null。
function runFfmpegPcm(ffmpeg, sourcePath) {
	return new Promise((resolve) => {
		let child
		try {
			child = spawn(
				ffmpeg,
				["-hide_banner", "-loglevel", "error", "-i", sourcePath, "-ac", "1", "-ar", "8000", "-f", "f32le", "pipe:1"],
				{ stdio: ["ignore", "pipe", "ignore"], timeout: 30000 },
			)
		} catch {
			resolve(null)
			return
		}
		const chunks = []
		child.stdout.on("data", (chunk) => chunks.push(chunk))
		child.on("error", () => resolve(null))
		child.on("close", (code) => {
			if (code !== 0 || chunks.length === 0) {
				resolve(null)
				return
			}
			resolve(Buffer.concat(chunks))
		})
	})
}

// PCM 峰值分桶：每桶取 |sample| 最大值，量化 3 位小数（响应/缓存都是小 JSON）。
// 样本数不足 256 时桶数随样本减少；durationMs 由 8kHz 采样率推算。
function peaksFromPcm(pcm, targetBuckets = 256) {
	const samples = new Float32Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 4))
	if (!samples.length) return null
	const bucketCount = Math.min(targetBuckets, samples.length)
	const bucketSize = samples.length / bucketCount
	const peaks = new Array(bucketCount)
	for (let bucket = 0; bucket < bucketCount; bucket += 1) {
		const start = Math.floor(bucket * bucketSize)
		const end = Math.floor((bucket + 1) * bucketSize)
		let peak = 0
		for (let index = start; index < end; index += 1) {
			const magnitude = Math.abs(samples[index])
			if (magnitude > peak) peak = magnitude
		}
		peaks[bucket] = Math.round(Math.min(peak, 1) * 1000) / 1000
	}
	return { version: 1, peaks, durationMs: Math.round((samples.length / 8000) * 1000) }
}

/** 幂等提取音频波形峰值数据；命中缓存/提取成功返回 {peaks, durationMs}，否则返回 null（不抛错）。 */
export async function ensureAudioWaveform(assetsRoot, sha256, sourcePath) {
	const cached = readWaveformCache(assetsRoot, sha256)
	if (cached) return cached
	const ffmpeg = ffmpegExecutable()
	if (!ffmpeg) return null
	const target = waveformPath(assetsRoot, sha256)
	const temporary = `${target}.${process.pid}.${Date.now()}.tmp`
	try {
		mkdirSync(dirname(target), { recursive: true })
	} catch {
		return null
	}
	const pcm = await runFfmpegPcm(ffmpeg, sourcePath)
	if (!pcm) return null
	const waveform = peaksFromPcm(pcm)
	if (!waveform) return null
	try {
		writeFileSync(temporary, JSON.stringify(waveform))
		renameSync(temporary, target)
	} catch {
		try {
			rmSync(temporary, { force: true })
		} catch {}
		return null
	}
	return waveform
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

// BGM 素材复用固定档案的清单与原文件，不从描述符中的 URL 直接读盘。
export function resolveBuiltinBgm(projectId, asset, contentRoot = BUILTIN_CONTENT_ROOT) {
	if (projectId !== FIXED_PROJECT_ID || asset.kind !== "bgm") return null
	const path = `audio/bgm/${asset.id}.mp3`
	if (asset.image !== `res://assets/${path}`) return null
	const entry = readMediaManifest(contentRoot).files?.find((file) => file.path === path)
	if (!entry || entry.sha256 !== asset.sha256 || entry.bytes !== asset.bytes) return null
	try {
		const root = realpathSync(contentRoot)
		const filePath = realpathSync(resolve(root, entry.path))
		const withinRoot = relative(root, filePath)
		if (!withinRoot || withinRoot.startsWith("..") || isAbsolute(withinRoot)) return null
		const stats = statSync(filePath)
		return stats.isFile() && stats.size === entry.bytes ? filePath : null
	} catch {
		return null
	}
}

export function registerMediaRoutes(
	app,
	{
		contentRoot = BUILTIN_CONTENT_ROOT,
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

	// 媒体类型大类（按 mime 前缀推导）：目录列表的 kind 过滤参数与计数共用。
	const mediaKindOfMime = (mime) => {
		if (typeof mime !== "string") return null
		if (mime.startsWith("image/")) return "image"
		if (mime.startsWith("audio/")) return "audio"
		if (mime.startsWith("video/")) return "video"
		if (mime.startsWith("text/")) return "text"
		return null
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
			const allFiles = manifest.files.map(mediaEntry)
			// 媒体类型计数（第一级筛选按钮）：对整个清单计数，不受任何过滤影响。
			const kindCounts = { all: allFiles.length, image: 0, audio: 0, video: 0, text: 0 }
			for (const file of allFiles) {
				const fileKind = mediaKindOfMime(file.mime)
				if (fileKind) kindCounts[fileKind] += 1
			}
			// kind 过滤（image/audio/video/text，按 mime 前缀）在其余过滤之前。
			const kindParam = Array.isArray(request.query.kind) ? undefined : request.query.kind
			let kindFiles = allFiles
			if (kindParam === "image" || kindParam === "audio" || kindParam === "video" || kindParam === "text") {
				kindFiles = allFiles.filter((file) => mediaKindOfMime(file.mime) === kindParam)
			}
			// 分类计数（第二级 chips）：当前媒体类型下的全量分类计数，
			// 不受 category/group/q 过滤影响（chips 要显示完整计数）。
			const categoryCounts = new Map()
			for (const file of kindFiles) {
				categoryCounts.set(file.category, (categoryCounts.get(file.category) ?? 0) + 1)
			}
			let files = kindFiles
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
			// 渐进式加载：?limit=&offset= 分页（不传 = 全量，旧调用方兼容）。
			const paging = parseListPaging(request.query)
			if (paging.error) return response.status(400).json({ error: paging.error, path: paging.path })
			const { items, total, offset, limit, hasMore } = applyListPaging(files, paging)
			response.json({
				version: manifest.version,
				categories: CATEGORY_LABELS,
				files: items,
				total,
				offset,
				limit,
				hasMore,
				kindCounts,
				categoryCounts: [...categoryCounts.entries()].map(([category, count]) => ({ category, count })),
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
	// 非图片 404（音频波形走 /media/waveform 端点）；
	// 不可处理（webp/jpeg/gif、小尺寸、解码失败）回退原字节。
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

	// 音频波形数据端点：ffmpeg 解码为 PCM 后分桶取峰值，返回小 JSON
	// {version, peaks:number[], durationMs}，前端用组件渲染波形（不生成图片）。
	// 缓存按 manifest 的 sha256 内容寻址（assetsRoot/waveforms）；
	// 无 ffmpeg/解码失败/非音频 → 404，前端回退音频图标。
	app.get(
		"/api/v1/projects/:projectId/media/waveform/:mediaPath",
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
			if (!mime.startsWith("audio/")) {
				return response.status(404).json({ error: "该媒体不是音频，没有波形数据。" })
			}
			if (!assetsRoot || !SHA256_PATTERN.test(entry.sha256 ?? "")) {
				return response.status(404).json({ error: "音频波形数据不可用。" })
			}
			const filePath = resolve(root, entry.path)
			const withinRoot = relative(root, filePath)
			if (withinRoot === "" || withinRoot.startsWith("..") || isAbsolute(withinRoot)) {
				return response.status(404).json({ error: "未知的内置媒体路径。" })
			}
			const sendWaveform = (waveform) =>
				response
					.status(200)
					.set("Content-Type", "application/json; charset=utf-8")
					.set("ETag", `"w:${entry.sha256}"`)
					.set("Cache-Control", "private, max-age=31536000, immutable")
					.json(waveform)
			const cached = readWaveformCache(assetsRoot, entry.sha256)
			if (cached) {
				return sendWaveform(cached)
			}
			ensureAudioWaveform(assetsRoot, entry.sha256, filePath)
				.then((waveform) => {
					if (!waveform) {
						return response.status(404).json({ error: "音频波形数据不可用（需要 ffmpeg）。" })
					}
					sendWaveform(waveform)
				})
				.catch(() => {
					response.status(404).json({ error: "音频波形数据不可用。" })
				})
		},
	)
}
