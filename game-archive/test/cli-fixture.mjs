import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { commands, coreCommands, contentCommands } from "../cli/commands.mjs"
import { createApp } from "../server/app.mjs"

const exec = promisify(execFile)
const cliPath = fileURLToPath(new URL("../cli/index.mjs", import.meta.url))
const signature = ({ method, path }) => `${method} ${path}`
const byRoute = new Map(commands.map((command) => [signature(command), command]))
const covered = new Set()

export function assertCliCoverage(group) {
  const expected = { core: coreCommands, content: contentCommands }[group]
  assert.ok(expected, `Unknown CLI group: ${group}`)
  assert.deepEqual(expected.map(signature).filter((route) => !covered.has(route)), [], `Missing CLI exercises for ${group}`)
}

export async function runCli(args, env = {}, { input } = {}) {
  const child = exec(process.execPath, [cliPath, ...args], {
    env: { ...process.env, STUDIO_BASE_URL: "", STUDIO_TOKEN: "", ...env },
    timeout: 10_000,
  })
  child.child.stdin.on("error", () => {})
  child.child.stdin.end(input)
  try {
    return { ...await child, exitCode: 0 }
  } catch (error) {
    if (typeof error.code !== "number") throw error
    return { stdout: error.stdout, stderr: error.stderr, exitCode: error.code }
  }
}

export async function withCliServer(t, exercise, appOptions = {}) {
  const root = await mkdtemp(join(tmpdir(), "game-archive-cli-"))
  let server
  t.after(async () => {
    try {
      if (server?.listening) await new Promise((done) => server.close(done))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
  const app = createApp({ database: join(root, "projects.json"), seedContentRoot: join(root, "seed"), ...appOptions })
  server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  async function call(method, path, { params = {}, query = {}, json, input, contentType, output, token, range, status = 200 } = {}) {
    const route = signature({ method, path })
    const command = byRoute.get(route)
    assert.ok(command, `Missing command for ${route}`)
    const args = [command.name]
    for (const [key, value] of Object.entries(params)) {
      args.push(`--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}=${value}`)
    }
    for (const [key, value] of Object.entries(query)) args.push("--query", `${key}=${value}`)
    if (json !== undefined) args.push("--json", JSON.stringify(json))
    if (input !== undefined) args.push("--input", input)
    if (contentType !== undefined) args.push("--content-type", contentType)
    if (output !== undefined) args.push("--output", output)
    if (range !== undefined) args.push("--range", range)
    const result = await runCli(args, { STUDIO_BASE_URL: baseUrl, STUDIO_TOKEN: token ?? "" })
    const ok = status >= 200 && status < 300
    assert.equal(result.exitCode, ok ? 0 : 2, `${route}: ${result.stdout}${result.stderr}`)
    assert.equal(ok ? result.stderr : result.stdout, "")
    const envelope = JSON.parse(ok ? result.stdout : result.stderr)
    assert.equal(envelope.status, status, `${route}: ${JSON.stringify(envelope)}`)
    assert.equal(envelope.ok, ok)
    covered.add(route)
    return envelope.data
  }
  return exercise({ call, root, baseUrl, app })
}
