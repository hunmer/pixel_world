import { unzip } from "fflate"
import { inspectBattlefield } from "../../../shared/battlefield.mjs"
import { assetBlobUrl, listAssets, putAsset, uploadAssetBlob } from "../assets/api.mjs"
import { MAX_IMAGE_BYTES, validateAssetDescriptor } from "../assets/descriptor.mjs"
import { studioFetch } from "../../studioFetch.mjs"

const MAX_JSON_BYTES = 2 * 1024 * 1024
const MAX_BUNDLE_BYTES = 256 * 1024 * 1024
const PNG_HEADER = "89504e470d0a1a0a0000000d49484452"

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

function safePath(path) {
  if (typeof path !== "string" || /[\\:\x00-\x1f]/.test(path) ||
      path.split("/").some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`地图包包含无效路径：${String(path)}`)
  }
  return path
}

export async function zipBundleFiles(file) {
  if (file.size > MAX_BUNDLE_BYTES) throw new Error("地图 ZIP 超过 256 MiB。")
  const bytes = new Uint8Array(await file.arrayBuffer())
  const entries = await new Promise((resolve, reject) => {
    let total = 0
    const paths = new Set()
    unzip(bytes, {
      filter({ name, originalSize }) {
        if (name.startsWith("__MACOSX/") || name.split("/").at(-1).startsWith("._")) return false
        const json = name.endsWith(".json")
        if (!json && !/(?:^|\/)(?:map|tiles|sheets_2048x512)\/[^/]+\.png$/.test(name)) return false
        safePath(name)
        if (paths.has(name)) throw new Error(`地图 ZIP 中存在重复路径：${name}`)
        paths.add(name)
        total += originalSize
        if (originalSize > (json ? MAX_JSON_BYTES : MAX_IMAGE_BYTES) || total > MAX_BUNDLE_BYTES) {
          throw new Error(`地图 ZIP 解压后超过大小限制：${name}`)
        }
        return true
      },
    }, (error, result) => error ? reject(error) : resolve(result))
  })
  return Object.entries(entries).map(([path, data]) => ({
    path,
    size: data.byteLength,
    read: async () => data,
  }))
}

/** 将 ZIP 和文件夹归一到同一份清单，在任何写入前校验地图和全部素材。 */
export async function prepareMapBundle(files) {
  const byPath = new Map()
  for (const file of files) {
    const path = safePath(file.path)
    if (byPath.has(path)) throw new Error(`地图包中存在重复路径：${path}`)
    byPath.set(path, file)
  }

  const manifests = [...byPath.keys()].filter((path) =>
    /(?:^|\/)manifest\.json$/.test(path) && !path.startsWith("__MACOSX/"))
  if (manifests.length !== 1) throw new Error("请选择含有一份 manifest.json 的单地图包。")
  const manifestPath = manifests[0]
  const root = manifestPath.slice(0, -"manifest.json".length)

  async function read(path, limit) {
    const file = byPath.get(path)
    if (!file) throw new Error(`地图包缺少文件：${path}`)
    if (file.size > limit) throw new Error(`地图包文件超过大小限制：${path}`)
    return file.read()
  }

  async function readJson(path) {
    const data = await read(path, MAX_JSON_BYTES)
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data))
    } catch {
      throw new Error(`地图包 JSON 无法解析：${path}`)
    }
  }

  const manifest = await readJson(manifestPath)
  if (!isRecord(manifest) || typeof manifest.map_id !== "string") {
    throw new Error("地图包清单缺少 map_id。")
  }
  const originalRoot = manifest.bundle_dir ? `${safePath(manifest.bundle_dir)}/` : ""
  function relativePath(path) {
    const safe = safePath(path)
    return originalRoot && safe.startsWith(originalRoot) ? safe.slice(originalRoot.length) : safe
  }

  const document = await readJson(root + relativePath(manifest.battlefield_json))
  inspectBattlefield(document)
  if (document.id !== manifest.map_id) throw new Error("战场 JSON 的 id 与地图包清单不符。")

  const pathsById = new Map()
  for (const [key, directory, suffix, kind] of [
    ["tile_files", "tiles/", ".png", "terrain"],
    ["building_sheets_2048x512", "buildings/sheets_2048x512/", "_sheet.png", "building"],
  ]) {
    const entries = manifest[key] ?? []
    if (!Array.isArray(entries)) throw new Error(`地图包清单的 ${key} 必须是数组。`)
    for (const entry of entries) {
      const path = relativePath(entry)
      const id = path.slice(directory.length, -suffix.length)
      if (!path.startsWith(directory) || !path.endsWith(suffix) || !id || id.includes("/") || pathsById.has(id)) {
        throw new Error(`地图包清单的素材路径无效或重复：${entry}`)
      }
      pathsById.set(id, { path: root + path, kind })
    }
  }

  const snapshots = isRecord(document.user_assets) ? document.user_assets : {}
  const references = new Map()
  // 快照里的建筑和方块也会随地图发布，即使当前地图上没有实例。
  for (const [id, snapshot] of Object.entries(snapshots)) {
    if (snapshot?.kind === "building" || snapshot?.kind === "terrain") references.set(id, snapshot.kind)
  }
  for (const [kind, entries] of [
    ["terrain", Object.values(document.tile_overrides ?? {})],
    ["building", document.buildings ?? []],
  ]) {
    for (const entry of entries) {
      if (!isRecord(entry) || typeof entry.asset_id !== "string" || !entry.asset_id) {
        throw new Error(`地图中的 ${kind} 引用缺少 asset_id。`)
      }
      if (references.has(entry.asset_id) && references.get(entry.asset_id) !== kind) {
        throw new Error(`地图包素材类型与引用不符：${entry.asset_id}`)
      }
      references.set(entry.asset_id, kind)
    }
  }

  const seedFiles = []
  let totalImageBytes = 0
  async function readPng(path) {
    const bytes = await read(path, MAX_IMAGE_BYTES)
    totalImageBytes += bytes.byteLength
    if (totalImageBytes > MAX_BUNDLE_BYTES) throw new Error("地图包引用的图片合计超过 256 MiB。")
    if (bytes.byteLength < 33 || hex(bytes.subarray(0, 16)) !== PNG_HEADER) {
      throw new Error(`地图包图片不是有效的 PNG：${path}`)
    }
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const width = header.getUint32(16)
    const height = header.getUint32(20)
    if (!width || !height) throw new Error(`地图包图片尺寸无效：${path}`)
    return { bytes, width, height }
  }

  for (const [id, kind] of references) {
    const snapshot = snapshots[id]
    if (pathsById.get(id)?.kind !== kind || snapshot?.kind !== kind || snapshot.id !== id) {
      throw new Error(`地图包缺少 ${kind} 素材或有效描述符：${id}`)
    }
  }

  const assets = []
  for (const id of new Set([...references.keys(), ...pathsById.keys()])) {
    const { path, kind } = pathsById.get(id)
    const { bytes, width, height } = await readPng(path)
    seedFiles.push({ kind, id, file: kind === "building" ? "sheet.png" : "tile.png", bytes })
    if (!references.has(id)) continue
    const snapshot = snapshots[id]
    const sha256 = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    if ((snapshot.sha256 && snapshot.sha256 !== sha256) ||
        (snapshot.bytes && snapshot.bytes !== bytes.byteLength) ||
        (snapshot.width && snapshot.width !== width) || (snapshot.height && snapshot.height !== height)) {
      throw new Error(`地图包素材的校验和、字节数或尺寸与描述符不符：${path}`)
    }
    const descriptor = { ...snapshot, width, height, bytes: bytes.byteLength, sha256 }
    const failure = validateAssetDescriptor(descriptor)
    if (failure) throw new Error(`${id} · ${failure.path} · ${failure.error}`)
    assets.push({ descriptor, bytes })
  }

  const mapFiles = manifest.map_files ?? []
  if (!Array.isArray(mapFiles)) throw new Error("地图包清单的 map_files 必须是数组。")
  const names = new Set()
  for (const entry of mapFiles) {
    const path = relativePath(entry)
    const file = path.slice("map/".length)
    if (!/^map\/[^/]+\.png$/.test(path) || names.has(file.toLowerCase())) {
      throw new Error(`地图包清单的原型图路径无效或重复：${entry}`)
    }
    names.add(file.toLowerCase())
    const { bytes } = await readPng(root + path)
    seedFiles.push({ kind: "reference", id: manifest.map_id, file, bytes })
  }

  return { document, assets, seedFiles }
}

export async function syncMapBundleSeedFiles(projectId, files) {
  const base = `/api/v1/projects/${encodeURIComponent(projectId)}/map-bundle-seed`
  for (const { kind, id, file, bytes } of files) {
    const path = [kind, id, file].map(encodeURIComponent).join("/")
    const response = await studioFetch(`${base}/${path}`, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: bytes,
    })
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      throw new Error(detail?.error ?? `无法保存地图包图片 ${id}/${file}（HTTP ${response.status}）。`)
    }
  }
}

export async function syncMapBundleAssets(projectId, assets) {
  if (assets.length === 0) return { uploaded: 0, reused: 0 }
  const library = await listAssets(projectId)
  const existingById = new Map(library.assets.map((asset) => [asset.id, asset]))
  for (const { descriptor } of assets) {
    const existing = existingById.get(descriptor.id)
    if (existing && (existing.kind !== descriptor.kind ||
        (existing.sha256 ? existing.sha256 !== descriptor.sha256 : existing.image !== descriptor.image))) {
      throw new Error(`素材库已有内容不同的同 ID 素材：${descriptor.id}。`)
    }
  }

  let uploaded = 0
  let reused = 0
  for (const { descriptor, bytes } of assets) {
    const { id, sha256 } = descriptor
    const existing = existingById.get(id)
    try {
      if (existing?.sha256) {
        const blob = await studioFetch(assetBlobUrl(projectId, id, sha256), { method: "HEAD", cache: "no-store" })
        if (blob.ok && blob.headers.get("etag") === `"${sha256}"`) {
          reused++
          continue
        }
        if (blob.status !== 404) throw new Error("无法确认已入库的素材字节。")
      }
      if (!existing) {
        // 先登记，再由上传端点写入实际字节元数据。失败后重试可继续补齐。
        await putAsset(projectId, id, { ...descriptor, sha256: "", bytes: 0 }, { createOnly: true })
      }
      await uploadAssetBlob(projectId, id, bytes, {
        contentType: "image/png", sha256, previousSha256: existing?.sha256 ?? "",
      })
      uploaded++
    } catch (error) {
      throw new Error(`同步素材 ${id} 失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { uploaded, reused }
}
