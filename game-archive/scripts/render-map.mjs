import { spawn } from "node:child_process"
import { once } from "node:events"
import { constants } from "node:fs"
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import react from "@vitejs/plugin-react"
import { build } from "vite"
import { inspectBattlefield } from "../shared/battlefield.mjs"
import { prepareMapBundle } from "../src/features/maps/mapBundle.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const usage = `用法：npm --prefix game-archive run render:map -- <地图包文件夹> [选项]

  --out <PNG>       默认写入地图包的 map/rendered.png（--flat-color 时为 map/rendered_flat.png）
  --quadrant <0-3>  查看朝向，默认 0
  --size <宽x高>    默认 1920x1080，支持 256 至 4096 像素
  --flat-color      纯语义色块模式（隐藏贴图与单位，用于与原图色块标注快速对比布局）
  --help           显示此说明

需要 Chrome 或 Chromium。可用 CHROME_BIN 指定浏览器可执行文件。`

async function findChrome() {
  const names = process.platform === "win32"
    ? ["chrome.exe", "chromium.exe"]
    : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
  const candidates = process.env.CHROME_BIN ? [resolve(process.env.CHROME_BIN)] : [
    ...["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"].flatMap((key) =>
      process.env[key] ? [join(process.env[key], "Google/Chrome/Application/chrome.exe")] : []),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ...(process.env.PATH ?? "").split(delimiter).filter(Boolean).flatMap((dir) => names.map((name) => join(dir, name))),
  ]
  for (const path of candidates) {
    try {
      await access(path, constants.X_OK)
      return path
    } catch {
      // 尝试下一个已安装的浏览器。
    }
  }
  throw new Error("找不到 Chrome 或 Chromium。请设置 CHROME_BIN 指向浏览器可执行文件。")
}

async function readBundle(folder) {
  const files = []
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith("._")) continue
    const fullPath = join(entry.parentPath, entry.name)
    const path = relative(folder, fullPath).split(sep).join("/")
    if (!path.endsWith(".json") && !/(?:^|\/)(?:map|tiles|sheets_2048x512)\/[^/]+\.png$/.test(path)) continue
    files.push({ path, size: (await stat(fullPath)).size, read: () => readFile(fullPath) })
  }
  return prepareMapBundle(files)
}

async function buildPreview() {
  const output = await build({
    root, configFile: false, plugins: [react()], logLevel: "error", publicDir: false,
    resolve: { alias: { "@": join(root, "src") } },
    build: {
      write: false, assetsInlineLimit: Infinity,
      rollupOptions: {
        input: join(root, "src/features/maps/mapPreviewEntry.tsx"),
        output: { codeSplitting: false, entryFileNames: "preview.js" },
      },
    },
  })
  const entry = output.output?.find((file) => file.type === "chunk" && file.isEntry)
  if (!entry) throw new Error("未能构建地图预览入口。")
  return entry.code
}

async function render(chrome, script, bundle, { width, height, quadrant, flatColor }) {
  const profile = await mkdtemp(join(tmpdir(), "game-archive-map-preview-"))
  const assets = new Map(bundle.assets.map(({ descriptor, bytes }) => [descriptor.id, bytes]))
  const input = JSON.stringify({ document: bundle.document, assets: bundle.assets.map(({ descriptor }) => descriptor), quadrant, flatColor })
  const html = `<!doctype html><html><meta charset="utf-8"><style>
    html, body { margin: 0; overflow: hidden }
    body > div { width: ${width}px; height: ${height}px }
  </style><body><script type="module" src="/preview.js"></script></body></html>`
  let finish, fail
  const promise = new Promise((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  let origin
  const server = createServer(async (request, response) => {
    const send = (type, body) => response.writeHead(200, { "Content-Type": type }).end(body)
    try {
      if (request.method === "GET") {
        if (request.url === "/") return send("text/html; charset=utf-8", html)
        if (request.url === "/preview.js") return send("text/javascript", script)
        if (request.url === "/input") return send("application/json", input)
        if (request.url?.startsWith("/asset/")) {
          const bytes = assets.get(decodeURIComponent(request.url.slice("/asset/".length)))
          if (bytes) return send("image/png", bytes)
        }
      }
      if (request.method === "POST" && request.url === "/result" && request.headers.origin === origin) {
        let size = 0
        const parts = []
        for await (const chunk of request) {
          size += chunk.length
          if (size > 64 * 1024 * 1024) throw new Error("预览结果体积超过 64 MiB。")
          parts.push(chunk)
        }
        const body = Buffer.concat(parts)
        response.writeHead(204).end()
        if (request.headers["content-type"] !== "image/png") return fail(new Error(body.toString("utf8")))
        if (body.length < 24 || body.toString("hex", 0, 8) !== "89504e470d0a1a0a" ||
            body.readUInt32BE(16) !== width || body.readUInt32BE(20) !== height) {
          return fail(new Error("渲染结果不是指定尺寸的 PNG。"))
        }
        finish(body)
        return
      }
      response.writeHead(404).end()
    } catch (error) {
      if (!response.headersSent) response.writeHead(500).end()
      fail(error)
    }
  })

  let browser
  let closed
  let timer
  try {
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    origin = `http://127.0.0.1:${server.address().port}`
    const errors = []
    browser = spawn(chrome, [
      "--headless", "--no-first-run", "--disable-background-networking", `--user-data-dir=${profile}`,
      "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--force-device-scale-factor=1", origin,
    ], { stdio: ["ignore", "ignore", "pipe"] })
    closed = new Promise((resolve) => browser.once("close", resolve))
    browser.stderr.setEncoding("utf8").on("data", (chunk) => {
      errors.push(chunk.slice(-2000))
      if (errors.length > 4) errors.shift()
    })
    browser.once("error", fail)
    browser.once("exit", (code) => fail(new Error(`浏览器提前退出（${code}）。${errors.join("").trim()}`)))
    timer = setTimeout(() => fail(new Error(`等待地图渲染超时。${errors.join("").trim()}`)), 30_000)
    return await promise
  } finally {
    clearTimeout(timer)
    server.closeAllConnections()
    server.close()
    if (browser) {
      browser.kill()
      const forceQuit = setTimeout(() => browser.kill("SIGKILL"), 2000)
      await closed
      clearTimeout(forceQuit)
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 4 })
  }
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    help: { type: "boolean" }, out: { type: "string" }, quadrant: { type: "string", default: "0" },
    size: { type: "string", default: "1920x1080" }, "flat-color": { type: "boolean", default: false },
  } })
  if (values.help) return console.log(usage)
  if (positionals.length !== 1 || !/^[0-3]$/.test(values.quadrant) || !/^\d+x\d+$/.test(values.size)) {
    throw new Error(usage)
  }
  const [width, height] = values.size.split("x").map(Number)
  if (![width, height].every((value) => value >= 256 && value <= 4096)) throw new Error("输出宽高必须在 256 到 4096 像素之间。")
  if (values.out !== undefined && !/\.png$/i.test(values.out)) throw new Error("--out 必须是 PNG 路径。")

  const flatColor = Boolean(values["flat-color"])
  const callerDirectory = process.env.INIT_CWD || process.cwd()
  const folder = resolve(callerDirectory, positionals[0])
  const output = values.out ? resolve(callerDirectory, values.out) : join(folder, flatColor ? "map/rendered_flat.png" : "map/rendered.png")
  const bundle = await readBundle(folder)
  const { document, assets } = bundle
  const { grid, warnings } = inspectBattlefield(document)
  const buildings = document.buildings ?? []
  const overrides = Object.values(document.tile_overrides ?? {})
  const placedIds = new Set([...buildings, ...overrides].map((entry) => entry.asset_id))
  const png = await render(await findChrome(), await buildPreview(), bundle, { width, height, quadrant: Number(values.quadrant), flatColor })
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, png)
  console.log(JSON.stringify({
    mapId: document.id, output, size: `${width}x${height}`, quadrant: Number(values.quadrant),
    grid: `${grid[0].length}x${grid.length}`, tileOverrides: overrides.length, buildings: buildings.length,
    units: (document.playerUnits?.length ?? 0) + (document.enemyUnits?.length ?? 0),
    unplacedAssets: assets.filter(({ descriptor }) => !placedIds.has(descriptor.id)).map(({ descriptor }) => descriptor.id),
    warnings,
  }, null, 2))
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
