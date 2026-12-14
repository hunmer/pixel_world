import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { after, test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { FIXED_PROJECT_ID } from "../server/seed-builtin.mjs"
import { decodePngToRgba, encodeRgbaPng } from "../server/thumbnails.mjs"
import { assertCliCoverage, withCliServer } from "./cli-fixture.mjs"

const projects = "/api/v1/projects"
const assets = `${projects}/:projectId/assets`
const assetRoute = `${assets}/:assetId`
const generations = `${assets}/generations`
const media = `${projects}/:projectId/media`
const resources = `${projects}/:projectId/resources`
const plugins = "/api/v1/editor-plugins"
const projectPlugins = `${plugins}/projects/:projectId`

after(() => assertCliCoverage("content"))

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

function png(width, height) {
  return encodeRgbaPng(width, height, Buffer.alloc(width * height * 4, 255))
}

function wav() {
  const bytes = Buffer.alloc(44 + 16000)
  bytes.write("RIFF", 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write("WAVEfmt ", 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(16000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write("data", 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

async function createProject(call, name, fields = {}) {
  const { project } = await call("POST", projects, { json: { name, ...fields }, status: 201 })
  return project.id
}

async function expectDownload(call, route, options, expectedBytes, contentType) {
  const result = await call("GET", route, options)
  assert.equal(result.bytes, expectedBytes.length)
  assert.equal(result.contentType.split(";")[0], contentType)
  assert.deepEqual(await readFile(result.file), expectedBytes)
}

async function writeFixture(path, bytes) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes)
  return path
}

async function temporaryDirectory(t, prefix) {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(directory, { force: true, recursive: true }))
  return directory
}

test("CLI archives asset descriptors, sprite bytes, thumbnails, profile slots and references", async (t) => {
  await withCliServer(t, async ({ call, root }) => {
    const projectId = await createProject(call, "素材档案")
    const params = { projectId, assetId: "hero.knight" }
    const json = {
      id: params.assetId, kind: "character", name: "骑士", image: "https://example.com/knight.png",
      animation: { frame_width: 64, frame_height: 64 },
    }
    const { asset: created } = await call("PUT", assetRoute, { params, json, status: 201 })
    assert.equal(created.id, params.assetId)
    const pending = await call("GET", `${assetRoute}/blob`, { params, output: join(root, "pending.png"), status: 409 })
    assert.equal(pending.path, "sha256")

    const sprite = png(576, 128)
    const input = await writeFixture(join(root, "knight sheet.png"), sprite)
    const { asset, format, thumbnail } = await call("POST", `${assetRoute}/blob`, { params, input, contentType: "image/png" })
    assert.equal(format, "png")
    assert.equal(thumbnail, "generated")
    assert.equal(asset.sha256, sha256(sprite))
    assert.equal(asset.width, 576)
    assert.equal(asset.height, 128)
    await expectDownload(call, `${assetRoute}/blob`, { params, output: join(root, "sprite-copy.png") }, sprite, "application/octet-stream")
    const preview = await call("GET", `${assetRoute}/thumbnail`, { params, output: join(root, "preview.png") })
    assert.equal(preview.contentType, "image/png")
    const { width, height } = decodePngToRgba(await readFile(preview.file))
    assert.equal(width, 512)
    assert.ok(height < asset.height)

    // 法线贴图：尺寸须与精灵图一致（576×128），上传后按登记 mime 回读。
    const normalMap = png(576, 128)
    const normalUpload = await call("POST", `${assetRoute}/normal-map/blob`, {
      params,
      input: await writeFixture(join(root, "knight normal.png"), normalMap),
      contentType: "image/png",
    })
    assert.equal(normalUpload.format, "png")
    assert.equal(normalUpload.asset.normal_map.sha256, sha256(normalMap))
    assert.equal(normalUpload.asset.normal_map.bytes, normalMap.length)
    await expectDownload(
      call,
      `${assetRoute}/normal-map/blob`,
      { params, output: join(root, "normal-copy.png") },
      normalMap,
      "image/png",
    )

    const slots = [
      { suffix: "avatar/blob", profile: "avatar", bytes: png(24, 24) },
      { suffix: "turnaround/blob", profile: "turnaround", bytes: png(36, 24) },
      { suffix: "expressions/:key/blob", profile: "expressions", key: "smile", bytes: png(16, 16) },
      { suffix: "voices/:key/blob", profile: "voices", key: "hello", bytes: wav(), audio: true },
    ]
    for (const { suffix, profile, key, bytes, audio } of slots) {
      const route = `${assetRoute}/profile/${suffix}`
      const slotParams = key ? { ...params, key } : params
      const upload = await call("POST", route, {
        params: slotParams,
        input: await writeFixture(join(root, `${profile}-input`), bytes),
        contentType: audio ? "audio/wav" : "image/png",
      })
      const field = upload.asset.profile[profile]
      const entry = key ? field[key] : field
      assert.equal(upload.format, audio ? "wav" : "png")
      assert.equal(entry.sha256, sha256(bytes))
      assert.equal(entry.bytes, bytes.length)
      await expectDownload(call, route, { params: slotParams, output: join(root, `${profile}-output`) }, bytes,
        audio ? "audio/wav" : "application/octet-stream")
    }

    const { asset: saved } = await call("GET", assetRoute, { params })
    assert.equal(saved.profile.voices.hello.mime, "audio/wav")
    assert.equal(saved.profile.turnaround.width, 36)
    const list = await call("GET", assets, { params: { projectId }, query: { kind: "character", limit: 1 } })
    assert.equal(list.total, 1)
    assert.deepEqual(list.library.assets, [saved])

    const references = `${assets}/validate-references`
    const document = { dialogues: [{ left_portrait: params.assetId }] }
    const known = await call("POST", references, { params: { projectId }, json: { document } })
    assert.deepEqual(known, { ok: true, errors: [], checked: 1 })
    const { deleted } = await call("DELETE", assetRoute, { params })
    assert.equal(deleted, true)
    await call("GET", assetRoute, { params, status: 404 })
    const dangling = await call("POST", references, { params: { projectId }, json: { document } })
    assert.equal(dangling.ok, false)
    assert.deepEqual(dangling.errors.map(({ path }) => path), ["dialogues[0].left_portrait"])
  })
})

test("CLI launches godot-preview with a temp effect snapshot", async (t) => {
  const snapshots = []
  await withCliServer(
    t,
    async ({ call }) => {
      const projectId = await createProject(call, "特效预览")
      const params = { projectId, assetId: "fx_sword_slash" }
      const effect = {
        version: 1, frameWidth: 64, frameHeight: 64, columns: 2, frameCount: 4, fps: 12,
        pivotX: 32, pivotY: 64, pngBase64: png(128, 128).toString("base64"),
      }
      const descriptor = { id: params.assetId, kind: "effect", name: "剑斩", effect }
      const { asset: created } = await call("PUT", assetRoute, { params, json: descriptor, status: 201 })
      assert.equal(created.kind, "effect")

      // 预览成功：CLI 收到 204，模拟启动器收到约定形状的临时技能库快照。
      const preview = await call("POST", `${assetRoute}/godot-preview`, { params, json: { document: descriptor }, status: 204 })
      assert.equal(preview, null)
      assert.deepEqual(snapshots, [
        {
          version: 1,
          assets: [
            descriptor,
            { id: "studio_preview_skill", kind: "skill", name: "剑斩", effectId: params.assetId },
          ],
        },
      ])

      // 草稿（无 effect 载荷）不可预览：400 可定位 path=effect。
      const draft = await call("POST", `${assetRoute}/godot-preview`, {
        params,
        json: { document: { id: params.assetId, kind: "effect", name: "剑斩" } },
        status: 400,
      })
      assert.equal(draft.path, "effect")
    },
    { launchEffectPreview: async (snapshot) => snapshots.push(snapshot) },
  )
})

async function waitForTask(call, params, status) {
  const deadline = Date.now() + 5000
  do {
    const { task } = await call("GET", `${generations}/:taskId`, { params })
    if (task.status === status) return task
    await delay(20)
  } while (Date.now() < deadline)
  assert.fail(`Generation ${params.taskId} did not reach ${status}`)
}

test("CLI submits, lists, reads and retries generation tasks", async (t) => {
  const sprites = png(16, 16)
  let attempts = 0
  const generator = {
    id: "test-retry",
    async generate() {
      attempts += 1
      if (attempts === 1) throw new Error("Temporary generator failure")
      return { assets: [{ descriptor: { name: "Generated terrain" }, bytes: sprites }] }
    },
  }
  await withCliServer(t, async ({ call }) => {
    const projectId = await createProject(call, "Generation")
    const params = { projectId }
    const invalid = await call("POST", generations, { params, json: { kind: "terrain", prompt: " " }, status: 400 })
    assert.equal(invalid.path, "prompt")
    const { task } = await call("POST", generations, { params, json: { kind: "terrain", prompt: "Stone path" }, status: 201 })
    assert.equal(task.status, "queued")
    assert.equal(task.generator.id, generator.id)
    const taskParams = { projectId, taskId: task.id }
    const failed = await waitForTask(call, taskParams, "failed")
    assert.match(failed.error, /Temporary generator failure/)
    const retry = await call("POST", `${generations}/:taskId/retry`, { params: taskParams, status: 202 })
    assert.equal(retry.task.status, "queued")
    assert.equal(retry.task.attempts, 2)
    const completed = await waitForTask(call, taskParams, "completed")
    assert.equal(completed.assets[0].sha256, sha256(sprites))
    const { tasks } = await call("GET", generations, { params })
    assert.deepEqual(tasks, [completed])
    const rejectedRetry = await call("POST", `${generations}/:taskId/retry`, { params: taskParams, status: 409 })
    assert.equal(rejectedRetry.path, "status")
  }, { generator })
})

test("CLI downloads listed media, generates thumbnails and reads cached waveforms", async (t) => {
  const directory = await temporaryDirectory(t, "archive-cli-media-")
  const seedContentRoot = join(directory, "official")
  const assetsRoot = join(directory, "assets")
  const imagePath = "characters/story_cast/骑士 #1.png"
  const audioPath = "audio/bgm/theme.wav"
  const image = png(544, 32)
  const audio = wav()
  const files = [[imagePath, image], [audioPath, audio]].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha256(bytes) }))
  const waveform = { version: 1, peaks: [0.25, 0.5, 1], durationMs: 1000 }
  const hash = sha256(audio)
  // Use the content-addressed waveform cache so both endpoints work without ffmpeg.
  await Promise.all([
    writeFixture(join(seedContentRoot, imagePath), image),
    writeFixture(join(seedContentRoot, audioPath), audio),
    writeFixture(join(seedContentRoot, "media_manifest.json"), JSON.stringify({ version: 1, files })),
    writeFixture(join(assetsRoot, "waveforms", hash.slice(0, 2), `wave-${hash}.json`), JSON.stringify(waveform)),
  ])
  await withCliServer(t, async ({ call, root }) => {
    const projectId = await createProject(call, "Official archive", { id: FIXED_PROJECT_ID })
    assert.equal(projectId, FIXED_PROJECT_ID)
    const listing = await call("GET", media, { params: { projectId }, query: { category: "characters", q: "骑士 #1" } })
    assert.deepEqual(listing.files.map(({ path }) => path), [imagePath])
    assert.equal(listing.files[0].sha256, sha256(image))
    const params = { projectId, mediaPath: imagePath }
    await expectDownload(call, `${media}/file/:mediaPath`, { params, output: join(root, "official-image.png") }, image, "image/png")
    const thumb = await call("GET", `${media}/thumbnail/:mediaPath`, { params, output: join(root, "media-thumbnail.png") })
    assert.equal(thumb.contentType, "image/png")
    assert.equal(decodePngToRgba(await readFile(thumb.file)).width, 512)
    await call("GET", `${media}/file/:mediaPath`, {
      params: { projectId, mediaPath: "unlisted.png" }, output: join(root, "unlisted.png"), status: 404,
    })
    const mediaWaveform = await call("GET", `${media}/waveform/:mediaPath`, { params: { projectId, mediaPath: audioPath } })
    assert.deepEqual(mediaWaveform, waveform)
    const resourceWaveform = await call("GET", `${resources}/waveform`, { params: { projectId }, query: { path: `official/${audioPath}` } })
    assert.deepEqual(resourceWaveform, waveform)
  }, { assetsRoot, seedContentRoot })
})

test("CLI manages the resource tree and preserves metadata across moves", async (t) => {
  const seedContentRoot = await temporaryDirectory(t, "archive-cli-official-")
  await withCliServer(t, async ({ call, root }) => {
    const projectId = await createProject(call, "Resource archive")
    const params = { projectId }
    const folder = await call("POST", `${resources}/folder`, { params, json: { path: "art" }, status: 201 })
    assert.equal(folder.entry.type, "dir")
    const path = "art/骑士 #1.png"
    const image = png(24, 32)
    const input = await writeFixture(join(root, "portrait.png"), image)
    const uploaded = await call("POST", `${resources}/file`, { params, query: { path }, input, contentType: "image/png", status: 201 })
    assert.equal(uploaded.entry.sha256, sha256(image))
    const scanned = await call("POST", `${resources}/scan-meta`, { params, query: { path } })
    assert.equal(scanned.entry.width, 24)
    assert.equal(scanned.entry.height, 32)
    const all = await call("POST", `${resources}/scan-all`, { params })
    assert.equal(all.scanned, 1)
    assert.equal(all.failed, 0)

    const { entry: edited } = await call("PATCH", `${resources}/meta`, {
      params, json: { path, class: "avatar", description: "Knight portrait", inGame: false },
    })
    assert.equal(edited.class, "avatar")
    assert.equal(edited.effectiveInGame, false)
    const { entry: renamed } = await call("POST", `${resources}/rename`, { params, json: { path, name: "Knight.png" } })
    assert.equal(renamed.path, "art/Knight.png")
    const { entry: moved } = await call("POST", `${resources}/move`, { params, json: { from: renamed.path, to: "" } })
    assert.equal(moved.path, "Knight.png")
    assert.equal(moved.id, uploaded.entry.id)
    assert.equal(moved.description, "Knight portrait")
    const tree = await call("GET", `${resources}/tree`, { params })
    assert.equal(tree.tree.children.find((entry) => entry.path === moved.path)?.id, moved.id)
    const listing = await call("GET", `${resources}/tree`, { params, query: { dir: "" } })
    assert.equal(listing.dir, "")
    const matches = await call("GET", `${resources}/search`, { params, query: { q: "KNIGHT" } })
    assert.deepEqual(matches.results.map((entry) => entry.path), [moved.path])
    await expectDownload(call, `${resources}/file`, { params, query: { path: moved.path }, output: join(root, "portrait-copy.png") }, image, "image/png")
    await expectDownload(call, `${resources}/file`, {
      params, query: { path: moved.path }, range: "bytes=0-7", output: join(root, "png-header"), status: 206,
    }, image.subarray(0, 8), "image/png")

    const text = { path: "docs/world.md", content: "# 世界设定\n\n边境营地。\n" }
    const saved = await call("PUT", `${resources}/text`, { params, json: text, status: 201 })
    assert.equal(saved.entry.mime, "text/markdown")
    await expectDownload(call, `${resources}/file`, { params, query: { path: text.path }, output: join(root, "world-copy.md") },
      Buffer.from(text.content), "text/markdown")
    const removed = await call("DELETE", `${resources}/entry`, { params, query: { path: moved.path } })
    assert.deepEqual(removed, { deleted: true })
    await call("GET", `${resources}/file`, {
      params, query: { path: moved.path }, output: join(root, "deleted.png"), status: 404,
    })
    const missing = await call("POST", `${resources}/reveal`, { params, query: { path: moved.path }, status: 404 })
    assert.equal(missing.field, "path")
  }, { seedContentRoot })
})

test("CLI discovers public editor plugins and reads project plugins through signed URLs", async (t) => {
  const pluginsRoot = await temporaryDirectory(t, "archive-cli-plugins-")
  const publicManifest = { id: "map-editor", label: "地图编辑器", entry: "pages/map #1.html", apiVersion: 1 }
  const publicHtml = Buffer.from("<h1>Map editor</h1>\n")
  await writeFixture(join(pluginsRoot, publicManifest.id, "plugin.json"), JSON.stringify(publicManifest))
  await writeFixture(join(pluginsRoot, publicManifest.id, publicManifest.entry), publicHtml)

  await withCliServer(t, async ({ call, root, baseUrl }) => {
    const projectId = await createProject(call, "Plugin archive")
    const publicList = await call("GET", plugins)
    assert.deepEqual(publicList.plugins, [{
      id: publicManifest.id, label: publicManifest.label, entryUrl: `${plugins}/map-editor/files/pages/map%20%231.html`,
    }])
    await expectDownload(call, `${plugins}/:id/files/*splat`, {
      params: { id: publicManifest.id, splat: publicManifest.entry }, output: join(root, "public.html"),
    }, publicHtml, "text/html")

    const manifest = { id: "story-editor", label: "剧本编辑器", entry: "pages/start.html", apiVersion: 1 }
    const html = Buffer.from("<h1>Story editor</h1>\n")
    const json = { files: [
      { path: "plugin.json", data: Buffer.from(JSON.stringify(manifest)).toString("base64") },
      { path: manifest.entry, data: html.toString("base64") },
    ] }
    const created = await call("POST", projectPlugins, { params: { projectId }, json, status: 201 })
    assert.deepEqual(created, { id: manifest.id, label: manifest.label })
    await call("POST", projectPlugins, { params: { projectId }, json, status: 409 })
    const listing = await call("GET", projectPlugins, { params: { projectId } })
    assert.deepEqual(listing.plugins.map(({ id, label }) => ({ id, label })), [created])
    const entryUrl = new URL(listing.plugins[0].entryUrl, baseUrl)
    const key = entryUrl.pathname.split("/")[6]
    assert.match(key, /^[a-f0-9]{64}$/)
    const route = `${plugins}/projects/:projectId/:key/:id/files/*splat`
    const params = { projectId, key, id: manifest.id, splat: manifest.entry }
    await expectDownload(call, route, { params, output: join(root, "project.html") }, html, "text/html")
    await call("GET", route, {
      params: { ...params, splat: "pages/missing.html" }, output: join(root, "missing.html"), status: 404,
    })
  }, { pluginsRoot })
})

test("CLI publishes, reads and rolls back generic content releases (P5 content SDK channel)", async (t) => {
  await withCliServer(t, async ({ call, root }) => {
    const projectId = await createProject(call, "内容发布 CLI")
    const gameId = "battle-chess"
    const contentRoute = "/api/v1/content/:gameId/:projectId"
    const itemsBytes = Buffer.from(`${JSON.stringify({ items: [] })}\n`)
    const mapBytes = Buffer.from(`${JSON.stringify({ terrain: "cave" })}\n`)
    const forestBytes = Buffer.from(`${JSON.stringify({ terrain: "forest" })}\n`)
    const itemsSha = sha256(itemsBytes)
    const mapSha = sha256(mapBytes)
    const forestSha = sha256(forestBytes)
    const itemsFile = await writeFixture(join(root, "items.json"), itemsBytes)
    const mapFile = await writeFixture(join(root, "maps", "cave.json"), mapBytes)
    const forestFile = await writeFixture(join(root, "forest.json"), forestBytes)

    // 字节上传（--input 原始字节）：与声明哈希一致才入共享池，幂等重传。
    const uploaded = await call("PUT", `${contentRoute}/blobs/:sha256`, {
      params: { gameId, projectId, sha256: itemsSha },
      input: itemsFile,
      contentType: "application/octet-stream",
    })
    assert.equal(uploaded.size, itemsBytes.length)
    await call("PUT", `${contentRoute}/blobs/:sha256`, {
      params: { gameId, projectId, sha256: itemsSha },
      input: itemsFile,
      contentType: "application/octet-stream",
    })
    await call("PUT", `${contentRoute}/blobs/:sha256`, {
      params: { gameId, projectId, sha256: mapSha },
      input: mapFile,
      contentType: "application/octet-stream",
    })

    // 发布声明（--json）：清单落盘、schemaVersion 2、推荐指针随版本。
    const declare = {
      entry: "items.json",
      capabilities: ["content.v1"],
      minSdkVersion: "1.0.0",
      files: [
        { path: "items.json", sha256: itemsSha, size: itemsBytes.length, mediaType: "application/json", group: "startup" },
        { path: "maps/cave.json", sha256: mapSha, size: mapBytes.length, mediaType: "application/json", group: "map2" },
      ],
    }
    const published = await call("POST", `${contentRoute}/publish`, { params: { gameId, projectId }, json: declare, status: 201 })
    assert.equal(published.version, "1")
    assert.equal(published.manifest.schemaVersion, 2)
    assert.equal(published.manifest.entry, "items.json")

    // 幂等重发：同内容 200 回既有版本，不新建。
    const replay = await call("POST", `${contentRoute}/publish`, { params: { gameId, projectId }, json: declare })
    assert.equal(replay.version, "1")
    assert.equal(replay.created, false)

    // 公共目录：列出内容项目与推荐版本 + 签名公钥（SPKI PEM）。
    const catalog = await call("GET", "/api/v1/content/:gameId/catalog", { params: { gameId } })
    const row = catalog.projects.find((item) => item.id === projectId)
    assert.equal(row.recommendedVersion, "1")
    assert.ok(catalog.publicKeyPem.includes("BEGIN PUBLIC KEY"))

    // 签名清单：payload 即存盘清单字节（base64），可被公钥验签。
    const signed = await call("GET", `${contentRoute}/:version/manifest`, { params: { gameId, projectId, version: "1" } })
    const diskManifest = Buffer.from(`${JSON.stringify(published.manifest, null, "\t")}\n`)
    assert.equal(signed.payload, diskManifest.toString("base64"))
    assert.equal(typeof signed.signature, "string")

    // 版本字节（--output 下载）：媒体类型取清单登记值。
    await expectDownload(
      call,
      `${contentRoute}/:version/blobs/:sha256`,
      { params: { gameId, projectId, version: "1", sha256: mapSha }, output: join(root, "cave-out.json") },
      mapBytes,
      "application/json",
    )

    // 发布 v2 后用 CLI 把推荐指针切回 v1（P7 回退入口）。
    await call("PUT", `${contentRoute}/blobs/:sha256`, {
      params: { gameId, projectId, sha256: forestSha },
      input: forestFile,
      contentType: "application/octet-stream",
    })
    const second = await call("POST", `${contentRoute}/publish`, {
      params: { gameId, projectId },
      json: {
        entry: "forest.json",
        capabilities: ["content.v1"],
        files: [{ path: "forest.json", sha256: forestSha, size: forestBytes.length, mediaType: "application/json" }],
      },
      status: 201,
    })
    assert.equal(second.version, "2")
    const rolled = await call("PUT", `${contentRoute}/recommended`, { params: { gameId, projectId }, json: { version: "1" } })
    assert.equal(rolled.recommendedVersion, "1")
    const catalogAfter = await call("GET", "/api/v1/content/:gameId/catalog", { params: { gameId } })
    assert.equal(catalogAfter.projects.find((item) => item.id === projectId).recommendedVersion, "1")

    // 未知版本回退被拒（404），不移动指针。
    await call("PUT", `${contentRoute}/recommended`, { params: { gameId, projectId }, json: { version: "99" }, status: 404 })
  })
})
