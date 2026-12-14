import { randomUUID } from "node:crypto"
import { existsSync, readdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import express from "express"
import { BUILTIN_CONTENT_ROOT, BUILTIN_PROJECT_ROOT, BUILTIN_TERRAIN_ROOT } from "../game-paths.mjs"
import { defaultMapsRoot, registerMapRoutes } from "./maps.mjs"
import { registerMapBundleSeedRoute } from "./map-bundle-seed.mjs"
import { registerLevelRoutes } from "./levels.mjs"
import { registerStoryRoutes } from "./story.mjs"
import { defaultReleasesRoot, registerReleaseRoutes } from "./releases.mjs"
import { registerContentRoutes } from "./content_routes.mjs"
import { defaultAssetsRoot, registerAssetRoutes } from "./assets.mjs"
import { registerStageRoutes } from "./stages.mjs"
import { registerMediaRoutes } from "./media-library.mjs"
import { defaultResourcesRoot, registerResourceTreeRoutes } from "./resource-tree.mjs"
import { defaultPluginsRoot, registerEditorPluginRoutes } from "./editor-plugins.mjs"
import { createLocalGenerator, registerGenerationRoutes } from "./generations.mjs"
import { createLiveSync } from "./live-sync.mjs"
import { createProjectChanges } from "./project-changes.mjs"
import { createStateStore, createUser, findUserById } from "./state.mjs"
import { createAccessGuard } from "./access.mjs"
import { movePathsToTrash } from "./trash.mjs"
import { createGodotStagePreview, createGodotEffectPreview, createGodotPreview, createGodotStoryPreview, resolveGodotProject } from "./godot-preview.mjs"

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isUUID(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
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

export function createApp({
	database,
	webRoot,
	mapsRoot,
	releasesRoot,
	assetsRoot,
	resourcesRoot,
	pluginsRoot,
	gameRoot = resolveGodotProject(),
	godotBin,
	launchMapPreview,
	launchStoryPreview,
	launchEffectPreview,
	launchStagePreview,
	seedContentRoot,
	seedTerrainRoot = BUILTIN_TERRAIN_ROOT,
	access,
	generator,
	// 删除档案时把数据目录移入系统回收站的实现；测试注入替身避免污染真实回收站。
	moveToTrash = movePathsToTrash,
}) {
  const app = express()
  app.disable("x-powered-by")

  const mapsDirectory = mapsRoot ?? defaultMapsRoot(database)
  const assetsDirectory = assetsRoot ?? defaultAssetsRoot(database)
  const resourcesDirectory = resourcesRoot ?? defaultResourcesRoot(database)
  const releaseDirectory = releasesRoot ?? defaultReleasesRoot(database)
  const pluginsDirectory = pluginsRoot ?? defaultPluginsRoot(database)
  const builtinContentRoot = seedContentRoot ?? BUILTIN_CONTENT_ROOT

  // 实时本地视图：草稿/素材/发布写入成功后即时重建 releases/<pid>/live/manifest.json
  //（本地同步模式的 Godot 端优先读取；失败仅告警，不影响保存响应）。
  const live = createLiveSync({
    resourcesRoot: resourcesDirectory,
    releasesRoot: releaseDirectory,
    mapsRoot: mapsDirectory,
    assetsRoot: assetsDirectory,
  })

  // P5 事务状态：档案/账号/权限集中于单状态文件，原子替换提交（见 state.mjs）。
  // 旧单机档案（顶层数组）在启动时自动迁移，原文件语义升级为 v1 状态对象。
  const store = createStateStore(database)
  const guard = createAccessGuard({ store, mode: access })
  const projectExists = (id) => store.read().projects.some((project) => project.id === id)
  const findProject = (id) => store.read().projects.find((project) => project.id === id) ?? null
  // 权限钩子：本地模式恒放行（零回归），账号模式按作者/协作者矩阵判定。
  const authorize = { write: guard.requireWrite, preview: guard.requirePreview }
  const projectChanges = createProjectChanges({
    identify: guard.identify,
    canPreview(projectId, user) {
      const project = findProject(projectId)
      return Boolean(project && (guard.mode === "local" || guard.isMember(project, user)))
    },
  })
  app.projectChanges = projectChanges

  // 沙箱写防护：sandbox iframe 的 opaque origin（Origin: null）可用“简单请求”
  // （经典 fetch/表单 POST，不触发 CORS 预检）直打平台写端点——CORS 只拦响应
  // 读取，拦不住副作用。任何 /api/v1 业务路由之前，对携带
  // Origin: null 的非 GET/HEAD/OPTIONS 请求一律 403；插件受控静态读取与携带
  // 真实 Origin 的前端写请求不受影响。
  app.use((request, response, next) => {
    const method = request.method
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next()
    if (request.headers.origin === "null") {
      return response.status(403).json({ error: "沙箱页面不允许调用平台写接口。" })
    }
    next()
  })

  registerEditorPluginRoutes(app, { pluginsRoot: pluginsDirectory, projectExists, authorize })

  // 地图草稿路由必须先于 /api/v1 的 16KB 解析器注册：地图负载走独立上限（见 maps.mjs）。
  registerMapRoutes(app, {
    mapsRoot: mapsDirectory,
    assetsRoot: assetsDirectory,
    launchMapPreview: launchMapPreview ?? createGodotPreview({ gameRoot, godotBin, assetsRoot: assetsDirectory }),
    projectExists,
    authorize,
    live,
    projectChanges,
  })

  // 生成任务路由必须在素材路由之前注册：
  // GET /assets/generations 是字面段，晚注册会被 /assets/:assetId 抢占。
  registerGenerationRoutes(app, {
    assetsRoot: assetsDirectory,
    projectExists,
    authorize,
    generator: generator ?? createLocalGenerator(),
    live,
  })

  // 素材路由也在 16KB 解析器之前：blob 上传走 raw 32MB，描述符/引用校验自带解析器。
  registerAssetRoutes(app, {
    assetsRoot: assetsDirectory,
    contentRoot: builtinContentRoot,
    projectExists,
    authorize,
    live,
    launchStagePreview: launchStagePreview ?? createGodotStagePreview({ gameRoot, godotBin, assetsRoot: assetsDirectory }),
    launchEffectPreview: launchEffectPreview ?? createGodotEffectPreview({ gameRoot, godotBin }),
  })

  // 关卡路由同样在 16KB 解析器之前：关卡负载走独立上限（见 levels.mjs）。
  registerLevelRoutes(app, {
    assetsRoot: assetsDirectory,
    mapsRoot: mapsDirectory,
    projectExists,
    authorize,
    live,
  })

  // 故事分支路由同样在 16KB 解析器之前：连线档案负载走独立上限（见 story.mjs）。
  // 源目录固定为项目内 <projectId>/story/captions（网页导入建立），不读外部目录。
  registerStoryRoutes(app, {
    live,
    assetsRoot: assetsDirectory,
    mapsRoot: mapsDirectory,
    resourcesRoot: resourcesDirectory,
    launchStoryPreview: launchStoryPreview ?? createGodotStoryPreview({ gameRoot, godotBin }),
    projectExists,
    authorize,
  })

  // 地图包图片使用独立原始负载上限，先于全局 JSON 解析器注册。
  registerMapBundleSeedRoute(app, {
    contentRoot: builtinContentRoot,
    terrainRoot: seedTerrainRoot,
    projectExists,
    authorize,
  })

  // 内置演出背景目录/预览图：只读公开端点（白名单单源 shared/stages.mjs）。
  registerStageRoutes(app, { contentRoot: builtinContentRoot })

  // 内置媒体目录（只读浏览/预览）：仅固定档案，数据源 seed content 的
  // media_manifest.json（与播种根 STUDIO_SEED_CONTENT 同根；无清单即空目录）。
  registerMediaRoutes(app, {
    contentRoot: builtinContentRoot,
    // 缩略图缓存按内容寻址共用素材库 thumbs 目录（assetsRoot 为 null 时 media 缩略图端点回退原字节）。
    assetsRoot: assetsDirectory,
    projectExists,
    authorize,
  })

  // 统一资源树：official/ 前缀映射内置播种根（可写，全局共享），其余映射
  // <数据目录>/resources/<projectId>/。文件端点收原始字节/超大 JSON，必须先于
  // 全局 16KB JSON 解析器注册（与 assets 原始上传端点同款约束）。
  registerResourceTreeRoutes(app, {
    resourcesRoot: resourcesDirectory,
    officialRoot: builtinContentRoot,
    assetsRoot: assetsDirectory,
    projectExists,
    authorize,
  })

  // 通用签名内容发布（P5）：路由树自带请求体解析器（declare 8MB / blob 256MB），
  // 必须挂在全局 16KB JSON 解析器之前——body-parser 以 req._body 跳过已解析体，
  // 反过来（全局解析器在前）会把大 declare 体拒绝为 413。
  registerContentRoutes(app, {
    releasesRoot: releaseDirectory,
    projectExists,
    findProject,
    authorize,
  })

  app.use("/api/v1", express.json({ limit: "16kb" }))

  // 发布路由复用草稿存储读取信封；请求体只有 mapId 与 revision，16KB 上限足够。
  // 发布同时从项目素材库固化依赖快照，因此需要 assetsRoot。
  registerReleaseRoutes(app, {
    resourcesRoot: resourcesDirectory,
    releasesRoot: releaseDirectory,
    mapsRoot: mapsDirectory,
    assetsRoot: assetsDirectory,
    projectExists,
    findProject,
    authorize,
    live,
  })

  app.get("/api/v1/session", (request, response) => {
    const user = guard.identify(request)
    response.json({
      mode: guard.mode,
      user: user ? { id: user.id, name: user.name } : null,
    })
  })

  // 账号注册：仅账号模式开放；token 一次性返回，库中只存哈希。
  app.post("/api/v1/users", (request, response) => {
    if (guard.mode !== "accounts") {
      return response.status(403).json({ error: "本地模式无需账号；设置 STUDIO_ACCESS=accounts 启用账号与协作。" })
    }
    const name = isPlainObject(request.body) && typeof request.body.name === "string" ? request.body.name.trim() : ""
    if (!name || name.length > 40) {
      return response.status(400).json({ error: "账号名称需要 1 至 40 个字符。", path: "name" })
    }
    const { user, token } = createUser(name)
    store.transaction((state) => state.users.push(user))
    response.status(201).json({ id: user.id, name, token })
  })

  app.get("/api/v1/projects", (_request, response) => {
    const projects = store.read().projects
    response.json({ projects: projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) })
  })

  app.get("/api/v1/projects/:id/storage", (request, response) => {
    const { id } = request.params
    if (!projectExists(id)) return response.status(404).json({ error: "找不到游戏档案。" })
    if (!guard.requireOwner(request, response, id)) return

    const databasePath = resolve(database)
    response.set("Cache-Control", "no-store").json({
      dataRoot: dirname(databasePath),
      database: databasePath,
      maps: resolve(mapsDirectory, id, "maps"),
      levels: resolve(mapsDirectory, id, "levels"),
      assets: resolve(assetsDirectory),
      resources: resolve(resourcesDirectory, id),
      releases: resolve(releaseDirectory, id),
      godot: gameRoot,
    })
  })

  app.post("/api/v1/projects", (request, response) => {
    if (guard.mode === "accounts") {
      const user = guard.identify(request)
      if (!user) return response.status(401).json({ error: "需要登录后才能创建游戏档案。" })
    }
    const details = projectDetails(request.body)
    if (details.error) return response.status(400).json(details)

    // 可选显式 id：供内置内容播种迁入固定 UUID 档案（seed-builtin.mjs）；
    // 普通前端不传 id 时行为不变（服务端生成随机 UUID）。
    const explicitId = isPlainObject(request.body) ? request.body.id : undefined
    if (explicitId !== undefined && !isUUID(typeof explicitId === "string" ? explicitId : "")) {
      return response.status(400).json({ error: "id 必须是 UUID。", path: "id" })
    }
    if (explicitId !== undefined && projectExists(explicitId)) {
      return response.status(409).json({ error: "档案已存在。", path: "id" })
    }

    const now = new Date().toISOString()
    const project = {
      id: explicitId ?? randomUUID(),
      ...details,
      createdAt: now,
      updatedAt: now,
      // 账号模式下创建者即作者；本地模式不加权限字段，响应形状与 P1–P4 一致。
      ...(guard.mode === "accounts"
        ? { ownerId: guard.identify(request).id, collaborators: [] }
        : {}),
    }
    store.transaction((state) => state.projects.push(project))
    response.status(201).json({ project })
  })

  app.patch("/api/v1/projects/:id", (request, response) => {
    const existing = findProject(request.params.id)
    if (!existing) return response.status(404).json({ error: "找不到游戏档案。" })
    if (!guard.requireWrite(request, response, existing.id)) return

    const details = projectDetails({ name: existing.name, description: existing.description, ...request.body })
    if (details.error) return response.status(400).json(details)

    // 修改在事务内作用于 staged 副本：写盘失败时内存与磁盘都不残留。
    const project = store.transaction((state) => {
      const target = state.projects.find((candidate) => candidate.id === existing.id)
      if (!target) return null
      Object.assign(target, details, { updatedAt: new Date().toISOString() })
      return target
    })
    if (!project) return response.status(404).json({ error: "找不到游戏档案。" })
    response.json({ project })
  })

  // 迁移档案认领：账号模式下 ownerId 为 null 的旧档案先到先得。
  app.post("/api/v1/projects/:id/claim", (request, response) => {
    if (guard.mode !== "accounts") {
      return response.status(403).json({ error: "本地模式无需认领；设置 STUDIO_ACCESS=accounts 启用账号与协作。" })
    }
    const user = guard.identify(request)
    if (!user) return response.status(401).json({ error: "需要登录后才能认领档案。" })
    const project = findProject(request.params.id)
    if (!project) return response.status(404).json({ error: "找不到游戏档案。" })
    if (project.ownerId !== null && project.ownerId !== undefined) {
      return response.status(409).json({ error: "档案已被认领。" })
    }
    // 认领写在事务内的 staged 副本上；响应使用事务返回值（发布后的新对象）。
    const claimed = store.transaction((state) => {
      const target = state.projects.find((candidate) => candidate.id === project.id)
      if (!target) return null
      target.ownerId = user.id
      if (!Array.isArray(target.collaborators)) target.collaborators = []
      return target
    })
    if (!claimed) return response.status(404).json({ error: "找不到游戏档案。" })
    response.json({ project: claimed })
  })

  // 协作者管理：全量替换，仅作者。
  app.put("/api/v1/projects/:id/collaborators", (request, response) => {
    if (guard.mode !== "accounts") {
      return response.status(403).json({ error: "本地模式无协作者；设置 STUDIO_ACCESS=accounts 启用账号与协作。" })
    }
    const project = findProject(request.params.id)
    if (!project) return response.status(404).json({ error: "找不到游戏档案。" })
    if (!guard.requireOwner(request, response, project.id)) return

    const body = isPlainObject(request.body) ? request.body : {}
    if (!Array.isArray(body.userIds)) {
      return response.status(400).json({ error: "userIds 必须是账号 ID 数组。", path: "userIds" })
    }
    const seen = new Set()
    for (const [index, userId] of body.userIds.entries()) {
      if (!isUUID(typeof userId === "string" ? userId : "")) {
        return response.status(400).json({ error: "userIds 每项必须是账号 UUID。", path: `userIds[${index}]` })
      }
      if (userId === project.ownerId) {
        return response.status(400).json({ error: "作者不能同时是协作者。", path: `userIds[${index}]` })
      }
      if (!findUserById(store.read(), userId)) {
        return response.status(400).json({ error: `账号不存在：${userId}`, path: `userIds[${index}]` })
      }
      seen.add(userId)
    }
    // 协作者全量替换同样落在 staged 副本上；响应用事务返回值。
    const collaborators = store.transaction((state) => {
      const target = state.projects.find((candidate) => candidate.id === project.id)
      if (!target) return null
      target.collaborators = [...seen]
      return target.collaborators
    })
    if (!collaborators) return response.status(404).json({ error: "找不到游戏档案。" })
    response.json({ projectId: project.id, collaborators })
  })

  // 删除档案：仅作者（本地模式放行）。四个数据目录（草稿+故事 / 素材库 / 资源 /
  // 发布，均在各自根的 <projectId>/ 下）先全部移入系统回收站，成功后才从状态文件
  // 移除档案记录——宁可残留磁盘目录也不静默永久删除；共享的 blobs/thumbs 不动。
  // 内置播种档案被删除后不会被自动补种（启动播种默认关闭，见 index.mjs
  // 的 STUDIO_SEED_BUILTIN 开关说明）。固定档案的 content/ 和 terrain/ 仍供
  // Godot 源码模式与显式播种读取，删除档案时保留这两个素材目录。
  app.delete("/api/v1/projects/:id", async (request, response) => {
    const project = findProject(request.params.id)
    if (!project) return response.status(404).json({ error: "找不到游戏档案。" })
    if (!guard.requireOwner(request, response, project.id)) return

    let trashed = []
    try {
      const paths = [mapsDirectory, assetsDirectory, resourcesDirectory, releaseDirectory]
        .map((root) => resolve(root, project.id))
        .filter((path) => existsSync(path))
        .flatMap((path) => {
          if (path !== BUILTIN_PROJECT_ROOT) return [path]
          return readdirSync(path).map((name) => resolve(path, name))
            .filter((entry) => entry !== BUILTIN_CONTENT_ROOT && entry !== BUILTIN_TERRAIN_ROOT)
        })
      trashed = await moveToTrash(paths)
    } catch (error) {
      console.error(error)
      return response.status(500).json({ error: `档案数据移入回收站失败：${error.message}` })
    }

    // 记录移除前先广播删除事件：订阅者的预览权限检查仍能通过，事件送达即断开。
    projectChanges.publish(project.id, { resource: "projects", id: project.id, action: "deleted" })
    const removed = store.transaction((state) => {
      const index = state.projects.findIndex((candidate) => candidate.id === project.id)
      if (index < 0) return false
      state.projects.splice(index, 1)
      return true
    })
    if (!removed) return response.status(404).json({ error: "找不到游戏档案。" })
    response.json({ deleted: true, trashed })
  })

  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "找不到 API 路径。" })
  })
  if (webRoot) app.use(express.static(webRoot))

  // 挂载实时视图同步器（启动自愈/测试断言用；路由内的即时重建走闭包引用）。
  app.live = live

  app.use((error, _request, response, _next) => {
    if (error.type === "entity.parse.failed") return response.status(400).json({ error: "请求 JSON 格式错误。" })
    if (error.type === "entity.too.large") return response.status(413).json({ error: "请求内容过大。" })
    console.error(error)
    response.status(500).json({ error: "无法读写档案，请检查服务器日志。" })
  })

  return app
}
