// routes.test.mjs — 工作室路由纯函数契约测试（node --test 或直跑均可）。
import test from "node:test"
import assert from "node:assert/strict"
import {
  DEFAULT_VIEW,
  ROUTE_VIEWS,
  canonicalRoute,
  parseRoute,
  routeEquals,
  serializeRoute,
  switchesWorkspace,
} from "./routes.mjs"

test("默认路由：空查询串 → 总览无档案", () => {
  assert.deepEqual(parseRoute(""), {
    view: "overview",
    projectId: null,
    mapId: null,
    assetId: null,
    path: null,
    pluginId: null,
  })
  assert.deepEqual(parseRoute("?"), {
    view: "overview",
    projectId: null,
    mapId: null,
    assetId: null,
    path: null,
    pluginId: null,
  })
})

test("向后兼容：无 view 时 map 参数推导 maps 视图（历史 ?project=&map= 深链）", () => {
  assert.deepEqual(parseRoute("?project=p1&map=m1"), {
    view: "maps",
    projectId: "p1",
    mapId: "m1",
    assetId: null,
    path: null,
    pluginId: null,
  })
  assert.equal(parseRoute("?map=m1").view, "maps")
})

test("view 参数：合法视图直读，非法视图回退（有 map 归 maps，有 asset 归 asset-editor，有 plugin 归 plugin，否则总览）", () => {
  assert.equal(parseRoute("?view=assets").view, "assets")
  assert.equal(parseRoute("?view=story").view, "story")
  assert.equal(parseRoute("?view=asset-editor").view, "asset-editor")
  assert.equal(parseRoute("?view=plugin").view, "plugin")
  assert.equal(parseRoute("?view=bogus").view, "overview")
  assert.equal(parseRoute("?view=bogus&map=m1").view, "maps")
  assert.equal(parseRoute("?view=bogus&asset=a1").view, "asset-editor")
  assert.equal(parseRoute("?view=bogus&plugin=tile-painter").view, "plugin")
  assert.equal(parseRoute("?view=").view, "overview")
  // 推导优先级：map > asset > plugin。
  assert.equal(parseRoute("?map=m1&asset=a1&plugin=x1").view, "maps")
  assert.equal(parseRoute("?asset=a1&plugin=x1").view, "asset-editor")
})

test("map 仅在 maps 视图保留", () => {
  assert.equal(parseRoute("?view=assets&map=m1").mapId, null)
  assert.equal(parseRoute("?view=overview&map=m1").mapId, null)
  assert.equal(parseRoute("?view=plugin&map=m1").mapId, null)
})

test("历史 view=campaigns 归一到 maps（关卡并入地图工作区）", () => {
  assert.equal(parseRoute("?view=campaigns").view, "maps")
  assert.equal(parseRoute("?project=p1&view=campaigns").projectId, "p1")
  // 归一为 maps 后，map 参数照常保留；path/plugin 出了各自视图仍丢弃。
  assert.equal(canonicalRoute({ view: "campaigns", mapId: "m1" }).view, "maps")
  assert.equal(canonicalRoute({ view: "campaigns", mapId: "m1" }).mapId, "m1")
  assert.equal(canonicalRoute({ view: "campaigns", path: "folder1" }).path, null)
  assert.equal(canonicalRoute({ view: "campaigns", pluginId: "tile-painter" }).pluginId, null)
  assert.equal(serializeRoute({ view: "campaigns", projectId: "p1" }), "?project=p1&view=maps")
})

test("asset 仅在 asset-editor 视图保留", () => {
  assert.equal(parseRoute("?project=p1&view=asset-editor&asset=a1").assetId, "a1")
  assert.equal(parseRoute("?view=assets&asset=a1").assetId, null)
  assert.equal(parseRoute("?view=overview&asset=a1").assetId, null)
  assert.equal(parseRoute("?view=plugin&asset=a1").assetId, null)
  assert.equal(canonicalRoute({ view: "maps", assetId: "a1" }).assetId, null)
})

test("参数修剪：空白字符串视为缺省", () => {
  assert.deepEqual(parseRoute("?project=%20&map=%20"), {
    view: "overview",
    projectId: null,
    mapId: null,
    assetId: null,
    path: null,
    pluginId: null,
  })
  assert.equal(canonicalRoute({ view: "maps", projectId: "  ", mapId: "  " }).projectId, null)
  assert.equal(canonicalRoute({ view: "maps", projectId: "  ", mapId: "  " }).mapId, null)
  assert.equal(canonicalRoute({ view: "asset-editor", assetId: "  " }).assetId, null)
  assert.equal(canonicalRoute({ view: "assets", path: "  " }).path, null)
  assert.equal(canonicalRoute({ view: "plugin", pluginId: "  " }).pluginId, null)
})

test("path 仅在 assets 视图保留（素材目录深链）", () => {
  assert.equal(parseRoute("?project=p1&view=assets&path=folder1/folder2").path, "folder1/folder2")
  assert.equal(parseRoute("?view=maps&path=folder1").path, null)
  assert.equal(parseRoute("?view=asset-editor&path=folder1").path, null)
  assert.equal(parseRoute("?view=plugin&path=folder1").path, null)
  assert.equal(parseRoute("?view=assets").path, null)
})

test("plugin 仅在 plugin 视图保留（外部插件深链 ?view=plugin&plugin=）", () => {
  assert.deepEqual(parseRoute("?project=p1&view=plugin&plugin=tile-painter"), {
    view: "plugin",
    projectId: "p1",
    mapId: null,
    assetId: null,
    path: null,
    pluginId: "tile-painter",
  })
  // 无 view 时按 plugin 参数推导（与 map/asset 深链同规则）。
  assert.equal(parseRoute("?plugin=tile-painter").view, "plugin")
  assert.equal(parseRoute("?plugin=tile-painter").pluginId, "tile-painter")
  // 出了 plugin 视图即丢弃。
  assert.equal(parseRoute("?view=assets&plugin=tile-painter").pluginId, null)
  assert.equal(parseRoute("?view=overview&plugin=tile-painter").pluginId, null)
  assert.equal(parseRoute("?view=maps&plugin=tile-painter").pluginId, null)
})

test("序列化：overview 省略 view，参数顺序 project → view → map → asset → path → plugin", () => {
  assert.equal(serializeRoute({ view: "overview", projectId: null, mapId: null }), "")
  assert.equal(serializeRoute({ view: "overview", projectId: "p1" }), "?project=p1")
  assert.equal(serializeRoute({ view: "maps", projectId: "p1" }), "?project=p1&view=maps")
  assert.equal(serializeRoute({ view: "maps", projectId: "p1", mapId: "m1" }), "?project=p1&view=maps&map=m1")
  assert.equal(serializeRoute({ view: "story", projectId: "p1" }), "?project=p1&view=story")
  assert.equal(serializeRoute({ view: "asset-editor", projectId: "p1" }), "?project=p1&view=asset-editor")
  assert.equal(serializeRoute({ view: "asset-editor", projectId: "p1", assetId: "a1" }), "?project=p1&view=asset-editor&asset=a1")
  assert.equal(serializeRoute({ view: "assets" }), "?view=assets")
  assert.equal(serializeRoute({ view: "assets", projectId: "p1", path: "folder1/folder2" }), "?project=p1&view=assets&path=folder1%2Ffolder2")
  assert.equal(serializeRoute({ view: "assets", path: "" }), "?view=assets")
  assert.equal(serializeRoute({ view: "plugin" }), "?view=plugin")
  assert.equal(serializeRoute({ view: "plugin", projectId: "p1", pluginId: "tile-painter" }), "?project=p1&view=plugin&plugin=tile-painter")
})

test("routeEquals：path 参与等价比较（目录切换产生历史条目）", () => {
  assert.equal(routeEquals({ view: "assets", path: "a" }, { view: "assets", path: "a" }), true)
  assert.equal(routeEquals({ view: "assets", path: "a" }, { view: "assets", path: "b" }), false)
  assert.equal(routeEquals({ view: "assets", path: "a" }, { view: "assets", path: null }), false)
  assert.equal(routeEquals({ view: "maps", path: "a" }, { view: "maps", path: null }), true)
})

test("routeEquals：pluginId 参与等价比较（切换插件产生历史条目）", () => {
  assert.equal(routeEquals({ view: "plugin", pluginId: "a" }, { view: "plugin", pluginId: "a" }), true)
  assert.equal(routeEquals({ view: "plugin", pluginId: "a" }, { view: "plugin", pluginId: "b" }), false)
  assert.equal(routeEquals({ view: "plugin", pluginId: "a" }, { view: "plugin", pluginId: null }), false)
  // 出了 plugin 视图 pluginId 归一化为 null，不参与比较。
  assert.equal(routeEquals({ view: "maps", pluginId: "a" }, { view: "maps" }), true)
})

test("switchesWorkspace：path 变化不卸载工作区", () => {
  assert.equal(switchesWorkspace({ view: "assets", path: "a" }, { view: "assets", path: "b" }), false)
  assert.equal(switchesWorkspace({ view: "assets", path: "a" }, { view: "maps" }), true)
})

test("switchesWorkspace：同视图内切换插件不卸载外壳（iframe 由 src 变化自行重载）", () => {
  assert.equal(switchesWorkspace({ view: "plugin", pluginId: "a" }, { view: "plugin", pluginId: "b" }), false)
  assert.equal(switchesWorkspace({ view: "plugin", pluginId: "a" }, { view: "maps" }), true)
  assert.equal(switchesWorkspace({ view: "maps" }, { view: "plugin", pluginId: "a" }), true)
  assert.equal(switchesWorkspace({ view: "plugin", pluginId: "a", projectId: "p1" }, { view: "plugin", pluginId: "a", projectId: "p2" }), true)
})

test("序列化对输入先归一化：非法 view 回退、map/asset/plugin 出视图即丢", () => {
  assert.equal(serializeRoute({ view: "assets", mapId: "m1" }), "?view=assets")
  assert.equal(serializeRoute({ view: "assets", assetId: "a1" }), "?view=assets")
  assert.equal(serializeRoute({ view: "assets", pluginId: "x1" }), "?view=assets")
  assert.equal(serializeRoute({ view: "bogus" }), "")
  assert.equal(serializeRoute({}), "")
  assert.equal(serializeRoute({ view: "maps", mapId: "m1", pluginId: "x1" }), "?view=maps&map=m1")
})

test("解析 ↔ 序列化往返稳定（含历史、插件与非法输入）", () => {
  const samples = [
    "",
    "?project=p1",
    "?project=p1&view=maps",
    "?project=p1&view=maps&map=m1",
    "?project=p1&view=assets",
    "?project=p1&view=assets&path=folder1",
    "?project=p1&view=assets&path=folder1%2Ffolder2",
    "?view=assets&path=%E5%89%A7%E6%9C%AC",
    "?map=m1",
    "?asset=a1",
    "?plugin=tile-painter",
    "?project=p1&view=asset-editor&asset=a1",
    "?project=p1&view=story",
    "?project=p1&view=plugin&plugin=tile-painter",
    "?project=p1&view=bogus&map=m1",
    "?project=p1&view=bogus&asset=a1",
    "?project=p1&view=bogus&plugin=tile-painter",
    "?view=overview&project=p1",
    "?view=plugin",
  ]
  for (const search of samples) {
    const once = serializeRoute(parseRoute(search))
    const twice = serializeRoute(parseRoute(once))
    assert.equal(once, twice, `往返不稳定：${search} → ${once} → ${twice}`)
  }
})

test("routeEquals：按归一化结果比较", () => {
  assert.ok(routeEquals(parseRoute("?project=p1&view=maps&map=m1"), { view: "maps", projectId: "p1", mapId: "m1" }))
  assert.ok(routeEquals(parseRoute("?project=p1&view=asset-editor&asset=a1"), { view: "asset-editor", projectId: "p1", assetId: "a1" }))
  assert.ok(routeEquals(parseRoute("?project=p1&view=plugin&plugin=tile-painter"), { view: "plugin", projectId: "p1", pluginId: "tile-painter" }))
  assert.ok(routeEquals({ view: "overview" }, {}))
  assert.ok(routeEquals({ view: "maps", mapId: null }, { view: "maps" }))
  assert.ok(!routeEquals({ view: "maps" }, { view: "assets" }))
  assert.ok(!routeEquals({ projectId: "p1" }, { projectId: "p2" }))
  assert.ok(!routeEquals({ view: "maps", mapId: "m1" }, { view: "maps", mapId: "m2" }))
  assert.ok(!routeEquals({ view: "asset-editor", assetId: "a1" }, { view: "asset-editor", assetId: "a2" }))
  assert.ok(!routeEquals({ view: "plugin", pluginId: "a" }, { view: "plugin", pluginId: "b" }))
})

test("switchesWorkspace：视图或档案变化才需守卫；仅地图/素材/插件变化不打断编辑", () => {
  assert.ok(switchesWorkspace({ view: "maps" }, { view: "overview" }))
  assert.ok(switchesWorkspace({ view: "overview" }, { view: "maps" }))
  assert.ok(switchesWorkspace({ view: "maps", projectId: "p1" }, { view: "maps", projectId: "p2" }))
  assert.ok(!switchesWorkspace({ view: "maps", mapId: "m1" }, { view: "maps", mapId: "m2" }))
  assert.ok(!switchesWorkspace({ view: "overview", projectId: "p1" }, { view: "overview", projectId: "p1" }))
  assert.ok(switchesWorkspace({ view: "assets" }, { view: "asset-editor" }))
  assert.ok(!switchesWorkspace({ view: "asset-editor", assetId: "a1" }, { view: "asset-editor", assetId: "a2" }))
  assert.ok(!switchesWorkspace({ view: "plugin", pluginId: "a" }, { view: "plugin", pluginId: "b" }))
})

test("ROUTE_VIEWS 与 DEFAULT_VIEW 契约", () => {
  assert.deepEqual(ROUTE_VIEWS, ["overview", "maps", "assets", "story", "asset-editor", "plugin"])
  assert.equal(DEFAULT_VIEW, "overview")
})

test("story 视图：无深链参数，切换视图/档案需过守卫", () => {
  assert.deepEqual(parseRoute("?project=p1&view=story"), {
    view: "story",
    projectId: "p1",
    mapId: null,
    assetId: null,
    path: null,
    pluginId: null,
  })
  assert.equal(switchesWorkspace({ view: "campaigns" }, { view: "story" }), true)
  assert.equal(switchesWorkspace({ view: "story" }, { view: "overview" }), true)
})