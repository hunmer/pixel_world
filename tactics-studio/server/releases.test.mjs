import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { request as httpRequest } from "node:http"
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
  const directory = options.directory ?? (await mkdtemp(join(tmpdir(), "tactics-studio-releases-")))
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

async function publish(base, projectId, mapId, revision) {
  return request(base, "POST", releasesPath(projectId), { mapId, revision })
}

// 原生 http 客户端：路径不做 URL 归一化（可发 %2e%2e 这类穿越段）。
function rawRequest(base, path, method = "GET", body) {
  return new Promise((resolve) => {
    const target = new URL(base)
    const headers = {}
    if (body !== undefined) headers["Content-Type"] = "application/json"
    const clientRequest = httpRequest(
      { hostname: target.hostname, port: target.port, path, method, headers },
      (response) => {
        response.resume()
        response.on("close", () => resolve({ status: response.statusCode }))
      },
    )
    clientRequest.on("error", () => resolve({ transport: "rejected" }))
    clientRequest.end(body)
  })
}

test("发布全链路：固定修订、manifest 结构与内容寻址 blob", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const created = await createMap(studio.base, projectId, rowsDocument)

    const response = await publish(studio.base, projectId, created.id, 1)
    assert.equal(response.status, 201)
    const body = await response.json()
    assert.equal(body.version, "1")
    assert.equal(body.release.mapId, created.id)
    assert.equal(body.release.draftRevision, 1)
    assert.equal(body.release.manifest, manifestPath(projectId, "1"))
    assert.equal(new Date(body.release.createdAt).toISOString(), body.release.createdAt)
    assert.deepEqual(body.validation, { ok: true, requires: ["battlefield.b2.v1", "builtin.content.v1"] })

    const manifest = body.manifest
    assert.deepEqual(Object.keys(manifest), [
      "schemaVersion",
      "projectId",
      "version",
      "draftRevision",
      "record",
      "requires",
      "entry",
      "files",
    ])
    assert.equal(manifest.schemaVersion, 1)
    assert.equal(manifest.projectId, projectId)
    assert.equal(manifest.version, "1")
    assert.equal(manifest.draftRevision, 1)
    // record 自描述：清单自带目录记录（发布中断恢复的基石），与 catalog 登记一致。
    assert.deepEqual(manifest.record, {
      mapId: created.id,
      draftRevision: 1,
      createdAt: body.release.createdAt,
      depsFingerprint: "",
    })
    assert.equal(manifest.entry.kind, "battlefield")
    assert.equal(manifest.entry.path, "maps/entry.json")
    assert.equal(manifest.files.length, 1)
    const [file] = manifest.files
    assert.equal(file.path, "maps/entry.json")
    assert.match(file.sha256, SHA256_PATTERN)
    assert.equal(file.mediaType, "application/json")
    assert.ok(Number.isInteger(file.size) && file.size > 0)

    // 目录：协议版本、持久化服务器身份、项目与推荐版本。
    const catalogResponse = await request(studio.base, "GET", "/api/v1/catalog")
    assert.equal(catalogResponse.status, 200)
    const catalog = await catalogResponse.json()
    assert.equal(catalog.schemaVersion, 1)
    assert.match(catalog.serverId, UUID_PATTERN)
    assert.deepEqual(catalog.projects, [{ id: projectId, name: "灰谷", recommendedVersion: "1" }])

    // manifest 端点返回同一份不可变清单。
    const manifestResponse = await request(studio.base, "GET", manifestPath(projectId, "1"))
    assert.equal(manifestResponse.status, 200)
    assert.match(manifestResponse.headers.get("cache-control") ?? "", /immutable/)
    assert.deepEqual(await manifestResponse.json(), manifest)

    const packagePath = manifestPath(projectId, "1").replace(/\/manifest$/, "/package.zip")
    const packageResponse = await request(studio.base, "GET", packagePath)
    assert.equal(packageResponse.status, 200)
    assert.match(packageResponse.headers.get("content-disposition") ?? "", /^attachment;.*\.zip/)
    const archive = unzipSync(new Uint8Array(await packageResponse.arrayBuffer()))
    assert.deepEqual(Object.keys(archive).sort(), ["manifest.json", file.path].sort())
    assert.deepEqual(JSON.parse(Buffer.from(archive["manifest.json"]).toString("utf8")), { ...manifest, serverId: catalog.serverId })
    assert.equal(createHash("sha256").update(archive[file.path]).digest("hex"), file.sha256)
    assert.equal((await request(studio.base, "GET", packagePath.replace("/1/", "/2/"))).status, 404)

    // blob 端点返回原始字节：哈希吻合、内容即草稿文档。
    const blobResponse = await request(studio.base, "GET", blobPath(file.sha256))
    assert.equal(blobResponse.status, 200)
    assert.match(blobResponse.headers.get("content-type") ?? "", /application\/json/)
    assert.equal(blobResponse.headers.get("etag"), `"${file.sha256}"`)
    const bytes = Buffer.from(await blobResponse.arrayBuffer())
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256)
    assert.deepEqual(JSON.parse(bytes.toString("utf8")), rowsDocument)
    assert.equal(bytes.length, file.size)

    // 磁盘布局：不可变清单与内容寻址 blob 均已落盘。
    const onDisk = JSON.parse(await readFile(join(studio.directory, "releases", projectId, "releases", "1", "manifest.json"), "utf8"))
    assert.deepEqual(onDisk, manifest)
    await readFile(join(studio.directory, "releases", "blobs", file.sha256))
  } finally {
    await studio.cleanup()
  }
})

test("幂等与不可变：同修订重发返回原版本，新修订不影响已发布内容", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const created = await createMap(studio.base, projectId, rowsDocument)

    const first = await publish(studio.base, projectId, created.id, 1)
    assert.equal(first.status, 201)
    const firstBody = await first.json()
    const firstSha = firstBody.manifest.files[0].sha256
    const firstBlob = Buffer.from(await (await request(studio.base, "GET", blobPath(firstSha))).arrayBuffer())

    // 幂等：相同 (mapId, revision) 再发布返回 200、同一版本与同一清单，不新增文件。
    const again = await publish(studio.base, projectId, created.id, 1)
    assert.equal(again.status, 200)
    const againBody = await again.json()
    assert.equal(againBody.version, "1")
    assert.equal(againBody.release.createdAt, firstBody.release.createdAt)
    assert.deepEqual(againBody.manifest, firstBody.manifest)
    assert.deepEqual(await readdir(join(studio.directory, "releases", projectId, "releases")), ["1"])

    // 草稿演进到修订 2 后，旧修订不再可发布（内容已无法取回）。
    await saveMap(studio.base, projectId, created.id, 1, rowsDocumentV2)
    const stale = await publish(studio.base, projectId, created.id, 1)
    assert.equal(stale.status, 409)
    const conflict = await stale.json()
    assert.equal(conflict.revision, 2)
    assert.equal(typeof conflict.error, "string")

    // 新修订发布为新版本；版本 1 的清单与字节保持不变。
    const second = await publish(studio.base, projectId, created.id, 2)
    assert.equal(second.status, 201)
    const secondBody = await second.json()
    assert.equal(secondBody.version, "2")
    assert.equal(secondBody.manifest.draftRevision, 2)
    assert.equal(secondBody.manifest.version, "2")
    assert.notEqual(secondBody.manifest.files[0].sha256, firstSha)

    const firstManifest = await request(studio.base, "GET", manifestPath(projectId, "1"))
    assert.deepEqual(await firstManifest.json(), firstBody.manifest)
    const firstBlobAgain = Buffer.from(await (await request(studio.base, "GET", blobPath(firstSha))).arrayBuffer())
    assert.deepEqual(firstBlobAgain, firstBlob)

    const catalog = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
    assert.equal(catalog.projects[0].recommendedVersion, "2")
    assert.deepEqual(await readdir(join(studio.directory, "releases", projectId, "releases")), ["1", "2"])
  } finally {
    await studio.cleanup()
  }
})

test("坏请求、跨项目与路径穿越全部拒绝", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const otherId = await createProject(studio.base, "北境")
    const created = await createMap(studio.base, projectId, rowsDocument)
    await publish(studio.base, projectId, created.id, 1) // 先有一份合法发布，供下述探测

    // 未知项目与穿越段一律 404，且绝不落盘到 releases 根之外。
    assert.equal((await request(studio.base, "POST", releasesPath("287a3b1e-6c9e-4a2b-9f3d-1c2b3a4b5c6d"), { mapId: created.id, revision: 1 })).status, 404)
    assert.equal((await rawRequest(studio.base, "/api/v1/projects/%2e%2e/releases", "POST", JSON.stringify({ mapId: created.id, revision: 1 }))).status, 404)
    assert.equal((await rawRequest(studio.base, "/api/v1/projects/..%2f..%2freleases", "POST", JSON.stringify({ mapId: created.id, revision: 1 }))).status, 404)

    // 坏请求体：字段缺失、类型错误与范围错误均 400 且带定位。
    for (const [label, payload] of [
      ["空对象", {}],
      ["mapId 缺失", { revision: 1 }],
      ["mapId 非法", { mapId: "not-a-uuid", revision: 1 }],
      ["revision 缺失", { mapId: created.id }],
      ["revision 字符串", { mapId: created.id, revision: "1" }],
      ["revision 为零", { mapId: created.id, revision: 0 }],
      ["revision 负数", { mapId: created.id, revision: -1 }],
      ["revision 小数", { mapId: created.id, revision: 1.5 }],
    ]) {
      const response = await request(studio.base, "POST", releasesPath(projectId), payload)
      assert.equal(response.status, 400, label)
      const failure = await response.json()
      assert.equal(typeof failure.error, "string", label)
      assert.ok(failure.path === "mapId" || failure.path === "revision", label)
    }

    // 未知草稿与跨项目草稿均 404。
    assert.equal((await publish(studio.base, projectId, "7e1d9c0a-52b8-4b1f-a3d6-8f0e1d2c3b4a", 1)).status, 404)
    assert.equal((await publish(studio.base, otherId, created.id, 1)).status, 404)

    // manifest 端点：非法版本号、穿越段、未知项目与未知版本全部 404。
    for (const path of [
      manifestPath(projectId, "abc"),
      manifestPath(projectId, "0"),
      manifestPath(projectId, "01"),
      manifestPath(projectId, "1.0"),
      manifestPath(projectId, "99"),
      manifestPath("287a3b1e-6c9e-4a2b-9f3d-1c2b3a4b5c6d", "1"),
    ]) {
      assert.equal((await request(studio.base, "GET", path)).status, 404, path)
    }
    assert.equal((await rawRequest(studio.base, `/api/v1/catalog/${projectId}/releases/..%2f..%2fserver/manifest`)).status, 404)

    // blob 端点：非小写、长度错误、穿越段与不存在的哈希全部 404。
    const sha = (await (await publish(studio.base, projectId, created.id, 1)).json()).manifest.files[0].sha256
    for (const path of [
      blobPath(sha.toUpperCase()),
      blobPath(sha.slice(0, 63)),
      blobPath(`${sha}0`),
      blobPath(sha.replace(/[0-9a-f]/, "g")),
      blobPath("deadbeef".repeat(8)),
    ]) {
      assert.equal((await request(studio.base, "GET", path)).status, 404, path)
    }
    assert.equal((await rawRequest(studio.base, "/api/v1/blobs/..%2fserver.json")).status, 404)
  } finally {
    await studio.cleanup()
  }
})

test("服务器身份持久化、项目隔离与内容寻址去重", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tactics-studio-identity-"))
  let studio = await startStudio({ directory })
  try {
    const firstId = await createProject(studio.base, "灰谷")
    const secondId = await createProject(studio.base, "北境")
    const firstMap = await createMap(studio.base, firstId, rowsDocument)
    const secondMap = await createMap(studio.base, secondId, rowsDocument)

    // 相同内容 → 相同哈希：两项目各一份 v1，blob 全局只有一份。
    const firstRelease = await (await publish(studio.base, firstId, firstMap.id, 1)).json()
    const secondRelease = await (await publish(studio.base, secondId, secondMap.id, 1)).json()
    assert.equal(firstRelease.version, "1")
    assert.equal(secondRelease.version, "1")
    assert.equal(firstRelease.manifest.files[0].sha256, secondRelease.manifest.files[0].sha256)
    assert.deepEqual(await readdir(join(directory, "releases", "blobs")), [firstRelease.manifest.files[0].sha256])

    // 目录两项目并列且互相隔离，名称取自各自档案。
    const catalog = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
    assert.deepEqual(
      catalog.projects.map(({ id, name, recommendedVersion }) => ({ id, name, recommendedVersion })),
      [
        { id: firstId, name: "灰谷", recommendedVersion: "1" },
        { id: secondId, name: "北境", recommendedVersion: "1" },
      ].sort((a, b) => (a.id < b.id ? -1 : 1)),
    )

    // 服务器身份在重启后保持不变（地址/端口变动不改变服务身份）。
    const serverId = catalog.serverId
    await studio.stop()
    studio = await startStudio({ directory })
    const afterRestart = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
    assert.equal(afterRestart.serverId, serverId)
    // 重启后旧版本清单仍可读（不可变存储跨进程存活）。
    const manifest = await request(studio.base, "GET", manifestPath(firstId, "1"))
    assert.equal(manifest.status, 200)
    assert.deepEqual(await manifest.json(), firstRelease.manifest)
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

    const response = await publish(studio.base, projectId, created.id, 1)
    assert.equal(response.status, 201)
    const body = await response.json()
    const manifest = body.manifest

    // requires 增补素材能力；files = entry + library + 三张原图（blobs/<前2>/<sha> 布局）。
    assert.deepEqual(manifest.requires, ["battlefield.b2.v1", "builtin.content.v1", "user_assets.v1"])
    const paths = manifest.files.map((file) => file.path)
    assert.equal(manifest.files.length, 5)
    assert.equal(paths[0], "maps/entry.json")
    assert.equal(paths[1], "assets/library.json")
    for (const file of manifest.files.slice(2)) {
      assert.match(file.path, /^blobs\/[0-9a-f]{2}\/[0-9a-f]{64}$/)
      assert.equal(file.mediaType, "application/octet-stream")
      assert.ok(Number.isInteger(file.size) && file.size > 0)
    }
    const towerSha = createHash("sha256").update(towerBytes).digest("hex")
    assert.ok(paths.includes(`blobs/${towerSha.slice(0, 2)}/${towerSha}`))

    // entry.json 的 user_assets 快照在发布时重新固化：过期快照被当前库描述符覆盖。
    const entryFile = manifest.files[0]
    const entryBytes = Buffer.from(await (await request(studio.base, "GET", blobPath(entryFile.sha256))).arrayBuffer())
    const entry = JSON.parse(entryBytes.toString("utf8"))
    assert.equal(entry.user_assets["oak.tree"].name, "橡树")
    assert.equal(entry.user_assets["watch.tower"].render.direction_mode, "four_directions")
    assert.equal(entry.user_assets["watch.tower"].sha256, towerSha)

    // library.json：被引素材快照集合，结构与项目库一致、按 id 排序。
    const libraryFile = manifest.files[1]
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
    const ghost = await publish(studio.base, projectId, ghostMap.id, 1)
    assert.equal(ghost.status, 422)
    const ghostBody = await ghost.json()
    assert.equal(ghostBody.path, "buildings[0].asset_id")
    assert.match(ghostBody.error, /ghost\.tower/)

    // 建档但未上传字节的引用。
    await putAsset(studio.base, projectId, { id: "bush.plant", kind: "plant", name: "灌木", image: "https://example.com/bush.png" })
    const bareDocument = { ...assetsDocument, props: [{ x: 0, y: 0, asset_id: "bush.plant" }] }
    const bareMap = await createMap(studio.base, projectId, bareDocument)
    const bare = await publish(studio.base, projectId, bareMap.id, 1)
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

    const first = await publish(studio.base, projectId, created.id, 1)
    assert.equal(first.status, 201)
    const firstBody = await first.json()
    const firstManifest = firstBody.manifest

    // 同修订同依赖重发 → 幂等 200 原样。
    const again = await publish(studio.base, projectId, created.id, 1)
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
    const second = await publish(studio.base, projectId, created.id, 1)
    assert.equal(second.status, 201)
    const secondBody = await second.json()
    assert.equal(secondBody.version, "2")

    // 幂等再次生效（新依赖指纹）。
    const secondAgain = await publish(studio.base, projectId, created.id, 1)
    assert.equal(secondAgain.status, 200)
    assert.deepEqual(await secondAgain.json(), secondBody)

    // 旧版本完全不受替换影响：manifest 不可变、entry 快照仍是图 A 与旧名。
    const oldManifest = await (await request(studio.base, "GET", manifestPath(projectId, "1"))).json()
    assert.deepEqual(oldManifest, firstManifest)
    const oldEntry = JSON.parse(
      Buffer.from(
        await (await request(studio.base, "GET", blobPath(firstManifest.files[0].sha256))).arrayBuffer(),
      ).toString("utf8"),
    )
    const towerASha = createHash("sha256").update(towerA).digest("hex")
    assert.equal(oldEntry.user_assets["watch.tower"].sha256, towerASha)
    assert.equal(oldEntry.user_assets["watch.tower"].name, "哨塔")
    const oldLibrary = JSON.parse(
      Buffer.from(
        await (await request(studio.base, "GET", blobPath(firstManifest.files[1].sha256))).arrayBuffer(),
      ).toString("utf8"),
    )
    assert.equal(oldLibrary.assets.find((asset) => asset.id === "watch.tower").name, "哨塔")

    // 新版本快照是新描述符（图 B + 新名）。
    const newEntry = JSON.parse(
      Buffer.from(
        await (await request(studio.base, "GET", blobPath(secondBody.manifest.files[0].sha256))).arrayBuffer(),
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
      const published = await publish(studio.base, project, created.id, 1)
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
          await (await request(studio.base, "GET", blobPath(manifest.files[0].sha256))).arrayBuffer(),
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
    const response = await publish(studio.base, projectId, created.id, 1)
    assert.equal(response.status, 201)
    const { manifest } = await response.json()

    // entry + library + 主图 + 头像 + 三视图 + 表情 + 语音 = 7 个文件。
    assert.equal(manifest.files.length, 7, JSON.stringify(manifest.files.map((file) => file.path)))
    const paths = manifest.files.map((file) => file.path)
    for (const bytes of [sheet, avatar, turnaround, smile, hello]) {
      const sha = createHash("sha256").update(bytes).digest("hex")
      assert.ok(paths.includes(`blobs/${sha.slice(0, 2)}/${sha}`))
      const blob = Buffer.from(await (await request(studio.base, "GET", blobPath(sha))).arrayBuffer())
      assert.ok(blob.equals(bytes))
      await readFile(join(studio.directory, "releases", "blobs", sha))
    }

    // library.json 固化的角色描述符携带完整档案（label 一并保留）。
    const libraryFile = manifest.files[1]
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
    const { writeFile } = await import("node:fs/promises")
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
    const response = await publish(studio.base, projectId, created.id, 1)
    assert.equal(response.status, 422)
    const body = await response.json()
    assert.equal(body.path, "assets[hero.knight].profile")
    assert.match(body.error, /voice\/orphan/)
    await assert.rejects(readdir(join(studio.directory, "releases", projectId)), /ENOENT/)
  } finally {
    await studio.cleanup()
  }
})
