// stages.mjs — 内置演出背景目录与预览图路由。
//
// 白名单单源在 shared/stages.mjs（与 Godot battle_backdrop.gd SCENES 对齐）。
// 预览图读取内置档案种子内容；文件名只来自硬编码目录。
// 内置舞台目录不按项目区分、不含敏感信息，与 /api/v1/session 同级公开。
import { createReadStream, statSync } from "node:fs"
import { isAbsolute, relative, resolve, sep } from "node:path"
import express from "express"
import { STAGE_BACKDROPS, findStageBackdrop } from "../shared/stages.mjs"
import { BUILTIN_CONTENT_ROOT } from "../game-paths.mjs"

const IMAGE_TYPES = { ".png": "image/png", ".webp": "image/webp" }

export function registerStageRoutes(app, { contentRoot = BUILTIN_CONTENT_ROOT } = {}) {
	const bgRoot = resolve(contentRoot, "bg")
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

	stages.get("/:id/:slot", (request, response) => {
		const stage = findStageBackdrop(request.params.id)
		const slot = request.params.slot
		const filename = ["image", "canopy_mask", "foreground_grass_mask"].includes(slot) && stage?.[slot]
		if (!filename) {
			return response.status(404).json({ error: "未知的演出背景，或该舞台无预览图。" })
		}
		const filePath = resolve(bgRoot, filename)
		const relativePath = relative(bgRoot, filePath)
		if (isAbsolute(relativePath) || relativePath === ".." || relativePath.startsWith(`..${sep}`)) {
			return response.status(404).json({ error: "未知的演出背景。" })
		}
		let size = 0
		try {
			const stat = statSync(filePath)
			if (!stat.isFile()) return response.status(404).json({ error: "预览图缺失。" })
			size = stat.size
		} catch {
			return response.status(404).json({ error: "预览图缺失。" })
		}
		const dot = filename.lastIndexOf(".")
		const contentType = IMAGE_TYPES[filename.slice(dot)] ?? "application/octet-stream"
		response.status(200)
		response.setHeader("Content-Type", contentType)
		response.setHeader("Content-Length", String(size))
		response.setHeader("Cache-Control", "public, max-age=86400")
		createReadStream(filePath).on("error", (error) => response.destroy(error)).pipe(response)
	})

	app.use("/api/v1/stages", stages)
}
