import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { request as httpRequest } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { createApp } from "./app.mjs"
import { mapPath, readMapEnvelope } from "./map-storage.mjs"
import { compileLevel } from "./levels.mjs"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

// 合法字符画草稿（rows 写法，图例走 DEFAULT_LEGEND）。
const rowsDocument = {
  id: "rows_draft",
  name: "字符画草稿",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
}

// 合法矩阵草稿（map 全名写法，2×3 非方阵，防横纵坐标互换）。
const matrixDocument = {
  id: "matrix_draft",
  name: "矩阵草稿",
  map: [
    ["plain", "forest", "plain"],
    ["water", "plain", "plain"],
  ],
  playerUnits: [{ class: "archer", name: "薇拉", level: 2, x: 0, y: 0 }],
  enemyUnits: [{ class: "lancer", name: "银枪", level: 3, x: 2, y: 1 }],
}

function bigDocument(rowLength, rowCount) {
  const rows = Array.from({ length: rowCount }, () => ".".repeat(rowLength))
  return {
    id: "big_draft",
    name: "大草稿",
    rows,
    playerUnits: [{ class: "swordsman", name: "罗兰", x: 0, y: 0 }],
    enemyUnits: [{ class: "berserker", name: "血斧", x: 1, y: 0 }],
  }
}

async function startStudio(options = {}) {
  const directory = options.directory ?? (await mkdtemp(join(tmpdir(), "game-archive-maps-")))
  const database = options.database ?? join(directory, "projects.json")
  const settings = { database }
  if (options.mapsRoot !== undefined) settings.mapsRoot = options.mapsRoot
  if (options.launchMapPreview !== undefined) settings.launchMapPreview = options.launchMapPreview
  const server = createApp(settings).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const stop = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  const cleanup = async () => {
    await stop()
    await rm(directory, { force: true, recursive: true })
  }
  return { base, database, directory, stop, cleanup }
}

function request(base, method, path, body) {
  return fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function mapsPath(projectId, suffix = "") {
  return `/api/v1/projects/${projectId}/maps${suffix}`
}

async function createProject(base, name) {
  const response = await request(base, "POST", "/api/v1/projects", { name: name ?? "灰谷", description: "草稿 API 测试" })
  assert.equal(response.status, 201)
  const { project } = await response.json()
  return project.id
}

async function createMap(base, projectId, document) {
  const response = await request(base, "POST", mapsPath(projectId), { document })
  assert.equal(response.status, 201)
  return response.json()
}

// 原生 http 客户端：路径不做 URL 归一化（可发 %2e%2e 这类段），
// 且服务端在负载上限处断开连接时也能拿到结论（413 响应或传输被拒）。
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

test("已保存的旧图层地图只保留展开后的方块、植物和建筑", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const plain = {
      ...rowsDocument,
      tile_overrides: { "1,1": { asset_id: "road" } },
      props: [{ x: 1, y: 0, asset_id: "tree" }],
      buildings: [{ x: 2, y: 2, asset_id: "house", instance_id: "b1", rotation: 0 }],
    }
    const old = {
      ...plain,
      editor_scene_layers: [{ id: "old", tiles: { "1,1": { asset_id: "hidden" } } }],
      editor_scene_placement_layer: "old",
    }
    const id = randomUUID()
    const path = mapsPath(projectId, `/${id}`)
    const directory = join(studio.directory, "projects", projectId, "maps")
    const file = join(directory, `${id}.json`)
    await mkdir(directory, { recursive: true })
    const envelope = { id, revision: 1, updatedAt: new Date().toISOString(), document: old }
    await writeFile(file, JSON.stringify(envelope))

    const detail = await request(studio.base, "GET", path)
    assert.equal(detail.status, 200)
    assert.deepEqual((await detail.json()).document, plain)
    const exported = await request(studio.base, "GET", `${path}/export`)
    assert.deepEqual(await exported.json(), plain)
    assert.deepEqual(compileLevel(old, {}), plain)
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), envelope)

    const imported = await createMap(studio.base, projectId, old)
    assert.deepEqual(imported.document, plain)

    const { tile_overrides: _removed, ...edited } = plain
    const response = await request(studio.base, "PUT", path, {
      revision: 1,
      document: { ...edited, editor_scene_layers: old.editor_scene_layers },
    })
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json()).document, edited)
    await assert.rejects(readFile(file), { code: "ENOENT" })
    assert.deepEqual(readMapEnvelope(join(directory, id, "info.json")).document, edited)
  } finally {
    await studio.cleanup()
  }
})

test("草稿全流程：创建、列表、读取、更新、冲突与导出", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const created = await createMap(studio.base, projectId, rowsDocument)
    assert.match(created.id, UUID_PATTERN)
    assert.equal(created.revision, 1)
    assert.equal(new Date(created.updatedAt).toISOString(), created.updatedAt)
    assert.deepEqual(created.document, rowsDocument)

    const listResponse = await request(studio.base, "GET", mapsPath(projectId))
    assert.equal(listResponse.status, 200)
    const { maps } = await listResponse.json()
    assert.equal(maps.length, 1)
    assert.deepEqual(Object.keys(maps[0]).sort(), ["id", "name", "revision", "thumbnail", "updatedAt"])
    assert.equal(maps[0].id, created.id)
    assert.equal(maps[0].name, "字符画草稿")
    assert.equal(maps[0].revision, 1)

    const detail = await (await request(studio.base, "GET", mapsPath(projectId, `/${created.id}`))).json()
    assert.deepEqual(detail, created)

    const renamed = { ...rowsDocument, name: "改名草稿" }
    const updateResponse = await request(studio.base, "PUT", mapsPath(projectId, `/${created.id}`), { revision: 1, document: renamed })
    assert.equal(updateResponse.status, 200)
    const updated = await updateResponse.json()
    assert.equal(updated.id, created.id)
    assert.equal(updated.revision, 2)
    assert.deepEqual(updated.document, renamed)

    const staleResponse = await request(studio.base, "PUT", mapsPath(projectId, `/${created.id}`), { revision: 1, document: rowsDocument })
    assert.equal(staleResponse.status, 409)
    const conflict = await staleResponse.json()
    assert.equal(conflict.revision, 2)
    assert.equal(typeof conflict.error, "string")

    const exportResponse = await request(studio.base, "GET", mapsPath(projectId, `/${created.id}/export`))
    assert.equal(exportResponse.status, 200)
    const disposition = exportResponse.headers.get("content-disposition") ?? ""
    assert.match(disposition, /^attachment;/)
    assert.match(disposition, /rows_draft\.json/)
    const exported = JSON.parse(await exportResponse.text())
    assert.deepEqual(exported, renamed)
    assert.equal(Object.hasOwn(exported, "revision"), false)
  } finally {
    await studio.cleanup()
  }
})

test("原格式导出：字符画与矩阵形状往返保留", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    for (const document of [rowsDocument, matrixDocument]) {
      const { id } = await createMap(studio.base, projectId, document)
      const exportResponse = await request(studio.base, "GET", mapsPath(projectId, `/${id}/export`))
      const exported = JSON.parse(await exportResponse.text())
      assert.deepEqual(exported, document)
      if (document.rows) {
        assert.ok(exported.rows.every((row) => typeof row === "string"), "rows 应保持字符串数组")
      } else {
        assert.ok(exported.map.every((row) => Array.isArray(row)), "map 应保持二维矩阵")
        assert.equal(exported.map.length, 2)
        assert.equal(exported.map[0].length, 3)
      }
    }
  } finally {
    await studio.cleanup()
  }
})

test("列表缩略图：data URI SVG 含地形与单位标记，更新后随之刷新", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const { id, revision } = await createMap(studio.base, projectId, rowsDocument)

    const { maps } = await (await request(studio.base, "GET", mapsPath(projectId))).json()
    assert.equal(maps.length, 1)
    assert.match(maps[0].thumbnail, /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/)
    const svg = Buffer.from(maps[0].thumbnail.split(",")[1], "base64").toString("utf8")
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
    assert.ok(svg.includes("#9dbd8a"), "森林顶面配色应出现在缩略图中")
    assert.ok(svg.includes(`fill="#3b5b8c"`), "我方单位标记应出现在缩略图中")
    assert.ok(svg.includes(`fill="#a32b37"`), "敌方单位标记应出现在缩略图中")

    // 地形改成水域后缩略图必须重渲染（森林色消失、水色出现）。
    const flooded = { ...rowsDocument, rows: ["...", ".w.", "..."] }
    const updated = await (await request(studio.base, "PUT", mapsPath(projectId, `/${id}`), { revision, document: flooded })).json()
    assert.equal(updated.revision, 2)
    const relisted = await (await request(studio.base, "GET", mapsPath(projectId))).json()
    assert.notEqual(relisted.maps[0].thumbnail, maps[0].thumbnail)
    const nextSvg = Buffer.from(relisted.maps[0].thumbnail.split(",")[1], "base64").toString("utf8")
    assert.ok(!nextSvg.includes("#9dbd8a"), "森林已改为水域，旧配色不应残留")
    assert.ok(nextSvg.includes("#a7c8e4"), "水域配色应出现在缩略图中")
  } finally {
    await studio.cleanup()
  }
})

test("旧信封无缩略图：列表懒补全并回写盘上信封", async () => {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-maps-"))
  const mapsRoot = join(directory, "maps-root")
  const studio = await startStudio({ directory, mapsRoot })
  try {
    const projectId = await createProject(studio.base)
    const legacyId = randomUUID()
    const envelopePath = join(mapsRoot, projectId, "maps", `${legacyId}.json`)
    await mkdir(join(mapsRoot, projectId, "maps"), { recursive: true })
    await writeFile(envelopePath, JSON.stringify({
      id: legacyId,
      name: "旧草稿",
      revision: 3,
      updatedAt: "2026-01-01T00:00:00.000Z",
      document: rowsDocument,
    }))

    const { maps } = await (await request(studio.base, "GET", mapsPath(projectId))).json()
    assert.equal(maps.length, 1)
    assert.match(maps[0].thumbnail, /^data:image\/svg\+xml;base64,/)

    const stored = readMapEnvelope(mapPath(mapsRoot, projectId, legacyId))
    assert.match(stored.thumbnail, /^data:image\/svg\+xml;base64,/, "补全的缩略图应回写信封")
    assert.equal(stored.revision, 3, "回写不得改动修订与文档")
    assert.deepEqual(stored.document, rowsDocument)

    // 第二次列表直接读信封缓存，不再重算（缩略图稳定）。
    const again = await (await request(studio.base, "GET", mapsPath(projectId))).json()
    assert.equal(again.maps[0].thumbnail, maps[0].thumbnail)
  } finally {
    await studio.cleanup()
  }
})

test("导出文件名按码点截断：非 BMP 名称不产生孤立代理项", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    // 65 个 U+20000（UTF-16 各占 2 单元）：旧的 UTF-16 slice(0,64) 会把第 33 个字符截半，
    // 留下孤立高代理项，encodeURIComponent 抛 URIError → 导出 500。
    const document = { ...rowsDocument, id: "𠀀".repeat(65) }
    const { id } = await createMap(studio.base, projectId, document)
    const exportResponse = await request(studio.base, "GET", mapsPath(projectId, `/${id}/export`))
    assert.equal(exportResponse.status, 200)
    const disposition = exportResponse.headers.get("content-disposition") ?? ""
    const encoded = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1] ?? ""
    assert.equal(decodeURIComponent(encoded), `${"𠀀".repeat(64)}.json`)
    const exported = JSON.parse(await exportResponse.text())
    assert.deepEqual(exported, document)
  } finally {
    await studio.cleanup()
  }
})

test("项目隔离与 404：未知项目、非 UUID id、跨项目访问", async () => {
  const studio = await startStudio()
  try {
    const first = await createProject(studio.base, "灰谷")
    const second = await createProject(studio.base, "雾港")
    const { id } = await createMap(studio.base, first, rowsDocument)

    assert.equal((await request(studio.base, "GET", mapsPath(randomUUID()))).status, 404)
    assert.equal((await request(studio.base, "GET", mapsPath("not-a-uuid"))).status, 404)
    assert.equal((await request(studio.base, "GET", mapsPath(first, `/${randomUUID()}`))).status, 404)

    // 原生客户端不做 URL 归一化：%2e%2e 解码成「..」后也必须被 UUID 闸门挡住。
    assert.equal((await rawRequest(studio.base, `${mapsPath(first)}/${id}/export`)).status, 200)
    assert.equal((await rawRequest(studio.base, `${mapsPath(first)}/%2e%2e`)).status, 404)
    assert.equal((await rawRequest(studio.base, `${mapsPath(first)}/${id}/%2e%2e`)).status, 404)

    const crossList = await request(studio.base, "GET", mapsPath(second))
    assert.equal(crossList.status, 200)
    assert.deepEqual((await crossList.json()).maps, [])
    assert.equal((await request(studio.base, "GET", mapsPath(second, `/${id}`))).status, 404)
    assert.equal((await request(studio.base, "PUT", mapsPath(second, `/${id}`), { revision: 1, document: rowsDocument })).status, 404)
    assert.equal((await request(studio.base, "GET", mapsPath(second, `/${id}/export`))).status, 404)
  } finally {
    await studio.cleanup()
  }
})

test("结构错误返回 400 与字段位置", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const { id } = await createMap(studio.base, projectId, rowsDocument)

    async function expectBad(postBody) {
      const response = await request(studio.base, "POST", mapsPath(projectId), postBody)
      assert.equal(response.status, 400)
      const body = await response.json()
      assert.equal(typeof body.error, "string")
      assert.equal(typeof body.path, "string")
      return body
    }

    assert.equal((await expectBad({})).path, "")
    assert.equal((await expectBad({ document: "字符串" })).path, "")
    assert.match((await expectBad({ document: { ...rowsDocument, rows: ["...", ".z.", "..."] } })).path, /^rows/)
    assert.match((await expectBad({ document: { ...rowsDocument, rows: ["...", ".f", "..."] } })).path, /^rows/)
    assert.match((await expectBad({ document: { ...rowsDocument, enemyUnits: [{ class: "berserker", name: "血斧", x: 9, y: 1 }] } })).path, /Units/)
    assert.equal((await expectBad({ document: { id: "no_terrain", name: "无地形", playerUnits: rowsDocument.playerUnits, enemyUnits: rowsDocument.enemyUnits } })).path, "rows")

    const missingRevision = await request(studio.base, "PUT", mapsPath(projectId, `/${id}`), { document: rowsDocument })
    assert.equal(missingRevision.status, 400)
    assert.deepEqual(await missingRevision.json(), { error: "revision 必须是不小于 1 的整数。", path: "revision" })

    const fractionRevision = await request(studio.base, "PUT", mapsPath(projectId, `/${id}`), { revision: 1.5, document: rowsDocument })
    assert.equal(fractionRevision.status, 400)
    assert.equal((await fractionRevision.json()).path, "revision")

    // 结构错误不落盘
    const list = await (await request(studio.base, "GET", mapsPath(projectId))).json()
    assert.equal(list.maps.length, 1)
  } finally {
    await studio.cleanup()
  }
})

test("并发修订争用：同修订并发 PUT 只有一个成功", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const { id, revision } = await createMap(studio.base, projectId, rowsDocument)
    const responses = await Promise.all([
      request(studio.base, "PUT", mapsPath(projectId, `/${id}`), { revision, document: { ...rowsDocument, name: "并发甲" } }),
      request(studio.base, "PUT", mapsPath(projectId, `/${id}`), { revision, document: { ...rowsDocument, name: "并发乙" } }),
    ])
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409])
    const winnerResponse = responses.find((response) => response.status === 200)
    const conflictResponse = responses.find((response) => response.status === 409)
    const winner = await winnerResponse.json()
    assert.equal(winner.revision, 2)
    assert.equal((await conflictResponse.json()).revision, 2)

    const detail = await (await request(studio.base, "GET", mapsPath(projectId, `/${id}`))).json()
    assert.equal(detail.revision, 2)
    assert.deepEqual(detail.document, winner.document)

    const again = await request(studio.base, "PUT", mapsPath(projectId, `/${id}`), { revision: 2, document: rowsDocument })
    assert.equal(again.status, 200)
  } finally {
    await studio.cleanup()
  }
})

test("服务重启后草稿恢复且修订连续", async () => {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-maps-"))
  const database = join(directory, "projects.json")
  const first = await startStudio({ directory, database })
  try {
    const projectId = await createProject(first.base)
    const { id } = await createMap(first.base, projectId, rowsDocument)
    await request(first.base, "PUT", mapsPath(projectId, `/${id}`), { revision: 1, document: { ...rowsDocument, name: "重启前" } })
    await first.stop()

    const second = await startStudio({ directory, database })
    const list = await (await request(second.base, "GET", mapsPath(projectId))).json()
    assert.equal(list.maps.length, 1)
    assert.equal(list.maps[0].revision, 2)
    assert.equal(list.maps[0].name, "重启前")

    const detail = await (await request(second.base, "GET", mapsPath(projectId, `/${id}`))).json()
    assert.equal(detail.revision, 2)
    assert.deepEqual(detail.document, { ...rowsDocument, name: "重启前" })

    const updateResponse = await request(second.base, "PUT", mapsPath(projectId, `/${id}`), { revision: 2, document: { ...rowsDocument, name: "重启后" } })
    assert.equal(updateResponse.status, 200)
    assert.equal((await updateResponse.json()).revision, 3)
    await second.stop()
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("负载独立上限：地图大于 16KB 可存，超地图上限被拒且不落盘", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)
    const created = await createMap(studio.base, projectId, bigDocument(6000, 3))
    assert.equal(created.revision, 1)

    // 档案路由维持 16KB 上限，不受地图路由影响。
    const projectUpload = await rawRequest(studio.base, "/api/v1/projects", "POST", JSON.stringify({ name: "x".repeat(20000) }))
    assert.ok(projectUpload.status === 413 || projectUpload.transport === "rejected")
    const projects = await (await request(studio.base, "GET", "/api/v1/projects")).json()
    assert.equal(projects.projects.length, 1)

    // 地图路由超 2MB：拒绝且不落盘。
    const mapUpload = await rawRequest(studio.base, mapsPath(projectId), "POST", JSON.stringify({ document: bigDocument(800000, 3) }))
    assert.ok(mapUpload.status === 413 || mapUpload.transport === "rejected")
    const list = await (await request(studio.base, "GET", mapsPath(projectId))).json()
    assert.equal(list.maps.length, 1)
  } finally {
    await studio.cleanup()
  }
})

test("mapsRoot 默认落在 database 同级 projects，显式指定优先", async () => {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-maps-"))
  try {
    const database = join(directory, "projects.json")
    const first = await startStudio({ directory, database })
    const projectId = await createProject(first.base)
    const { id } = await createMap(first.base, projectId, rowsDocument)
    await first.stop()

    const dir = join(directory, "projects", projectId, "maps", id)
    const envelope = JSON.parse(await readFile(join(dir, "info.json"), "utf8"))
    assert.ok(!("thumbnail" in envelope))
    assert.deepEqual(JSON.parse(await readFile(join(dir, "blocks.json"), "utf8")), { rows: rowsDocument.rows })
    assert.match(await readFile(join(dir, "thumbnail.svg"), "utf8"), /^<svg/)
    assert.equal(envelope.id, id)
    assert.equal(envelope.revision, 1)
    assert.equal(envelope.name, "字符画草稿")
    const { rows, ...info } = rowsDocument
    assert.deepEqual(envelope.document, info)

    const mapsRoot = join(directory, "custom-maps")
    const second = await startStudio({ directory, database, mapsRoot })
    try {
      const otherProject = await createProject(second.base, "雾港")
      const other = await createMap(second.base, otherProject, matrixDocument)
      const stored = readMapEnvelope(mapPath(mapsRoot, otherProject, other.id))
      assert.deepEqual(stored.document, matrixDocument)
      await assert.rejects(readFile(join(directory, "projects", otherProject, "maps", other.id, "info.json"), "utf8"))
    } finally {
      await second.cleanup()
    }
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})

test("Godot 预览按关卡类型区分场景 NPC 和战斗敌军", async () => {
  const previews = []
  const studio = await startStudio({ launchMapPreview: async (document) => previews.push(document) })
  try {
    const projectId = await createProject(studio.base)
    const map = await createMap(studio.base, projectId, rowsDocument)
    const path = mapsPath(projectId, `/${map.id}/godot-preview`)
    const levels = `/api/v1/projects/${projectId}/levels`
    const created = await request(studio.base, "POST", levels, { document: { mapId: map.id, mapType: "scene" } })
    assert.equal(created.status, 201)
    const level = await created.json()
    const document = { ...rowsDocument, victory: { type: "rout" }, rows: ["...", "...", "..."] }
    assert.equal((await request(studio.base, "POST", path, { document })).status, 204)
    assert.deepEqual(previews[0], { ...rowsDocument, rows: document.rows, mapType: "scene", npcUnits: rowsDocument.enemyUnits, enemyUnits: [] })
    assert.equal((await request(studio.base, "POST", path, { document: { ...document, playerUnits: [] } })).status, 400)
    const updated = await request(studio.base, "PUT", `${levels}/${level.id}`, {
      revision: level.revision, document: { mapId: map.id, mapType: "battle" },
    })
    assert.equal(updated.status, 200)
    assert.equal((await request(studio.base, "POST", path, { document })).status, 204)
    assert.deepEqual(previews[1], document)
    const enabled = await request(studio.base, "PUT", `${levels}/${level.id}`, {
      revision: (await updated.json()).revision, document: { mapId: map.id, testMap: true },
    })
    assert.equal(enabled.status, 200)
    assert.equal((await request(studio.base, "POST", path, { document })).status, 204)
    assert.deepEqual(previews[2], { ...document, testMap: true })
  } finally {
    await studio.cleanup()
  }
})

test("Godot 预览使用编辑快照并保留已保存草稿", async () => {
  const previews = []
  const studio = await startStudio({ launchMapPreview: async (document) => previews.push(document) })
  try {
    const projectId = await createProject(studio.base)
    const map = await createMap(studio.base, projectId, rowsDocument)
    const path = mapsPath(projectId, `/${map.id}/godot-preview`)
    const edited = { ...rowsDocument, name: "未保存的地图", rows: ["...", "...", "..."], enemyUnits: [] }
    assert.equal((await request(studio.base, "POST", path, { document: edited })).status, 204)
    assert.deepEqual(previews, [edited])
    const battle = {
      ...rowsDocument, playerUnits: [], initialRoster: [{ classId: "swordsman", name: "队长" }],
      deploymentLimit: 1, victory: { type: "defend_turns", turns: 3 },
      reinforcements: [{ turn: 2, positions: [{ x: 1, y: 0 }], units: [{ class: "berserker" }] }],
    }
    assert.equal((await request(studio.base, "POST", path, { document: battle })).status, 204)
    assert.deepEqual(previews[1], battle)
    const saved = await request(studio.base, "GET", mapsPath(projectId, `/${map.id}`))
    assert.deepEqual(await saved.json(), map)

    const invalid = await request(studio.base, "POST", path, { document: { ...edited, rows: ["?"] } })
    assert.equal(invalid.status, 400)
    assert.equal(previews.length, 2)
  } finally {
    await studio.cleanup()
  }
})

test("入口支持 STUDIO_DATABASE、STUDIO_MAPS_ROOT 与 STUDIO_GAME_ROOT", async () => {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-entry-"))
  const database = join(directory, "db", "projects.json")
  const mapsRoot = join(directory, "storage")
  const gameRoot = join(directory, "engine", "game")
  await mkdir(gameRoot, { recursive: true })
  await writeFile(join(gameRoot, "project.godot"), "")
  const entry = fileURLToPath(new URL("./index.mjs", import.meta.url))
  const child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      STUDIO_DATABASE: database,
      STUDIO_MAPS_ROOT: mapsRoot,
      STUDIO_GAME_ROOT: join(directory, "engine"),
      STUDIO_PORT: "0",
      STUDIO_SEED_BUILTIN: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  try {
    const base = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("入口启动超时")), 15000)
      let output = ""
      child.stdout.setEncoding("utf8")
      child.stdout.on("data", (chunk) => {
        output += chunk
        const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(output)
        if (match) {
          clearTimeout(timeout)
          resolve(`http://127.0.0.1:${match[1]}`)
        }
      })
      child.on("exit", (code) => reject(new Error(`入口提前退出：${code}`)))
    })

    const projectId = await createProject(base)
    const { id } = await createMap(base, projectId, rowsDocument)
    const stored = JSON.parse(await readFile(join(mapsRoot, projectId, "maps", id, "info.json"), "utf8"))
    assert.equal(stored.revision, 1)
    await assert.rejects(readFile(join(directory, "db", "projects", projectId, "maps", id, "info.json"), "utf8"))

    const storage = await fetch(`${base}/api/v1/projects/${projectId}/storage`)
    assert.equal(storage.status, 200)
    assert.deepEqual(await storage.json(), {
      dataRoot: join(directory, "db"),
      database,
      maps: join(mapsRoot, projectId, "maps"),
      levels: join(mapsRoot, projectId, "levels"),
      assets: join(directory, "db", "assets"),
      resources: join(directory, "db", "resources", projectId),
      releases: join(directory, "db", "releases", projectId),
      godot: gameRoot,
    })
  } finally {
    child.kill("SIGTERM")
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve()
      child.on("exit", resolve)
    })
    await rm(directory, { force: true, recursive: true })
  }
})

test("reveal 端点：只放行已存在草稿（未知地图/非 UUID/未知项目一律 404）", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base)

    // 未知地图 → 404（不会触发系统资源管理器）。
    const missing = await request(studio.base, "POST", `${mapsPath(projectId, `/${randomUUID()}`)}/reveal`)
    assert.equal(missing.status, 404)
    assert.equal((await missing.json()).error, "找不到地图草稿。")

    // 非 UUID 的 mapId → 404（UUID 校验先于路径拼接，挡路径穿越）。
    const traversal = await rawRequest(studio.base, `${mapsPath(projectId)}/..%2f..%2fetc%2fpasswd/reveal`, "POST")
    assert.equal(traversal.status, 404)

    // 未知项目 → 404。
    const unknownProject = await request(
      studio.base,
      "POST",
      `${mapsPath(randomUUID(), `/${randomUUID()}`)}/reveal`,
    )
    assert.equal(unknownProject.status, 404)
  } finally {
    await studio.cleanup()
  }
})
