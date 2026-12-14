import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createApp } from "./app.mjs"

// live-sync.test.mjs — 实时本地视图（live view）契约：普通保存即时进 live、
// 不产生新发布；live 自包含私有目录（manifest + blobs/ + history/），草稿独占
// 字节绝不写共享 blob 库（因此不可能经公开 blob 路由服务）；live 私有 blob
// 永不自动删除（任意多代保存后旧字节仍在——长时间运行的同步会话无固定代数
// /时间窗口限制）；history 仅作审计轮转；视图失效（removeLive）保留 blobs；
// 服务器重启自愈（rebuild 重建被删的 live）。
// 两进程重启验收（真实服务器 + Godot 双进程原位读取）见
// tools/studio_live_restart_driver.mjs / tests/studio_live_restart_contract.gd。

// 合法字符画草稿（rows 写法，图例走 DEFAULT_LEGEND）。
const rowsDocument = {
  id: "level_map_rows",
  name: "关卡底图",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
}

async function startStudio() {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-live-"))
  const database = join(directory, "projects.json")
  const app = createApp({ database })
  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const releases = join(directory, "releases")
  const stop = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  const cleanup = async () => {
    await stop()
    await rm(directory, { force: true, recursive: true })
  }
  return { app, base, releases, stop, cleanup }
}

function request(base, method, path, body) {
  return fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function createProject(base, name) {
  const response = await request(base, "POST", "/api/v1/projects", { name, description: "live 视图测试" })
  assert.equal(response.status, 201)
  const { project } = await response.json()
  return project.id
}

async function createMap(base, projectId, document) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/maps`, { document })
  assert.equal(response.status, 201)
  return response.json()
}

async function createLevel(base, projectId, document) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/levels`, { document })
  assert.equal(response.status, 201)
  return response.json()
}

async function saveLevel(base, projectId, levelId, revision, document) {
  const response = await request(base, "PUT", `/api/v1/projects/${projectId}/levels/${levelId}`, {
    revision,
    document,
  })
  return { response, body: await response.json().catch(() => null) }
}

async function publishCampaign(base, projectId, levelIds) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, { levelIds })
  assert.equal(response.status, 201)
  return response.json()
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"))
}

function readLiveManifest(releases, projectId) {
  return readJson(join(releases, projectId, "live", "manifest.json"))
}

// live 清单字节一律从自包含私有库读（绝不落共享库）。
function readLiveCampaign(releases, projectId) {
  const manifest = readLiveManifest(releases, projectId)
  const entry = manifest.files.find((file) => file.path === "campaign/campaign.json")
  const blob = join(releases, projectId, "live", "blobs", entry.sha256)
  assert.ok(existsSync(blob), `live blob ${entry.sha256.slice(0, 8)} 应在 live 私有库`)
  return { manifest, campaign: JSON.parse(readFileSync(blob, "utf8")) }
}

function liveBlobPath(releases, projectId, sha256) {
  return join(releases, projectId, "live", "blobs", sha256)
}

function readReleaseManifest(releases, projectId, version) {
  return readJson(join(releases, projectId, "releases", version, "manifest.json"))
}

function blobNames(releases) {
  const directory = join(releases, "blobs")
  if (!existsSync(directory)) return []
  return readdirSync(directory)
}

function campaignSha(manifest) {
  return manifest.files.find((file) => file.path === "campaign/campaign.json").sha256
}

test("普通保存即时进 live 且不产生新发布；草稿字节写 live 私有库", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "灰谷")
    const map = await createMap(studio.base, projectId, rowsDocument)
    const documentA = { mapId: map.id, name: "第一关" }
    const documentB = { mapId: map.id, name: "第二关", victory: { type: "rout" } }
    const levelA = await createLevel(studio.base, projectId, documentA)
    const levelB = await createLevel(studio.base, projectId, documentB)
    await publishCampaign(studio.base, projectId, [levelA.id, levelB.id])

    // 基线：发布后 live 立即可用，指向当前草稿字节。
    const initial = readLiveCampaign(studio.releases, projectId)
    assert.equal(initial.manifest.version, "live")
    assert.equal(initial.campaign.levels[0].name, "第一关")
    const published = readReleaseManifest(studio.releases, projectId, "1")
    const publishedContentSha = published.files.find((file) => file.path.endsWith("content.json")).sha256
    const liveContentSha = initial.manifest.files.find((file) => file.path.endsWith("content.json")).sha256
    assert.equal(liveContentSha, publishedContentSha, "同内容同哈希（内容寻址）")
    assert.ok(
      existsSync(liveBlobPath(studio.releases, projectId, liveContentSha)),
      "live 引用字节物理存放于 live 私有库（自包含）",
    )

    // 普通保存（不发布）：改第一关名字。
    const saved = await saveLevel(studio.base, projectId, levelA.id, 1, { ...documentA, name: "夜袭平原" })
    assert.equal(saved.response.status, 200)
    assert.equal(saved.body.revision, 2)

    const updated = readLiveCampaign(studio.releases, projectId)
    assert.equal(updated.campaign.levels[0].name, "夜袭平原", "保存后 live 战役即时更新")
    assert.equal(updated.campaign.levels[1].name, "第二关", "未保存的关卡不受影响")
    assert.equal(updated.manifest.version, "live")

    // 草稿独占字节只进 live 私有库，绝不写共享库。
    const draftOnlySha = campaignSha(updated.manifest)
    assert.ok(existsSync(liveBlobPath(studio.releases, projectId, draftOnlySha)))
    assert.ok(!blobNames(studio.releases).includes(draftOnlySha), "草稿独占哈希不出现在共享 blob 库")

    // 不发布：推荐版本与发布登记保持不变。
    const catalog = readJson(join(studio.releases, projectId, "catalog.json"))
    assert.equal(catalog.recommendedVersion, "1")
    assert.deepEqual(Object.keys(catalog.releases), ["1"])
    const releasesList = await (await request(studio.base, "GET", `/api/v1/projects/${projectId}/releases`)).json()
    assert.equal(releasesList.releases.length, 1)
    assert.equal(releasesList.releases[0].version, "1")

    // 未改动关卡的字节复用：live 第二关 blob 与草稿保存前一致（仍是同一哈希）。
    const levelTwoEntry = updated.manifest.files.find((file) => file.path === "campaign/levels/2.json")
    const initialLevelTwoEntry = initial.manifest.files.find((file) => file.path === "campaign/levels/2.json")
    assert.equal(levelTwoEntry.sha256, initialLevelTwoEntry.sha256)
  } finally {
    await studio.cleanup()
  }
})

test("草稿独占哈希不经公开 blob 路由服务；已发布 blob 仍可读", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "灰谷防线")
    const map = await createMap(studio.base, projectId, rowsDocument)
    const level = await createLevel(studio.base, projectId, { mapId: map.id, name: "前哨" })
    await publishCampaign(studio.base, projectId, [level.id])
    await saveLevel(studio.base, projectId, level.id, 1, { mapId: map.id, name: "前哨改" })

    // 草稿独占哈希：存在于服务器磁盘（live 私有库），但公开路由 404。
    const manifest = readLiveManifest(studio.releases, projectId)
    const published = readReleaseManifest(studio.releases, projectId, "1")
    const publishedShas = new Set(published.files.map((file) => file.sha256))
    const draftOnlyShas = manifest.files.map((file) => file.sha256).filter((sha) => !publishedShas.has(sha))
    assert.ok(draftOnlyShas.length > 0, "存在草稿独占哈希")
    for (const sha of draftOnlyShas) {
      assert.ok(existsSync(liveBlobPath(studio.releases, projectId, sha)), `草稿字节在 live 私有库 ${sha.slice(0, 8)}`)
      const response = await request(studio.base, "GET", `/api/v1/blobs/${sha}`)
      assert.equal(response.status, 404, `草稿独占哈希 ${sha.slice(0, 8)} 不经公开 blob 路由`)
    }

    // 已发布 blob：公开路由仍按发布协议返回字节。
    const publishedSha = published.files.find((file) => file.path.endsWith("content.json")).sha256
    const response = await request(studio.base, "GET", `/api/v1/blobs/${publishedSha}`)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), readFileSync(join(studio.releases, "blobs", publishedSha), "utf8"))
  } finally {
    await studio.cleanup()
  }
})

test("live 只落盘在服务器磁盘：发布路由只认数字版本", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "远山")
    const map = await createMap(studio.base, projectId, rowsDocument)
    const level = await createLevel(studio.base, projectId, { mapId: map.id, name: "前哨" })
    await publishCampaign(studio.base, projectId, [level.id])
    await saveLevel(studio.base, projectId, level.id, 1, { mapId: map.id, name: "前哨改" })

    const packageResponse = await request(
      studio.base,
      "GET",
      `/api/v1/catalog/${projectId}/releases/live/package.zip`,
    )
    assert.equal(packageResponse.status, 404, "live 不能经发布路由下载")
    const manifestResponse = await request(
      studio.base,
      "GET",
      `/api/v1/catalog/${projectId}/releases/live/manifest.json`,
    )
    assert.equal(manifestResponse.status, 404, "live 清单不经 HTTP 提供")
  } finally {
    await studio.cleanup()
  }
})

test("live 独占 blob 永不自动回收：任意代保存后旧字节仍在；共享库永不触碰", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "孤堡")
    const map = await createMap(studio.base, projectId, rowsDocument)
    const document = { mapId: map.id, name: "关口" }
    const level = await createLevel(studio.base, projectId, document)
    await publishCampaign(studio.base, projectId, [level.id])

    // 保存六代（每次改战役内容，各产生一代 live 独占 campaign 字节）——
    // 远超任何「保留窗口」的代数，验证无固定代数/时间窗口限制。
    const generations = []
    for (let index = 1; index <= 6; index += 1) {
      await saveLevel(studio.base, projectId, level.id, index, { ...document, name: `关口·${index}改` })
      const { manifest } = readLiveCampaign(studio.releases, projectId)
      generations.push(campaignSha(manifest))
    }
    const distinct = new Set(generations)
    assert.equal(distinct.size, 6, "六代保存产生六套 campaign 字节")

    // 长会话保护：全部历史代 blob（含最早的与被挤出 history 的）仍在磁盘——
    // 启动时捕获旧清单的运行中进程无论经历多少次保存都可按需懒加载。
    for (const [index, sha] of generations.entries()) {
      assert.ok(
        existsSync(liveBlobPath(studio.releases, projectId, sha)),
        `第 ${index + 1} 代独占 blob 仍在磁盘（无自动回收）`,
      )
    }

    // history 只保留最近 2 份审计清单；裁剪只删审计文件，不影响 blob。
    const historyDir = join(studio.releases, projectId, "live", "history")
    const historyFiles = existsSync(historyDir) ? readdirSync(historyDir).filter((name) => /^\d+\.json$/.test(name)) : []
    assert.equal(historyFiles.length, 2, "history 审计清单保留最近 2 份")

    // 共享库：全部草稿独占哈希都不在；发布引用的都在。
    const shared = new Set(blobNames(studio.releases))
    for (const sha of generations) {
      assert.ok(!shared.has(sha), `草稿独占哈希 ${sha.slice(0, 8)} 未进共享库`)
    }
    const published = readReleaseManifest(studio.releases, projectId, "1")
    for (const file of published.files) {
      assert.ok(shared.has(file.sha256), `发布引用 blob ${file.sha256.slice(0, 8)} 未被回收`)
    }
  } finally {
    await studio.cleanup()
  }
})

test("视图失效撤 manifest 与 history 但保留 blobs：旧会话懒加载不断供", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "弃堡")
    const map = await createMap(studio.base, projectId, rowsDocument)
    const document = { mapId: map.id, name: "旧关" }
    const level = await createLevel(studio.base, projectId, document)
    await publishCampaign(studio.base, projectId, [level.id])
    await saveLevel(studio.base, projectId, level.id, 1, { ...document, name: "旧关·改" })

    const { manifest } = readLiveCampaign(studio.releases, projectId)
    const draftOnlyShas = manifest.files.map((file) => file.sha256)
    for (const sha of draftOnlyShas) {
      assert.ok(existsSync(liveBlobPath(studio.releases, projectId, sha)), `前置：live 私有字节在盘 ${sha.slice(0, 8)}`)
    }

    // 删去战役登记，模拟仅存旧单战场发行的项目。
    const catalogPath = join(studio.releases, projectId, "catalog.json")
    const catalog = readJson(catalogPath)
    catalog.recommendedVersion = "2"
    catalog.releases = { "2": { kind: "battlefield", mapId: map.id } }
    writeFileSync(catalogPath, JSON.stringify(catalog, null, 2))
    const result = studio.app.live.rebuild(projectId)
    assert.equal(result.ok, true)
    assert.equal(result.live, false)
    assert.equal(result.reason, "无已发布战役")

    // 视图已撤：新进程看不到 live manifest（回退发布版）。
    assert.ok(!existsSync(join(studio.releases, projectId, "live", "manifest.json")), "live manifest 已撤除")
    assert.ok(!existsSync(join(studio.releases, projectId, "live", "history")), "history 审计已撤除")
    // 旧会话：捕获过的清单引用的全部私有字节仍在（懒加载不断供）。
    for (const sha of draftOnlyShas) {
      assert.ok(existsSync(liveBlobPath(studio.releases, projectId, sha)), `视图失效后旧字节保留 ${sha.slice(0, 8)}`)
    }
  } finally {
    await studio.cleanup()
  }
})

test("无推荐版本不产生 live；live 被删后 rebuild 自愈（字节重写 live 私有库）", async () => {
  const studio = await startStudio()
  try {
    // 只有草稿、从未发布：rebuild 走「无推荐版本」分支，不落 live。
    const projectId = await createProject(studio.base, "未发布谷")
    const map = await createMap(studio.base, projectId, rowsDocument)
    const level = await createLevel(studio.base, projectId, { mapId: map.id, name: "草稿" })
    await saveLevel(studio.base, projectId, level.id, 1, { mapId: map.id, name: "草稿二" })
    assert.ok(!existsSync(join(studio.releases, projectId, "live")), "未发布项目没有 live 目录")

    // 发布后删掉 live（模拟外部破坏/断电），rebuild 立即自愈。
    await publishCampaign(studio.base, projectId, [level.id])
    assert.ok(existsSync(join(studio.releases, projectId, "live")))
    rmSync(join(studio.releases, projectId, "live"), { recursive: true, force: true })
    const result = studio.app.live.rebuild(projectId)
    assert.equal(result.ok, true)
    const healed = readLiveCampaign(studio.releases, projectId)
    assert.equal(healed.manifest.version, "live")
    assert.equal(healed.campaign.levels[0].name, "草稿二", "自愈后读到当前草稿字节")
    const healedSha = campaignSha(healed.manifest)
    assert.ok(existsSync(liveBlobPath(studio.releases, projectId, healedSha)), "自愈字节重写进 live 私有库")
  } finally {
    await studio.cleanup()
  }
})

test("旧单战场推荐值回退战役，普通保存继续刷新战役 live", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "单战场")
    const map = await createMap(studio.base, projectId, rowsDocument)
    const level = await createLevel(studio.base, projectId, { mapId: map.id, name: "第一关" })
    await publishCampaign(studio.base, projectId, [level.id])
    const catalogPath = join(studio.releases, projectId, "catalog.json")
    const catalog = readJson(catalogPath)
    catalog.recommendedVersion = "2"
    catalog.releases["2"] = { kind: "battlefield", mapId: map.id }
    writeFileSync(catalogPath, JSON.stringify(catalog, null, 2))

    // 普通保存地图草稿（不发布）→ live 重建为草稿字节。
    const saved = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/maps/${map.id}`, {
      revision: 1,
      document: { ...rowsDocument, rows: ["..s", ".f.", "..."] },
    })
    assert.equal(saved.status, 200)
    const { manifest, campaign } = readLiveCampaign(studio.releases, projectId)
    assert.equal(manifest.entry.kind, "campaign")
    assert.equal(campaign.levels[0].name, "第一关")
    const levelFile = manifest.files.find((file) => file.path === campaign.levels[0].source)
    const levelBlob = liveBlobPath(studio.releases, projectId, levelFile.sha256)
    assert.ok(existsSync(levelBlob), "实时战役关卡字节写入私有库")
    const compiledLevel = readJson(levelBlob)
    assert.deepEqual(compiledLevel.rows, ["..s", ".f.", "..."])
    assert.ok(!blobNames(studio.releases).includes(levelFile.sha256), "新关卡字节不写入发布库")
  } finally {
    await studio.cleanup()
  }
})

// ---- P1：关卡引用索引（live/index/<清单字节哈希>.json，客户端 diff 依赖） ----------

// 最小合法武器描述符（validateWeapon：pivot + 16 帧 baked 轨道）。
const pose = { x: 0, y: 0, rot: 0, scale: 1, zOrder: "front", flipX: false, flipY: false, visible: true }
const spearDescriptor = {
  id: "w.spear",
  kind: "weapon",
  name: "长矛",
  image: "https://example.com/spear.png",
  weapon: {
    pivot: [0, 0],
    action: "idle",
    tracks: {
      idle: { interp: "step", keyframes: { 0: { ...pose } }, bakedFrames: Array.from({ length: 16 }, () => ({ ...pose })) },
    },
  },
}

async function putAsset(base, projectId, descriptor) {
  const response = await request(base, "PUT", `/api/v1/projects/${projectId}/assets/${descriptor.id}`, descriptor)
  assert.equal(response.status, 201, JSON.stringify(descriptor))
}

async function uploadAssetBlob(base, projectId, assetId, bytes) {
  const response = await fetch(`${base}/api/v1/projects/${projectId}/assets/${assetId}/blob`, {
    method: "POST",
    headers: { "Content-Type": "image/png" },
    body: bytes,
  })
  assert.equal(response.status, 200, `上传 ${assetId} 失败`)
}

function makePng(width, height) {
  const header = Buffer.alloc(25)
  header.write("\x89PNG\r\n\x1a\n", 0, "binary")
  header.writeUInt32BE(13, 8)
  header.write("IHDR", 12, "ascii")
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return header
}

function sha256Of(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

test("关卡引用索引：按清单字节哈希关联、幂等不重写、代际共存；口径与客户端回退一致", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "索引镇")
    const towerBytes = makePng(64, 16)
    const oakBytes = makePng(16, 16)
    const spearBytes = makePng(16, 16)
    await putAsset(studio.base, projectId, { id: "watch.tower", kind: "building", name: "哨塔", image: "https://example.com/tower.png", render: { footprint: { w: 2, h: 2 } } })
    await uploadAssetBlob(studio.base, projectId, "watch.tower", towerBytes)
    await putAsset(studio.base, projectId, { id: "oak.tree", kind: "plant", name: "橡树", image: "https://example.com/oak.png" })
    await uploadAssetBlob(studio.base, projectId, "oak.tree", oakBytes)
    await putAsset(studio.base, projectId, spearDescriptor)
    await uploadAssetBlob(studio.base, projectId, "w.spear", spearBytes)

    const mapA = await createMap(studio.base, projectId, {
      ...rowsDocument,
      id: "level_map_a",
      buildings: [{ instance_id: "b1", asset_id: "watch.tower", x: 2, y: 2, rotation: 0 }],
      props: [{ x: 0, y: 0, asset_id: "oak.tree" }],
    })
    const mapB = await createMap(studio.base, projectId, { ...rowsDocument, id: "level_map_b" })
    const levelA = await createLevel(studio.base, projectId, { mapId: mapA.id, name: "第一关" })
    const levelB = await createLevel(studio.base, projectId, { mapId: mapB.id, name: "第二关" })

    // campaignLevelIds 只对 A 设置：索引 id 口径 = campaignId ?? levelId 两种分支都覆盖。
    const publishResponse = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
      levelIds: [levelA.id, levelB.id],
      campaignLevelIds: ["ch1_a", null],
    })
    assert.equal(publishResponse.status, 201)

    const manifestFile = join(studio.releases, projectId, "live", "manifest.json")
    const manifestBytes = readFileSync(manifestFile)
    const manifestSha = sha256Of(manifestBytes)
    const indexFile = join(studio.releases, projectId, "live", "index", `${manifestSha}.json`)
    assert.ok(existsSync(indexFile), "索引文件名 = 清单字节哈希（内容寻址）")
    const indexPayload = readJson(indexFile)
    assert.equal(indexPayload.schemaVersion, 1)
    assert.equal(indexPayload.kind, "live_level_index")
    assert.equal(indexPayload.projectId, projectId)
    assert.equal(indexPayload.manifestSha256, manifestSha, "payload 自带 manifestSha256 与文件名一致")
    assert.equal(indexPayload.levels.length, 2)

    const entryA = indexPayload.levels.find((entry) => entry.path === "campaign/levels/1.json")
    const entryB = indexPayload.levels.find((entry) => entry.path === "campaign/levels/2.json")
    assert.equal(entryA.id, "ch1_a", "有 campaignId 的关卡 id 取 campaignId")
    assert.equal(entryA.campaignId, "ch1_a")
    assert.equal(entryA.levelId, levelA.id)
    assert.equal(entryB.id, levelB.id, "无 campaignId 的关卡 id 取 levelId")
    assert.equal(entryB.campaignId, null)

    // 文件哈希与清单逐关对齐：索引 fileSha256 即该关文档字节哈希。
    const manifest = readLiveManifest(studio.releases, projectId)
    const fileA = manifest.files.find((file) => file.path === "campaign/levels/1.json")
    const fileB = manifest.files.find((file) => file.path === "campaign/levels/2.json")
    assert.equal(entryA.fileSha256, fileA.sha256)
    assert.equal(entryB.fileSha256, fileB.sha256)

    // refs 口径 = 本关正文引用（建筑/道具）+ 全武器规则；未引用的 terrain 不进。
    const towerSha = sha256Of(towerBytes)
    const spearSha = sha256Of(spearBytes)
    assert.deepEqual(entryA.refs, ["oak.tree", "w.spear", "watch.tower"])
    assert.deepEqual(entryB.refs, ["w.spear"], "无正文引用的关卡仍有全武器规则引用")
    assert.ok(entryA.blobs.includes(towerSha) && entryA.blobs.includes(spearSha))
    assert.deepEqual(entryB.blobs, [spearSha])

    // 整库注入：每关文档 user_assets 含全部素材（含未引用 terrain 与武器），
    // 客户端无索引回退推导与依赖确认都以此为基础。
    const compiledA = readJson(liveBlobPath(studio.releases, projectId, fileA.sha256))
    assert.deepEqual(Object.keys(compiledA.user_assets).sort(), ["oak.tree", "w.spear", "watch.tower"])
    assert.equal(compiledA.user_assets["w.spear"].weapon.action, "idle")

    // 变化一代：新清单 → 新索引按新哈希落位；旧索引文件保留（代际内容寻址共存，
    // 旧客户端按旧清单哈希找索引不受影响）。带素材项目 library.json 含 updated_ms，
    // rebuild 必产新清单（客户端按关卡指纹判 none，不依赖清单字节稳定——S5/S7 覆盖）。
    const saved = await saveLevel(studio.base, projectId, levelA.id, 1, { mapId: mapA.id, name: "夜袭平原" })
    assert.equal(saved.response.status, 200)
    const manifestBytes2 = readFileSync(manifestFile)
    const manifestSha2 = sha256Of(manifestBytes2)
    assert.notEqual(manifestSha2, manifestSha)
    const indexFile2 = join(studio.releases, projectId, "live", "index", `${manifestSha2}.json`)
    assert.ok(existsSync(indexFile2), "新代索引按新清单哈希落位")
    assert.ok(existsSync(indexFile), "旧代索引保留（内容寻址代际共存）")
    const indexPayload2 = readJson(indexFile2)
    assert.equal(indexPayload2.manifestSha256, manifestSha2)
    const entryA2 = indexPayload2.levels.find((entry) => entry.path === "campaign/levels/1.json")
    assert.equal(entryA2.id, "ch1_a")
    assert.notEqual(entryA2.fileSha256, entryA.fileSha256, "A 关字节变化进新索引")
    const entryB2 = indexPayload2.levels.find((entry) => entry.path === "campaign/levels/2.json")
    assert.equal(entryB2.fileSha256, entryB.fileSha256, "B 关字节未变，两代索引一致")
  } finally {
    await studio.cleanup()
  }
})

test("无素材项目 rebuild 幂等：内容不变不重写清单与索引（字节级稳定）", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "静谧谷")
    const map = await createMap(studio.base, projectId, rowsDocument)
    const level = await createLevel(studio.base, projectId, { mapId: map.id, name: "第一关" })
    await publishCampaign(studio.base, projectId, [level.id])

    const manifestFile = join(studio.releases, projectId, "live", "manifest.json")
    const manifestBytes = readFileSync(manifestFile)
    const manifestSha = sha256Of(manifestBytes)
    const indexFile = join(studio.releases, projectId, "live", "index", `${manifestSha}.json`)
    assert.ok(existsSync(indexFile))
    const indexBytes = readFileSync(indexFile)
    const indexDir = join(studio.releases, projectId, "live", "index")
    const fileCountBefore = readdirSync(indexDir).length

    const rebuilt = await studio.app.live.rebuild(projectId)
    assert.equal(rebuilt.unchanged, true, "内容未变化 rebuild 报告 unchanged")
    assert.ok(readFileSync(manifestFile).equals(manifestBytes), "未变化不重写清单字节")
    assert.ok(readFileSync(indexFile).equals(indexBytes), "未变化不重写索引字节")
    assert.equal(readdirSync(indexDir).length, fileCountBefore, "未变化不产生新索引文件")
  } finally {
    await studio.cleanup()
  }
})
