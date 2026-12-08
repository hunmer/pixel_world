// media-library.test.mjs — 固定档案内置媒体目录（只读）的隔离测试：
// 目录/字节/过滤/未列路径、无清单与损坏清单、非固定档案、账号模式权限。
import assert from "node:assert/strict"
import { once } from "node:events"
import { createHash } from "node:crypto"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createApp } from "./app.mjs"
import { FIXED_PROJECT_ID } from "./seed-builtin.mjs"
import { decodePngToRgba, encodeRgbaPng } from "./thumbnails.mjs"

/** 纯色 RGBA 像素缓冲（配合 encodeRgbaPng 生成真 PNG）。 */
function solidRgba(width, height, [r, g, b, a]) {
	const rgba = Buffer.alloc(width * height * 4)
	for (let i = 0; i < width * height; i += 1) {
		rgba[i * 4] = r
		rgba[i * 4 + 1] = g
		rgba[i * 4 + 2] = b
		rgba[i * 4 + 3] = a
	}
	return rgba
}

function startServer(database, options = {}) {
	const app = createApp({ database, ...options })
	const server = app.listen(0, "127.0.0.1")
	return { server, started: once(server, "listening") }
}

async function stop(server) {
	await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
}

async function json(fetchImpl, url, init) {
	const response = await fetchImpl(url, init)
	return { status: response.status, json: await response.json() }
}

async function createFixedProject(base, init) {
	const { status } = await json(fetch, `${base}/api/v1/projects`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ id: FIXED_PROJECT_ID, name: "内置战棋内容" }),
		...init,
	})
	assert.equal(status, 201, "固定档案创建失败")
}

/** 造一个带 manifest 的临时内容根：4 条列入清单 + 1 个磁盘存在但未列出的文件。 */
async function writeContentRoot(root) {
	await mkdir(join(root, "characters", "story_cast"), { recursive: true })
	await mkdir(join(root, "audio", "bgm"), { recursive: true })
	await mkdir(join(root, "ui", "items"), { recursive: true })
	await mkdir(join(root, "bg"), { recursive: true })
	const heroPng = Buffer.from("HERO-PNG-BYTES")
	const themeMp3 = Buffer.from("THEME-MP3-BYTES")
	const itemPng = Buffer.from("ITEM-ICON-BYTES")
	const homePng = Buffer.from("HOME-BG-BYTES")
	await writeFile(join(root, "characters", "story_cast", "hero.png"), heroPng)
	await writeFile(join(root, "characters", "story_cast", "ghost.png"), Buffer.from("GHOST"))
	await writeFile(join(root, "audio", "bgm", "theme.mp3"), themeMp3)
	await writeFile(join(root, "ui", "items", "01.png"), itemPng)
	await writeFile(join(root, "bg", "home.png"), homePng)
	const entry = (path, bytes) => ({ path, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length })
	const manifest = {
		version: 1,
		files: [
			entry("characters/story_cast/hero.png", heroPng),
			entry("audio/bgm/theme.mp3", themeMp3),
			entry("ui/items/01.png", itemPng),
			entry("bg/home.png", homePng),
			// 指向目录的条目：目录里可见，但字节端点必须 404（isFile 检查）。
			entry("bg", Buffer.from("DIR-ENTRY")),
		],
	}
	await writeFile(join(root, "media_manifest.json"), JSON.stringify(manifest))
	return { heroPng, themeMp3 }
}

test("内置媒体目录：列出清单条目、按类目/关键词过滤、字节回读与 Range", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tactics-studio-media-"))
	const contentRoot = join(directory, "content")
	let server
	try {
		const { heroPng, themeMp3 } = await writeContentRoot(contentRoot)
		server = startServer(join(directory, "projects.json"), { seedContentRoot: contentRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		await createFixedProject(base)

		const media = `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media`
		const directory_ = await json(fetch, media)
		assert.equal(directory_.status, 200)
		// 未列入清单的 ghost.png 绝不出现在目录里。
		assert.equal(directory_.json.files.length, 5)
		assert.ok(!directory_.json.files.some((file) => file.path.includes("ghost")))
		const hero = directory_.json.files.find((file) => file.path === "characters/story_cast/hero.png")
		assert.ok(hero, "hero 图集应在媒体目录")
		assert.equal(hero.category, "characters")
		assert.equal(hero.group, "story_cast")
		assert.equal(hero.name, "hero.png")
		assert.equal(hero.mime, "image/png")
		assert.equal(hero.bytes, heroPng.length)
		const theme = directory_.json.files.find((file) => file.path === "audio/bgm/theme.mp3")
		assert.equal(theme.category, "audio")
		assert.equal(theme.group, "bgm")
		assert.equal(theme.mime, "audio/mpeg")
		const icon = directory_.json.files.find((file) => file.path === "ui/items/01.png")
		assert.equal(icon.category, "ui")
		assert.equal(icon.group, "items")
		const backdrop = directory_.json.files.find((file) => file.path === "bg/home.png")
		assert.equal(backdrop.category, "bg")
		assert.equal(backdrop.group, "")

		// 过滤：category 精确匹配；q 按 path 子串（大小写不敏感）。
		const audioOnly = await json(fetch, `${media}?category=audio`)
		assert.equal(audioOnly.json.files.length, 1)
		assert.equal(audioOnly.json.files[0].path, "audio/bgm/theme.mp3")
		const search = await json(fetch, `${media}?q=HERO`)
		assert.equal(search.json.files.length, 1)
		assert.equal(search.json.files[0].path, "characters/story_cast/hero.png")

		// 字节回读：编码路径精确匹配清单条目。
		const fileUrl = `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("characters/story_cast/hero.png")}`
		const response = await fetch(fileUrl)
		assert.equal(response.status, 200)
		assert.equal(response.headers.get("content-type"), "image/png")
		assert.equal(response.headers.get("etag"), `"${hero.sha256}"`)
		// 鉴权字节路由：共享缓存不得绕过权限（private），端侧缓存须带 ETag 重验证。
		assert.equal(response.headers.get("cache-control"), "private, no-cache")
		assert.deepEqual(Buffer.from(await response.arrayBuffer()), heroPng)

		// Range 单区间：音频拖动进度需要 206。
		const ranged = await fetch(fileUrl, { headers: { range: "bytes=0-3" } })
		assert.equal(ranged.status, 206)
		assert.equal(ranged.headers.get("content-range"), `bytes 0-3/${heroPng.length}`)
		assert.equal(Buffer.from(await ranged.arrayBuffer()).toString("utf8"), "HERO")

		// 未列入清单的路径（磁盘存在）与清单根本没有的路径一律 404。
		const ghost = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("characters/story_cast/ghost.png")}`)
		assert.equal(ghost.status, 404)
		const manifestItself = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("media_manifest.json")}`)
		assert.equal(manifestItself.status, 404)
		// 清单指向目录：statSync 不抛错但不是常规文件，必须按缺失处理。
		const dirEntry = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("bg")}`)
		assert.equal(dirEntry.status, 404)
		// 越界 Range → 416。
		const invalid = await fetch(fileUrl, { headers: { range: `bytes=${heroPng.length + 10}-` } })
		assert.equal(invalid.status, 416)

		// 音频 MIME 顺带验证。
		const themeResponse = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("audio/bgm/theme.mp3")}`)
		assert.equal(themeResponse.headers.get("content-type"), "audio/mpeg")
		assert.deepEqual(Buffer.from(await themeResponse.arrayBuffer()), themeMp3)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("内置媒体目录只挂固定档案；无清单的根返回空目录；损坏清单拒绝服务", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tactics-studio-media-edge-"))
	let server
	try {
		// 无 manifest 的内容根。
		const emptyRoot = join(directory, "empty-content")
		await mkdir(emptyRoot, { recursive: true })
		server = startServer(join(directory, "projects.json"), { seedContentRoot: emptyRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		await createFixedProject(base)

		const empty = await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media`)
		assert.equal(empty.status, 200)
		assert.deepEqual(empty.json.files, [])

		// 新建普通档案（非固定）→ 无媒体目录（404）。
		const created = await json(fetch, `${base}/api/v1/projects`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "普通档案" }),
		})
		assert.equal(created.status, 201)
		const otherProject = await json(fetch, `${base}/api/v1/projects/${created.json.project.id}/media`)
		assert.equal(otherProject.status, 404)
		const otherFile = await fetch(`${base}/api/v1/projects/${created.json.project.id}/media/file/${encodeURIComponent("bg/home.png")}`)
		assert.equal(otherFile.status, 404)

		// 档案不存在 / projectId 非 UUID。
		const missing = await json(fetch, `${base}/api/v1/projects/00000000-0000-4000-8000-000000000000/media`)
		assert.equal(missing.status, 404)
		const malformed = await json(fetch, `${base}/api/v1/projects/not-a-uuid/media`)
		assert.equal(malformed.status, 400)

		// 损坏 manifest：目录与字节端点都 503。
		await rm(emptyRoot, { force: true, recursive: true })
		await mkdir(emptyRoot, { recursive: true })
		await writeFile(join(emptyRoot, "media_manifest.json"), "{not-json")
		const broken = await json(fetch, `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media`)
		assert.equal(broken.status, 503)
		const brokenFile = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("bg/home.png")}`)
		assert.equal(brokenFile.status, 503)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("账号模式下内置媒体目录沿用项目读权限：匿名 401、非成员 403、作者 200", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tactics-studio-media-access-"))
	const contentRoot = join(directory, "content")
	let server
	try {
		const { heroPng } = await writeContentRoot(contentRoot)
		server = startServer(join(directory, "projects.json"), { seedContentRoot: contentRoot, access: "accounts" })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`

		const owner = await json(fetch, `${base}/api/v1/users`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "媒体作者" }),
		})
		assert.equal(owner.status, 201)
		const ownerAuth = { authorization: `Bearer ${owner.json.token}`, "content-type": "application/json" }
		await createFixedProject(base, { headers: ownerAuth })

		const media = `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media`
		const anonymous = await json(fetch, media)
		assert.equal(anonymous.status, 401)
		const anonymousFile = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("characters/story_cast/hero.png")}`)
		assert.equal(anonymousFile.status, 401)

		const outsider = await json(fetch, `${base}/api/v1/users`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "旁观者" }),
		})
		const outsiderMedia = await json(fetch, media, { headers: { authorization: `Bearer ${outsider.json.token}` } })
		assert.equal(outsiderMedia.status, 403)

		const ownerMedia = await json(fetch, media, { headers: { authorization: `Bearer ${owner.json.token}` } })
		assert.equal(ownerMedia.status, 200)
		assert.equal(ownerMedia.json.files.length, 5)
		const ownerFile = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("characters/story_cast/hero.png")}`, {
			headers: { authorization: `Bearer ${owner.json.token}` },
		})
		assert.equal(ownerFile.status, 200)
		assert.deepEqual(Buffer.from(await ownerFile.arrayBuffer()), heroPng)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

// ---- 缩略图端点 ---------------------------------------------------------------

test("内置媒体缩略图：真 PNG 生成 512 缩略图、坏字节回退原样、音频与未列路径 404", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tactics-studio-media-thumb-"))
	const contentRoot = join(directory, "content")
	let server
	try {
		const { heroPng } = await writeContentRoot(contentRoot)
		// 追加一张超阈值真 PNG（1024×768 纯色）。
		const big = encodeRgbaPng(1024, 768, solidRgba(1024, 768, [12, 200, 130, 255]))
		await writeFile(join(contentRoot, "bg", "wide.png"), big)
		const manifestPath = join(contentRoot, "media_manifest.json")
		const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
		const bigDigest = createHash("sha256").update(big).digest("hex")
		manifest.files.push({ path: "bg/wide.png", sha256: bigDigest, bytes: big.length })
		await writeFile(manifestPath, JSON.stringify(manifest))

		server = startServer(join(directory, "projects.json"), { seedContentRoot: contentRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		await createFixedProject(base)
		const thumb = (path) =>
			fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/thumbnail/${encodeURIComponent(path)}`)

		// 真 PNG：生成 512 缩略图（内容寻址缓存落在 assets/thumbs）。
		const generated = await thumb("bg/wide.png")
		assert.equal(generated.status, 200)
		assert.equal(generated.headers.get("content-type"), "image/png")
		assert.equal(generated.headers.get("etag"), `"t:${bigDigest}"`)
		assert.equal(generated.headers.get("cache-control"), "private, max-age=31536000, immutable")
		const decoded = decodePngToRgba(Buffer.from(await generated.arrayBuffer()))
		assert.equal(decoded.width, 512)
		assert.equal(decoded.height, 384)
		assert.equal(decoded.rgba[1], 200, "纯色缩略图应保持颜色")
		const cached = await readFile(
			join(directory, "assets", "thumbs", bigDigest.slice(0, 2), `${bigDigest}.png`),
		)
		assert.ok(cached.length > 0, "缩略图缓存文件应存在")

		// 坏 PNG 字节（hero.png 是占位字节）：解码失败回退原字节。
		const heroDigest = createHash("sha256").update(heroPng).digest("hex")
		const fallback = await thumb("characters/story_cast/hero.png")
		assert.equal(fallback.status, 200)
		assert.equal(fallback.headers.get("content-type"), "image/png")
		assert.equal(fallback.headers.get("etag"), `"${heroDigest}"`)
		assert.equal(fallback.headers.get("cache-control"), "private, no-cache")
		assert.deepEqual(Buffer.from(await fallback.arrayBuffer()), heroPng)

		// 音频没有缩略图；未列清单路径 404。
		const audio = await thumb("audio/bgm/theme.mp3")
		assert.equal(audio.status, 404)
		await audio.arrayBuffer()
		const ghost = await thumb("characters/story_cast/ghost.png")
		assert.equal(ghost.status, 404)
		await ghost.arrayBuffer()

		// 非固定档案没有媒体缩略图端点。
		const plain = await json(fetch, `${base}/api/v1/projects`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "普通档案" }),
		})
		const plainId = plain.json.project.id
		const notFixed = await fetch(`${base}/api/v1/projects/${plainId}/media/thumbnail/${encodeURIComponent("bg/wide.png")}`)
		assert.equal(notFixed.status, 404)
		await notFixed.arrayBuffer()
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})
