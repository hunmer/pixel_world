import assert from "node:assert/strict"
import { createHash, generateKeyPairSync, verify as verifyWithKey } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { createApp } from "./app.mjs"
import { contentCatalogPath, contentManifestPath } from "./content_publish_core.mjs"

async function startStudio(options = {}) {
  const directory = options.directory ?? (await mkdtemp(join(tmpdir(), "game-archive-content-")))
  const server = createApp({ database: join(directory, "projects.json") }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  // 失败用例也走 t.after 清理；closeAllConnections 确保残留的 keep-alive 连接
  // 不把测试进程挂住（普通 close 只等连接自然结束）。
  const stop = () =>
    new Promise((resolve, reject) =>
      server.close((error) => {
        server.closeAllConnections?.()
        if (error) reject(error)
        else resolve()
      }),
    )
  const cleanup = async () => {
    await stop()
    await rm(directory, { force: true, recursive: true })
  }
  // 发布根与 database 同级（app.mjs defaultReleasesRoot 约定），磁盘断言用。
  return { base, directory, releasesRoot: join(directory, "releases"), stop, cleanup }
}

function request(base, method, path, body) {
  return fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function createProject(base, name) {
  const response = await request(base, "POST", "/api/v1/projects", { name: name ?? "灰谷", description: "内容发布 API 测试" })
  assert.equal(response.status, 201)
  const { project } = await response.json()
  return project.id
}

function contentBase(gameId, projectId) {
  return `/api/v1/content/${gameId}/${projectId}`
}

function declare(base, projectId, gameId, body) {
  return request(base, "POST", `${contentBase(gameId, projectId)}/publish`, body)
}

function putBlob(base, projectId, gameId, sha256, bytes) {
  return fetch(`${base}${contentBase(gameId, projectId)}/blobs/${sha256}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  })
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex")

const itemsBytes = new TextEncoder().encode(JSON.stringify({ items: [{ id: "01", name: "药草" }] }))
const itemsSha = sha256(itemsBytes)
const forestBytes = new TextEncoder().encode(JSON.stringify({ terrain: "forest", width: 12, height: 10 }))
const forestSha = sha256(forestBytes)

function standardDeclare() {
  return {
    entry: "items.json",
    capabilities: ["content.v1"],
    files: [
      { path: "items.json", sha256: itemsSha, size: itemsBytes.length, mediaType: "application/json" },
      { path: "maps/forest.json", sha256: forestSha, size: forestBytes.length, mediaType: "application/json", group: "map2" },
    ],
    note: "初版内容",
  }
}

async function publishStandard(base, projectId, gameId = "battle-chess") {
  for (const [sha, bytes] of [
    [itemsSha, itemsBytes],
    [forestSha, forestBytes],
  ]) {
    const response = await putBlob(base, projectId, gameId, sha, bytes)
    assert.equal(response.status, 200)
  }
  const response = await declare(base, projectId, gameId, standardDeclare())
  assert.equal(response.status, 201)
  return response.json()
}

test("通用内容发布全链路：缺字节 409 引导、幂等重发、签名清单与字节回读", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base)

  // 空目录：公钥随目录下发，项目列表为空。
  const emptyCatalog = await request(studio.base, "GET", "/api/v1/content/battle-chess/catalog")
  assert.equal(emptyCatalog.status, 200)
  const emptyBody = await emptyCatalog.json()
  assert.equal(emptyBody.schemaVersion, 2)
  assert.equal(emptyBody.gameId, "battle-chess")
  assert.match(emptyBody.publicKeyPem, /BEGIN PUBLIC KEY/)
  assert.match(emptyBody.serverId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(emptyBody.projects, [])

  // 首次声明：字节未上传 → 409 + 缺失清单，不落任何发布文件。
  const missing = await declare(studio.base, projectId, "battle-chess", standardDeclare())
  assert.equal(missing.status, 409)
  const missingBody = await missing.json()
  assert.equal(missingBody.error.code, "missing_blobs")
  assert.deepEqual(missingBody.error.missing, [itemsSha, forestSha])

  // 错误字节 → 400；正确字节 → 200；重复上传幂等。
  const wrongBytes = new TextEncoder().encode("不是声明的内容")
  const wrongPut = await putBlob(studio.base, projectId, "battle-chess", itemsSha, wrongBytes)
  assert.equal(wrongPut.status, 400)
  for (let round = 0; round < 2; round += 1) {
    const put = await putBlob(studio.base, projectId, "battle-chess", round === 0 ? itemsSha : forestSha, round === 0 ? itemsBytes : forestBytes)
    assert.equal(put.status, 200)
    const body = await put.json()
    assert.equal(body.ok, true)
    assert.equal(body.sha256, round === 0 ? itemsSha : forestSha)
    assert.equal(body.size, (round === 0 ? itemsBytes : forestBytes).length)
  }

  // 提交：201 新建，清单按路径排序、缺省组补 startup。
  const published = await declare(studio.base, projectId, "battle-chess", standardDeclare())
  assert.equal(published.status, 201)
  const publishedBody = await published.json()
  assert.equal(publishedBody.ok, true)
  assert.equal(publishedBody.created, true)
  assert.equal(publishedBody.recovered, false)
  assert.equal(publishedBody.version, "1")
  assert.deepEqual(publishedBody.manifest.files, [
    { path: "items.json", sha256: itemsSha, size: itemsBytes.length, mediaType: "application/json", group: "startup" },
    { path: "maps/forest.json", sha256: forestSha, size: forestBytes.length, mediaType: "application/json", group: "map2" },
  ])

  // 目录：项目、名称、推荐版本、公钥。
  const catalog = await request(studio.base, "GET", "/api/v1/content/battle-chess/catalog")
  const catalogBody = await catalog.json()
  assert.equal(catalogBody.serverId, emptyBody.serverId)
  assert.equal(catalogBody.publicKeyPem, emptyBody.publicKeyPem)
  assert.deepEqual(catalogBody.projects, [{ id: projectId, name: "灰谷", recommendedVersion: "1" }])

  // 签名清单：payload 解码即存盘字节，签名可用目录公钥验证。
  const manifestResponse = await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/1/manifest`)
  assert.equal(manifestResponse.status, 200)
  assert.match(manifestResponse.headers.get("cache-control") ?? "", /immutable/)
  const { payload, signature } = await manifestResponse.json()
  const payloadBytes = Buffer.from(payload, "base64")
  const signatureBytes = Buffer.from(signature, "base64")
  const diskManifest = await readFile(contentManifestPath(studio.releasesRoot, projectId, "battle-chess", "1"))
  assert.ok(payloadBytes.equals(diskManifest))
  assert.ok(verifyWithKey("sha256", payloadBytes, catalogBody.publicKeyPem, signatureBytes))
  const decoded = JSON.parse(payloadBytes.toString("utf8"))
  assert.deepEqual(decoded, publishedBody.manifest)
  assert.equal(decoded.schemaVersion, 2)
  assert.equal(decoded.gameId, "battle-chess")
  assert.equal(decoded.entry, "items.json")
  assert.deepEqual(decoded.capabilities, ["content.v1"])

  // 字节回读：媒体类型、ETag、缓存头与字节同源。
  const blobResponse = await fetch(`${studio.base}${contentBase("battle-chess", projectId)}/1/blobs/${forestSha}`)
  assert.equal(blobResponse.status, 200)
  assert.equal(blobResponse.headers.get("content-type"), "application/json")
  assert.equal(blobResponse.headers.get("etag"), `"${forestSha}"`)
  assert.match(blobResponse.headers.get("cache-control") ?? "", /immutable/)
  assert.ok(Buffer.from(await blobResponse.arrayBuffer()).equals(forestBytes))

  // 同内容重发：200 幂等回既有版本，不写新文件。
  const again = await declare(studio.base, projectId, "battle-chess", standardDeclare())
  assert.equal(again.status, 200)
  const againBody = await again.json()
  assert.equal(againBody.created, false)
  assert.equal(againBody.recovered, false)
  assert.equal(againBody.version, "1")
})

test("签名密钥管理：私钥不进 API、重启身份与公钥稳定、篡改与错钥验签失败", async (t) => {
  const studio = await startStudio()
  const projectId = await createProject(studio.base)
  await publishStandard(studio.base, projectId)

  const catalogResponse = await request(studio.base, "GET", "/api/v1/content/battle-chess/catalog")
  const catalogBody = await catalogResponse.json()
  const manifestResponse = await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/1/manifest`)
  const manifestText = await manifestResponse.text()
  const catalogText = JSON.stringify(catalogBody)
  assert.ok(!catalogText.includes("PRIVATE KEY") && !manifestText.includes("PRIVATE KEY"))

  // 私钥落盘且仅 0600；公钥随目录可读。
  const privateKeyStat = await stat(join(studio.releasesRoot, "keys", "content_signing_key.pem"))
  assert.equal(privateKeyStat.mode & 0o777, 0o600)

  const { payload, signature } = JSON.parse(manifestText)
  const payloadBytes = Buffer.from(payload, "base64")
  const signatureBytes = Buffer.from(signature, "base64")

  // 篡改载荷或换公钥 → 验签失败（客户端侧防线有效）。
  const tampered = Buffer.concat([payloadBytes, Buffer.from(" ")])
  assert.equal(verifyWithKey("sha256", tampered, catalogBody.publicKeyPem, signatureBytes), false)
  const wrongKey = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  })
  assert.equal(verifyWithKey("sha256", payloadBytes, wrongKey.publicKey, signatureBytes), false)

  // 重启（同目录新实例）：服务器身份、公钥与既有签名全部保持。
  await studio.stop()
  const relaunched = await startStudio({ directory: studio.directory })
  t.after(relaunched.cleanup)
  const relaunchedCatalog = await request(relaunched.base, "GET", "/api/v1/content/battle-chess/catalog")
  const relaunchedBody = await relaunchedCatalog.json()
  assert.equal(relaunchedBody.serverId, catalogBody.serverId)
  assert.equal(relaunchedBody.publicKeyPem, catalogBody.publicKeyPem)
  const relaunchedManifest = await request(relaunched.base, "GET", `${contentBase("battle-chess", projectId)}/1/manifest`)
  const relaunchedSigned = await relaunchedManifest.json()
  assert.equal(
    verifyWithKey(
      "sha256",
      Buffer.from(relaunchedSigned.payload, "base64"),
      relaunchedBody.publicKeyPem,
      Buffer.from(relaunchedSigned.signature, "base64"),
    ),
    true,
  )
  assert.equal(relaunchedSigned.signature, signature)
})

test("隔离与越权：未知游戏/项目/版本 404、跨项目与跨版本字节不可读、沙箱写 403", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base, "甲")
  const otherProjectId = await createProject(studio.base, "乙")
  await publishStandard(studio.base, projectId)

  // 第二版内容（换一个文件）→ 版本演进。
  const caveBytes = new TextEncoder().encode(JSON.stringify({ terrain: "cave" }))
  const caveSha = sha256(caveBytes)
  const put = await putBlob(studio.base, projectId, "battle-chess", caveSha, caveBytes)
  assert.equal(put.status, 200)
  const v2 = await declare(studio.base, projectId, "battle-chess", {
    entry: "maps/cave.json",
    capabilities: ["content.v1"],
    files: [{ path: "maps/cave.json", sha256: caveSha, size: caveBytes.length, mediaType: "application/json", group: "startup" }],
  })
  assert.equal(v2.status, 201)
  assert.equal((await v2.json()).version, "2")

  // 非法 gameId（大写/非法字符）→ 404；合法但无数据 → 空目录 200。
  assert.equal((await request(studio.base, "GET", "/api/v1/content/Battle-Chess/catalog")).status, 404)
  const absent = await request(studio.base, "GET", "/api/v1/content/other-game/catalog")
  assert.equal(absent.status, 200)
  assert.deepEqual((await absent.json()).projects, [])

  // 未知项目 / 未知版本 / 非法版本号 → 404。
  assert.equal((await request(studio.base, "GET", "/api/v1/content/battle-chess/00000000-0000-4000-8000-000000000000/1/manifest")).status, 404)
  assert.equal((await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/99/manifest`)).status, 404)
  assert.equal((await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/abc/manifest`)).status, 404)
  assert.equal((await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/0/manifest`)).status, 404)

  // 跨项目：乙项目路径下读甲项目的字节 → 404（清单登记按项目隔离）。
  assert.equal(
    (await request(studio.base, "GET", `${contentBase("battle-chess", otherProjectId)}/1/blobs/${itemsSha}`)).status,
    404,
  )
  // 跨游戏：同一项目其他游戏 → 404。
  assert.equal((await request(studio.base, "GET", `${contentBase("other-game", projectId)}/1/blobs/${itemsSha}`)).status, 404)
  // 跨版本：v1 字节在 v2 路径不可读（哈希不在 v2 清单）。
  assert.equal((await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/2/blobs/${itemsSha}`)).status, 404)
  // 非法哈希 → 404。
  assert.equal((await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/1/blobs/not-a-sha`)).status, 404)

  // 上传侧：非法哈希 400、哈希不匹配 400、未知项目 404。
  assert.equal((await putBlob(studio.base, projectId, "battle-chess", "XYZ", itemsBytes)).status, 400)
  assert.equal((await putBlob(studio.base, projectId, "battle-chess", sha256(forestBytes), itemsBytes)).status, 400)
  assert.equal((await putBlob(studio.base, "00000000-0000-4000-8000-000000000000", "battle-chess", sha256(forestBytes), forestBytes)).status, 404)

  // 沙箱写（Origin: null 的简单请求）→ 403，读端点不受影响。
  const sandboxed = await fetch(`${studio.base}${contentBase("battle-chess", projectId)}/publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "null" },
    body: JSON.stringify(standardDeclare()),
  })
  assert.equal(sandboxed.status, 403)

  // 声明校验：穿越路径、入口不在表内、非法 minSdkVersion、重复能力、超长备注。
  const invalid = await declare(studio.base, projectId, "battle-chess", {
    entry: "items.json",
    capabilities: ["content.v1"],
    files: [{ path: "a/../items.json", sha256: itemsSha, size: itemsBytes.length, mediaType: "application/json" }],
  })
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error.code, "invalid_files")
  const lazy = standardDeclare()
  lazy.files = lazy.files.map(file => ({ ...file, group: "optional" }))
  const lazyEntry = await declare(studio.base, projectId, "battle-chess", lazy)
  assert.equal(lazyEntry.status, 400)
  assert.equal((await lazyEntry.json()).error.code, "invalid_entry_group")
  assert.equal(
    (await declare(studio.base, projectId, "battle-chess", { entry: "missing.json", capabilities: ["content.v1"], files: standardDeclare().files })).status,
    400,
  )
  assert.equal(
    (await declare(studio.base, projectId, "battle-chess", { ...standardDeclare(), minSdkVersion: "1" })).status,
    400,
  )
  assert.equal(
    (await declare(studio.base, projectId, "battle-chess", { ...standardDeclare(), capabilities: ["content.v1", "content.v1"] })).status,
    400,
  )
  assert.equal(
    (await declare(studio.base, projectId, "battle-chess", { ...standardDeclare(), note: "x".repeat(281) })).status,
    400,
  )
})

test("版本不可变与中断恢复：同内容不改版、旧版字节不被覆盖、槽位冲突报错", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base)
  const first = await publishStandard(studio.base, projectId)

  // 新内容 → 版本 2；v1 存盘清单字节保持不变（不可变）。
  const v1Disk = await readFile(contentManifestPath(studio.releasesRoot, projectId, "battle-chess", "1"))
  const caveBytes = new TextEncoder().encode(JSON.stringify({ terrain: "cave" }))
  const caveSha = sha256(caveBytes)
  assert.equal((await putBlob(studio.base, projectId, "battle-chess", caveSha, caveBytes)).status, 200)
  const second = await declare(studio.base, projectId, "battle-chess", {
    entry: "maps/cave.json",
    capabilities: ["content.v1"],
    files: [{ path: "maps/cave.json", sha256: caveSha, size: caveBytes.length, mediaType: "application/json" }],
  })
  assert.equal(second.status, 201)
  assert.equal((await second.json()).version, "2")
  const v1DiskAfter = await readFile(contentManifestPath(studio.releasesRoot, projectId, "battle-chess", "1"))
  assert.ok(v1Disk.equals(v1DiskAfter))

  // 推荐指针随新版本；旧版内容重发仍幂等回 v1。
  const catalogBody = await (await request(studio.base, "GET", "/api/v1/content/battle-chess/catalog")).json()
  assert.equal(catalogBody.projects[0].recommendedVersion, "2")
  const replayFirst = await declare(studio.base, projectId, "battle-chess", standardDeclare())
  assert.equal(replayFirst.status, 200)
  assert.equal((await replayFirst.json()).version, first.version)

  // 中断恢复：清单已落盘但目录登记缺失（写序 manifest → catalog 之间的崩溃窗）。
  const catalogPath = contentCatalogPath(studio.releasesRoot, projectId, "battle-chess")
  const catalog = JSON.parse(await readFile(catalogPath, "utf8"))
  delete catalog.releases["2"]
  catalog.nextVersion = 2
  catalog.recommendedVersion = "1"
  await writeFile(catalogPath, JSON.stringify(catalog, null, "\t") + "\n")
  const recovered = await declare(studio.base, projectId, "battle-chess", {
    entry: "maps/cave.json",
    capabilities: ["content.v1"],
    files: [{ path: "maps/cave.json", sha256: caveSha, size: caveBytes.length, mediaType: "application/json" }],
  })
  assert.equal(recovered.status, 201)
  const recoveredBody = await recovered.json()
  assert.equal(recoveredBody.recovered, true)
  assert.equal(recoveredBody.version, "2")
  const recoveredCatalog = JSON.parse(await readFile(catalogPath, "utf8"))
  assert.equal(recoveredCatalog.releases["2"].kind, "content")
  assert.equal(recoveredCatalog.nextVersion, 3)

  // 槽位冲突：目录登记丢失后发布不同内容到被占槽位 → 报错且不覆盖既有清单。
  delete catalog.releases["1"]
  catalog.nextVersion = 1
  await writeFile(catalogPath, JSON.stringify(catalog, null, "\t") + "\n")
  const conflict = await declare(studio.base, projectId, "battle-chess", {
    entry: "maps/cave.json",
    capabilities: ["content.v1"],
    files: [{ path: "maps/cave.json", sha256: caveSha, size: caveBytes.length, mediaType: "application/json" }],
  })
  assert.equal(conflict.status, 500)
  const preservedManifest = await readFile(contentManifestPath(studio.releasesRoot, projectId, "battle-chess", "1"))
  assert.ok(preservedManifest.equals(v1Disk))
})

test("旧发布兼容：内容发布与战役发布同库共存、互不可见", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base, "共存")

  // 战役侧（v1 协议）：地图 → 关卡 → 战役发布。
  const rowsDocument = {
    id: "content_compat_rows",
    name: "共存草稿",
    rows: ["...", ".f.", "..."],
    playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
    enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
  }
  const map = await (
    await request(studio.base, "POST", `/api/v1/projects/${projectId}/maps`, { document: rowsDocument })
  ).json()
  const level = await (
    await request(studio.base, "POST", `/api/v1/projects/${projectId}/levels`, { document: { mapId: map.id } })
  ).json()
  const campaignPublish = await request(studio.base, "POST", `/api/v1/projects/${projectId}/campaign-releases`, { levelIds: [level.id] })
  assert.equal(campaignPublish.status, 201)
  const campaign = await campaignPublish.json()
  assert.equal(campaign.version, "1")
  assert.equal(campaign.manifest.schemaVersion, 1)

  // 内容侧（v2 协议）：同项目同库发布 battle-chess 内容。
  const content = await publishStandard(studio.base, projectId)
  assert.equal(content.version, "1")
  assert.equal(content.manifest.schemaVersion, 2)

  // 两套目录互不可见：战役目录不含内容清单，内容目录不含战役登记。
  const campaignCatalog = await (await request(studio.base, "GET", "/api/v1/catalog")).json()
  const campaignEntry = campaignCatalog.projects.find((entry) => entry.id === projectId)
  assert.equal(campaignEntry.recommendedVersion, "1")
  const contentCatalog = await (await request(studio.base, "GET", "/api/v1/content/battle-chess/catalog")).json()
  assert.equal(contentCatalog.projects.length, 1)
  assert.equal(contentCatalog.projects[0].recommendedVersion, "1")

  // 各自的清单端点按协议返回（v1 原样、v2 带 base64 签名载荷）。
  const campaignManifest = await request(studio.base, "GET", `/api/v1/catalog/${projectId}/releases/1/manifest`)
  assert.equal(campaignManifest.status, 200)
  assert.equal((await campaignManifest.json()).schemaVersion, 1)
  const contentManifest = await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/1/manifest`)
  assert.equal(contentManifest.status, 200)
  const signed = await contentManifest.json()
  assert.equal(typeof signed.payload, "string")
  assert.equal(typeof signed.signature, "string")

  // 战役字节（/api/v1/blobs）与内容字节（版本路径）各自可读。
  const campaignFile = campaign.manifest.files.find((entry) => entry.path === "campaign/campaign.json")
  const campaignBlob = await request(studio.base, "GET", `/api/v1/blobs/${campaignFile.sha256}`)
  assert.equal(campaignBlob.status, 200)
  const contentBlob = await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/1/blobs/${itemsSha}`)
  assert.equal(contentBlob.status, 200)
  assert.ok(Buffer.from(await contentBlob.arrayBuffer()).equals(itemsBytes))
})

test("推荐指针切换（P7 回退）：切回历史版本、目录反映、清单不动、旧内容重发不顶指针", async (t) => {
  const studio = await startStudio()
  t.after(studio.cleanup)
  const projectId = await createProject(studio.base, "回退")
  await publishStandard(studio.base, projectId)
  const caveBytes = new TextEncoder().encode(JSON.stringify({ terrain: "cave" }))
  const caveSha = sha256(caveBytes)
  await putBlob(studio.base, projectId, "battle-chess", caveSha, caveBytes)
  const caveDeclare = {
    entry: "maps/cave.json",
    capabilities: ["content.v1"],
    files: [{ path: "maps/cave.json", sha256: caveSha, size: caveBytes.length, mediaType: "application/json" }],
  }
  const second = await declare(studio.base, projectId, "battle-chess", caveDeclare)
  assert.equal((await second.json()).version, "2")

  // v2 上线后回退到 v1：PUT recommended → 200，公共目录推荐指针回到 1。
  const switched = await request(studio.base, "PUT", `${contentBase("battle-chess", projectId)}/recommended`, { version: "1" })
  assert.equal(switched.status, 200)
  assert.equal((await switched.json()).recommendedVersion, "1")
  const catalog = await (await request(studio.base, "GET", "/api/v1/content/battle-chess/catalog")).json()
  assert.equal(catalog.projects.find((entry) => entry.id === projectId).recommendedVersion, "1")

  // 不可变历史仍可读：v2 清单与字节不受指针回退影响。
  assert.equal((await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/2/manifest`)).status, 200)
  const caveBlob = await request(studio.base, "GET", `${contentBase("battle-chess", projectId)}/2/blobs/${caveSha}`)
  assert.ok(Buffer.from(await caveBlob.arrayBuffer()).equals(caveBytes))

  // 旧内容重发幂等：不顶掉手动指针（发布只在新建版本时更新推荐）。
  const replay = await declare(studio.base, projectId, "battle-chess", caveDeclare)
  assert.equal(replay.status, 200)
  const afterReplay = await (await request(studio.base, "GET", "/api/v1/content/battle-chess/catalog")).json()
  assert.equal(afterReplay.projects.find((entry) => entry.id === projectId).recommendedVersion, "1")

  // 新发布自然接管指针；非法与未知版本、未知游戏/项目、沙箱 Origin 一律拒绝。
  const thirdBytes = new TextEncoder().encode(JSON.stringify({ terrain: "ruins" }))
  const thirdSha = sha256(thirdBytes)
  await putBlob(studio.base, projectId, "battle-chess", thirdSha, thirdBytes)
  const third = await declare(studio.base, projectId, "battle-chess", {
    entry: "maps/ruins.json",
    capabilities: ["content.v1"],
    files: [{ path: "maps/ruins.json", sha256: thirdSha, size: thirdBytes.length, mediaType: "application/json" }],
  })
  assert.equal((await third.json()).version, "3")
  const catalogThird = await (await request(studio.base, "GET", "/api/v1/content/battle-chess/catalog")).json()
  assert.equal(catalogThird.projects.find((entry) => entry.id === projectId).recommendedVersion, "3")

  assert.equal((await request(studio.base, "PUT", `${contentBase("battle-chess", projectId)}/recommended`, { version: "abc" })).status, 400)
  assert.equal((await request(studio.base, "PUT", `${contentBase("battle-chess", projectId)}/recommended`, { version: "99" })).status, 404)
  assert.equal((await request(studio.base, "PUT", `${contentBase("other-game", projectId)}/recommended`, { version: "1" })).status, 404)
  assert.equal((await request(studio.base, "PUT", `${contentBase("battle-chess", "00000000-0000-4000-8000-000000000000")}/recommended`, { version: "1" })).status, 404)
  const sandboxed = await fetch(`${studio.base}${contentBase("battle-chess", projectId)}/recommended`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: "null" },
    body: JSON.stringify({ version: "1" }),
  })
  assert.equal(sandboxed.status, 403)
})
