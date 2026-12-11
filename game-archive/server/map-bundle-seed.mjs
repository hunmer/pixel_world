import { randomUUID } from "node:crypto"
import { linkSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import express from "express"

export const defaultSeedTerrainRoot = fileURLToPath(new URL("./seed/terrain/", import.meta.url))

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PNG_HEADER = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")

function validName(name) {
  return typeof name === "string" && /^[a-z0-9_-][a-z0-9_.-]{0,127}$/i.test(name) &&
    !name.endsWith(".") && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name)
}

function seedDestination(contentRoot, terrainRoot, kind, id, file) {
  if (!validName(id)) return null
  if (kind === "building" && file === "sheet.png") return [contentRoot, "buildings", id, file]
  if (kind === "terrain" && file === "tile.png") return [terrainRoot, `${id}.png`]
  if (kind === "reference" && validName(file) && file.endsWith(".png")) return [terrainRoot, "maps", id, file]
  return null
}

function ensureDirectory(path) {
  try {
    mkdirSync(path)
  } catch (error) {
    if (error.code !== "EEXIST") throw error
  }
  if (!lstatSync(path).isDirectory()) throw new Error(`无法写入种子目录：${path}`)
}

function saveSeedFile([root, ...parts], bytes) {
  mkdirSync(root, { recursive: true })
  ensureDirectory(root)
  let directory = root
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part)
    ensureDirectory(directory)
  }
  const path = join(directory, parts.at(-1))
  const temporary = join(directory, `.map-import-${randomUUID()}.tmp`)
  try {
    writeFileSync(temporary, bytes, { flag: "wx" })
    // 原子发布文件。并发导入同一路径时，仅复用内容完全相同的图片。
    try {
      linkSync(temporary, path)
      return "written"
    } catch (error) {
      if (error.code !== "EEXIST") throw error
      const existing = lstatSync(path)
      return existing.isFile() && existing.size === bytes.length && readFileSync(path).equals(bytes)
        ? "reused"
        : "conflict"
    }
  } finally {
    rmSync(temporary, { force: true })
  }
}

export function registerMapBundleSeedRoute(app, { contentRoot, terrainRoot, projectExists, authorize }) {
  app.put("/api/v1/projects/:projectId/map-bundle-seed/:kind/:id/:file",
    (request, response, next) => {
      const { projectId } = request.params
      if (!UUID_PATTERN.test(projectId) || !projectExists(projectId)) {
        return response.status(404).json({ error: "找不到游戏档案。" })
      }
      if (authorize.write(request, response, projectId)) next()
    },
    express.raw({ type: "image/png", limit: "32mb" }),
    (request, response) => {
      const { kind, id, file } = request.params
      const destination = seedDestination(contentRoot, terrainRoot, kind, id, file)
      if (!destination) return response.status(400).json({ error: "地图包素材名称无效。" })
      const bytes = request.body
      if (!Buffer.isBuffer(bytes) || bytes.length < 33 || !bytes.subarray(0, 16).equals(PNG_HEADER) ||
          !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)) {
        return response.status(400).json({ error: "地图包素材必须是有效的 PNG。" })
      }
      const result = saveSeedFile(destination, bytes)
      if (result === "conflict") {
        return response.status(409).json({ error: `种子目录已有内容不同的文件：${destination.slice(1).join("/")}。` })
      }
      // 201 必须带 JSON body：sendStatus(201) 会发送 "Created" 纯文本，
      // CLI 与按 JSON 解析的客户端会失败（204 的 body 会被 HTTP 层丢弃，可保持 sendStatus）。
      return result === "written"
        ? response.status(201).json({ reused: false })
        : response.sendStatus(204)
    })
}
