import { once } from "node:events"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createApp } from "./app.mjs"
import { defaultDatabasePath } from "./data-root.mjs"
import { seedBuiltinContent } from "./seed-builtin.mjs"
import { resolveGodotProject } from "./godot-preview.mjs"

try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)))
} catch (error) {
  if (error.code !== "ENOENT") throw error
}

// STUDIO_DATABASE：绝对路径原样；相对路径相对 .env 所在目录（即 game-archive/ 根）
// 解析——这样 .env 里的相对数据目录可以随仓库同步，与启动时 cwd 无关。
const serverRoot = fileURLToPath(new URL("..", import.meta.url))
const resolveFromRoot = (value) => resolve(serverRoot, value)
const database = process.env.STUDIO_DATABASE
  ? resolveFromRoot(process.env.STUDIO_DATABASE)
  : defaultDatabasePath()
const gameRoot = resolveGodotProject(process.env.STUDIO_GAME_ROOT)
// 种子内容根（建筑/角色图集字节源）：默认服务端 seed/content，可注入覆盖。
const seedContentRoot = process.env.STUDIO_SEED_CONTENT
  ? resolve(process.env.STUDIO_SEED_CONTENT)
  : undefined
const app = createApp({
  database,
  gameRoot,
  godotBin: process.env.GODOT_BIN,
  webRoot: fileURLToPath(new URL("../dist", import.meta.url)),
  mapsRoot: process.env.STUDIO_MAPS_ROOT ? resolve(process.env.STUDIO_MAPS_ROOT) : undefined,
  releasesRoot: process.env.STUDIO_RELEASES_ROOT ? resolve(process.env.STUDIO_RELEASES_ROOT) : undefined,
  assetsRoot: process.env.STUDIO_ASSETS_ROOT ? resolve(process.env.STUDIO_ASSETS_ROOT) : undefined,
  // 外部编辑器插件根：STUDIO_PLUGINS_ROOT 覆盖；默认 <database 同级>/plugins/。
  pluginsRoot: process.env.STUDIO_PLUGINS_ROOT ? resolve(process.env.STUDIO_PLUGINS_ROOT) : undefined,
  // 内置媒体目录与播种同根：STUDIO_SEED_CONTENT 覆盖时媒体清单随之切换。
  ...(seedContentRoot ? { seedContentRoot } : {}),
  // local（默认）零鉴权；accounts 启用 Bearer 账号与作者/协作者权限（见 access.mjs）。
  access: process.env.STUDIO_ACCESS ?? "local",
})
const port = Number(process.env.STUDIO_PORT ?? 4318)

const server = app.listen(port, "127.0.0.1")
app.projectChanges.attach(server)
await once(server, "listening")
console.log(`游戏档案管理运行于 http://127.0.0.1:${server.address().port}`)

// 内置内容播种（默认关闭；设 STUDIO_SEED_BUILTIN=1 显式开启）：
// 内容权威已迁至仓库内 game_data/（随 git 分发），启动播种不再默认执行，
// 避免每次重启把已删除的内置战场/关卡补回来。开启时仍幂等 —
// 固定档案已存在即整体跳过，用户编辑永不覆盖；产物落在本服务
// 的权威目录（releasesRoot），Godot 本地同步直接原位读取。
if (process.env.STUDIO_SEED_BUILTIN === "1") {
  const seeded = await seedBuiltinContent({
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    gameRoot,
    ...(seedContentRoot ? { contentRoot: seedContentRoot } : {}),
    log: (message) => console.log(`[seed] ${message}`),
  })
  if (seeded.error) {
    console.error(`[seed] 内置档案播种失败: ${seeded.error}`)
  } else if (seeded.seeded) {
    console.log(`[seed] 内置档案就绪: 战役 v${seeded.campaignVersion}`)
  }
}

// 启动自愈：按当前草稿重建实时本地视图（固定档案跳过播种的旧库也能立即生效；
// 失败仅告警，发布目录不受影响）。
try {
  app.live.rebuildAll()
} catch (error) {
  console.warn(`[live] 启动重建实时视图失败: ${error.message}`)
}
