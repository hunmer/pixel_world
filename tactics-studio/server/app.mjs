import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import express from "express"
import { defaultMapsRoot, registerMapRoutes } from "./maps.mjs"

function readProjects(filename) {
  try {
    return JSON.parse(readFileSync(filename, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return []
    throw error
  }
}

function saveProjects(filename, projects) {
  mkdirSync(dirname(filename), { recursive: true })
  const temporary = filename + ".tmp"
  writeFileSync(temporary, JSON.stringify(projects, null, 2) + "\n", { mode: 0o600 })
  renameSync(temporary, filename)
}

function projectDetails(body) {
  const name = typeof body?.name === "string" ? body.name.trim() : ""
  const description = typeof body?.description === "string" ? body.description.trim() : ""
  if (!name || name.length > 80) return { error: "名称需要 1 至 80 个字符。" }
  if (description.length > 280 || (body.description !== undefined && typeof body.description !== "string")) {
    return { error: "简介最多 280 个字符。" }
  }
  return { name, description }
}

export function createApp({ database, webRoot, mapsRoot }) {
  const app = express()
  app.disable("x-powered-by")

  // 地图草稿路由必须先于 /api/v1 的 16KB 解析器注册：地图负载走独立上限（见 maps.mjs）。
  registerMapRoutes(app, {
    mapsRoot: mapsRoot ?? defaultMapsRoot(database),
    projectExists: (id) => readProjects(database).some((project) => project.id === id),
  })

  app.use("/api/v1", express.json({ limit: "16kb" }))

  app.get("/api/v1/projects", (_request, response) => {
    const projects = readProjects(database)
    response.json({ projects: projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) })
  })

  app.post("/api/v1/projects", (request, response) => {
    const details = projectDetails(request.body)
    if (details.error) return response.status(400).json(details)

    const projects = readProjects(database)
    const now = new Date().toISOString()
    const project = { id: randomUUID(), ...details, createdAt: now, updatedAt: now }
    projects.push(project)
    saveProjects(database, projects)
    response.status(201).json({ project })
  })

  app.patch("/api/v1/projects/:id", (request, response) => {
    const projects = readProjects(database)
    const project = projects.find(({ id }) => id === request.params.id)
    if (!project) return response.status(404).json({ error: "找不到游戏档案。" })

    const details = projectDetails({ name: project.name, description: project.description, ...request.body })
    if (details.error) return response.status(400).json(details)

    Object.assign(project, details, { updatedAt: new Date().toISOString() })
    saveProjects(database, projects)
    response.json({ project })
  })

  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "找不到 API 路径。" })
  })
  if (webRoot) app.use(express.static(webRoot))

  app.use((error, _request, response, _next) => {
    if (error.type === "entity.parse.failed") return response.status(400).json({ error: "请求 JSON 格式错误。" })
    if (error.type === "entity.too.large") return response.status(413).json({ error: "请求内容过大。" })
    console.error(error)
    response.status(500).json({ error: "无法读写档案，请检查服务器日志。" })
  })

  return app
}
