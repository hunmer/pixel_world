// media-library.test.mjs — 固定档案内置媒体目录（只读）的隔离测试：
// 目录/字节/过滤/未列路径、无清单与损坏清单、非固定档案、账号模式权限。
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { once } from "node:events"
import { createHash } from "node:crypto"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { createApp } from "./app.mjs"
import { collectReleaseDependencies } from "./releases.mjs"
import { upsertAsset } from "./assets.mjs"
import { FIXED_PROJECT_ID } from "./seed-builtin.mjs"
import { decodePngToRgba, encodeRgbaPng } from "./thumbnails.mjs"

/** 手写最小 WAV（1 秒 440Hz 正弦，16bit 单声道 8kHz）：给 ffmpeg 频谱生成当可解码输入。 */
function sineWavBytes() {
	const sampleRate = 8000
	const frames = sampleRate
	const dataSize = frames * 2
	const buffer = Buffer.alloc(44 + dataSize)
	buffer.write("RIFF", 0)
	buffer.writeUInt32LE(36 + dataSize, 4)
	buffer.write("WAVE", 8)
	buffer.write("fmt ", 12)
	buffer.writeUInt32LE(16, 16)
	buffer.writeUInt16LE(1, 20) // PCM
	buffer.writeUInt16LE(1, 22) // 单声道
	buffer.writeUInt32LE(sampleRate, 24)
	buffer.writeUInt32LE(sampleRate * 2, 28)
	buffer.writeUInt16LE(2, 32)
	buffer.writeUInt16LE(16, 34)
	buffer.write("data", 36)
	buffer.writeUInt32LE(dataSize, 40)
	for (let index = 0; index < frames; index += 1) {
		const sample = Math.round(Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 12000)
		buffer.writeInt16LE(sample, 44 + index * 2)
	}
	return buffer
}

/** 探测系统 ffmpeg（与服务端 ffmpegExecutable 同口径，仅测试判定用）。 */
function findFfmpeg() {
	const candidate = process.env.FFMPEG_PATH || "ffmpeg"
	const probe = spawnSync(candidate, ["-version"], { timeout: 5000, encoding: "utf8" })
	return probe.status === 0 ? candidate : null
}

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
	await mkdir(join(root, "scripts"), { recursive: true })
	await mkdir(join(root, "docs"), { recursive: true })
	const heroPng = Buffer.from("HERO-PNG-BYTES")
	const themeMp3 = Buffer.from("THEME-MP3-BYTES")
	const itemPng = Buffer.from("ITEM-ICON-BYTES")
	const homePng = Buffer.from("HOME-BG-BYTES")
	await writeFile(join(root, "characters", "story_cast", "hero.png"), heroPng)
	await writeFile(join(root, "characters", "story_cast", "ghost.png"), Buffer.from("GHOST"))
	await writeFile(join(root, "audio", "bgm", "theme.mp3"), themeMp3)
	await writeFile(join(root, "ui", "items", "01.png"), itemPng)
	await writeFile(join(root, "bg", "home.png"), homePng)
	const openingMd = Buffer.from("# 开场剧本\n\n第一章：边境营地。")
	const worldTxt = Buffer.from("世界设定：三块大陆，两国交战。")
	await writeFile(join(root, "scripts", "opening.md"), openingMd)
	await writeFile(join(root, "docs", "world.txt"), worldTxt)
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
			entry("scripts/opening.md", openingMd),
			entry("docs/world.txt", worldTxt),
		],
	}
	await writeFile(join(root, "media_manifest.json"), JSON.stringify(manifest))
	return { heroPng, themeMp3, openingMd, worldTxt }
}

test("BGM 素材复用固定档案音轨，支持元数据编辑和 Range，不进入战场图片依赖", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-bgm-"))
	const seedContentRoot = join(directory, "content")
	const assetsRoot = join(directory, "assets")
	const { themeMp3 } = await writeContentRoot(seedContentRoot)
	const { server, started } = startServer(join(directory, "projects.json"), { seedContentRoot, assetsRoot })
	t.after(async () => {
		await stop(server)
		await rm(directory, { recursive: true, force: true })
	})
	await started
	const base = `http://127.0.0.1:${server.address().port}`
	await createFixedProject(base)
	const projects = `${base}/api/v1/projects`
	const assets = `${projects}/${FIXED_PROJECT_ID}/assets`
	const url = `${assets}/theme`
	const descriptor = {
		kind: "bgm", id: "theme", name: "主题曲", image: "res://assets/audio/bgm/theme.mp3",
		sha256: createHash("sha256").update(themeMp3).digest("hex"), bytes: themeMp3.length, width: 0, height: 0,
	}
	const write = (path, body, method = "PUT") => json(fetch, path, {
		method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
	})
	assert.equal((await write(url, descriptor)).status, 201)
	const edited = { ...descriptor, name: "新主题曲", tags: ["标题"] }
	assert.equal((await write(url, edited)).status, 200)
	assert.deepEqual((await json(fetch, url)).json.asset, edited)
	assert.deepEqual((await json(fetch, `${assets}?kind=bgm`)).json.library.assets, [edited])
	assert.equal((await json(fetch, `${assets}?kind=plant`)).json.total, 0)
	for (const patch of [{ width: 1, height: 1 }, { render: {} }, { image: "res://assets/audio/sfx/theme.mp3" },
		{ bytes: 1 }, { sha256: "0".repeat(64) }, { sha256: "" }]) {
		assert.equal((await write(url, { ...descriptor, ...patch })).status, 400)
	}
	assert.equal((await write(url, { ...descriptor, kind: "plant" })).status, 409)
	assert.equal((await write(`${assets}/generations`, { kind: "bgm", prompt: "test" }, "POST")).status, 400)
	for (const type of ["image/png", "text/plain", "audio/mpeg"]) {
		assert.equal((await fetch(`${url}/blob`, { method: "POST", headers: { "content-type": type }, body: themeMp3 })).status, 415)
	}
	assert.equal((await fetch(`${url}/thumbnail`)).status, 404)
	const audio = await fetch(`${url}/blob`)
	assert.equal(audio.headers.get("content-type"), "audio/mpeg")
	assert.equal(audio.headers.get("etag"), `"${edited.sha256}"`)
	assert.deepEqual(Buffer.from(await audio.arrayBuffer()), themeMp3)
	const part = await fetch(`${url}/blob`, { headers: { range: "bytes=1-4" } })
	assert.equal(part.status, 206)
	assert.deepEqual(Buffer.from(await part.arrayBuffer()), themeMp3.subarray(1, 5))
	const validate = async (document) => (await write(`${assets}/validate-references`, { document }, "POST")).json.ok
	const dependencies = (document) => collectReleaseDependencies(assetsRoot, FIXED_PROJECT_ID, [document])
	assert.equal(await validate({ bgm: "theme" }), true)
	assert.equal(dependencies({ bgm: "theme" }).assets.size, 0)
	for (const document of [{ props: [{ asset_id: "theme" }] }, { user_assets: { theme: edited } }]) {
		assert.equal(await validate(document), false)
		assert.match(dependencies(document).error, /BGM/)
	}
	const other = (await write(projects, { name: "其他档案" }, "POST")).json.project.id
	const otherUrl = `${projects}/${other}/assets/theme`
	assert.equal((await write(otherUrl, edited)).status, 400)
	upsertAsset(assetsRoot, other, edited)
	assert.equal((await fetch(`${otherUrl}/blob`)).status, 404)
	await writeFile(join(seedContentRoot, "media_manifest.json"), JSON.stringify({ files: [] }))
	assert.equal((await fetch(`${url}/blob`)).status, 404)
})

test("内置媒体目录：列出清单条目、按类目/关键词过滤、字节回读与 Range", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-media-"))
	const contentRoot = join(directory, "content")
	let server
	try {
		const { heroPng, themeMp3, openingMd } = await writeContentRoot(contentRoot)
		server = startServer(join(directory, "projects.json"), { seedContentRoot: contentRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		await createFixedProject(base)

		const media = `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media`
		const directory_ = await json(fetch, media)
		assert.equal(directory_.status, 200)
		// 未列入清单的 ghost.png 绝不出现在目录里（5 条老条目 + 2 条文本）。7 = 4 文件 + 1 目录条目 + 2 文本。
		assert.equal(directory_.json.files.length, 7)
		assert.ok(!directory_.json.files.some((file) => file.path.includes("ghost")))
		const hero = directory_.json.files.find((file) => file.path === "characters/story_cast/hero.png")
		assert.ok(hero, "hero 图集应在媒体目录")
		assert.equal(hero.category, "characters")
		assert.equal(hero.group, "story_cast")
		assert.equal(hero.name, "hero.png")
		assert.equal(hero.mime, "image/png")
		assert.equal(hero.bytes, heroPng.length)
		const theme = directory_.json.files.find((file) => file.path === "audio/bgm/theme.mp3")
		assert.equal(theme.category, "audio-bgm")
		assert.equal(theme.group, "")
		assert.equal(theme.mime, "audio/mpeg")
		const icon = directory_.json.files.find((file) => file.path === "ui/items/01.png")
		assert.equal(icon.category, "ui")
		assert.equal(icon.group, "items")
		const backdrop = directory_.json.files.find((file) => file.path === "bg/home.png")
		assert.equal(backdrop.category, "bg")
		assert.equal(backdrop.group, "")
		// 文本条目：kind=text、分类按顶层目录（scripts/docs）、MIME 白名单映射。
		const script = directory_.json.files.find((file) => file.path === "scripts/opening.md")
		assert.equal(script.category, "scripts")
		assert.equal(script.group, "")
		assert.equal(script.mime, "text/markdown")
		const doc = directory_.json.files.find((file) => file.path === "docs/world.txt")
		assert.equal(doc.category, "docs")
		assert.equal(doc.mime, "text/plain")

		// 过滤：category 精确匹配（bgm 已拆分为 audio-bgm）；q 按 path 子串（大小写不敏感）。
		const audioOnly = await json(fetch, `${media}?category=audio-bgm`)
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
		// 文本字节回读：MIME 与 UTF-8 内容。
		const scriptResponse = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("scripts/opening.md")}`)
		assert.equal(scriptResponse.headers.get("content-type"), "text/markdown")
		assert.deepEqual(Buffer.from(await scriptResponse.arrayBuffer()), openingMd)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("内置媒体目录只挂固定档案；无清单的根返回空目录；损坏清单拒绝服务", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-media-edge-"))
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
	const directory = await mkdtemp(join(tmpdir(), "game-archive-media-access-"))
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
		assert.equal(ownerMedia.json.files.length, 7)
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

test("内置媒体分类：音频拆分 BGM/特效音/角色语音/环境音；视频 mime 与缩略图 404", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-media-categories-"))
	const contentRoot = join(directory, "content")
	let server
	try {
		// 覆盖拆分映射的全部形态：已知子目录（含更深层分组）、未知子目录、audio 根直接文件、视频。
		const files = [
			["audio/bgm/theme.mp3", "BGM-3"],
			["audio/sfx/combat/hit.wav", "SFX-HIT"],
			["audio/sfx/boom.wav", "SFX-BOOM"],
			["audio/voice/cut/narrator_01.ogg", "VOICE-CUT"],
			["audio/voice/narrator_02.ogg", "VOICE-2"],
			["audio/ambience/forest.mp3", "AMBIENCE-1"],
			["audio/legacy/click.mp3", "LEGACY-CLICK"],
			["audio/ding.wav", "AUDIO-ROOT"],
			["video/intro.mp4", "VIDEO-INTRO"],
			["video/loop.webm", "VIDEO-LOOP"],
		]
		const manifest = { version: 1, files: [] }
		for (const [path, content] of files) {
			const bytes = Buffer.from(content)
			await mkdir(join(contentRoot, dirname(path)), { recursive: true })
			await writeFile(join(contentRoot, path), bytes)
			manifest.files.push({ path, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length })
		}
		await writeFile(join(contentRoot, "media_manifest.json"), JSON.stringify(manifest))
		server = startServer(join(directory, "projects.json"), { seedContentRoot: contentRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		await createFixedProject(base)
		const media = `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media`
		const listing = await json(fetch, media)
		assert.equal(listing.status, 200)
		assert.equal(listing.json.files.length, files.length)
		const byPath = new Map(listing.json.files.map((file) => [file.path, file]))

		// 音频拆分：bgm/sfx/voice/ambience 各自成类，更深层目录作为分组。
		assert.equal(byPath.get("audio/bgm/theme.mp3").category, "audio-bgm")
		assert.equal(byPath.get("audio/bgm/theme.mp3").group, "")
		assert.equal(byPath.get("audio/sfx/combat/hit.wav").category, "audio-sfx")
		assert.equal(byPath.get("audio/sfx/combat/hit.wav").group, "combat")
		assert.equal(byPath.get("audio/sfx/boom.wav").category, "audio-sfx")
		assert.equal(byPath.get("audio/sfx/boom.wav").group, "")
		assert.equal(byPath.get("audio/voice/cut/narrator_01.ogg").category, "audio-voice")
		assert.equal(byPath.get("audio/voice/cut/narrator_01.ogg").group, "cut")
		assert.equal(byPath.get("audio/voice/narrator_02.ogg").category, "audio-voice")
		assert.equal(byPath.get("audio/voice/narrator_02.ogg").group, "")
		assert.equal(byPath.get("audio/ambience/forest.mp3").category, "audio-ambience")
		assert.equal(byPath.get("audio/ambience/forest.mp3").group, "")

		// 未知子目录与 audio 根直接文件兜底回 audio 分类（次级目录仍作分组）。
		assert.equal(byPath.get("audio/legacy/click.mp3").category, "audio")
		assert.equal(byPath.get("audio/legacy/click.mp3").group, "legacy")
		assert.equal(byPath.get("audio/ding.wav").category, "audio")
		assert.equal(byPath.get("audio/ding.wav").group, "")

		// 视频：video 顶级目录自成分类，mime 走 video/*。
		assert.equal(byPath.get("video/intro.mp4").category, "video")
		assert.equal(byPath.get("video/intro.mp4").mime, "video/mp4")
		assert.equal(byPath.get("video/loop.webm").mime, "video/webm")

		// 分类标签表包含全部音频子分类与视频。
		assert.equal(listing.json.categories["audio-bgm"], "BGM")
		assert.equal(listing.json.categories["audio-sfx"], "特效音")
		assert.equal(listing.json.categories["audio-voice"], "角色语音")
		assert.equal(listing.json.categories["audio-ambience"], "环境音")
		assert.equal(listing.json.categories.video, "视频")

		// 过滤：按拆分后的分类精确匹配。
		const sfxOnly = await json(fetch, `${media}?category=audio-sfx`)
		assert.equal(sfxOnly.json.files.length, 2)
		assert.ok(sfxOnly.json.files.every((file) => file.category === "audio-sfx"))

		// 视频字节端点 content-type 与缩略图 404（非图片没有缩略图）。
		const videoResponse = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/file/${encodeURIComponent("video/intro.mp4")}`)
		assert.equal(videoResponse.headers.get("content-type"), "video/mp4")
		const videoThumb = await fetch(`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/thumbnail/${encodeURIComponent("video/intro.mp4")}`)
		assert.equal(videoThumb.status, 404)
		await videoThumb.arrayBuffer()
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("内置媒体缩略图：真 PNG 生成 512 缩略图、坏字节回退原样、音频与未列路径 404", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-media-thumb-"))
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

		// 音频走频谱缩略图分支：theme.mp3 是占位字节，ffmpeg 解码失败 → 404（前端回退图标）。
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

test("内置媒体音频波形数据：无 ffmpeg 404；有 ffmpeg 提取峰值 JSON 并内容寻址缓存", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-media-waveform-"))
	const contentRoot = join(directory, "content")
	const originalFfmpegPath = process.env.FFMPEG_PATH
	let server
	try {
		await writeContentRoot(contentRoot)
		// 追加一个可解码的真 WAV（手写正弦，不依赖外部素材）。
		const wav = sineWavBytes()
		await mkdir(join(contentRoot, "audio", "sfx"), { recursive: true })
		await writeFile(join(contentRoot, "audio", "sfx", "beep.wav"), wav)
		const manifestPath = join(contentRoot, "media_manifest.json")
		const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
		const digest = createHash("sha256").update(wav).digest("hex")
		manifest.files.push({ path: "audio/sfx/beep.wav", sha256: digest, bytes: wav.length })
		await writeFile(manifestPath, JSON.stringify(manifest))

		server = startServer(join(directory, "projects.json"), { seedContentRoot: contentRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		await createFixedProject(base)
		const waveformUrl = `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/waveform/${encodeURIComponent("audio/sfx/beep.wav")}`
		const thumbnailUrl = `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/thumbnail/${encodeURIComponent("audio/sfx/beep.wav")}`

		// 缩略图端点对音频固定 404（波形走独立端点）。
		const audioThumb = await fetch(thumbnailUrl)
		assert.equal(audioThumb.status, 404)
		await audioThumb.arrayBuffer()

		// 无 ffmpeg（FFMPEG_PATH 指向不存在路径）：404，前端回退音频图标。
		process.env.FFMPEG_PATH = join(directory, "no-such-ffmpeg")
		const missing = await fetch(waveformUrl)
		assert.equal(missing.status, 404)
		await missing.arrayBuffer()

		// 有系统 ffmpeg：峰值 JSON 200 + 缓存落盘 + 二次请求命中缓存。
		if (originalFfmpegPath === undefined) {
			delete process.env.FFMPEG_PATH
		} else {
			process.env.FFMPEG_PATH = originalFfmpegPath
		}
		if (!findFfmpeg()) {
			t.skip("系统无 ffmpeg，跳过波形提取断言")
			return
		}
		const first = await fetch(waveformUrl)
		assert.equal(first.status, 200)
		assert.equal(first.headers.get("content-type"), "application/json; charset=utf-8")
		assert.equal(first.headers.get("etag"), `"w:${digest}"`)
		assert.equal(first.headers.get("cache-control"), "private, max-age=31536000, immutable")
		const data = await first.json()
		assert.equal(data.version, 1)
		assert.equal(data.durationMs, 1000, "1 秒 8kHz WAV 应推算出 1000ms")
		assert.ok(Array.isArray(data.peaks) && data.peaks.length === 256, "峰值应有 256 桶")
		assert.ok(data.peaks.every((peak) => peak >= 0 && peak <= 1), "峰值应在 0..1")
		assert.ok(data.peaks.some((peak) => peak > 0.1), "正弦音应有实际能量")
		const cachePath = join(directory, "assets", "waveforms", digest.slice(0, 2), `wave-${digest}.json`)
		assert.ok((await readFile(cachePath, "utf8")).length > 0, "波形缓存文件应存在")
		const second = await fetch(waveformUrl)
		assert.equal(second.status, 200)
		await second.arrayBuffer()

		// 非音频路径请求波形 → 404。
		const imageWaveform = await fetch(
			`${base}/api/v1/projects/${FIXED_PROJECT_ID}/media/waveform/${encodeURIComponent("characters/story_cast/hero.png")}`,
		)
		assert.equal(imageWaveform.status, 404)
		await imageWaveform.arrayBuffer()
	} finally {
		if (originalFfmpegPath === undefined) {
			delete process.env.FFMPEG_PATH
		} else {
			process.env.FFMPEG_PATH = originalFfmpegPath
		}
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("内置媒体目录渐进式加载：kind 过滤、全清单计数、分页与非法参数 400", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-media-"))
	const contentRoot = join(directory, "content")
	let server
	try {
		await writeContentRoot(contentRoot)
		server = startServer(join(directory, "projects.json"), { seedContentRoot: contentRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		await createFixedProject(base)
		const media = `${base}/api/v1/projects/${FIXED_PROJECT_ID}/media`

		// 全量（旧调用方兼容）：files 7 条（含 2 条文本）+ limit=null + hasMore=false。
		const full = await json(fetch, media)
		assert.equal(full.status, 200)
		assert.equal(full.json.files.length, 7)
		assert.equal(full.json.total, 7)
		assert.equal(full.json.limit, null)
		assert.equal(full.json.hasMore, false)
		// kindCounts 对整个清单计数：5 个可分类媒体 + 2 个文本 + 1 个八进制流目录条目（不计入任何 kind）。
		assert.deepEqual(full.json.kindCounts, { all: 7, image: 3, audio: 1, video: 0, text: 2 })

		// kind=image：只列图片（3 条），kindCounts 不受过滤影响。
		const images = await json(fetch, `${media}?kind=image`)
		assert.equal(images.status, 200)
		assert.deepEqual(
			images.json.files.map((file) => file.path),
			["characters/story_cast/hero.png", "ui/items/01.png", "bg/home.png"],
		)
		assert.equal(images.json.total, 3)
		assert.deepEqual(images.json.kindCounts, { all: 7, image: 3, audio: 1, video: 0, text: 2 })
		// categoryCounts 是当前 kind 的全量分类计数（chips 完整计数），不受 category/q 影响。
		assert.deepEqual(images.json.categoryCounts, [
			{ category: "characters", count: 1 },
			{ category: "ui", count: 1 },
			{ category: "bg", count: 1 },
		])

		// kind + category + 分页叠加：ui 分类只有 1 条，翻到第 1 条。
		const uiPage = await json(fetch, `${media}?kind=image&category=ui&limit=1&offset=0`)
		assert.deepEqual(uiPage.json.files.map((file) => file.path), ["ui/items/01.png"])
		assert.equal(uiPage.json.total, 1)
		assert.equal(uiPage.json.limit, 1)
		assert.equal(uiPage.json.hasMore, false)
		// 计数不受 category 过滤影响（chips 仍显示 kind 下的全量分类计数）。
		assert.equal(uiPage.json.categoryCounts.length, 3)

		// kind=audio：categoryCounts 只剩 audio-bgm。
		const audios = await json(fetch, `${media}?kind=audio`)
		assert.deepEqual(audios.json.files.map((file) => file.path), ["audio/bgm/theme.mp3"])
		assert.deepEqual(audios.json.categoryCounts, [{ category: "audio-bgm", count: 1 }])

		// kind=text：只列文本（2 条），categoryCounts 为 scripts/docs。
		const texts = await json(fetch, `${media}?kind=text`)
		assert.deepEqual(texts.json.files.map((file) => file.path), ["scripts/opening.md", "docs/world.txt"])
		assert.equal(texts.json.total, 2)
		assert.deepEqual(texts.json.categoryCounts, [
			{ category: "scripts", count: 1 },
			{ category: "docs", count: 1 },
		])
		// categories 映射含文本分类标签。
		assert.equal(texts.json.categories.scripts, "剧本")
		assert.equal(texts.json.categories.docs, "设定文档")

		// 分页：limit=2 首页 + 续页 + 尾页（hasMore 逐页收敛）。
		const page1 = await json(fetch, `${media}?limit=2&offset=0`)
		assert.deepEqual(
			page1.json.files.map((file) => file.path),
			["characters/story_cast/hero.png", "audio/bgm/theme.mp3"],
		)
		assert.equal(page1.json.total, 7)
		assert.equal(page1.json.hasMore, true)
		const page2 = await json(fetch, `${media}?limit=2&offset=2`)
		assert.deepEqual(
			page2.json.files.map((file) => file.path),
			["ui/items/01.png", "bg/home.png"],
		)
		assert.equal(page2.json.hasMore, true)
		const page3 = await json(fetch, `${media}?limit=2&offset=4`)
		assert.equal(page3.json.files.length, 2)
		assert.equal(page3.json.hasMore, true)
		const page4 = await json(fetch, `${media}?limit=2&offset=6`)
		assert.equal(page4.json.files.length, 1)
		assert.equal(page4.json.hasMore, false)

		// q 与 kind 叠加：kind=image&q=hero → 1 条，计数仍全量。
		const searched = await json(fetch, `${media}?kind=image&q=hero`)
		assert.deepEqual(searched.json.files.map((file) => file.path), ["characters/story_cast/hero.png"])
		assert.equal(searched.json.total, 1)
		assert.deepEqual(searched.json.kindCounts, { all: 7, image: 3, audio: 1, video: 0, text: 2 })

		// 非法分页 → 400 {error, path}。
		for (const [query, path, pattern] of [
			["limit=0", "limit", /1\.\.1000/],
			["offset=-1", "offset", /整数/],
			["limit=1&limit=2", "limit", /只能出现一次/],
		]) {
			const bad = await json(fetch, `${media}?${query}`)
			assert.equal(bad.status, 400, query)
			assert.equal(bad.json.path, path, query)
			assert.match(bad.json.error, pattern, query)
		}
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})
