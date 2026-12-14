// Build a clean client and an isolated local publisher. No writes to game_data or player profiles.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createApp } from '../game-archive/server/app.mjs'
import { makeContent } from './content_sdk_fixture.mjs'

const run = promisify(execFile)
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const base = mkdtempSync(join(tmpdir(), 'tide-pool-'))
const client = join(base, 'client')
const source = join(base, 'content')
const godot = process.env.GODOT || (process.platform === 'darwin' ? '/Applications/Godot.app/Contents/MacOS/Godot' : 'godot')
const game = 'tide-pool'
let project
const database = join(base, 'projects.json')
const demo = process.argv.includes('--serve')
const app = createApp({ database })
const requests = []
let phase = 'serve'
let failure
const transitions = { connect: 'offline', startup: 'connect', retry: 'startup', reuse: 'retry', update: 'reuse', repeat: 'update', done: 'repeat' }
const server = createServer(async (req, res) => {
  if (!demo && req.url.startsWith('/test/')) {
    const action = req.url.slice(6)
    try {
      assert.equal(req.method, 'GET')
      assert.equal(transitions[action], phase)
      if (action === 'update') await publish(true)
      phase = action
      res.end('ok')
    } catch (error) {
      failure = error
      res.writeHead(500).end()
    }
    return
  }
  if (req.method !== 'GET') return app(req, res)
  requests.push({ phase, url: req.url })
  if (phase === 'offline' || (phase === 'startup' && req.url.includes('/blobs/'))) {
    res.writeHead(503).end()
    return
  }
  app(req, res)
})

async function publish(update) {
  makeContent(source, update)
  const endpoint = `${url}/api/v1/content/${game}/${project}`
  const files = []
  for (const path of readdirSync(source)) {
    const body = readFileSync(join(source, path))
    const sha256 = createHash('sha256').update(body).digest('hex')
    const mediaType = { png: 'image/png', wav: 'audio/wav', json: 'application/json' }[path.split('.').pop()]
    files.push({ path, sha256, size: body.length, mediaType, group: path === 'lagoon.png' ? 'map2' : 'startup' })
    if (update && path !== 'sea.png') continue
    const upload = await fetch(`${endpoint}/blobs/${sha256}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body,
    })
    assert.ok(upload.ok, await upload.text())
  }
  const release = await post(`${endpoint}/publish`, { files, entry: 'items.json', capabilities: ['content.v1'] })
  assert.equal(release.version, update ? '2' : '1')
}

async function post(endpoint, data) {
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  const body = await response.json()
  assert.ok(response.ok, JSON.stringify(body))
  return body
}

async function godotRun(args, mode) {
  const options = { timeout: 90000, env: { ...process.env, TIDE_CONTROL: `${url}/test` } }
  const { stdout, stderr } = await run(godot, ['--headless', '--path', client, ...args], options)
  assert.doesNotMatch(stderr + stdout, /SCRIPT ERROR|Parse Error|Failed to load script|Cannot get keys from nonexistent section/)
  if (mode) assert.ok(stdout.includes(`TIDE_PASS ${mode}`), stderr + stdout)
}

async function checkExport() {
  const archive = join(base, 'tide.zip')
  await godotRun(['--import'])
  await godotRun(['--export-pack', 'Content pack', archive])
  assert.ok(existsSync(archive))
  const { stdout } = await run('python3', ['-c', 'import zipfile,sys,json; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))', archive])
  const files = JSON.parse(stdout)
  assert.ok(files.includes('connection.cfg') && files.some(f => f.includes('content_sdk.gd')))
  for (const name of readdirSync(source)) assert.ok(!files.some(f => f.includes(name)), name)
  console.log(`Export verified: ${files.length} entries, no publisher assets`)
}

server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = `http://127.0.0.1:${server.address().port}`
try {
  project = (await post(`${url}/api/v1/projects`, { name: 'Tide Pool' })).project.id
  await publish(false)
  const catalog = await (await fetch(`${url}/api/v1/content/${game}/catalog`)).json()
  assert.ok(catalog.projects.some(p => p.id === project))
  const copy = { filter: path => !/[\\/]\.godot$/.test(path), recursive: true }
  cpSync('examples/content_sdk_demo', client, copy)
  cpSync('game/addons/game_content_sdk', join(client, 'addons/game_content_sdk'), copy)
  const config = { base_url: url, server_id: catalog.serverId, game_id: game, project_id: project, public_key: catalog.publicKeyPem, offline_first: true,
    allow_local_http: true, cache_root: join(base, 'cache').replaceAll('\\', '/') }
  writeFileSync(join(client, 'connection.cfg'), '[content]\n' + Object.entries(config).map(([k,v]) => `${k}=${JSON.stringify(v)}\n`).join(''))
  if (demo) {
    console.log(`Open ${client}/project.godot in Godot. Stop the local server with Ctrl+C.`)
    await once(process, 'SIGINT')
  } else {
    await checkExport()
    phase = 'offline'
    const probe = ['--script', resolve('tools/content_sdk_demo_probe.gd'), '--']
    await godotRun([...probe, 'first'], 'first')
    if (failure) throw failure
    assert.equal(phase, 'done')
    const counts = Object.keys(transitions).map(p => requests.filter(r => r.phase === p && r.url.includes('/blobs/')).length)
    const [initial, failed, lazy, reuse, changed, unchanged] = counts
    assert.deepEqual([initial, lazy, reuse, changed, unchanged], [10, 1, 0, 1, 0])
    assert.ok(failed > 0 && failed < 10)
    server.close()
    await once(server, 'close')
    await godotRun([...probe, 'offline'], 'offline')
    console.log('CONTENT_SDK_DEMO PASS', { initial, lazy, reuse, changed, unchanged, offline: true, rollback: true })
  }
} finally {
  if (server.listening) server.close()
  console.log(`Isolated run: ${base}`)
}
