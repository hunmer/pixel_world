// resource-tree.mjs — 统一资源树：官方目录与项目资源同一棵树（浏览/上传/文本/移动/删除/元数据）。
//
// 虚拟路径为 POSIX 相对路径（拒绝绝对路径/../反斜杠/空段）：
//   official/ 前缀 → 固定档案的 content/（全局共享，官方文件的
//                    新增/编辑/删除直接落盘生效——这是明确需求，不是 bug）；
//   其余路径     → <数据目录>/resources/<projectId>/（项目资源根，与 assets blob 同级）。
// 每个物理根一份元数据索引 resources.index.json（临时文件+rename 原子写，
// 缺失/损坏按 {version:1,nextId:1,entries:{}} 重建）：
//   {version:1, nextId, entries:{"<根内相对路径>":{id, class?, parentId?, inGame?, sha256?}}}。
// id 形如 res_1/res_2（根内自增，根间独立）；class/parentId/inGame 未显式设置不落盘，
// 读取时按 mime 推断类、parentId=null、inGame 跟随类默认（三态保留在节点上）。
// 索引里没有的文件（官方预置等）在构树时惰性登记，保证它们也能拿到稳定 id 供 parentId 引用；
// 索引文件 resources.index.json 本身不由 API 读写（树里不可见，写端点拒绝该文件名）。
import { createHash } from "node:crypto"
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs"
import { BUILTIN_CONTENT_ROOT } from "../game-paths.mjs"
import { spawn, spawnSync } from "node:child_process"
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path"
import express from "express"
import { probeImage } from "./assets.mjs"
import { ensureAudioWaveform } from "./media-library.mjs"
import { revealInFileExplorer } from "./reveal.mjs"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const OFFICIAL_PREFIX = "official"
const INDEX_NAME = "resources.index.json"
export { INDEX_NAME }
const ID_PREFIX = "res_"
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const JSON_BODY_LIMIT = "8mb"
const RAW_BODY_LIMIT = "32mb"
const FORBIDDEN_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/
// 描述字段长度上限（字符）：防索引膨胀，够写一句素材说明。
const RESOURCE_DESCRIPTION_MAX = 500

// 类目录（写死导出）：defaultInGame = inGame 未显式设置（null）时的有效值。
export const RESOURCE_CLASSES = [
	{ key: "avatar", label: "头像", defaultInGame: true },
	{ key: "turnaround", label: "三视图", defaultInGame: true },
	{ key: "voice", label: "语音", defaultInGame: true },
	{ key: "expression", label: "表情", defaultInGame: true },
	{ key: "sprite", label: "精灵图", defaultInGame: true },
	{ key: "tileset", label: "图块", defaultInGame: true },
	{ key: "building", label: "建筑", defaultInGame: true },
	{ key: "plant", label: "植物", defaultInGame: true },
	{ key: "terrain", label: "地形", defaultInGame: true },
	{ key: "image", label: "图片", defaultInGame: true },
	{ key: "audio", label: "音频", defaultInGame: true },
	{ key: "video", label: "视频", defaultInGame: true },
	{ key: "script", label: "剧本", defaultInGame: false },
	{ key: "doc", label: "设定文档", defaultInGame: false },
	{ key: "other", label: "其他", defaultInGame: true },
]
const RESOURCE_CLASS_BY_KEY = new Map(RESOURCE_CLASSES.map((item) => [item.key, item]))
const OTHER_CLASS = RESOURCE_CLASSES[RESOURCE_CLASSES.length - 1]

// 扩展名 → MIME（与 media-library 的白名单同风格，覆盖更全的文本扩展名）。
const RESOURCE_MIME_TYPES = {
	".png": "image/png",
	".webp": "image/webp",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".bmp": "image/bmp",
	".svg": "image/svg+xml",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".oga": "audio/ogg",
	".opus": "audio/ogg",
	".flac": "audio/flac",
	".m4a": "audio/mp4",
	".mp4": "video/mp4",
	".ogv": "video/ogg",
	".m4v": "video/mp4",
	".webm": "video/webm",
	".mov": "video/quicktime",
	".mkv": "video/x-matroska",
	".txt": "text/plain",
	".log": "text/plain",
	".md": "text/markdown",
	".markdown": "text/markdown",
	".json": "application/json",
	".js": "text/javascript",
	".mjs": "text/javascript",
	".css": "text/css",
	".html": "text/html",
	".htm": "text/html",
	".xml": "text/xml",
	".csv": "text/csv",
	".yaml": "text/yaml",
	".yml": "text/yaml",
}

const PERMIT_ALL = { write: () => true, preview: () => true }

// 索引对象上的脏标记：JSON.stringify 忽略 symbol 键，只用于内存判断是否需要回写。
const DIRTY = Symbol("dirty")

export function defaultResourcesRoot(database) {
	return join(dirname(database), "resources")
}

function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
	return typeof value === "string" && UUID_PATTERN.test(value)
}

// 虚拟路径校验：POSIX 相对路径，拒绝绝对路径/回溯段/反斜杠/空段（同 media-library 口径）。
function isSafeRelativePath(path) {
	if (typeof path !== "string" || path.length === 0 || path.length > 512) return false
	if (path.includes("\\")) return false
	const segments = path.split("/")
	if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
		return false
	}
	return true
}

/** Resolve a Godot-compatible video in the current project's own resource tree. */
export function resolveProjectVideo(resourcesRoot, projectId, path) {
	if (!resourcesRoot || !isUUID(projectId) || !isSafeRelativePath(path) || path.split("/").some((segment) => FORBIDDEN_NAME_CHARS.test(segment))) return null
	if (path.startsWith(`${OFFICIAL_PREFIX}/`) || extname(path).toLowerCase() !== ".ogv") return null
	try {
		const root = realpathSync(resourcesRoot)
		const project = join(root, projectId)
		if (realpathSync(project) !== project) return null
		const file = realpathSync(join(project, path))
		const within = relative(project, file)
		if (within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within)) return null
		return extname(file).toLowerCase() === ".ogv" && statSync(file).isFile() ? file : null
	} catch (error) {
		if (["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) return null
		throw error
	}
}

// 单段名称校验（重命名用）：不含路径分隔符/Windows 非法字符/控制字符，非 . 或 ..。
function isSafeName(name) {
	if (typeof name !== "string" || name.length === 0 || name.length > 255) return false
	if (name === "." || name === "..") return false
	if (FORBIDDEN_NAME_CHARS.test(name)) return false
	if (name !== name.trim()) return false
	return true
}

function mimeOfName(name) {
	return RESOURCE_MIME_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream"
}

// 文本类 MIME 判定（PUT /text 的扩展名门槛）：text/* 与 application/json。
function isTextMime(mime) {
	return typeof mime === "string" && (mime.startsWith("text/") || mime === "application/json")
}

function classOfMime(mime) {
	if (typeof mime !== "string") return "other"
	if (mime.startsWith("image/")) return "image"
	if (mime.startsWith("audio/")) return "audio"
	if (mime.startsWith("video/")) return "video"
	if (mime.startsWith("text/")) return "doc"
	return "other"
}

// —— 索引读写（每物理根一份 resources.index.json）—————————————————————————

function emptyIndex() {
	return { version: 1, nextId: 1, entries: {} }
}

// 读索引：缺失/JSON 损坏/结构无效 → 空索引（调用方后续写入即完成重建）；
// 条目级校验宽松（id 非字符串、路径非法的条目丢弃），nextId 修正到不与现存 id 冲突。
function readIndex(physicalRoot) {
	let parsed
	try {
		parsed = JSON.parse(readFileSync(join(physicalRoot, INDEX_NAME), "utf8"))
	} catch {
		return emptyIndex()
	}
	if (!isPlainObject(parsed) || !isPlainObject(parsed.entries)) return emptyIndex()
	const entries = {}
	for (const [key, value] of Object.entries(parsed.entries)) {
		if (!isSafeRelativePath(key) || !isPlainObject(value) || typeof value.id !== "string") continue
		entries[key] = value
	}
	let nextId = Number.isInteger(parsed.nextId) && parsed.nextId > 0 ? parsed.nextId : 1
	for (const entry of Object.values(entries)) {
		const idNumber = Number(entry.id.slice(ID_PREFIX.length))
		if (Number.isInteger(idNumber) && idNumber >= nextId) nextId = idNumber + 1
	}
	return { version: 1, nextId, entries }
}

function atomicWriteFile(physical, data) {
	mkdirSync(dirname(physical), { recursive: true })
	const temporary = `${physical}.${process.pid}.${Date.now()}.tmp`
	try {
		writeFileSync(temporary, data)
		renameSync(temporary, physical)
	} catch (error) {
		try {
			rmSync(temporary, { force: true })
		} catch {}
		throw error
	}
}

function writeIndex(physicalRoot, index) {
	atomicWriteFile(join(physicalRoot, INDEX_NAME), `${JSON.stringify(index)}\n`)
}

// 构树惰性登记用：只有读过脏标记才回写，纯读路径（无新文件）不产生写盘。
function flushIndex(physicalRoot, index) {
	if (!index[DIRTY]) return
	writeIndex(physicalRoot, index)
	index[DIRTY] = false
}

function allocateId(index) {
	const id = `${ID_PREFIX}${index.nextId}`
	index.nextId += 1
	return id
}

// 上传 query 里的媒体元数据（浏览器 loadedmetadata 采集）：只收正有限数值，其余忽略。
function mediaMetaFromQuery(query) {
	const meta = {}
	for (const key of ["width", "height"]) {
		const raw = Number(query?.[key])
		if (Number.isFinite(raw) && raw > 0) meta[key] = Math.round(raw)
	}
	const duration = Number(query?.duration)
	if (Number.isFinite(duration) && duration > 0) meta.duration = duration
	return meta
}

// ffprobe 可执行（FFPROBE_PATH 环境变量可覆盖，默认取 PATH 里的 ffprobe）。
const ffprobeCommand = () => process.env.FFPROBE_PATH || "ffprobe"

// 后端 ffprobe 探测音视频元数据（宽高/时长）——媒体解析必须在服务端做，不依赖浏览器。
// 返回 { available, ok?, width?, height?, duration? }：
//   available=false → ffprobe 未安装（spawn ENOENT），调用方应答 503；
//   ok=false        → ffprobe 运行但无法解析（损坏/非媒体），调用方应答 400；
//   ok=true         → 探测完成，字段探测不到时为 null（音频无宽高属正常）。
function probeMediaViaFfprobe(physical) {
	let run
	try {
		run = spawnSync(ffprobeCommand(), ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", physical], {
			timeout: 15000,
		})
	} catch {
		return { available: false }
	}
	if (run.error) return { available: false }
	if (run.status !== 0) return { available: true, ok: false }
	let probe
	try {
		probe = JSON.parse(run.stdout.toString("utf8"))
	} catch {
		return { available: true, ok: false }
	}
	const streams = Array.isArray(probe.streams) ? probe.streams : []
	const video = streams.find((stream) => stream.codec_type === "video") ?? null
	const width = Number(video?.width)
	const height = Number(video?.height)
	const duration = Number(probe.format?.duration ?? video?.duration)
	return {
		available: true,
		ok: true,
		width: Number.isInteger(width) && width > 0 ? width : null,
		height: Number.isInteger(height) && height > 0 ? height : null,
		duration: Number.isFinite(duration) && duration > 0 ? duration : null,
	}
}

// 上传/保存后登记（或刷新）索引条目：保留既有 id/class/parentId/inGame，只更新 sha256 与媒体元数据。
function recordFile(physicalRoot, relPath, sha256, meta = null) {
	const index = readIndex(physicalRoot)
	let entry = index.entries[relPath]
	if (!entry) {
		entry = { id: allocateId(index) }
		index.entries[relPath] = entry
	}
	entry.sha256 = sha256
	// 媒体元数据（图片宽高/音视频宽高与时长）落盘；字段无效时清除——内容替换后旧值不再成立。
	const positiveInt = (value) => (Number.isInteger(value) && value > 0 ? value : null)
	if (positiveInt(meta?.width) !== null && positiveInt(meta?.height) !== null) {
		entry.width = meta.width
		entry.height = meta.height
	} else {
		delete entry.width
		delete entry.height
	}
	const duration = Number(meta?.duration)
	if (Number.isFinite(duration) && duration > 0) entry.duration = duration
	else delete entry.duration
	writeIndex(physicalRoot, index)
	return entry
}

// 同根移动/改名：索引 key 前缀替换（目录移动时其下所有文件条目一起搬）。
function renameIndexKeys(physicalRoot, fromRel, toRel) {
	const index = readIndex(physicalRoot)
	let changed = false
	for (const key of Object.keys(index.entries)) {
		if (key !== fromRel && !key.startsWith(`${fromRel}/`)) continue
		const entry = index.entries[key]
		delete index.entries[key]
		index.entries[`${toRel}${key.slice(fromRel.length)}`] = entry
		changed = true
	}
	if (changed) writeIndex(physicalRoot, index)
}

// 跨根移动：索引条目从源根搬到目标根；id 优先保留，与目标根现存 id 冲突时分配新 id
// （并把目标根 nextId 推过被保留的 id，避免后续分配撞车）。
function migrateIndexEntries(sourceRoot, targetRoot, fromRel, toRel) {
	const sourceIndex = readIndex(sourceRoot)
	const targetIndex = readIndex(targetRoot)
	const existingIds = new Set(Object.values(targetIndex.entries).map((entry) => entry.id))
	for (const key of Object.keys(sourceIndex.entries)) {
		if (key !== fromRel && !key.startsWith(`${fromRel}/`)) continue
		let entry = sourceIndex.entries[key]
		if (existingIds.has(entry.id)) {
			entry = { ...entry, id: allocateId(targetIndex) }
		} else {
			existingIds.add(entry.id)
			const idNumber = Number(entry.id.slice(ID_PREFIX.length))
			if (Number.isInteger(idNumber) && targetIndex.nextId <= idNumber) {
				targetIndex.nextId = idNumber + 1
			}
		}
		targetIndex.entries[`${toRel}${key.slice(fromRel.length)}`] = entry
		delete sourceIndex.entries[key]
	}
	writeIndex(sourceRoot, sourceIndex)
	writeIndex(targetRoot, targetIndex)
}

// 删除后清理索引条目（目录递归 = 前缀匹配全部清掉）。
function deleteIndexKeys(physicalRoot, relPath) {
	const index = readIndex(physicalRoot)
	let changed = false
	for (const key of Object.keys(index.entries)) {
		if (key !== relPath && !key.startsWith(`${relPath}/`)) continue
		delete index.entries[key]
		changed = true
	}
	if (changed) writeIndex(physicalRoot, index)
}

// —— 节点构建（树与单条 entry 共用）—————————————————————————————————

function sortChildren(children) {
	children.sort((a, b) => {
		if (a.type !== b.type) return a.type === "dir" ? -1 : 1
		return a.name.localeCompare(b.name)
	})
}

function fileNode(name, virtualPath, official, physical, relPath, index) {
	let entry = index.entries[relPath]
	if (!entry) {
		// 惰性登记：索引外的文件（官方预置/外部放置）首次被读到时分配稳定 id。
		entry = { id: allocateId(index) }
		index.entries[relPath] = entry
		index[DIRTY] = true
	}
	const mime = mimeOfName(name)
	const classKey =
		typeof entry.class === "string" && RESOURCE_CLASS_BY_KEY.has(entry.class)
			? entry.class
			: classOfMime(mime)
	const resourceClass = RESOURCE_CLASS_BY_KEY.get(classKey) ?? OTHER_CLASS
	const inGame = entry.inGame === true || entry.inGame === false ? entry.inGame : null
	let bytes = 0
	let updatedAt = null
	let sha256 = ""
	let content = null
	try {
		const stats = statSync(physical)
		bytes = stats.size
		updatedAt = stats.mtime.toISOString()
		content = readFileSync(physical)
		sha256 = createHash("sha256").update(content).digest("hex")
	} catch {}
	// 图片宽高：索引有则直出；缺失时（官方预置/历史数据）用已读字节探测并惰性回填索引。
	// 音视频不回填——服务端无解码器，元数据只来自上传时的浏览器采集。
	let width = Number.isInteger(entry.width) && entry.width > 0 ? entry.width : null
	let height = Number.isInteger(entry.height) && entry.height > 0 ? entry.height : null
	if ((width === null || height === null) && content !== null && mime.startsWith("image/")) {
		const probed = probeImage(content)
		if (!probed.error && probed.width > 0 && probed.height > 0) {
			width = probed.width
			height = probed.height
			entry.width = width
			entry.height = height
			index[DIRTY] = true
		}
	}
	return {
		name,
		path: virtualPath,
		type: "file",
		official,
		id: entry.id,
		class: classKey,
		label: resourceClass.label,
		parentId: typeof entry.parentId === "string" ? entry.parentId : null,
		inGame,
		effectiveInGame: inGame === null ? resourceClass.defaultInGame : inGame,
		mime,
		bytes,
		sha256,
		updatedAt,
		width,
		height,
		duration: Number.isFinite(entry.duration) && entry.duration > 0 ? entry.duration : null,
		description: typeof entry.description === "string" ? entry.description : null,
	}
}

function dirNode(name, virtualPath, official, physicalDir, relPath, index) {
	const node = { name, path: virtualPath, type: "dir", official, children: [] }
	try {
		for (const item of readdirSync(physicalDir, { withFileTypes: true })) {
			if (item.name === INDEX_NAME) continue
			const childRel = relPath ? `${relPath}/${item.name}` : item.name
			const childVirtual = official ? `${OFFICIAL_PREFIX}/${childRel}` : childRel
			const childPhysical = join(physicalDir, item.name)
			if (item.isDirectory()) {
				node.children.push(dirNode(item.name, childVirtual, official, childPhysical, childRel, index))
			} else if (item.isFile()) {
				node.children.push(fileNode(item.name, childVirtual, official, childPhysical, childRel, index))
			}
		}
	} catch {
		// 目录缺失/不可读 → 空 children（树端点不应因单个目录故障整体失败）。
	}
	sortChildren(node.children)
	return node
}

// 递归复制（跨根移动的 copy 腿）：跳过索引文件——条目走 migrateIndexEntries 搬运，
// 绝不能把源根索引物理复制进目标根当对方的索引。
function copyTreeRecursive(source, target) {
	const stats = statSync(source)
	if (!stats.isDirectory()) {
		mkdirSync(dirname(target), { recursive: true })
		copyFileSync(source, target)
		return
	}
	mkdirSync(target, { recursive: true })
	for (const item of readdirSync(source, { withFileTypes: true })) {
		if (item.name === INDEX_NAME) continue
		if (item.isDirectory()) copyTreeRecursive(join(source, item.name), join(target, item.name))
		else if (item.isFile()) copyFileSync(join(source, item.name), join(target, item.name))
	}
}

export function registerResourceTreeRoutes(
	app,
	{
		resourcesRoot,
		officialRoot = BUILTIN_CONTENT_ROOT,
		assetsRoot,
		projectExists,
		authorize = PERMIT_ALL,
	} = {},
) {
	const officialDirectory = resolve(officialRoot)
	const baseResourcesRoot = resolve(resourcesRoot)
	const permit = (role) => (request, response, next) => {
		if (role(request, response, request.params.projectId)) next()
	}
	const jsonBody = express.json({ limit: JSON_BODY_LIMIT })
	const rawBody = express.raw({ type: () => true, limit: RAW_BODY_LIMIT })

	const requireProject = (request, response, next) => {
		if (!isUUID(request.params.projectId)) {
			return response.status(400).json({ error: "projectId 必须是 UUID。" })
		}
		if (!projectExists(request.params.projectId)) {
			return response.status(404).json({ error: "找不到游戏档案。" })
		}
		next()
	}

	// 虚拟路径 → 物理定位。official/ 前缀走全局共享官方根，其余走项目资源根。
	const resolveVirtual = (virtualPath, projectId) => {
		const official = virtualPath === OFFICIAL_PREFIX || virtualPath.startsWith(`${OFFICIAL_PREFIX}/`)
		const relPath = official ? virtualPath.slice(OFFICIAL_PREFIX.length + 1) : virtualPath
		const physicalRoot = official ? officialDirectory : join(baseResourcesRoot, projectId)
		return { official, relPath, physicalRoot }
	}

	const projectRootOf = (projectId) => join(baseResourcesRoot, projectId)

	// 单路径节点（folder/move/rename 响应与 no-op 复用）；惰性登记同步回写。
	const describePath = (virtualPath, projectId) => {
		const { official, relPath, physicalRoot } = resolveVirtual(virtualPath, projectId)
		const physical = join(physicalRoot, relPath)
		const index = readIndex(physicalRoot)
		let stats
		try {
			stats = statSync(physical)
		} catch {
			return null
		}
		const name = basename(virtualPath)
		const node = stats.isDirectory()
			? dirNode(name, virtualPath, official, physical, relPath, index)
			: fileNode(name, virtualPath, official, physical, relPath, index)
		flushIndex(physicalRoot, index)
		return node
	}

	const buildTree = (projectId) => {
		const officialIndex = readIndex(officialDirectory)
		const projectRoot = projectRootOf(projectId)
		const projectIndex = readIndex(projectRoot)
		const root = { name: "", path: "", type: "dir", official: false, children: [] }
		if (existsSync(officialDirectory)) {
			root.children.push(
				dirNode(OFFICIAL_PREFIX, OFFICIAL_PREFIX, true, officialDirectory, "", officialIndex),
			)
		}
		root.children.push(...dirNode("", "", false, projectRoot, "", projectIndex).children)
		sortChildren(root.children)
		flushIndex(officialDirectory, officialIndex)
		flushIndex(projectRoot, projectIndex)
		return root
	}

	// —— 单层目录列表（懒加载）：只列一层目录与文件，目录带 hasChildren ————————
	// 返回 null = 目录不存在；dirs/files 已按名称排序，path 为完整虚拟路径。
	// fileNode 内部完成与 buildTree 相同的惰性登记 / 图片宽高回填 / flushIndex。
	const listPhysicalDir = (physicalDir, relPath, official, index) => {
		const dirs = []
		const files = []
		try {
			for (const item of readdirSync(physicalDir, { withFileTypes: true })) {
				if (item.name === INDEX_NAME) continue
				const childRel = relPath ? `${relPath}/${item.name}` : item.name
				const childVirtual = official ? `${OFFICIAL_PREFIX}/${childRel}` : childRel
				const childPhysical = join(physicalDir, item.name)
				if (item.isDirectory()) {
					// hasChildren：子目录里还有条目（跳过索引文件）才为 true，驱动前端展开箭头。
					let hasChildren = false
					try {
						for (const inner of readdirSync(childPhysical, { withFileTypes: true })) {
							if (inner.name !== INDEX_NAME) {
								hasChildren = true
								break
							}
						}
					} catch {}
					dirs.push({ name: item.name, path: childVirtual, official, hasChildren })
				} else if (item.isFile()) {
					files.push(fileNode(item.name, childVirtual, official, childPhysical, childRel, index))
				}
			}
		} catch {}
		dirs.sort((a, b) => a.name.localeCompare(b.name))
		files.sort((a, b) => a.name.localeCompare(b.name))
		return { dirs, files }
	}

	const listDir = (projectId, virtualDirPath) => {
		// 根层：项目根一层 + official 虚拟目录（官方根存在时）；项目根缺失 = 空 listing。
		if (virtualDirPath === "") {
			const projectRoot = projectRootOf(projectId)
			const projectIndex = readIndex(projectRoot)
			const { dirs, files } = listPhysicalDir(projectRoot, "", false, projectIndex)
			flushIndex(projectRoot, projectIndex)
			if (existsSync(officialDirectory)) {
				let officialHasChildren = false
				try {
					for (const inner of readdirSync(officialDirectory, { withFileTypes: true })) {
						if (inner.name !== INDEX_NAME) {
							officialHasChildren = true
							break
						}
					}
				} catch {}
				dirs.unshift({ name: OFFICIAL_PREFIX, path: OFFICIAL_PREFIX, official: true, hasChildren: officialHasChildren })
			}
			return { dirs, files }
		}
		const { official, relPath, physicalRoot } = resolveVirtual(virtualDirPath, projectId)
		const physicalDir = join(physicalRoot, relPath)
		try {
			if (!statSync(physicalDir).isDirectory()) return null
		} catch {
			return null
		}
		const index = readIndex(physicalRoot)
		const listing = listPhysicalDir(physicalDir, relPath, official, index)
		flushIndex(physicalRoot, index)
		return listing
	}

	// parentId 校验：在官方根与项目根两个索引中查找该 id，且对应物理文件仍是常规文件。
	const fileIdExists = (parentId, projectId) => {
		for (const root of [officialDirectory, projectRootOf(projectId)]) {
			const index = readIndex(root)
			for (const [key, entry] of Object.entries(index.entries)) {
				if (entry.id !== parentId) continue
				try {
					if (statSync(join(root, key)).isFile()) return true
				} catch {}
			}
		}
		return false
	}

	// query ?path= 提取与校验（数组 query/缺失/非法形状统一 400）。
	const requireQueryPath = (request, response) => {
		const value = request.query.path
		if (Array.isArray(value)) {
			response.status(400).json({ error: "path 参数必须是单个字符串。", field: "path" })
			return null
		}
		if (typeof value !== "string" || !isSafeRelativePath(value)) {
			response.status(400).json({ error: "path 必须是合法的相对路径。", field: "path" })
			return null
		}
		return value
	}

	// reveal 专属 query path 校验：额外允许空字符串（= 资源根目录本身，树根节点 path 为 ""）。
	const requireRevealQueryPath = (request, response) => {
		const value = request.query.path
		if (Array.isArray(value)) {
			response.status(400).json({ error: "path 参数必须是单个字符串。", field: "path" })
			return null
		}
		if (typeof value !== "string" || (value !== "" && !isSafeRelativePath(value))) {
			response.status(400).json({ error: "path 必须是合法的相对路径。", field: "path" })
			return null
		}
		return value
	}

	// body path 校验（folder/text/move/rename/meta 共用）：返回虚拟路径或 null（已响应）。
	const requireBodyPath = (request, response, field = "path") => {
		const value = isPlainObject(request.body) ? request.body[field] : undefined
		if (!isSafeRelativePath(value)) {
			response.status(400).json({ error: `${field} 必须是合法的相对路径。`, field })
			return null
		}
		return value
	}

	// 索引文件名保护：任何写端点不接受（也不能删除）resources.index.json 本身。
	const rejectIndexName = (response, name, field = "path") => {
		if (name !== INDEX_NAME) return false
		response.status(400).json({ error: "索引文件不由资源树 API 管理。", field })
		return true
	}

	// —— GET /resources/tree：整棵树 + 类目录；?dir=<路径> 单层目录列表（懒加载）——
	app.get(
		"/api/v1/projects/:projectId/resources/tree",
		requireProject,
		permit(authorize.preview),
		(request, response) => {
			if (Object.hasOwn(request.query, "dir")) {
				const rawDir = request.query.dir
				if (typeof rawDir !== "string") {
					return response.status(400).json({ error: "dir 必须是字符串。", field: "dir" })
				}
				const dir = rawDir.replace(/^\/+|\/+$/g, "")
				if (dir !== "" && !isSafeRelativePath(dir)) {
					return response.status(400).json({ error: "dir 必须是合法的相对路径。", field: "dir" })
				}
				const listing = listDir(request.params.projectId, dir)
				if (listing === null) {
					return response.status(404).json({ error: "目录不存在。", field: "dir" })
				}
				return response.json({ version: 1, dir, classes: RESOURCE_CLASSES, ...listing })
			}
			response.json({ version: 1, tree: buildTree(request.params.projectId), classes: RESOURCE_CLASSES })
		},
	)

	// —— GET /resources/search?q=：全库搜索（项目根 + official 根递归，文件名子串）———
	app.get(
		"/api/v1/projects/:projectId/resources/search",
		requireProject,
		permit(authorize.preview),
		(request, response) => {
			const rawQuery = request.query.q
			if (typeof rawQuery !== "string") {
				return response.status(400).json({ error: "q 必须是字符串。", field: "q" })
			}
			const trimmed = rawQuery.trim()
			const q = trimmed.toLowerCase()
			if (q === "") {
				return response.status(400).json({ error: "搜索词不能为空。", field: "q" })
			}
			if (q.length > 200) {
				return response.status(400).json({ error: "搜索词过长（最多 200 字符）。", field: "q" })
			}
			const results = []
			const SEARCH_LIMIT = 100
			// 递归收集匹配条目：文件走 fileNode 惰性登记（宽高/时长入库），目录返回定位条目供跳转。
			const collect = (physicalDir, relPath, official, index) => {
				const subDirs = []
				let items
				try {
					items = readdirSync(physicalDir, { withFileTypes: true })
				} catch {
					return
				}
				for (const item of items) {
					if (results.length >= SEARCH_LIMIT) return
					if (item.name === INDEX_NAME) continue
					const childRel = relPath ? `${relPath}/${item.name}` : item.name
					const childVirtual = official ? `${OFFICIAL_PREFIX}/${childRel}` : childRel
					// 匹配完整虚拟路径（含父目录名）：搜目录名能带出其下所有条目。
				const nameMatch = childVirtual.toLowerCase().includes(q)
					if (item.isDirectory()) {
						subDirs.push({ item, childRel })
						if (nameMatch) {
							results.push({ name: item.name, path: childVirtual, type: "dir", official })
						}
					} else if (item.isFile() && nameMatch) {
						results.push(
							fileNode(item.name, childVirtual, official, join(physicalDir, item.name), childRel, index),
						)
					}
				}
				for (const { item, childRel } of subDirs) {
					if (results.length >= SEARCH_LIMIT) return
					collect(join(physicalDir, item.name), childRel, official, index)
				}
			}
			const projectRoot = projectRootOf(request.params.projectId)
			const projectIndex = readIndex(projectRoot)
			collect(projectRoot, "", false, projectIndex)
			flushIndex(projectRoot, projectIndex)
			if (existsSync(officialDirectory)) {
				const officialIndex = readIndex(officialDirectory)
				collect(officialDirectory, "", true, officialIndex)
				flushIndex(officialDirectory, officialIndex)
			}
			results.sort((a, b) => a.path.localeCompare(b.path))
			return response.json({ version: 1, query: trimmed, results })
		},
	)

	// —— GET /resources/file?path=：文件字节（ETag=sha256，与 media-library 行为一致）——
	app.get(
		"/api/v1/projects/:projectId/resources/file",
		requireProject,
		permit(authorize.preview),
		(request, response) => {
			const virtualPath = requireQueryPath(request, response)
			if (virtualPath === null) return
			const { relPath, physicalRoot } = resolveVirtual(virtualPath, request.params.projectId)
			let bytes
			try {
				const stats = statSync(join(physicalRoot, relPath))
				if (!stats.isFile()) throw new Error("not a regular file")
				bytes = readFileSync(join(physicalRoot, relPath))
			} catch {
				return response.status(404).json({ error: "找不到资源文件。" })
			}
			const sha256 = createHash("sha256").update(bytes).digest("hex")
			response.status(200)
			response.setHeader("Content-Type", mimeOfName(basename(virtualPath)))
			response.setHeader("ETag", `"${sha256}"`)
			response.setHeader("Cache-Control", "private, no-cache")
			response.setHeader("Accept-Ranges", "bytes")

			// 简单单区间 Range：语音/视频预览拖动进度需要 206。
			const range = request.headers.range
			const match = typeof range === "string" ? /^bytes=(\d+)-(\d*)$/.exec(range.trim()) : null
			if (match) {
				const start = Number(match[1])
				const end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1
				if (start >= bytes.length || start > end) {
					response.status(416)
					response.setHeader("Content-Range", `bytes */${bytes.length}`)
					return response.end()
				}
				response.status(206)
				response.setHeader("Content-Range", `bytes ${start}-${end}/${bytes.length}`)
				response.setHeader("Content-Length", String(end - start + 1))
				return response.end(bytes.subarray(start, end + 1))
			}
			response.setHeader("Content-Length", String(bytes.length))
			response.end(bytes)
		},
	)

	// 统一资源树与内置媒体共用按内容寻址的波形缓存。
	app.get(
		"/api/v1/projects/:projectId/resources/waveform",
		requireProject,
		permit(authorize.preview),
		async (request, response) => {
			const virtualPath = requireQueryPath(request, response)
			if (virtualPath === null) return
			if (!assetsRoot || !mimeOfName(basename(virtualPath)).startsWith("audio/")) {
				return response.status(404).json({ error: "音频波形数据不可用。" })
			}
			const { relPath, physicalRoot } = resolveVirtual(virtualPath, request.params.projectId)
			let waveform
			try {
				const source = realpathSync(join(physicalRoot, relPath))
				const withinRoot = relative(realpathSync(physicalRoot), source)
				if (!withinRoot || withinRoot === ".." || withinRoot.startsWith(`..${sep}`) || isAbsolute(withinRoot) || !statSync(source).isFile()) {
					return response.status(404).json({ error: "找不到音频资源。" })
				}
				const sha256 = createHash("sha256").update(readFileSync(source)).digest("hex")
				waveform = await ensureAudioWaveform(assetsRoot, sha256, source)
			} catch {
				return response.status(404).json({ error: "音频波形数据不可用。" })
			}
			if (!waveform) return response.status(404).json({ error: "音频波形数据不可用。" })
			return response.set("Cache-Control", "private, no-cache").json(waveform)
		},
	)

	// —— POST /resources/folder：创建目录（含中间目录）———————————————————
	app.post(
		"/api/v1/projects/:projectId/resources/folder",
		requireProject,
		permit(authorize.write),
		jsonBody,
		(request, response) => {
			const virtualPath = requireBodyPath(request, response)
			if (virtualPath === null) return
			if (rejectIndexName(response, basename(virtualPath))) return
			const { official, relPath, physicalRoot } = resolveVirtual(virtualPath, request.params.projectId)
			const physical = join(physicalRoot, relPath)
			if (existsSync(physical)) {
				return response.status(409).json({ error: "目录已存在。", field: "path" })
			}
			mkdirSync(physical, { recursive: true })
			response.status(201).json({
				entry: dirNode(basename(virtualPath), virtualPath, official, physical, relPath, readIndex(physicalRoot)),
			})
		},
	)

	// —— POST /resources/file?path=：新建/替换原始字节（raw body）———————————
	app.post(
		"/api/v1/projects/:projectId/resources/file",
		requireProject,
		permit(authorize.write),
		rawBody,
		(request, response) => {
			const contentType = request.headers["content-type"]
			if (contentType === undefined || contentType === "") {
				return response.status(400).json({ error: "缺少 Content-Type 请求头。", field: "contentType" })
			}
			const virtualPath = requireQueryPath(request, response)
			if (virtualPath === null) return
			if (rejectIndexName(response, basename(virtualPath))) return
			const { relPath, physicalRoot } = resolveVirtual(virtualPath, request.params.projectId)
			const physical = join(physicalRoot, relPath)
			if (existsSync(physical) && statSync(physical).isDirectory()) {
				return response.status(409).json({ error: "目标路径已是目录。", field: "path" })
			}
			const existed = existsSync(physical)
			const bytes = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
			const sha256 = createHash("sha256").update(bytes).digest("hex")
			// 媒体元数据：图片宽高由服务端字节探测（权威）；音视频宽高/时长来自浏览器
			// 解码器采集（query 传入，服务端只做数值校验）——图片探测结果覆盖 query 同名字段。
			const probed = mimeOfName(basename(virtualPath)).startsWith("image/") ? probeImage(bytes) : null
			const meta = mediaMetaFromQuery(request.query)
			if (probed && !probed.error) {
				meta.width = probed.width
				meta.height = probed.height
			}
			atomicWriteFile(physical, bytes)
			recordFile(physicalRoot, relPath, sha256, meta)
			response.status(existed ? 200 : 201).json({ entry: describePath(virtualPath, request.params.projectId) })
		},
	)

	// —— POST /resources/scan-meta?path=：强制重新探测媒体元数据————————————
	// 历史/外部放置的文件没有入库探测（音视频元数据只在上传时由浏览器采集）。
	// 图片宽高用服务端字节探测；音视频用服务端 ffprobe 解析（媒体解析在后端做，
	// 不依赖浏览器）。探测结果覆盖索引旧值；探测不出尺寸的图片清除旧宽高。
	app.post(
		"/api/v1/projects/:projectId/resources/scan-meta",
		requireProject,
		permit(authorize.write),
		(request, response) => {
			const virtualPath = requireQueryPath(request, response)
			if (virtualPath === null) return
			const { relPath, physicalRoot } = resolveVirtual(virtualPath, request.params.projectId)
			const physical = join(physicalRoot, relPath)
			if (!existsSync(physical) || !statSync(physical).isFile()) {
				return response.status(404).json({ error: "文件不存在。", field: "path" })
			}
			const mime = mimeOfName(basename(virtualPath))
			if (!mime.startsWith("image/") && !mime.startsWith("audio/") && !mime.startsWith("video/")) {
				return response.status(400).json({ error: "该文件不是媒体文件，没有可探测的媒体数据。", field: "path" })
			}
			const index = readIndex(physicalRoot)
			let entry = index.entries[relPath]
			if (!entry) {
				entry = { id: allocateId(index) }
				index.entries[relPath] = entry
			}
			if (mime.startsWith("image/")) {
				let width = 0
				let height = 0
				try {
					const probed = probeImage(readFileSync(physical))
					if (!probed.error) {
						width = probed.width
						height = probed.height
					}
				} catch {}
				if (width > 0 && height > 0) {
					entry.width = width
					entry.height = height
				} else {
					delete entry.width
					delete entry.height
				}
				delete entry.duration
			} else {
				const probed = probeMediaViaFfprobe(physical)
				if (!probed.available) {
					return response.status(503).json({ error: "服务器未安装 ffprobe，无法探测音视频元数据。", field: "path" })
				}
				if (!probed.ok) {
					return response.status(400).json({ error: "媒体探测失败：ffprobe 无法解析该文件。", field: "path" })
				}
				if (probed.width !== null && probed.height !== null) {
					entry.width = probed.width
					entry.height = probed.height
				} else {
					delete entry.width
					delete entry.height
				}
				if (probed.duration !== null) entry.duration = probed.duration
				else delete entry.duration
			}
			writeIndex(physicalRoot, index)
			response.json({ entry: describePath(virtualPath, request.params.projectId) })
		},
	)

	// —— POST /resources/reveal?path=：在系统资源管理器中定位文件/目录 —————————
	// 本机开发工具行为（与写操作同级授权）：Windows explorer /select 选中文件，
	// macOS open -R，Linux xdg-open 打开所在目录。长驻进程不等待退出。
	app.post(
		"/api/v1/projects/:projectId/resources/reveal",
		requireProject,
		permit(authorize.write),
		(request, response) => {
			const virtualPath = requireRevealQueryPath(request, response)
			if (virtualPath === null) return
			const { relPath, physicalRoot } = resolveVirtual(virtualPath, request.params.projectId)
			const physical = join(physicalRoot, relPath)
			if (!existsSync(physical)) {
				return response.status(404).json({ error: "路径不存在。", field: "path" })
			}
			if (!revealInFileExplorer(physical)) {
				return response.status(500).json({ error: "无法启动系统资源管理器。" })
			}
			response.status(204).end()
		},
	)

	// —— POST /resources/scan-all：整库重扫媒体元数据（项目根 + official 根）——————
	// 设置页维护动作：遍历两个根的全部图片/音视频，重新探测宽高/时长并覆盖索引。
	// 图片字节探测不依赖外部工具；音视频依赖 ffprobe（缺席时整体跳过并在响应说明）。
	// 同步执行（游戏资源库规模）；单文件探测失败计入 failed 保留旧值，不中断整批。
	app.post(
		"/api/v1/projects/:projectId/resources/scan-all",
		requireProject,
		permit(authorize.write),
		(request, response) => {
			const stats = { scanned: 0, updated: 0, failed: 0, skipped: 0 }
			let ffprobeMissing = false
			const scanRoot = (physicalRoot) => {
				const index = readIndex(physicalRoot)
				const walk = (physicalDir, relPath) => {
					let items
					try {
						items = readdirSync(physicalDir, { withFileTypes: true })
					} catch {
						return
					}
					for (const item of items) {
						if (item.name === INDEX_NAME) continue
						const childRel = relPath ? `${relPath}/${item.name}` : item.name
						const physical = join(physicalDir, item.name)
						if (item.isDirectory()) {
							walk(physical, childRel)
							continue
						}
						if (!item.isFile()) continue
						const mime = mimeOfName(item.name)
						const isImage = mime.startsWith("image/")
						const isMedia = mime.startsWith("audio/") || mime.startsWith("video/")
						if (!isImage && !isMedia) continue
						let entry = index.entries[childRel]
						if (!entry) {
							entry = { id: allocateId(index) }
							index.entries[childRel] = entry
						}
						const before = `${entry.width ?? "-"}x${entry.height ?? "-"}@${entry.duration ?? "-"}`
						if (isImage) {
							stats.scanned += 1
							let width = 0
							let height = 0
							let ok = false
							try {
								const probed = probeImage(readFileSync(physical))
								if (!probed.error) {
									width = probed.width
									height = probed.height
									ok = true
								}
							} catch {}
							if (!ok) {
								stats.failed += 1
								continue
							}
							entry.width = width
							entry.height = height
							delete entry.duration
						} else {
							if (ffprobeMissing) {
								stats.skipped += 1
								continue
							}
							const probed = probeMediaViaFfprobe(physical)
							if (!probed.available) {
								ffprobeMissing = true
								stats.skipped += 1
								continue
							}
							stats.scanned += 1
							if (!probed.ok) {
								stats.failed += 1
								continue
							}
							if (probed.width !== null && probed.height !== null) {
								entry.width = probed.width
								entry.height = probed.height
							} else {
								delete entry.width
								delete entry.height
							}
							if (probed.duration !== null) entry.duration = probed.duration
							else delete entry.duration
						}
						if (`${entry.width ?? "-"}x${entry.height ?? "-"}@${entry.duration ?? "-"}` !== before) stats.updated += 1
					}
				}
				walk(physicalRoot, "")
				writeIndex(physicalRoot, index)
			}
			scanRoot(projectRootOf(request.params.projectId))
			if (existsSync(officialDirectory)) scanRoot(officialDirectory)
			response.json({ version: 1, ffprobeAvailable: !ffprobeMissing, ...stats })
		},
	)

	// —— PUT /resources/text：保存文本文件（UTF-8）——————————————————————
	app.put(
		"/api/v1/projects/:projectId/resources/text",
		requireProject,
		permit(authorize.write),
		jsonBody,
		(request, response) => {
			const body = isPlainObject(request.body) ? request.body : {}
			const virtualPath = requireBodyPath(request, response)
			if (virtualPath === null) return
			if (typeof body.content !== "string") {
				return response.status(400).json({ error: "content 必须是字符串。", field: "content" })
			}
			if (rejectIndexName(response, basename(virtualPath))) return
			const mime = mimeOfName(basename(virtualPath))
			if (!isTextMime(mime)) {
				return response
					.status(400)
					.json({ error: "path 的扩展名必须是文本类型（.md/.txt 等）。", field: "path" })
			}
			const bytes = Buffer.from(body.content, "utf8")
			if (bytes.length > MAX_TEXT_BYTES) {
				return response
					.status(400)
					.json({ error: `content 不能超过 ${MAX_TEXT_BYTES} 字节。`, field: "content" })
			}
			const { relPath, physicalRoot } = resolveVirtual(virtualPath, request.params.projectId)
			const physical = join(physicalRoot, relPath)
			if (existsSync(physical) && statSync(physical).isDirectory()) {
				return response.status(409).json({ error: "目标路径已是目录。", field: "path" })
			}
			const existed = existsSync(physical)
			atomicWriteFile(physical, bytes)
			recordFile(physicalRoot, relPath, createHash("sha256").update(bytes).digest("hex"))
			response.status(existed ? 200 : 201).json({ entry: describePath(virtualPath, request.params.projectId) })
		},
	)

	// —— POST /resources/move：移动/改名到目标目录（to=目录路径）———————————
	app.post(
		"/api/v1/projects/:projectId/resources/move",
		requireProject,
		permit(authorize.write),
		jsonBody,
		(request, response) => {
			const fromPath = requireBodyPath(request, response, "from")
			if (fromPath === null) return
			// to 允许空串：语义 = 目标空间根目录（把条目拉到所在空间顶层）。
			const toPathRaw = isPlainObject(request.body) ? request.body.to : undefined
			if (typeof toPathRaw !== "string" || (toPathRaw !== "" && !isSafeRelativePath(toPathRaw))) {
				return response.status(400).json({ error: "to 必须是合法的相对路径。", field: "to" })
			}
			const toPath = toPathRaw
			const projectId = request.params.projectId
			const from = resolveVirtual(fromPath, projectId)
			const to = resolveVirtual(toPath, projectId)
			if (rejectIndexName(response, basename(fromPath), "from")) return
			const fromPhysical = join(from.physicalRoot, from.relPath)
			const toPhysical = join(to.physicalRoot, to.relPath)
			// to 指向空间根时，物理根可能尚未创建（新项目从未写过资源）：确保存在。
			if (to.relPath === "") mkdirSync(to.physicalRoot, { recursive: true })
			let fromStats
			try {
				fromStats = statSync(fromPhysical)
			} catch {
				return response.status(404).json({ error: "源路径不存在。", field: "from" })
			}
			let toStats
			try {
				toStats = statSync(toPhysical)
			} catch {
				return response.status(404).json({ error: "目标目录不存在。", field: "to" })
			}
			if (!toStats.isDirectory()) {
				return response.status(400).json({ error: "to 必须指向目录。", field: "to" })
			}
			if (fromStats.isDirectory() && (fromPath === toPath || toPath.startsWith(`${fromPath}/`))) {
				return response.status(400).json({ error: "不能把目录移动到自身内部。", field: "to" })
			}
			const name = basename(fromPath)
			const destPath = toPath ? `${toPath}/${name}` : name
			const dest = resolveVirtual(destPath, projectId)
			const destPhysical = join(dest.physicalRoot, dest.relPath)
			if (existsSync(destPhysical)) {
				return response.status(409).json({ error: "目标路径已存在同名条目。", field: "to" })
			}
			if (from.physicalRoot === dest.physicalRoot) {
				mkdirSync(dirname(destPhysical), { recursive: true })
				renameSync(fromPhysical, destPhysical)
				renameIndexKeys(from.physicalRoot, from.relPath, dest.relPath)
			} else {
				// 跨 official/项目边界：物理 copy+delete；索引条目跨索引搬移（见函数注释）。
				copyTreeRecursive(fromPhysical, destPhysical)
				rmSync(fromPhysical, { recursive: true, force: true })
				migrateIndexEntries(from.physicalRoot, dest.physicalRoot, from.relPath, dest.relPath)
			}
			response.status(200).json({ entry: describePath(destPath, projectId) })
		},
	)

	// —— POST /resources/rename：单段改名（同目录）——————————————————————
	app.post(
		"/api/v1/projects/:projectId/resources/rename",
		requireProject,
		permit(authorize.write),
		jsonBody,
		(request, response) => {
			const body = isPlainObject(request.body) ? request.body : {}
			const virtualPath = requireBodyPath(request, response)
			if (virtualPath === null) return
			const name = body.name
			if (!isSafeName(name)) {
				return response
					.status(400)
					.json({ error: "name 必须是单段合法名称（不含斜杠与非法字符）。", field: "name" })
			}
			if (rejectIndexName(response, name)) return
			const projectId = request.params.projectId
			const { relPath, physicalRoot } = resolveVirtual(virtualPath, projectId)
			if (virtualPath === OFFICIAL_PREFIX) {
				return response.status(400).json({ error: "官方根目录不能改名。", field: "path" })
			}
			const physical = join(physicalRoot, relPath)
			if (!existsSync(physical)) {
				return response.status(404).json({ error: "源路径不存在。", field: "path" })
			}
			const segments = virtualPath.split("/")
			const newPath = [...segments.slice(0, -1), name].join("/")
			if (newPath === virtualPath) {
				return response.status(200).json({ entry: describePath(virtualPath, projectId) })
			}
			// 同目录改名：新物理路径从源根内相对路径推导（不重新解析虚拟前缀，
			// 避免 official/ 整根等无父目录路径被错误映射到另一个物理根）。
			const newRel = [...relPath.split("/").slice(0, -1), name].join("/")
			const newPhysical = join(physicalRoot, newRel)
			if (existsSync(newPhysical)) {
				return response.status(409).json({ error: "目标名称已存在。", field: "name" })
			}
			renameSync(physical, newPhysical)
			renameIndexKeys(physicalRoot, relPath, newRel)
			response.status(200).json({ entry: describePath(newPath, projectId) })
		},
	)

	// —— DELETE /resources/entry?path=：删除文件或目录（递归）————————————
	app.delete(
		"/api/v1/projects/:projectId/resources/entry",
		requireProject,
		permit(authorize.write),
		(request, response) => {
			const virtualPath = requireQueryPath(request, response)
			if (virtualPath === null) return
			if (rejectIndexName(response, basename(virtualPath))) return
			if (virtualPath === OFFICIAL_PREFIX) {
				return response
					.status(400)
					.json({ error: "官方根目录不能删除（可删除其中的内容）。", field: "path" })
			}
			const { relPath, physicalRoot } = resolveVirtual(virtualPath, request.params.projectId)
			const physical = join(physicalRoot, relPath)
			if (!existsSync(physical)) {
				return response.status(404).json({ error: "路径不存在。" })
			}
			rmSync(physical, { recursive: true, force: true })
			deleteIndexKeys(physicalRoot, relPath)
			response.status(200).json({ deleted: true })
		},
	)

	// —— PATCH /resources/meta：class / parentId / inGame 元数据 ————————————
	app.patch(
		"/api/v1/projects/:projectId/resources/meta",
		requireProject,
		permit(authorize.write),
		jsonBody,
		(request, response) => {
			const body = isPlainObject(request.body) ? request.body : {}
			const virtualPath = requireBodyPath(request, response)
			if (virtualPath === null) return
			const classValue = body.class
			const parentId = body.parentId
			const inGame = body.inGame
			const description = body.description
			if (
				classValue === undefined &&
				parentId === undefined &&
				inGame === undefined &&
				description === undefined
			) {
				return response.status(400).json({ error: "至少提供 class / parentId / inGame / description 之一。" })
			}
			if (
				classValue !== undefined &&
				(typeof classValue !== "string" || !RESOURCE_CLASS_BY_KEY.has(classValue))
			) {
				return response.status(400).json({ error: "class 必须是有效的资源类。", field: "class" })
			}
			if (parentId !== undefined && parentId !== null && typeof parentId !== "string") {
				return response.status(400).json({ error: "parentId 必须是文件 id 或 null。", field: "parentId" })
			}
			if (inGame !== undefined && !(inGame === true || inGame === false || inGame === null)) {
				return response
					.status(400)
					.json({ error: "inGame 必须是 true / false / null。", field: "inGame" })
			}
			if (
				description !== undefined &&
				description !== null &&
				(typeof description !== "string" || description.length > RESOURCE_DESCRIPTION_MAX)
			) {
				return response.status(400).json({
					error: `description 必须是不超过 ${RESOURCE_DESCRIPTION_MAX} 字符的字符串或 null。`,
					field: "description",
				})
			}
			const projectId = request.params.projectId
			const { official, relPath, physicalRoot } = resolveVirtual(virtualPath, projectId)
			const physical = join(physicalRoot, relPath)
			let stats
			try {
				stats = statSync(physical)
			} catch {
				return response.status(404).json({ error: "路径不存在。" })
			}
			if (!stats.isFile()) {
				return response.status(400).json({ error: "meta 仅支持文件。", field: "path" })
			}
			if (parentId != null && !fileIdExists(parentId, projectId)) {
				return response
					.status(400)
					.json({ error: "parentId 必须指向已存在的文件 id。", field: "parentId" })
			}
			const index = readIndex(physicalRoot)
			let entry = index.entries[relPath]
			if (!entry) {
				entry = { id: allocateId(index) }
				index.entries[relPath] = entry
			}
			// 省略规则：class 缺省不写；parentId=null 回到默认不写；inGame=null 跟随类默认不写；
			// description=null 或空白串视为清除，不写入索引。
			if (classValue !== undefined) entry.class = classValue
			if (parentId === null) delete entry.parentId
			else if (parentId !== undefined) entry.parentId = parentId
			if (inGame === null) delete entry.inGame
			else if (inGame !== undefined) entry.inGame = inGame
			if (description !== undefined) {
				const trimmed = typeof description === "string" ? description.trim() : ""
				if (trimmed === "") delete entry.description
				else entry.description = trimmed
			}
			writeIndex(physicalRoot, index)
			const node = fileNode(
				basename(virtualPath),
				virtualPath,
				official,
				physical,
				relPath,
				readIndex(physicalRoot),
			)
			response.status(200).json({ entry: node })
		},
	)
}
