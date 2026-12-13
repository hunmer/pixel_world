import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { unzipSync } from "fflate"
import { assertCliCoverage, withCliServer } from "./cli-fixture.mjs"

const projects = "/api/v1/projects"
const project = `${projects}/:projectId`
const maps = `${project}/maps`
const mapDetail = `${maps}/:mapId`
const levels = `${project}/levels`
const levelDetail = `${levels}/:levelId`
const story = `${project}/story`
const catalog = "/api/v1/catalog"
const release = `${catalog}/:projectId/releases/:version`

const mapDocument = {
  id: "cli_meadow",
  name: "花海地图",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
}

async function fixtureDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-cli-core-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

// 故事源夹具：两章三幕 + 一条选项分支（choice → next_scene）与跨章路线（next_chapter）。
const storyChapters = [
  {
    chapter_id: "ch01",
    chapter_title: "第一章 · 起点",
    stage_name: "border",
    scenes: [
      { id: "ch01_pre_battle", title: "第一幕 · 开战", trigger: "pre_battle", lines: [] },
      { id: "ch01_post_battle", title: "第二幕 · 战后", trigger: "post_battle", lines: [] },
    ],
  },
  {
    chapter_id: "ch02",
    chapter_title: "第二章 · 分岔",
    stage_name: "keep",
    scenes: [
      {
        id: "ch02_pre_battle",
        title: "第一幕 · 抉择",
        trigger: "pre_battle",
        lines: [{}],
        choices: [{ id: "choice_a", label: "放行", next_scene: "ch02_branch_a", effects: { next_chapter: "ch03" } }],
      },
      { id: "ch02_branch_a", title: "分支 · 放行", trigger: "branch_a", lines: [] },
    ],
  },
  {
    chapter_id: "ch03",
    chapter_title: "第三章 · 归途",
    stage_name: "road",
    scenes: [{ id: "ch03_pre_battle", title: "第一幕 · 归途", trigger: "pre_battle", lines: [] }],
  },
]

after(() => assertCliCoverage("core"))

test("CLI registers accounts, claims a legacy project, and grants and revokes collaboration", async (t) => {
  const database = join(await fixtureDirectory(t), "projects.json")
  const legacyId = "1f2e3d4c-5b6a-4c9d-8e7f-0a1b2c3d4e5f"
  await writeFile(database, JSON.stringify([{
    id: legacyId,
    name: "旧档案",
    description: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }]))

  await withCliServer(t, async ({ call }) => {
    assert.deepEqual(await call("GET", "/api/v1/session"), { mode: "accounts", user: null })
    const invalidUser = await call("POST", "/api/v1/users", { json: { name: " " }, status: 400 })
    assert.equal(invalidUser.path, "name")
    const owner = await call("POST", "/api/v1/users", { json: { name: " 爱丽丝 " }, status: 201 })
    const editor = await call("POST", "/api/v1/users", { json: { name: "鲍勃" }, status: 201 })
    assert.ok(owner.token)
    assert.ok(editor.token)
    assert.deepEqual(await call("GET", "/api/v1/session", { token: owner.token }), {
      mode: "accounts", user: { id: owner.id, name: "爱丽丝" },
    })
    assert.deepEqual((await call("GET", projects)).projects.map(({ id }) => id), [legacyId])

    const claimRoute = `${projects}/:id/claim`
    const legacyParams = { id: legacyId }
    await call("POST", claimRoute, { params: legacyParams, status: 401 })
    const claimed = await call("POST", claimRoute, { params: legacyParams, token: owner.token })
    assert.equal(claimed.project.ownerId, owner.id)
    assert.deepEqual(claimed.project.collaborators, [])
    await call("POST", claimRoute, { params: legacyParams, token: editor.token, status: 409 })

    const details = { name: "新战役", description: "CLI 测试档案" }
    await call("POST", projects, { json: details, status: 401 })
    const { project: created } = await call("POST", projects, { token: owner.token, json: details, status: 201 })
    assert.equal(created.name, details.name)
    assert.equal(created.ownerId, owner.id)
    const params = { id: created.id }
    const patch = { name: "协作战役" }
    const collaboration = `${projects}/:id/collaborators`
    await call("PATCH", `${projects}/:id`, { params, token: editor.token, json: patch, status: 403 })
    const invited = await call("PUT", collaboration, { params, token: owner.token, json: { userIds: [editor.id] } })
    assert.deepEqual(invited, { projectId: created.id, collaborators: [editor.id] })
    await call("PUT", collaboration, { params, token: editor.token, json: { userIds: [] }, status: 403 })
    const edited = await call("PATCH", `${projects}/:id`, { params, token: editor.token, json: patch })
    assert.equal(edited.project.name, patch.name)
    assert.equal(edited.project.description, details.description)
    const revoked = await call("PUT", collaboration, { params, token: owner.token, json: { userIds: [] } })
    assert.deepEqual(revoked.collaborators, [])
    await call("PATCH", `${projects}/:id`, { params, token: editor.token, json: details, status: 403 })
    const listed = (await call("GET", projects)).projects.find(({ id }) => id === created.id)
    assert.equal(listed.name, patch.name)
    assert.deepEqual(listed.collaborators, [])
  }, { access: "accounts", database })
})

test("CLI deletes a project and trashes its per-project data directories", async (t) => {
  const root = await fixtureDirectory(t)
  // moveToTrash 替身：测试数据在临时目录，直接删除即可，避免污染真实系统回收站。
  const fakeTrash = async (paths) => {
    for (const path of paths) await rm(path, { recursive: true, force: true })
    return [...paths]
  }
  await withCliServer(t, async ({ call }) => {
    await call("DELETE", `${projects}/:id`, { params: { id: "0d1e2f3a-4b5c-4d6e-8f9a-1b2c3d4e5f6a" }, status: 404 })
    const { project: created } = await call("POST", projects, { json: { name: "待删除战役" }, status: 201 })
    const projectId = created.id
    const mapParams = { projectId }
    const map = await call("POST", maps, { params: mapParams, json: { document: mapDocument }, status: 201 })
    const params = { id: projectId }
    const deleted = await call("DELETE", `${projects}/:id`, { params })
    assert.equal(deleted.deleted, true)
    assert.equal(deleted.trashed.length, 1)
    assert.ok(deleted.trashed[0].endsWith(projectId))
    const listed = (await call("GET", projects)).projects.some(({ id }) => id === projectId)
    assert.equal(listed, false)
    await call("GET", mapDetail, { params: { ...mapParams, mapId: map.id }, status: 404 })
  }, { database: join(root, "projects.json"), mapsRoot: join(root, "maps"), releasesRoot: join(root, "releases"), assetsRoot: join(root, "assets"), resourcesRoot: join(root, "resources"), moveToTrash: fakeTrash })
})

test("CLI saves map and level revisions, publishes a campaign, and downloads immutable release files", async (t) => {
  await withCliServer(t, async ({ call, root }) => {
    const { project: created } = await call("POST", projects, { json: { name: "花海战役" }, status: 201 })
    const projectId = created.id
    const params = { projectId }
    const map = await call("POST", maps, { params, json: { document: mapDocument }, status: 201 })
    assert.equal(map.revision, 1)
    assert.deepEqual(map.document, mapDocument)
    const listedMaps = (await call("GET", maps, { params })).maps
    assert.deepEqual(listedMaps.map(({ id, name, revision }) => ({ id, name, revision })), [
      { id: map.id, name: mapDocument.name, revision: 1 },
    ])
    const mapParams = { ...params, mapId: map.id }
    assert.deepEqual(await call("GET", mapDetail, { params: mapParams }), map)

    const levelDocument = { mapId: map.id, mapRevision: 1, name: "初战", victory: { type: "rout" }, backdrop: "flower_meadow" }
    const level = await call("POST", levels, { params, json: { document: levelDocument }, status: 201 })
    assert.equal(level.revision, 1)
    const listedLevels = (await call("GET", levels, { params })).levels
    assert.deepEqual(listedLevels.map(({ updatedAt, ...summary }) => summary), [
      { id: level.id, name: levelDocument.name, mapId: map.id, mapRevision: 1, revision: 1 },
    ])
    const levelParams = { ...params, levelId: level.id }
    assert.deepEqual(await call("GET", levelDetail, { params: levelParams }), level)

    const publish = { params, json: { levelIds: [level.id] } }
    const publishRoute = `${project}/campaign-releases`
    const first = await call("POST", publishRoute, { ...publish, status: 201 })
    assert.equal(first.version, "1")
    assert.deepEqual(first.manifest.entry, { kind: "campaign", path: "campaign/campaign.json" })
    assert.deepEqual(first.manifest.record.levels, [{ levelId: level.id, levelRevision: 1, mapId: map.id, mapRevision: 1 }])
    assert.deepEqual(await call("POST", publishRoute, publish), first)

    const changedMap = { ...mapDocument, name: "暮色花海", rows: ["..s", ".f.", "..."] }
    const mapUpdate = { revision: map.revision, document: changedMap }
    const updatedMap = await call("PUT", mapDetail, { params: mapParams, json: mapUpdate })
    assert.equal(updatedMap.revision, 2)
    const staleMap = await call("PUT", mapDetail, { params: mapParams, json: mapUpdate, status: 409 })
    assert.equal(staleMap.revision, updatedMap.revision)
    const exported = await call("GET", `${mapDetail}/export`, { params: mapParams, output: join(root, "export.json") })
    const exportBytes = await readFile(exported.file)
    assert.equal(exported.bytes, exportBytes.length)
    assert.deepEqual(JSON.parse(exportBytes), changedMap)

    const changedLevel = { ...levelDocument, name: "决战", mapRevision: 2 }
    const levelUpdate = { revision: level.revision, document: changedLevel }
    const updatedLevel = await call("PUT", levelDetail, { params: levelParams, json: levelUpdate })
    assert.equal(updatedLevel.revision, 2)
    assert.deepEqual(updatedLevel.document, changedLevel)
    const staleLevel = await call("PUT", levelDetail, { params: levelParams, json: levelUpdate, status: 409 })
    assert.equal(staleLevel.revision, updatedLevel.revision)

    const second = await call("POST", publishRoute, { ...publish, status: 201 })
    assert.equal(second.version, "2")
    assert.deepEqual(second.manifest.record.levels, [{ levelId: level.id, levelRevision: 2, mapId: map.id, mapRevision: 2 }])
    const recommendation = await call("PUT", `${project}/recommended`, { params, json: { version: "1" } })
    assert.deepEqual(recommendation, { projectId, recommendedVersion: "1", previous: "2" })
    const history = await call("GET", `${project}/releases`, { params })
    assert.equal(history.recommendedVersion, "1")
    assert.deepEqual(history.releases.map(({ version, kind }) => [version, kind]), [["1", "campaign"], ["2", "campaign"]])
    const published = await call("GET", catalog)
    assert.equal(published.schemaVersion, 1)
    assert.ok(published.serverId)
    assert.deepEqual(published.projects.map(({ id, recommendedVersion }) => [id, recommendedVersion]), [[projectId, "1"]])

    const firstParams = { projectId, version: first.version }
    assert.deepEqual(await call("GET", `${release}/manifest`, { params: firstParams }), first.manifest)
    assert.deepEqual(await call("GET", `${release}/manifest`, { params: { projectId, version: second.version } }), second.manifest)
    const zip = await call("GET", `${release}/package.zip`, { params: firstParams, output: join(root, "campaign.zip") })
    const zipBytes = await readFile(zip.file)
    assert.equal(zip.bytes, zipBytes.length)
    const files = unzipSync(zipBytes)
    assert.deepEqual(Object.keys(files).sort(), ["manifest.json", ...first.manifest.files.map(({ path }) => path)].sort())
    assert.deepEqual(JSON.parse(Buffer.from(files["manifest.json"])), { ...first.manifest, serverId: published.serverId })
    assert.deepEqual(JSON.parse(Buffer.from(files["campaign/levels/1.json"])).rows, mapDocument.rows)

    for (const { path, sha256, size } of first.manifest.files) {
      const blob = await call("GET", "/api/v1/blobs/:sha256", { params: { sha256 }, output: join(root, sha256) })
      const bytes = await readFile(blob.file)
      assert.equal(blob.bytes, size)
      assert.equal(bytes.length, size)
      assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256)
      assert.deepEqual(bytes, Buffer.from(files[path]))
    }
  }, { access: "local" })
})

test("CLI deletes maps and reuses identical map bundle seed files", async (t) => {
  await withCliServer(t, async ({ call, root }) => {
    const { project: created } = await call("POST", projects, { json: { name: "种子战役" }, status: 201 })
    const params = { projectId: created.id }
    const map = await call("POST", maps, { params, json: { document: mapDocument }, status: 201 })
    const mapParams = { ...params, mapId: map.id }

    await call("DELETE", mapDetail, { params: mapParams, status: 204 })
    await call("GET", mapDetail, { params: mapParams, status: 404 })
    await call("DELETE", mapDetail, { params: mapParams, status: 404 })
    assert.deepEqual((await call("GET", maps, { params })).maps, [])

    // 最小合法 PNG：16 字节头（8 签名 + IHDR 长度与类型）+ 宽高各 4 字节非零 + 尾部填充，
    // 满足服务端 33 字节下限与 PNG 头校验；building 种子写入 withCliServer 的临时播种根。
    const png = Buffer.concat([
      Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"),
      Buffer.from([0, 0, 0, 1, 0, 0, 0, 1]),
      Buffer.alloc(16),
    ])
    const sheet = join(root, "seed sheet.png")
    await writeFile(sheet, png)
    const seedRoute = `${project}/map-bundle-seed/:kind/:id/:file`
    const seedParams = { ...params, kind: "building", id: "cli_watchtower", file: "sheet.png" }
    await call("PUT", seedRoute, { params: seedParams, input: sheet, contentType: "image/png", status: 201 })
    // 内容完全相同的图片再次上传：种子目录已有同图，返回 204（复用）。
    await call("PUT", seedRoute, { params: seedParams, input: sheet, contentType: "image/png", status: 204 })
    const conflicting = join(root, "seed conflict.png")
    await writeFile(conflicting, Buffer.concat([png, Buffer.alloc(4)]))
    await call("PUT", seedRoute, { params: seedParams, input: conflicting, contentType: "image/png", status: 409 })
  })
})

test("CLI imports story chapter JSON and manages the branch graph", async (t) => {
  await withCliServer(t, async ({ call }) => {
    const { project: created } = await call("POST", projects, { json: { name: "故事战役" }, status: 201 })
    const params = { projectId: created.id }

    // 未导入 → 空态（不读仓库或任何外部目录）。
    const empty = await call("GET", story, { params })
    assert.deepEqual(empty.source.chapters, [])

    // 导入章节 JSON：建立项目内源目录 <projectId>/story/captions。
    const imported = await call("POST", `${story}/import`, {
      params,
      json: {
        files: storyChapters.map((chapter, index) => ({
          name: `ch${String(index + 1).padStart(2, "0")}.json`,
          text: JSON.stringify(chapter),
        })),
      },
    })
    assert.equal(imported.imported, storyChapters.length)
    assert.ok(imported.source.root.endsWith(join("story", "captions")), `root 应指向项目内源目录：${imported.source.root}`)

    // 首读：虚拟信封（revision 0）+ 源章节与派生连线（顺序 / 选项 / 路线）。
    const first = await call("GET", story, { params })
    assert.equal(first.revision, 0)
    assert.deepEqual(first.document, { positions: {}, edges: [], flows: [] })
    assert.deepEqual(first.source.chapters.map(({ id }) => id), ["ch01", "ch02", "ch03"])
    const kinds = first.source.derivedEdges.map(({ kind }) => kind).sort()
    assert.deepEqual([...new Set(kinds)], ["choice", "route", "sequence"])

    // 首存（revision 0 → 1）：节点坐标 + 手绘跨章连线（补数据里没有的章间主线）。
    const document = {
      positions: { ch01_pre_battle: { x: 0, y: 40 }, ch02_branch_a: { x: 320, y: 160 } },
      edges: [{ id: "e1", from: "ch02_branch_a", to: "ch03_pre_battle", label: "路线延续" }],
      flows: [{
        id: "main", name: "主线",
        nodes: [{ id: "n1", kind: "chapter", refId: "ch01", position: { x: 0, y: 0 } }],
        edges: [],
      }],
    }
    const saved = await call("PUT", story, { params, json: { revision: first.revision, document } })
    assert.equal(saved.revision, 1)
    assert.deepEqual(saved.document, document)

    const reread = await call("GET", story, { params })
    assert.equal(reread.revision, 1)
    assert.deepEqual(reread.document, document)

    // 修订自增与 409 乐观锁。
    const updated = await call("PUT", story, { params, json: { revision: 1, document: { ...document, edges: [] } } })
    assert.equal(updated.revision, 2)
    const stale = await call("PUT", story, { params, json: { revision: 1, document: { edges: [] } }, status: 409 })
    assert.equal(stale.revision, 2)

    // 校验失败：手绘连线指向不存在的幕。
    const invalid = await call("PUT", story, { params, json: { revision: 2, document: { edges: [{ id: "e9", from: "ghost", to: "ch01_pre_battle" }] } }, status: 400 })
    assert.equal(invalid.path, "document.edges[0].from")

    // 源编辑：PATCH 章节标题 / 舞台名（fingerprint 乐观锁，写回项目源目录 JSON）。
    const chapterPatch = await call("PATCH", `${story}/chapters/:chapterId`, {
      params: { ...params, chapterId: "ch01" },
      json: { fingerprint: first.source.fingerprint, title: "第一章 · 起点（修订）", stageName: "bridge" },
    })
    assert.equal(chapterPatch.source.chapters.find(({ id }) => id === "ch01").title, "第一章 · 起点（修订）")

    // 章节详情：GET 原始 JSON（含 lines / speakers，GET story 的聚合里没有）。
    const detail = await call("GET", `${story}/chapters/:chapterId`, { params: { ...params, chapterId: "ch01" } })
    assert.equal(detail.chapter.chapter_title, "第一章 · 起点（修订）")
    assert.equal(detail.chapter.scenes[0].lines.length, 0)
    await call("GET", `${story}/chapters/:chapterId`, { params: { ...params, chapterId: "ch99" }, status: 404 })

    // 源编辑：PATCH 幕标题 / 触发器；旧指纹随后 → 409。
    const scenePatch = await call("PATCH", `${story}/scenes/:sceneId`, {
      params: { ...params, sceneId: "ch01_post_battle" },
      json: { fingerprint: chapterPatch.source.fingerprint, title: "第二幕 · 战后（新）" },
    })
    const scene = scenePatch.source.chapters.find(({ id }) => id === "ch01").scenes.find(({ id }) => id === "ch01_post_battle")
    assert.equal(scene.title, "第二幕 · 战后（新）")
    await call("PATCH", `${story}/chapters/:chapterId`, {
      params: { ...params, chapterId: "ch01" },
      json: { fingerprint: first.source.fingerprint, title: "过期写入" },
      status: 409,
    })

    // 增量导入：新文件并入已有项目源目录，同名文件覆盖。
    const appended = await call("POST", `${story}/import`, {
      params,
      json: {
        files: [
          {
            name: "ch90.json",
            text: JSON.stringify({ chapter_id: "ch90", chapter_title: "番外 · 客栈", scenes: [{ id: "ch90_intro", title: "序幕", lines: [{ speaker: "narrator", text: "风雪夜。" }] }] }),
          },
        ],
      },
    })
    assert.equal(appended.imported, 1)
    assert.deepEqual(appended.source.chapters.map(({ id }) => id), ["ch01", "ch02", "ch03", "ch90"])
    await call("POST", `${story}/import`, { params, json: { files: [] }, status: 400 })
    await call("POST", `${story}/import`, { params, json: { files: [{ name: "a.txt", text: "{}" }] }, status: 400 })
    await call("POST", `${story}/import`, { params, json: { files: [{ name: "a.json", text: "not-json" }] }, status: 400 })
  }, { access: "local" })
})

test("CLI lists built-in stages and downloads a fixture preview image", async (t) => {
  const seedContentRoot = await fixtureDirectory(t)
  const bg = join(seedContentRoot, "bg")
  await mkdir(bg)
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=", "base64")
  await writeFile(join(bg, "battle_flower_meadow.png"), png)

  await withCliServer(t, async ({ call, root }) => {
    const { backdrops } = await call("GET", "/api/v1/stages")
    const meadow = backdrops.find(({ id }) => id === "flower_meadow")
    assert.equal(meadow.hasImage, true)
    assert.deepEqual(meadow.allyCells[0], [-4, 0])
    assert.deepEqual(meadow.enemyCells[0], [4, 0])
    assert.equal(backdrops.find(({ id }) => id === "original").hasImage, false)
    const imageRoute = "/api/v1/stages/:id/image"
    const image = await call("GET", imageRoute, { params: { id: meadow.id }, output: join(root, "preview.png") })
    assert.equal(image.contentType, "image/png")
    assert.equal(image.bytes, png.length)
    assert.deepEqual(await readFile(image.file), png)
    const missingPath = join(root, "missing.png")
    const missing = await call("GET", imageRoute, { params: { id: "original" }, output: missingPath, status: 404 })
    assert.equal(typeof missing.error, "string")
    await assert.rejects(readFile(missingPath), { code: "ENOENT" })
  }, { seedContentRoot })
})
