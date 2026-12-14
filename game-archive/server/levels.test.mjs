import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { unzipSync } from "fflate"
import { findStageBackdrop, stageFromPreset } from "../shared/stages.mjs"
import { createApp } from "./app.mjs"

// levels.test.mjs — P4 关卡与战役发布契约：关卡引用地图、两关同图不同目标、
// 固定修订合成、错误引用拒绝、manifest 类型与能力声明、旧单战场发行退役。

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

// 合法字符画草稿（rows 写法，图例走 DEFAULT_LEGEND）。
const rowsDocument = {
  id: "level_map_rows",
  name: "关卡底图",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
}

const rowsDocumentV2 = { ...rowsDocument, name: "关卡底图二版", rows: ["..s", ".f.", "..."] }

async function startStudio(options = {}) {
  const directory = options.directory ?? (await mkdtemp(join(tmpdir(), "game-archive-levels-")))
  const server = createApp({ database: join(directory, "projects.json"), launchStagePreview: options.launchStagePreview }).listen(0, "127.0.0.1")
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

async function createProject(base, name) {
  const response = await request(base, "POST", "/api/v1/projects", { name: name ?? "灰谷", description: "关卡 API 测试" })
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

async function createLevel(base, projectId, document) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/levels`, { document })
  return { response, body: await response.json() }
}

async function publishCampaign(base, projectId, levelIds) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, { levelIds })
  return { response, body: await response.json() }
}

async function downloadZip(base, projectId, version) {
  const response = await fetch(`${base}/api/v1/catalog/${projectId}/releases/${version}/package.zip`)
  assert.equal(response.status, 200)
  return unzipSync(Buffer.from(await response.arrayBuffer()))
}

test("关卡 CRUD：创建引用存活地图、列表、读取、乐观锁与未知键拒绝", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)

  const levelDocument = {
    mapId: map.id,
    name: "初战",
    victory: { type: "rout" },
  }
  const created = await createLevel(studio.base, projectId, levelDocument)
  assert.equal(created.response.status, 201)
  assert.equal(created.body.revision, 1)
  assert.match(created.body.id, UUID_PATTERN)

  const listed = await request(studio.base, "GET", `/api/v1/projects/${projectId}/levels`)
  assert.equal(listed.status, 200)
  const { levels } = await listed.json()
  assert.equal(levels.length, 1)
  assert.equal(levels[0].mapId, map.id)
  assert.equal(levels[0].name, "初战")
  assert.equal(levels[0].mapRevision, null)

  const read = await request(studio.base, "GET", `/api/v1/projects/${projectId}/levels/${created.body.id}`)
  assert.equal(read.status, 200)
  assert.deepEqual((await read.json()).document, levelDocument)

  // 乐观锁：先成功更新一次（revision 1→2），再用旧修订 PUT 得 409 并带回服务端修订。
  const updated = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/levels/${created.body.id}`, {
    revision: 1,
    document: levelDocument,
  })
  assert.equal(updated.status, 200)
  const stale = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/levels/${created.body.id}`, {
    revision: 1,
    document: levelDocument,
  })
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).revision, 2)

  // 未知键拒绝（防拼写错误）。
  const unknown = await createLevel(studio.base, projectId, { mapId: map.id, vicotry: { type: "rout" } })
  assert.equal(unknown.response.status, 400)
  assert.equal(unknown.body.path, "level.vicotry")

  // 引用不存在的地图 → 404。
  const dangling = await createLevel(studio.base, projectId, { mapId: created.body.id, victory: { type: "rout" } })
  assert.equal(dangling.response.status, 404)

  // 未知项目一律 404。
  const unknownProject = await request(studio.base, "GET", "/api/v1/projects/00000000-0000-4000-8000-000000000000/levels")
  assert.equal(unknownProject.status, 404)
})

test("项目场景可预览未保存配置，发布只带已保存的场景快照", async (t) => {
  const snapshots = []
  const studio = await startStudio({ launchStagePreview: async asset => snapshots.push(asset) })
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const asset = {
    id: "custom_stage", kind: "stage", name: "松林试演",
    stage: { preset: "pine_clearing", allyCells: [[-3, 1]], enemyCells: [[3, 1]], yaw: 2, elevation: 15, focus: 1, align: true },
  }
  await putAsset(studio.base, projectId, asset)
  const path = `/api/v1/projects/${projectId}/assets/${asset.id}/godot-preview`
  const textureUrl = path.replace("godot-preview", "stage/background")
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64")
  const upload = await fetch(studio.base + textureUrl, { method: "POST", headers: { "Content-Type": "image/png" }, body: png })
  assert.equal(upload.status, 200)
  const sha = createHash("sha256").update(png).digest("hex")
  asset.stage.textures = { background: sha }
  assert.deepEqual((await upload.json()).asset, asset)
  assert.deepEqual(Buffer.from(await (await fetch(studio.base + textureUrl)).arrayBuffer()), png)
  const draft = { ...asset, stage: { ...asset.stage, focus: 2, wind: { sunlight: 0.05 } } }
  assert.equal((await request(studio.base, "POST", path, { document: draft })).status, 204)
  const invalid = { ...asset, stage: { ...asset.stage, preset: "res://scenes/Battle.tscn" } }
  assert.equal((await request(studio.base, "POST", path, { document: invalid })).status, 400)
  assert.deepEqual(snapshots, [draft])
  const level = await createLevel(studio.base, projectId, {
    mapId: map.id, backdrop: asset.id, victory: { type: "rout" },
  })
  assert.equal(level.response.status, 201)
  const published = await publishCampaign(studio.base, projectId, [level.body.id])
  assert.equal(published.response.status, 201, JSON.stringify(published.body))
  const bytes = await readManifestFile(studio.base, published.body.manifest, "campaign/levels/1.json")
  const document = JSON.parse(Buffer.from(bytes).toString("utf8"))
  assert.equal(document.backdrop, asset.id)
  assert.deepEqual(document.user_assets[asset.id], asset)
  assert.deepEqual(Buffer.from(await readManifestFile(studio.base, published.body.manifest, `blobs/${sha.slice(0, 2)}/${sha}`)), png)
})

test("关卡演出背景仅接受本项目的场景 ID", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)

  await putAsset(studio.base, projectId, { id: "flower_meadow", name: "花海", kind: "stage", stage: stageFromPreset(findStageBackdrop("flower_meadow")) })
  const created = await createLevel(studio.base, projectId, {
    mapId: map.id,
    name: "花海关卡",
    victory: { type: "rout" },
    backdrop: "flower_meadow",
  })
  assert.equal(created.response.status, 201)
  const read = await request(
    studio.base,
    "GET",
    `/api/v1/projects/${projectId}/levels/${created.body.id}`,
  )
  assert.equal(read.status, 200)
  assert.equal((await read.json()).document.backdrop, "flower_meadow")

  for (const bad of [
    "res://scenes/FlowerMeadowBattleStage.tscn",
    "assets/bg/battle_flower_meadow.png",
    "custom_stage",
    "ancient_grove",
    42,
  ]) {
    const rejected = await createLevel(studio.base, projectId, {
      mapId: map.id,
      victory: { type: "rout" },
      backdrop: bad,
    })
    assert.equal(rejected.response.status, 400, `应拒绝 backdrop=${JSON.stringify(bad)}`)
    assert.equal(rejected.body.path, "level.backdrop")
  }

  // 旧文档无 backdrop 字段照常保存（默认舞台）。
  const legacy = await createLevel(studio.base, projectId, { mapId: map.id, victory: { type: "rout" } })
  assert.equal(legacy.response.status, 201)
  const legacyRead = await request(
    studio.base,
    "GET",
    `/api/v1/projects/${projectId}/levels/${legacy.body.id}`,
  )
  assert.equal((await legacyRead.json()).document.backdrop, undefined)
})

test("关卡环境覆盖校验 BGM、天气和时间的值域", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  for (const [field, value] of [["bgm", "../escape"], ["weather", "fog"], ["time_of_day", 24]]) {
    const rejected = await createLevel(studio.base, projectId, { mapId: map.id, [field]: value })
    assert.equal(rejected.response.status, 400)
    assert.equal(rejected.body.path, `level.${field}`)
  }
})

test("关卡发布标记 published：布尔校验、列表返回与保存透传", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)

  // 非布尔值拒绝。
  for (const bad of ["yes", 1, null]) {
    const rejected = await createLevel(studio.base, projectId, {
      mapId: map.id,
      victory: { type: "rout" },
      published: bad,
    })
    assert.equal(rejected.response.status, 400, `应拒绝 published=${JSON.stringify(bad)}`)
    assert.equal(rejected.body.path, "level.published")
  }

  // 创建时勾选发布：读取透传、列表返回 published=true；未勾选的关卡为 false。
  const created = await createLevel(studio.base, projectId, {
    mapId: map.id,
    name: "首发关卡",
    victory: { type: "rout" },
    published: true,
  })
  assert.equal(created.response.status, 201)
  const read = await request(studio.base, "GET", `/api/v1/projects/${projectId}/levels/${created.body.id}`)
  assert.equal((await read.json()).document.published, true)

  const plain = await createLevel(studio.base, projectId, { mapId: map.id, victory: { type: "rout" } })
  assert.equal(plain.response.status, 201)

  const list = await request(studio.base, "GET", `/api/v1/projects/${projectId}/levels`)
  const levels = (await list.json()).levels
  assert.equal(levels.find((level) => level.id === created.body.id)?.published, true)
  assert.equal(levels.find((level) => level.id === plain.body.id)?.published, false)

  // 取消发布：保存新修订后列表翻转为 false；文档中 false 省略（省略即未发布）。
  const updated = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/levels/${created.body.id}`, {
    revision: created.body.revision,
    document: { mapId: map.id, name: "首发关卡", victory: { type: "rout" } },
  })
  assert.equal(updated.status, 200)
  assert.equal((await updated.json()).document.published, undefined)
  const listAfter = await request(studio.base, "GET", `/api/v1/projects/${projectId}/levels`)
  const levelsAfter = (await listAfter.json()).levels
  assert.equal(levelsAfter.find((level) => level.id === created.body.id)?.published, false)
})

test("两关同图不同目标：战役发布合成声明式产物，固定修订且幂等", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)

  await putAsset(studio.base, projectId, { id: "ancient_grove", name: "古林", kind: "stage", stage: stageFromPreset(findStageBackdrop("ancient_grove")) })
  const levelA = await createLevel(studio.base, projectId, {
    mapId: map.id,
    mapRevision: map.revision,
    name: "歼灭战",
    victory: { type: "rout" },
    backdrop: "ancient_grove",
    bgm: "bgm_battle_boss",
    weather: "rain",
    time_of_day: 21,
    rewards: { first_clear: { gold: 120, items: [{ id: "hpPotion", count: 2 }] } },
  })
  assert.equal(levelA.response.status, 201)
  const levelB = await createLevel(studio.base, projectId, {
    mapId: map.id,
    name: "坚守战",
    victory: { type: "defend_turns", turns: 3 },
    units: { enemyUnits: [{ class: "berserker", name: "血斧卫", level: 4, x: 2, y: 1 }] },
  })
  assert.equal(levelB.response.status, 201)

  const published = await publishCampaign(studio.base, projectId, [levelA.body.id, levelB.body.id])
  assert.equal(published.response.status, 201)
  assert.equal(published.body.manifest.kind, "campaign")
  assert.ok(published.body.manifest.requires.includes("campaign.v1"))
  assert.ok(published.body.manifest.requires.includes("builtin.content.v1"))

  // campaign.json 与 CampaignConfig.parse_config 同构：两关按序、rewards 归一化进战役不进战场。
  const campaignFile = published.body.manifest.files.find((file) => file.path === "campaign/campaign.json")
  assert.ok(campaignFile)
  const campaignBlob = await (await fetch(`${studio.base}/api/v1/blobs/${campaignFile.sha256}`)).text()
  const campaign = JSON.parse(campaignBlob)
  assert.equal(campaign.version, 1)
  assert.equal(campaign.levels.length, 2)
  assert.equal(campaign.levels[0].id, levelA.body.id)
  assert.equal(campaign.levels[0].name, "歼灭战")
  assert.equal(campaign.levels[0].source, "campaign/levels/1.json")
  assert.deepEqual(campaign.levels[0].rewards.first_clear, {
    gold: 120,
    items: [{ id: "hpPotion", count: 2 }],
    loot_table: [],
    loot_rolls: 0,
  })
  assert.equal(campaign.levels[1].rewards, undefined)

  // 两关同图不同目标：合成文档共享地图 rows，victory / enemyUnits 各自生效。
  const level1Blob = JSON.parse(
    await (await fetch(`${studio.base}/api/v1/blobs/${published.body.manifest.files.find((f) => f.path === "campaign/levels/1.json").sha256}`)).text(),
  )
  const level2Blob = JSON.parse(
    await (await fetch(`${studio.base}/api/v1/blobs/${published.body.manifest.files.find((f) => f.path === "campaign/levels/2.json").sha256}`)).text(),
  )
  assert.deepEqual(level1Blob.rows, rowsDocument.rows)
  assert.deepEqual(level2Blob.rows, rowsDocument.rows)
  assert.deepEqual(level1Blob.victory, { type: "rout" })
  assert.deepEqual(level2Blob.victory, { type: "defend_turns", turns: 3 })
  assert.equal(level1Blob.enemyUnits[0].name, "血斧")
  assert.equal(level2Blob.enemyUnits[0].name, "血斧卫")
  assert.equal(level1Blob.name, "歼灭战")
  // 关卡元数据不进战场文档；演出背景进（Godot 关卡配置）。
  assert.equal(level1Blob.mapId, undefined)
  assert.equal(level1Blob.rewards, undefined)
  assert.equal(level1Blob.backdrop, "ancient_grove")
  assert.equal(level1Blob.bgm, "bgm_battle_boss")
  assert.equal(level1Blob.weather, "rain")
  assert.equal(level1Blob.time_of_day, 21)
  assert.equal(level2Blob.backdrop, undefined)

  // 幂等：同 levelsKey 同依赖重发 → 200 同版本，不落新文件。
  const again = await publishCampaign(studio.base, projectId, [levelA.body.id, levelB.body.id])
  assert.equal(again.response.status, 200)
  assert.equal(again.body.version, published.body.version)

  // ZIP 与 manifest 同源：文件哈希逐一校验通过。
  const zip = await downloadZip(studio.base, projectId, published.body.version)
  const manifestEntry = JSON.parse(Buffer.from(zip["manifest.json"]).toString("utf8"))
  assert.equal(manifestEntry.kind, "campaign")
  for (const file of published.body.manifest.files) {
    const bytes = Buffer.from(zip[file.path])
    assert.equal(bytes.length, file.size, file.path)
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256, file.path)
  }
})

test("改动关卡目标后发布新版本并保留旧版产物", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const document = { mapId: map.id, mapRevision: map.revision, victory: { type: "rout" } }
  const level = await createLevel(studio.base, projectId, document)
  assert.equal(level.response.status, 201)
  const levelIds = [level.body.id]
  const first = await publishCampaign(studio.base, projectId, levelIds)
  assert.equal(first.response.status, 201)

  const victory = { type: "defend_turns", turns: 3 }
  const edited = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/levels/${level.body.id}`, {
    revision: level.body.revision,
    document: { ...document, victory },
  })
  assert.equal(edited.status, 200)
  const second = await publishCampaign(studio.base, projectId, levelIds)
  assert.equal(second.response.status, 201)
  assert.notEqual(second.body.version, first.body.version)

  const oldZip = await downloadZip(studio.base, projectId, first.body.version)
  const newZip = await downloadZip(studio.base, projectId, second.body.version)
  assert.deepEqual(JSON.parse(Buffer.from(oldZip["campaign/levels/1.json"])).victory, document.victory)
  assert.deepEqual(JSON.parse(Buffer.from(newZip["campaign/levels/1.json"])).victory, victory)
})

test("固定修订：地图改版后跟随关卡与锁定关卡各得其所", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)

  const locked = await createLevel(studio.base, projectId, { mapId: map.id, mapRevision: map.revision })
  assert.equal(locked.response.status, 201)
  const following = await createLevel(studio.base, projectId, { mapId: map.id })
  assert.equal(following.response.status, 201)

  // 地图改版：锁定关卡保存即 409（提示新修订），跟随关卡照常更新。
  const saved = await saveMap(studio.base, projectId, map.id, map.revision, rowsDocumentV2)
  assert.equal(saved.revision, map.revision + 1)

  const lockedStale = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/levels/${locked.body.id}`, {
    revision: 1,
    document: { mapId: map.id, mapRevision: map.revision },
  })
  assert.equal(lockedStale.status, 409)
  assert.equal((await lockedStale.json()).revision, saved.revision)

  const followUpdate = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/levels/${following.body.id}`, {
    revision: 1,
    document: { mapId: map.id, victory: { type: "rout" } },
  })
  assert.equal(followUpdate.status, 200)

  // 发布侧：锁定过期关卡 → 409；跟随关卡 → 拿到地图最新修订并发布成功。
  const stalePublish = await publishCampaign(studio.base, projectId, [locked.body.id])
  assert.equal(stalePublish.response.status, 409)

  const freshPublish = await publishCampaign(studio.base, projectId, [following.body.id])
  assert.equal(freshPublish.response.status, 201)
  assert.equal(freshPublish.body.manifest.levels[0].mapRevision, saved.revision)
  // 锁定关卡刷新 mapRevision 后可发布，且产物取当前地图内容（V2 rows）。
  const refreshed = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/levels/${locked.body.id}`, {
    revision: 1,
    document: { mapId: map.id, mapRevision: saved.revision, name: "锁定新版" },
  })
  assert.equal(refreshed.status, 200)
  const republish = await publishCampaign(studio.base, projectId, [locked.body.id])
  assert.equal(republish.response.status, 201)
  const lockedDoc = JSON.parse(
    await (await fetch(`${studio.base}/api/v1/blobs/${republish.body.manifest.files.find((f) => f.path === "campaign/levels/1.json").sha256}`)).text(),
  )
  assert.deepEqual(lockedDoc.rows, rowsDocumentV2.rows)
})

test("发布输入校验：levelIds 形状、悬空引用与奖励结构", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, { mapId: map.id, victory: { type: "rout" } })
  assert.equal(level.response.status, 201)

  const empty = await publishCampaign(studio.base, projectId, [])
  assert.equal(empty.response.status, 400)
  const duplicated = await publishCampaign(studio.base, projectId, [level.body.id, level.body.id])
  assert.equal(duplicated.response.status, 400)
  const notAUuid = await publishCampaign(studio.base, projectId, ["not-a-uuid"])
  assert.equal(notAUuid.response.status, 400)
  const missing = await publishCampaign(studio.base, projectId, ["00000000-0000-4000-8000-000000000000"])
  assert.equal(missing.response.status, 404)

  // 奖励结构：loot_table id 重复 → 保存即 400。
  const badRewards = await createLevel(studio.base, projectId, {
    mapId: map.id,
    victory: { type: "rout" },
    rewards: { repeat: { loot_table: [{ id: "ironSword", count: 1, weight: 1 }, { id: "ironSword", count: 1, weight: 2 }] } },
  })
  assert.equal(badRewards.response.status, 400)
  assert.equal(badRewards.body.path, "level.rewards.repeat.loot_table[1].id")

  // 关卡引用的地图被外部删除（信封悬空）→ 发布 404，不落任何文件。
  const otherProject = await createProject(studio.base, "影子项目")
  const danglingLevel = await createLevel(studio.base, otherProject, { mapId: map.id })
  assert.equal(danglingLevel.response.status, 404)
})

test("campaign-only 发布目录：战役是推荐的唯一入口，单战场发行被拒绝", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, { mapId: map.id, victory: { type: "seize", cell: [2, 1] } })
  assert.equal(level.response.status, 201)

  const campaign = await publishCampaign(studio.base, projectId, [level.body.id])
  assert.equal(campaign.response.status, 201)
  assert.equal(campaign.body.version, "1")
  const projectUrl = `/api/v1/projects/${projectId}`
  assert.equal((await request(studio.base, "POST", `${projectUrl}/releases`, {
    mapId: map.id,
    revision: map.revision,
  })).status, 404)

  // 模拟升级前留下的发布和推荐指针。
  const releaseRoot = join(studio.directory, "releases", projectId)
  const catalogPath = join(releaseRoot, "catalog.json")
  const legacy = JSON.parse(await readFile(catalogPath, "utf8"))
  legacy.recommendedVersion = "2"
  legacy.nextVersion = 3
  legacy.releases["2"] = { mapId: map.id, revision: map.revision }
  const oldVersionDir = join(releaseRoot, "releases", "2")
  await mkdir(oldVersionDir, { recursive: true })
  const oldManifest = { ...campaign.body.manifest, version: "2", entry: { kind: "battlefield", path: "maps/entry.json" } }
  delete oldManifest.kind
  await writeFile(join(oldVersionDir, "manifest.json"), JSON.stringify(oldManifest))
  await writeFile(catalogPath, JSON.stringify(legacy))

  const catalog = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
  const entry = catalog.projects.find((project) => project.id === projectId)
  assert.equal(entry.recommendedVersion, campaign.body.version)
  const history = await (await request(studio.base, "GET", `${projectUrl}/releases`)).json()
  assert.equal(history.recommendedVersion, campaign.body.version)
  assert.deepEqual(history.releases.map((release) => release.version), [campaign.body.version])
  assert.equal((await request(studio.base, "PUT", `${projectUrl}/recommended`, { version: "2" })).status, 404)
  const oldDownload = `/api/v1/catalog/${projectId}/releases/2`
  assert.equal((await request(studio.base, "GET", `${oldDownload}/manifest`)).status, 404)
  assert.equal((await request(studio.base, "GET", `${oldDownload}/package.zip`)).status, 404)
  assert.deepEqual(JSON.parse(await readFile(catalogPath, "utf8")), legacy, "旧记录原样保留")
})

// ---- 战役内容快照（Lead 2026-12-07 指令）：campaign/content.json + project_content.v1 ----

import { loadBuiltinTables } from "./project-content.mjs"

test("战役内容快照：缺省全内置、manifest require、campaign.json 指针与幂等", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, { mapId: map.id })
  assert.equal(level.response.status, 201)

  // 缺省发布：content.json = 五张规则表全部回填内置，不含 characters 键（客户端回内置）。
  const first = await publishCampaign(studio.base, projectId, [level.body.id])
  assert.equal(first.response.status, 201)
  assert.ok(first.body.manifest.requires.includes("project_content.v1"))
  const contentEntry = first.body.manifest.files.find((file) => file.path === "campaign/content.json")
  assert.ok(contentEntry, "manifest.files 应包含 campaign/content.json")
  const zip = await downloadZip(studio.base, projectId, first.body.version)
  const snapshot = JSON.parse(Buffer.from(zip["campaign/content.json"]).toString("utf8"))
  assert.deepEqual(
    Object.keys(snapshot).sort(),
    ["equipment", "items", "professions", "shop", "skills"],
  )
  assert.ok(snapshot.professions.professions.length > 0)
  assert.ok(snapshot.items.items.length > 0)
  const campaignDoc = JSON.parse(Buffer.from(zip["campaign/campaign.json"]).toString("utf8"))
  assert.equal(campaignDoc.content, "campaign/content.json")

  // 幂等：同 levelIds、同内容快照（缺省）重发 → 200 命中同一版本。
  const replay = await publishCampaign(studio.base, projectId, [level.body.id])
  assert.equal(replay.response.status, 200)
  assert.equal(replay.body.version, first.body.version)

  // 快照字节相同（显式提供与内置全等的表）也命中幂等——内容等价即同版本。
  const builtin = loadBuiltinTables()
  assert.ok(!builtin.error)
  const equivalent = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
    levelIds: [level.body.id],
    content: { professions: structuredClone(builtin.tables.professions) },
  })
  assert.equal(equivalent.status, 200)
  assert.equal((await equivalent.json()).version, first.body.version)

  // 真实覆盖（改职业名）→ 201 新版本，包内快照反映覆盖内容。
  const overridden = structuredClone(builtin.tables.professions)
  overridden.professions = overridden.professions.map((profession) =>
    profession.id === overridden.defaultProfession
      ? { ...profession, name: `${profession.name ?? ""}·改` }
      : profession,
  )
  const second = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
    levelIds: [level.body.id],
    content: { professions: overridden },
  })
  assert.equal(second.status, 201)
  const secondBody = await second.json()
  assert.notEqual(secondBody.version, first.body.version)
  const zip2 = await downloadZip(studio.base, projectId, secondBody.version)
  const snapshot2 = JSON.parse(Buffer.from(zip2["campaign/content.json"]).toString("utf8"))
  const renamed = snapshot2.professions.professions.find(
    (profession) => profession.id === snapshot2.professions.defaultProfession,
  )
  assert.ok(renamed.name.endsWith("·改"))
})

test("战役内容快照：坏快照与角色图集定位错误 → 400 path 定位", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, { mapId: map.id })
  assert.equal(level.response.status, 201)

  // 未知顶层键 → 400 定位到该键。
  const unknownKey = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
    levelIds: [level.body.id],
    content: { bad_key: {} },
  })
  assert.equal(unknownKey.status, 400)
  const unknownBody = await unknownKey.json()
  assert.equal(unknownBody.path, "bad_key")

  // content 非对象 → 400 定位 content。
  const notObject = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
    levelIds: [level.body.id],
    content: "nope",
  })
  assert.equal(notObject.status, 400)
  assert.equal((await notObject.json()).path, "content")

  // 角色图集：相对路径必须提供 pack_dir 且命中发布清单；res:// 前缀直接放行。
  const relative = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
    levelIds: [level.body.id],
    content: {
      characters: {
        pack_dir: "",
        registry: { characters: { hero: { name_cn: "主角", file: "hero.png" } } },
      },
    },
  })
  assert.equal(relative.status, 400)
  assert.equal((await relative.json()).path, "characters.registry.characters.hero.file")

  const resBuiltIn = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
    levelIds: [level.body.id],
    content: {
      characters: {
        pack_dir: "",
        registry: { characters: { hero: { name_cn: "主角", file: "res://assets/characters/hero.png" } } },
      },
    },
  })
  assert.equal(resBuiltIn.status, 201)
  const resBody = await resBuiltIn.json()
  const zip = await downloadZip(studio.base, projectId, resBody.version)
  const snapshot = JSON.parse(Buffer.from(zip["campaign/content.json"]).toString("utf8"))
  assert.equal(snapshot.characters.registry.characters.hero.file, "res://assets/characters/hero.png")

  // 发布成功不产生多余版本目录之外的残留：重放幂等仍 200。
  const replay = await publishCampaign(studio.base, projectId, [level.body.id])
  assert.equal(replay.response.status, 201) // content 不同（无 characters）→ 新版本
})

// 两项目同 ID 不同值：同名职业各自封存，互不串扰（task_mxctuq96og4ufv 验收）。
test("两项目同 ID 不同值：同名职业各自封存互不影响", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const builtin = loadBuiltinTables()
  const overridden = structuredClone(builtin.tables.professions)
  overridden.professions = overridden.professions.map((profession) =>
    profession.id === overridden.defaultProfession
      ? { ...profession, name: `${profession.name ?? ""}·甲项目` }
      : profession,
  )

  // 甲项目：覆盖同名职业；乙项目：缺省内置。
  const projectA = await createProject(studio.base, "甲项目")
  const mapA = await createMap(studio.base, projectA, rowsDocument)
  const levelA = await createLevel(studio.base, projectA, { mapId: mapA.id })
  assert.equal(levelA.response.status, 201)
  const releaseA = await request(studio.base, "POST", `/api/v1/projects/${projectA}/campaign-releases`, {
    levelIds: [levelA.body.id],
    content: { professions: overridden },
  })
  assert.equal(releaseA.status, 201)
  const releaseABody = await releaseA.json()

  const projectB = await createProject(studio.base, "乙项目")
  const mapB = await createMap(studio.base, projectB, rowsDocument)
  const levelB = await createLevel(studio.base, projectB, { mapId: mapB.id })
  assert.equal(levelB.response.status, 201)
  const releaseB = await publishCampaign(studio.base, projectB, [levelB.body.id])
  assert.equal(releaseB.response.status, 201)

  // 两项目的 content.json 各自独立：甲保留覆盖名，乙为内置名。
  const zipA = await downloadZip(studio.base, projectA, releaseABody.version)
  const snapshotA = JSON.parse(Buffer.from(zipA["campaign/content.json"]).toString("utf8"))
  const renamedA = snapshotA.professions.professions.find(
    (profession) => profession.id === snapshotA.professions.defaultProfession,
  )
  assert.ok(renamedA.name.endsWith("·甲项目"))
  const zipB = await downloadZip(studio.base, projectB, releaseB.body.version)
  const snapshotB = JSON.parse(Buffer.from(zipB["campaign/content.json"]).toString("utf8"))
  const sameIdB = snapshotB.professions.professions.find(
    (profession) => profession.id === snapshotB.professions.defaultProfession,
  )
  assert.ok(!sameIdB.name.endsWith("·甲项目"), "乙项目不受甲项目同 ID 覆盖影响")
  assert.notEqual(renamedA.name, sameIdB.name)

  // 乙项目重发（缺省）幂等命中自身版本；甲覆盖内容不改变乙的产物。
  const releaseBAgain = await publishCampaign(studio.base, projectB, [levelB.body.id])
  assert.equal(releaseBAgain.response.status, 200)
  assert.equal(releaseBAgain.body.version, releaseB.body.version)
})

// ---- 对话立绘：仅被对话引用的角色素材也进发布依赖 -------------------------------

function makePng(width, height) {
  const header = Buffer.alloc(25)
  header.write("PNG\r\n\x1a\n", 0, "binary")
  header.writeUInt32BE(13, 8)
  header.write("IHDR", 12, "ascii")
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return header
}

async function putAsset(base, projectId, descriptor) {
  const response = await request(base, "PUT", `/api/v1/projects/${projectId}/assets/${descriptor.id}`, descriptor)
  assert.equal(response.status, 201, `建档 ${descriptor.id} 失败`)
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

const heroDescriptor = {
  id: "hero.knight",
  kind: "character",
  name: "骑士",
  image: "https://example.com/knight.png",
  animation: { frame_width: 64, frame_height: 64 },
}

async function readManifestFile(base, manifest, path) {
  const file = manifest.files.find((entry) => entry.path === path)
  assert.ok(file, `manifest 缺少 ${path}`)
  const blob = await (await fetch(`${base}/api/v1/blobs/${file.sha256}`)).arrayBuffer()
  assert.equal(createHash("sha256").update(Buffer.from(blob)).digest("hex"), file.sha256, path)
  return blob
}

test("对话立绘：仅对话引用的角色素材进依赖快照与 ZIP，双项目同 ID 不串", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())

  // 项目甲：角色素材只被对话引用（战场无 character asset_id）。
  const projectA = await createProject(studio.base, "对话甲")
  const heroA = makePng(64, 64)
  await putAsset(studio.base, projectA, heroDescriptor)
  await uploadAssetBlob(studio.base, projectA, "hero.knight", heroA)
  const mapA = await createMap(studio.base, projectA, rowsDocument)
  const levelA = await createLevel(studio.base, projectA, {
    mapId: mapA.id,
    name: "战前喊话",
    victory: { type: "rout" },
    dialogues: [
      { id: "start", speaker: "骑士", text: "站住！", next: "end", left_portrait: "hero.knight", right_portrait: "hero.knight" },
      { id: "end", speaker: "旁白", text: "战斗开始。" },
    ],
  })
  assert.equal(levelA.response.status, 201)
  const publishedA = await publishCampaign(studio.base, projectA, [levelA.body.id])
  assert.equal(publishedA.response.status, 201, JSON.stringify(publishedA.body))

  // requires 声明素材能力；library.json 只含仅对话引用的 hero.knight。
  const manifestA = publishedA.body.manifest
  assert.ok(manifestA.requires.includes("user_assets.v1"))
  const libraryA = JSON.parse(Buffer.from(await readManifestFile(studio.base, manifestA, "assets/library.json")).toString("utf8"))
  assert.deepEqual(
    libraryA.assets.map((asset) => asset.id),
    ["hero.knight"],
  )
  const heroShaA = createHash("sha256").update(heroA).digest("hex")
  assert.equal(libraryA.assets[0].sha256, heroShaA)

  // 关卡产物：user_assets 快照固化 + dialogues 立绘字段原样保留。
  const levelEntry = JSON.parse(
    Buffer.from(await readManifestFile(studio.base, manifestA, "campaign/levels/1.json")).toString("utf8"),
  )
  assert.equal(levelEntry.user_assets["hero.knight"].sha256, heroShaA)
  assert.equal(levelEntry.dialogues[0].left_portrait, "hero.knight")
  assert.equal(levelEntry.dialogues[0].right_portrait, "hero.knight")

  // ZIP 与 manifest 同源：立绘 blob 按内容寻址入包。
  const zipA = await downloadZip(studio.base, projectA, publishedA.body.version)
  const blobPathA = `blobs/${heroShaA.slice(0, 2)}/${heroShaA}`
  assert.ok(zipA[blobPathA], `ZIP 缺少立绘 blob ${blobPathA}`)
  assert.ok(Buffer.from(zipA[blobPathA]).equals(heroA))

  // 缺引用：对话引用不存在的素材 → 422 定位到 dialogues 路径。
  const projectB = await createProject(studio.base, "对话乙")
  const mapB = await createMap(studio.base, projectB, rowsDocument)
  const levelB = await createLevel(studio.base, projectB, {
    mapId: mapB.id,
    name: "悬空引用",
    victory: { type: "rout" },
    dialogues: [{ id: "start", speaker: "骑士", text: "站住！", left_portrait: "ghost.hero" }],
  })
  assert.equal(levelB.response.status, 201)
  const refused = await publishCampaign(studio.base, projectB, [levelB.body.id])
  assert.equal(refused.response.status, 422)
  assert.equal(refused.body.path, "dialogues[0].left_portrait")

  // 双项目同 ID：乙项目同 id 素材字节不同，各自发布各自固化，互不串。
  const heroB = makePng(128, 128)
  await putAsset(studio.base, projectB, heroDescriptor)
  await uploadAssetBlob(studio.base, projectB, "hero.knight", heroB)
  const fixed = await request(studio.base, "PUT", `/api/v1/projects/${projectB}/levels/${levelB.body.id}`, {
    revision: 1,
    document: {
      mapId: mapB.id,
      name: "悬空引用",
      victory: { type: "rout" },
      dialogues: [{ id: "start", speaker: "骑士", text: "站住！", left_portrait: "hero.knight" }],
    },
  })
  assert.equal(fixed.status, 200)
  const publishedB = await publishCampaign(studio.base, projectB, [levelB.body.id])
  assert.equal(publishedB.response.status, 201)
  const heroShaB = createHash("sha256").update(heroB).digest("hex")
  assert.notEqual(heroShaA, heroShaB)
  const libraryB = JSON.parse(
    Buffer.from(await readManifestFile(studio.base, publishedB.body.manifest, "assets/library.json")).toString("utf8"),
  )
  assert.equal(libraryB.assets.find((asset) => asset.id === "hero.knight").sha256, heroShaB)
  const zipB = await downloadZip(studio.base, projectB, publishedB.body.version)
  assert.ok(Buffer.from(zipB[`blobs/${heroShaB.slice(0, 2)}/${heroShaB}`]).equals(heroB))
  assert.ok(zipA[`blobs/${heroShaB.slice(0, 2)}/${heroShaB}`] === undefined, "甲包不应混入乙字节")
})

test("对话档案复合引用：格式把关、发布校验、levels.json 原样保留与档案 blob 入包", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())

  const project = await createProject(studio.base, "档案引用")
  const hero = makePng(64, 64)
  await putAsset(studio.base, project, heroDescriptor)
  await uploadAssetBlob(studio.base, project, "hero.knight", hero)

  // 上传角色档案：头像 / 表情 / 语音。
  const avatar = makePng(96, 96)
  const smile = makePng(64, 64)
  const hello = Buffer.alloc(44)
  hello.write("RIFF", 0, "ascii")
  hello.writeUInt32LE(36, 4)
  hello.write("WAVE", 8, "ascii")
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex")
  for (const [suffix, bytes, type] of [
    ["avatar/blob", avatar, "image/png"],
    ["expressions/smile/blob", smile, "image/png"],
    ["voices/hello/blob", hello, "audio/wav"],
  ]) {
    const response = await fetch(`${studio.base}/api/v1/projects/${project}/assets/hero.knight/profile/${suffix}`, {
      method: "POST",
      headers: { "Content-Type": type, "X-Asset-SHA256": digest(bytes) },
      body: bytes,
    })
    assert.equal(response.status, 200, suffix)
  }

  const map = await createMap(studio.base, project, rowsDocument)

  // 非法槽位前缀：关卡校验（validateDialogue 格式）即拒。
  const bad = await createLevel(studio.base, project, {
    mapId: map.id,
    name: "坏引用",
    victory: { type: "rout" },
    dialogues: [{ id: "start", speaker: "骑士", text: "站住！", left_portrait: "hero.knight#bogus" }],
  })
  assert.equal(bad.response.status, 400)
  assert.equal(bad.body.path, "level.dialogues[0].left_portrait")

  // 悬空槽位：描述符登记 angry 键但未上传字节 → 关卡创建通过（格式合法），发布时依赖校验拒绝。
  const current = await request(studio.base, "GET", `/api/v1/projects/${project}/assets/hero.knight`)
  const { asset } = await current.json()
  const withPending = {
    ...asset,
    profile: { ...asset.profile, expressions: { ...asset.profile.expressions, angry: { sha256: "", bytes: 0 } } },
  }
  const pending = await request(studio.base, "PUT", `/api/v1/projects/${project}/assets/hero.knight`, withPending)
  assert.equal(pending.status, 200)
  const dangling = await createLevel(studio.base, project, {
    mapId: map.id,
    name: "悬空槽位",
    victory: { type: "rout" },
    dialogues: [{ id: "start", speaker: "骑士", text: "站住！", left_portrait: "hero.knight#expression:angry" }],
  })
  assert.equal(dangling.response.status, 201)
  const refused = await publishCampaign(studio.base, project, [dangling.body.id])
  assert.equal(refused.response.status, 422)
  assert.match(refused.body.error ?? "", /未上传档案槽位 expression:angry/)

  // 合法复合引用：发布通过，dialogues 字段原样保留，三个档案 blob 均按内容寻址入包。
  const level = await createLevel(studio.base, project, {
    mapId: map.id,
    name: "档案喊话",
    victory: { type: "rout" },
    dialogues: [{
      id: "start",
      speaker: "骑士",
      text: "站住！",
      left_portrait: "hero.knight#avatar",
      right_portrait: "hero.knight#expression:smile",
      voice: "hero.knight#voice:hello",
    }],
  })
  assert.equal(level.response.status, 201)
  const published = await publishCampaign(studio.base, project, [level.body.id])
  assert.equal(published.response.status, 201, JSON.stringify(published.body))
  const levelEntry = JSON.parse(
    Buffer.from(await readManifestFile(studio.base, published.body.manifest, "campaign/levels/1.json")).toString("utf8"),
  )
  assert.equal(levelEntry.dialogues[0].left_portrait, "hero.knight#avatar")
  assert.equal(levelEntry.dialogues[0].right_portrait, "hero.knight#expression:smile")
  assert.equal(levelEntry.dialogues[0].voice, "hero.knight#voice:hello")
  const zip = await downloadZip(studio.base, project, published.body.version)
  for (const bytes of [avatar, smile, hello]) {
    const sha = digest(bytes)
    assert.ok(zip[`blobs/${sha.slice(0, 2)}/${sha}`], `ZIP 缺少档案 blob ${sha.slice(0, 8)}…`)
    assert.ok(Buffer.from(zip[`blobs/${sha.slice(0, 2)}/${sha}`]).equals(bytes))
  }
})

test("默认场景唯一，切换后旧修订失效，战役需要战斗关卡", async (t) => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const project = await createProject(studio.base)
  const map = await createMap(studio.base, project, rowsDocument)
  const doc = { mapId: map.id, mapType: "scene", isDefault: true }
  assert.equal((await createLevel(studio.base, project, { ...doc, mapType: "battle" })).response.status, 400)
  const first = await createLevel(studio.base, project, doc)
  const second = await createLevel(studio.base, project, doc)
  const url = `/api/v1/projects/${project}/levels/${first.body.id}`
  const previous = await (await request(studio.base, "GET", url)).json()
  assert.equal(previous.document.isDefault, undefined)
  assert.equal(previous.revision, 2)
  assert.equal((await request(studio.base, "PUT", url, {revision: 1, document: doc})).status, 409)
  assert.equal((await publishCampaign(studio.base, project, [second.body.id])).response.status, 400)
})

test("新建档案技能独立发布，显式表优先，清空后不恢复内置表", async t => {
  const studio = await startStudio()
  t.after(() => studio.cleanup())
  const projectId = await createProject(studio.base)
  const map = await createMap(studio.base, projectId, rowsDocument)
  const level = await createLevel(studio.base, projectId, { mapId: map.id })
  const base = `/api/v1/projects/${projectId}`
  const { defaultDescriptor } = await import("../src/features/assets/descriptor.mjs")
  const skill = defaultDescriptor({ id: "storm_arc", name: "雷弧", kind: "skill", skillType: "damage" })
  Object.assign(skill, { professionIds: ["bishop"], element: "lightning", power: 16, iconId: "12" })
  skill.onHit = { drainPercent: 35, knockback: 2, status: { stat: "res", value: -3, turns: 2 } }
  const put = asset => request(studio.base, "PUT", base + "/assets/" + asset.id, asset)
  assert.equal((await put(skill)).status, 201)
  assert.equal((await put({ kind: "skill", id: "demo_arc", name: "演示" })).status, 201)
  async function published(content) {
    const response = await request(studio.base, "POST", base + "/campaign-releases", { levelIds: [level.body.id], content })
    const body = await response.json()
    assert.equal(response.status, 201, JSON.stringify(body.error))
    const zip = await downloadZip(studio.base, projectId, body.version)
    return JSON.parse(Buffer.from(zip["campaign/content.json"]).toString("utf8")).skills
  }
  const table = await published()
  assert.equal(table.defaultSkill, "storm_arc")
  assert.deepEqual(table.skills.map(s => s.id), ["storm_arc"])
  assert.deepEqual(table.skills[0].professionIds, ["bishop"])
  assert.equal(table.skills[0].power, 16)
  assert.deepEqual(table.skills[0].onHit, skill.onHit)
  table.skills[0].power = 20
  assert.equal((await published({ skills: table })).skills[0].power, 20)
  assert.equal((await request(studio.base, "DELETE", base + "/assets/storm_arc")).status, 200)
  assert.deepEqual(await published(), { defaultSkill: "", skills: [] })
})
