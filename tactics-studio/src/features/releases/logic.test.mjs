import assert from "node:assert/strict"
import { test } from "node:test"
import {
  ReleaseApiError,
  canPublish,
  catalogPath,
  createReleasesClient,
  errorFromPayload,
  manifestPath,
  normalizeBaseUrl,
  parseCatalog,
  parseManifest,
  parsePublishResult,
  releaseErrorDetail,
  releasesPath,
} from "./logic.mjs"

// logic.test.mjs — releases/logic.mjs 的契约测试（纯 Node，不依赖 server 运行）。
// 验收对应 P2 网页发布面板任务：
//   * 端点形状对齐 server/releases.mjs：POST /projects/:id/releases、GET /catalog、
//     GET /catalog/:id/releases/:version/manifest；
//   * baseUrl 归一化（空 = 同源相对路径）；
//   * 发布门禁（dirty 草稿禁止发布）；
//   * 响应/错误归一化（201 新发布、200 幂等、409 带 revision、400 带 path、网络失败 status 0）。

const PROJECT = "01234567-89ab-cdef-4abc-987654321000"
const MAP = "ffffffff-ffff-4fff-8fff-ffffffffffff"

function isReleaseApiError(error) {
  return error instanceof ReleaseApiError
}

// 抛错断言：必须是 ReleaseApiError 且消息包含全部片段。
function assertReleaseError(action, ...fragments) {
  let caught
  try {
    action()
  } catch (error) {
    caught = error
  }
  assert.ok(isReleaseApiError(caught), `应抛 ReleaseApiError，实际: ${caught && caught.constructor.name}`)
  for (const fragment of fragments) {
    assert.ok(caught.message.includes(fragment), `消息应包含「${fragment}」，实际: ${caught.message}`)
  }
  return caught
}

// 最小 fetch mock：记录请求参数，按脚本依次返回响应。
function mockFetch(script) {
  const calls = []
  const impl = async (path, init) => {
    calls.push({ path, init })
    const step = script[Math.min(calls.length - 1, script.length - 1)]
    if (typeof step === "function") return step(path, init)
    return step
  }
  return { impl, calls }
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
    json: async () => JSON.parse(JSON.stringify(payload)),
  }
}

function textResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => body }
}

const publishEnvelope = {
  version: "3",
  release: {
    mapId: MAP,
    draftRevision: 7,
    createdAt: "2026-12-07T02:00:00.000Z",
    manifest: `/api/v1/catalog/${PROJECT}/releases/3/manifest`,
  },
  manifest: {
    schemaVersion: 1,
    projectId: PROJECT,
    version: "3",
    draftRevision: 7,
    requires: ["battlefield.b2.v1", "builtin.content.v1"],
    entry: { kind: "battlefield", path: "maps/entry.json" },
    files: [{ path: "maps/entry.json", sha256: "a".repeat(64), size: 128, mediaType: "application/json" }],
  },
  validation: { ok: true, requires: ["battlefield.b2.v1", "builtin.content.v1"] },
}

test("normalizeBaseUrl：空白归同源，去尾斜杠，保留路径前缀", () => {
  assert.equal(normalizeBaseUrl(undefined), "")
  assert.equal(normalizeBaseUrl(null), "")
  assert.equal(normalizeBaseUrl(""), "")
  assert.equal(normalizeBaseUrl("   "), "")
  assert.equal(normalizeBaseUrl("http://127.0.0.1:4318"), "http://127.0.0.1:4318")
  assert.equal(normalizeBaseUrl("http://127.0.0.1:4318/"), "http://127.0.0.1:4318")
  assert.equal(normalizeBaseUrl("http://127.0.0.1:4318///"), "http://127.0.0.1:4318")
  assert.equal(normalizeBaseUrl(" https://studio.example.com/tactics/ "), "https://studio.example.com/tactics")
})

test("端点路径：空 base 走同源相对路径，非空 base 前缀拼接", () => {
  assert.equal(releasesPath("", PROJECT), `/api/v1/projects/${PROJECT}/releases`)
  assert.equal(releasesPath("http://h", PROJECT), `http://h/api/v1/projects/${PROJECT}/releases`)
  assert.equal(catalogPath(""), "/api/v1/catalog")
  assert.equal(catalogPath("http://h/"), "http://h/api/v1/catalog")
  assert.equal(manifestPath("", PROJECT, 3), `/api/v1/catalog/${PROJECT}/releases/3/manifest`)
  assert.equal(manifestPath("http://h", PROJECT, "12"), `http://h/api/v1/catalog/${PROJECT}/releases/12/manifest`)
})

test("端点路径：projectId 与 version 做 URI 编码，防路径注入", () => {
  assert.equal(releasesPath("", "a b"), "/api/v1/projects/a%20b/releases")
  assert.equal(manifestPath("", PROJECT, "1/../../x"), `/api/v1/catalog/${PROJECT}/releases/1%2F..%2F..%2Fx/manifest`)
})

test("canPublish：无地图 / 无有效修订 / dirty 分别拒绝并给出中文原因", () => {
  assert.deepEqual(canPublish({ mapId: null, revision: 3, dirty: false }), { ok: false, reason: "尚未选择地图草稿。" })
  assert.deepEqual(canPublish({ mapId: MAP, revision: null, dirty: false }), { ok: false, reason: "当前草稿没有有效的修订号。" })
  assert.deepEqual(canPublish({ mapId: MAP, revision: 0, dirty: false }), { ok: false, reason: "当前草稿没有有效的修订号。" })
  const dirtyGate = canPublish({ mapId: MAP, revision: 5, dirty: true })
  assert.equal(dirtyGate.ok, false)
  assert.ok(dirtyGate.reason.includes("未保存"))
  assert.ok(dirtyGate.reason.includes("r5"))
  assert.deepEqual(canPublish({ mapId: MAP, revision: 5, dirty: false }), { ok: true })
})

test("errorFromPayload：提取 error/revision/path，缺失时回退 HTTP 文案", () => {
  const conflict = errorFromPayload(409, { error: "草稿修订已更新，只能发布当前已保存的修订。", revision: 9 })
  assert.ok(isReleaseApiError(conflict))
  assert.equal(conflict.status, 409)
  assert.equal(conflict.revision, 9)
  assert.equal(conflict.path, undefined)
  const invalid = errorFromPayload(400, { error: "mapId 必须是地图草稿 UUID。", path: "mapId" })
  assert.equal(invalid.path, "mapId")
  assert.equal(invalid.revision, undefined)
  const fallback = errorFromPayload(500, {})
  assert.equal(fallback.message, "请求失败（HTTP 500）")
  const nonObject = errorFromPayload(502, "gateway")
  assert.equal(nonObject.message, "请求失败（HTTP 502）")
})

test("releaseErrorDetail：API 错误的 message + detail（字段 / 修订 / 网络排查）", () => {
  const invalid = releaseErrorDetail(new ReleaseApiError("mapId 必须是地图草稿 UUID。", 400, { path: "mapId" }))
  assert.deepEqual(invalid, {
    message: "mapId 必须是地图草稿 UUID。",
    detail: "出错字段：mapId",
    status: 400,
  })

  const conflict = releaseErrorDetail(
    new ReleaseApiError("草稿修订已更新，只能发布当前已保存的修订。", 409, { revision: 9 }),
  )
  assert.equal(conflict.detail, "服务端当前修订 r9")

  const offline = releaseErrorDetail(new ReleaseApiError("网络请求失败。", 0))
  assert.ok(offline.detail.includes("无法连接服务"))
  assert.ok(offline.detail.includes("端口"))

  // 多种定位信息用中文分号拼接；无任何定位信息时不产生 detail 字段。
  const rich = releaseErrorDetail(
    new ReleaseApiError("发布失败。", 0, { path: "revision", revision: 12 }),
  )
  assert.equal(rich.detail, "出错字段：revision；服务端当前修订 r12；无法连接服务：请检查地址、端口与服务是否在运行。")
  const plain = releaseErrorDetail(new ReleaseApiError("请求失败（HTTP 500）", 500))
  assert.deepEqual(plain, { message: "请求失败（HTTP 500）", status: 500 })
})

test("releaseErrorDetail：非 ReleaseApiError 回退为单行 message", () => {
  assert.deepEqual(releaseErrorDetail(new Error("boom")), { message: "boom" })
  assert.deepEqual(releaseErrorDetail("plain string"), { message: "plain string" })
  assert.deepEqual(releaseErrorDetail(null), { message: "null" })
})

test("parsePublishResult：201 完整信封归一化，200 标记幂等", () => {
  const created = parsePublishResult(publishEnvelope, 201)
  assert.equal(created.version, "3")
  assert.equal(created.idempotent, false)
  assert.equal(created.release.mapId, MAP)
  assert.equal(created.release.draftRevision, 7)
  assert.equal(created.release.createdAt, "2026-12-07T02:00:00.000Z")
  assert.equal(created.release.manifest, `/api/v1/catalog/${PROJECT}/releases/3/manifest`)
  assert.equal(created.validation.ok, true)
  assert.deepEqual(created.validation.requires, ["battlefield.b2.v1", "builtin.content.v1"])
  assert.equal(created.manifest.entry.path, "maps/entry.json")
  assert.equal(created.manifest.files[0].sha256, "a".repeat(64))
  assert.equal(created.manifest.files[0].size, 128)

  const idempotent = parsePublishResult(publishEnvelope, 200)
  assert.equal(idempotent.idempotent, true)
})

test("parsePublishResult：version 缺失或非字符串视为协议错误", () => {
  assertReleaseError(() => parsePublishResult({}, 201), "缺少 version")
  assertReleaseError(() => parsePublishResult({ version: 3 }, 201), "缺少 version")
  assertReleaseError(() => parsePublishResult("nope", 201), "不是有效对象")
})

test("parsePublishResult：release/validation 缺失时给安全默认值", () => {
  const minimal = parsePublishResult({ version: "1" }, 201)
  assert.equal(minimal.version, "1")
  assert.deepEqual(minimal.release, { mapId: undefined, draftRevision: undefined, createdAt: undefined, manifest: undefined })
  assert.equal(minimal.validation.ok, false)
  assert.deepEqual(minimal.validation.requires, [])
  assert.equal(minimal.manifest, null)
})

test("parseCatalog：projects 逐项映射，坏元素与坏字段降级", () => {
  const catalog = parseCatalog({
    schemaVersion: 1,
    serverId: "server-uuid",
    projects: [
      { id: PROJECT, name: "像素世界", recommendedVersion: "3" },
      { id: "other", name: "另一个", recommendedVersion: null },
      "garbage",
      { id: 42 },
    ],
  })
  assert.equal(catalog.schemaVersion, 1)
  assert.equal(catalog.serverId, "server-uuid")
  assert.equal(catalog.projects.length, 3)
  assert.deepEqual(catalog.projects[0], { id: PROJECT, name: "像素世界", recommendedVersion: "3" })
  assert.deepEqual(catalog.projects[2], { id: "", name: "", recommendedVersion: null })

  const empty = parseCatalog({ projects: [] })
  assert.deepEqual(empty.projects, [])
  assert.equal(empty.serverId, undefined)
  assertReleaseError(() => parseCatalog([]), "不是有效对象")
})

test("parseManifest：完整清单归一化，非对象返回 null", () => {
  const manifest = parseManifest(publishEnvelope.manifest)
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.projectId, PROJECT)
  assert.equal(manifest.version, "3")
  assert.equal(manifest.draftRevision, 7)
  assert.deepEqual(manifest.requires, ["battlefield.b2.v1", "builtin.content.v1"])
  assert.deepEqual(manifest.entry, { kind: "battlefield", path: "maps/entry.json" })
  assert.equal(manifest.files.length, 1)
  assert.equal(parseManifest(undefined), null)
  assert.equal(parseManifest("x"), null)
  assert.deepEqual(parseManifest({ files: [null, { path: "a" }] }).files, [{ path: "a", sha256: "", size: undefined, mediaType: undefined }])
})

test("createReleasesClient.publishRelease：POST 形状与请求体对齐服务端", async () => {
  const { impl, calls } = mockFetch([jsonResponse(201, publishEnvelope)])
  const client = createReleasesClient({ baseUrl: "http://127.0.0.1:9999", fetchImpl: impl })
  const result = await client.publishRelease(PROJECT, { mapId: MAP, revision: 7 })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, `http://127.0.0.1:9999/api/v1/projects/${PROJECT}/releases`)
  assert.equal(calls[0].init.method, "POST")
  assert.equal(calls[0].init.headers["Content-Type"], "application/json")
  assert.deepEqual(JSON.parse(calls[0].init.body), { mapId: MAP, revision: 7 })
  assert.equal(result.version, "3")
  assert.equal(result.idempotent, false)
})

test("createReleasesClient.publishRelease：409 归一化为带 revision 的错误", async () => {
  const { impl } = mockFetch([jsonResponse(409, { error: "草稿修订已更新，只能发布当前已保存的修订。", revision: 9 })])
  const client = createReleasesClient({ fetchImpl: impl })
  await assert.rejects(
    () => client.publishRelease(PROJECT, { mapId: MAP, revision: 7 }),
    (error) => isReleaseApiError(error) && error.status === 409 && error.revision === 9,
  )
})

test("createReleasesClient.publishRelease：400 带 path、非 JSON 体、网络失败", async () => {
  const badRequest = createReleasesClient({ fetchImpl: mockFetch([jsonResponse(400, { error: "revision 必须是不小于 1 的整数。", path: "revision" })]).impl })
  await assert.rejects(
    () => badRequest.publishRelease(PROJECT, { mapId: MAP, revision: 0 }),
    (error) => isReleaseApiError(error) && error.path === "revision",
  )

  const broken = createReleasesClient({ fetchImpl: mockFetch([textResponse(201, "<html>")]).impl })
  await assert.rejects(
    () => broken.publishRelease(PROJECT, { mapId: MAP, revision: 7 }),
    (error) => isReleaseApiError(error) && error.message.includes("不是有效 JSON"),
  )

  const offline = createReleasesClient({
    fetchImpl: async () => {
      throw new TypeError("fetch failed")
    },
  })
  await assert.rejects(
    () => offline.publishRelease(PROJECT, { mapId: MAP, revision: 7 }),
    (error) => isReleaseApiError(error) && error.status === 0 && error.message.includes("网络请求失败"),
  )
})

test("createReleasesClient.fetchCatalog：GET 同源路径并归一化", async () => {
  const { impl, calls } = mockFetch([
    jsonResponse(200, { schemaVersion: 1, serverId: "sid", projects: [{ id: PROJECT, name: "像素世界", recommendedVersion: "3" }] }),
  ])
  const client = createReleasesClient({ fetchImpl: impl })
  const catalog = await client.fetchCatalog()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, "/api/v1/catalog")
  assert.equal(calls[0].init, undefined)
  assert.equal(catalog.projects[0].recommendedVersion, "3")
})

test("createReleasesClient.fetchCatalog：错误体与非 JSON 体归一化", async () => {
  const failing = createReleasesClient({ fetchImpl: mockFetch([jsonResponse(500, { error: "目录读取失败。" })]).impl })
  await assert.rejects(
    () => failing.fetchCatalog(),
    (error) => isReleaseApiError(error) && error.status === 500 && error.message === "目录读取失败。",
  )

  const broken = createReleasesClient({ fetchImpl: mockFetch([textResponse(200, "not-json")]).impl })
  await assert.rejects(
    () => broken.fetchCatalog(),
    (error) => isReleaseApiError(error) && error.message.includes("无法解析"),
  )
})

test("createReleasesClient.fetchManifest：GET 指定版本、404 与空体", async () => {
  const { impl, calls } = mockFetch([jsonResponse(200, publishEnvelope.manifest)])
  const client = createReleasesClient({ baseUrl: "http://h", fetchImpl: impl })
  const manifest = await client.fetchManifest(PROJECT, "3")
  assert.equal(calls[0].path, `http://h/api/v1/catalog/${PROJECT}/releases/3/manifest`)
  assert.equal(manifest.version, "3")
  assert.equal(manifest.files[0].size, 128)

  const missing = createReleasesClient({ fetchImpl: mockFetch([jsonResponse(404, { error: "找不到发布版本。" })]).impl })
  await assert.rejects(
    () => missing.fetchManifest(PROJECT, "99"),
    (error) => isReleaseApiError(error) && error.status === 404 && error.message === "找不到发布版本。",
  )

  const empty = createReleasesClient({ fetchImpl: mockFetch([textResponse(200, "")]).impl })
  await assert.rejects(
    () => empty.fetchManifest(PROJECT, "3"),
    (error) => isReleaseApiError(error) && error.message.includes("清单为空"),
  )
})

test("createReleasesClient：fetchImpl 非函数直接拒绝配置错误", () => {
  assert.throws(() => createReleasesClient({ fetchImpl: null }), TypeError)
})

// ---------------------------------------------------------------------------
// P5：版本历史、推荐切换与协作。

import {
	claimPath,
	collaboratorsPath,
	createAccessClient,
	describeReleaseSummary,
	historyPath,
	isValidUuid,
	parseCollaboratorsResult,
	parseRegisteredUser,
	parseReleaseHistory,
	parseSession,
	recommendedPath,
	sessionPath,
	sortReleasesNewestFirst,
	usersPath,
} from "./logic.mjs"

const COLLABORATOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const LEVEL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

const historyPayload = {
	projectId: PROJECT,
	recommendedVersion: "2",
	releases: [
		{
			version: "1",
			mapId: MAP,
			draftRevision: 3,
			createdAt: "2026-12-07T01:00:00.000Z",
			depsFingerprint: "f1",
		},
		{
			version: "2",
			kind: "campaign",
			levelsKey: `${LEVEL}@lvl1@${MAP}@2`,
			levels: [
				{ levelId: LEVEL, levelRevision: 1, mapId: MAP, mapRevision: 2 },
				{ levelId: LEVEL, levelRevision: 2, mapId: MAP, mapRevision: 2 },
			],
			createdAt: "2026-12-07T02:00:00.000Z",
			depsFingerprint: "f2",
		},
	],
}

test("P5 端点路径：历史 / 推荐指针 / 会话 / 注册 / 协作者 / 认领", () => {
	assert.equal(historyPath("", PROJECT), `/api/v1/projects/${PROJECT}/releases`)
	assert.equal(historyPath("http://h", PROJECT), `http://h/api/v1/projects/${PROJECT}/releases`)
	assert.equal(recommendedPath("", PROJECT), `/api/v1/projects/${PROJECT}/recommended`)
	assert.equal(sessionPath("http://h/"), "http://h/api/v1/session")
	assert.equal(usersPath(""), "/api/v1/users")
	assert.equal(collaboratorsPath("http://h", PROJECT), `http://h/api/v1/projects/${PROJECT}/collaborators`)
	assert.equal(claimPath("", PROJECT), `/api/v1/projects/${PROJECT}/claim`)
})

test("isValidUuid：v4 口径（大小写不敏感、拒绝 v1/空/带空白）", () => {
	const UUID_OK = "01234567-89ab-4cde-a000-987654321000"
	assert.equal(isValidUuid(UUID_OK), true)
	assert.equal(isValidUuid(UUID_OK.toUpperCase()), true)
	assert.equal(isValidUuid(COLLABORATOR), true)
	assert.equal(isValidUuid("not-a-uuid"), false)
	assert.equal(isValidUuid(` ${UUID_OK}`), false)
	assert.equal(isValidUuid(""), false)
	assert.equal(isValidUuid(null), false)
	assert.equal(isValidUuid(42), false)
})

test("parseReleaseHistory：区分地图与战役版本，宽松映射 + 升序重排", () => {
	const history = parseReleaseHistory(historyPayload)
	assert.equal(history.projectId, PROJECT)
	assert.equal(history.recommendedVersion, "2")
	assert.equal(history.releases.length, 2)

	const [mapRelease, campaignRelease] = history.releases
	assert.equal(mapRelease.kind, "map")
	assert.equal(mapRelease.mapId, MAP)
	assert.equal(mapRelease.draftRevision, 3)
	assert.equal(mapRelease.levelCount, undefined)

	assert.equal(campaignRelease.kind, "campaign")
	assert.equal(campaignRelease.levelCount, 2)
	assert.equal(campaignRelease.levels[0].levelId, LEVEL)
	assert.equal(campaignRelease.levels[1].levelRevision, 2)
	assert.equal(campaignRelease.mapId, undefined)
})

test("parseReleaseHistory：坏元素降级、无推荐指针为 null、非对象拒绝", () => {
	const history = parseReleaseHistory({
		projectId: PROJECT,
		releases: [
			{ version: "3", mapId: MAP, createdAt: "x" },
			{ mapId: MAP },
			"junk",
		],
	})
	assert.equal(history.recommendedVersion, null)
	assert.equal(history.releases.length, 1)
	assert.equal(history.releases[0].version, "3")

	assert.throws(() => parseReleaseHistory(null), /不是有效对象/)
	assert.throws(() => parseReleaseHistory([]), /不是有效对象/)
})

test("sortReleasesNewestFirst + describeReleaseSummary：最新在前、类型标签区分两类版本", () => {
	const { releases } = parseReleaseHistory(historyPayload)
	const sorted = sortReleasesNewestFirst(releases)
	assert.deepEqual(
		sorted.map((release) => release.version),
		["2", "1"],
	)

	const mapSummary = describeReleaseSummary(sorted[1])
	assert.equal(mapSummary.typeLabel, "地图")
	assert.equal(mapSummary.detail, "修订 r3")

	const campaignSummary = describeReleaseSummary(sorted[0])
	assert.equal(campaignSummary.typeLabel, "战役")
	assert.equal(campaignSummary.detail, "2 个关卡")

	// 缺修订号的地图版本：明细为空但不抛错。
	assert.deepEqual(describeReleaseSummary({ version: "9", kind: "map" }), { typeLabel: "地图", detail: "" })
})

test("createReleasesClient.listReleases：GET 历史、401 与 404 错误归一", async () => {
	const { impl, calls } = mockFetch([jsonResponse(200, historyPayload)])
	const client = createReleasesClient({ baseUrl: "http://h", fetchImpl: impl })
	const history = await client.listReleases(PROJECT)
	assert.equal(calls[0].path, `http://h/api/v1/projects/${PROJECT}/releases`)
	assert.equal(history.recommendedVersion, "2")

	const denied = createReleasesClient({ fetchImpl: mockFetch([jsonResponse(401, { error: "需要登录后才能预览草稿。" })]).impl })
	await assert.rejects(
		() => denied.listReleases(PROJECT),
		(error) => isReleaseApiError(error) && error.status === 401,
	)

	const missing = createReleasesClient({ fetchImpl: mockFetch([jsonResponse(404, { error: "找不到游戏档案。" })]).impl })
	await assert.rejects(
		() => missing.listReleases(PROJECT),
		(error) => isReleaseApiError(error) && error.status === 404,
	)
})

test("createReleasesClient.setRecommended：PUT 指针、响应含 previous、400/404 拒绝", async () => {
	const { impl, calls } = mockFetch([
		jsonResponse(200, { projectId: PROJECT, recommendedVersion: "1", previous: "2" }),
	])
	const client = createReleasesClient({ baseUrl: "http://h", fetchImpl: impl })
	const result = await client.setRecommended(PROJECT, "1")
	assert.equal(calls[0].path, `http://h/api/v1/projects/${PROJECT}/recommended`)
	assert.equal(calls[0].init.method, "PUT")
	assert.deepEqual(JSON.parse(calls[0].init.body), { version: "1" })
	assert.deepEqual(result, { projectId: PROJECT, recommendedVersion: "1", previous: "2" })

	const bad = createReleasesClient({ fetchImpl: mockFetch([jsonResponse(400, { error: "version 必须是不带前导零的发布版本号字符串。", path: "version" })]).impl })
	await assert.rejects(
		() => bad.setRecommended(PROJECT, "01"),
		(error) => isReleaseApiError(error) && error.status === 400 && error.path === "version",
	)

	const gone = createReleasesClient({ fetchImpl: mockFetch([jsonResponse(404, { error: "找不到发布版本。" })]).impl })
	await assert.rejects(
		() => gone.setRecommended(PROJECT, "99"),
		(error) => isReleaseApiError(error) && error.status === 404,
	)
})

test("parseSession / parseRegisteredUser / parseCollaboratorsResult：归一化与协议错误", () => {
	assert.deepEqual(parseSession({ mode: "local", user: null }), { mode: "local", user: null })
	assert.deepEqual(
		parseSession({ mode: "accounts", user: { id: COLLABORATOR, name: "协作者甲" } }),
		{ mode: "accounts", user: { id: COLLABORATOR, name: "协作者甲" } },
	)
	// 未知 mode 落回 local；user 缺 id 视为未登录。
	assert.deepEqual(parseSession({ mode: "other", user: { name: "x" } }), { mode: "local", user: null })
	assert.throws(() => parseSession("x"), /不是有效对象/)

	const registered = parseRegisteredUser({ id: COLLABORATOR, name: "甲", token: "t0" })
	assert.equal(registered.token, "t0")
	assert.throws(() => parseRegisteredUser({ id: COLLABORATOR, name: "甲" }), /缺少 token/)

	const collaborators = parseCollaboratorsResult({
		projectId: PROJECT,
		collaborators: [COLLABORATOR, 42, "junk"],
	})
	assert.deepEqual(collaborators, { projectId: PROJECT, collaborators: [COLLABORATOR] })
	assert.throws(() => parseCollaboratorsResult({ projectId: PROJECT }), /无效/)
})

test("createAccessClient：Bearer token 注入 Authorization 头", async () => {
	const { impl, calls } = mockFetch([jsonResponse(200, { mode: "accounts", user: { id: COLLABORATOR, name: "甲" } })])
	const client = createAccessClient({ baseUrl: "http://h", token: " secret-token ", fetchImpl: impl })
	await client.fetchSession()
	assert.equal(calls[0].path, "http://h/api/v1/session")
	assert.equal(calls[0].init.headers.Authorization, "Bearer secret-token")

	const anonymous = createAccessClient({ fetchImpl: mockFetch([jsonResponse(200, { mode: "local", user: null })]).impl })
	await anonymous.fetchSession()
})

test("createAccessClient.registerUser：POST 名称、403 本地模式错误透传", async () => {
	const { impl, calls } = mockFetch([jsonResponse(201, { id: COLLABORATOR, name: "甲", token: "t0" })])
	const client = createAccessClient({ fetchImpl: impl })
	const registered = await client.registerUser("甲")
	assert.equal(calls[0].path, "/api/v1/users")
	assert.equal(calls[0].init.method, "POST")
	assert.deepEqual(JSON.parse(calls[0].init.body), { name: "甲" })
	assert.equal(registered.token, "t0")

	const localMode = createAccessClient({
		fetchImpl: mockFetch([jsonResponse(403, { error: "本地模式无需账号；设置 STUDIO_ACCESS=accounts 启用账号与协作。" })]).impl,
	})
	await assert.rejects(
		() => localMode.registerUser("甲"),
		(error) => isReleaseApiError(error) && error.status === 403 && error.message.includes("本地模式无需账号"),
	)
})

test("createAccessClient.claimProject：POST 认领、409 已被认领", async () => {
	const { impl, calls } = mockFetch([jsonResponse(200, { project: { id: PROJECT, ownerId: COLLABORATOR } })])
	const client = createAccessClient({ baseUrl: "http://h", token: "t0", fetchImpl: impl })
	const project = await client.claimProject(PROJECT)
	assert.equal(calls[0].path, `http://h/api/v1/projects/${PROJECT}/claim`)
	assert.equal(calls[0].init.method, "POST")
	assert.equal(project.ownerId, COLLABORATOR)

	const conflict = createAccessClient({
		fetchImpl: mockFetch([jsonResponse(409, { error: "档案已被认领。" })]).impl,
	})
	await assert.rejects(
		() => conflict.claimProject(PROJECT),
		(error) => isReleaseApiError(error) && error.status === 409 && error.message === "档案已被认领。",
	)
})

test("createAccessClient.putCollaborators：PUT 全量替换、400 path 定位", async () => {
	const { impl, calls } = mockFetch([
		jsonResponse(200, { projectId: PROJECT, collaborators: [COLLABORATOR] }),
	])
	const client = createAccessClient({ baseUrl: "http://h", token: "t0", fetchImpl: impl })
	const result = await client.putCollaborators(PROJECT, [COLLABORATOR])
	assert.equal(calls[0].path, `http://h/api/v1/projects/${PROJECT}/collaborators`)
	assert.equal(calls[0].init.method, "PUT")
	assert.equal(calls[0].init.headers.Authorization, "Bearer t0")
	assert.deepEqual(JSON.parse(calls[0].init.body), { userIds: [COLLABORATOR] })
	assert.deepEqual(result, { projectId: PROJECT, collaborators: [COLLABORATOR] })

	const invalid = createAccessClient({
		fetchImpl: mockFetch([jsonResponse(400, { error: "账号不存在：xxx", path: "userIds[0]" })]).impl,
	})
	await assert.rejects(
		() => invalid.putCollaborators(PROJECT, ["xxx"]),
		(error) => isReleaseApiError(error) && error.status === 400 && error.path === "userIds[0]",
	)

	const forbidden = createAccessClient({
		fetchImpl: mockFetch([jsonResponse(403, { error: "只有档案作者可以执行此操作。" })]).impl,
	})
	await assert.rejects(
		() => forbidden.putCollaborators(PROJECT, [COLLABORATOR]),
		(error) => isReleaseApiError(error) && error.status === 403 && error.message.includes("作者"),
	)
})

test("createAccessClient：fetchImpl 非函数直接拒绝配置错误", () => {
	assert.throws(() => createAccessClient({ fetchImpl: null }), TypeError)
})
