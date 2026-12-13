// Run after octopath-sprite-sheet-72 transfer.py (4x4 x 64px per character):
// node tools/weapon_equip/install_cast.mjs <directory of reviewed character outputs>
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"
import {
  BUILTIN_CONTENT_ROOT as content,
  FIXED_PROJECT_ID as project,
  GAME_ROOT,
  REPO_ROOT,
} from "../../game-archive/game-paths.mjs"
import {
  blobPath,
  readLibrary,
  upsertAsset,
  storeBlob,
  validateAssetDescriptor,
} from "../../game-archive/server/assets.mjs"
import { decodePngToRgba as decode, encodeRgbaPng as encode } from "../../game-archive/server/thumbnails.mjs"
import { createLiveSync } from "../../game-archive/server/live-sync.mjs"

const input = process.argv[2]
assert(input, "需要提供审核后的动作目录")
const root = fileURLToPath(new URL(".", import.meta.url))
const db = join(REPO_ROOT, "game-archive/game_data")
const assetsRoot = join(db, "assets")
const library = readLibrary(assetsRoot, project).assets
const registryPath = join(GAME_ROOT, "assets/character_art_registry.json")
const registry = JSON.parse(readFileSync(registryPath))
const tracks = JSON.parse(readFileSync(join(root, "weapon_attach_data.json")))
const weapons = {}
const files = new Map()
const changed = []
function blob(bytes) {
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  storeBlob(assetsRoot, sha256, bytes)
  return { sha256, bytes: bytes.length }
}
for (const [key, track] of Object.entries(tracks.tracks)) {
  const [action, id] = key.split("::")
  const { name, pivot, width, height } = tracks.weapons[id]
  const bytes = readFileSync(join(root, "assets/weapons", id + ".png"))
  const descriptor = {
    id: "weapon_" + id,
    kind: "weapon",
    name,
    image: "res://assets/weapons/" + id + ".png",
    ...blob(bytes),
    width,
    height,
    weapon: { action, pivot, tracks: { [action]: track } },
  }
  weapons[id] = descriptor
  files.set(join(content, "weapons", id + ".png"), bytes)
  if (!library.some((a) => a.id === descriptor.id)) changed.push(descriptor)
}
files.set(join(content, "weapons/catalog.json"), JSON.stringify(weapons) + "\n")

// Keep the first 22 rows byte-identical in RGBA. Only fill the new 16 cells.
// Encode OpenGL +Y normals from the silhouette distance of each individual cell.
function append(base, attack, normal) {
  const sheet = decode(base)
  assert.equal(sheet.width, 384)
  assert([1408, 1600].includes(sheet.height))
  const out = Buffer.alloc(384 * 1600 * 4)
  out.set(sheet.rgba.subarray(0, 384 * 1408 * 4))
  for (let i = 0; i < 16; i++) {
    const src = (x, y) => 4 * ((64 * (i >> 2) + y) * 256 + 64 * (i % 4) + x)
    const solid = (x, y) => x >= 0 && y >= 0 && x < 64 && y < 64 && attack[src(x, y) + 3] > 0
    const depth = (x, y) => {
      if (!solid(x, y)) return 0
      let d = 16
      for (let a = -3; a <= 3; a++)
        for (let b = -3; b <= 3; b++) if (!solid(x + a, y + b)) d = Math.min(d, a * a + b * b)
      return Math.sqrt(d)
    }
    let pixels = 0
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        if (!solid(x, y)) continue
        pixels++
        const dst = 4 * ((1408 + 64 * Math.floor(i / 6) + y) * 384 + 64 * (i % 6) + x)
        if (normal) {
          const nx = depth(x - 1, y) - depth(x + 1, y),
            ny = depth(x, y + 1) - depth(x, y - 1)
          const k = 127 / Math.hypot(nx, ny, 3)
          out.set([128 + k * nx, 128 + k * ny, 128 + k * 3, attack[src(x, y) + 3]], dst)
        } else out.set(attack.subarray(src(x, y), src(x, y) + 4), dst)
      }
    assert(pixels > 150, "空动作帧 " + i)
  }
  return encode(384, 1600, out)
}
for (const [id, entry] of Object.entries(registry.characters)) {
  if (!entry.class_id) continue
  const asset = library.find((a) => a.id === "char_" + id)
  const path = join(content, "characters/story_cast", entry.file)
  const base = readFileSync(path)
  assert.equal(createHash("sha256").update(base).digest("hex"), asset.sha256, id + " 图集与档案不同步")
  const grid = decode(readFileSync(join(input, id, id + "_256x256.png")))
  assert(grid.width === 256 && grid.height === 256)
  const bytes = append(base, grid.rgba, false)
  files.set(path, bytes)
  Object.assign(asset, blob(bytes), { height: 1600 })
  entry.sha256 = asset.sha256
  asset.animation.actions.attack = { frames: Array.from({ length: 16 }, (_, i) => 132 + i), fps: 24 }
  if (asset.normal_map) {
    const normal = append(readFileSync(blobPath(assetsRoot, asset.normal_map.sha256)), grid.rgba, true)
    Object.assign(asset.normal_map, blob(normal), { height: 1600 })
  }
  changed.push(asset)
}
const mediaPath = join(content, "media_manifest.json")
const manifest = JSON.parse(readFileSync(mediaPath))
for (const a of [...Object.values(weapons), ...changed.filter((a) => a.kind === "character")]) {
  const path = a.image.replace("res://assets/", "")
  const file = { path, sha256: a.sha256, bytes: a.bytes }
  const existing = manifest.files.find((f) => f.path === path)
  if (existing) Object.assign(existing, file)
  else manifest.files.push(file)
}
files.set(mediaPath, JSON.stringify(manifest, null, 2) + "\n")
files.set(registryPath, JSON.stringify(registry, null, 2) + "\n")
for (const a of changed) assert.equal(validateAssetDescriptor(a), null, a.id)
mkdirSync(join(content, "weapons"), { recursive: true })
for (const [path, bytes] of files) writeFileSync(path, bytes)
for (const a of changed) upsertAsset(assetsRoot, project, a)
const live = createLiveSync({ assetsRoot, mapsRoot: join(db, "projects"), releasesRoot: join(db, "releases") })
const result = live.rebuild(project)
assert(result.ok && result.live, JSON.stringify(result))
console.log("Updated assets:", changed.length)
