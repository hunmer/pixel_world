import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { request as httpRequest } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createApp } from "./app.mjs"

// access.test.mjs — P5 事务存储、账号权限与版本管理契约测试：
//   ①本地模式零回归（无鉴权、行为与 P1–P4 一致）；
//   ②账号模式权限矩阵（作者/协作者/匿名 × 写入/预览/协作者管理/公开只读）；
//   ③单机档案迁移与认领（旧数组格式自动升级，null-owner 先到先得）；
//   ④发布中断恢复（清单落盘、目录未登记 → 重发补登记，不再死锁）；
//   ⑤campaign 幂等键纳入关卡信封修订（改关卡草稿而底图不变必须产生新版本）；
//   ⑥并发修订以草稿乐观锁保证（409 拒绝旧修订写入）。

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const rowsDocument = {
  id: "access_rows",
  name: "权限测试草稿",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
}

async function startStudio(options = {}) {
  const directory = options.directory ?? (await mkdtemp(join(tmpdir(), "game-archive-access-")))
  const server = createApp({
    database: join(directory, "projects.json"),
    ...(options.access ? { access: options.access } : {}),
  }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const cleanup = async () => {
    server.close()
    await rm(directory, { force: true, recursive: true })
  }
  return { base, directory, cleanup }
}

function request(base, method, path, body, token) {
  const headers = {}
  if (body !== undefined) headers["Content-Type"] = "application/json"
  if (token) headers.Authorization = `Bearer ${token}`
  return fetch(base + path, {
    method,
    headers: Object.keys(headers).length === 0 ? undefined : headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function createUser(base, name) {
  const response = await request(base, "POST", "/api/v1/users", { name })
  assert.equal(response.status, 201)
  const body = await response.json()
  assert.match(body.id, UUID_PATTERN)
  assert.equal(body.name, name)
  assert.equal(typeof body.token, "string")
  return body
}

async function createProject(base, token, name) {
  const response = await request(base, "POST", "/api/v1/projects", { name: name ?? "灰谷" }, token)
  assert.equal(response.status, 201)
  const { project } = await response.json()
  return project
}

async function createMap(base, token, projectId, document = rowsDocument) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/maps`, { document }, token)
  assert.equal(response.status, 201)
  return response.json()
}

async function createLevel(base, token, projectId, document) {
  const response = await request(base, "POST", `/api/v1/projects/${projectId}/levels`, { document }, token)
  assert.equal(response.status, 201)
  return response.json()
}

test("本地模式零回归：无鉴权、行为与 P1–P4 一致", async () => {
  const studio = await startStudio()
  try {
    // 本地作者身份；账号注册关闭。
    const session = await (await request(studio.base, "GET", "/api/v1/session")).json()
    assert.deepEqual(session, { mode: "local", user: { id: "local", name: "本地作者" } })
    const refused = await request(studio.base, "POST", "/api/v1/users", { name: "无名" })
    assert.equal(refused.status, 403)

    // 全链路无需 token：建档 → 草稿 → 发布 → 版本历史 → 切推荐。
    const project = await createProject(studio.base)
    assert.equal(project.ownerId, undefined)
    const map = await createMap(studio.base, null, project.id)
    const level = await createLevel(studio.base, null, project.id, { mapId: map.id })
    const published = await request(studio.base, "POST", `/api/v1/projects/${project.id}/campaign-releases`, {
      levelIds: [level.id],
    })
    assert.equal(published.status, 201)
    const history = await request(studio.base, "GET", `/api/v1/projects/${project.id}/releases`)
    assert.equal(history.status, 200)
    assert.deepEqual((await history.json()).releases.map((release) => release.version), ["1"])
    const switched = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/recommended`, { version: "1" })
    assert.equal(switched.status, 200)
  } finally {
    await studio.cleanup()
  }
})

test("账号模式权限矩阵：作者/协作者/匿名 × 写入/预览/协作者管理", async () => {
  const studio = await startStudio({ access: "accounts" })
  try {
    const alice = await createUser(studio.base, "爱丽丝")
    const bob = await createUser(studio.base, "鲍勃")
    const mallory = await createUser(studio.base, "马洛里")

    // 会话识别：匿名 null，token → 对应账号。
    assert.deepEqual(await (await request(studio.base, "GET", "/api/v1/session")).json(), {
      mode: "accounts",
      user: null,
    })
    const self = await (await request(studio.base, "GET", "/api/v1/session", undefined, alice.token)).json()
    assert.deepEqual(self, { mode: "accounts", user: { id: alice.id, name: "爱丽丝" } })

    // 坏名与建项目权限。
    assert.equal((await request(studio.base, "POST", "/api/v1/users", { name: "" })).status, 400)
    assert.equal((await request(studio.base, "POST", "/api/v1/projects", { name: "黑档" })).status, 401)

    const project = await createProject(studio.base, alice.token)
    assert.equal(project.ownerId, alice.id)
    assert.deepEqual(project.collaborators, [])

    // 写入：匿名 401；非成员 403；作者放行。
    assert.equal(
      (await request(studio.base, "POST", `/api/v1/projects/${project.id}/maps`, { document: rowsDocument })).status,
      401,
    )
    assert.equal(
      (
        await request(studio.base, "POST", `/api/v1/projects/${project.id}/maps`, { document: rowsDocument }, mallory.token)
      ).status,
      403,
    )
    const map = await createMap(studio.base, alice.token, project.id)

    // 草稿预览：匿名 401；非成员 403；协作者加入后放行。
    assert.equal((await request(studio.base, "GET", `/api/v1/projects/${project.id}/maps`)).status, 401)
    assert.equal(
      (await request(studio.base, "GET", `/api/v1/projects/${project.id}/maps`, undefined, mallory.token)).status,
      403,
    )

    // 协作者管理仅作者：协作者不能改协作者（先加入再验证）。
    const invited = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/collaborators`, {
      userIds: [bob.id],
    }, alice.token)
    assert.equal(invited.status, 200)
    assert.deepEqual((await invited.json()).collaborators, [bob.id])

    const storageUrl = `/api/v1/projects/${project.id}/storage`
    assert.equal((await request(studio.base, "GET", storageUrl)).status, 401)
    assert.equal((await request(studio.base, "GET", storageUrl, undefined, bob.token)).status, 403)
    const storage = await request(studio.base, "GET", storageUrl, undefined, alice.token)
    assert.equal(storage.status, 200)
    assert.equal(storage.headers.get("cache-control"), "no-store")
    assert.equal((await storage.json()).database, join(studio.directory, "projects.json"))

    const bobSees = await request(studio.base, "GET", `/api/v1/projects/${project.id}/maps`, undefined, bob.token)
    assert.equal(bobSees.status, 200)
    assert.equal((await bobSees.json()).maps.length, 1)

    const bobWrites = await request(
      studio.base,
      "PUT",
      `/api/v1/projects/${project.id}/maps/${map.id}`,
      { revision: map.revision, document: { ...rowsDocument, name: "协作者改稿" } },
      bob.token,
    )
    assert.equal(bobWrites.status, 200)
    assert.equal((await bobWrites.json()).revision, 2)

    // 协作者发布放行；非成员发布拒绝且不落任何文件。
    const level = await createLevel(studio.base, bob.token, project.id, { mapId: map.id })
    const releaseUrl = `/api/v1/projects/${project.id}/campaign-releases`
    const releaseBody = { levelIds: [level.id] }
    assert.equal((await request(studio.base, "POST", releaseUrl, releaseBody)).status, 401)
    assert.equal(
      (
        await request(studio.base, "POST", releaseUrl, releaseBody, bob.token)
      ).status,
      201,
    )
    assert.equal(
      (
        await request(studio.base, "POST", releaseUrl, releaseBody, mallory.token)
      ).status,
      403,
    )

    const escalate = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/collaborators`, {
      userIds: [mallory.id, alice.id],
    }, bob.token)
    assert.equal(escalate.status, 403)
    const selfCollab = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/collaborators`, {
      userIds: [alice.id],
    }, alice.token)
    assert.equal(selfCollab.status, 400)
    const ghost = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/collaborators`, {
      userIds: ["0f0e0d0c-0b0a-4f0e-8d0c-0b0a0f0e0d0c"],
    }, alice.token)
    assert.equal(ghost.status, 400)
    assert.deepEqual((await ghost.json()).path, "userIds[0]")

    // 公开只读：匿名可取目录、manifest、版本历史与 blob；写入类仍拒绝。
    assert.equal((await request(studio.base, "GET", "/api/v1/catalog")).status, 200)
    const history = await request(studio.base, "GET", `/api/v1/projects/${project.id}/releases`)
    assert.equal(history.status, 200)
    assert.deepEqual((await history.json()).releases.map((release) => release.version), ["1"])
    const manifest = await request(studio.base, "GET", `/api/v1/catalog/${project.id}/releases/1/manifest`)
    assert.equal(manifest.status, 200)
    const archive = await request(studio.base, "GET", `/api/v1/catalog/${project.id}/releases/1/package.zip`)
    assert.equal(archive.status, 200)
    assert.equal((await request(studio.base, "PUT", `/api/v1/projects/${project.id}/recommended`, { version: "1" })).status, 401)
    assert.equal(
      (
        await request(studio.base, "PUT", `/api/v1/projects/${project.id}/recommended`, { version: "1" }, mallory.token)
      ).status,
      403,
    )
  } finally {
    await studio.cleanup()
  }
})

test("推荐版本指针切换：作者/协作者可切，旧版本字节与清单不变", async () => {
  const studio = await startStudio({ access: "accounts" })
  try {
    const alice = await createUser(studio.base, "指针作者")
    const project = await createProject(studio.base, alice.token)
    const map = await createMap(studio.base, alice.token, project.id)
    const level = await createLevel(studio.base, alice.token, project.id, { mapId: map.id })
    const first = await request(studio.base, "POST", `/api/v1/projects/${project.id}/campaign-releases`, {
      levelIds: [level.id],
    }, alice.token)
    assert.equal(first.status, 201)
    const firstManifest = await (await request(studio.base, "GET", `/api/v1/catalog/${project.id}/releases/1/manifest`)).text()

    const second = await request(
      studio.base,
      "PUT",
      `/api/v1/projects/${project.id}/maps/${map.id}`,
      { revision: map.revision, document: { ...rowsDocument, name: "第二版" } },
      alice.token,
    )
    assert.equal(second.status, 200)
    const secondRelease = await request(studio.base, "POST", `/api/v1/projects/${project.id}/campaign-releases`, {
      levelIds: [level.id],
    }, alice.token)
    assert.equal(secondRelease.status, 201)
    assert.equal((await secondRelease.json()).version, "2")

    // 未知版本 404；坏格式 400。
    assert.equal(
      (await request(studio.base, "PUT", `/api/v1/projects/${project.id}/recommended`, { version: "9" }, alice.token)).status,
      404,
    )
    assert.equal(
      (await request(studio.base, "PUT", `/api/v1/projects/${project.id}/recommended`, { version: "01" }, alice.token)).status,
      400,
    )

    // 回滚指针到 1：目录推荐变化，旧 manifest 字节不变，下载照常。
    const rollback = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/recommended`, {
      version: "1",
    }, alice.token)
    assert.equal(rollback.status, 200)
    assert.deepEqual(await rollback.json(), { projectId: project.id, recommendedVersion: "1", previous: "2" })
    const catalog = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
    assert.equal(catalog.projects[0].recommendedVersion, "1")
    const manifestAgain = await (
      await request(studio.base, "GET", `/api/v1/catalog/${project.id}/releases/1/manifest`)
    ).text()
    assert.equal(manifestAgain, firstManifest)
    assert.equal((await request(studio.base, "GET", `/api/v1/catalog/${project.id}/releases/2/package.zip`)).status, 200)
  } finally {
    await studio.cleanup()
  }
})

test("单机档案迁移：旧数组格式自动升级，null 档案先到先得认领", async () => {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-migrate-"))
  const legacyId = "1f2e3d4c-5b6a-4c9d-8e7f-0a1b2c3d4e5f"
  await writeFile(
    join(directory, "projects.json"),
    JSON.stringify([{ id: legacyId, name: "旧档案", description: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }], null, 2) + "\n",
  )
  const studio = await startStudio({ directory, access: "accounts" })
  try {
    // 迁移后 API 形状不变：旧档案可见、owner 缺失（null）。
    const projects = await (await request(studio.base, "GET", "/api/v1/projects")).json()
    assert.equal(projects.projects.length, 1)
    assert.equal(projects.projects[0].id, legacyId)

    // 匿名 401；先到先得；已认领 409；作者随后可管理协作者。
    assert.equal((await request(studio.base, "POST", `/api/v1/projects/${legacyId}/claim`)).status, 401)
    const bob = await createUser(studio.base, "认领者乙")
    const alice = await createUser(studio.base, "认领者甲")
    const claimed = await request(studio.base, "POST", `/api/v1/projects/${legacyId}/claim`, undefined, alice.token)
    assert.equal(claimed.status, 200)
    assert.equal((await claimed.json()).project.ownerId, alice.id)
    const contested = await request(studio.base, "POST", `/api/v1/projects/${legacyId}/claim`, undefined, bob.token)
    assert.equal(contested.status, 409)

    // 认领后旧档案对作者可写、对他人不可见草稿。
    const map = await createMap(studio.base, alice.token, legacyId)
    assert.equal(map.revision, 1)
    assert.equal(
      (await request(studio.base, "GET", `/api/v1/projects/${legacyId}/maps`, undefined, bob.token)).status,
      403,
    )

    // 本地模式打开同一旧档案：无需认领即可写（迁移与模式正交）。
    const localServer = createApp({ database: join(directory, "projects.json") }).listen(0, "127.0.0.1")
    try {
      await once(localServer, "listening")
      const localBase = `http://127.0.0.1:${localServer.address().port}`
      const localMaps = await request(localBase, "GET", `/api/v1/projects/${legacyId}/maps`)
      assert.equal(localMaps.status, 200)
      assert.equal((await localMaps.json()).maps.length, 1)
    } finally {
      localServer.close()
    }
  } finally {
    await studio.cleanup()
  }
})

test("发布中断恢复：清单已落盘、目录未登记时重发补登记而非死锁", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base)
    const map = await createMap(studio.base, null, project.id)
    const level = await createLevel(studio.base, null, project.id, { mapId: map.id })
    const releaseUrl = `/api/v1/projects/${project.id}/campaign-releases`
    const releaseBody = { levelIds: [level.id] }
    const published = await request(studio.base, "POST", releaseUrl, releaseBody)
    assert.equal(published.status, 201)
    const { release } = await published.json()
    const manifestOnDisk = JSON.parse(
      await readFile(join(studio.directory, "releases", project.id, "releases", "1", "manifest.json"), "utf8"),
    )

    // 模拟中断：删目录登记（等价于「清单写完、catalog 未写」的可见状态）。
    const catalogFile = join(studio.directory, "releases", project.id, "catalog.json")
    const savedCatalog = JSON.parse(await readFile(catalogFile, "utf8"))
    await rm(catalogFile, { force: true })

    const replay = await request(studio.base, "POST", releaseUrl, releaseBody)
    assert.equal(replay.status, 201)
    const replayBody = await replay.json()
    assert.equal(replayBody.version, "1")
    // 恢复保留原发布时间，而不是本次请求时间。
    assert.equal(replayBody.release.createdAt, release.createdAt)
    const recovered = JSON.parse(await readFile(catalogFile, "utf8"))
    assert.deepEqual(recovered.releases["1"], savedCatalog.releases["1"])
    assert.equal(recovered.nextVersion, 2)

    // 恢复后版本序列继续：下一发布取 v2，不覆盖 v1。
    await request(studio.base, "PUT", `/api/v1/projects/${project.id}/maps/${map.id}`, {
      revision: map.revision,
      document: { ...rowsDocument, name: "恢复后二版" },
    })
    const second = await request(studio.base, "POST", releaseUrl, releaseBody)
    assert.equal((await second.json()).version, "2")

    // 磁盘清单未被恢复流程改写。
    const manifestAfter = JSON.parse(
      await readFile(join(studio.directory, "releases", project.id, "releases", "1", "manifest.json"), "utf8"),
    )
    assert.deepEqual(manifestAfter, manifestOnDisk)
  } finally {
    await studio.cleanup()
  }
})

test("campaign 幂等键：改关卡草稿而底图不变必须产生新版本", async () => {
  const studio = await startStudio()
  try {
    const project = await createProject(studio.base)
    const map = await createMap(studio.base, null, project.id)
    const level = await createLevel(studio.base, null, project.id, { mapId: map.id, name: "第一关" })

    const first = await request(studio.base, "POST", `/api/v1/projects/${project.id}/campaign-releases`, {
      levelIds: [level.id],
    })
    assert.equal(first.status, 201)
    const firstBody = await first.json()
    assert.equal(firstBody.version, "1")
    assert.equal(firstBody.release.levels[0].levelRevision, 1)
    assert.equal(firstBody.manifest.record.levels[0].levelRevision, 1)
    assert.equal(firstBody.manifest.levels[0].levelRevision, 1)
    assert.match(firstBody.manifest.levelsKey, /^.*@lvl1@/)

    // 只改关卡草稿（信封修订 +1），底图修订不变：必须发新版本，不能误命中 v1。
    const edited = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/levels/${level.id}`, {
      revision: level.revision,
      document: { mapId: map.id, name: "第一关·改" },
    })
    assert.equal(edited.status, 200)
    assert.equal((await edited.json()).revision, 2)

    const second = await request(studio.base, "POST", `/api/v1/projects/${project.id}/campaign-releases`, {
      levelIds: [level.id],
    })
    assert.equal(second.status, 201)
    const secondBody = await second.json()
    assert.equal(secondBody.version, "2")
    assert.equal(secondBody.release.levels[0].levelRevision, 2)

    // 草稿未再变：重发幂等回 v2。
    const replay = await request(studio.base, "POST", `/api/v1/projects/${project.id}/campaign-releases`, {
      levelIds: [level.id],
    })
    assert.equal(replay.status, 200)
    assert.equal((await replay.json()).version, "2")

    // 版本历史完整：1、2 都在且可下载。
    const history = await request(studio.base, "GET", `/api/v1/projects/${project.id}/releases`)
    const releases = (await history.json()).releases
    assert.deepEqual(
      releases.map((entry) => entry.version),
      ["1", "2"],
    )
    assert.deepEqual(
      releases.map((entry) => entry.levels[0].levelRevision),
      [1, 2],
    )
    assert.equal((await request(studio.base, "GET", `/api/v1/catalog/${project.id}/releases/1/manifest`)).status, 200)
    assert.equal((await request(studio.base, "GET", `/api/v1/catalog/${project.id}/releases/2/manifest`)).status, 200)
  } finally {
    await studio.cleanup()
  }
})

test("并发修订：草稿乐观锁拒绝旧修订写入（作者/协作者同竞）", async () => {
  const studio = await startStudio({ access: "accounts" })
  try {
    const alice = await createUser(studio.base, "并发作者")
    const bob = await createUser(studio.base, "并发协作者")
    const project = await createProject(studio.base, alice.token)
    await request(studio.base, "PUT", `/api/v1/projects/${project.id}/collaborators`, { userIds: [bob.id] }, alice.token)
    const map = await createMap(studio.base, alice.token, project.id)

    // 两人各持 revision 1 同时改稿：后提交者 409，需刷新重试。
    const aliceWrite = await request(
      studio.base,
      "PUT",
      `/api/v1/projects/${project.id}/maps/${map.id}`,
      { revision: map.revision, document: { ...rowsDocument, name: "爱丽丝版" } },
      alice.token,
    )
    assert.equal(aliceWrite.status, 200)
    const bobWrite = await request(
      studio.base,
      "PUT",
      `/api/v1/projects/${project.id}/maps/${map.id}`,
      { revision: map.revision, document: { ...rowsDocument, name: "鲍勃版" } },
      bob.token,
    )
    assert.equal(bobWrite.status, 409)
    assert.deepEqual(await bobWrite.json(), { error: "草稿已被更新，请刷新后重试。", revision: 2 })

    // 关卡草稿同一把锁。
    const level = await createLevel(studio.base, bob.token, project.id, { mapId: map.id, name: "锁测试" })
    const staleLevel = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/levels/${level.id}`, {
      revision: level.revision,
      document: { mapId: map.id, name: "鲍勃改" },
    }, bob.token)
    assert.equal(staleLevel.status, 200)
    const conflictingLevel = await request(studio.base, "PUT", `/api/v1/projects/${project.id}/levels/${level.id}`, {
      revision: level.revision,
      document: { mapId: map.id, name: "爱丽丝改" },
    }, alice.token)
    assert.equal(conflictingLevel.status, 409)
  } finally {
    await studio.cleanup()
  }
})

// 原生 http 客户端：路径不做 URL 归一化（穿越段直达路由层）。
function rawRequest(base, path, method = "GET") {
  return new Promise((resolve) => {
    const target = new URL(base)
    const clientRequest = httpRequest({ hostname: target.hostname, port: target.port, path, method }, (response) => {
      response.resume()
      response.on("close", () => resolve({ status: response.statusCode }))
    })
    clientRequest.on("error", () => resolve({ transport: "rejected" }))
    clientRequest.end()
  })
}
