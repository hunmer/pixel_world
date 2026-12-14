import test from "node:test"
import assert from "node:assert/strict"
import { once } from "node:events"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mkdtemp } from "node:fs/promises"
import express from "express"
import { createApp } from "./app.mjs"
import { registerStageRoutes } from "./stages.mjs"
import { STAGE_BACKDROP_IDS } from "../shared/stages.mjs"

// 直接装配路由（不依赖项目库），用真实 HTTP 监听。
async function buildServer(contentRoot) {
	const app = express()
	registerStageRoutes(app, { contentRoot })
	const server = app.listen(0, "127.0.0.1")
	await once(server, "listening")
	return { base: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise(done => server.close(done)) }
}

test("目录端点返回五舞台与站位语义", async () => {
	const { base, stop } = await buildServer()
	try {
		const response = await fetch(`${base}/api/v1/stages/`)
		const payload = await response.json()
		assert.equal(response.status, 200)
		assert.equal(payload.backdrops.length, 5)
		assert.deepEqual(payload.backdrops.map(stage => stage.id), STAGE_BACKDROP_IDS)
		const grove = payload.backdrops.find(stage => stage.id === "ancient_grove")
		assert.deepEqual(grove.allyCells[0], [-3, 0])
		assert.deepEqual(grove.enemyCells[0], [3, 0])
		assert.equal(grove.hasImage, true)
		const original = payload.backdrops.find(stage => stage.id === "original")
		assert.equal(original.hasImage, false)
		assert.equal(original.useStageFloor, true)
	} finally {
		await stop()
	}
})

test("预览图端点：白名单文件 200、original/未知/注入 404", async () => {
	const { base, stop } = await buildServer()
	try {
		const flower = await fetch(`${base}/api/v1/stages/flower_meadow/image`)
		assert.equal(flower.status, 200)
		assert.equal(flower.headers.get("content-type"), "image/png")
		assert.ok((await flower.arrayBuffer()).byteLength > 1000, "应有真实图片字节")

		const pine = await fetch(`${base}/api/v1/stages/pine_clearing/image`)
		assert.equal(pine.status, 200)
		assert.equal(pine.headers.get("content-type"), "image/webp")

		for (const slot of ["canopy_mask", "foreground_grass_mask"]) {
			const mask = await fetch(`${base}/api/v1/stages/pine_clearing/${slot}`)
			assert.equal(mask.status, 200)
			assert.equal(mask.headers.get("content-type"), "image/png")
		}
		assert.equal((await fetch(`${base}/api/v1/stages/pine_clearing/label`)).status, 404)
		assert.equal((await fetch(`${base}/api/v1/stages/original/image`)).status, 404)
		assert.equal((await fetch(`${base}/api/v1/stages/nope/image`)).status, 404)
		// encodeURI 后的路径注入同样只走白名单查找。
		assert.equal((await fetch(`${base}/api/v1/stages/${encodeURIComponent("../../etc/passwd")}/image`)).status, 404)
		assert.equal((await fetch(`${base}/api/v1/stages/battle_flower_meadow.png/image`)).status, 404)
	} finally {
		await stop()
	}
})

test("缺图目录给 404 而不是 500；createApp 全链路可拉目录", async () => {
	const { base, stop } = await buildServer("/nonexistent-game-root")
	try {
		assert.equal((await fetch(`${base}/api/v1/stages/flower_meadow/image`)).status, 404)
	} finally {
		await stop()
	}

	const directory = await mkdtemp(join(tmpdir(), "stages-app-"))
	const server = createApp({ database: join(directory, "projects.json") }).listen(0, "127.0.0.1")
	await once(server, "listening")
	try {
		const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/stages/`)
		assert.equal(response.status, 200)
		assert.equal((await response.json()).backdrops.length, 5)
	} finally {
		await new Promise(done => server.close(done))
	}
})
