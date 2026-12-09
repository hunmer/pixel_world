// resource-tree.test.mjs — 统一资源树 API 的隔离测试：
// official 子树/文件夹/上传替换/文本保存/重命名/移动（含跨根）/删除/meta/索引 key 同步。
// 全部用临时目录做项目资源根与官方根（seedContentRoot 注入），绝不动真实 seed/content。
import assert from "node:assert/strict"
import { once } from "node:events"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { test } from "node:test"
import { createApp } from "./app.mjs"
import { INDEX_NAME, RESOURCE_CLASSES } from "./resource-tree.mjs"

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex")

/** 本机是否装有可用 ffprobe（音视频整库路径的场景开关）。 */
function ffprobeInstalled() {
	try {
		return spawnSync("ffprobe", ["-version"], { timeout: 5000 }).status === 0
	} catch {
		return false
	}
}

function startServer(database, options = {}) {
	const app = createApp({ database, ...options })
	const server = app.listen(0, "127.0.0.1")
	return { server, started: once(server, "listening") }
}

async function stop(server) {
	await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
}

async function jsonBody(fetchImpl, url, init) {
	const response = await fetchImpl(url, init)
	return { status: response.status, json: await response.json() }
}

async function createProject(base, name = "资源树档案") {
	const { status, json } = await jsonBody(fetch, `${base}/api/v1/projects`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name }),
	})
	assert.equal(status, 201, `档案创建失败：${JSON.stringify(json)}`)
	return json.project.id
}

const resourcesUrl = (base, projectId) => `${base}/api/v1/projects/${projectId}/resources`

async function getTree(base, projectId) {
	const { status, json } = await jsonBody(fetch, `${resourcesUrl(base, projectId)}/tree`)
	assert.equal(status, 200, `树读取失败：${JSON.stringify(json)}`)
	return json
}

// 深度优先在树里按 path 找节点。
function findNode(node, path) {
	if (node.path === path) return node
	for (const child of node.children ?? []) {
		const found = findNode(child, path)
		if (found) return found
	}
	return null
}

async function uploadFile(base, projectId, path, bytes, contentType) {
	const headers = contentType === undefined ? {} : { "content-type": contentType }
	return jsonBody(
		fetch,
		`${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent(path)}`,
		{ method: "POST", headers, body: bytes },
	)
}

async function putText(base, projectId, path, content) {
	return jsonBody(fetch, `${resourcesUrl(base, projectId)}/text`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ path, content }),
	})
}

async function postJson(base, projectId, endpoint, body, method = "POST") {
	return jsonBody(fetch, `${resourcesUrl(base, projectId)}/${endpoint}`, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	})
}

async function deleteEntry(base, projectId, path) {
	const response = await fetch(`${resourcesUrl(base, projectId)}/entry?path=${encodeURIComponent(path)}`, {
		method: "DELETE",
	})
	return { status: response.status, json: await response.json() }
}

/** 临时官方根：2 个子目录文件 + 1 个根级文件，均无索引（惰性登记路径）。 */
async function writeOfficialRoot(root) {
	await mkdir(join(root, "avatars"), { recursive: true })
	await mkdir(join(root, "voice"), { recursive: true })
	await mkdir(join(root, "notes"), { recursive: true })
	await writeFile(join(root, "avatars", "hero.png"), Buffer.from("OFFICIAL-HERO-PNG"))
	await writeFile(join(root, "voice", "line01.mp3"), Buffer.from("OFFICIAL-VOICE-MP3"))
	await writeFile(join(root, "notes", "readme.md"), Buffer.from("# 官方说明"))
	await writeFile(join(root, "rootfile.bin"), Buffer.from("BINARY-BYTES"))
}

/** 最小 PNG 头（签名 + IHDR）：probeImage 只读固定偏移，CRC 无需正确。 */
function pngBytes(width, height) {
	const buffer = Buffer.alloc(33)
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
	buffer.writeUInt32BE(13, 8)
	buffer.write("IHDR", 12, "ascii")
	buffer.writeUInt32BE(width, 16)
	buffer.writeUInt32BE(height, 20)
	return buffer
}

test("波形：官方音频和项目音频复用内容缓存，其他项目和非音频无法读取", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-waveforms-"))
	t.after(() => rm(directory, { recursive: true, force: true }))
	const officialRoot = join(directory, "official-content")
	const assetsRoot = join(directory, "assets")
	await writeOfficialRoot(officialRoot)
	const bytes = Buffer.from("OFFICIAL-VOICE-MP3")
	const hash = sha256(bytes)
	const cacheFolder = join(assetsRoot, "waveforms", hash.slice(0, 2))
	const waveform = { version: 1, peaks: [0.25, 0.5, 1], durationMs: 1000 }
	await mkdir(cacheFolder, { recursive: true })
	await writeFile(join(cacheFolder, `wave-${hash}.json`), JSON.stringify(waveform))
	const { server, started } = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot, assetsRoot })
	try {
		await started
		const base = `http://127.0.0.1:${server.address().port}`
		const project = await createProject(base)
		const other = await createProject(base, "另一个档案")
		const read = (id, path) => jsonBody(fetch, `${resourcesUrl(base, id)}/waveform?path=${encodeURIComponent(path)}`)
		assert.equal((await uploadFile(base, project, "语音.mp3", bytes, "audio/mpeg")).status, 201)
		assert.deepEqual(await read(project, "official/voice/line01.mp3"), { status: 200, json: waveform })
		assert.deepEqual(await read(project, "语音.mp3"), { status: 200, json: waveform })
		assert.equal((await read(other, "语音.mp3")).status, 404)
		assert.equal((await read(project, "official/avatars/hero.png")).status, 404)
	} finally {
		await stop(server)
	}
})

test("树：初始含 official 子树；类目录/排序/推断；索引文件不可见；项目空间隔离；惰性 id 稳定", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-"))
	const officialRoot = join(directory, "official-content")
	await writeOfficialRoot(officialRoot)
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)
		const otherProjectId = await createProject(base, "另一个档案")

		const first = await getTree(base, projectId)
		assert.equal(first.version, 1)
		assert.deepEqual(first.classes, RESOURCE_CLASSES)
		assert.deepEqual(
			{ name: first.tree.name, path: first.tree.path, type: first.tree.type, official: first.tree.official },
			{ name: "", path: "", type: "dir", official: false },
		)

		const official = findNode(first.tree, "official")
		assert.ok(official, "official 子树应存在")
		assert.deepEqual(
			{ name: official.name, path: official.path, type: official.type, official: official.official },
			{ name: "official", path: "official", type: "dir", official: true },
		)
		// 排序：目录在文件前，各自按名称 localeCompare；索引文件绝不出现。
		assert.deepEqual(
			official.children.map((child) => `${child.type}:${child.name}`),
			["dir:avatars", "dir:notes", "dir:voice", "file:rootfile.bin"],
		)
		assert.ok(!official.children.some((child) => child.name === INDEX_NAME))

		const hero = findNode(first.tree, "official/avatars/hero.png")
		assert.ok(hero, "官方 hero 应在树中")
		assert.equal(hero.official, true)
		assert.match(hero.id, /^res_\d+$/)
		assert.equal(hero.class, "image")
		assert.equal(hero.label, "图片")
		assert.equal(hero.mime, "image/png")
		assert.equal(hero.bytes, Buffer.byteLength("OFFICIAL-HERO-PNG"))
		assert.equal(hero.sha256, sha256(Buffer.from("OFFICIAL-HERO-PNG")))
		assert.equal(hero.inGame, null)
		assert.equal(hero.effectiveInGame, true)
		assert.equal(hero.parentId, null)
		assert.equal(typeof hero.updatedAt, "string")

		const readme = findNode(first.tree, "official/notes/readme.md")
		assert.equal(readme.class, "doc")
		assert.equal(readme.label, "设定文档")
		assert.equal(readme.mime, "text/markdown")
		assert.equal(readme.effectiveInGame, false)

		const bin = findNode(first.tree, "official/rootfile.bin")
		assert.equal(bin.class, "other")
		assert.equal(bin.label, "其他")
		assert.equal(bin.mime, "application/octet-stream")

		// 惰性登记：第二次读树 id 与第一次一致（官方预置拿到稳定 id）。
		const second = await getTree(base, projectId)
		assert.equal(findNode(second.tree, "official/avatars/hero.png").id, hero.id)

		// 项目空间隔离：A 上传后 B 的树看不到（official 子树两档案共享同一份）。
		const upload = await uploadFile(base, projectId, "private/hero.png", Buffer.from("MINE"), "image/png")
		assert.equal(upload.status, 201)
		const otherTree = await getTree(base, otherProjectId)
		assert.ok(!findNode(otherTree.tree, "private/hero.png"), "项目 B 不应看到项目 A 的资源")
		assert.ok(findNode(otherTree.tree, "official/avatars/hero.png"), "official 仍共享")
		const ownTree = await getTree(base, projectId)
		assert.ok(findNode(ownTree.tree, "private/hero.png"), "项目 A 自己可见")
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("文件夹：创建/含中间目录/重复 409/非法路径 400/official 下创建", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-folder-"))
	const officialRoot = join(directory, "official-content")
	await mkdir(officialRoot, { recursive: true })
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		const created = await postJson(base, projectId, "folder", { path: "素材库" })
		assert.equal(created.status, 201)
		assert.deepEqual(
			{
				name: created.json.entry.name,
				path: created.json.entry.path,
				type: created.json.entry.type,
				official: created.json.entry.official,
				children: created.json.entry.children,
			},
			{ name: "素材库", path: "素材库", type: "dir", official: false, children: [] },
		)

		const duplicate = await postJson(base, projectId, "folder", { path: "素材库" })
		assert.equal(duplicate.status, 409)

		const nested = await postJson(base, projectId, "folder", { path: "外层/内层" })
		assert.equal(nested.status, 201)
		assert.equal(nested.json.entry.path, "外层/内层")

		for (const path of ["", "a//b", "../x", "/abs", "a/../b.png", "a\\b"]) {
			const invalid = await postJson(base, projectId, "folder", { path })
			assert.equal(invalid.status, 400, `path=${JSON.stringify(path)} 应 400`)
		}

		// official 命名空间：目录同样直接落盘官方根。
		const officialDir = await postJson(base, projectId, "folder", { path: "official/custom" })
		assert.equal(officialDir.status, 201)
		assert.equal(officialDir.json.entry.official, true)
		const tree = await getTree(base, projectId)
		assert.ok(findNode(tree.tree, "official/custom"), "official/custom 应出现在树中")
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("文件上传：新建 201/替换 200（id 不变 sha256 变）/字节回读与 ETag/Range/缺 Content-Type 400", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-upload-"))
	const officialRoot = join(directory, "official-content")
	await mkdir(officialRoot, { recursive: true })
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		const firstBytes = Buffer.from("PNG-BYTES-V1")
		const created = await uploadFile(base, projectId, "art/hero.png", firstBytes, "image/png")
		assert.equal(created.status, 201)
		const entry = created.json.entry
		assert.match(entry.id, /^res_\d+$/)
		assert.equal(entry.class, "image")
		assert.equal(entry.mime, "image/png")
		assert.equal(entry.sha256, sha256(firstBytes))
		assert.equal(entry.bytes, firstBytes.length)
		assert.equal(entry.official, false)

		const secondBytes = Buffer.from("PNG-BYTES-V2-LONGER")
		const replaced = await uploadFile(base, projectId, "art/hero.png", secondBytes, "image/png")
		assert.equal(replaced.status, 200)
		assert.equal(replaced.json.entry.id, entry.id, "替换必须保持 id 不变")
		assert.equal(replaced.json.entry.sha256, sha256(secondBytes))
		assert.equal(replaced.json.entry.bytes, secondBytes.length)

		const fileUrl = `${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("art/hero.png")}`
		const response = await fetch(fileUrl)
		assert.equal(response.status, 200)
		assert.equal(response.headers.get("content-type"), "image/png")
		assert.equal(response.headers.get("etag"), `"${sha256(secondBytes)}"`)
		assert.deepEqual(Buffer.from(await response.arrayBuffer()), secondBytes)

		const ranged = await fetch(fileUrl, { headers: { range: "bytes=0-3" } })
		assert.equal(ranged.status, 206)
		assert.equal(ranged.headers.get("content-range"), `bytes 0-3/${secondBytes.length}`)
		assert.equal(Buffer.from(await ranged.arrayBuffer()).toString("utf8"), "PNG-")

		const missing = await fetch(`${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("art/ghost.png")}`)
		assert.equal(missing.status, 404)

		const noType = await uploadFile(base, projectId, "art/none.bin", Buffer.from("X"))
		assert.equal(noType.status, 400)

		const badPath = await uploadFile(base, projectId, "art/../hero.png", Buffer.from("X"), "image/png")
		assert.equal(badPath.status, 400)

		// 目标路径已是目录 → 409。
		await postJson(base, projectId, "folder", { path: "dir" })
		const ontoDir = await uploadFile(base, projectId, "dir", Buffer.from("X"), "image/png")
		assert.equal(ontoDir.status, 409)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("文本保存：PUT 保存与读回/覆盖/二进制扩展名 400/非字符串 400/json 也是文本", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-text-"))
	const officialRoot = join(directory, "official-content")
	await mkdir(officialRoot, { recursive: true })
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		const content = "# 世界设定\n\n第一章：边境营地。"
		const created = await putText(base, projectId, "docs/world.md", content)
		assert.equal(created.status, 201)
		assert.equal(created.json.entry.mime, "text/markdown")
		assert.equal(created.json.entry.class, "doc")
		assert.equal(created.json.entry.label, "设定文档")
		assert.equal(created.json.entry.effectiveInGame, false)
		assert.equal(created.json.entry.inGame, null)

		const response = await fetch(`${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("docs/world.md")}`)
		assert.equal(response.status, 200)
		assert.equal(response.headers.get("content-type"), "text/markdown")
		assert.equal(await response.text(), content)

		const overwritten = await putText(base, projectId, "docs/world.md", "# 第二版")
		assert.equal(overwritten.status, 200)
		assert.equal(overwritten.json.entry.sha256, sha256(Buffer.from("# 第二版", "utf8")))

		const plain = await putText(base, projectId, "docs/plain.txt", "text")
		assert.equal(plain.status, 201)
		assert.equal(plain.json.entry.mime, "text/plain")

		const asJson = await putText(base, projectId, "docs/data.json", "{\"a\":1}")
		assert.equal(asJson.status, 201)
		assert.equal(asJson.json.entry.mime, "application/json")

		// 非文本扩展名：已存在（.png）与不存在均 400。
		const uploaded = await uploadFile(base, projectId, "art/bin.png", Buffer.from("PNG"), "image/png")
		assert.equal(uploaded.status, 201)
		const ontoBinary = await putText(base, projectId, "art/bin.png", "文本")
		assert.equal(ontoBinary.status, 400)
		const freshBinary = await putText(base, projectId, "art/new.png", "文本")
		assert.equal(freshBinary.status, 400)

		const notString = await putText(base, projectId, "docs/n.md", 123)
		assert.equal(notString.status, 400)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("meta：class/parentId/inGame/description 设置与清除；非法值 400；不存在 404；目录 400", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-meta-"))
	const officialRoot = join(directory, "official-content")
	await mkdir(officialRoot, { recursive: true })
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		const a = await uploadFile(base, projectId, "a.png", Buffer.from("A"), "image/png")
		const b = await uploadFile(base, projectId, "b.png", Buffer.from("B"), "image/png")
		assert.equal(a.status, 201)
		assert.equal(b.status, 201)
		const aId = a.json.entry.id

		const asAvatar = await postJson(base, projectId, "meta", { path: "a.png", class: "avatar" }, "PATCH")
		assert.equal(asAvatar.status, 200)
		assert.equal(asAvatar.json.entry.class, "avatar")
		assert.equal(asAvatar.json.entry.label, "头像")

		const linked = await postJson(base, projectId, "meta", { path: "b.png", parentId: aId }, "PATCH")
		assert.equal(linked.status, 200)
		assert.equal(linked.json.entry.parentId, aId)

		const off = await postJson(base, projectId, "meta", { path: "a.png", inGame: false }, "PATCH")
		assert.equal(off.status, 200)
		assert.equal(off.json.entry.inGame, false)
		assert.equal(off.json.entry.effectiveInGame, false)

		// inGame 显式 null：回到类默认（avatar 默认 true）。
		const reset = await postJson(base, projectId, "meta", { path: "a.png", inGame: null }, "PATCH")
		assert.equal(reset.status, 200)
		assert.equal(reset.json.entry.inGame, null)
		assert.equal(reset.json.entry.effectiveInGame, true)

		// parentId 显式 null：清除引用。
		const unlinked = await postJson(base, projectId, "meta", { path: "b.png", parentId: null }, "PATCH")
		assert.equal(unlinked.status, 200)
		assert.equal(unlinked.json.entry.parentId, null)

		// description：写入（trim 后落盘）、null 清除回 null。
		const described = await postJson(base, projectId, "meta", { path: "a.png", description: "  主角立绘 v2  " }, "PATCH")
		assert.equal(described.status, 200)
		assert.equal(described.json.entry.description, "主角立绘 v2")
		const undescribed = await postJson(base, projectId, "meta", { path: "a.png", description: null }, "PATCH")
		assert.equal(undescribed.status, 200)
		assert.equal(undescribed.json.entry.description, null)

		const badClass = await postJson(base, projectId, "meta", { path: "a.png", class: "nope" }, "PATCH")
		assert.equal(badClass.status, 400)
		const badParent = await postJson(base, projectId, "meta", { path: "a.png", parentId: "res_99999" }, "PATCH")
		assert.equal(badParent.status, 400)
		const empty = await postJson(base, projectId, "meta", { path: "a.png" }, "PATCH")
		assert.equal(empty.status, 400)
		const badInGame = await postJson(base, projectId, "meta", { path: "a.png", inGame: "yes" }, "PATCH")
		assert.equal(badInGame.status, 400)
		const badDescription = await postJson(base, projectId, "meta", { path: "a.png", description: "x".repeat(501) }, "PATCH")
		assert.equal(badDescription.status, 400)
		const ghost = await postJson(base, projectId, "meta", { path: "ghost.png", class: "doc" }, "PATCH")
		assert.equal(ghost.status, 404)

		await postJson(base, projectId, "folder", { path: "dir" })
		const onDir = await postJson(base, projectId, "meta", { path: "dir", class: "doc" }, "PATCH")
		assert.equal(onDir.status, 400)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("重命名：文件/目录改名、索引跟随；非法名 400；重名 409；不存在 404", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-rename-"))
	const officialRoot = join(directory, "official-content")
	await mkdir(officialRoot, { recursive: true })
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		const uploaded = await uploadFile(base, projectId, "a.png", Buffer.from("A"), "image/png")
		const aId = uploaded.json.entry.id
		const renamed = await postJson(base, projectId, "rename", { path: "a.png", name: "b.png" })
		assert.equal(renamed.status, 200)
		assert.equal(renamed.json.entry.path, "b.png")
		assert.equal(renamed.json.entry.id, aId, "改名保持 id")

		const oldFile = await fetch(`${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("a.png")}`)
		assert.equal(oldFile.status, 404)
		const newFile = await fetch(`${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("b.png")}`)
		assert.equal(newFile.status, 200)

		// 目录改名：子文件路径与索引条目一起跟随（parentId 不丢）。
		await uploadFile(base, projectId, "dir/inner.txt", Buffer.from("I"), "text/plain")
		const linked = await uploadFile(base, projectId, "holder.png", Buffer.from("H"), "image/png")
		await postJson(base, projectId, "meta", { path: "dir/inner.txt", parentId: linked.json.entry.id }, "PATCH")
		const dirRenamed = await postJson(base, projectId, "rename", { path: "dir", name: "folder" })
		assert.equal(dirRenamed.status, 200)
		assert.equal(dirRenamed.json.entry.path, "folder")
		const tree = await getTree(base, projectId)
		const inner = findNode(tree.tree, "folder/inner.txt")
		assert.ok(inner, "目录改名后子文件应出现在新路径")
		assert.equal(inner.parentId, linked.json.entry.id, "目录改名后 parentId 不丢")

		const slash = await postJson(base, projectId, "rename", { path: "b.png", name: "x/y.png" })
		assert.equal(slash.status, 400)
		const traversal = await postJson(base, projectId, "rename", { path: "b.png", name: ".." })
		assert.equal(traversal.status, 400)
		const emptyName = await postJson(base, projectId, "rename", { path: "b.png", name: "" })
		assert.equal(emptyName.status, 400)

		const clash = await postJson(base, projectId, "rename", { path: "b.png", name: "holder.png" })
		assert.equal(clash.status, 409)
		const ghost = await postJson(base, projectId, "rename", { path: "ghost.png", name: "x.png" })
		assert.equal(ghost.status, 404)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("移动：目录递归/索引 key 同步（parentId 不丢）；跨根 official→项目（id 保留）；移进自身 400；重名 409；404", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-move-"))
	const officialRoot = join(directory, "official-content")
	await writeOfficialRoot(officialRoot)
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		await postJson(base, projectId, "folder", { path: "lib" })
		await postJson(base, projectId, "folder", { path: "arc" })
		const one = await uploadFile(base, projectId, "lib/one.png", Buffer.from("ONE"), "image/png")
		const two = await uploadFile(base, projectId, "arc/two.png", Buffer.from("TWO"), "image/png")
		await postJson(base, projectId, "meta", { path: "lib/one.png", parentId: two.json.entry.id }, "PATCH")

		// 目录递归移动 + 索引 key 前缀同步：移动后读回 parentId 不丢。
		await putText(base, projectId, "lib/nested/leaf.md", "leaf")
		const movedDir = await postJson(base, projectId, "move", { from: "lib", to: "arc" })
		assert.equal(movedDir.status, 200)
		assert.equal(movedDir.json.entry.path, "arc/lib")
		assert.equal(movedDir.json.entry.type, "dir")
		const tree = await getTree(base, projectId)
		const movedOne = findNode(tree.tree, "arc/lib/one.png")
		assert.ok(movedOne, "移动后子文件应在新路径")
		assert.equal(movedOne.id, one.json.entry.id, "移动保持 id")
		assert.equal(movedOne.parentId, two.json.entry.id, "移动后 parentId 不丢（索引 key 同步）")
		const movedLeaf = findNode(tree.tree, "arc/lib/nested/leaf.md")
		assert.ok(movedLeaf, "递归子文件应跟随目录移动")
		assert.ok(!findNode(tree.tree, "lib"), "旧路径应消失")

		// 跨根移动：official → 项目空间（物理 copy+delete）。官方惰性登记 id 从 res_1 起，
		// 而项目根的 res_1 已被 one.png 占用（两根 id 空间独立）——撞号按设计换新号，
		// 内容与新路径必须保留（id 保留路径见独立用例）。
		const officialTree = await getTree(base, projectId)
		const hero = findNode(officialTree.tree, "official/avatars/hero.png")
		assert.ok(hero, "移动前官方 hero 应在树中")
		const crossed = await postJson(base, projectId, "move", {
			from: "official/avatars/hero.png",
			to: "arc",
		})
		assert.equal(crossed.status, 200)
		assert.equal(crossed.json.entry.path, "arc/hero.png")
		assert.equal(crossed.json.entry.official, false)
		assert.match(crossed.json.entry.id, /^res_\d+$/)
		assert.notEqual(crossed.json.entry.id, one.json.entry.id, "撞号时不得复用目标根已占用的 id")
		const afterCross = await getTree(base, projectId)
		assert.ok(!findNode(afterCross.tree, "official/avatars/hero.png"), "官方侧源文件应消失")
		const copiedHero = findNode(afterCross.tree, "arc/hero.png")
		assert.ok(copiedHero, "项目侧应出现拷贝")
		assert.equal(copiedHero.sha256, hero.sha256)

		// 移进自身子目录 → 400。
		const intoSelf = await postJson(base, projectId, "move", { from: "arc/lib", to: "arc/lib/nested" })
		assert.equal(intoSelf.status, 400)
		const ontoItself = await postJson(base, projectId, "move", { from: "arc/lib", to: "arc/lib" })
		assert.equal(ontoItself.status, 400)

		// 目标重名 → 409；from/to 不存在 → 404。
		const clash = await postJson(base, projectId, "move", {
			from: "official/avatars/hero2.png",
			to: "arc",
		})
		assert.equal(clash.status, 404, "官方不存在文件应 404")
		const uploadHero2 = await uploadFile(base, projectId, "tmp/hero.png", Buffer.from("H2"), "image/png")
		assert.equal(uploadHero2.status, 201)
		const duplicate = await postJson(base, projectId, "move", { from: "tmp/hero.png", to: "arc" })
		assert.equal(duplicate.status, 409, "目标目录已有同名 → 409")
		const ghostFrom = await postJson(base, projectId, "move", { from: "ghost.png", to: "arc" })
		assert.equal(ghostFrom.status, 404)
		const ghostTo = await postJson(base, projectId, "move", { from: "arc/two.png", to: "nodir" })
		assert.equal(ghostTo.status, 404)
		const toFile = await postJson(base, projectId, "move", { from: "arc/two.png", to: "arc/hero.png" })
		assert.equal(toFile.status, 400, "to 必须是目录")
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("跨根移动（无撞号）：id 保留；目标根 nextId 推过保留 id", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-cross-"))
	const officialRoot = join(directory, "official-content")
	await writeOfficialRoot(officialRoot)
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		// 惰性登记：读树给官方文件分配稳定 id（此时项目根索引仍为空）。
		const before = await getTree(base, projectId)
		const line = findNode(before.tree, "official/voice/line01.mp3")
		assert.ok(line, "官方语音应在树中")

		const crossed = await postJson(base, projectId, "move", {
			from: "official/voice/line01.mp3",
			to: "",
		})
		assert.equal(crossed.status, 200)
		assert.equal(crossed.json.entry.path, "line01.mp3")
		assert.equal(crossed.json.entry.official, false)
		assert.equal(crossed.json.entry.id, line.id, "目标根无撞号时跨根移动保留 id")

		const after = await getTree(base, projectId)
		assert.ok(!findNode(after.tree, "official/voice/line01.mp3"), "官方侧应消失")
		const copied = findNode(after.tree, "line01.mp3")
		assert.ok(copied, "项目根应出现拷贝")
		assert.equal(copied.id, line.id)
		assert.equal(copied.sha256, line.sha256)

		// 目标根 nextId 被推过保留 id：下一个新上传不与迁入条目撞号。
		const uploaded = await uploadFile(base, projectId, "fresh.png", Buffer.from("F"), "image/png")
		assert.equal(uploaded.status, 201)
		const reserved = Number(line.id.slice("res_".length))
		assert.equal(uploaded.json.entry.id, `res_${reserved + 1}`, "nextId 应推过迁入保留的 id")
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("删除：文件/目录递归、索引清理后重传新 id、404、官方根保护 400", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-delete-"))
	const officialRoot = join(directory, "official-content")
	await mkdir(officialRoot, { recursive: true })
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		const uploaded = await uploadFile(base, projectId, "del.png", Buffer.from("D"), "image/png")
		const firstId = uploaded.json.entry.id
		const removed = await deleteEntry(base, projectId, "del.png")
		assert.equal(removed.status, 200)
		assert.deepEqual(removed.json, { deleted: true })
		const ghostFile = await fetch(`${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("del.png")}`)
		assert.equal(ghostFile.status, 404)

		// 索引清理验证：同路径重传拿到新 id（若条目未清会复用旧 id）。
		const reuploaded = await uploadFile(base, projectId, "del.png", Buffer.from("D2"), "image/png")
		assert.equal(reuploaded.status, 201)
		assert.notEqual(reuploaded.json.entry.id, firstId, "删除后重传应是新条目")

		// 目录递归删除。
		await postJson(base, projectId, "folder", { path: "dir2" })
		await putText(base, projectId, "dir2/inner.txt", "inner")
		const removedDir = await deleteEntry(base, projectId, "dir2")
		assert.equal(removedDir.status, 200)
		const inner = await fetch(`${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("dir2/inner.txt")}`)
		assert.equal(inner.status, 404)

		const ghost = await deleteEntry(base, projectId, "ghost.png")
		assert.equal(ghost.status, 404)

		const official = await deleteEntry(base, projectId, "official")
		assert.equal(official.status, 400)

		const badPath = await deleteEntry(base, projectId, "../x")
		assert.equal(badPath.status, 400)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("图片宽高：上传探测入库/索引持久化/替换更新与清除/非图片 null/官方预置惰性回填", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-"))
	const officialRoot = join(directory, "official-content")
	// 官方根预置一张真 PNG（64×32，不入索引）——惰性回填路径。
	await writeOfficialRoot(officialRoot)
	await writeFile(join(officialRoot, "avatars", "preset.png"), pngBytes(64, 32))
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		// 上传 PNG：响应 entry 与树节点均带探测宽高。
		const created = await uploadFile(base, projectId, "art/a.png", pngBytes(123, 77), "image/png")
		assert.equal(created.status, 201)
		assert.equal(created.json.entry.width, 123)
		assert.equal(created.json.entry.height, 77)
		const tree = await getTree(base, projectId)
		const node = findNode(tree.tree, "art/a.png")
		assert.equal(node.width, 123)
		assert.equal(node.height, 77)

		// 索引持久化：width/height 落盘（后续树直接读索引，无需再探测）。
		const index = JSON.parse(await readFile(join(directory, "resources", projectId, INDEX_NAME), "utf8"))
		const saved = index.entries["art/a.png"]
		assert.equal(saved.width, 123)
		assert.equal(saved.height, 77)

		// 替换为新尺寸：宽高跟随新内容更新。
		const replaced = await uploadFile(base, projectId, "art/a.png", pngBytes(200, 50), "image/png")
		assert.equal(replaced.status, 200)
		assert.equal(replaced.json.entry.width, 200)
		assert.equal(replaced.json.entry.height, 50)

		// 替换为非法图片字节（探测失败）：宽高清除，不留过期值。
		const broken = await uploadFile(base, projectId, "art/a.png", Buffer.from("NOT-A-PNG"), "image/png")
		assert.equal(broken.status, 200)
		assert.equal(broken.json.entry.width, null)
		assert.equal(broken.json.entry.height, null)

		// 文本保存：宽高为 null。
		const text = await putText(base, projectId, "art/note.md", "# 说明")
		assert.equal(text.status, 201)
		assert.equal(text.json.entry.width, null)
		assert.equal(text.json.entry.height, null)

		// 官方预置（索引外文件）：首读树时用字节探测并回填索引。
		const officialTree = await getTree(base, projectId)
		const preset = findNode(officialTree.tree, "official/avatars/preset.png")
		assert.ok(preset, "官方 preset 应在树中")
		assert.equal(preset.width, 64)
		assert.equal(preset.height, 32)
		const officialIndex = JSON.parse(await readFile(join(officialRoot, INDEX_NAME), "utf8"))
		assert.equal(officialIndex.entries["avatars/preset.png"].width, 64)
		assert.equal(officialIndex.entries["avatars/preset.png"].height, 32)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("音视频元数据：query 采集入库/非法值忽略/替换清除/图片探测优先于 query", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-"))
	const officialRoot = join(directory, "official-content")
	await writeOfficialRoot(officialRoot)
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		// 视频：浏览器采集的宽高/时长走 query，落盘并在树节点带出。
		const videoUrl = `${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("clip/intro.mp4")}` +
			`&width=640&height=360&duration=12.5`
		const video = await jsonBody(fetch, videoUrl, {
			method: "POST",
			headers: { "content-type": "video/mp4" },
			body: Buffer.from("FAKE-MP4-BYTES"),
		})
		assert.equal(video.status, 201)
		assert.equal(video.json.entry.width, 640)
		assert.equal(video.json.entry.height, 360)
		assert.equal(video.json.entry.duration, 12.5)
		const tree = await getTree(base, projectId)
		const node = findNode(tree.tree, "clip/intro.mp4")
		assert.equal(node.width, 640)
		assert.equal(node.height, 360)
		assert.equal(node.duration, 12.5)
		const index = JSON.parse(await readFile(join(directory, "resources", projectId, INDEX_NAME), "utf8"))
		assert.equal(index.entries["clip/intro.mp4"].duration, 12.5)

		// 音频：只有时长（无宽高）。
		const audioUrl = `${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("voice/line.mp3")}&duration=3.25`
		const audio = await jsonBody(fetch, audioUrl, {
			method: "POST",
			headers: { "content-type": "audio/mpeg" },
			body: Buffer.from("FAKE-MP3-BYTES"),
		})
		assert.equal(audio.status, 201)
		assert.equal(audio.json.entry.width, null)
		assert.equal(audio.json.entry.height, null)
		assert.equal(audio.json.entry.duration, 3.25)

		// 非法值（负时长/非数字宽高/0）忽略，不落盘。
		const badUrl = `${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("voice/bad.mp3")}` +
			`&duration=-1&width=abc&height=0`
		const bad = await jsonBody(fetch, badUrl, {
			method: "POST",
			headers: { "content-type": "audio/mpeg" },
			body: Buffer.from("X"),
		})
		assert.equal(bad.status, 201)
		assert.equal(bad.json.entry.width, null)
		assert.equal(bad.json.entry.height, null)
		assert.equal(bad.json.entry.duration, null)

		// 替换不带元数据：旧值清除（过期元数据不残留）。
		const replaced = await jsonBody(
			fetch,
			`${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("voice/line.mp3")}`,
			{ method: "POST", headers: { "content-type": "audio/mpeg" }, body: Buffer.from("NEW-MP3") },
		)
		assert.equal(replaced.status, 200)
		assert.equal(replaced.json.entry.duration, null)

		// 图片：query 与探测并存时服务端探测为准（探测值覆盖 query 同名字段）。
		const pngUrl = `${resourcesUrl(base, projectId)}/file?path=${encodeURIComponent("art/p.png")}` +
			`&width=9999&height=9999&duration=1`
		const png = await jsonBody(fetch, pngUrl, {
			method: "POST",
			headers: { "content-type": "image/png" },
			body: pngBytes(30, 40),
		})
		assert.equal(png.status, 201)
		assert.equal(png.json.entry.width, 30)
		assert.equal(png.json.entry.height, 40)
		assert.equal(png.json.entry.duration, 1, "时长无探测来源，query 值保留")
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { force: true, recursive: true })
	}
})

test("目录列表（?dir=）：单层返回/hasChildren/官方目录/404/非法 400/与全量树一致", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-listing-"))
	const officialRoot = join(directory, "official-content")
	await writeOfficialRoot(officialRoot)
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)

		// 造数据：空目录 / 有文件的目录（嵌套）/ 图片（探测宽高）/ 文本。
		await postJson(base, projectId, "folder", { path: "empty" })
		await putText(base, projectId, "剧本/第一幕.txt", "第一幕内容")
		const png = await uploadFile(base, projectId, "角色/hero.png", pngBytes(320, 240), "image/png")
		assert.equal(png.status, 201)

		const listingUrl = (dir) => `${resourcesUrl(base, projectId)}/tree?dir=${encodeURIComponent(dir)}`

		// 根目录列表：official 目录 + 项目目录（含空目录 hasChildren=false）+ 根级无文件。
		const root = await jsonBody(fetch, listingUrl(""))
		assert.equal(root.status, 200)
		assert.equal(root.json.version, 1)
		assert.equal(root.json.dir, "")
		assert.deepEqual(root.json.classes, RESOURCE_CLASSES)
		assert.deepEqual(
			root.json.dirs.map(({ name, path, official }) => ({ name, path, official })),
			[
				{ name: "official", path: "official", official: true },
				{ name: "剧本", path: "剧本", official: false },
				{ name: "empty", path: "empty", official: false },
				{ name: "角色", path: "角色", official: false },
			].sort((left, right) => Number(right.official) - Number(left.official) || left.name.localeCompare(right.name)),
		)
		assert.equal(root.json.dirs.find((entry) => entry.path === "剧本").hasChildren, true)
		assert.equal(root.json.dirs.find((entry) => entry.path === "empty").hasChildren, false)
		assert.equal(root.json.dirs.find((entry) => entry.path === "official").hasChildren, true)
		assert.deepEqual(root.json.files, [])

		// 子目录列表：只有该层内容，文件带全元数据（含惰性登记的 id 与探测宽高）。
		const drama = await jsonBody(fetch, listingUrl("剧本"))
		assert.equal(drama.status, 200)
		assert.equal(drama.json.dir, "剧本")
		assert.deepEqual(drama.json.dirs, [])
		assert.equal(drama.json.files.length, 1)
		assert.equal(drama.json.files[0].name, "第一幕.txt")
		assert.ok(drama.json.files[0].id, "列表文件应带惰性登记 id")

		const cast = await jsonBody(fetch, listingUrl("角色"))
		assert.equal(cast.json.files[0].width, 320)
		assert.equal(cast.json.files[0].height, 240)
		assert.equal(cast.json.files[0].mime, "image/png")

		// official 子目录：无索引文件同样惰性登记，且 id 稳定（两次请求一致）。
		const avatars = await jsonBody(fetch, listingUrl("official/avatars"))
		assert.equal(avatars.status, 200)
		assert.equal(avatars.json.files[0].name, "hero.png")
		assert.equal(avatars.json.files[0].official, true)
		const avatarsAgain = await jsonBody(fetch, listingUrl("official/avatars"))
		assert.equal(avatarsAgain.json.files[0].id, avatars.json.files[0].id)

		// 列表与全量树对拍：id/width/height 一致。
		const tree = await getTree(base, projectId)
		const heroInTree = findNode(tree.tree, "角色/hero.png")
		assert.equal(heroInTree.id, cast.json.files[0].id)
		assert.equal(heroInTree.width, cast.json.files[0].width)
		const officialInTree = findNode(tree.tree, "official/avatars/hero.png")
		assert.equal(officialInTree.id, avatars.json.files[0].id)

		// 无 dir 参数 → 原全量树响应（向后兼容）。
		assert.equal(tree.tree.type, "dir")
		assert.ok(Array.isArray(tree.tree.children))

		// 404：不存在的目录（含官方侧）。
		const missing = await jsonBody(fetch, listingUrl("不存在"))
		assert.equal(missing.status, 404)
		assert.equal(missing.json.field, "dir")
		const missingOfficial = await jsonBody(fetch, listingUrl("official/不存在"))
		assert.equal(missingOfficial.status, 404)

		// 400：非法路径（越狱）。
		const illegal = await jsonBody(fetch, listingUrl("../escape"))
		assert.equal(illegal.status, 400)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { recursive: true, force: true })
	}
})

// 生成测试媒体（ffmpeg lavfi）：成功返回 true；ffmpeg 缺席（他机/CI）返回 false。
function makeTestMedia(target, input, extra = []) {
	try {
		const run = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", input, ...extra, "-y", target], {
			timeout: 30000,
		})
		return run.status === 0 && !run.error
	} catch {
		return false
	}
}

test("搜索（?q=）：项目+official 递归匹配；大小写不敏感；目录条目；空 q 400", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-"))
	const officialRoot = join(directory, "official-content")
	await writeOfficialRoot(officialRoot)
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)
		await putText(base, projectId, "剧本/act1-Intro.md", "# intro")
		await putText(base, projectId, "剧本/hero-Bio.md", "bio")
		const uploaded = await uploadFile(base, projectId, "avatar.png", pngBytes(8, 6), "image/png")
		assert.equal(uploaded.status, 201, `上传失败：${JSON.stringify(uploaded.json)}`)

		const search = (q) =>
			jsonBody(fetch, `${resourcesUrl(base, projectId)}/search?q=${encodeURIComponent(q)}`)

		// 小写关键词命中大写文件名（大小写不敏感）；命中文件惰性登记 id、宽高随索引带出。
		const intro = await search("intro")
		assert.equal(intro.status, 200)
		assert.equal(intro.json.version, 1)
		assert.equal(intro.json.query, "intro")
		const introFiles = intro.json.results.filter((entry) => entry.type === "file")
		assert.deepEqual(
			introFiles.map((file) => file.path),
			["剧本/act1-Intro.md"],
		)
		assert.ok(introFiles[0].id, "搜索命中的文件应惰性登记 id")

		// 目录名命中 → 目录定位条目 + 目录内文件，按 path 排序。
		const script = await search("剧本")
		assert.equal(script.status, 200)
		assert.deepEqual(
			script.json.results.map((entry) => `${entry.type}:${entry.path}`),
			["dir:剧本", "file:剧本/act1-Intro.md", "file:剧本/hero-Bio.md"],
		)
		assert.equal(script.json.results[0].official, false)

		// 跨根递归：项目 + official 同名后缀都命中，official 标记区分，path 带前缀。
		const png = await search("png")
		assert.deepEqual(
			png.json.results.map((entry) => `${entry.type}:${entry.path}:${entry.official}`),
			["file:avatar.png:false", "file:official/avatars/hero.png:true"],
		)
		assert.ok(png.json.results[1].id, "官方命中文件同样惰性登记 id")

		const voice = await search("line01")
		assert.deepEqual(
			voice.json.results.map((entry) => entry.path),
			["official/voice/line01.mp3"],
		)

		const none = await search("不存在的词条")
		assert.equal(none.status, 200)
		assert.deepEqual(none.json.results, [])

		// 空白/缺失 q → 400。
		const blank = await search("   ")
		assert.equal(blank.status, 400)
		assert.equal(blank.json.field, "q")
		const missing = await jsonBody(fetch, `${resourcesUrl(base, projectId)}/search`)
		assert.equal(missing.status, 400)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { recursive: true, force: true })
	}
})

test("媒体重扫（scan-meta）：图片字节探测/非媒体 400/404/ffprobe 缺席 503/索引持久化", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-scan-"))
	let server
	try {
		server = startServer(join(directory, "projects.json"))
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)
		const projectRoot = join(directory, "resources", projectId)
		await mkdir(join(projectRoot, "media"), { recursive: true })
		// 外部放置的历史素材：没有索引、也没有入库探测。
		await writeFile(join(projectRoot, "media", "hero.png"), pngBytes(320, 240))
		await writeFile(join(projectRoot, "media", "fake.mp4"), Buffer.from("NOT-A-REAL-MP4"))
		await writeFile(join(projectRoot, "media", "note.md"), Buffer.from("# 说明"))

		const scan = (path) =>
			jsonBody(fetch, `${resourcesUrl(base, projectId)}/scan-meta?path=${encodeURIComponent(path)}`, {
				method: "POST",
			})

		// 图片：服务端读字节探测宽高，落索引并返回。
		const image = await scan("media/hero.png")
		assert.equal(image.status, 200)
		assert.equal(image.json.entry.width, 320)
		assert.equal(image.json.entry.height, 240)
		const index = JSON.parse(await readFile(join(projectRoot, INDEX_NAME), "utf8"))
		assert.equal(index.entries["media/hero.png"].width, 320)
		assert.ok(index.entries["media/hero.png"].id, "重扫应惰性登记稳定 id")

		// 404：不存在的文件；目录也按「不是文件」拒绝。
		assert.equal((await scan("media/none.png")).status, 404)
		assert.equal((await scan("media")).status, 404)

		// 400：非媒体文件没有可探测的媒体数据。
		const text = await scan("media/note.md")
		assert.equal(text.status, 400)
		assert.equal(text.json.field, "path")

		// 503：ffprobe 缺席（FFPROBE_PATH 指向不存在的可执行）时明确报错，不动索引。
		const prevProbe = process.env.FFPROBE_PATH
		process.env.FFPROBE_PATH = join(directory, "definitely-missing-ffprobe")
		try {
			const unavailable = await scan("media/fake.mp4")
			assert.equal(unavailable.status, 503)
			const indexAfter = JSON.parse(await readFile(join(projectRoot, INDEX_NAME), "utf8"))
			// 503 早退不落盘：索引不应有该文件条目。
			assert.ok(!indexAfter.entries["media/fake.mp4"])
		} finally {
			if (prevProbe === undefined) delete process.env.FFPROBE_PATH
			else process.env.FFPROBE_PATH = prevProbe
		}
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { recursive: true, force: true })
	}
})

test("媒体重扫（scan-meta）：音视频由服务端 ffprobe 解析宽高/时长", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-scan-media-"))
	let server
	try {
		server = startServer(join(directory, "projects.json"))
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)
		const projectRoot = join(directory, "resources", projectId)
		await mkdir(projectRoot, { recursive: true })

		const clip = join(projectRoot, "clip.mp4")
		const tone = join(projectRoot, "tone.wav")
		const videoReady = makeTestMedia(clip, "testsrc=duration=0.5:size=64x48:rate=10", ["-pix_fmt", "yuv420p"])
		const audioReady = makeTestMedia(tone, "sine=frequency=440:duration=0.5")
		if (!videoReady || !audioReady) {
			t.skip("本机无 ffmpeg，跳过音视频 ffprobe 解析断言")
			return
		}

		const scan = (path) =>
			jsonBody(fetch, `${resourcesUrl(base, projectId)}/scan-meta?path=${encodeURIComponent(path)}`, {
				method: "POST",
			})

		// 视频：ffprobe 解析宽高与时长（duration 允许容器误差）。
		const video = await scan("clip.mp4")
		assert.equal(video.status, 200)
		assert.equal(video.json.entry.width, 64)
		assert.equal(video.json.entry.height, 48)
		assert.ok(video.json.entry.duration >= 0.4 && video.json.entry.duration <= 0.7)

		// 音频：无视频流 → 宽高为 null，只有时长。
		const audio = await scan("tone.wav")
		assert.equal(audio.status, 200)
		assert.equal(audio.json.entry.width, null)
		assert.equal(audio.json.entry.height, null)
		assert.ok(audio.json.entry.duration >= 0.4 && audio.json.entry.duration <= 0.7)

		// 索引持久化，且全量树/目录列表带出同值。
		const index = JSON.parse(await readFile(join(projectRoot, INDEX_NAME), "utf8"))
		assert.equal(index.entries["clip.mp4"].width, 64)
		const tree = await getTree(base, projectId)
		assert.equal(findNode(tree.tree, "clip.mp4").width, 64)
		const listing = await jsonBody(
			fetch,
			`${resourcesUrl(base, projectId)}/tree?dir=${encodeURIComponent("")}`,
		)
		const inListing = listing.json.files.find((entry) => entry.path === "clip.mp4")
		assert.equal(inListing.duration, video.json.entry.duration)
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { recursive: true, force: true })
	}
})

test("整库重扫（scan-all）：项目+official 全部媒体；ffprobe 缺席跳过音视频；损坏计入 failed；索引持久化", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-resources-scanall-"))
	const officialRoot = join(directory, "official-content")
	await mkdir(join(officialRoot, "avatars"), { recursive: true })
	await writeFile(join(officialRoot, "avatars", "hero.png"), pngBytes(64, 48))
	let server
	try {
		server = startServer(join(directory, "projects.json"), { seedContentRoot: officialRoot })
		await server.started
		const base = `http://127.0.0.1:${server.server.address().port}`
		const projectId = await createProject(base)
		const projectRoot = join(directory, "resources", projectId)
		// 外部放置的历史素材（无索引）：可探测图片 ×2、损坏图片、假视频、非媒体、嵌套目录。
		await mkdir(join(projectRoot, "media", "deep"), { recursive: true })
		await writeFile(join(projectRoot, "media", "hero.png"), pngBytes(320, 240))
		await writeFile(join(projectRoot, "media", "deep", "tile.png"), pngBytes(16, 16))
		await writeFile(join(projectRoot, "media", "broken.png"), Buffer.from("NOT-PNG"))
		await writeFile(join(projectRoot, "media", "clip.mp4"), Buffer.from("NOT-A-REAL-MP4"))
		await writeFile(join(projectRoot, "media", "note.md"), Buffer.from("# note"))

		const scanAll = () => jsonBody(fetch, `${resourcesUrl(base, projectId)}/scan-all`, { method: "POST" })

		// 场景 1：ffprobe 缺席 —— 图片照常字节探测，音视频整体跳过并在响应说明。
		const prevProbe = process.env.FFPROBE_PATH
		process.env.FFPROBE_PATH = join(directory, "definitely-missing-ffprobe")
		let first
		try {
			first = await scanAll()
		} finally {
			if (prevProbe === undefined) delete process.env.FFPROBE_PATH
			else process.env.FFPROBE_PATH = prevProbe
		}
		assert.equal(first.status, 200, `整库重扫失败：${JSON.stringify(first.json)}`)
		assert.equal(first.json.version, 1)
		assert.equal(first.json.ffprobeAvailable, false)
		// scanned = 项目 3 图（含损坏）+ 官方 1 图；failed = 损坏图片；skipped = 假视频；
		// updated = 探测成功的 3 个（hero/tile/官方 hero 新登记，损坏图片不计）。
		assert.equal(first.json.scanned, 4)
		assert.equal(first.json.failed, 1)
		assert.equal(first.json.skipped, 1)
		assert.equal(first.json.updated, 3)

		// 索引持久化：宽高入库（两根各自索引），损坏图片无宽高，非媒体不登记。
		const index = JSON.parse(await readFile(join(projectRoot, INDEX_NAME), "utf8"))
		assert.equal(index.entries["media/hero.png"].width, 320)
		assert.equal(index.entries["media/deep/tile.png"].width, 16)
		assert.ok(index.entries["media/broken.png"], "损坏图片仍惰性登记 id")
		assert.ok(!index.entries["media/broken.png"].width)
		assert.ok(!index.entries["media/note.md"])
		const officialIndex = JSON.parse(await readFile(join(officialRoot, INDEX_NAME), "utf8"))
		assert.equal(officialIndex.entries["avatars/hero.png"].width, 64)

		// 全量树带出新宽高。
		const tree = await getTree(base, projectId)
		assert.equal(findNode(tree.tree, "media/hero.png").width, 320)

		// 场景 2（ffprobe 可用）：假视频解析失败计 failed 且不再 skipped；第二轮无元数据变化 → updated 0。
		if (ffprobeInstalled()) {
			const second = await scanAll()
			assert.equal(second.status, 200)
			assert.equal(second.json.ffprobeAvailable, true)
			assert.equal(second.json.scanned, 5)
			assert.equal(second.json.failed, 2)
			assert.equal(second.json.skipped, 0)
			assert.equal(second.json.updated, 0)
		}
	} finally {
		if (server) await stop(server.server)
		await rm(directory, { recursive: true, force: true })
	}
})
