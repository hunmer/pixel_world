import assert from "node:assert/strict"
import { test } from "node:test"
import {
  ReleaseApiError,
  createReleasesClient,
  errorFromPayload,
  manifestPath,
  normalizeBaseUrl,
  parseManifest,
  releaseErrorDetail,
} from "./logic.mjs"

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

const campaignManifest = {
  schemaVersion: 1,
  projectId: PROJECT,
  version: "3",
  requires: ["campaign.v1", "battlefield.b2.v1"],
  entry: { kind: "campaign", path: "campaign/campaign.json" },
  files: [{ path: "campaign/campaign.json", sha256: "a".repeat(64), size: 128, mediaType: "application/json" }],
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
  assert.equal(manifestPath("", PROJECT, 3), `/api/v1/catalog/${PROJECT}/releases/3/manifest`)
  assert.equal(manifestPath("http://h", PROJECT, "12"), `http://h/api/v1/catalog/${PROJECT}/releases/12/manifest`)
})

test("端点路径：projectId 与 version 做 URI 编码，防路径注入", () => {
  assert.equal(manifestPath("", PROJECT, "1/../../x"), `/api/v1/catalog/${PROJECT}/releases/1%2F..%2F..%2Fx/manifest`)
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

test("parseManifest：完整清单归一化，非对象返回 null", () => {
  const manifest = parseManifest(campaignManifest)
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.projectId, PROJECT)
  assert.equal(manifest.version, "3")
  assert.deepEqual(manifest.requires, ["campaign.v1", "battlefield.b2.v1"])
  assert.deepEqual(manifest.entry, { kind: "campaign", path: "campaign/campaign.json" })
  assert.equal(manifest.files.length, 1)
  assert.equal(parseManifest(undefined), null)
  assert.equal(parseManifest("x"), null)
  assert.deepEqual(parseManifest({ files: [null, { path: "a" }] }).files, [{ path: "a", sha256: "", size: undefined, mediaType: undefined }])
})

test("createReleasesClient.fetchManifest：GET 指定版本、404 与空体", async () => {
  const { impl, calls } = mockFetch([jsonResponse(200, campaignManifest)])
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

test("战役版本历史保留关卡，忽略旧地图版本及其推荐指针", () => {
	const history = parseReleaseHistory(historyPayload)
	assert.equal(history.projectId, PROJECT)
	assert.equal(history.recommendedVersion, "2")
	assert.equal(history.releases.length, 1)
	assert.equal(history.releases[0].levelCount, 2)
	assert.equal(history.releases[0].levels[0].levelId, LEVEL)
	assert.equal(history.releases[0].levels[1].levelRevision, 2)
	assert.equal(parseReleaseHistory({ ...historyPayload, recommendedVersion: "1" }).recommendedVersion, null)
})

test("版本历史忽略坏记录并可按版本号排序", () => {
	const history = parseReleaseHistory({
		releases: [
			{ version: "12", kind: "campaign" },
			{ version: "3", kind: "campaign" },
			{ kind: "campaign" },
			"junk",
		],
	})
	assert.deepEqual(history.releases.map((release) => release.version), ["3", "12"])
	assert.deepEqual(sortReleasesNewestFirst(history.releases).map((release) => release.version), ["12", "3"])
	assert.throws(() => parseReleaseHistory(null), /不是有效对象/)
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
