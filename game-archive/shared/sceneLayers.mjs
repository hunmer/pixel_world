import { BattlefieldError } from "./battlefield.mjs"

const BASE_ID = "base"
const plantOwners = Symbol("plantOwners")
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const list = (value) => Array.isArray(value) ? value : []
const tiles = (value) => object(value) ? value : {}

function layerError(message) {
  return new BattlefieldError(message, "editor_scene_layers")
}

// 从底到顶。旧地图按需投影成一个普通场景层，不必迁移已存文件。
export function readSceneLayers(doc) {
  return doc.editor_scene_layers ?? [{
    id: BASE_ID, name: "默认场景", opacity: 1,
    tiles: tiles(doc.tile_overrides), plants: list(doc.props), buildings: list(doc.buildings),
  }]
}

export function writeSceneLayers(doc, layers) {
  const next = { ...doc, editor_scene_layers: layers }
  const overrides = Object.fromEntries(layers.flatMap((layer) => Object.entries(layer.tiles)))
  const plants = layers.flatMap((layer) => layer.plants)
  const buildings = layers.flatMap((layer) => layer.buildings)
  if (Object.keys(overrides).length) next.tile_overrides = overrides
  else delete next.tile_overrides
  if (plants.length) next.props = plants
  else delete next.props
  if (buildings.length) next.buildings = buildings
  else delete next.buildings
  return next
}

export function validateSceneLayers(doc) {
  if (!object(doc) || !Object.hasOwn(doc, "editor_scene_layers")) return
  const layers = doc.editor_scene_layers
  if (!Array.isArray(layers) || layers.length === 0) throw layerError("至少需要一个场景图层。")
  const ids = new Set()
  for (const layer of layers) {
    if (!object(layer) || typeof layer.id !== "string" || !layer.id || ids.has(layer.id) ||
        typeof layer.name !== "string" || !layer.name.trim() || layer.name.length > 40 ||
        !Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1 ||
        !object(layer.tiles) || !Array.isArray(layer.plants) || !Array.isArray(layer.buildings) ||
        Object.entries(layer.tiles).some(([key, tile]) => !/^\d+,\d+$/.test(key) || !object(tile)) ||
        layer.plants.some((plant) => !object(plant)) || layer.buildings.some((building) => !object(building))) {
      throw layerError("场景图层的名称、ID、透明度或内容无效。")
    }
    ids.add(layer.id)
  }
}

export function withoutSceneLayerMetadata(doc) {
  const { editor_scene_layers: _layers, ...battlefield } = doc
  return battlefield
}

// 新格式的图层是权威；旧客户端仍可改展开字段（同一套图层未被该次请求更新）。
export function normalizeSceneLayerWrite(doc, previous) {
  validateSceneLayers(doc)
  if (!object(doc) || !doc.editor_scene_layers) return doc
  if (previous?.editor_scene_layers && JSON.stringify(previous.editor_scene_layers) === JSON.stringify(doc.editor_scene_layers)) {
    return editSceneLayers(previous, (input) => {
      const next = { ...doc, editor_scene_layers: previous.editor_scene_layers }
      if (sameJson(doc.tile_overrides, previous.tile_overrides) && Object.hasOwn(doc, "tile_overrides")) next.tile_overrides = input.tile_overrides
      if (Object.hasOwn(doc, "props")) next.props = matchIncomingPlants(input.props, doc.props)
      if (sameJson(doc.buildings, previous.buildings) && Object.hasOwn(doc, "buildings")) next.buildings = input.buildings
      return next
    })
  }
  return writeSceneLayers(doc, readSceneLayers(doc))
}

function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b) }

function matchIncomingPlants(existing, incoming) {
  if (!Array.isArray(incoming)) return incoming
  const matches = new Map()
  for (const plant of list(existing)) {
    const key = JSON.stringify(plant)
    if (!matches.has(key)) matches.set(key, [])
    matches.get(key).push(plant)
  }
  return incoming.map((plant) => matches.get(JSON.stringify(plant))?.shift() ?? plant)
}

export function addSceneLayer(doc, id, name) {
  const layers = readSceneLayers(doc)
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 40 || !id || layers.some((layer) => layer.id === id)) {
    throw layerError("图层名称须为 1–40 个字符，且图层 ID 不得重复。")
  }
  return writeSceneLayers(doc, [...layers, { id, name: trimmed, opacity: 1, tiles: {}, plants: [], buildings: [] }])
}

export function nextSceneLayerId(doc) {
  const ids = new Set(readSceneLayers(doc).map((layer) => layer.id))
  let index = 1
  while (ids.has(`layer-${index}`)) index += 1
  return `layer-${index}`
}

export function deleteSceneLayer(doc, id) {
  const layers = readSceneLayers(doc)
  if (layers.length <= 1) return doc
  const next = layers.filter((layer) => layer.id !== id)
  return next.length !== layers.length ? writeSceneLayers(doc, next) : doc
}

export function mergeSceneLayerDown(doc, id) {
  const layers = readSceneLayers(doc)
  const index = layers.findIndex((layer) => layer.id === id)
  if (index <= 0) return doc
  const upper = layers[index]
  const lower = layers[index - 1]
  const merged = {
    ...lower, tiles: { ...lower.tiles, ...upper.tiles },
    plants: [...lower.plants, ...upper.plants], buildings: [...lower.buildings, ...upper.buildings],
  }
  return writeSceneLayers(doc, [...layers.slice(0, index - 1), merged, ...layers.slice(index + 1)])
}

export function setSceneLayerOpacity(doc, id, opacity) {
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw layerError("透明度须为 0–100%。")
  const layers = readSceneLayers(doc)
  const index = layers.findIndex((layer) => layer.id === id)
  if (index < 0 || layers[index].opacity === opacity) return doc
  return writeSceneLayers(doc, layers.map((layer, i) => i === index ? { ...layer, opacity } : layer))
}

// 现有编辑命令依然操作完整的战场。保留移动/修改对象的归属，新内容进入顶层。
export function editSceneLayers(doc, operation) {
  if (!doc.editor_scene_layers) return operation(doc)
  const layers = readSceneLayers(doc)
  const input = list(doc.props).length ? {
    ...doc, props: layers.flatMap((layer, index) => layer.plants.map((plant) => object(plant) ? { ...plant, [plantOwners]: index } : plant)),
  } : doc
  const next = operation(input)
  if (next === input) return doc
  // 图层命令/选区变换可直接提交权威层，不把展开结果再次写回。
  if (next.editor_scene_layers !== doc.editor_scene_layers) return next
  if (next.tile_overrides === input.tile_overrides && next.props === input.props && next.buildings === input.buildings) {
    if (input === doc) return next
    return { ...next, props: doc.props }
  }
  const updated = layers.map((layer) => ({ ...layer, tiles: { ...layer.tiles }, plants: [], buildings: [] }))
  const top = updated.length - 1
  const previousTiles = tiles(input.tile_overrides)
  const nextTiles = tiles(next.tile_overrides)
  for (const key of Object.keys(previousTiles)) {
    if (!Object.hasOwn(nextTiles, key)) for (const layer of updated) delete layer.tiles[key]
  }
  for (const [key, entry] of Object.entries(nextTiles)) {
    if (entry !== previousTiles[key] && !sameJson(entry, previousTiles[key])) Object.defineProperty(updated[top].tiles, key, {
      value: entry, enumerable: true, configurable: true, writable: true,
    })
  }
  for (const plant of list(next.props)) {
    if (!object(plant)) {
      updated[top].plants.push(plant)
      continue
    }
    const { [plantOwners]: owner, ...entry } = plant
    updated[owner ?? top].plants.push(entry)
  }
  const owners = new Map(layers.flatMap((layer, index) => layer.buildings.map((item) => [item?.instance_id, index])))
  for (const building of list(next.buildings)) {
    updated[owners.get(building?.instance_id) ?? top].buildings.push(building)
  }
  return writeSceneLayers(next, updated)
}

export function sceneLayerTileStacks(doc) {
  const stacks = new Map()
  for (const layer of readSceneLayers(doc)) {
    for (const [key, entry] of Object.entries(layer.tiles)) {
      if (typeof entry?.asset_id !== "string" || !entry.asset_id) continue
      if (!stacks.has(key)) stacks.set(key, [])
      stacks.get(key).push({ assetId: entry.asset_id, opacity: layer.opacity })
    }
  }
  return stacks
}

// 区域移动/旋转的目标格会被覆盖；每个图层分别搬运，连被遮住的方块也随行。
export function transformSceneTiles(before, after, source, target, transform) {
  if (!before.editor_scene_layers) return after
  const updated = editSceneLayers(before, (input) => ({
    ...after,
    props: matchIncomingPlants(list(input.props).map((plant) =>
      object(plant) && inRect(source, plant.x, plant.y) ? { ...plant, ...transform(plant.x, plant.y) } : plant), after.props),
    tile_overrides: input.tile_overrides,
  }))
  return writeSceneLayers(updated, readSceneLayers(updated).map((layer, index) => {
    const original = before.editor_scene_layers[index].tiles
    const entries = []
    for (const [key, tile] of Object.entries(original)) {
      const [x, y] = key.split(",").map(Number)
      if (inRect(source, x, y)) {
        const next = transform(x, y)
        entries.push([`${next.x},${next.y}`, tile])
      } else if (!inRect(target, x, y)) entries.push([key, tile])
    }
    return { ...layer, tiles: Object.fromEntries(entries) }
  }))
}

function inRect(rect, x, y) {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
}
