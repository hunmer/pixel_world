// generations.mjs — P5 素材生成任务与草稿库接入：
// 可注入生成适配器 + 确定性本地合成入口；任务提交、状态、失败与重试；
// 结果经 probe→校验→内容寻址 blob→描述符入库（与手工上传同一通道）。
// 默认适配器纯本地合成（无网络、不消耗第三方额度）；第三方适配器必须由
// 宿主显式注入 createApp({ generator })，服务端不会自动调用任何外部服务。
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { deflateSync } from "node:zlib"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import express from "express"
import {
  ASSET_KINDS,
  normalizeDescriptor,
  PURE_DESCRIPTOR_KINDS,
  probeImage,
  readLibrary,
  storeBlob,
  upsertAsset,
  validateAssetDescriptor,
} from "./assets.mjs"
import { ensureThumbnail } from "./thumbnails.mjs"

const TASKS_VERSION = 1
const MAX_PROMPT_LENGTH = 500
const MAX_COUNT = 8
const TASK_NOT_FOUND = "找不到生成任务。"

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isInteger(value) {
  return Number.isInteger(value)
}

function fail(message, path) {
  return { error: message, path }
}

// ---- 任务档案（按项目隔离） ---------------------------------------------------

function tasksPath(assetsRoot, projectId) {
  return join(assetsRoot, projectId, "generations.json")
}

function readTasks(assetsRoot, projectId) {
  try {
    const parsed = JSON.parse(readFileSync(tasksPath(assetsRoot, projectId), "utf8"))
    if (isPlainObject(parsed) && Array.isArray(parsed.tasks)) return parsed
  } catch (error) {
    if (error.code !== "ENOENT") throw error
  }
  return { version: TASKS_VERSION, tasks: [] }
}

function saveTasks(assetsRoot, projectId, tasks) {
  const path = tasksPath(assetsRoot, projectId)
  mkdirSync(dirname(path), { recursive: true })
  const temporary = path + ".tmp"
  writeFileSync(temporary, JSON.stringify(tasks, null, "\t") + "\n", { mode: 0o600 })
  renameSync(temporary, path)
}

function updateTask(assetsRoot, projectId, taskId, mutate) {
  const tasks = readTasks(assetsRoot, projectId)
  const task = tasks.tasks.find((candidate) => candidate.id === taskId)
  if (!task) return null
  const result = mutate(task)
  if (result !== false) {
    task.updated_ms = Date.now()
    saveTasks(assetsRoot, projectId, tasks)
  }
  return task
}

// 对外形状：隐藏内部字段（generator_id 折叠为 generator:{id}）。
function publicTask(task) {
  const { generator_id, ...rest } = task
  return { ...rest, generator: { id: generator_id } }
}

// ---- 确定性本地合成适配器 -----------------------------------------------------

// 标准 PNG 编码（RGBA 8bit，无第三方依赖；CRC32 查表 + zlib.deflateSync）。
const CRC_TABLE = new Int32Array(256)
for (let n = 0; n < 256; n += 1) {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c
}

function crc32(buffer) {
  let crc = -1
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ -1) >>> 0
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, "ascii")
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4, 8), data])), 0)
  return Buffer.concat([head, data, checksum])
}

function encodePng(width, height, pixelAt) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type: RGBA
  const raw = Buffer.alloc(height * (1 + width * 4))
  let offset = 0
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0 // filter: none
    offset += 1
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelAt(x, y)
      raw[offset] = r
      raw[offset + 1] = g
      raw[offset + 2] = b
      raw[offset + 3] = a
      offset += 4
    }
  }
  const idat = deflateSync(raw)
  return Buffer.concat([signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))])
}

const LOCAL_SIZES = {
  terrain: [32, 32],
  plant: [16, 16],
  building: [64, 16], // 四方向精灵图：宽 = 高 × 4
  character: [64, 64],
}

function hashOf(text) {
  return createHash("sha256").update(text).digest()
}

// 本地合成：由 (kind, prompt, seed, index) 决定颜色与图案，同一输入恒同一字节。
function synthesizeLocalAsset(kind, prompt, seed, index) {
  const [width, height] = LOCAL_SIZES[kind]
  const digest = hashOf(`${kind}|${prompt}|${seed}|${index}`)
  const [baseR, baseG, baseB] = [digest[0], digest[1], digest[2]]
  const shift = digest[3] % 7
  const bytes = encodePng(width, height, (x, y) => {
    // 棋盘底纹 + 对角亮带，保证图片随输入变化且可辨识。
    const checker = (x + y) % 2 === 0 ? 12 : -12
    const band = (x + y + shift * 3) % 9 < 2 ? 56 : 0
    const clamp = (value) => Math.max(0, Math.min(255, value))
    return [clamp(baseR + checker + band), clamp(baseG + checker + band), clamp(baseB + checker), 255]
  })
  const name = `${prompt.slice(0, 20)} · 本地合成 ${index + 1}`
  const descriptor = {
    kind,
    name,
    image: `local://${seed}/${index}`,
    tags: ["generated", "local"],
  }
  if (kind === "plant" || kind === "character") {
    descriptor.render = { pivot: { x: 0.5, y: 1 }, scale: 1 }
  }
  if (kind === "building") {
    descriptor.render = { footprint: { w: 1, h: 1 } }
  }
  if (kind === "character") {
    descriptor.animation = { frame_width: width, frame_height: height }
  }
  return { descriptor, bytes }
}

// 确定性本地适配器：无网络调用、不消耗第三方额度，测试与本地开发的默认入口。
export function createLocalGenerator() {
  return {
    id: "local-deterministic",
    async generate({ kind, prompt, count, seed }) {
      const assets = []
      for (let index = 0; index < count; index += 1) {
        assets.push(synthesizeLocalAsset(kind, prompt, seed, index))
      }
      return { assets }
    },
  }
}

// ---- 任务执行 -----------------------------------------------------------------

// 每项目串行队列：任务执行段互斥，避免并发写任务档案与素材库的读改写竞态。
const executionQueues = new Map()

function runExclusive(key, job) {
  const previous = executionQueues.get(key) ?? Promise.resolve()
  const next = previous.then(job, job)
  executionQueues.set(key, next.finally(() => {
    if (executionQueues.get(key) === next) executionQueues.delete(key)
  }))
  return next
}

function generatedAssetId(taskId, index) {
  return `gen.${taskId.replaceAll("-", "").slice(0, 10)}.${index + 1}`
}

async function executeTask(assetsRoot, projectId, taskId, generator, live) {
  updateTask(assetsRoot, projectId, taskId, (task) => {
    if (task.status !== "queued") return false
    task.status = "running"
  })

  let task = readTasks(assetsRoot, projectId).tasks.find((candidate) => candidate.id === taskId)
  if (!task || task.status !== "running") return
  const request = {
    projectId,
    taskId,
    kind: task.kind,
    prompt: task.prompt,
    count: task.count,
    seed: task.seed,
    attempt: task.attempts,
  }

  let result
  try {
    result = await generator.generate(request)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    updateTask(assetsRoot, projectId, taskId, (target) => {
      target.status = "failed"
      target.error = `生成适配器执行失败：${message}`
    })
    return
  }

  const produced = Array.isArray(result?.assets) ? result.assets : null
  if (!produced || produced.length === 0) {
    updateTask(assetsRoot, projectId, taskId, (target) => {
      target.status = "failed"
      target.error = "生成适配器未返回任何素材。"
    })
    return
  }

  const imported = []
  try {
    for (const [index, asset] of produced.entries()) {
      const bytes = asset?.bytes
      if (!Buffer.isBuffer(bytes)) throw new Error(`第 ${index + 1} 项缺少字节（bytes 必须是 Buffer）。`)
      const probed = probeImage(bytes)
      if (probed.error) throw new Error(`第 ${index + 1} 项${probed.error}`)
      const sha256 = createHash("sha256").update(bytes).digest("hex")
      const descriptor = {
        ...(isPlainObject(asset.descriptor) ? asset.descriptor : {}),
        id: generatedAssetId(taskId, index),
        kind: task.kind,
        sha256,
        bytes: bytes.length,
        width: probed.width,
        height: probed.height,
      }
      if (typeof descriptor.name !== "string" || descriptor.name.trim() === "") {
        descriptor.name = `${task.prompt.slice(0, 20)} ${index + 1}`
      }
      // 生成素材通常没有外部 URL：缺省补 generated:// 占位（描述符 image 必填）。
      if (typeof descriptor.image !== "string" || descriptor.image.trim() === "") {
        descriptor.image = `generated://${taskId}/${index + 1}`
      }
      const normalized = normalizeDescriptor(descriptor)
      const error = validateAssetDescriptor(normalized)
      if (error) throw new Error(`第 ${index + 1} 项${error.error}（${error.path}）`)
      storeBlob(assetsRoot, sha256, bytes)
      // 生成图入库同样生成缩略图（失败不阻塞任务，缩略图端点会惰性补生成）。
      ensureThumbnail(assetsRoot, sha256, bytes)
      upsertAsset(assetsRoot, projectId, normalized)
      imported.push({ id: normalized.id, name: normalized.name, sha256 })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    updateTask(assetsRoot, projectId, taskId, (target) => {
      target.status = "failed"
      target.error = message
    })
    return
  }

  updateTask(assetsRoot, projectId, taskId, (target) => {
    target.status = "completed"
    target.error = undefined
    target.assets = imported
  })
  // 生成素材入库后即时重建实时本地视图（失败仅告警，不影响任务状态）。
  live?.rebuild(projectId)
}

function scheduleTask(assetsRoot, projectId, taskId, generator, live) {
  const key = `${assetsRoot}|${projectId}`
  runExclusive(key, () => executeTask(assetsRoot, projectId, taskId, generator, live)).catch((error) => {
    // 兜底：执行器自身异常也要落到任务档案，不能让任务永远停在 running。
    try {
      updateTask(assetsRoot, projectId, taskId, (task) => {
        if (task.status === "running" || task.status === "queued") {
          task.status = "failed"
          task.error = `任务执行器异常：${error?.message ?? error}`
        }
      })
    } catch {
      // 状态档案本身不可写时只能放弃落盘（请求路径会继续报 500）。
    }
  })
}

// ---- 路由 ---------------------------------------------------------------------

const PERMIT_ALL = { write: () => true, preview: () => true }

export function registerGenerationRoutes(app, { assetsRoot, projectExists, authorize = PERMIT_ALL, generator, live }) {
  if (!generator || typeof generator.generate !== "function" || typeof generator.id !== "string") {
    throw new Error("必须提供生成适配器（含 id 与 async generate(request)）；默认可用 createLocalGenerator()。")
  }
  const permit = (role) => (request, response, next) => {
    if (role(request, response, request.params.projectId)) next()
  }

  const requireProject = (request, response, next) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.params.projectId)) {
      return response.status(400).json({ error: "projectId 必须是 UUID。" })
    }
    if (!projectExists(request.params.projectId)) {
      return response.status(404).json({ error: "找不到游戏档案。" })
    }
    next()
  }

  const findTask = (projectId, taskId) =>
    readTasks(assetsRoot, projectId).tasks.find((candidate) => candidate.id === taskId) ?? null

  const generationsPath = (projectId) => `/api/v1/projects/${projectId}/assets/generations`

  app.post(
    "/api/v1/projects/:projectId/assets/generations",
    requireProject,
    permit(authorize.write),
    express.json({ limit: "16kb" }),
    (request, response) => {
      const body = isPlainObject(request.body) ? request.body : {}
      if (!ASSET_KINDS.includes(body.kind)) {
        return response.status(400).json(fail(`kind 必须是 ${ASSET_KINDS.join(" / ")}`, "kind"))
      }
      if (body.kind === "bgm") return response.status(400).json(fail("BGM 不支持生图任务", "kind"))
      if (body.kind === "text") {
        // 生图任务只覆盖图像类素材；文本素材走直接上传，不进生成队列。
        return response.status(400).json(fail("文本素材不支持生成任务，请直接上传文本文件", "kind"))
      }
      if (PURE_DESCRIPTOR_KINDS.includes(body.kind)) {
        // 特效/技能是纯描述符：动画字节内嵌或同档案引用，不进生图队列。
        return response
          .status(400)
          .json(fail("特效与技能素材是纯描述符，请在特效编辑器中直接编辑，不支持生成任务", "kind"))
      }
      const prompt = typeof body.prompt === "string" ? body.prompt.trim() : ""
      if (!prompt || prompt.length > MAX_PROMPT_LENGTH) {
        return response.status(400).json(fail(`prompt 需要 1 至 ${MAX_PROMPT_LENGTH} 个字符`, "prompt"))
      }
      const count = body.count === undefined ? 1 : body.count
      if (!isInteger(count) || count < 1 || count > MAX_COUNT) {
        return response.status(400).json(fail(`count 必须是 1 到 ${MAX_COUNT} 的整数`, "count"))
      }

      const now = Date.now()
      const task = {
        id: randomUUID(),
        kind: body.kind,
        prompt,
        count,
        seed: randomBytes(8).toString("hex"),
        status: "queued",
        attempts: 1,
        generator_id: generator.id,
        created_ms: now,
        updated_ms: now,
      }
      const tasks = readTasks(assetsRoot, request.params.projectId)
      tasks.tasks.push(task)
      saveTasks(assetsRoot, request.params.projectId, tasks)
      scheduleTask(assetsRoot, request.params.projectId, task.id, generator, live)
      response.status(201).json({ task: publicTask(task) })
    },
  )

  app.get(generationsPath(":projectId"), requireProject, permit(authorize.preview), (request, response) => {
    const tasks = readTasks(assetsRoot, request.params.projectId)
    const ordered = [...tasks.tasks].sort((a, b) => b.created_ms - a.created_ms)
    response.json({ tasks: ordered.map(publicTask) })
  })

  app.get(
    "/api/v1/projects/:projectId/assets/generations/:taskId",
    requireProject,
    permit(authorize.preview),
    (request, response) => {
      const task = findTask(request.params.projectId, request.params.taskId)
      if (!task) return response.status(404).json({ error: TASK_NOT_FOUND })
      response.json({ task: publicTask(task) })
    },
  )

  app.post(
    "/api/v1/projects/:projectId/assets/generations/:taskId/retry",
    requireProject,
    permit(authorize.write),
    (request, response) => {
      const { projectId, taskId } = request.params
      const task = findTask(projectId, taskId)
      if (!task) return response.status(404).json({ error: TASK_NOT_FOUND })
      if (task.status !== "failed") {
        return response.status(409).json({ error: "只有失败的任务可以重试。", path: "status" })
      }
      // seed 保留：确定性适配器重试产出与首次一致，入库幂等。
      const retried = updateTask(assetsRoot, projectId, taskId, (target) => {
        target.status = "queued"
        target.error = undefined
        target.attempts += 1
      })
      if (!retried) return response.status(404).json({ error: TASK_NOT_FOUND })
      scheduleTask(assetsRoot, projectId, taskId, generator, live)
      response.status(202).json({ task: publicTask(retried) })
    },
  )
}
