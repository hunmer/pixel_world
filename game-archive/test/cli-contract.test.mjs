import assert from "node:assert/strict"
import { once } from "node:events"
import { access, readFile, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { test } from "node:test"
import { runCli, withCliServer } from "./cli-fixture.mjs"

function apiRoutes(stack, prefix = "") {
  // Express keeps mounted routers in stack layers. Resolve the two known API
  // mounts by matching the actual layer so route registration changes fail the check.
  const mounts = ["/api/v1/editor-plugins", "/api/v1/stages"]
  return stack.flatMap((layer) => {
    if (layer.handle.stack) {
      const mount = mounts.find((path) => layer.matchers.some((match) => match(path) !== false))
      assert.ok(mount, "Update the CLI coverage check for the newly mounted router")
      return apiRoutes(layer.handle.stack, mount)
    }
    if (!layer.route) return []
    return [layer.route.path].flat().flatMap((relativePath) => {
      const path = (prefix + relativePath).replace(/\/$/, "")
      if (!path.startsWith("/api/v1/")) return []
      // OPTIONS is browser preflight. Express supplies implicit HEAD for GET.
      return Object.keys(layer.route.methods).filter((method) => method !== "options")
        .map((method) => `${method.toUpperCase()} ${path}`)
    })
  })
}

test("discoverable CLI commands match all registered API operations", async (t) => {
  await withCliServer(t, async ({ app }) => {
    const result = await runCli(["commands"])
    assert.equal(result.exitCode, 0)
    assert.equal(result.stderr, "")
    const catalog = JSON.parse(result.stdout)
    assert.equal(catalog.schemaVersion, 1)
    const names = catalog.commands.map(({ name }) => name)
    assert.equal(new Set(names).size, names.length)
    assert.deepEqual(catalog.commands.map(({ method, path }) => `${method} ${path}`).sort(), apiRoutes(app.router.stack).sort())
    const description = await runCli(["describe", "maps.save"])
    assert.equal(description.exitCode, 0)
    assert.deepEqual(JSON.parse(description.stdout).command, catalog.commands.find(({ name }) => name === "maps.save"))
  })
})

test("CLI reads JSON from stdin and files, and CLI flags override the environment URL", async (t) => {
  await withCliServer(t, async ({ root, baseUrl }) => {
    const result = await runCli(["projects.create", "--base-url", baseUrl, "--json-file=-"],
      { STUDIO_BASE_URL: "invalid" }, { input: '{"name":"从管道创建"}' })
    assert.equal(result.exitCode, 0, result.stderr)
    assert.equal(result.stderr, "")
    const { status, data } = JSON.parse(result.stdout)
    assert.equal(status, 201)
    assert.equal(data.project.name, "从管道创建")
    const file = join(root, "档案.json")
    await writeFile(file, '{"name":"从文件更新"}')
    const changed = await runCli(["projects.update", "--id", data.project.id, "--json-file", file], { STUDIO_BASE_URL: baseUrl })
    assert.equal(changed.exitCode, 0, changed.stderr)
    assert.equal(JSON.parse(changed.stdout).data.project.name, "从文件更新")
  })
})

test("CLI emits one machine-readable error and preserves existing output files", async (t) => {
  await withCliServer(t, async ({ root, baseUrl }) => {
    const env = { STUDIO_BASE_URL: baseUrl }
    const badInput = await runCli(["projects.create", "--json", "{"], env)
    assert.equal(badInput.exitCode, 1)
    assert.equal(badInput.stdout, "")
    assert.equal(JSON.parse(badInput.stderr).error.code, "INPUT")

    const unsafeSegment = await runCli(["projects.update", "--id", "..", "--json", "{}"], env)
    assert.equal(unsafeSegment.exitCode, 1)
    assert.equal(JSON.parse(unsafeSegment.stderr).error.code, "USAGE")

    const file = join(root, "protected.json")
    await writeFile(file, "keep")
    const collision = await runCli(["projects.list", "--output", file], env)
    assert.equal(collision.exitCode, 1)
    assert.equal(JSON.parse(collision.stderr).error.code, "OUTPUT")
    assert.equal(await readFile(file, "utf8"), "keep")

    const missing = join(root, "missing.png")
    const httpError = await runCli(["stages.image", "--id", "unknown", "--output", missing], env)
    assert.equal(httpError.exitCode, 2)
    assert.equal(httpError.stdout, "")
    assert.equal(JSON.parse(httpError.stderr).status, 404)
    await assert.rejects(access(missing), { code: "ENOENT" })
  })
})

test("CLI reports request timeouts and does not follow redirects", async (t) => {
  let followed = false
  const server = createServer((request, response) => {
    if (request.url === "/api/v1/session") {
      response.writeHead(302, { Location: "/redirected" }).end()
    } else if (request.url === "/redirected") {
      followed = true
      response.end("{}")
    }
    // /api/v1/projects has no response, so the CLI's timeout controls the request.
  }).listen(0, "127.0.0.1")
  t.after(() => new Promise((done) => {
    server.close(done)
    server.closeAllConnections()
  }))
  await once(server, "listening")
  const env = { STUDIO_BASE_URL: `http://127.0.0.1:${server.address().port}` }
  const redirect = await runCli(["session"], env)
  assert.equal(redirect.exitCode, 2)
  assert.equal(JSON.parse(redirect.stderr).status, 302)
  assert.equal(followed, false)

  const timeout = await runCli(["projects.list", "--timeout", "100"], env)
  assert.equal(timeout.exitCode, 3)
  assert.equal(timeout.stdout, "")
  assert.equal(JSON.parse(timeout.stderr).error.code, "NETWORK")
})
