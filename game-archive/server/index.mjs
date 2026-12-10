import { existsSync } from "node:fs"
import { once } from "node:events"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createApp } from "./app.mjs"
import { seedBuiltinContent } from "./seed-builtin.mjs"
import { GAME_ROOT } from "../game-paths.mjs"

// 旧检出经 Git 更新后，本机数据可能留在旧平台目录。优先使用显式配置，
// 其次使用新目录现有数据库。回退旧数据库时，相关数据目录也一并沿用。
const defaultDatabase = fileURLToPath(new URL("../.local/projects.json", import.meta.url))
const legacyDatabase = fileURLToPath(new URL("../../tactics-studio/.local/projects.json", import.meta.url))
const database = process.env.STUDIO_DATABASE
  ? resolve(process.env.STUDIO_DATABASE)
  : !existsSync(defaultDatabase) && existsSync(legacyDatabase)
    ? legacyDatabase
    : defaultDatabase
const gameRoot = process.env.STUDIO_GAME_ROOT
  ? resolve(process.env.STUDIO_GAME_ROOT)
  : GAME_ROOT
// 故事源目录（story/captions，只读）：默认 Godot 仓库内 story/captions，可注入覆盖。
const storyRoot = process.env.STUDIO_STORY_ROOT
  ? resolve(process.env.STUDIO_STORY_ROOT)
  : undefined
// 种子内容根（建筑/角色图集字节源）：默认服务端 seed/content，可注入覆盖。
const seedContentRoot = process.env.STUDIO_SEED_CONTENT
  ? resolve(process.env.STUDIO_SEED_CONTENT)
  : undefined
const app = createApp({
  database,
  webRoot: fileURLToPath(new URL("../dist", import.meta.url)),
  mapsRoot: process.env.STUDIO_MAPS_ROOT ? resolve(process.env.STUDIO_MAPS_ROOT) : undefined,
  storyRoot,
  releasesRoot: process.env.STUDIO_RELEASES_ROOT ? resolve(process.env.STUDIO_RELEASES_ROOT) : undefined,
  assetsRoot: process.env.STUDIO_ASSETS_ROOT ? resolve(process.env.STUDIO_ASSETS_ROOT) : undefined,
  // 外部编辑器插件根：STUDIO_PLUGINS_ROOT 覆盖；默认 <database 同级>/plugins/
  // （随上面的旧库回退自动指向旧数据目录）。
  pluginsRoot: process.env.STUDIO_PLUGINS_ROOT ? resolve(process.env.STUDIO_PLUGINS_ROOT) : undefined,
  // 内置媒体目录与播种同根：STUDIO_SEED_CONTENT 覆盖时媒体清单随之切换。
  ...(seedContentRoot ? { seedContentRoot } : {}),
  // local（默认）零鉴权；accounts 启用 Bearer 账号与作者/协作者权限（见 access.mjs）。
  access: process.env.STUDIO_ACCESS ?? "local",
})
const port = Number(process.env.STUDIO_PORT ?? 4318)

const server = app.listen(port, "127.0.0.1")
await once(server, "listening")
console.log(`游戏档案管理运行于 http://127.0.0.1:${server.address().port}`)

// 内置内容播种（默认开启；STUDIO_SEED_BUILTIN=0 关闭）：
// 幂等 — 固定档案已存在即整体跳过，用户编辑永不覆盖；产物落在本服务
// 的权威目录（releasesRoot），Godot 本地同步直接原位读取。
if (process.env.STUDIO_SEED_BUILTIN !== "0") {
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
