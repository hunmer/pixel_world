// stages.mjs — 内置演出背景目录与预览图路由。
//
// 白名单单源在 shared/stages.mjs（与 Godot battle_backdrop.gd SCENES 对齐）。
// 预览图取游戏仓 assets/bg/ 下的既有贴图（只读）；文件名来自硬编码目录，
// 不接受任何请求参数拼接路径，resolve 后再校验仍在 bg 根内（双保险）。
// 内置舞台目录不按项目区分、不含敏感信息，与 /api/v1/session 同级公开。
import { createReadStream } from "node:fs"
import { statSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { join, resolve } from "node:path"
import express from "express"
import { STAGE_BACKDROPS, findStageBackdrop } from "../shared/stages.mjs"

export function defaultGameRoot() {
	return fileURLToPath(new URL("../../", import.meta.url))
}

const IMAGE_TYPES = { ".png": "image/png", ".webp": "image/webp" }

export function registerStageRoutes(app, { gameRoot } = {}) {
	const bgRoot = resolve(join(gameRoot ?? defaultGameRoot(), "assets", "bg"))
	const stages = express.Router()

	stages.get("/", (_request, response) => {
		response.json({
			backdrops: STAGE_BACKDROPS.map(stage => ({
				id: stage.id,
				label: stage.label,
				hasImage: stage.image !== null,
				allyCells: stage.allyCells,
				enemyCells: stage.enemyCells,
				useStageFloor: stage.useStageFloor,
			})),
		})
	})

	stages.get("/:id/image", (request, response) => {
		const stage = findStageBackdrop(request.params.id)
		if (stage === null || stage.image === null) {
			return response.status(404).json({ error: "未知的演出背景，或该舞台无预览图。" })
		}
		const filePath = resolve(join(bgRoot, stage.image))
		if (!filePath.startsWith(bgRoot)) {
			return response.status(404).json({ error: "未知的演出背景。" })
		}
		let size = 0
		try {
			size = statSync(filePath).size
		} catch {
			return response.status(404).json({ error: "预览图缺失。" })
		}
		const dot = stage.image.lastIndexOf(".")
		const contentType = IMAGE_TYPES[stage.image.slice(dot)] ?? "application/octet-stream"
		response.status(200)
		response.setHeader("Content-Type", contentType)
		response.setHeader("Content-Length", String(size))
		response.setHeader("Cache-Control", "public, max-age=86400")
		createReadStream(filePath).pipe(response)
	})

	app.use("/api/v1/stages", stages)
}
