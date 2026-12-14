import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { defaultStoryDocument, deriveStoryEdges, readStoryChapters, storySceneIndex, validateStoryDocument } from "./storyGraph.mjs"

// storyGraph.test.mjs — 故事分支图纯逻辑契约：章节归一化、派生连线（顺序/选项/路线）、
// 档案文档校验（未知键、未知幕、坐标、连线形状）。

const chaptersFixture = [
  {
    chapter_id: "ch01",
    chapter_title: "第一章 · 起点",
    stage_name: "border",
    scenes: [
      { id: "ch01_pre_battle", title: "第一幕 · 开战", trigger: "pre_battle", lines: [] },
      { id: "ch01_post_battle", title: "第二幕 · 战后", trigger: "post_battle", lines: [{}, {}] },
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
          { id: "choice_b", label: "拦截", next_scene: null, effects: {} },
          { id: "choice_ghost", label: "断链", next_scene: "ch_missing_scene" },
          { id: "choice_route_only", label: "只跨章", effects: { next_chapter: "ch03" } },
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

test("readStoryChapters：目录排序、字段归一化、目录缺失与非法形状吞掉", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "story-graph-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  for (const [index, chapter] of chaptersFixture.entries()) {
    await writeFile(join(directory, `ch${String(index + 1).padStart(2, "0")}.json`), JSON.stringify(chapter))
  }
  await writeFile(join(directory, "readme.md"), "not json")
  const chapters = readStoryChapters(directory)
  assert.deepEqual(chapters.map(({ id }) => id), ["ch01", "ch02", "ch03"])
  assert.equal(chapters[0].title, "第一章 · 起点")
  assert.equal(chapters[0].stageName, "border")
  assert.equal(chapters[1].scenes[1].id, "ch02_branch_a")
  assert.equal(chapters[0].scenes[1].lineCount, 2)
  // 非法章（非对象）按空章兜底而不是抛错。
  await writeFile(join(directory, "zz_broken.json"), "[]")
  const withBroken = readStoryChapters(directory)
  assert.equal(withBroken.at(-1).id, "zz_broken")
  assert.deepEqual(withBroken.at(-1).scenes, [])
  // 目录缺失 → 空数组（新检出空态）。
  assert.deepEqual(readStoryChapters(join(directory, "missing")), [])
})

test("readStoryChapters：单文件损坏（非法 JSON）原样抛出", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "story-graph-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  await writeFile(join(directory, "ch01.json"), "{ not json")
  assert.throws(() => readStoryChapters(directory), SyntaxError)
})

test("storySceneIndex：幕 id 全局索引，重复 id 以先出现者为准", () => {
  const chapters = [
    { id: "a", title: "a", stageName: "", file: "a.json", scenes: [{ id: "s1", title: "s1", trigger: "", lineCount: 0, choices: [] }, { id: "s2", title: "s2", trigger: "", lineCount: 0, choices: [] }] },
    { id: "b", title: "b", stageName: "", file: "b.json", scenes: [{ id: "s2", title: "s2b", trigger: "", lineCount: 0, choices: [] }] },
  ]
  const index = storySceneIndex(chapters)
  assert.equal(index.size, 2)
  assert.equal(index.get("s2").chapterId, "a")
  assert.equal(index.get("s2").scene.title, "s2")
})

test("deriveStoryEdges：顺序 / 选项 / 路线三类派生与断链防御", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "story-graph-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  for (const [index, chapter] of chaptersFixture.entries()) {
    await writeFile(join(directory, `ch${String(index + 1).padStart(2, "0")}.json`), JSON.stringify(chapter))
  }
  const chapters = readStoryChapters(directory)
  const edges = deriveStoryEdges(chapters)
  const byId = new Map(edges.map((edge) => [edge.id, edge]))
  // 顺序边：章内相邻幕。
  assert.deepEqual(byId.get("sequence:ch01:0"), { id: "sequence:ch01:0", from: "ch01_pre_battle", to: "ch01_post_battle", kind: "sequence", label: null })
  assert.ok(byId.get("sequence:ch02:0"))
  // 选项边：choice_a → 分支幕；next_scene 指向不存在幕（choice_ghost）被丢弃。
  assert.equal(byId.get("choice:ch02_pre_battle:choice_a").to, "ch02_branch_a")
  assert.equal(byId.get("choice:ch02_pre_battle:choice_a").label, "放行")
  assert.ok(!byId.has("choice:ch02_pre_battle:choice_b"))
  assert.ok(!byId.has("choice:ch02_pre_battle:choice_ghost"))
  // 路线边：分支幕 → 目标章首幕（ch03 的 pre_battle）。
  assert.equal(byId.get("route:ch02_pre_battle:choice_a").from, "ch02_branch_a")
  assert.equal(byId.get("route:ch02_pre_battle:choice_a").to, "ch03_pre_battle")
  assert.ok(byId.get("route:ch02_pre_battle:choice_a").label.startsWith("→ ch03"))
  // 无 next_scene 的选项走选项幕本身作为路线边起点。
  assert.equal(byId.get("route:ch02_pre_battle:choice_route_only").from, "ch02_pre_battle")
  // 顺序边不出现在无后继幕的章尾。
  assert.ok(!byId.has("sequence:ch03:0"))
})

test("validateStoryDocument：未知键 / 未知幕 / 坐标与连线形状拒绝", () => {
  const chapters = [
    { id: "c1", title: "c1", stageName: "", file: "c1.json", scenes: [{ id: "s1", title: "s1", trigger: "", lineCount: 0, choices: [] }, { id: "s2", title: "s2", trigger: "", lineCount: 0, choices: [] }] },
  ]
  assert.equal(validateStoryDocument(defaultStoryDocument(), chapters), null)
  assert.deepEqual(validateStoryDocument({ positions: { s1: { x: 1, y: 2 } }, edges: [{ id: "e1", from: "s1", to: "s2", label: "主线" }] }, chapters), null)

  assert.deepEqual(validateStoryDocument({ extra: 1 }, chapters), { path: "document.extra", error: '未知字段 "extra"。' })
  assert.deepEqual(validateStoryDocument(null, chapters), { path: "document", error: "故事档案必须是 JSON 对象。" })
  assert.deepEqual(validateStoryDocument({ positions: { ghost: { x: 0, y: 0 } } }, chapters).path, "document.positions.ghost")
  assert.deepEqual(validateStoryDocument({ positions: { s1: { x: 1, z: 2 } } }, chapters).path, "document.positions.s1.z")
  assert.deepEqual(validateStoryDocument({ positions: { s1: { x: "1", y: 2 } } }, chapters).path, "document.positions.s1.x")
  assert.deepEqual(validateStoryDocument({ positions: { s1: { x: Number.NaN, y: 2 } } }, chapters).path, "document.positions.s1.x")

  assert.deepEqual(validateStoryDocument({ edges: [{ id: "e1", from: "s1", to: "ghost" }] }, chapters).path, "document.edges[0].to")
  assert.deepEqual(validateStoryDocument({ edges: [{ id: "e1", from: "s1", to: "s1" }] }, chapters).path, "document.edges[0].from")
  assert.deepEqual(validateStoryDocument({ edges: [{ id: "e1", from: "s1", to: "s2" }, { id: "e1", from: "s2", to: "s1" }] }, chapters).path, "document.edges[1].id")
  assert.deepEqual(validateStoryDocument({ edges: [{ id: "e1", from: "s1", to: "s2", label: "x".repeat(81) }] }, chapters).path, "document.edges[0].label")
  assert.deepEqual(validateStoryDocument({ edges: "nope" }, chapters).path, "document.edges")
  // label 可省略。
  assert.equal(validateStoryDocument({ edges: [{ id: "e1", from: "s1", to: "s2" }] }, chapters), null)
})

test("validateStoryDocument：流程支持多出边、同源复用，并严格校验组内引用", () => {
  const chapters = [{ id: "c1", scenes: [{ id: "s1" }] }]
  const chapter = { id: "start", kind: "chapter", refId: "c1", position: { x: 0, y: 0 } }
  const map = { id: "map", kind: "map", refId: "map1", position: { x: 20, y: 30 } }
  const scene = { id: "scene", kind: "scene", refId: "s1", position: { x: 50, y: 80 } }
  const e1 = { id: "e1", from: "start", to: "map" }
  const e2 = { id: "e2", from: "start", to: "scene", label: "分支" }
  const flow = { id: "f1", name: "主线", nodes: [chapter, map, scene, { ...map, id: "map-again" }], edges: [e1, e2] }
  const other = { id: "f2", name: "番外", nodes: [{ ...chapter, id: "only-here" }], edges: [] }
  const validate = flows => validateStoryDocument({ flows }, chapters, "document", { hasMap: id => id === "map1" })
  assert.equal(validate([flow, other]), null)
  assert.equal(validate([]), null)
  for (const [flows, path] of [
    [null, "flows"],
    [Array.from({ length: 65 }, () => flow), "flows"],
    [[flow, flow], "flows[1].id"],
    [[{ ...flow, name: " " }], "flows[0].name"],
    [[{ ...flow, extra: true }], "flows[0].extra"],
    [[{ ...flow, nodes: null }], "flows[0].nodes"],
    [[{ ...flow, nodes: [chapter, chapter] }], "flows[0].nodes[1].id"],
    [[{ ...flow, nodes: [{ ...chapter, kind: "constructor" }] }], "flows[0].nodes[0].kind"],
    [[{ ...flow, nodes: [{ ...chapter, refId: "missing" }] }], "flows[0].nodes[0].refId"],
    [[{ ...flow, nodes: [{ ...map, refId: "missing" }] }], "flows[0].nodes[0].refId"],
    [[{ ...flow, nodes: [{ ...scene, refId: "missing" }] }], "flows[0].nodes[0].refId"],
    [[{ ...flow, nodes: [{ ...chapter, position: { x: 0, y: Infinity } }] }], "flows[0].nodes[0].position.y"],
    [[{ ...flow, nodes: [{ ...chapter, position: { x: 0, y: 0, z: 0 } }] }], "flows[0].nodes[0].position.z"],
    [[{ ...flow, edges: [{ ...e1, to: "only-here" }] }, other], "flows[0].edges[0].to"],
    [[{ ...flow, edges: [{ ...e1, to: "start" }] }], "flows[0].edges[0].from"],
    [[{ ...flow, edges: [e1, { ...e2, id: e1.id }] }], "flows[0].edges[1].id"],
  ]) {
    assert.equal(validate(flows)?.path, `document.${path}`)
  }
})

test("validateStoryDocument：跨组连线可分支，目标必须是另一个现有分组", () => {
  const group = (id, transitions) => ({ id, name: id, nodes: [], edges: [], transitions })
  const a = { id: "route-a", to: "a", label: "A 路线" }
  const b = { id: "route-b", to: "b" }
  const validate = (transitions) => validateStoryDocument({
    flows: [group("main", transitions), group("a"), group("b")],
  }, [])
  assert.equal(validate([a, b]), null)
  assert.equal(validate([a, { ...b, to: "missing" }]).path, "document.flows[0].transitions[1].to")
  assert.equal(validate([{ ...a, to: "main" }]).path, "document.flows[0].transitions[0].to")
  assert.equal(validate([a, { ...b, id: a.id }]).path, "document.flows[0].transitions[1].id")
})
