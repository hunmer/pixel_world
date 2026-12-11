import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { inspectBattlefield, terrainStandLevel } from "../shared/battlefield.mjs"
import { effectiveRender } from "../src/features/assets/descriptor.mjs"
import { validateAiBatch } from "../shared/aiBatch.mjs"
import { studioRequest } from "./index.mjs"

const editableOps = new Set(["setBlockHeight", "setTileOverride", "setTerrain"])
const namedRegion = /^[a-z0-9][a-z0-9_-]{0,63}$/
const cellKey = (x, y) => `${x},${y}`
const entriesOrEmpty = (value) => Array.isArray(value) ? value : []
const isInt = (value, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max

export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex")
export const digest = (value) => hash(JSON.stringify(value))
export async function readJson(file) {
  return JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""))
}

function rect(value) {
  return value && isInt(value.x, 0) && isInt(value.y, 0) && isInt(value.width, 1) && isInt(value.height, 1) &&
    isInt(value.x + value.width, 1) && isInt(value.y + value.height, 1)
}

export async function loadPlan(file, baseUrl) {
  const plan = await readJson(file)
  if (!plan || typeof plan.projectId !== "string" || !plan.projectId || typeof plan.mapId !== "string" || !plan.mapId ||
      typeof plan.reference !== "string" || !plan.reference || typeof plan.output !== "string" || !plan.output ||
      !Array.isArray(plan.regions) || !plan.regions.length) {
    throw new Error("复核配置需要 projectId、mapId、reference、output 和非空 regions。")
  }
  const ids = new Set()
  for (const region of plan.regions) {
    if (!rect(region) || typeof region.id !== "string" || !namedRegion.test(region.id) || ids.has(region.id) || !rect(region.referenceCrop)) {
      throw new Error("每个选区需要唯一的小写 id、格区矩形和原图像素矩形 referenceCrop。")
    }
    if (region.protect !== undefined && (!Array.isArray(region.protect) || !region.protect.every(rect))) {
      throw new Error(`${region.id} 的 protect 必须是格区矩形数组。`)
    }
    ids.add(region.id)
  }
  const padding = plan.padding ?? 2
  const [width, height] = Array.isArray(plan.size) ? plan.size : plan.size === undefined ? [1920, 1080] : []
  if (!isInt(padding, 0, 8) || !isInt(width, 256, 4096) || !isInt(height, 256, 4096)) {
    throw new Error("padding 必须为 0 至 8，size 宽高必须为 256 至 4096。")
  }
  const service = new URL(baseUrl ?? (process.env.STUDIO_BASE_URL || "http://127.0.0.1:4318")).href
  const reference = resolve(dirname(file), plan.reference)
  const output = resolve(dirname(file), plan.output)
  const scope = digest({ plan, service, reference })
  const options = { "project-id": plan.projectId, "base-url": service }
  const request = (name, extra) => studioRequest(name, { ...options, ...extra })
  return { ...plan, reference, output, scope, padding, width, height, service, request }
}

export async function fetchDraft(plan) {
  const record = await plan.request("maps.get", { "map-id": plan.mapId })
  if (record?.id !== plan.mapId || !isInt(record.revision, 1)) throw new Error("服务返回了无效的地图草稿。")
  return record
}

export async function saveDraft(plan, revision, document) {
  const saved = await plan.request("maps.save", { "map-id": plan.mapId, json: JSON.stringify({ revision, document }) })
  if (saved?.id !== plan.mapId || saved.revision !== revision + 1 || !isDeepStrictEqual(saved.document, document)) {
    throw new Error("无法确认保存结果。请再次运行 accept 核对服务端修订。")
  }
  return saved.revision
}

export function checkRegion(document, region) {
  const { grid, terrainReadOnly, warnings } = inspectBattlefield(document)
  const width = grid[0].length
  const height = grid.length
  for (const area of [region, ...(region.protect ?? [])]) {
    if (area.x + area.width > width || area.y + area.height > height) throw new Error(`${region.id} 的选区或保护范围超出地图。`)
  }
  return { grid, terrainReadOnly, warnings }
}

function referenceIds(document) {
  return new Set([
    ...Object.values(document.tile_overrides ?? {}),
    ...entriesOrEmpty(document.buildings),
    ...entriesOrEmpty(document.props),
  ].map((entry) => entry?.asset_id).filter((id) => typeof id === "string" && id))
}

export async function loadAssets(plan, document, extraIds = [], withBytes = true) {
  const ids = [...new Set([...referenceIds(document), ...extraIds])].sort()
  const assets = []
  // 分批获取，避免大地图上一次打开太多连接。
  for (let i = 0; i < ids.length; i += 8) {
    const group = await Promise.all(ids.slice(i, i + 8).map(async (id) => {
      const params = { "asset-id": id }
      const { asset: descriptor } = await plan.request("assets.get", params)
      if (descriptor?.id !== id) throw new Error(`服务返回了无效的素材描述符 ${id}。`)
      const bytes = withBytes ? await plan.request("assets.download", params) : undefined
      if (bytes && descriptor.sha256 && hash(bytes) !== descriptor.sha256) throw new Error(`素材 ${id} 在读取期间发生变化。`)
      return { descriptor, bytes }
    }))
    assets.push(...group)
  }
  return assets
}

export function assetDigests(assets) {
  return Object.fromEntries(assets.map(({ descriptor }) => [descriptor.id, digest(descriptor)]))
}

const contains = (area, x, y) => x >= area.x && y >= area.y && x < area.x + area.width && y < area.y + area.height

function foundations(document, descriptors) {
  return entriesOrEmpty(document.buildings).filter((entry) => entry && Number.isInteger(entry.x) && Number.isInteger(entry.y)).map((building) => {
    const descriptor = descriptors.get(building.asset_id)
    const footprint = descriptor ? effectiveRender(descriptor).footprint : { w: 1, h: 1 }
    const rotated = (building.rotation ?? 0) % 2 !== 0
    return { x: building.x, y: building.y, width: rotated ? footprint.h : footprint.w, height: rotated ? footprint.w : footprint.h }
  })
}

export function requestedAssets(batch) {
  if (!Array.isArray(batch?.commands) || !batch.commands.length || batch.commands.length > 5000) {
    throw new Error("批次需要 1 至 5000 条命令。")
  }
  for (const command of batch.commands) {
    if (!editableOps.has(command?.op)) throw new Error(`区域复核不支持命令 ${command?.op ?? "(缺失)"}。`)
  }
  return [...new Set(batch.commands.filter(({ op, assetId }) => op === "setTileOverride" && typeof assetId === "string").map(({ assetId }) => assetId))]
}

export function validatePatch(record, region, batch, assets) {
  if (batch.baseRevision !== record.revision) throw new Error(`批次必须基于修订 ${record.revision}。`)
  const { terrainReadOnly } = checkRegion(record.document, region)
  const descriptors = new Map(assets.map(({ descriptor }) => [descriptor.id, descriptor]))
  for (const id of requestedAssets(batch)) {
    if (descriptors.get(id)?.kind !== "terrain") throw new Error(`${id} 必须是项目库中的地皮素材。`)
  }
  const occupied = foundations(record.document, descriptors)
  const unitCells = new Set([...(record.document.playerUnits ?? []), ...(record.document.enemyUnits ?? [])].map(({ x, y }) => cellKey(x, y)))
  const reviewSelection = { x: region.x, y: region.y, width: region.width, height: region.height }
  for (const { op, x, y } of batch.commands) {
    if ((region.protect ?? []).some((area) => contains(area, x, y))) throw new Error(`(${x},${y}) 在选区的保护范围内。`)
    if (op !== "setTileOverride" && (occupied.some((area) => contains(area, x, y)) || unitCells.has(cellKey(x, y)))) {
      throw new Error(`(${x},${y}) 有建筑地基或单位，只能修改贴图。`)
    }
    if (op === "setBlockHeight" && !terrainReadOnly) throw new Error("此地图使用隐式高度。请先在地图编辑器转换为显式方块布局。")
  }
  const validated = validateAiBatch(record.document, batch.commands, {
    selection: reviewSelection, baseRevision: batch.baseRevision, revision: record.revision,
    allowWithBlockLayout: true,
  })
  if (!validated.ok) {
    const error = validated.validation ?? validated
    throw new Error(`${error.path ?? "批次"}：${error.message}`)
  }
  if (digest(validated.document) === digest(record.document)) throw new Error("补丁没有改变地图。已有区域可直接通过基线复核。")
  return validated
}

export function regionCells(document, grid, region) {
  const heights = new Map((document.block_layout?.cells ?? []).map(({ x, y, z }) => [cellKey(x, y), z]))
  return grid.slice(region.y, region.y + region.height).flatMap((row, dy) =>
    row.slice(region.x, region.x + region.width).map((terrain, dx) => {
      const x = region.x + dx, y = region.y + dy
      const key = cellKey(x, y)
      const z = document.block_layout ? heights.get(key) ?? document.block_layout.default_z ?? 0 : terrainStandLevel(terrain)
      return { x, y, terrain, z, assetId: document.tile_overrides?.[key]?.asset_id ?? null }
    }),
  )
}
