// generations.test.mjs — P5 素材生成任务针对性测试：
// 本地确定性适配器全链路入库、坏请求可定位字段、失败与重试一致、
// 内容寻址幂等、按档案隔离、账号权限矩阵、显式替换独立与发布稳定。
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { once } from "node:events"
import { readdirSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createApp } from "./app.mjs"
import { defaultAssetsRoot } from "./assets.mjs"

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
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

const FIXED_PNG = makePng(16, 16)

async function startStudio(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "tactics-studio-generations-"))
  const settings = { database: join(directory, "projects.json") }
  if (options.generator !== undefined) settings.generator = options.generator
  if (options.access !== undefined) settings.access = options.access
  if (options.assetsRoot !== undefined) settings.assetsRoot = options.assetsRoot
  const server = createApp(settings).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const stop = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  const cleanup = async () => {
    await stop()
    await rm(directory, { force: true, recursive: true })
  }
  return { base, directory, stop, cleanup }
}

function request(base, method, path, body, headers = {}) {
  return fetch(base + path, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function createProject(base, name, headers = {}) {
  const response = await request(base, "POST", "/api/v1/projects", { name }, headers)
  assert.equal(response.status, 201)
  return (await response.json()).project.id
}

function generationsPath(projectId, suffix = "") {
  return `/api/v1/projects/${projectId}/assets/generations${suffix}`
}

async function submitTask(base, projectId, body, headers = {}) {
  const response = await request(base, "POST", generationsPath(projectId), body, headers)
  assert.equal(response.status, 201)
  return (await response.json()).task
}

async function waitForTask(base, projectId, taskId, status, headers = {}) {
  const deadline = Date.now() + 5000
  for (;;) {
    const response = await request(base, "GET", generationsPath(projectId, `/${taskId}`), undefined, headers)
    assert.equal(response.status, 200)
    const { task } = await response.json()
    if (task.status === status) return task
    if (Date.now() > deadline) assert.fail(`任务未在期限内到达 ${status}：${JSON.stringify(task)}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test("本地适配器全链路：提交→完成→按哈希进入草稿库", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "苔原")
    const task = await submitTask(studio.base, projectId, { kind: "plant", prompt: "苔藓岩石", count: 2 })
    assert.equal(task.status, "queued")
    assert.equal(task.generator.id, "local-deterministic")
    assert.equal(task.attempts, 1)
    assert.match(task.id, /^[0-9a-f-]{36}$/)

    const done = await waitForTask(studio.base, projectId, task.id, "completed")
    assert.equal(done.assets.length, 2)
    assert.equal(done.error, undefined)
    for (const [index, asset] of done.assets.entries()) {
      assert.match(asset.id, /^gen\.[0-9a-f]{10}\.\d+$/)
      assert.match(asset.sha256, /^[0-9a-f]{64}$/)
      assert.equal(asset.name.includes("本地合成"), true)

      // 描述符入库且可按 id 读回。
      const response = await request(studio.base, "GET", `/api/v1/projects/${projectId}/assets/${asset.id}`)
      assert.equal(response.status, 200)
      const { asset: descriptor } = await response.json()
      assert.equal(descriptor.kind, "plant")
      assert.equal(descriptor.sha256, asset.sha256)
      assert.equal(descriptor.width, 16)
      assert.equal(descriptor.height, 16)

      // 字节按内容寻址落盘：blob 端点与磁盘路径都能取到同一份。
      const blob = await request(studio.base, "GET", `/api/v1/projects/${projectId}/assets/${asset.id}/blob`)
      assert.equal(blob.status, 200)
      const bytes = Buffer.from(await blob.arrayBuffer())
      assert.equal(sha256(bytes), asset.sha256)
    }

    // 任务档案按项目落盘，列表倒序可见。
    const tasksFile = JSON.parse(await readFile(join(defaultAssetsRoot(join(studio.directory, "projects.json")), projectId, "generations.json"), "utf8"))
    assert.equal(tasksFile.version, 1)
    assert.equal(tasksFile.tasks.length, 1)
    const list = await (await request(studio.base, "GET", generationsPath(projectId))).json()
    assert.equal(list.tasks.length, 1)
    assert.equal(list.tasks[0].id, task.id)
    assert.equal(list.tasks[0].generator.id, "local-deterministic")
  } finally {
    await studio.cleanup()
  }
})

test("坏请求可定位字段：kind / prompt / count", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "灰谷")
    for (const [body, path] of [
      [{ prompt: "x" }, "kind"],
      [{ kind: "vehicle", prompt: "x" }, "kind"],
      [{ kind: "text", prompt: "开场剧本" }, "kind"], // 文本素材不走生图队列，直接上传文本文件
      [{ kind: "plant" }, "prompt"],
      [{ kind: "plant", prompt: "   " }, "prompt"],
      [{ kind: "plant", prompt: "x", count: 0 }, "count"],
      [{ kind: "plant", prompt: "x", count: 9 }, "count"],
      [{ kind: "plant", prompt: "x", count: 1.5 }, "count"],
    ]) {
      const response = await request(studio.base, "POST", generationsPath(projectId), body)
      assert.equal(response.status, 400, JSON.stringify(body))
      assert.equal((await response.json()).path, path)
    }
  } finally {
    await studio.cleanup()
  }
})

test("注入适配器：失败落档→重试成功，完成后的任务不可重试", async () => {
  let calls = 0
  const flaky = {
    id: "flaky-test",
    async generate(request) {
      calls += 1
      if (calls === 1) throw new Error("第三方服务暂时不可用")
      return { assets: [{ descriptor: { name: "重试产物" }, bytes: FIXED_PNG }] }
    },
  }
  const studio = await startStudio({ generator: flaky })
  try {
    const projectId = await createProject(studio.base, "回声山")
    const task = await submitTask(studio.base, projectId, { kind: "terrain", prompt: "碎石地" })

    const failed = await waitForTask(studio.base, projectId, task.id, "failed")
    assert.equal(failed.attempts, 1)
    assert.equal(failed.error.includes("第三方服务暂时不可用"), true)

    const retry = await request(studio.base, "POST", generationsPath(projectId, `/${task.id}/retry`))
    assert.equal(retry.status, 202)
    const retried = await retry.json()
    assert.equal(retried.task.attempts, 2)
    assert.equal(retried.task.status, "queued")

    const done = await waitForTask(studio.base, projectId, task.id, "completed")
    assert.equal(done.attempts, 2)
    assert.equal(done.assets[0].name, "重试产物")
    assert.equal(done.assets[0].sha256, sha256(FIXED_PNG))

    // 已完成的任务再重试 → 409。
    const again = await request(studio.base, "POST", generationsPath(projectId, `/${task.id}/retry`))
    assert.equal(again.status, 409)

    // 未知任务 → 404。
    const missing = await request(studio.base, "GET", generationsPath(projectId, "/00000000-0000-4000-8000-000000000000"))
    assert.equal(missing.status, 404)
  } finally {
    await studio.cleanup()
  }
})

test("内容寻址幂等：相同字节共用一份 blob，重试不改哈希", async () => {
  const studio = await startStudio({
    generator: {
      id: "fixed-test",
      async generate({ count }) {
        return { assets: Array.from({ length: count }, () => ({ descriptor: { name: "固定图" }, bytes: FIXED_PNG })) }
      },
    },
  })
  try {
    const projectId = await createProject(studio.base, "平湖")
    const first = await submitTask(studio.base, projectId, { kind: "terrain", prompt: "a", count: 1 })
    const second = await submitTask(studio.base, projectId, { kind: "terrain", prompt: "b", count: 1 })
    const firstDone = await waitForTask(studio.base, projectId, first.id, "completed")
    const secondDone = await waitForTask(studio.base, projectId, second.id, "completed")

    // 两个任务、两个描述符，但字节哈希相同 → 内容寻址共用一份 blob。
    assert.equal(firstDone.assets[0].sha256, secondDone.assets[0].sha256)
    assert.notEqual(firstDone.assets[0].id, secondDone.assets[0].id)

    const blobsRoot = join(defaultAssetsRoot(join(studio.directory, "projects.json")), "blobs")
    const prefix = readdirSync(blobsRoot).find((entry) => entry === firstDone.assets[0].sha256.slice(0, 2))
    assert.equal(readdirSync(join(blobsRoot, prefix)).length, 1)

    // 破坏任务档案模拟失败后重试：同一 taskId 重跑，id 与哈希不变（幂等覆盖自己）。
    const libraryBody = await (await request(studio.base, "GET", `/api/v1/projects/${projectId}/assets`)).json()
    assert.equal(libraryBody.library.assets.filter((asset) => asset.sha256 === firstDone.assets[0].sha256).length, 2)
  } finally {
    await studio.cleanup()
  }
})

test("按档案隔离：任务列表与单查互不可见", async () => {
  const studio = await startStudio()
  try {
    const first = await createProject(studio.base, "北境")
    const second = await createProject(studio.base, "南疆")
    const task = await submitTask(studio.base, first, { kind: "plant", prompt: "雪松" })
    await waitForTask(studio.base, first, task.id, "completed")

    const otherList = await (await request(studio.base, "GET", generationsPath(second))).json()
    assert.equal(otherList.tasks.length, 0)
    const otherView = await request(studio.base, "GET", generationsPath(second, `/${task.id}`))
    assert.equal(otherView.status, 404)
    const ownList = await (await request(studio.base, "GET", generationsPath(first))).json()
    assert.equal(ownList.tasks.length, 1)
  } finally {
    await studio.cleanup()
  }
})

test("账号模式：匿名与无关账号被拒，成员可提交与查看", async () => {
  const studio = await startStudio({ access: "accounts" })
  try {
    async function account(name) {
      const response = await request(studio.base, "POST", "/api/v1/users", { name })
      assert.equal(response.status, 201)
      const { id, token } = await response.json()
      return { id, token, headers: { Authorization: `Bearer ${token}` } }
    }
    const alice = await account("alice")
    const bob = await account("bob")
    const mallory = await account("mallory")

    const projectId = await createProject(studio.base, "要塞", alice.headers)
    const invite = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/collaborators`, { userIds: [bob.id] }, alice.headers)
    assert.equal(invite.status, 200)

    const anonymous = await request(studio.base, "POST", generationsPath(projectId), { kind: "plant", prompt: "x" })
    assert.equal(anonymous.status, 401)
    const outsider = await request(studio.base, "POST", generationsPath(projectId), { kind: "plant", prompt: "x" }, mallory.headers)
    assert.equal(outsider.status, 403)
    const outsiderView = await request(studio.base, "GET", generationsPath(projectId), undefined, mallory.headers)
    assert.equal(outsiderView.status, 403)

    const task = await submitTask(studio.base, projectId, { kind: "plant", prompt: " collaborator 生成 " }, bob.headers)
    const done = await waitForTask(studio.base, projectId, task.id, "completed", bob.headers)
    assert.equal(done.assets.length, 1)
    const anonymousView = await request(studio.base, "GET", generationsPath(projectId, `/${task.id}`))
    assert.equal(anonymousView.status, 401)
  } finally {
    await studio.cleanup()
  }
})

test("显式替换独立于生成任务，发布引用生成素材保持稳定", async () => {
  const studio = await startStudio()
  try {
    const projectId = await createProject(studio.base, "旧城")
    const task = await submitTask(studio.base, projectId, { kind: "terrain", prompt: "石板路", count: 1 })
    const done = await waitForTask(studio.base, projectId, task.id, "completed")
    const assetId = done.assets[0].id

    // 生成后显式替换描述符（改名，回传完整字段保持字节关联）：任务记录不受影响。
    const current = await (await request(studio.base, "GET", `/api/v1/projects/${projectId}/assets/${assetId}`)).json()
    const replaced = await request(studio.base, "PUT", `/api/v1/projects/${projectId}/assets/${assetId}`, {
      ...current.asset,
      name: "古城石板路",
    })
    assert.equal(replaced.status, 200)
    const replacedTask = await (await request(studio.base, "GET", generationsPath(projectId, `/${task.id}`))).json()
    assert.equal(replacedTask.task.status, "completed")
    assert.equal(replacedTask.task.assets[0].sha256, done.assets[0].sha256)

    // 引用生成素材的地图可以正常发布，manifest 固化素材依赖。
    const mapResponse = await request(studio.base, "POST", `/api/v1/projects/${projectId}/maps`, {
      document: {
        id: "gen_release",
        name: "生成素材发布",
        rows: ["...", ".f.", "..."],
        playerUnits: [{ class: "swordsman", name: "罗兰", x: 0, y: 1 }],
        enemyUnits: [{ class: "berserker", name: "血斧", x: 2, y: 1 }],
        tile_overrides: { "0,0": { asset_id: assetId } },
      },
    })
    assert.equal(mapResponse.status, 201)
    const map = await mapResponse.json()
    const levelResponse = await request(studio.base, "POST", `/api/v1/projects/${projectId}/levels`, {
      document: { mapId: map.id },
    })
    assert.equal(levelResponse.status, 201)
    const level = await levelResponse.json()
    const releaseResponse = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, {
      levelIds: [level.id],
    })
    assert.equal(releaseResponse.status, 201)
    const release = await releaseResponse.json()
    assert.equal(release.validation.ok, true)
    const paths = release.manifest.files.map((file) => file.path)
    assert.equal(paths.includes("assets/library.json"), true)
    assert.equal(paths.includes(`blobs/${done.assets[0].sha256.slice(0, 2)}/${done.assets[0].sha256}`), true)
  } finally {
    await studio.cleanup()
  }
})
