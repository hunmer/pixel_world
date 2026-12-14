const project = "/projects/:projectId"
const maps = `${project}/maps`
const levels = `${project}/levels`
const story = `${project}/story`
const assets = `${project}/assets`
const asset = `${assets}/:assetId`
const generations = `${assets}/generations`
const media = `${project}/media`
const resources = `${project}/resources`
const plugins = "/editor-plugins"
const projectPlugins = `${plugins}/projects/:projectId`
const release = "/catalog/:projectId/releases/:version"

function command(name, method, path, { body = "none", response = "json", query = [], requiredQuery = [], range = false } = {}) {
  const params = [...path.matchAll(/[:*](\w+)/g)].map(([, key]) => key)
  return { name, method, path: `/api/v1${path}`, params, body, response, query, requiredQuery, range }
}

const json = { body: "json" }
const upload = { body: "bytes" }
const download = { response: "bytes" }
const resourcePath = { query: ["path"], requiredQuery: ["path"] }

export const coreCommands = [
  command("session", "GET", "/session"),
  command("users.create", "POST", "/users", json),
  command("projects.list", "GET", "/projects"),
  command("projects.create", "POST", "/projects", json),
  command("projects.update", "PATCH", "/projects/:id", json),
  command("projects.delete", "DELETE", "/projects/:id"),
  command("projects.claim", "POST", "/projects/:id/claim"),
  command("projects.collaborators", "PUT", "/projects/:id/collaborators", json),
  command("maps.list", "GET", maps),
  command("maps.create", "POST", maps, json),
  command("maps.get", "GET", `${maps}/:mapId`),
  command("maps.save", "PUT", `${maps}/:mapId`, json),
  command("maps.export", "GET", `${maps}/:mapId/export`),
  command("maps.delete", "DELETE", `${maps}/:mapId`),
  command("mapBundle.seed", "PUT", `${project}/map-bundle-seed/:kind/:id/:file`, upload),
  command("levels.list", "GET", levels),
  command("levels.create", "POST", levels, json),
  command("levels.get", "GET", `${levels}/:levelId`),
  command("levels.save", "PUT", `${levels}/:levelId`, json),
  command("story.get", "GET", story),
  command("story.save", "PUT", story, json),
  command("story.chapter", "GET", `${story}/chapters/:chapterId`),
  command("story.import", "POST", `${story}/import`, json),
  command("story.patch-chapter", "PATCH", `${story}/chapters/:chapterId`, json),
  command("story.patch-scene", "PATCH", `${story}/scenes/:sceneId`, json),
  command("stages.list", "GET", "/stages"),
  command("stages.image", "GET", "/stages/:id/image", download),
  command("releases.publish", "POST", `${project}/campaign-releases`, json),
  command("releases.list", "GET", `${project}/releases`),
  command("releases.recommend", "PUT", `${project}/recommended`, json),
  command("catalog.list", "GET", "/catalog"),
  command("catalog.manifest", "GET", `${release}/manifest`),
  command("catalog.package", "GET", `${release}/package.zip`, download),
  command("catalog.blob", "GET", "/blobs/:sha256", download),
]

export const contentCommands = [
  command("assets.list", "GET", assets, { query: ["kind", "limit", "offset"] }),
  command("assets.get", "GET", asset),
  command("assets.save", "PUT", asset, json),
  command("assets.delete", "DELETE", asset),
  command("assets.godot-preview", "POST", `${asset}/godot-preview`, json),
  command("assets.upload", "POST", `${asset}/blob`, upload),
  command("assets.download", "GET", `${asset}/blob`, { ...download, query: ["v"] }),
  command("assets.normal-map.upload", "POST", `${asset}/normal-map/blob`, upload),
  command("assets.normal-map.download", "GET", `${asset}/normal-map/blob`, { ...download, query: ["v"] }),
  command("assets.thumbnail", "GET", `${asset}/thumbnail`, { ...download, query: ["v"] }),
  command("assets.validate-references", "POST", `${assets}/validate-references`, json),
  ...[
    ["avatar", "avatar"],
    ["turnaround", "turnaround"],
    ["expression", "expressions/:key"],
    ["voice", "voices/:key"],
  ].flatMap(([slot, path]) => [
    command(`assets.${slot}.upload`, "POST", `${asset}/profile/${path}/blob`, upload),
    command(`assets.${slot}.download`, "GET", `${asset}/profile/${path}/blob`, { ...download, query: ["v"] }),
  ]),
  command("generations.create", "POST", generations, json),
  command("generations.list", "GET", generations),
  command("generations.get", "GET", `${generations}/:taskId`),
  command("generations.retry", "POST", `${generations}/:taskId/retry`),
  command("media.list", "GET", media, { query: ["kind", "category", "group", "q", "limit", "offset"] }),
  command("media.download", "GET", `${media}/file/:mediaPath`, { ...download, query: ["v"], range: true }),
  command("media.thumbnail", "GET", `${media}/thumbnail/:mediaPath`, { ...download, query: ["v"] }),
  command("media.waveform", "GET", `${media}/waveform/:mediaPath`, { query: ["v"] }),
  command("resources.tree", "GET", `${resources}/tree`, { query: ["dir"] }),
  command("resources.search", "GET", `${resources}/search`, { query: ["q"], requiredQuery: ["q"] }),
  command("resources.download", "GET", `${resources}/file`, { ...download, ...resourcePath, range: true }),
  command("resources.waveform", "GET", `${resources}/waveform`, resourcePath),
  command("resources.folder", "POST", `${resources}/folder`, json),
  command("resources.upload", "POST", `${resources}/file`, { ...upload, ...resourcePath, query: ["path", "width", "height", "duration"] }),
  command("resources.scan-meta", "POST", `${resources}/scan-meta`, resourcePath),
  command("resources.reveal", "POST", `${resources}/reveal`, resourcePath),
  command("resources.scan-all", "POST", `${resources}/scan-all`),
  command("resources.save-text", "PUT", `${resources}/text`, json),
  command("resources.move", "POST", `${resources}/move`, json),
  command("resources.rename", "POST", `${resources}/rename`, json),
  command("resources.delete", "DELETE", `${resources}/entry`, resourcePath),
  command("resources.update-meta", "PATCH", `${resources}/meta`, json),
  command("plugins.list", "GET", plugins),
  command("plugins.project-list", "GET", projectPlugins),
  command("plugins.install", "POST", projectPlugins, json),
  command("plugins.download", "GET", `${plugins}/:id/files/*splat`, download),
  command("plugins.project-download", "GET", `${projectPlugins}/:key/:id/files/*splat`, download),
  // 通用内容发布（P5，content SDK 通道）：与战役发布（releases.* / catalog.*）并行的
  // 第二游戏通道——目录/签名清单/版本字节只读，发布声明/字节上传/推荐切换写。
  // 目录发布复合命令见 cli/content-publish.mjs（声明 + 409 补传 + 提交一条龙）。
  command("content.catalog", "GET", "/content/:gameId/catalog"),
  command("content.manifest", "GET", "/content/:gameId/:projectId/:version/manifest"),
  command("content.blob", "GET", "/content/:gameId/:projectId/:version/blobs/:sha256", download),
  command("content.publish", "POST", "/content/:gameId/:projectId/publish", json),
  command("content.blob.upload", "PUT", "/content/:gameId/:projectId/blobs/:sha256", upload),
  command("content.recommend", "PUT", "/content/:gameId/:projectId/recommended", json),
]

export const commands = [...coreCommands, ...contentCommands]
