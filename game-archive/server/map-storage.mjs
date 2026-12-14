import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"

const INFO = "info.json"
const BLOCKS = "blocks.json"
const THUMBNAIL = "thumbnail.svg"
const SVG_PREFIX = "data:image/svg+xml;base64,"
const GRID_KEYS = ["legend", "rows", "map", "block_layout", "tile_overrides"]

// 旧草稿仍可读取，下一次保存时迁移。
export function mapPath(mapsRoot, projectId, mapId) {
  const dir = join(mapsRoot, projectId, "maps", mapId)
  const info = join(dir, INFO)
  if (!existsSync(dir) && existsSync(dir + ".bak")) renameSync(dir + ".bak", dir)
  if (!existsSync(info) && existsSync(dir + ".json")) return dir + ".json"
  return info
}

export function readMapEnvelope(path, summary = false) {
  if (!existsSync(path)) return null
  const envelope = JSON.parse(readFileSync(path, "utf8"))
  if (basename(path) !== INFO) return envelope

  const dir = dirname(path)
  const svg = join(dir, THUMBNAIL)
  envelope.thumbnail = existsSync(svg) ? SVG_PREFIX + readFileSync(svg, "base64") : null
  // 列表有缩略图时跳过大文件，缺图时需要完整文档重新渲染。
  if (!summary || !envelope.thumbnail) {
    const grid = JSON.parse(readFileSync(join(dir, BLOCKS), "utf8"))
    for (const key of GRID_KEYS) {
      if (Object.hasOwn(grid, key)) envelope.document[key] = grid[key]
    }
  }
  return envelope
}

// 同步写完一整份草稿再替换，避免写入失败留下不同修订的地图信息和方块。
export function saveMapEnvelope(path, { thumbnail, document, ...metadata }) {
  const legacy = basename(path) !== INFO
  const dir = legacy ? path.slice(0, -5) : dirname(path)
  const backup = dir + ".bak"
  if (existsSync(dir) && !existsSync(join(dir, INFO))) throw new Error("地图目录已被占用")
  const info = { ...document }
  const grid = {}
  for (const key of GRID_KEYS) {
    if (Object.hasOwn(info, key)) grid[key] = info[key]
    delete info[key]
  }

  mkdirSync(dirname(dir), { recursive: true })
  const stage = mkdtempSync(dir + ".tmp-")
  function writeJson(name, value) {
    writeFileSync(join(stage, name), JSON.stringify(value, null, "\t") + "\n", { mode: 0o600 })
  }
  try {
    writeJson(INFO, { ...metadata, document: info })
    writeJson(BLOCKS, grid)
    if (thumbnail) {
      if (!thumbnail.startsWith(SVG_PREFIX)) throw new Error("地图缩略图格式错误")
      writeFileSync(join(stage, THUMBNAIL), Buffer.from(thumbnail.slice(SVG_PREFIX.length), "base64"), { mode: 0o600 })
    }
    const replacing = existsSync(dir)
    if (replacing) renameSync(dir, backup)
    try {
      renameSync(stage, dir)
    } catch (error) {
      if (replacing) renameSync(backup, dir)
      throw error
    }
    if (legacy) unlinkSync(path)
    if (replacing) rmSync(backup, { recursive: true, force: true })
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

export function deleteMapEnvelope(path) {
  if (basename(path) === INFO) rmSync(dirname(path), { recursive: true })
  else unlinkSync(path)
}
