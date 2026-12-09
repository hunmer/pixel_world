// plugins.test.mjs — 编辑器插件注册表纯函数契约测试（node --test 或直跑均可）。
import test from "node:test"
import assert from "node:assert/strict"
import {
  PLUGIN_ID_PATTERN,
  isValidPluginId,
  normalizeExternalPlugins,
  pluginEntryStatus,
  pluginIframeSrc,
} from "./plugins.mjs"

const ORIGIN = "http://127.0.0.1:5173"

test("插件 id 契约：小写字母开头 + 数字/连字符", () => {
  assert.equal(isValidPluginId("srpg-map"), true)
  assert.equal(isValidPluginId("a"), true)
  assert.equal(isValidPluginId("tile2paint"), true)
  assert.equal(isValidPluginId("x-1"), true)
  assert.equal(isValidPluginId("Srpg"), false, "大写开头拒绝")
  assert.equal(isValidPluginId("1abc"), false, "数字开头拒绝")
  assert.equal(isValidPluginId("-abc"), false, "连字符开头拒绝")
  assert.equal(isValidPluginId("a_b"), false, "下划线拒绝")
  assert.equal(isValidPluginId("a b"), false, "空格拒绝")
  assert.equal(isValidPluginId(""), false)
  assert.equal(isValidPluginId(null), false)
  assert.equal(isValidPluginId(undefined), false)
  assert.equal(isValidPluginId(42), false)
  assert.equal(PLUGIN_ID_PATTERN.source, "^[a-z][a-z0-9-]*$")
})

test("entryUrl 契约：同站 + /api/v1/editor-plugins/<id>/files/ 路径", () => {
  const ok = pluginEntryStatus("/api/v1/editor-plugins/tile-painter/files/index.html", "tile-painter", ORIGIN)
  assert.deepEqual(ok, { ok: true, path: "/api/v1/editor-plugins/tile-painter/files/index.html" })
  // 绝对同源 URL 等价接受。
  assert.equal(
    pluginEntryStatus(`${ORIGIN}/api/v1/editor-plugins/tile-painter/files/index.html`, "tile-painter", ORIGIN).ok,
    true,
  )
  // 目录式路径（结尾斜杠）与深层文件均可。
  assert.equal(pluginEntryStatus("/api/v1/editor-plugins/x/files/", "x", ORIGIN).ok, true)
  assert.equal(pluginEntryStatus("/api/v1/editor-plugins/x/files/app/main.html", "x", ORIGIN).ok, true)
  // 跨站 / 异协议拒绝。
  assert.equal(pluginEntryStatus("http://evil.example/api/v1/editor-plugins/x/files/i.html", "x", ORIGIN).reason, "entry-cross-origin")
  assert.equal(pluginEntryStatus("javascript:alert(1)", "x", ORIGIN).reason, "entry-cross-origin")
  assert.equal(pluginEntryStatus("data:text/html,hi", "x", ORIGIN).reason, "entry-cross-origin")
  // 路径不符契约拒绝。
  assert.equal(pluginEntryStatus("/api/v1/other/x/files/i.html", "x", ORIGIN).reason, "entry-not-plugin-files")
  assert.equal(pluginEntryStatus("/api/v1/editor-plugins/x/index.html", "x", ORIGIN).reason, "entry-not-plugin-files")
  assert.equal(pluginEntryStatus("/api/v1/editor-plugins/files/i.html", "x", ORIGIN).reason, "entry-not-plugin-files")
  // 路径中的 <id> 与插件 id 不一致拒绝。
  assert.equal(pluginEntryStatus("/api/v1/editor-plugins/other/files/i.html", "x", ORIGIN).reason, "entry-plugin-mismatch")
  // 空 / 非法输入。
  assert.equal(pluginEntryStatus("", "x", ORIGIN).reason, "entry-empty")
  assert.equal(pluginEntryStatus(null, "x", ORIGIN).reason, "entry-empty")
  assert.equal(pluginEntryStatus("/api/v1/editor-plugins/x/files/i.html", "X1", ORIGIN).reason, "plugin-id-invalid")
  assert.equal(pluginEntryStatus("/api/v1/editor-plugins/x/files/i.html", "x", "").reason, "origin-missing")
  // 畸形 URL（带空格）按相对路径解析后不符 files 契约拒绝。
  assert.equal(pluginEntryStatus("/api/v1/editor-plugins/x/ files/i.html", "x", ORIGIN).reason, "entry-not-plugin-files")
})

test("档案插件入口仅用于对应档案，iframe 保留静态资源路径", () => {
  const projectId = "45548ee8-2e78-4a0a-8e02-1c50e7fceec1"
  const href = `/api/v1/editor-plugins/projects/${projectId}/${"a".repeat(64)}/dialogue/files/index.html`
  assert.equal(pluginEntryStatus(href, "dialogue", ORIGIN).reason, "entry-project-mismatch")
  assert.equal(pluginIframeSrc(href, "dialogue", { origin: ORIGIN, projectId: "other" }), null)
  assert.equal(pluginIframeSrc(href, "dialogue", { origin: ORIGIN, projectId }), `${href}?projectId=${projectId}&pluginId=dialogue`)
})

test("iframe src：追加 projectId 与 pluginId，保留已有查询参数，绝不附加 token", () => {
  assert.equal(
    pluginIframeSrc("/api/v1/editor-plugins/tile-painter/files/index.html", "tile-painter", {
      origin: ORIGIN,
      projectId: "p1",
    }),
    "/api/v1/editor-plugins/tile-painter/files/index.html?projectId=p1&pluginId=tile-painter",
  )
  // 无当前档案时省略 projectId，pluginId 仍传。
  assert.equal(
    pluginIframeSrc("/api/v1/editor-plugins/x/files/index.html", "x", { origin: ORIGIN, projectId: null }),
    "/api/v1/editor-plugins/x/files/index.html?pluginId=x",
  )
  // 已有查询参数保留；同名 projectId 覆盖为当前档案。
  assert.equal(
    pluginIframeSrc("/api/v1/editor-plugins/x/files/index.html?theme=dark&projectId=old", "x", {
      origin: ORIGIN,
      projectId: "p2",
    }),
    "/api/v1/editor-plugins/x/files/index.html?theme=dark&projectId=p2&pluginId=x",
  )
  // entryUrl 不符契约（跨站 / 路径错）→ null，由调用方渲染不可用态。
  assert.equal(pluginIframeSrc("http://evil.example/x", "x", { origin: ORIGIN, projectId: "p1" }), null)
  assert.equal(pluginIframeSrc("/api/v1/other/x/files/i.html", "x", { origin: ORIGIN, projectId: "p1" }), null)
  // origin 缺失 → null。
  assert.equal(pluginIframeSrc("/api/v1/editor-plugins/x/files/i.html", "x", { projectId: "p1" }), null)
})

test("外部清单归一化：合法条目通过，非法条目拒绝，内置 id 冲突时内置优先", () => {
  const payload = {
    plugins: [
      { id: "tile-painter", label: "贴图绘制", entryUrl: "/api/v1/editor-plugins/tile-painter/files/index.html" },
      // 与内置 srpg-map 冲突：丢弃（内置优先）。
      { id: "srpg-map", label: "假地图", entryUrl: "/api/v1/editor-plugins/srpg-map/files/index.html" },
      // 非法 id。
      { id: "Bad_Id", label: "坏 id", entryUrl: "/api/v1/editor-plugins/bad/files/index.html" },
      // 空 label。
      { id: "no-label", label: "  ", entryUrl: "/api/v1/editor-plugins/no-label/files/index.html" },
      // 跨站 entryUrl。
      { id: "evil", label: "外站", entryUrl: "http://evil.example/api/v1/editor-plugins/evil/files/index.html" },
      // 路径 id 不匹配。
      { id: "mismatch", label: "错位", entryUrl: "/api/v1/editor-plugins/other/files/index.html" },
    ],
  }
  const result = normalizeExternalPlugins(payload, { origin: ORIGIN, builtinIds: ["srpg-map"] })
  assert.equal(result.error, null)
  assert.deepEqual(result.plugins, [
    { id: "tile-painter", label: "贴图绘制", entryUrl: "/api/v1/editor-plugins/tile-painter/files/index.html" },
  ])
  const reasons = Object.fromEntries(result.rejected.map((entry) => [entry.id ?? "?", entry.reason]))
  assert.equal(reasons["srpg-map"], "duplicate")
  assert.equal(reasons["no-label"], "label-empty")
  assert.equal(reasons["evil"], "entry-cross-origin")
  assert.equal(reasons["mismatch"], "entry-plugin-mismatch")
  // 非法 id 的拒绝项连 id 都不留（不进导航）。
  assert.ok(result.rejected.some((entry) => entry.id === null && entry.reason === "id-invalid"))
})

test("外部清单归一化：外部重复 id 取首个，顺序保留", () => {
  const payload = {
    plugins: [
      { id: "a", label: "第一个", entryUrl: "/api/v1/editor-plugins/a/files/index.html" },
      { id: "b", label: "第二个", entryUrl: "/api/v1/editor-plugins/b/files/index.html" },
      { id: "a", label: "重复", entryUrl: "/api/v1/editor-plugins/a/files/index.html" },
    ],
  }
  const result = normalizeExternalPlugins(payload, { origin: ORIGIN, builtinIds: [] })
  assert.deepEqual(result.plugins.map((plugin) => plugin.id), ["a", "b"])
  assert.deepEqual(result.rejected.map((entry) => entry.reason), ["duplicate"])
  assert.equal(result.rejected[0].label, "重复")
})

test("外部清单归一化：payload 形状不符 → error（调用方按加载失败处理）", () => {
  for (const payload of [null, undefined, 42, "plugins", [], { plugins: "not-array" }, {}]) {
    const result = normalizeExternalPlugins(payload, { origin: ORIGIN })
    assert.equal(result.error, "插件清单格式不符：应为 {plugins:[{id,label,entryUrl}]}。")
    assert.deepEqual(result.plugins, [])
  }
  // origin 缺失。
  const noOrigin = normalizeExternalPlugins({ plugins: [] }, {})
  assert.equal(noOrigin.error, "插件清单缺少站点 origin。")
  // 合法空清单 → ready 空列表。
  const empty = normalizeExternalPlugins({ plugins: [] }, { origin: ORIGIN })
  assert.deepEqual(empty, { plugins: [], rejected: [], error: null })
})
