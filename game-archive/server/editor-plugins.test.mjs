// editor-plugins.test.mjs — 外部编辑器插件目录发现与沙箱静态资源契约。
// 直接装配路由（不依赖项目库）+ 一个 createApp 全链路用例；全程使用临时目录，
// 不触碰真实 .local 数据。

import test from "node:test"
import assert from "node:assert/strict"
import { once } from "node:events"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import express from "express"
import { createApp } from "./app.mjs"
import { defaultPluginsRoot, registerEditorPluginRoutes } from "./editor-plugins.mjs"

const SANDBOX_CSP = "sandbox allow-scripts allow-downloads"

const validManifest = (id, overrides = {}) => ({
	apiVersion: 1,
	id,
	label: `${id} 标签`,
	entry: "index.html",
	...overrides,
})

test("从文件夹安装仅作用于当前档案，重启后重新发现并可加载相对资源", async (t) => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-plugin-install-"))
	t.after(() => rm(directory, { recursive: true, force: true }))
	const database = join(directory, "projects.json")
	async function start() {
		const server = createApp({ database, access: "accounts" }).listen(0, "127.0.0.1")
		await once(server, "listening")
		return { server, base: `http://127.0.0.1:${server.address().port}` }
	}
	let { server, base } = await start()
	try {
		const post = (path, body, token, origin) => fetch(`${base}${path}`, {
			method: "POST",
			headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }), ...(origin && { Origin: origin }) },
			body: JSON.stringify(body),
		})
		const { token } = await (await post("/api/v1/users", { name: "作者" })).json()
		const headers = { Authorization: `Bearer ${token}` }
		const create = async (name) => (await (await post("/api/v1/projects", { name }, token)).json()).project.id
		const projectId = await create("主档案")
		const otherId = await create("其他档案")
		const prefix = "/api/v1/editor-plugins"
		const endpoint = `${prefix}/projects/${projectId}`
		const files = Object.entries({
			"plugin.json": JSON.stringify(validManifest("dialogue")),
			"index.html": '<script type="module" src="./assets/app.js"></script>',
			"assets/app.js": 'export const name = "对话编辑器"',
		}).map(([path, data]) => ({ path, data: Buffer.from(data).toString("base64") }))
		assert.equal((await post(endpoint, { files })).status, 401)
		assert.equal((await post(endpoint, { files }, token, "null")).status, 403)
		assert.equal((await post(endpoint, { files: [...files, { path: "../escape", data: "" }] }, token)).status, 400)
		assert.equal((await post(endpoint, { files }, token)).status, 201)
		assert.equal((await post(endpoint, { files }, token)).status, 409)
		assert.equal((await fetch(`${base}${endpoint}`)).status, 401)
		for (const path of [prefix, `${prefix}/projects/${otherId}`]) {
			assert.deepEqual((await (await fetch(base + path, { headers })).json()).plugins, [])
		}
		await new Promise((done) => server.close(done))
		;({ server, base } = await start())
		const { plugins } = await (await fetch(base + endpoint, { headers })).json()
		assert.deepEqual(plugins.map(({ id }) => id), ["dialogue"])
		const entry = new URL(plugins[0].entryUrl, base)
		const asset = await fetch(new URL("assets/app.js", entry), { headers: { Origin: "null" } })
		assert.equal(asset.status, 200)
		assert.equal(asset.headers.get("Content-Security-Policy"), SANDBOX_CSP)
		assert.match(await asset.text(), /对话编辑器/)
		assert.equal((await fetch(entry.href.replace(projectId, otherId))).status, 404)
	} finally {
		await new Promise((done) => server.close(done))
	}
})

async function writePlugin(root, id, manifest = validManifest(id), files = {}) {
	const directory = join(root, id)
	await mkdir(directory, { recursive: true })
	await writeFile(join(directory, "plugin.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest), "utf8")
	for (const [path, content] of Object.entries(files)) {
		const target = join(directory, path)
		await mkdir(dirname(target), { recursive: true })
		await writeFile(target, content, "utf8")
	}
	return directory
}

async function buildServer(pluginsRoot, warnings = []) {
	const app = express()
	registerEditorPluginRoutes(app, { pluginsRoot, log: (message) => warnings.push(message) })
	const server = app.listen(0, "127.0.0.1")
	await once(server, "listening")
	return { base: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((done) => server.close(done)) }
}

test("目录端点：有效插件按 id 升序，保留内置战旗地图编辑器 ID", async () => {
	const root = await mkdtemp(join(tmpdir(), "plugins-"))
	await writePlugin(root, "srpg-map", validManifest("srpg-map", { label: "SRPG 地图" }), {
		"index.html": "<!doctype html><title>map</title>",
		"assets/app.js": "console.log('map')",
	})
	await writePlugin(root, "hello-world", validManifest("hello-world", { label: "你好", entry: "pages/main.html" }), {
		"pages/main.html": "<p>hello</p>",
	})
	// 路由中的字面段 files 可以同时用作插件 ID。
	await writePlugin(root, "files", validManifest("files", { label: "字面段同名" }), {
		"index.html": "<p>literal</p>",
	})
	const { base, stop } = await buildServer(root)
	try {
		const response = await fetch(`${base}/api/v1/editor-plugins`)
		assert.equal(response.status, 200)
		const payload = await response.json()
		assert.deepEqual(payload.plugins, [
			{ id: "files", label: "字面段同名", entryUrl: "/api/v1/editor-plugins/files/files/index.html" },
			{ id: "hello-world", label: "你好", entryUrl: "/api/v1/editor-plugins/hello-world/files/pages/main.html" },
		])
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/srpg-map/files/index.html`)).status, 404)
		const literal = await fetch(`${base}/api/v1/editor-plugins/files/files/index.html`)
		assert.equal(literal.status, 200)
		assert.ok((await literal.text()).includes("literal"))
	} finally {
		await stop()
	}
})

test("entry 收敛：./ 前缀收敛为目录内相对路径，index.htm 同样接受", async () => {
	const root = await mkdtemp(join(tmpdir(), "plugins-"))
	await writePlugin(root, "dotted", validManifest("dotted", { entry: "./index.html" }), { "index.html": "<p>dot</p>" })
	await writePlugin(root, "htmly", validManifest("htmly", { entry: "start.htm" }), { "start.htm": "<p>htm</p>" })
	const { base, stop } = await buildServer(root)
	try {
		const payload = await (await fetch(`${base}/api/v1/editor-plugins`)).json()
		assert.deepEqual(payload.plugins, [
			{ id: "dotted", label: "dotted 标签", entryUrl: "/api/v1/editor-plugins/dotted/files/index.html" },
			{ id: "htmly", label: "htmly 标签", entryUrl: "/api/v1/editor-plugins/htmly/files/start.htm" },
		])
	} finally {
		await stop()
	}
})

test("entryUrl 逐段编码：空格/# 的入口照常工作（允许而非限制）", async () => {
	const root = await mkdtemp(join(tmpdir(), "plugins-"))
	await writePlugin(root, "spaced", validManifest("spaced", { entry: "pages/my map.html" }), {
		"pages/my map.html": "<p>space</p>",
		"pages/#hash tag.html": "<p>hash</p>",
	})
	await writePlugin(root, "hashy", validManifest("hashy", { entry: "start #1.html" }), { "start #1.html": "<p>one</p>" })
	const { base, stop } = await buildServer(root)
	try {
		const payload = await (await fetch(`${base}/api/v1/editor-plugins`)).json()
		assert.deepEqual(payload.plugins, [
			{ id: "hashy", label: "hashy 标签", entryUrl: "/api/v1/editor-plugins/hashy/files/start%20%231.html" },
			{ id: "spaced", label: "spaced 标签", entryUrl: "/api/v1/editor-plugins/spaced/files/pages/my%20map.html" },
		])
		const entry = await fetch(`${base}${payload.plugins[1].entryUrl}`)
		assert.equal(entry.status, 200)
		assert.ok((await entry.text()).includes("space"))
		const hashyEntry = await fetch(`${base}${payload.plugins[0].entryUrl}`)
		assert.equal(hashyEntry.status, 200)
		// 子资源逐段编码（含 # 与空格）同样可达。
		const subresource = await fetch(`${base}/api/v1/editor-plugins/spaced/files/${["pages", "#hash tag.html"].map(encodeURIComponent).join("/")}`)
		assert.equal(subresource.status, 200)
		assert.ok((await subresource.text()).includes("hash"))
	} finally {
		await stop()
	}
})

test("坏插件只跳过并告警，不影响其他插件；未验证目录内容不公开", async () => {
	const root = await mkdtemp(join(tmpdir(), "plugins-"))
	await writePlugin(root, "good-one", validManifest("good-one"), { "index.html": "<p>ok</p>" })
	await writePlugin(root, "broken-json", "{ not json", { "index.html": "<p>broken</p>" })
	await writePlugin(root, "wrong-version", validManifest("wrong-version", { apiVersion: 2 }))
	await writePlugin(root, "id-mismatch", validManifest("other-id"), { "index.html": "<p>fake</p>" })
	await writePlugin(root, "bad-label", validManifest("bad-label", { label: "" }))
	await writePlugin(root, "abs-entry", validManifest("abs-entry", { entry: "/etc/index.html" }))
	await writePlugin(root, "escape-entry", validManifest("escape-entry", { entry: "../index.html" }))
	await writePlugin(root, "non-html-entry", validManifest("non-html-entry", { entry: "app.js" }))
	await writePlugin(root, "missing-entry", validManifest("missing-entry")) // 入口文件不存在
	// 无 manifest 的目录 / 非目录条目 / 目录名不符合 id 口径的条目。
	await mkdir(join(root, "no-manifest"), { recursive: true })
	await mkdir(join(root, "NotAPlugin"), { recursive: true })
	await writeFile(join(root, "NotAPlugin", "plugin.json"), "{}", "utf8")
	await mkdir(join(root, "under_score"), { recursive: true })
	await writeFile(join(root, "under_score", "plugin.json"), "{}", "utf8")
	await writeFile(join(root, "loose-file"), "x", "utf8")

	const warnings = []
	const { base, stop } = await buildServer(root, warnings)
	try {
		const payload = await (await fetch(`${base}/api/v1/editor-plugins`)).json()
		assert.deepEqual(payload.plugins.map((plugin) => plugin.id), ["good-one"])
		const warnedIds = warnings.join("\n")
		for (const id of ["broken-json", "wrong-version", "id-mismatch", "bad-label", "abs-entry", "escape-entry", "non-html-entry", "missing-entry", "no-manifest"]) {
			assert.ok(warnedIds.includes(id), `缺少 ${id} 的告警`)
		}
		assert.ok(!warnedIds.includes("NotAPlugin") && !warnedIds.includes("under_score") && !warnedIds.includes("loose-file"), "非插件条目应静默跳过")
	} finally {
		await stop()
	}
	// 坏插件目录里的文件不可访问（未验证目录内容不公开）。
	const second = await buildServer(root)
	try {
		for (const id of ["broken-json", "id-mismatch", "no-manifest", "missing-entry"]) {
			const response = await fetch(`${second.base}/api/v1/editor-plugins/${id}/files/index.html`)
			assert.equal(response.status, 404, `${id} 的文件不应可访问`)
		}
	} finally {
		await second.stop()
	}
})

test("静态文件：统一 CSP sandbox/nosniff/ACAO；MIME 精确；OPTIONS 预检 204", async () => {
	const root = await mkdtemp(join(tmpdir(), "plugins-"))
	await writePlugin(root, "sample-map", validManifest("sample-map", { label: "SRPG 地图" }), {
		"index.html": "<!doctype html><html><body>map</body></html>",
		"assets/app.js": "export default 1",
		"assets/css/style.css": "body{color:red}",
		"assets/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
		"assets/font.ttf": "fake-font-bytes",
	})
	const { base, stop } = await buildServer(root)
	const fileUrl = (path) => `${base}/api/v1/editor-plugins/sample-map/files/${path}`
	try {
		const html = await fetch(fileUrl("index.html"))
		assert.equal(html.status, 200)
		assert.equal(html.headers.get("content-type"), "text/html; charset=utf-8")
		assert.equal(html.headers.get("content-security-policy"), SANDBOX_CSP)
		assert.equal(html.headers.get("x-content-type-options"), "nosniff")
		assert.equal(html.headers.get("access-control-allow-origin"), "*")
		assert.ok((await html.text()).includes("map"))

		const head = await fetch(fileUrl("index.html"), { method: "HEAD" })
		assert.equal(head.status, 200)
		assert.equal(head.headers.get("content-security-policy"), SANDBOX_CSP)

		// JS 模块：CSP 头不参与脚本执行，模块加载所需的 200/ACAO/MIME 均保留。
		const js = await fetch(fileUrl("assets/app.js"))
		assert.equal(js.status, 200)
		assert.equal(js.headers.get("content-type"), "text/javascript; charset=utf-8")
		assert.equal(js.headers.get("access-control-allow-origin"), "*")
		assert.equal(js.headers.get("content-security-policy"), SANDBOX_CSP)
		assert.equal(js.headers.get("x-content-type-options"), "nosniff")
		assert.equal(await js.text(), "export default 1")

		// SVG 可作为独立文档打开：同样带 CSP sandbox。
		const svg = await fetch(fileUrl("assets/logo.svg"))
		assert.equal(svg.status, 200)
		assert.equal(svg.headers.get("content-type"), "image/svg+xml")
		assert.equal(svg.headers.get("content-security-policy"), SANDBOX_CSP)
		assert.equal(svg.headers.get("access-control-allow-origin"), "*")

		const css = await fetch(fileUrl("assets/css/style.css"))
		assert.equal(css.status, 200)
		assert.equal(css.headers.get("content-type"), "text/css; charset=utf-8")
		assert.equal(css.headers.get("content-security-policy"), SANDBOX_CSP)

		const font = await fetch(fileUrl("assets/font.ttf"))
		assert.equal(font.status, 200)
		assert.equal(font.headers.get("content-type"), "font/ttf")

		const manifest = await fetch(fileUrl("plugin.json"))
		assert.equal(manifest.status, 200)
		assert.equal(manifest.headers.get("content-type"), "application/json; charset=utf-8")
		assert.equal(manifest.headers.get("content-security-policy"), SANDBOX_CSP)

		const preflight = await fetch(fileUrl("assets/app.js"), { method: "OPTIONS", headers: { "access-control-request-method": "GET" } })
		assert.equal(preflight.status, 204)
		assert.equal(preflight.headers.get("access-control-allow-origin"), "*")
		assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS")
		assert.equal(preflight.headers.get("access-control-allow-headers"), "*")
	} finally {
		await stop()
	}
})

test("路径边界：穿越/绝对/反斜杠/目录/缺失/未知插件一律 404", async () => {
	const root = await mkdtemp(join(tmpdir(), "plugins-"))
	await writePlugin(root, "sample-map", validManifest("sample-map"), {
		"index.html": "<p>map</p>",
		"assets/app.js": "export default 1",
	})
	const { base, stop } = await buildServer(root)
	const file = (path) => fetch(`${base}/api/v1/editor-plugins/sample-map/files/${path}`)
	try {
		assert.equal((await file(encodeURIComponent("../../etc/passwd"))).status, 404) // 全编码单段
		assert.equal((await file("%2e%2e/%2e%2e/etc/passwd")).status, 404) // 段级编码
		assert.equal((await file(encodeURIComponent("..%2F..%2Fsecret"))).status, 404) // 解码后含 ../
		assert.equal((await file("%2fetc%2fpasswd")).status, 404) // 解码后为绝对路径
		assert.equal((await file(encodeURIComponent("..\\..\\win.txt"))).status, 404) // 反斜杠
		assert.equal((await file("assets")).status, 404) // 目录而非文件
		assert.equal((await file("nope.js")).status, 404) // 缺失文件
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/sample-map/files`)).status, 404) // 无路径
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/sample-map/files/`)).status, 404) // 空路径段
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/ghost/files/index.html`)).status, 404) // 未知插件
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/SRPG-MAP/files/index.html`)).status, 404) // 大小写不匹配
	} finally {
		await stop()
	}
})

test("符号链接：插件目录/入口链接越界一律拒绝，目录内链接正常；坏入口不进导航", { skip: process.platform === "win32" ? "Windows 符号链接需要特权" : false }, async () => {
	const root = await mkdtemp(join(tmpdir(), "plugins-"))
	const pluginDirectory = await writePlugin(root, "sample-map", validManifest("sample-map"), { "index.html": "<p>map</p>" })
	await writeFile(join(root, "secret.txt"), "outside", "utf8")
	await symlink(join(root, "secret.txt"), join(pluginDirectory, "leak.txt"))
	await symlink(join(pluginDirectory, "index.html"), join(pluginDirectory, "alias.html"))
	// 符号链接插件目录（指向合法插件）：discovery dirent 非目录 → 拒绝。
	await symlink(pluginDirectory, join(root, "linked"))
	// entry 本身是符号链接：指向目录内文件 → 插件可用且 entryUrl 可达；
	// 指向目录外 → 真实根越界，插件不进导航列表（静态路由同样 404）。
	const innerEntryDirectory = await writePlugin(root, "inner-entry", validManifest("inner-entry", { entry: "alias-entry.html" }), {
		"real.html": "<p>inner</p>",
	})
	await symlink(join(innerEntryDirectory, "real.html"), join(innerEntryDirectory, "alias-entry.html"))
	const outsideEntryDirectory = await writePlugin(root, "outside-entry", validManifest("outside-entry", { entry: "leak.html" }))
	await symlink(join(root, "secret.txt"), join(outsideEntryDirectory, "leak.html"))
	const warnings = []
	const { base, stop } = await buildServer(root, warnings)
	try {
		const payload = await (await fetch(`${base}/api/v1/editor-plugins`)).json()
		assert.deepEqual(payload.plugins.map((plugin) => plugin.id), ["inner-entry", "sample-map"])
		assert.ok(warnings.join("\n").includes("outside-entry"), "越界入口应告警")
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/sample-map/files/leak.txt`)).status, 404)
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/sample-map/files/alias.html`)).status, 200)
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/linked/files/index.html`)).status, 404)
		const inner = await fetch(`${base}/api/v1/editor-plugins/inner-entry/files/alias-entry.html`)
		assert.equal(inner.status, 200)
		assert.ok((await inner.text()).includes("inner"))
		assert.equal((await fetch(`${base}/api/v1/editor-plugins/outside-entry/files/leak.html`)).status, 404)
	} finally {
		await stop()
	}
})

test("无插件：根目录不存在或为空都返回空列表；defaultPluginsRoot 与 database 同级", async () => {
	const missing = await buildServer(join(tmpdir(), "definitely-missing-plugins-root"))
	try {
		const response = await fetch(`${missing.base}/api/v1/editor-plugins`)
		assert.equal(response.status, 200)
		assert.deepEqual((await response.json()).plugins, [])
	} finally {
		await missing.stop()
	}

	const empty = await mkdtemp(join(tmpdir(), "plugins-empty-"))
	const second = await buildServer(empty)
	try {
		assert.deepEqual((await (await fetch(`${second.base}/api/v1/editor-plugins`)).json()).plugins, [])
	} finally {
		await second.stop()
	}

	assert.equal(defaultPluginsRoot(join("x", "y", "projects.json")), join("x", "y", "plugins"))
})

test("createApp 全链路：默认插件根随 database、平台 API 无 CORS、Origin: null 写被 403 拒绝", async () => {
	const directory = await mkdtemp(join(tmpdir(), "game-archive-plugins-"))
	const database = join(directory, "projects.json")
	const pluginsRoot = defaultPluginsRoot(database)
	await writePlugin(pluginsRoot, "sample-map", validManifest("sample-map", { label: "SRPG 地图" }), {
		"index.html": "<!doctype html><title>map</title>",
		"assets/app.js": "console.log(1)",
	})
	const server = createApp({ database }).listen(0, "127.0.0.1")
	await once(server, "listening")
	const base = `http://127.0.0.1:${server.address().port}`
	try {
		// 未显式传 pluginsRoot：默认根 = dirname(database)/plugins。
		const payload = await (await fetch(`${base}/api/v1/editor-plugins`)).json()
		assert.deepEqual(payload.plugins, [{ id: "sample-map", label: "SRPG 地图", entryUrl: "/api/v1/editor-plugins/sample-map/files/index.html" }])
		const file = await fetch(`${base}/api/v1/editor-plugins/sample-map/files/assets/app.js`)
		assert.equal(file.status, 200)
		assert.equal(file.headers.get("access-control-allow-origin"), "*")
		assert.equal(file.headers.get("content-type"), "text/javascript; charset=utf-8")
		assert.equal(file.headers.get("content-security-policy"), SANDBOX_CSP)

		// 平台 API 不配 CORS 头。
		const session = await fetch(`${base}/api/v1/session`)
		assert.equal(session.status, 200)
		assert.equal(session.headers.get("access-control-allow-origin"), null)

		// 沙箱 opaque origin（Origin: null）的简单 POST（无预检）写平台端点 → 403。
		const sandboxed = await fetch(`${base}/api/v1/projects`, {
			method: "POST",
			headers: { "content-type": "application/json", origin: "null" },
			body: JSON.stringify({ name: "沙箱写入" }),
		})
		assert.equal(sandboxed.status, 403)

		// 真实 Origin 的写请求不受影响（本地模式 201 创建成功）。
		const normal = await fetch(`${base}/api/v1/projects`, {
			method: "POST",
			headers: { "content-type": "application/json", origin: base },
			body: JSON.stringify({ name: "正常档案" }),
		})
		assert.equal(normal.status, 201)

		// 插件静态读取（GET）携带 Origin: null 不受守卫影响。
		const sandboxedRead = await fetch(`${base}/api/v1/editor-plugins/sample-map/files/index.html`, { headers: { origin: "null" } })
		assert.equal(sandboxedRead.status, 200)
		assert.equal(sandboxedRead.headers.get("access-control-allow-origin"), "*")
		assert.equal(sandboxedRead.headers.get("content-security-policy"), SANDBOX_CSP)
	} finally {
		await new Promise((done) => server.close(done))
	}
})
