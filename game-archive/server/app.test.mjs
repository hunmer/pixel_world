import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { BUILTIN_CONTENT_ROOT, BUILTIN_PROJECT_ROOT, BUILTIN_TERRAIN_ROOT, FIXED_PROJECT_ID } from "../game-paths.mjs"
import { createApp } from "./app.mjs"

test("档案保持独立，并在服务重启后保留", async () => {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-test-"))
  const database = join(directory, "projects.json")
  let server
  let endpoint

  async function start() {
    server = createApp({ database }).listen(0, "127.0.0.1")
    await once(server, "listening")
    endpoint = `http://127.0.0.1:${server.address().port}/api/v1/projects`
  }

  async function stop() {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
    })
    server = undefined
  }

  function write(method, suffix, body) {
    return fetch(endpoint + suffix, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  }

  try {
    await start()
    assert.deepEqual(await (await fetch(endpoint)).json(), { projects: [] })
    assert.equal((await write("POST", "", { name: " " })).status, 400)

    const firstResponse = await write("POST", "", { name: "  灰谷  ", description: "雪原" })
    assert.equal(firstResponse.status, 201)
    const { project: first } = await firstResponse.json()
    const { project: second } = await (await write("POST", "", { name: "灰谷" })).json()
    assert.equal(first.name, "灰谷")
    assert.notEqual(first.id, second.id)
    assert.equal((await write("PATCH", "/" + first.id, { name: "雾港" })).status, 200)
    assert.equal((await write("PATCH", "/missing", { name: "不存在" })).status, 404)

    await stop()
    await start()
    const { projects } = await (await fetch(endpoint)).json()
    assert.equal(projects.length, 2)
    assert.deepEqual(
      projects.map(({ id, name, description }) => [id, name, description]).sort(),
      [[first.id, "雾港", "雪原"], [second.id, "灰谷", ""]].sort(),
    )
  } finally {
    if (server) await stop()
    await rm(directory, { force: true, recursive: true })
  }
})

test("删除内置档案时保留 Godot 和播种共用的素材源", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "game-archive-delete-builtin-"))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const app = createApp({
    database: join(directory, "projects.json"),
    mapsRoot: dirname(BUILTIN_PROJECT_ROOT),
    moveToTrash: async (paths) => paths,
  })
  const server = app.listen(0, "127.0.0.1")
  t.after(() => new Promise((resolve) => server.close(resolve)))
  await once(server, "listening")
  const projects = `http://127.0.0.1:${server.address().port}/api/v1/projects`
  const created = await fetch(projects, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: FIXED_PROJECT_ID, name: "内置档案" }),
  })
  assert.equal(created.status, 201)

  const deleted = await fetch(`${projects}/${FIXED_PROJECT_ID}`, { method: "DELETE" })
  assert.equal(deleted.status, 200)
  const { trashed } = await deleted.json()
  assert.ok(trashed.includes(join(BUILTIN_PROJECT_ROOT, "maps")))
  assert.ok(trashed.includes(join(BUILTIN_PROJECT_ROOT, "levels")))
  for (const source of [BUILTIN_PROJECT_ROOT, BUILTIN_CONTENT_ROOT, BUILTIN_TERRAIN_ROOT]) {
    assert.ok(!trashed.includes(source), source)
  }
})
