import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { createApp } from "./app.mjs"

test("档案保持独立，并在服务重启后保留", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tactics-studio-test-"))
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
