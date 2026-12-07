import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createApp } from "./app.mjs"

const database = process.env.STUDIO_DATABASE
  ? resolve(process.env.STUDIO_DATABASE)
  : fileURLToPath(new URL("../.local/projects.json", import.meta.url))
const app = createApp({
  database,
  webRoot: fileURLToPath(new URL("../dist", import.meta.url)),
  mapsRoot: process.env.STUDIO_MAPS_ROOT ? resolve(process.env.STUDIO_MAPS_ROOT) : undefined,
  releasesRoot: process.env.STUDIO_RELEASES_ROOT ? resolve(process.env.STUDIO_RELEASES_ROOT) : undefined,
  assetsRoot: process.env.STUDIO_ASSETS_ROOT ? resolve(process.env.STUDIO_ASSETS_ROOT) : undefined,
  // local（默认）零鉴权；accounts 启用 Bearer 账号与作者/协作者权限（见 access.mjs）。
  access: process.env.STUDIO_ACCESS ?? "local",
})
const port = Number(process.env.STUDIO_PORT ?? 4318)

const server = app.listen(port, "127.0.0.1", () => {
  console.log(`战棋工作室运行于 http://127.0.0.1:${server.address().port}`)
})
