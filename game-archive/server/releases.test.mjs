import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { unzipSync } from "fflate"
import { createApp } from "./app.mjs"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/

// 合法字符画草稿（rows 写法，图例走 DEFAULT_LEGEND）。
const rowsDocument = {
  id: "release_rows",
  name: "发布草稿",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
}

// 第二版草稿内容（与第一版不同字节，得到不同 blob 哈希）。
const rowsDocumentV2 = { ...rowsDocument, name: "发布草稿二版", rows: ["..s", ".f.", "..."] }

// 默认发布存储位于 database 同级 releases/，即 <directory>/releases。
async function startStudio(options = {}) {
  const directory = options.directory ?? (await mkdtemp(join(tmpdir(), "game-archive-releases-")))
  const server = createApp({ database: join(directory, "projects.json") }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const stop = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  const cleanup = async () => {
    await stop()
    await rm(directory, { force: true, recursive: true })
  }
  return { base, directory, stop, cleanup }
}

function request(base, method, path, body) {
  return fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function releasesPath(projectId) {
  return `/api/v1/projects/${projectId}/releases`
}

function manifestPath(projectId, version) {
  return `/api/v1/catalog/${projectId}/releases/${version}/manifest`
}

function blobPath(sha256) {
  return `/api/v1/blobs/${sha256}`
}

async function createProject(base, name) {
  const response = await request(base, "POST", "/api/v1/projects", { name: name ?? "灰谷", description: "发布 API 测试" })
  assert.equal(response.status, 201)
  const { project } = await response.json()
  return project.id
}

async function createMap(base, projectId, document) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/maps`, { document })
  assert.equal(response.status, 201)
  return response.json()
}

async function saveMap(base, projectId, mapId, revision, document) {
  const response = await request(base, "PUT", `/api/v1/projects/${projectId}/maps/${mapId}`, { revision, document })
  assert.equal(response.status, 200)
  return response.json()
}

function campaignPath(projectId) {
  return `/api/v1/projects/${projectId}/campaign-releases`
}

async function createLevel(base, projectId, mapId, mapRevision) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/levels`, {
    document: { mapId, ...(mapRevision === undefined ? {} : { mapRevision }) },
  })
  assert.equal(response.status, 201)
  return response.json()
}

function publish(base, projectId, levelId) {
  return request(base, "POST", campaignPath(projectId), { levelIds: [levelId] })
}

function fileAt(manifest, path) {
  const file = manifest.files.find((entry) => entry.path === path)
  assert.ok(file, `清单缺少 ${path}`)
  return file
}

const CHAPTER_PATH = "campaign/levels/1.json"
const LIBRARY_PATH = "assets/library.json"

test("战役发布全链路：固定修订、内容寻址、不可变清单与 ZIP", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, map.id, 1)
  const response = await publish(studio.base, projectId, level.id)
  assert.equal(response.status, 201)
  const { version, release, manifest } = await response.json()
  assert.equal(version, "1")
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.projectId, projectId)
  assert.equal(manifest.version, version)
  assert.deepEqual(manifest.entry, { kind: "campaign", path: "campaign/campaign.json" })
  assert.deepEqual(manifest.record.levels, [{ levelId: level.id, levelRevision: 1, mapId: map.id, mapRevision: 1 }])
  assert.equal(new Date(release.createdAt).toISOString(), release.createdAt)
  assert.deepEqual(manifest.files.map((file) => file.path).sort(), ["campaign/campaign.json", "campaign/content.json", CHAPTER_PATH].sort())
  assert.equal(manifest.record.contentFingerprint, fileAt(manifest, "campaign/content.json").sha256)

  const catalog = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
  assert.equal(catalog.schemaVersion, 1)
  assert.match(catalog.serverId, UUID_PATTERN)
  assert.equal(catalog.projects.length, 1)
  assert.equal(catalog.projects[0].id, projectId)
  assert.equal(catalog.projects[0].recommendedVersion, version)

  const manifestResponse = await request(studio.base, "GET", manifestPath(projectId, version))
  assert.equal(manifestResponse.status, 200)
  assert.match(manifestResponse.headers.get("cache-control") ?? "", /immutable/)
  assert.deepEqual(await manifestResponse.json(), manifest)
  const onDisk = JSON.parse(await readFile(join(studio.directory, "releases", projectId, "releases", version, "manifest.json"), "utf8"))
  assert.deepEqual(onDisk, manifest)

  const packageResponse = await request(studio.base, "GET", manifestPath(projectId, version).replace(/\/manifest$/, "/package.zip"))
  assert.equal(packageResponse.status, 200)
  assert.match(packageResponse.headers.get("content-disposition") ?? "", /^attachment;.*\.zip/)
  const archive = unzipSync(new Uint8Array(await packageResponse.arrayBuffer()))
  assert.deepEqual(Object.keys(archive).sort(), ["manifest.json", ...manifest.files.map((file) => file.path)].sort())
  assert.deepEqual(JSON.parse(Buffer.from(archive["manifest.json"]).toString("utf8")), { ...manifest, serverId: catalog.serverId })
  for (const file of manifest.files) {
    assert.match(file.sha256, SHA256_PATTERN)
    const blob = await request(studio.base, "GET", blobPath(file.sha256))
    assert.equal(blob.status, 200)
    assert.equal(blob.headers.get("etag"), `"${file.sha256}"`)
    const bytes = Buffer.from(await blob.arrayBuffer())
    assert.equal(bytes.length, file.size)
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256)
    assert.deepEqual(bytes, Buffer.from(archive[file.path]))
    assert.deepEqual(bytes, await readFile(join(studio.directory, "releases", "blobs", file.sha256)))
  }
  assert.deepEqual(JSON.parse(Buffer.from(archive[CHAPTER_PATH])).rows, rowsDocument.rows)
})

test("重发幂等，推荐版本可以回退，旧战役发布保持可读", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, map.id)
  const first = await publish(studio.base, projectId, level.id)
  assert.equal(first.status, 201)
  const firstBody = await first.json()
  const again = await publish(studio.base, projectId, level.id)
  assert.equal(again.status, 200)
  assert.deepEqual(await again.json(), firstBody)

  await saveMap(studio.base, projectId, map.id, 1, rowsDocumentV2)
  const second = await publish(studio.base, projectId, level.id)
  assert.equal(second.status, 201)
  const secondBody = await second.json()
  assert.equal(secondBody.version, "2")
  assert.notEqual(fileAt(secondBody.manifest, CHAPTER_PATH).sha256, fileAt(firstBody.manifest, CHAPTER_PATH).sha256)

  const rollback = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/recommended`, { version: "1" })
  assert.equal(rollback.status, 200)
  assert.deepEqual(await rollback.json(), { projectId, recommendedVersion: "1", previous: "2" })
  const history = await (await request(studio.base, "GET", releasesPath(projectId))).json()
  assert.equal(history.recommendedVersion, "1")
  assert.deepEqual(history.releases.map(({ version, kind }) => [version, kind]), [["1", "campaign"], ["2", "campaign"]])
  const old = await (await request(studio.base, "GET", manifestPath(projectId, "1"))).json()
  assert.deepEqual(old, firstBody.manifest)
})

test("旧单战场只留在磁盘，目录、历史和下载均只提供战役", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base)
  const legacyOnlyId = await createProject(studio.base, "旧战场项目")
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, map.id)
  assert.equal((await publish(studio.base, projectId, level.id)).status, 201)
  for (const [id, version] of [[projectId, "2"], [legacyOnlyId, "1"]]) {
    const root = join(studio.directory, "releases", id)
    const catalogPath = join(root, "catalog.json")
    const catalog = id === projectId ? JSON.parse(await readFile(catalogPath, "utf8")) : { projectId: id, releases: {} }
    const record = { mapId: map.id, draftRevision: 1, createdAt: new Date(0).toISOString() }
    catalog.releases[version] = record
    catalog.recommendedVersion = version
    catalog.nextVersion = Number(version) + 1
    const releaseDir = join(root, "releases", version)
    await mkdir(releaseDir, { recursive: true })
    await writeFile(catalogPath, JSON.stringify(catalog))
    await writeFile(join(releaseDir, "manifest.json"), JSON.stringify({
      schemaVersion: 1, projectId: id, version, draftRevision: 1, record,
      entry: { kind: "battlefield", path: "maps/entry.json" }, files: [],
    }))
    assert.equal((await request(studio.base, "GET", manifestPath(id, version))).status, 404)
    assert.equal((await request(studio.base, "GET", manifestPath(id, version).replace(/\/manifest$/, "/package.zip"))).status, 404)
    assert.equal((await request(studio.base, "PUT", `/api/v1/projects/${id}/recommended`, { version })).status, 404)
  }

  assert.equal((await request(studio.base, "POST", releasesPath(projectId), { mapId: map.id, revision: 1 })).status, 404)
  const history = await (await request(studio.base, "GET", releasesPath(projectId))).json()
  assert.equal(history.recommendedVersion, "1")
  assert.deepEqual(history.releases.map(({ version }) => version), ["1"])
  const legacyHistory = await (await request(studio.base, "GET", releasesPath(legacyOnlyId))).json()
  assert.deepEqual(legacyHistory, { projectId: legacyOnlyId, recommendedVersion: null, releases: [] })
  const catalog = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
  assert.deepEqual(catalog.projects.map(({ id, recommendedVersion }) => [id, recommendedVersion]), [[projectId, "1"]])
})

test("战役发布验证关卡归属，下载校验版本与哈希格式", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base)
  const otherId = await createProject(studio.base, "北境")
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, map.id)
  const response = await publish(studio.base, projectId, level.id)
  assert.equal(response.status, 201)
  const { manifest } = await response.json()
  assert.equal((await publish(studio.base, otherId, level.id)).status, 404)
  for (const payload of [{}, { levelIds: [] }, { levelIds: ["bad"] }, { levelIds: [level.id, level.id] }]) {
    const failure = await request(studio.base, "POST", campaignPath(projectId), payload)
    assert.equal(failure.status, 400)
    assert.match((await failure.json()).path, /^levelIds/)
  }
  for (const version of ["abc", "0", "01", "1.0", "99"]) {
    assert.equal((await request(studio.base, "GET", manifestPath(projectId, version))).status, 404)
  }
  const sha = fileAt(manifest, CHAPTER_PATH).sha256
  for (const badSha of [sha.toUpperCase(), sha.slice(0, 63), `${sha}0`, "deadbeef".repeat(8)]) {
    assert.equal((await request(studio.base, "GET", blobPath(badSha))).status, 404)
  }
})

test("服务器身份持久化、项目隔离与关卡和内容快照去重", async () => {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-identity-"))
  let studio = await startStudio({ directory })
  try {
    const published = []
    for (const name of ["灰谷", "北境"]) {
      const projectId = await createProject(studio.base, name)
      const map = await createMap(studio.base, projectId, rowsDocument)
      const level = await createLevel(studio.base, projectId, map.id)
      const response = await publish(studio.base, projectId, level.id)
      assert.equal(response.status, 201)
      published.push(await response.json())
    }
    const [first, second] = published.map(({ manifest }) => manifest)
    for (const path of [CHAPTER_PATH, "campaign/content.json"]) {
      assert.equal(fileAt(first, path).sha256, fileAt(second, path).sha256)
    }
    const hashes = new Set([first, second].flatMap(({ files }) => files.map(({ sha256 }) => sha256)))
    assert.deepEqual(new Set(await readdir(join(directory, "releases", "blobs"))), hashes)
    const catalog = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
    assert.deepEqual(new Set(catalog.projects.map(({ name }) => name)), new Set(["灰谷", "北境"]))
    await studio.stop()
    studio = await startStudio({ directory })
    const after = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
    assert.equal(after.serverId, catalog.serverId)
    const response = await request(studio.base, "GET", manifestPath(first.projectId, first.version))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), first)
  } finally {
    await studio.cleanup()
  }
})

// ---- P3：素材依赖纳入发布与离线清单 -------------------------------------------

// 最小 PNG 头（服务端只读魔数与 IHDR，不解码像素）。
function makePng(width, height) {
  const header = Buffer.alloc(25)
  header.write("\x89PNG\r\n\x1a\n", 0, "binary")
  header.writeUInt32BE(13, 8)
  header.write("IHDR", 12, "ascii")
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return header
}

async function putAsset(base, projectId, descriptor) {
  const response = await request(base, "PUT", `/api/v1/projects/${projectId}/assets/${descriptor.id}`, descriptor)
  assert.equal(response.status, descriptor.expectedStatus ?? (descriptor.__exists ? 200 : 201), JSON.stringify(descriptor))
  return response
}

async function uploadAssetBlob(base, projectId, assetId, bytes) {
  const response = await fetch(`${base}/api/v1/projects/${projectId}/assets/${assetId}/blob`, {
    method: "POST",
    headers: { "Content-Type": "image/png" },
    body: bytes,
  })
  assert.equal(response.status, 200, `上传 ${assetId} 失败`)
  return response.json()
}

// 引用三类素材的草稿（4×4 地图，建筑 2×2 放 (2,2) 避开单位行）。
const assetsDocument = {
  id: "release_assets",
  name: "素材发布",
  rows: ["....", ".f..", "....", "...."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
  buildings: [{ instance_id: "b1", asset_id: "watch.tower", x: 2, y: 2, rotation: 0 }],
  props: [{ x: 0, y: 0, asset_id: "oak.tree" }],
  tile_overrides: { "1,0": { asset_id: "grass.tile" } },
  user_assets: { "oak.tree": { id: "oak.tree", kind: "plant", name: "过期快照" } },
}

const towerDescriptor = {
  id: "watch.tower",
  kind: "building",
  name: "哨塔",
  image: "https://example.com/tower.png",
  render: { footprint: { w: 2, h: 2 } },
}
const oakDescriptor = { id: "oak.tree", kind: "plant", name: "橡树", image: "https://example.com/oak.png" }
const grassDescriptor = { id: "grass.tile", kind: "terrain", name: "草地", image: "https://example.com/grass.png" }

async function seedAssets(base, projectId, towerBytes = makePng(64, 16)) {
  await putAsset(base, projectId, towerDescriptor)
  await uploadAssetBlob(base, projectId, "watch.tower", towerBytes)
  await putAsset(base, projectId, oakDescriptor)
  await uploadAssetBlob(base, projectId, "oak.tree", makePng(16, 16))
  await putAsset(base, projectId, grassDescriptor)
  await uploadAssetBlob(base, projectId, "grass.tile", makePng(32, 32))
}

test("素材发布：四向建筑打包、快照固化、ZIP 与 manifest 同源", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const towerBytes = makePng(64, 16)
    await seedAssets(studio.base, projectId, towerBytes)
    const created = await createMap(studio.base, projectId, assetsDocument)

    const level = await createLevel(studio.base, projectId, created.id)
    const response = await publish(studio.base, projectId, level.id)
    assert.equal(response.status, 201)
    const body = await response.json()
    const manifest = body.manifest

    // requires 增补素材能力；files = entry + library + 三张原图（blobs/<前2>/<sha> 布局）。
    assert.deepEqual(manifest.requires, ["battlefield.b2.v1", "builtin.content.v1", "campaign.v1", "project_content.v1", "user_assets.v1"])
    const paths = manifest.files.map((file) => file.path)
    assert.equal(manifest.files.length, 7)
    for (const file of manifest.files.filter(({ path }) => path.startsWith("blobs/"))) {
      assert.match(file.path, /^blobs\/[0-9a-f]{2}\/[0-9a-f]{64}$/)
      assert.equal(file.mediaType, "application/octet-stream")
      assert.ok(Number.isInteger(file.size) && file.size > 0)
    }
    const towerSha = createHash("sha256").update(towerBytes).digest("hex")
    assert.ok(paths.includes(`blobs/${towerSha.slice(0, 2)}/${towerSha}`))

    // entry.json 的 user_assets 快照在发布时重新固化：过期快照被当前库描述符覆盖。
    const entryFile = fileAt(manifest, CHAPTER_PATH)
    const entryBytes = Buffer.from(await (await request(studio.base, "GET", blobPath(entryFile.sha256))).arrayBuffer())
    const entry = JSON.parse(entryBytes.toString("utf8"))
    assert.equal(entry.user_assets["oak.tree"].name, "橡树")
    assert.equal(entry.user_assets["watch.tower"].render.direction_mode, "four_directions")
    assert.equal(entry.user_assets["watch.tower"].sha256, towerSha)

    // library.json：被引素材快照集合，结构与项目库一致、按 id 排序。
    const libraryFile = fileAt(manifest, LIBRARY_PATH)
    const libraryBytes = Buffer.from(await (await request(studio.base, "GET", blobPath(libraryFile.sha256))).arrayBuffer())
    assert.equal(createHash("sha256").update(libraryBytes).digest("hex"), libraryFile.sha256)
    const library = JSON.parse(libraryBytes.toString("utf8"))
    assert.equal(library.version, 1)
    assert.deepEqual(
      library.assets.map((asset) => asset.id),
      ["grass.tile", "oak.tree", "watch.tower"],
    )
    assert.equal(library.assets.find((asset) => asset.id === "watch.tower").width, 64)
    assert.equal(library.assets.find((asset) => asset.id === "watch.tower").height, 16)

    // 原图跨根复制：发布 blob 端点返回原始字节（Godot 端魔数解码同链）。
    const towerBlob = Buffer.from(await (await request(studio.base, "GET", blobPath(towerSha))).arrayBuffer())
    assert.ok(towerBlob.equals(towerBytes))

    // 离线 ZIP 与 manifest 同源：全部文件逐项入包且哈希吻合。
    const packagePath = manifestPath(projectId, "1").replace(/\/manifest$/, "/package.zip")
    const packageResponse = await request(studio.base, "GET", packagePath)
    assert.equal(packageResponse.status, 200)
    const archive = unzipSync(new Uint8Array(await packageResponse.arrayBuffer()))
    assert.deepEqual(Object.keys(archive).sort(), ["manifest.json", ...paths].sort())
    for (const file of manifest.files) {
      assert.equal(createHash("sha256").update(archive[file.path]).digest("hex"), file.sha256)
    }
    const zipManifest = JSON.parse(Buffer.from(archive["manifest.json"]).toString("utf8"))
    assert.deepEqual(zipManifest.files, manifest.files)
    // ZIP 内 library.json 与远程一致；原图字节与上传原始字节一致。
    assert.deepEqual(JSON.parse(Buffer.from(archive["assets/library.json"]).toString("utf8")), library)
    assert.ok(Buffer.from(archive[`blobs/${towerSha.slice(0, 2)}/${towerSha}`]).equals(towerBytes))

    // 磁盘布局：素材 blob 落在发布根 blobs/<sha>（与 entry 同池，内容寻址去重）。
    await readFile(join(studio.directory, "releases", "blobs", towerSha))
  } finally {
    await studio.cleanup()
  }
})

test("缺引用与缺字节：发布前置 422 定位且不落任何文件", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    await seedAssets(studio.base, projectId)

    // 库中不存在的引用。
    const ghostDocument = { ...assetsDocument, buildings: [{ instance_id: "b1", asset_id: "ghost.tower", x: 2, y: 2, rotation: 0 }] }
    const ghostMap = await createMap(studio.base, projectId, ghostDocument)
    const ghostLevel = await createLevel(studio.base, projectId, ghostMap.id)
    const ghost = await publish(studio.base, projectId, ghostLevel.id)
    assert.equal(ghost.status, 422)
    const ghostBody = await ghost.json()
    assert.equal(ghostBody.path, "buildings[0].asset_id")
    assert.match(ghostBody.error, /ghost\.tower/)

    // 建档但未上传字节的引用。
    await putAsset(studio.base, projectId, { id: "bush.plant", kind: "plant", name: "灌木", image: "https://example.com/bush.png" })
    const bareDocument = { ...assetsDocument, props: [{ x: 0, y: 0, asset_id: "bush.plant" }] }
    const bareMap = await createMap(studio.base, projectId, bareDocument)
    const bareLevel = await createLevel(studio.base, projectId, bareMap.id)
    const bare = await publish(studio.base, projectId, bareLevel.id)
    assert.equal(bare.status, 422)
    const bareBody = await bare.json()
    assert.equal(bareBody.path, "props[0].asset_id.sha256")
    assert.match(bareBody.error, /尚未上传/)

    // 两次失败都不落文件：无版本目录、无公共目录。
    await assert.rejects(readFile(join(studio.directory, "releases", projectId, "catalog.json")), /ENOENT/)
    await assert.rejects(readdir(join(studio.directory, "releases", projectId)), /ENOENT/)
  } finally {
    await studio.cleanup()
  }
})

test("替换不污染已发布版；同修订依赖变化得新版本；同依赖幂等", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const towerA = makePng(64, 16)
    await seedAssets(studio.base, projectId, towerA)
    const created = await createMap(studio.base, projectId, assetsDocument)

    const level = await createLevel(studio.base, projectId, created.id)
    const first = await publish(studio.base, projectId, level.id)
    assert.equal(first.status, 201)
    const firstBody = await first.json()
    const firstManifest = firstBody.manifest

    // 同修订同依赖重发 → 幂等 200 原样。
    const again = await publish(studio.base, projectId, level.id)
    assert.equal(again.status, 200)
    assert.deepEqual(await again.json(), firstBody)

    // 素材替换：换图 + 改名（同 ID）。
    const towerB = makePng(128, 32)
    const renamed = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/assets/watch.tower`, {
      ...towerDescriptor,
      name: "石制哨塔",
    })
    assert.equal(renamed.status, 200)
    await uploadAssetBlob(studio.base, projectId, "watch.tower", towerB)

    // 同地图修订但依赖变化 → 新版本 201，不是 200 覆盖。
    const second = await publish(studio.base, projectId, level.id)
    assert.equal(second.status, 201)
    const secondBody = await second.json()
    assert.equal(secondBody.version, "2")

    // 幂等再次生效（新依赖指纹）。
    const secondAgain = await publish(studio.base, projectId, level.id)
    assert.equal(secondAgain.status, 200)
    assert.deepEqual(await secondAgain.json(), secondBody)

    // 旧版本完全不受替换影响：manifest 不可变、entry 快照仍是图 A 与旧名。
    const oldManifest = await (await request(studio.base, "GET", manifestPath(projectId, "1"))).json()
    assert.deepEqual(oldManifest, firstManifest)
    const oldEntry = JSON.parse(
      Buffer.from(
        await (await request(studio.base, "GET", blobPath(fileAt(firstManifest, CHAPTER_PATH).sha256))).arrayBuffer(),
      ).toString("utf8"),
    )
    const towerASha = createHash("sha256").update(towerA).digest("hex")
    assert.equal(oldEntry.user_assets["watch.tower"].sha256, towerASha)
    assert.equal(oldEntry.user_assets["watch.tower"].name, "哨塔")
    const oldLibrary = JSON.parse(
      Buffer.from(
        await (await request(studio.base, "GET", blobPath(fileAt(firstManifest, LIBRARY_PATH).sha256))).arrayBuffer(),
      ).toString("utf8"),
    )
    assert.equal(oldLibrary.assets.find((asset) => asset.id === "watch.tower").name, "哨塔")

    // 新版本快照是新描述符（图 B + 新名）。
    const newEntry = JSON.parse(
      Buffer.from(
        await (await request(studio.base, "GET", blobPath(fileAt(secondBody.manifest, CHAPTER_PATH).sha256))).arrayBuffer(),
      ).toString("utf8"),
    )
    assert.equal(newEntry.user_assets["watch.tower"].sha256, createHash("sha256").update(towerB).digest("hex"))
    assert.equal(newEntry.user_assets["watch.tower"].name, "石制哨塔")

    // 旧图 A 的 blob 仍可取（不可变保留，供 v1 ZIP 重新打包）。
    const stillThere = await request(studio.base, "GET", blobPath(towerASha))
    assert.equal(stillThere.status, 200)
    // v1 ZIP 重取仍完整（旧字节未删）。
    const oldZip = await request(studio.base, "GET", manifestPath(projectId, "1").replace(/\/manifest$/, "/package.zip"))
    assert.equal(oldZip.status, 200)
    const oldArchive = unzipSync(new Uint8Array(await oldZip.arrayBuffer()))
    assert.ok(Buffer.from(oldArchive[`blobs/${towerASha.slice(0, 2)}/${towerASha}`]).equals(towerA))
  } finally {
    await studio.cleanup()
  }
})

test("双项目同 ID 资源不串：各自发布各自字节", async () => {
  const studio = await startStudio()
  try {
    const projectA = await createProject(studio.base, "灰谷")
    const projectB = await createProject(studio.base, "北境")

    const towerA = makePng(64, 16)
    const towerB = makePng(256, 64)
    for (const [project, bytes] of [
      [projectA, towerA],
      [projectB, towerB],
    ]) {
      await putAsset(studio.base, project, towerDescriptor)
      await uploadAssetBlob(studio.base, project, "watch.tower", bytes)
      await putAsset(studio.base, project, oakDescriptor)
      await uploadAssetBlob(studio.base, project, "oak.tree", makePng(16, 16))
      await putAsset(studio.base, project, grassDescriptor)
      await uploadAssetBlob(studio.base, project, "grass.tile", makePng(32, 32))
      const created = await createMap(studio.base, project, assetsDocument)
      const level = await createLevel(studio.base, project, created.id)
      const published = await publish(studio.base, project, level.id)
      assert.equal(published.status, 201, `项目 ${project} 发布失败`)
    }

    for (const [project, bytes] of [
      [projectA, towerA],
      [projectB, towerB],
    ]) {
      const manifestResponse = await request(studio.base, "GET", manifestPath(project, "1"))
      const manifest = await manifestResponse.json()
      const entry = JSON.parse(
        Buffer.from(
          await (await request(studio.base, "GET", blobPath(fileAt(manifest, CHAPTER_PATH).sha256))).arrayBuffer(),
        ).toString("utf8"),
      )
      const towerSha = createHash("sha256").update(bytes).digest("hex")
      assert.equal(entry.user_assets["watch.tower"].sha256, towerSha)
      const towerBlob = Buffer.from(await (await request(studio.base, "GET", blobPath(towerSha))).arrayBuffer())
      assert.ok(towerBlob.equals(bytes))
    }
  } finally {
    await studio.cleanup()
  }
})

// ---- P3 扩展：角色档案（profile）子资源纳入发布 ---------------------------------

function makeWav() {
  const buffer = Buffer.alloc(44)
  buffer.write("RIFF", 0, "ascii")
  buffer.writeUInt32LE(36, 4)
  buffer.write("WAVE", 8, "ascii")
  return buffer
}

test("角色档案发布：头像 / 表情 / 语音随主图打包且字节同源", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    await putAsset(studio.base, projectId, {
      id: "hero.knight",
      kind: "character",
      name: "骑士",
      image: "https://example.com/knight.png",
      animation: { frame_width: 32, frame_height: 32 },
    })
    const sheet = makePng(64, 32)
    await uploadAssetBlob(studio.base, projectId, "hero.knight", sheet)

    const uploadProfile = async (suffix, bytes, contentType) => {
      const response = await fetch(`${studio.base}/api/v1/projects/${projectId}/assets/hero.knight/profile/${suffix}`, {
        method: "POST",
        headers: { "Content-Type": contentType },
        body: bytes,
      })
      assert.equal(response.status, 200, suffix)
    }
    const avatar = makePng(96, 96)
    const turnaround = makePng(320, 180)
    const smile = makePng(32, 32)
    const hello = makeWav()
    await uploadProfile("avatar/blob", avatar, "image/png")
    await uploadProfile("turnaround/blob", turnaround, "image/png")
    await uploadProfile("expressions/smile/blob", smile, "image/png")
    await uploadProfile("voices/hello/blob", hello, "audio/wav")

    const document = {
      id: "release_profile",
      name: "角色档案发布",
      rows: ["...", ".f.", "..."],
      playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
      enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
      user_assets: { "hero.knight": { id: "hero.knight", kind: "character", name: "过期快照" } },
    }
    const created = await createMap(studio.base, projectId, document)
    const level = await createLevel(studio.base, projectId, created.id)
    const response = await publish(studio.base, projectId, level.id)
    assert.equal(response.status, 201)
    const { manifest } = await response.json()

    // 战役配置、关卡、内容快照和素材清单，加五个素材文件。
    assert.equal(manifest.files.length, 9, JSON.stringify(manifest.files.map((file) => file.path)))
    const paths = manifest.files.map((file) => file.path)
    for (const bytes of [sheet, avatar, turnaround, smile, hello]) {
      const sha = createHash("sha256").update(bytes).digest("hex")
      assert.ok(paths.includes(`blobs/${sha.slice(0, 2)}/${sha}`))
      const blob = Buffer.from(await (await request(studio.base, "GET", blobPath(sha))).arrayBuffer())
      assert.ok(blob.equals(bytes))
      await readFile(join(studio.directory, "releases", "blobs", sha))
    }

    // library.json 固化的角色描述符携带完整档案（label 一并保留）。
    const libraryFile = fileAt(manifest, LIBRARY_PATH)
    const libraryBytes = Buffer.from(await (await request(studio.base, "GET", blobPath(libraryFile.sha256))).arrayBuffer())
    const library = JSON.parse(libraryBytes.toString("utf8"))
    const hero = library.assets.find((asset) => asset.id === "hero.knight")
    assert.equal(hero.profile.avatar.sha256, createHash("sha256").update(avatar).digest("hex"))
    assert.equal(hero.profile.expressions.smile.sha256, createHash("sha256").update(smile).digest("hex"))
    assert.equal(hero.profile.voices.hello.mime, "audio/wav")
  } finally {
    await studio.cleanup()
  }
})

test("角色对话组随档案发布：library 固化两组对话内容", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const guardDialogues = [
      {
        id: "welcome",
        name: "招呼",
        conditions: [
          { type: "level", value: "ch01" },
          { type: "map", value: "test_town" },
        ],
        messages: [
          { senderId: "", text: "早安，商人！" },
          { senderId: "merchant", text: "早安，守卫！" },
        ],
      },
      { id: "idle", name: "闲谈", conditions: [], messages: [{ senderId: "", text: "今天天气不错。" }] },
    ]
    await putAsset(studio.base, projectId, {
      id: "town.guard",
      kind: "character",
      name: "守卫",
      image: "https://example.com/guard.png",
      animation: { frame_width: 32, frame_height: 32 },
      profile: { dialogues: guardDialogues },
    })
    await uploadAssetBlob(studio.base, projectId, "town.guard", makePng(64, 32))

    const document = {
      id: "release_dialogues",
      name: "对话组发布",
      rows: ["...", ".f.", "..."],
      playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
      enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
      user_assets: { "town.guard": { id: "town.guard", kind: "character", name: "过期快照" } },
    }
    const created = await createMap(studio.base, projectId, document)
    const level = await createLevel(studio.base, projectId, created.id)
    const response = await publish(studio.base, projectId, level.id)
    assert.equal(response.status, 201)
    const { manifest } = await response.json()

    // library.json 固化的守卫描述符携带两组完整对话（文字元数据原样入包，非 blob）。
    const libraryFile = fileAt(manifest, LIBRARY_PATH)
    const libraryBytes = Buffer.from(await (await request(studio.base, "GET", blobPath(libraryFile.sha256))).arrayBuffer())
    const library = JSON.parse(libraryBytes.toString("utf8"))
    const guard = library.assets.find((asset) => asset.id === "town.guard")
    assert.deepEqual(guard.profile.dialogues, guardDialogues)
  } finally {
    await studio.cleanup()
  }
})

test("角色档案字节缺失：发布前置 422 定位到 profile 且不落文件", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    await putAsset(studio.base, projectId, {
      id: "hero.knight",
      kind: "character",
      name: "骑士",
      image: "https://example.com/knight.png",
      animation: { frame_width: 32, frame_height: 32 },
    })
    await uploadAssetBlob(studio.base, projectId, "hero.knight", makePng(64, 32))

    // 直接改库文件伪造「描述符登记了 sha 但字节缺失」的档案条目。
    const libraryPath = join(studio.directory, "assets", projectId, "library.json")
    const library = JSON.parse((await readFile(libraryPath, "utf8")).toString("utf8"))
    library.assets[0].profile = { voices: { orphan: { sha256: "b".repeat(64), bytes: 3, mime: "audio/wav" } } }
    await writeFile(libraryPath, JSON.stringify(library))

    const document = {
      id: "release_orphan",
      name: "档案缺失发布",
      rows: ["...", ".f.", "..."],
      playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
      enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
      user_assets: { "hero.knight": { id: "hero.knight", kind: "character", name: "过期快照" } },
    }
    const created = await createMap(studio.base, projectId, document)
    const level = await createLevel(studio.base, projectId, created.id)
    const response = await publish(studio.base, projectId, level.id)
    assert.equal(response.status, 422)
    const body = await response.json()
    assert.equal(body.path, "assets[hero.knight].profile")
    assert.match(body.error, /voice\/orphan/)
    await assert.rejects(readdir(join(studio.directory, "releases", projectId)), /ENOENT/)
  } finally {
    await studio.cleanup()
  }
})

// —— 沉浸舞台特效/技能纯描述符发布兼容 ——————————————————————————————————

const effectAssetDescriptor = {
  id: "fx_sword_slash",
  kind: "effect",
  name: "剑斩",
  tags: ["demo"],
  effect: {
    version: 1,
    frameWidth: 64,
    frameHeight: 64,
    columns: 2,
    frameCount: 4,
    fps: 12,
    pivotX: 32,
    pivotY: 64,
    pngBase64: makePng(128, 128).toString("base64"),
    source: "pixelfx/sword_slash",
  },
}

const skillAssetDescriptor = {
  id: "demo_sword_slash",
  kind: "skill",
  name: "演示·剑斩",
  tags: ["demo"],
  effectId: "fx_sword_slash",
}

// 技能经 user_assets 快照进文档；effect 依赖闭包由发布侧自动携带。
const effectSkillDocument = {
  id: "release_fx_skill",
  name: "特效技能发布",
  rows: ["....", ".f..", "...."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
  props: [{ x: 0, y: 0, asset_id: "oak.tree" }],
  user_assets: { "demo_sword_slash": { id: "demo_sword_slash", kind: "skill", name: "过期快照" } },
}

test("特效/技能纯描述符发布：免 sha、技能闭包携带特效、无独立 blob", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    await putAsset(studio.base, projectId, effectAssetDescriptor)
    await putAsset(studio.base, projectId, skillAssetDescriptor)
    await putAsset(studio.base, projectId, oakDescriptor)
    await uploadAssetBlob(studio.base, projectId, "oak.tree", makePng(16, 16))

    const created = await createMap(studio.base, projectId, effectSkillDocument)
    const level = await createLevel(studio.base, projectId, created.id)
    const response = await publish(studio.base, projectId, level.id)
    assert.equal(response.status, 201)
    const manifest = (await response.json()).manifest

    // files = 4 个 campaign/素材登记文件 + 唯一图像 blob（oak.tree）；特效/技能无 blob。
    const paths = manifest.files.map((file) => file.path)
    assert.equal(manifest.files.length, 5)
    const blobPaths = paths.filter((path) => path.startsWith("blobs/"))
    assert.equal(blobPaths.length, 1)

    // library.json：技能 + 闭包携带的特效 + 被引植物；纯描述符 sha256 保持缺失。
    const libraryBytes = Buffer.from(
      await (await request(studio.base, "GET", blobPath(fileAt(manifest, LIBRARY_PATH).sha256))).arrayBuffer(),
    )
    const library = JSON.parse(libraryBytes.toString("utf8"))
    assert.deepEqual(
      library.assets.map((asset) => asset.id),
      ["demo_sword_slash", "fx_sword_slash", "oak.tree"],
    )
    assert.equal(library.assets.find((asset) => asset.id === "fx_sword_slash").sha256, undefined)
    assert.equal(library.assets.find((asset) => asset.id === "demo_sword_slash").effectId, "fx_sword_slash")
    assert.equal(library.assets.find((asset) => asset.id === "oak.tree").sha256, createHash("sha256").update(makePng(16, 16)).digest("hex"))

    // entry.json 的 user_assets 快照重固化：技能取当前库描述符（过期快照被覆盖）。
    const entryBytes = Buffer.from(
      await (await request(studio.base, "GET", blobPath(fileAt(manifest, CHAPTER_PATH).sha256))).arrayBuffer(),
    )
    const entry = JSON.parse(entryBytes.toString("utf8"))
    assert.equal(entry.user_assets["demo_sword_slash"].name, "演示·剑斩")
    assert.equal(entry.user_assets["fx_sword_slash"].effect.frameWidth, 64)
  } finally {
    await studio.cleanup()
  }
})
