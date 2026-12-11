import { spawn } from "node:child_process"
import { once } from "node:events"
import { constants } from "node:fs"
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { delimiter, dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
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

const PNG_SIGNATURE = "89504e470d0a1a0a"
const PNG_LIMIT = 64 * 1024 * 1024

function assertRect(rect, label, width, height) {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) ||
      rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
      !Number.isSafeInteger(rect.x + rect.width) || !Number.isSafeInteger(rect.y + rect.height) ||
      rect.x + rect.width > width || rect.y + rect.height > height) {
    throw new Error(`${label}必须是有效范围内的整数矩形。`)
  }
}

function assertPng(png, width, height, label) {
  if (png.length < 33 || png.length > PNG_LIMIT || png.toString("hex", 0, 8) !== PNG_SIGNATURE ||
      png.readUInt32BE(8) !== 13 || png.toString("ascii", 12, 16) !== "IHDR" ||
      png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
    throw new Error(`${label}不是指定尺寸的 PNG（${width}×${height}）。`)
  }
}

function readResult(request, body, { width, height, region, crop, referenceCrop }) {
  const type = request.headers["content-type"]
  if (type !== "image/png" && type !== "application/octet-stream") {
    throw new Error(body.toString("utf8") || "预览没有返回图片。")
  }
  const cropHeader = request.headers["x-map-preview-crop"]
  const resultCrop = cropHeader ? JSON.parse(cropHeader) : undefined
  if (region || crop) assertRect(resultCrop, "返回的地图裁切", width, height)
  if (crop && (crop.x !== resultCrop.x || crop.y !== resultCrop.y ||
               crop.width !== resultCrop.width || crop.height !== resultCrop.height)) {
    throw new Error("渲染返回的裁切与指定裁切不一致。")
  }
  const split = Number(request.headers["x-map-preview-bytes"])
  if (!Number.isSafeInteger(split) || split <= 0 || split > body.length ||
      Boolean(referenceCrop) !== (split < body.length)) {
    throw new Error("预览返回的图片长度无效。")
  }
  const png = body.subarray(0, split)
  assertPng(png, resultCrop?.width ?? width, resultCrop?.height ?? height, "渲染结果")
  const result = { png }
  if (resultCrop) result.crop = resultCrop
  if (referenceCrop) {
    result.referencePng = body.subarray(split)
    assertPng(result.referencePng, referenceCrop.width, referenceCrop.height, "原图裁切结果")
  }
  return result
}

async function render(chrome, script, bundle, { referenceBytes, ...options }) {
  const { width, height, referenceCrop } = options
  const assets = new Map(bundle.assets.map(({ descriptor, bytes }) => [descriptor.id, bytes]))
  const input = JSON.stringify({ document: bundle.document, assets: bundle.assets.map(({ descriptor }) => descriptor), ...options })
  const profile = await mkdtemp(join(tmpdir(), "game-archive-map-preview-"))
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
        if (request.url === "/reference" && referenceBytes) return send("application/octet-stream", referenceBytes)
        if (request.url?.startsWith("/asset/")) {
          const bytes = assets.get(decodeURIComponent(request.url.slice("/asset/".length)))
          if (bytes) return send("image/png", bytes)
        }
      }
      if (request.method === "POST" && request.url === "/result" && request.headers.origin === origin) {
        let size = 0
        const parts = []
        const limit = referenceCrop ? 2 * PNG_LIMIT : PNG_LIMIT
        for await (const chunk of request) {
          size += chunk.length
          if (size > limit) throw new Error("预览结果超过 PNG 体积限制。")
          parts.push(chunk)
        }
        const result = readResult(request, Buffer.concat(parts), options)
        response.writeHead(204).end()
        finish(result)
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

/** 创建离屏渲染入口。同一实例复用前端构建；每次渲染使用隔离浏览器配置。 */
export async function createMapRenderer() {
  const [chrome, script] = await Promise.all([findChrome(), buildPreview()])
  return async function renderMap(bundle, options) {
    const {
      width, height, quadrant, flatColor = false, hideUnits = false,
      region, padding = 2, crop, labelGrid = false, referenceBytes, referenceCrop,
    } = options
    if (![width, height].every((value) => Number.isSafeInteger(value) && value > 0 && value <= 4096)) {
      throw new Error("渲染宽高必须是 1 到 4096 之间的整数像素。")
    }
    if (![0, 1, 2, 3].includes(quadrant)) throw new Error("渲染朝向必须是 0 到 3 之间的整数。")
    if (!Number.isSafeInteger(padding) || padding < 0) throw new Error("选区邻格数必须是非负整数。")
    if (!bundle || !Array.isArray(bundle.assets)) throw new Error("缺少渲染地图包或素材列表。")
    const { grid } = inspectBattlefield(bundle.document)
    if (region !== undefined) assertRect(region, "选区", grid[0].length, grid.length)
    if (crop !== undefined) assertRect(crop, "地图裁切", width, height)
    if ((referenceBytes === undefined) !== (referenceCrop === undefined)) {
      throw new Error("原图字节与原图裁切必须一起指定。")
    }
    if (referenceBytes !== undefined) {
      if (!Buffer.isBuffer(referenceBytes) || referenceBytes.length === 0) throw new Error("原图字节必须是非空 Buffer。")
      assertRect(referenceCrop, "原图裁切", Infinity, Infinity)
    }
    return render(chrome, script, bundle, {
      width, height, quadrant, flatColor, hideUnits, region, padding, crop, labelGrid, referenceBytes, referenceCrop,
    })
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
  const renderMap = await createMapRenderer()
  const { png } = await renderMap(bundle, { width, height, quadrant: Number(values.quadrant), flatColor })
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

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
