import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createApp } from "./app.mjs"

// story.test.mjs — 故事分支工作区 API 契约：虚拟信封（revision 0）首读、
// 首次保存（0 → 1）、修订自增与 409 乐观锁、源章节/派生连线随 GET 返回、
// 档案校验（未知幕/未知键/坐标形状）、未知项目 404、源目录缺失空态。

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

async function storyFixtureRoot(t) {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-story-src-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  for (const [index, chapter] of chaptersFixture.entries()) {
    await writeFile(join(directory, `ch${String(index + 1).padStart(2, "0")}.json`), JSON.stringify(chapter))
  }
  return directory
}

async function startStudio(t, storyRoot) {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-story-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const server = createApp({ database: join(directory, "projects.json"), storyRoot }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const stop = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  t.after(() => stop())
  return base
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

test("故事档案：虚拟信封首读 → 首存（0→1）→ 修订自增与 409 乐观锁", async (t) => {
  const base = await startStudio(t, await storyFixtureRoot(t))
  const projectId = await createProject(base)

  const first = await (await request(base, "GET", `/api/v1/projects/${projectId}/story`)).json()
  assert.equal(first.revision, 0)
  assert.equal(first.updatedAt, null)
  assert.deepEqual(first.document, { positions: {}, edges: [] })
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
  assert.deepEqual(createdBody.document, document)

  const reread = await (await request(base, "GET", `/api/v1/projects/${projectId}/story`)).json()
  assert.equal(reread.revision, 1)
  assert.equal(reread.updatedAt, createdBody.updatedAt)
  assert.deepEqual(reread.document, document)

  // 并发首写：另一方仍携带 revision 0 → 409 带当前修订。
  const staleCreate = await request(base, "PUT", `/api/v1/projects/${projectId}/story`, { revision: 0, document: { edges: [] } })
  assert.equal(staleCreate.status, 409)
  assert.equal((await staleCreate.json()).revision, 1)

  // 正常更新：携带当前修订 → 自增。
  const updated = await request(base, "PUT", `/api/v1/projects/${projectId}/story`, { revision: 1, document: { ...document, edges: [] } })
  assert.equal((await updated.json()).revision, 2)
})

test("故事档案校验：revision 形状、未知键、未知幕、坐标/连线形状", async (t) => {
  const base = await startStudio(t, await storyFixtureRoot(t))
  const projectId = await createProject(base)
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

test("故事源目录缺失 → 空章节空态；未知项目 404", async (t) => {
  // 显式指向不存在的目录（缺省回退会命中真实仓库 story/captions）。
  const base = await startStudio(t, join(tmpdir(), "game-archive-story-missing"))
  const projectId = await createProject(base)
  const url = `/api/v1/projects/${projectId}/story`

  const empty = await (await request(base, "GET", url)).json()
  assert.deepEqual(empty.source.chapters, [])
  assert.deepEqual(empty.source.derivedEdges, [])
  // 空源下保存任何手绘连线都会因幕不存在而拒绝；清空档案仍可保存。
  const saved = await request(base, "PUT", url, { revision: 0, document: { positions: {}, edges: [] } })
  assert.equal((await saved.json()).revision, 1)

  const missing = await request(base, "GET", "/api/v1/projects/1f2e3d4c-5b6a-4c9d-8e7f-0a1b2c3d4e5f/story")
  assert.equal(missing.status, 404)
  const badWrite = await request(base, "PUT", "/api/v1/projects/not-a-uuid/story", { revision: 0, document: { edges: [] } })
  assert.equal(badWrite.status, 404)
})

test("故事源热更新：编辑源文件后 GET 立即反映（无需重启）", async (t) => {
  const storyRoot = await storyFixtureRoot(t)
  const base = await startStudio(t, storyRoot)
  const projectId = await createProject(base)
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
