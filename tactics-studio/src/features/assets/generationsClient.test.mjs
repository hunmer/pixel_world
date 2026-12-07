import test from "node:test"
import assert from "node:assert/strict"
import { AssetApiError } from "./api.mjs"
import {
  createGenerationsClient,
  describeGenerationStatus,
  isTerminalStatus,
  validateGenerationRequest,
} from "./generationsClient.mjs"

const PROJECT = "01234567-89ab-4cde-8f01-234567890abc"

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }
}

function makeFetch(handler) {
  const calls = []
  const fetchImpl = async (path, init) => {
    calls.push({ path, init })
    return handler({ path, init }, calls.length - 1)
  }
  return { fetchImpl, calls }
}

test("generationsPath 编码 projectId 与 taskId", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ tasks: [] }))
  const client = createGenerationsClient({ fetchImpl })
  await client.listGenerations(PROJECT)
  assert.equal(calls[0].path, `/api/v1/projects/${PROJECT}/assets/generations`)
  await client.getGeneration(PROJECT, "gen task/1")
  assert.equal(calls[1].path, `/api/v1/projects/${PROJECT}/assets/generations/gen%20task%2F1`)
})

test("submitGeneration POST 形状与响应解包", async () => {
  const task = { id: "t1", kind: "plant", status: "queued" }
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ task }, 201))
  const client = createGenerationsClient({ fetchImpl })
  const result = await client.submitGeneration(PROJECT, { kind: "plant", prompt: " 草丛 ", count: 3 })
  assert.deepEqual(result, task)
  assert.equal(calls[0].init.method, "POST")
  assert.deepEqual(JSON.parse(calls[0].init.body), { kind: "plant", prompt: "草丛", count: 3 })
  assert.equal(calls[0].init.headers["Content-Type"], "application/json")
})

test("submitGeneration 本地校验先于请求（kind/prompt/count 带 path）", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({}))
  const client = createGenerationsClient({ fetchImpl })
  await assert.rejects(client.submitGeneration(PROJECT, { kind: "magic", prompt: "x" }), (error) => {
    assert.ok(error instanceof AssetApiError)
    assert.equal(error.status, 400)
    assert.equal(error.path, "kind")
    return true
  })
  await assert.rejects(client.submitGeneration(PROJECT, { kind: "plant", prompt: "   " }), (error) => {
    assert.equal(error.path, "prompt")
    return true
  })
  await assert.rejects(client.submitGeneration(PROJECT, { kind: "plant", prompt: "x", count: 9 }), (error) => {
    assert.equal(error.path, "count")
    return true
  })
  assert.equal(calls.length, 0)
})

test("validateGenerationRequest 直接调用", () => {
  assert.equal(validateGenerationRequest({ kind: "terrain", prompt: "雪原", count: 2 }), null)
  const bad = validateGenerationRequest({ kind: "terrain", prompt: "x".repeat(501) })
  assert.equal(bad?.path, "prompt")
})

test("listGenerations 空与缺 tasks 字段回退 []", async () => {
  const empty = makeFetch(() => jsonResponse({}))
  const client = createGenerationsClient({ fetchImpl: empty.fetchImpl })
  assert.deepEqual(await client.listGenerations(PROJECT), [])
})

test("submitGeneration 服务端 400 透传 error 与 path", async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse({ error: "prompt 需要 1 至 500 个字符", path: "prompt" }, 400))
  const client = createGenerationsClient({ fetchImpl })
  await assert.rejects(client.submitGeneration(PROJECT, { kind: "plant", prompt: "x" }), (error) => {
    assert.ok(error instanceof AssetApiError)
    assert.equal(error.status, 400)
    assert.equal(error.message, "prompt 需要 1 至 500 个字符")
    assert.equal(error.path, "prompt")
    return true
  })
})

test("retryGeneration POST 与 202 解包；409 透传", async () => {
  const task = { id: "t1", status: "queued", attempts: 2 }
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ task }, 202))
  const client = createGenerationsClient({ fetchImpl })
  const result = await client.retryGeneration(PROJECT, "t1")
  assert.equal(result.attempts, 2)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].path.endsWith("/generations/t1/retry"), true)

  const denied = makeFetch(() => jsonResponse({ error: "只有失败的任务可以重试。", path: "status" }, 409))
  const client2 = createGenerationsClient({ fetchImpl: denied.fetchImpl })
  await assert.rejects(client2.retryGeneration(PROJECT, "t1"), (error) => {
    assert.equal(error.status, 409)
    assert.equal(error.path, "status")
    return true
  })
})

test("getGeneration 404 与 task 缺失回退 null", async () => {
  const notFound = makeFetch(() => jsonResponse({ error: "找不到生成任务。" }, 404))
  const client = createGenerationsClient({ fetchImpl: notFound.fetchImpl })
  await assert.rejects(client.getGeneration(PROJECT, "missing"), (error) => {
    assert.equal(error.status, 404)
    return true
  })
  const empty = makeFetch(() => jsonResponse({}))
  const client2 = createGenerationsClient({ fetchImpl: empty.fetchImpl })
  assert.equal(await client2.getGeneration(PROJECT, "t1"), null)
})

test("网络失败转为 status 0 的 AssetApiError", async () => {
  const { fetchImpl } = makeFetch(() => {
    throw new TypeError("fetch failed")
  })
  const client = createGenerationsClient({ fetchImpl })
  await assert.rejects(client.listGenerations(PROJECT), (error) => {
    assert.ok(error instanceof AssetApiError)
    assert.equal(error.status, 0)
    return true
  })
})

test("非 JSON 成功体报无法解析", async () => {
  const { fetchImpl } = makeFetch(() => ({ ok: true, status: 200, text: async () => "<html>" }))
  const client = createGenerationsClient({ fetchImpl })
  await assert.rejects(client.listGenerations(PROJECT), (error) => {
    assert.equal(error.message, "服务返回了无法解析的内容。")
    return true
  })
})

test("isTerminalStatus 与 describeGenerationStatus", () => {
  assert.equal(isTerminalStatus("completed"), true)
  assert.equal(isTerminalStatus("failed"), true)
  assert.equal(isTerminalStatus("running"), false)
  assert.equal(isTerminalStatus(undefined), false)
  assert.equal(describeGenerationStatus("queued"), "排队中")
  assert.equal(describeGenerationStatus("running"), "生成中")
  assert.equal(describeGenerationStatus("completed"), "已完成")
  assert.equal(describeGenerationStatus("failed"), "失败")
})
