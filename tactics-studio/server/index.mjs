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
})
const port = Number(process.env.STUDIO_PORT ?? 4318)

const server = app.listen(port, "127.0.0.1", () => {
  console.log(`战棋工作室运行于 http://127.0.0.1:${server.address().port}`)
})
