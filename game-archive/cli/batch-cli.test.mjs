import assert from "node:assert/strict"
import { test } from "node:test"

import { runBatchCli } from "./batch-cli.mjs"

const envelope = (revision = 3) => ({
  status: 200,
  ok: true,
  payload: {
    id: "map-1",
    revision,
    updatedAt: "2026-12-07T00:00:00.000Z",
    document: {
      name: "CLI 测试",
      rows: [".f.", "...", "w.."],
      playerUnits: [{ class: "swordsman", x: 2, y: 0 }],
      enemyUnits: [{ class: "berserker", x: 2, y: 2 }],
    },
  },
})

function makeFetch(handler) {
  const calls = []
  const fetchImpl = (url, init) => {
    calls.push({ url: String(url), init })
    return handler(calls.length - 1, String(url), init)
  }
  return { calls, fetchImpl }
}

const jsonResponse = (status, payload) => ({
  status,
  ok: status >= 200 && status < 300,
  text: async () => JSON.stringify(payload),
})

const batchFile = {
  baseRevision: 3,
  commands: [
    { op: "setTerrain", x: 0, y: 0, terrainId: "mountain" },
    { op: "setTileOverride", x: 1, y: 1, assetId: "terrain-x" },
  ],
}

const readFile = (content) => async () => content

test("preview：试算通过并输出差异摘要", async () => {
  const { calls, fetchImpl } = makeFetch(() => jsonResponse(200, envelope(3).payload))
  const result = await runBatchCli(
    ["preview", "--project", "p1", "--map", "map-1", "--batch", "batch.json"],
    { fetchImpl, readFile: readFile(JSON.stringify(batchFile)) },
  )
  assert.equal(result.exitCode, 0)
  assert.ok(result.output.includes("批次试算通过"))
  assert.ok(result.output.includes("地形 (0,0)"))
  assert.ok(result.output.includes("地皮 1,1"))
  assert.equal(calls.length, 1)
  assert.ok(calls[0].url.includes("/api/v1/projects/p1/maps/map-1"))
})

test("preview --json：输出机器可读结果", async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse(200, envelope(3).payload))
  const result = await runBatchCli(
    ["preview", "--project", "p1", "--map", "map-1", "--batch", "batch.json", "--json"],
    { fetchImpl, readFile: readFile(JSON.stringify(batchFile)) },
  )
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.output)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.revision, 3)
  assert.equal(parsed.counts.setTerrain, 1)
  assert.equal(parsed.diff.terrain[0].to, "mountain")
})

test("preview --document-out：导出候选且不发送保存请求", async () => {
  const { calls, fetchImpl } = makeFetch(() => jsonResponse(200, envelope(3).payload))
  const writes = []
  const result = await runBatchCli(
    ["preview", "--project", "p1", "--map", "map-1", "--batch", "batch.json", "--json", "--document-out", "candidate.json"],
    { fetchImpl, readFile: readFile(JSON.stringify(batchFile)), writeFile: async (...args) => writes.push(args) },
  )
  assert.equal(result.exitCode, 0)
  assert.equal(calls.length, 1)
  assert.equal(writes.length, 1)
  assert.equal(JSON.parse(result.output).documentFile, writes[0][0])
  assert.equal(JSON.parse(writes[0][1]).rows[0], "mf.")
  assert.deepEqual(writes[0][2], { flag: "wx" })
})

test("apply：PUT 携带修订与新文档，返回新修订", async () => {
  const { calls, fetchImpl } = makeFetch((index) => {
    if (index === 0) return jsonResponse(200, envelope(3).payload)
    return jsonResponse(200, { id: "map-1", revision: 4, updatedAt: "now", document: batchFile })
  })
  const result = await runBatchCli(
    ["apply", "--project", "p1", "--map", "map-1", "--batch", "batch.json"],
    { fetchImpl, readFile: readFile(JSON.stringify(batchFile)) },
  )
  assert.equal(result.exitCode, 0)
  assert.ok(result.output.includes("新修订 4"))
  assert.equal(calls.length, 2)
  assert.equal(calls[1].url, calls[0].url)
  assert.equal(calls[1].init.method, "PUT")
  const body = JSON.parse(calls[1].init.body)
  assert.equal(body.revision, 3)
  assert.equal(body.document.rows[0], "mf.")
  assert.equal(body.document.tile_overrides["1,1"].asset_id, "terrain-x")
})

test("apply 遇 409 修订冲突：退出码 4 并提示重算", async () => {
  const { fetchImpl } = makeFetch((index) => {
    if (index === 0) return jsonResponse(200, envelope(3).payload)
    return jsonResponse(409, { error: "草稿已被更新，请刷新后重试。", revision: 7 })
  })
  const result = await runBatchCli(
    ["apply", "--project", "p1", "--map", "map-1", "--batch", "batch.json"],
    { fetchImpl, readFile: readFile(JSON.stringify(batchFile)) },
  )
  assert.equal(result.exitCode, 4)
  assert.ok(result.output.includes("当前修订 7"))
  assert.ok(result.output.includes("重算"))
})

test("过期修订（baseRevision 落后）：退出码 3，不发起保存", async () => {
  const { calls, fetchImpl } = makeFetch(() => jsonResponse(200, envelope(9).payload))
  const staleBatch = { ...batchFile, baseRevision: 3 }
  const result = await runBatchCli(
    ["preview", "--project", "p1", "--map", "map-1", "--batch", "batch.json"],
    { fetchImpl, readFile: readFile(JSON.stringify(staleBatch)) },
  )
  assert.equal(result.exitCode, 3)
  assert.ok(result.output.includes("修订 9"))
  assert.equal(calls.length, 1)
})

test("命令被引擎拒绝：退出码 2 并带错误位置", async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse(200, envelope(3).payload))
  const badBatch = { commands: [{ op: "explode", x: 0, y: 0 }] }
  const result = await runBatchCli(
    ["preview", "--project", "p1", "--map", "map-1", "--batch", "batch.json"],
    { fetchImpl, readFile: readFile(JSON.stringify(badBatch)) },
  )
  assert.equal(result.exitCode, 2)
  assert.ok(result.output.includes("第 1 条命令被拒绝"))
  assert.ok(result.output.includes("commands[0].op"))
})

test("深校验失败（地形淹没单位）：退出码 2 且指向单位位置", async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse(200, envelope(3).payload))
  const drowning = { commands: [{ op: "setTerrain", x: 2, y: 0, terrainId: "water" }] }
  const result = await runBatchCli(
    ["preview", "--project", "p1", "--map", "map-1", "--batch", "batch.json"],
    { fetchImpl, readFile: readFile(JSON.stringify(drowning)) },
  )
  assert.equal(result.exitCode, 2)
  assert.ok(result.output.includes("深校验"))
  assert.ok(result.output.includes("playerUnits[0]"))
})

test("参数缺失与文件错误：退出码 1", async () => {
  const missing = await runBatchCli(["preview", "--project", "p1"], { fetchImpl: async () => { throw new Error("不应触网") }, readFile: readFile("{}") })
  assert.equal(missing.exitCode, 1)
  assert.ok(missing.output.includes("缺少 --map"))
  const badJson = await runBatchCli(
    ["preview", "--project", "p1", "--map", "m", "--batch", "b.json"],
    { fetchImpl: async () => { throw new Error("不应触网") }, readFile: readFile("{oops") },
  )
  assert.equal(badJson.exitCode, 1)
  assert.ok(badJson.output.includes("不是有效 JSON"))
  const noCommands = await runBatchCli(
    ["preview", "--project", "p1", "--map", "m", "--batch", "b.json"],
    { fetchImpl: async () => { throw new Error("不应触网") }, readFile: readFile("{}") },
  )
  assert.equal(noCommands.exitCode, 1)
  assert.ok(noCommands.output.includes("commands 数组"))
})

test("网络失败与 404：退出码 5", async () => {
  const offline = await runBatchCli(
    ["preview", "--project", "p1", "--map", "m", "--batch", "b.json"],
    { fetchImpl: async () => { throw new Error("ECONNREFUSED") }, readFile: readFile(JSON.stringify(batchFile)) },
  )
  assert.equal(offline.exitCode, 5)
  assert.ok(offline.output.includes("网络请求失败"))
  const notFound = makeFetch(() => jsonResponse(404, { error: "找不到地图。" }))
  const missingMap = await runBatchCli(
    ["preview", "--project", "p1", "--map", "m", "--batch", "b.json"],
    { fetchImpl: notFound.fetchImpl, readFile: readFile(JSON.stringify(batchFile)) },
  )
  assert.equal(missingMap.exitCode, 5)
  assert.ok(missingMap.output.includes("找不到地图"))
})

test("--base-url 会拼接并去掉尾斜杠", async () => {
  const { calls, fetchImpl } = makeFetch(() => jsonResponse(200, envelope(3).payload))
  await runBatchCli(
    ["preview", "--project", "p1", "--map", "map-1", "--batch", "b.json", "--base-url", "http://127.0.0.1:9/archive//"],
    { fetchImpl, readFile: readFile(JSON.stringify(batchFile)) },
  )
  assert.equal(calls[0].url, "http://127.0.0.1:9/archive/api/v1/projects/p1/maps/map-1")
})
