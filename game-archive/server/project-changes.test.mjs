import assert from "node:assert/strict"
import { on, once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { WebSocket } from "ws"
import { createApp } from "./app.mjs"

const document = {
  id: "changes_map",
  name: "同步测试",
  rows: ["...", ".f.", "..."],
  playerUnits: [{ class: "swordsman", x: 0, y: 1 }],
  enemyUnits: [{ class: "berserker", x: 2, y: 1 }],
}

test("档案 WebSocket 仅向成员推送已提交的地图修订", { timeout: 15_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "studio-changes-"))
  const app = createApp({ database: join(directory, "projects.json"), access: "accounts" })
  const server = app.listen(0, "127.0.0.1")
  app.projectChanges.attach(server)
  const sockets = []
  try {
    await once(server, "listening")
    const host = `127.0.0.1:${server.address().port}`
    const base = `http://${host}`
    async function request(path, method, status, body, token) {
      const headers = { "Content-Type": "application/json" }
      if (token) headers.Authorization = `Bearer ${token}`
      const response = await fetch(`${base}/api/v1${path}`, { method, headers, body: JSON.stringify(body) })
      assert.equal(response.status, status)
      return status !== 204 ? response.json() : undefined
    }
    async function subscribe(projectId, token) {
      const client = new WebSocket(`ws://${host}/api/v1/changes`, { origin: base })
      sockets.push(client)
      await once(client, "open")
      client.send(JSON.stringify({ type: "subscribe", projectId, token }))
      return client
    }
    const owner = await request("/users", "POST", 201, { name: "作者" })
    const outsider = await request("/users", "POST", 201, { name: "访客" })
    const { project } = await request("/projects", "POST", 201, { name: "地图档案" }, owner.token)
    const { project: other } = await request("/projects", "POST", 201, { name: "另一档案" }, owner.token)
    const denied = await subscribe(project.id, outsider.token)
    const [code] = await once(denied, "close")
    assert.equal(code, 4403)

    const crossOrigin = new WebSocket(`ws://${host}/api/v1/changes`, { origin: "https://example.com" })
    sockets.push(crossOrigin)
    const [error] = await once(crossOrigin, "error")
    assert.match(error.message, /403/)

    const client = await subscribe(project.id, owner.token)
    const messages = on(client, "message")
    async function nextEvent() {
      const { value: [bytes] } = await messages.next()
      return JSON.parse(bytes.toString())
    }
    assert.deepEqual(await nextEvent(), { type: "ready", projectId: project.id })

    const mapList = `/projects/${project.id}/maps`
    await request(`/projects/${other.id}/maps`, "POST", 201, { document }, owner.token)
    const created = await request(mapList, "POST", 201, { document }, owner.token)
    const map = `${mapList}/${created.id}`
    const change = { type: "change", resource: "maps", projectId: project.id, id: created.id }
    assert.deepEqual(await nextEvent(), { ...change, action: "created", revision: 1 })

    const next = { ...document, name: "同步后的地图" }
    await request(map, "PUT", 400, { revision: 0, document: next }, owner.token)
    await request(map, "PUT", 200, { revision: 1, document: next }, owner.token)
    assert.deepEqual(await nextEvent(), { ...change, action: "updated", revision: 2 })
    const saved = await request(map, "GET", 200, undefined, owner.token)
    assert.equal(saved.revision, 2)
    assert.deepEqual(saved.document, next)

    await request(map, "PUT", 409, { revision: 1, document }, owner.token)
    await request(map, "DELETE", 204, undefined, owner.token)
    assert.deepEqual(await nextEvent(), { ...change, action: "deleted", revision: 2 })
    await request(map, "GET", 404, undefined, owner.token)
    await messages.return()
  } finally {
    for (const client of sockets) client.terminate()
    await new Promise((resolve) => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  }
})
