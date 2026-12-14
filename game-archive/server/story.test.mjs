import { storeBlob, upsertAsset } from "./assets.mjs"
import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { campaignOpening } from "./story.mjs"
import { createApp } from "./app.mjs"

// story.test.mjs — 故事分支工作区 API 契约：虚拟信封（revision 0）首读、
// 首次保存（0 → 1）、修订自增与 409 乐观锁、源章节/派生连线随 GET 返回、
// 档案校验（未知幕/未知键/坐标形状）、未知项目 404、未导入空态、
// PATCH 源编辑（章节/幕写回 JSON、fingerprint 乐观锁与 409/404/400）。
// 源目录固定为项目内 <mapsRoot>/<projectId>/story/captions（seedStorySource
// 直接落盘模拟导入结果；禁止读取仓库 story/captions）。

const chaptersFixture = [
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
        choices: [
          { id: "choice_a", label: "放行", next_scene: "ch02_branch_a", effects: { next_chapter: "ch03" } },
        ],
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

async function startStudio(t, launchStoryPreview) {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-story-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const mapsRoot = join(directory, "maps")
  const resourcesRoot = join(directory, "resources")
  const server = createApp({ database: join(directory, "projects.json"), mapsRoot, resourcesRoot, launchStoryPreview }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const stop = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  t.after(() => stop())
  return { base, mapsRoot, resourcesRoot }
}

// 把 fixture 章节直接落盘到项目源目录（等价于导入完成后的状态），返回源目录路径。
async function seedStorySource(mapsRoot, projectId, fixture = chaptersFixture) {
  const sourceRoot = join(mapsRoot, projectId, "story", "captions")
  await mkdir(sourceRoot, { recursive: true })
  for (const [index, chapter] of fixture.entries()) {
    await writeFile(join(sourceRoot, `ch${String(index + 1).padStart(2, "0")}.json`), JSON.stringify(chapter))
  }
  return sourceRoot
}

function request(base, method, path, body) {
  return fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function createProject(base) {
  const response = await request(base, "POST", "/api/v1/projects", { name: "灰谷", description: "故事 API 测试" })
  assert.equal(response.status, 201)
  const { project } = await response.json()
  return project.id
}

test("序章沿连线收集第一章，遇地图停止，不按分组数组顺序串播", async t => {
  const { base, mapsRoot, resourcesRoot } = await startStudio(t)
  const projectId = await createProject(base)
  await seedStorySource(mapsRoot, projectId)
  const intro = { id: "intro", nodes: [{ kind: "scene", refId: "ch01_pre_battle" }], transitions: [{ to: "first" }] }
  const first = { id: "first", nodes: [{ kind: "scene", refId: "ch02_pre_battle" }, { kind: "map", refId: "map" }], transitions: [{ to: "later" }] }
  const later = { id: "later", nodes: [{ kind: "scene", refId: "unused" }] }
  await writeFile(join(mapsRoot, projectId, "story.json"), JSON.stringify({ document: { flows: [intro, later, first] } }))
  const { opening } = campaignOpening(mapsRoot, resourcesRoot, projectId)
  assert.deepEqual(opening.nextFlows, [first])
  assert.deepEqual(opening.chapters.map(c => c.chapter_id), ["ch01", "ch02"])
})

test("故事试玩保存视频引用，按修订启动整组或单个节点", async (t) => {
  const launches = []
  const { base, mapsRoot, resourcesRoot } = await startStudio(t, async (payload) => launches.push(payload))
  const projectId = await createProject(base)
  await seedStorySource(mapsRoot, projectId)
  const projectResources = join(resourcesRoot, projectId)
  await mkdir(join(projectResources, "videos"), { recursive: true })
  const refId = "videos/开场.ogv"
  const videoFile = join(projectResources, refId)
  await writeFile(videoFile, "fixture")
  const otherProject = await createProject(base)
  const otherVideo = join(resourcesRoot, otherProject, "outside.ogv")
  await mkdir(join(resourcesRoot, otherProject))
  await writeFile(otherVideo, "fixture")
  await symlink(otherVideo, join(projectResources, "escape.ogv"), "file")

  const api = `/api/v1/projects/${projectId}/story`
  const position = { x: 0, y: 0 }
  const video = { id: "intro", kind: "video", refId, position }
  const dialogue = { id: "talk", kind: "scene", refId: "ch02_pre_battle", position }
  const flow = {
    id: "flow1", name: "开场", nodes: [video, dialogue], edges: [{ id: "next", from: "intro", to: "talk" }],
  }
  for (const invalid of ["escape.ogv", `../${otherProject}/outside.ogv`, "videos/missing.ogv", "videos/开场.mp4"]) {
    const response = await request(base, "PUT", api, { revision: 0, document: { flows: [{ ...flow, nodes: [{ ...video, refId: invalid }, dialogue] }] } })
    assert.equal(response.status, 400)
    assert.equal((await response.json()).path, "document.flows[0].nodes[0].refId")
  }
  const saved = await request(base, "PUT", api, { revision: 0, document: { flows: [flow] } })
  assert.equal(saved.status, 200)
  assert.deepEqual((await saved.json()).document.flows, [flow])
  const play = (revision, nodeId) => request(base, "POST", `${api}/play`, { revision, flowId: flow.id, nodeId })
  assert.equal((await play(0)).status, 409)
  assert.equal((await play(1, "bad-node")).status, 400)
  assert.equal(launches.length, 0)

  assert.equal((await play(1)).status, 204)
  assert.deepEqual(launches[0], {
    flow,
    chapters: [{ ...chaptersFixture[1], scenes: [chaptersFixture[1].scenes[0]] }],
    videos: { [refId]: await realpath(videoFile) },
  })
  const packaged = campaignOpening(mapsRoot, resourcesRoot, projectId)
  assert.deepEqual(packaged.opening.flow, flow)
  assert.deepEqual(packaged.opening.chapters, launches[0].chapters)
  assert.equal(packaged.opening.videos[refId], packaged.files[0].path)
  assert.match(packaged.files[0].path, /^campaign\/videos\/[a-f0-9]{64}\.ogv$/)
  assert.equal(packaged.blobs[0].bytes.toString(), "fixture")
  await writeFile(videoFile, "updated")
  assert.notEqual(campaignOpening(mapsRoot, resourcesRoot, projectId).fingerprint, packaged.fingerprint)
  await rm(videoFile)
  assert.equal((await play(1)).status, 400)
  assert.equal((await play(1, "talk")).status, 204)
  assert.equal(launches[1].nodeId, "talk")
  assert.deepEqual(launches[1].videos, {})
})

test("故事档案：虚拟信封首读 → 首存（0→1）→ 修订自增与 409 乐观锁", async (t) => {
  const { base, mapsRoot } = await startStudio(t)
  const projectId = await createProject(base)
  await seedStorySource(mapsRoot, projectId)

  const first = await (await request(base, "GET", `/api/v1/projects/${projectId}/story`)).json()
  assert.equal(first.revision, 0)
  assert.equal(first.updatedAt, null)
  assert.deepEqual(first.document, { positions: {}, edges: [], flows: [] })
  assert.ok(first.source.root.startsWith(join(mapsRoot, projectId)), "源目录必须在项目内")
  assert.deepEqual(first.source.chapters.map(({ id }) => id), ["ch01", "ch02", "ch03"])
  assert.ok(first.source.derivedEdges.some((edge) => edge.kind === "sequence"))
  assert.ok(first.source.derivedEdges.some((edge) => edge.kind === "choice"))
  assert.ok(first.source.derivedEdges.some((edge) => edge.kind === "route" && edge.to === "ch03_pre_battle"))

  const document = {
    positions: { ch01_pre_battle: { x: 12, y: -4 }, ch02_branch_a: { x: 260, y: 96 } },
    edges: [{ id: "e1", from: "ch02_branch_a", to: "ch03_pre_battle", label: "路线延续" }],
  }
  const created = await request(base, "PUT", `/api/v1/projects/${projectId}/story`, { revision: 0, document })
  assert.equal(created.status, 200)
  const createdBody = await created.json()
  assert.equal(createdBody.revision, 1)
  assert.deepEqual(createdBody.document, { ...document, flows: [] })

  const reread = await (await request(base, "GET", `/api/v1/projects/${projectId}/story`)).json()
  assert.equal(reread.revision, 1)
  assert.equal(reread.updatedAt, createdBody.updatedAt)
  assert.deepEqual(reread.document, { ...document, flows: [] })

  // 并发首写：另一方仍携带 revision 0 → 409 带当前修订。
  const staleCreate = await request(base, "PUT", `/api/v1/projects/${projectId}/story`, { revision: 0, document: { edges: [] } })
  assert.equal(staleCreate.status, 409)
  assert.equal((await staleCreate.json()).revision, 1)

  // 正常更新：携带当前修订 → 自增。
  const updated = await request(base, "PUT", `/api/v1/projects/${projectId}/story`, { revision: 1, document: { ...document, edges: [] } })
  assert.equal((await updated.json()).revision, 2)
})

test("故事流程：旧信封兼容、组内分支保存、同项目地图引用与独立删除", async (t) => {
  const { base, mapsRoot } = await startStudio(t)
  const projectId = await createProject(base)
  const projectUrl = `/api/v1/projects/${projectId}`
  const url = `${projectUrl}/story`
  await seedStorySource(mapsRoot, projectId)
  const path = join(mapsRoot, projectId, "story.json")
  const legacy = { positions: { ch01_pre_battle: { x: 12, y: 34 } }, edges: [] }
  const original = JSON.stringify({ revision: 4, updatedAt: "2026-06-01T00:00:00.000Z", document: legacy })
  await writeFile(path, original)
  const before = await (await request(base, "GET", url)).json()
  assert.equal(before.revision, 4)
  assert.deepEqual(before.document, { ...legacy, flows: [] })
  assert.equal(await readFile(path, "utf8"), original)

  const mapResponse = await request(base, "POST", `${projectUrl}/maps`, { document: {
    id: "map1", name: "地图", rows: ["...", ".f.", "..."],
    playerUnits: [{ class: "swordsman", name: "罗兰", level: 3, x: 0, y: 1 }],
    enemyUnits: [{ class: "berserker", name: "血斧", level: 3, x: 2, y: 1 }],
  } })
  const { id: mapId, error } = await mapResponse.json()
  assert.equal(mapResponse.status, 201, error)
  const flow = {
    id: "main", name: "主线", nodes: [
      { id: "start", kind: "chapter", refId: "ch01", position: { x: 0, y: 0 } },
      { id: "battle", kind: "map", refId: mapId, position: { x: 200, y: 0 } },
      { id: "detour", kind: "scene", refId: "ch02_branch_a", position: { x: 200, y: 140 } },
    ], edges: [
      { id: "e1", from: "start", to: "battle" },
      { id: "e2", from: "start", to: "detour", label: "绕路" },
    ],
  }
  const document = { ...legacy, flows: [flow, { id: "extra", name: "番外", nodes: [], edges: [] }] }
  const saved = await request(base, "PUT", url, { revision: 4, document })
  assert.equal(saved.status, 200)
  assert.equal((await saved.json()).revision, 5)
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")).document, document)
  assert.deepEqual((await (await request(base, "GET", url)).json()).document, document)

  const imported = await request(base, "POST", `${url}/import`, { files: [{ name: "extra.json", text: '{"chapter_id":"extra","scenes":[]}' }] })
  assert.equal(imported.status, 200)
  assert.deepEqual((await imported.json()).document, document)

  const otherProjectId = await createProject(base)
  const foreignMap = await request(base, "PUT", `/api/v1/projects/${otherProjectId}/story`, {
    revision: 0, document: { flows: [{ ...flow, nodes: [flow.nodes[1]], edges: [] }] },
  })
  assert.equal(foreignMap.status, 400)
  assert.equal((await foreignMap.json()).path, "document.flows[0].nodes[0].refId")

  const staleDelete = await request(base, "PUT", url, { revision: 4, document: { ...legacy, flows: [] } })
  assert.equal(staleDelete.status, 409)
  const legacyUpdate = await request(base, "PUT", url, { revision: 5, document: legacy })
  assert.equal(legacyUpdate.status, 200)
  assert.deepEqual((await legacyUpdate.json()).document, document)
  const deleteExtra = await request(base, "PUT", url, { revision: 6, document: { ...legacy, flows: [flow] } })
  assert.deepEqual((await deleteExtra.json()).document.flows, [flow])
  const clearFlows = await request(base, "PUT", url, { revision: 7, document: { ...legacy, flows: [] } })
  assert.deepEqual((await clearFlows.json()).document, { ...legacy, flows: [] })
})

test("故事档案校验：revision 形状、未知键、未知幕、坐标/连线形状", async (t) => {
  const { base, mapsRoot } = await startStudio(t)
  const projectId = await createProject(base)
  await seedStorySource(mapsRoot, projectId)
  const url = `/api/v1/projects/${projectId}/story`

  for (const [body, path] of [
    [{ document: { edges: [] } }, "revision"],
    [{ revision: -1, document: { edges: [] } }, "revision"],
    [{ revision: 0.5, document: { edges: [] } }, "revision"],
    [{ revision: 0, document: { note: 1 } }, "document.note"],
    [{ revision: 0, document: { positions: { ch99: { x: 0, y: 0 } } } }, "document.positions.ch99"],
    [{ revision: 0, document: { positions: { ch01_pre_battle: { x: "0", y: 0 } } } }, "document.positions.ch01_pre_battle.x"],
    [{ revision: 0, document: { edges: [{ id: "e1", from: "ghost", to: "ch01_pre_battle" }] } }, "document.edges[0].from"],
    [{ revision: 0, document: { edges: [{ id: "e1", from: "ch01_pre_battle", to: "ch01_pre_battle" }] } }, "document.edges[0].from"],
    [{ revision: 0, document: { edges: "nope" } }, "document.edges"],
  ]) {
    const response = await request(base, "PUT", url, body)
    assert.equal(response.status, 400, JSON.stringify(body))
    const payload = await response.json()
    assert.equal(payload.path, path, JSON.stringify(body))
  }

  // 校验失败不落盘：仍是虚拟信封。
  const reread = await (await request(base, "GET", url)).json()
  assert.equal(reread.revision, 0)
})

test("故事未导入 → 空章节空态；未知项目 404", async (t) => {
  // 不 seed：项目内源目录不存在即空态（没有任何回退目录）。
  const { base } = await startStudio(t)
  const projectId = await createProject(base)
  const url = `/api/v1/projects/${projectId}/story`

  const empty = await (await request(base, "GET", url)).json()
  assert.deepEqual(empty.source.chapters, [])
  assert.deepEqual(empty.source.derivedEdges, [])
  assert.ok(empty.source.root.endsWith(join("story", "captions")))
  // 空源下保存任何手绘连线都会因幕不存在而拒绝；清空档案仍可保存。
  const saved = await request(base, "PUT", url, { revision: 0, document: { positions: {}, edges: [] } })
  assert.equal((await saved.json()).revision, 1)

  const missing = await request(base, "GET", "/api/v1/projects/1f2e3d4c-5b6a-4c9d-8e7f-0a1b2c3d4e5f/story")
  assert.equal(missing.status, 404)
  const badWrite = await request(base, "PUT", "/api/v1/projects/not-a-uuid/story", { revision: 0, document: { edges: [] } })
  assert.equal(badWrite.status, 404)
})

test("故事源热更新：编辑源文件后 GET 立即反映（无需重启）", async (t) => {
  const { base, mapsRoot } = await startStudio(t)
  const projectId = await createProject(base)
  const storyRoot = await seedStorySource(mapsRoot, projectId)
  const url = `/api/v1/projects/${projectId}/story`

  const before = await (await request(base, "GET", url)).json()
  assert.equal(before.source.chapters.length, 3)

  await writeFile(join(storyRoot, "ch04.json"), JSON.stringify({
    chapter_id: "ch04",
    chapter_title: "第四章 · 新章",
    stage_name: "hill",
    scenes: [{ id: "ch04_pre_battle", title: "第一幕 · 新章", trigger: "pre_battle", lines: [] }],
  }))
  const after = await (await request(base, "GET", url)).json()
  assert.equal(after.source.chapters.length, 4)
  assert.ok(after.source.chapters.some(({ id }) => id === "ch04"))
})

test("故事源编辑：PATCH 章节与幕（fingerprint 乐观锁、写回源文件）", async (t) => {
  const { base, mapsRoot } = await startStudio(t)
  const projectId = await createProject(base)
  const storyRoot = await seedStorySource(mapsRoot, projectId)
  const url = `/api/v1/projects/${projectId}/story`

  const before = await (await request(base, "GET", url)).json()
  assert.equal(typeof before.source.fingerprint, "string")
  assert.notEqual(before.source.fingerprint.length, 0)

  // 编辑章节：标题 + 舞台名写回 ch02.json，choices 等其余字段保留。
  const patchedChapter = await request(base, "PATCH", `${url}/chapters/ch02`, {
    fingerprint: before.source.fingerprint,
    title: "第二章 · 分岔（修订）",
    stageName: "fortress",
  })
  assert.equal(patchedChapter.status, 200)
  const chapterBody = await patchedChapter.json()
  assert.equal(chapterBody.source.chapters.find(({ id }) => id === "ch02")?.title, "第二章 · 分岔（修订）")
  assert.equal(chapterBody.source.chapters.find(({ id }) => id === "ch02")?.stageName, "fortress")
  assert.notEqual(chapterBody.source.fingerprint, before.source.fingerprint)
  const rawChapter = JSON.parse(await readFile(join(storyRoot, "ch02.json"), "utf8"))
  assert.equal(rawChapter.chapter_title, "第二章 · 分岔（修订）")
  assert.equal(rawChapter.stage_name, "fortress")
  assert.equal(rawChapter.scenes[0].choices[0].id, "choice_a")

  // 章节详情：GET 原始 JSON（含 lines / choices 全字段）；未知章节 404。
  const detail = await request(base, "GET", `${url}/chapters/ch02`)
  assert.equal(detail.status, 200)
  const detailBody = await detail.json()
  assert.equal(detailBody.chapter.chapter_title, "第二章 · 分岔（修订）")
  assert.equal(detailBody.chapter.scenes[0].id, "ch02_pre_battle")
  assert.equal(detailBody.chapter.scenes[0].lines.length, 1)
  assert.equal(detailBody.chapter.scenes[0].choices[0].next_scene, "ch02_branch_a")
  assert.equal((await request(base, "GET", `${url}/chapters/ch99`)).status, 404)

  // 编辑幕：标题 + 触发器写回，台词行数不动。
  const fingerprint2 = chapterBody.source.fingerprint
  const patchedScene = await request(base, "PATCH", `${url}/scenes/ch02_pre_battle`, {
    fingerprint: fingerprint2,
    title: "第一幕 · 抉择（新）",
    trigger: "pre_battle_v2",
  })
  assert.equal(patchedScene.status, 200)
  const sceneBody = await patchedScene.json()
  const scene = sceneBody.source.chapters.find(({ id }) => id === "ch02").scenes.find(({ id }) => id === "ch02_pre_battle")
  assert.equal(scene.title, "第一幕 · 抉择（新）")
  assert.equal(scene.trigger, "pre_battle_v2")
  assert.equal(scene.lineCount, 1)
  const rawScene = JSON.parse(await readFile(join(storyRoot, "ch02.json"), "utf8"))
  assert.equal(rawScene.scenes[0].title, "第一幕 · 抉择（新）")
  assert.equal(rawScene.scenes[0].trigger, "pre_battle_v2")

  // 旧指纹 → 409 带服务端最新指纹（幕编辑后指纹已再次变化）。
  const fingerprint3 = sceneBody.source.fingerprint
  const stale = await request(base, "PATCH", `${url}/chapters/ch02`, {
    fingerprint: before.source.fingerprint,
    title: "过期写入",
  })
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).fingerprint, fingerprint3)

  // 未知章节 / 幕 → 404；空标题与超长舞台名 → 400。
  assert.equal((await request(base, "PATCH", `${url}/chapters/ch99`, { fingerprint: fingerprint3, title: "x" })).status, 404)
  assert.equal((await request(base, "PATCH", `${url}/scenes/ghost_scene`, { fingerprint: fingerprint3, title: "x" })).status, 404)
  const badTitle = await request(base, "PATCH", `${url}/chapters/ch02`, { fingerprint: fingerprint3, title: "  " })
  assert.equal(badTitle.status, 400)
  assert.equal((await badTitle.json()).path, "title")
  const longStage = await request(base, "PATCH", `${url}/chapters/ch02`, {
    fingerprint: fingerprint3,
    title: "合法标题",
    stageName: "x".repeat(121),
  })
  assert.equal(longStage.status, 400)
  assert.equal((await longStage.json()).path, "stageName")

  // 缺 fingerprint → 400；未知项目 → 404。
  assert.equal((await request(base, "PATCH", `${url}/chapters/ch02`, { title: "合法标题" })).status, 400)
  assert.equal((await request(base, "PATCH", "/api/v1/projects/1f2e3d4c-5b6a-4c9d-8e7f-0a1b2c3d4e5f/story/chapters/ch01", {
    fingerprint: fingerprint3,
    title: "x",
  })).status, 404)
})

test("故事源导入：导入本地 JSON 建立项目源目录，编辑作用于项目拷贝", async (t) => {
  const { base, mapsRoot } = await startStudio(t)
  const projectId = await createProject(base)
  const url = `/api/v1/projects/${projectId}/story`

  // 导入前：未导入 → 空态（不读任何外部目录）。
  const before = await (await request(base, "GET", url)).json()
  assert.deepEqual(before.source.chapters, [])

  // 导入两个章节（同名再导一次即覆盖，验证以最后一次为准）。
  const importedChapter = {
    chapter_id: "ch01",
    chapter_title: "第一章 · 导入版",
    stage_name: "tavern",
    speakers: { innkeeper: { name: "客栈老板", color: "#b45309" } },
    scenes: [{ id: "ch01_intro", title: "序幕 · 风雪", trigger: "pre_battle", lines: [{ speaker: "innkeeper", text: "客官，打尖还是住店？" }] }],
  }
  const otherChapter = { chapter_id: "ch90", chapter_title: "番外 · 客栈", scenes: [{ id: "ch90_intro", title: "序幕", lines: [] }] }
  const imported = await request(base, "POST", `${url}/import`, {
    files: [
      { name: "ch01.json", text: JSON.stringify(importedChapter, null, 2) },
      { name: "ch90.json", text: JSON.stringify(otherChapter) },
    ],
  })
  assert.equal(imported.status, 200)
  const importBody = await imported.json()
  assert.equal(importBody.imported, 2)
  assert.deepEqual(importBody.source.chapters.map(({ id }) => id), ["ch01", "ch90"])
  assert.equal(importBody.source.root, join(mapsRoot, projectId, "story", "captions"), "源目录必须是项目内导入目录")
  assert.equal(importBody.source.chapters.find(({ id }) => id === "ch01").title, "第一章 · 导入版")

  // GET / 详情也读项目目录：能看到导入的台词与 speakers。
  const detail = await (await request(base, "GET", `${url}/chapters/ch01`)).json()
  assert.equal(detail.chapter.chapter_title, "第一章 · 导入版")
  assert.equal(detail.chapter.scenes[0].lines[0].speaker, "innkeeper")

  // 编辑作用于项目拷贝。
  const patch = await request(base, "PATCH", `${url}/chapters/ch01`, {
    fingerprint: importBody.source.fingerprint,
    title: "第一章 · 导入版（改）",
  })
  assert.equal(patch.status, 200)
  const projectCopy = JSON.parse(await readFile(join(importBody.source.root, "ch01.json"), "utf8"))
  assert.equal(projectCopy.chapter_title, "第一章 · 导入版（改）")

  // 校验失败分支：空 files / 非 .json / 非法 JSON / 非对象 JSON；未知项目 404。
  assert.equal((await request(base, "POST", `${url}/import`, { files: [] })).status, 400)
  assert.equal((await request(base, "POST", `${url}/import`, { files: [{ name: "a.txt", text: "{}" }] })).status, 400)
  assert.equal((await request(base, "POST", `${url}/import`, { files: [{ name: "../escape.json", text: "not-json" }] })).status, 400)
  assert.equal((await request(base, "POST", `${url}/import`, { files: [{ name: "a.json", text: "[1,2]" }] })).status, 400)
  assert.equal((await request(base, "POST", "/api/v1/projects/1f2e3d4c-5b6a-4c9d-8e7f-0a1b2c3d4e5f/story/import", {
    files: [{ name: "a.json", text: "{}" }],
  })).status, 404)
})

test("逐句换景保存到项目章节，保留其他行，防止过期写入并同步预览", async t => {
  const launches = []
  const { base, mapsRoot } = await startStudio(t, async payload => launches.push(payload))
  const projectId = await createProject(base)
  const root = join(mapsRoot, "..", "assets")
  const sha256 = "b".repeat(64)
  storeBlob(root, sha256, Buffer.from("fixture"))
  upsertAsset(root, projectId, { id: "hill", kind: "dialogue_background", sha256 })
  upsertAsset(root, projectId, { id: "tree", kind: "plant", sha256 })
  const sceneId = "ch01_pre_battle"
  const first = { text: "开场", background: "camp" }
  const second = { text: "登高", speaker: "hero", voice_slot: "question" }
  await seedStorySource(mapsRoot, projectId, [{ chapter_id: "ch01", scenes: [{ id: sceneId, lines: [first, second] }] }])
  const api = `/api/v1/projects/${projectId}/story`
  const flow = { id: "intro", name: "开场", nodes: [{ id: "talk", kind: "scene", refId: sceneId, position: { x: 0, y: 0 } }], edges: [] }
  assert.equal((await request(base, "PUT", api, { revision: 0, document: { flows: [flow] } })).status, 200)
  const chapter = api + "/chapters/ch01"
  const patch = (background, expectedLine = second, transition) => request(base, "PATCH", chapter + "/background", { sceneId, index: 1, expectedLine, background, transition })
  assert.equal((await patch("tree")).status, 400)
  const transition = { type: "fade_black", duration_ms: 800 }
  assert.equal((await patch("hill", second, { ...transition, duration_ms: 0 })).status, 400)
  assert.equal((await patch("hill", second, { ...transition, type: "unknown" })).status, 400)
  assert.equal((await patch("hill", second, transition)).status, 204)
  assert.equal((await patch(null)).status, 409)
  const changed = { ...second, background: "hill", transition }
  const lines = async () => (await (await request(base, "GET", chapter)).json()).chapter.scenes[0].lines
  assert.deepEqual(await lines(), [first, changed])
  assert.equal((await request(base, "POST", api + "/play", { revision: 1, flowId: "intro" })).status, 204)
  assert.deepEqual(launches[0].chapters[0].scenes[0].lines, [first, changed])
  assert.equal(launches[0].backgrounds.hill, join(root, "blobs", "bb", sha256))
  assert.equal((await patch("hill", changed, null)).status, 204)
  const cut = { ...second, background: "hill" }
  assert.deepEqual(await lines(), [first, cut])
  assert.equal((await patch("hill", cut, transition)).status, 204)
  assert.equal((await patch(null, changed)).status, 204)
  assert.deepEqual(await lines(), [first, second])
})
