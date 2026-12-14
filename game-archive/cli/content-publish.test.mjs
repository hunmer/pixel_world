import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { runContentPublishCli } from "./content-publish.mjs"
import { createApp } from "../server/app.mjs"

const PROJECT = "11111111-2222-4333-8444-555555555555"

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

const rawResponse = (status) => ({
  status,
  ok: status >= 200 && status < 300,
  text: async () => "",
})

const itemsBytes = new TextEncoder().encode(JSON.stringify({ items: [] }))
const caveBytes = new TextEncoder().encode(JSON.stringify({ terrain: "cave" }))
const tree = () => [
  { path: "items.json", bytes: itemsBytes },
  { path: "maps/cave.json", bytes: caveBytes },
]
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex")

test("全链路：409 缺字节 → 补传原始字节 → 重试声明成功（含分组与哈希）", async () => {
  const missing = [sha256(itemsBytes), sha256(caveBytes)]
  const declared = { ok: true, version: "1", created: true, recovered: false, manifest: { schemaVersion: 2 } }
  const { calls, fetchImpl } = makeFetch((index, url) => {
    if (url.includes("/publish")) {
      return index === 0
        ? jsonResponse(409, { ok: false, error: { code: "missing_blobs", message: "缺字节。", missing } })
        : jsonResponse(201, declared)
    }
    return rawResponse(200)
  })
  const result = await runContentPublishCli(
    ["--project", PROJECT, "--game", "battle-chess", "--dir", "content", "--group", "map2:maps/**"],
    { fetchImpl, readTree: async () => tree() },
  )
  assert.equal(result.exitCode, 0)
  assert.ok(result.output.includes("已发布"))
  assert.ok(result.output.includes("battle-chess"))
  // 调用序：声明 409 → 两个 PUT 字节 → 重试声明 201。
  assert.equal(calls.length, 4)
  assert.equal(calls[0].init.method, "POST")
  const body = JSON.parse(calls[0].init.body)
  assert.equal(body.entry, "items.json")
  assert.equal(body.minSdkVersion, "1.0.0")
  assert.deepEqual(body.capabilities, ["content.v1"])
  assert.deepEqual(body.files.map((file) => file.path), ["items.json", "maps/cave.json"])
  assert.equal(body.files[0].mediaType, "application/json")
  assert.equal(body.files[0].group, "startup")
  assert.equal(body.files[1].group, "map2")
  assert.equal(body.files[1].sha256, sha256(caveBytes))
  const uploads = calls.slice(1, 3)
  for (const upload of uploads) {
    assert.equal(upload.init.method, "PUT")
    assert.equal(upload.init.headers["Content-Type"], "application/octet-stream")
    assert.ok(upload.url.endsWith(`/blobs/${sha256(itemsBytes)}`) || upload.url.endsWith(`/blobs/${sha256(caveBytes)}`))
  }
  assert.ok(Buffer.isBuffer(uploads[0].init.body) || uploads[0].init.body instanceof Uint8Array)
  assert.equal(calls[3].init.method, "POST")
})

test("幂等重发：同内容 200 直接返回，不再上传字节", async () => {
  const { calls, fetchImpl } = makeFetch(() => jsonResponse(200, { ok: true, version: "3", created: false, recovered: false }))
  const result = await runContentPublishCli(
    ["--project", PROJECT, "--game", "battle-chess", "--dir", "content", "--json"],
    { fetchImpl, readTree: async () => tree() },
  )
  assert.equal(result.exitCode, 0)
  assert.equal(calls.length, 1)
  const parsed = JSON.parse(result.output)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.version, "3")
  assert.equal(parsed.gameId, "battle-chess")
  assert.equal(parsed.projectId, PROJECT)
})

test("参数校验：缺参 / 非法 game / 入口不在目录 / 重复 capability / 非法 group", async () => {
  const cases = [
    { argv: [], expected: "缺少 --project" },
    { argv: ["--project", "not-a-uuid", "--game", "battle-chess", "--dir", "c"], expected: "UUID" },
    { argv: ["--project", PROJECT, "--game", "BadGame", "--dir", "c"], expected: "--game" },
    { argv: ["--project", PROJECT, "--game", "battle-chess", "--dir", "c", "--entry", "nope.json"], expected: "入口文件" },
    {
      argv: ["--project", PROJECT, "--game", "battle-chess", "--dir", "c", "--capability", "content.v1", "--capability", "content.v1"],
      expected: "不得重复",
    },
    { argv: ["--project", PROJECT, "--game", "battle-chess", "--dir", "c", "--group", "noglob"], expected: "--group" },
    { argv: ["--project", PROJECT, "--game", "battle-chess", "--dir", "c", "--min-sdk", "1.0"], expected: "--min-sdk" },
  ]
  for (const { argv, expected } of cases) {
    const result = await runContentPublishCli(argv, { readTree: async () => tree() })
    assert.equal(result.exitCode, 1, `argv=${JSON.stringify(argv)} 应以 1 退出`)
    assert.ok(result.output.includes(expected), `输出应含 "${expected}"，收到：${result.output}`)
  }
})

test("空目录与扫描失败", async () => {
  const empty = await runContentPublishCli(["--project", PROJECT, "--game", "battle-chess", "--dir", "c"], {
    readTree: async () => [],
  })
  assert.equal(empty.exitCode, 1)
  assert.ok(empty.output.includes("没有可发布的文件"))
  const broken = await runContentPublishCli(["--project", PROJECT, "--game", "battle-chess", "--dir", "c"], {
    readTree: async () => {
      throw new Error("boom")
    },
  })
  assert.equal(broken.exitCode, 1)
  assert.ok(broken.output.includes("无法扫描目录"))
})

test("服务端 4xx 拒绝 → 退出码 2 并透传错误", async () => {
  const { fetchImpl } = makeFetch(() =>
    jsonResponse(400, { ok: false, error: { code: "invalid_files", message: "files 非法。", path: "files[0].path" } }),
  )
  const result = await runContentPublishCli(["--project", PROJECT, "--game", "battle-chess", "--dir", "c"], {
    fetchImpl,
    readTree: async () => tree(),
  })
  assert.equal(result.exitCode, 2)
  assert.ok(result.output.includes("files 非法"))
  assert.ok(result.output.includes("files[0].path"))
})

test("409 但非缺字节（槽位冲突等）→ 退出码 4", async () => {
  const { fetchImpl } = makeFetch(() =>
    jsonResponse(409, { ok: false, error: { code: "slot_conflict", message: "槽位冲突。" } }),
  )
  const result = await runContentPublishCli(["--project", PROJECT, "--game", "battle-chess", "--dir", "c"], {
    fetchImpl,
    readTree: async () => tree(),
  })
  assert.equal(result.exitCode, 4)
  assert.ok(result.output.includes("槽位冲突"))
})

test("网络失败 → 退出码 5；上传字节被拒 → 退出码 2", async () => {
  const offline = await runContentPublishCli(["--project", PROJECT, "--game", "battle-chess", "--dir", "c"], {
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED")
    },
    readTree: async () => tree(),
  })
  assert.equal(offline.exitCode, 5)
  assert.ok(offline.output.includes("网络请求失败"))

  const { fetchImpl } = makeFetch((index, url) => {
    if (url.includes("/publish")) {
      return jsonResponse(409, { ok: false, error: { code: "missing_blobs", message: "缺字节。", missing: [sha256(itemsBytes)] } })
    }
    return jsonResponse(413, { error: "单个内容文件过大。" })
  })
  const rejected = await runContentPublishCli(["--project", PROJECT, "--game", "battle-chess", "--dir", "c"], {
    fetchImpl,
    readTree: async () => tree(),
  })
  assert.equal(rejected.exitCode, 2)
  assert.ok(rejected.output.includes("过大"))
})

test("真实服务集成：发布 → 目录/清单/字节可读 → 推荐指针回退可用", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "game-archive-content-cli-"))
  t.after(async () => {
    await rm(root, { recursive: true, force: true })
  })
  const app = createApp({ database: join(root, "projects.json"), seedContentRoot: join(root, "seed") })
  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(async () => {
    await new Promise((done, reject) =>
      server.close((error) => {
        server.closeAllConnections?.()
        if (error) reject(error)
        else done()
      }),
    )
  })
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  const created = await (
    await fetch(`${baseUrl}/api/v1/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "CLI 集成" }),
    })
  ).json()
  const projectId = created.project.id

  const published = await runContentPublishCli(
    ["--project", projectId, "--game", "battle-chess", "--dir", join(root, "content"), "--json", "--base-url", baseUrl],
    {
      fetchImpl: globalThis.fetch,
      readTree: async () => tree(),
    },
  )
  assert.equal(published.exitCode, 0, published.output)
  assert.equal(JSON.parse(published.output).version, "1")

  // 幂等重发：同内容不再新建版本。
  const replay = await runContentPublishCli(
    ["--project", projectId, "--game", "battle-chess", "--dir", join(root, "content"), "--json", "--base-url", baseUrl],
    {
      fetchImpl: globalThis.fetch,
      readTree: async () => tree(),
    },
  )
  assert.equal(JSON.parse(replay.output).version, "1")

  // 公共目录可见推荐版本；签名清单与字节可回读。
  const catalog = await (await fetch(`${baseUrl}/api/v1/content/battle-chess/catalog`)).json()
  const entry = catalog.projects.find((item) => item.id === projectId)
  assert.equal(entry.recommendedVersion, "1")
  const signed = await (await fetch(`${baseUrl}/api/v1/content/battle-chess/${projectId}/1/manifest`)).json()
  assert.equal(typeof signed.payload, "string")
  assert.equal(typeof signed.signature, "string")
  const blob = await fetch(`${baseUrl}/api/v1/content/battle-chess/${projectId}/1/blobs/${sha256(caveBytes)}`)
  assert.ok(Buffer.from(await blob.arrayBuffer()).equals(caveBytes))

  // 发布 v2 → 推荐指针切回 v1（P7 回退链路在真实服务上闭环）。
  const forestBytes = new TextEncoder().encode(JSON.stringify({ terrain: "forest" }))
  const second = await runContentPublishCli(
    ["--project", projectId, "--game", "battle-chess", "--dir", join(root, "content2"), "--json", "--base-url", baseUrl],
    {
      fetchImpl: globalThis.fetch,
      readTree: async () => [{ path: "items.json", bytes: forestBytes }],
    },
  )
  assert.equal(JSON.parse(second.output).version, "2")
  const switched = await fetch(`${baseUrl}/api/v1/content/battle-chess/${projectId}/recommended`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: "1" }),
  })
  assert.equal(switched.status, 200)
  const catalogAfter = await (await fetch(`${baseUrl}/api/v1/content/battle-chess/catalog`)).json()
  assert.equal(catalogAfter.projects.find((item) => item.id === projectId).recommendedVersion, "1")
})
