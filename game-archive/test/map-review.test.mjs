import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { runMapReview } from "../cli/map-review.mjs"
import { studioRequest } from "../cli/index.mjs"
import { withCliServer } from "./cli-fixture.mjs"

const document = {
  id: "region_review", name: "选区复核测试", rows: ["....", "....", "...."],
  playerUnits: [{ class: "swordsman", x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", x: 3, y: 1 }],
  block_layout: { version: 1, default_z: 0, cells: [] },
}

const region = (id, x) => ({ id, x, y: 0, width: 2, height: 3,
  referenceCrop: { x: x * 10, y: 0, width: 20, height: 30 } })

async function exercise(t, verify) {
  const dir = await mkdtemp(join(tmpdir(), "map-review-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await withCliServer(t, async ({ call, baseUrl }) => {
    const { project } = await call("POST", "/api/v1/projects", { json: { name: "区域复核" }, status: 201 })
    const draft = await call("POST", "/api/v1/projects/:projectId/maps", {
      params: { projectId: project.id }, json: { document }, status: 201,
    })
    const planFile = join(dir, "plan.json")
    const reference = join(dir, "reference.png")
    await writeFile(reference, "原图测试数据")
    await writeFile(planFile, JSON.stringify({ projectId: project.id, mapId: draft.id, reference,
      output: join(dir, "review"), regions: [{ ...region("west", 0), protect: [{ x: 0, y: 0, width: 1, height: 1 }] }, region("east", 2)],
    }))
    const rendered = []
    const crop = { x: 100, y: 70, width: 400, height: 320 }
    // HTTP、读写和复核真实执行。离屏渲染用注入替身以验证传参和产物绑定。
    const factory = async () => async (bundle, options) => {
      rendered.push({ bundle, options })
      return { png: Buffer.from(JSON.stringify({ rows: bundle.document.rows, labelGrid: options.labelGrid })), crop,
        ...(options.referenceBytes ? { referencePng: Buffer.from("原图裁切") } : {}) }
    }
    const run = (command, ...args) => runMapReview([command, "--plan", planFile, "--base-url", baseUrl, ...args], factory)
    const options = { "project-id": project.id, "map-id": draft.id, "base-url": baseUrl }
    const get = () => studioRequest("maps.get", options)
    const update = (revision, next) => studioRequest("maps.save", { ...options, json: JSON.stringify({ revision, document: next }) })
    const batch = async (commands) => {
      const file = join(dir, "batch.json")
      await writeFile(file, JSON.stringify({ baseRevision: 1, commands }))
      return file
    }
    await verify({ run, batch, get, update, rendered, crop, dir, reference })
  })
}

test("区域复核：候选复用裁切，检查后才保存，下一块读取最新修订", async (t) => {
  await exercise(t, async ({ run, batch, get, rendered, crop, dir }) => {
    const baseline = await run("inspect")
    assert.equal(baseline.region, "west")
    assert.equal(rendered[0].options.quadrant, 0)
    assert.equal(rendered[0].options.hideUnits, true)
    assert.deepEqual(rendered[1].options.crop, crop)
    assert.equal(rendered[1].options.labelGrid, true)

    const attempt = (file) => run("preview", "--baseline", baseline.baseline, "--batch", file)
    const height = (x, y) => ({ op: "setBlockHeight", x, y, z: 1 })
    await assert.rejects(attempt(await batch([height(2, 0)])), /超出选区/)
    await assert.rejects(attempt(await batch([height(0, 0)])), /保护范围/)
    await assert.rejects(attempt(await batch([height(0, 1)])), /有建筑地基或单位/)
    await assert.rejects(attempt(await batch([{ op: "setVictory" }])), /不支持命令/)

    const proposal = await attempt(await batch([height(1, 1), { op: "setTerrain", x: 1, y: 1, terrainId: "rocky" }]))
    assert.deepEqual(rendered[2].options.crop, crop)
    assert.equal(rendered[2].bundle.document.rows[1], ".r..")
    assert.equal((await get()).revision, 1)
    const accept = () => run("accept", "--review", proposal.candidate, "--note", "台阶和路口已核对")
    const image = proposal.images[0]
    const originalImage = await readFile(image)
    await writeFile(image, "错误图片")
    await assert.rejects(accept(), /复核图片 .* 有变更/)
    assert.equal((await get()).revision, 1)
    await writeFile(image, originalImage)

    const accepted = await accept()
    assert.equal(accepted.revision, 2)
    assert.equal(accepted.nextRegion, "east")
    assert.equal((await accept()).revision, 2)
    assert.equal((await get()).document.block_layout.cells[0].z, 1)
    const next = await run("inspect")
    assert.equal(next.revision, 2)
    assert.equal(next.region, "east")

    // 被标为待复核的区域可点名重查。接受无需补丁的区域不增加地图修订。
    assert.equal((await run("defer", "--review", next.baseline, "--note", "暂时遮挡")).nextRegion, null)
    const recheck = await run("inspect", "--region", "east")
    assert.equal((await run("accept", "--review", recheck.baseline, "--note", "地形吻合")).verdict, "passed")
    assert.equal((await get()).revision, 2)
    assert.equal((await run("status")).nextRegion, null)
    const lock = join(dir, "review", "progress", "east.lock")
    await mkdir(lock)
    await assert.rejects(run("defer", "--review", next.baseline, "--note", "再次复核"), /已有验收操作/)
  })
})

test("区域复核：拒绝过期候选，并可补记已成功写入的候选", async (t) => {
  await exercise(t, async ({ run, batch, get, update }) => {
    const baseline = await run("inspect")
    const file = await batch([{ op: "setBlockHeight", x: 1, y: 1, z: 1 }])
    const candidate = await run("preview", "--baseline", baseline.baseline, "--batch", file)
    const submitted = JSON.parse(await readFile(candidate.document, "utf8"))
    await update(1, { ...document, name: "另一编辑者" })
    await assert.rejects(run("accept", "--review", candidate.candidate, "--note", "可通过"), /当前修订为 2/)
    assert.equal((await get()).document.name, "另一编辑者")
    assert.equal((await run("status")).nextRegion, "west")

    const newer = await run("inspect")
    await writeFile(file, JSON.stringify({ baseRevision: 2, commands: [{ op: "setBlockHeight", x: 1, y: 1, z: 1 }] }))
    const newCandidate = await run("preview", "--baseline", newer.baseline, "--batch", file)
    await update(2, { ...submitted, name: "另一编辑者" })
    assert.equal((await run("accept", "--review", newCandidate.candidate, "--note", "补记通过")).revision, 3)
    assert.equal((await get()).revision, 3)
  })
})
