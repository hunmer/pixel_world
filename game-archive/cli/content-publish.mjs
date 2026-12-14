// cli/content-publish.mjs — P5 通用内容目录发布（扫描 + 声明 + 409 补传 + 提交一条龙）。
//
// 用法：
//   node cli/content-publish.mjs --project <uuid> --game <gameId> --dir <目录>
//       [--entry items.json] [--capability content.v1]（可重复）
//       [--min-sdk 1.0.0] [--group "map2:maps/**"]（可重复，token:glob）
//       [--note "发布说明"] [--base-url URL] [--json]
//
// 流程：
//   1. 递归扫描目录（逻辑路径用正斜杠；跳过点开头的文件/目录与符号链接），
//      按扩展名推断 mediaType，逐文件算 sha256；
//   2. POST /api/v1/content/:gameId/:projectId/publish 提交发布声明；
//   3. 服务端比对共享池，缺字节返回 409 missing_blobs → 逐个
//      PUT /api/v1/content/:gameId/:projectId/blobs/:sha256 补传原始字节，
//      再重试声明（最多 3 轮）；全部就位即落不可变清单并回版本号；
//   4. 同内容重发幂等（200 回既有版本，不新建）。
//
// 启动组（--group token:glob）：按声明顺序取最后一个匹配的 token；未匹配的文件
// 归入默认组 startup。glob 语法：`**` 匹配任意层级（含路径分隔符），`*` 匹配单段
// 内任意字符，其余按字面匹配。例：`--group "map2:maps/**" --group "startup:**"`。
//
// 退出码：0 发布成功；1 参数或本地文件错误；2 服务端 4xx 拒绝（校验/未授权/
//         槽位冲突等）；4 409 且不是可补传的缺字节；5 网络或服务端 5xx 错误。
import { createHash } from "node:crypto"
import {
  CONTENT_DEFAULT_GROUP,
  CONTENT_MAX_FILES,
  CONTENT_MAX_PACKAGE_BYTES,
  GAME_ID_PATTERN,
  GROUP_PATTERN,
  SHA256_PATTERN,
  isUUID,
  validateLogicalPath,
} from "../server/content_publish_core.mjs"

const USAGE = `用法：node cli/content-publish.mjs --project <uuid> --game <gameId> --dir <目录> [--entry items.json] [--capability content.v1（可重复）] [--min-sdk 1.0.0] [--group "map2:maps/**"（可重复）] [--note "发布说明"] [--base-url URL] [--json]`

const DEFAULT_BASE_URL = "http://127.0.0.1:4318"
const MAX_DECLARE_ATTEMPTS = 3

const MEDIA_TYPES = {
  json: "application/json",
  png: "image/png",
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  txt: "text/plain",
}

const SEMVER = /^\d+\.\d+\.\d+$/

function parseArgs(argv) {
  const parsed = { flags: {}, capabilities: [], groups: [], baseUrl: "", json: false }
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === "--json") {
      parsed.json = true
      continue
    }
    const value = argv[i + 1]
    if (value === undefined) return { error: `参数 ${token} 缺少值。${USAGE}` }
    if (token === "--capability") {
      parsed.capabilities.push(value)
    } else if (token === "--group") {
      parsed.groups.push(value)
    } else if (token === "--base-url") {
      parsed.baseUrl = value
    } else if (["--project", "--game", "--dir", "--entry", "--min-sdk", "--note"].includes(token)) {
      parsed.flags[token.slice(2)] = value
    } else {
      return { error: `未知参数 ${token}。${USAGE}` }
    }
    i++
  }
  const flags = parsed.flags
  for (const key of ["project", "game", "dir"]) {
    if (!flags[key]) return { error: `缺少 --${key}。${USAGE}` }
  }
  if (!isUUID(flags.project)) return { error: "--project 必须是 UUID。", parsed }
  if (!GAME_ID_PATTERN.test(flags.game)) {
    return { error: "--game 必须是小写字母开头、仅含 a-z0-9_- 且不超过 64 字符的 ID。", parsed }
  }
  if (flags.note !== undefined && flags.note.length > 280) {
    return { error: "--note 最长 280 字符。", parsed }
  }
  if (flags["min-sdk"] !== undefined && !SEMVER.test(flags["min-sdk"])) {
    return { error: "--min-sdk 必须是形如 1.0.0 的三段版本号。", parsed }
  }
  for (const group of parsed.groups) {
    const separator = group.indexOf(":")
    if (separator <= 0) return { error: `--group 需要 "token:glob" 形式（收到 "${group}"）。`, parsed }
    const token = group.slice(0, separator)
    const pattern = group.slice(separator + 1)
    if (!GROUP_PATTERN.test(token)) return { error: `--group 的启动组 token 非法：${token}`, parsed }
    if (pattern.length === 0) return { error: `--group 的 glob 不能为空。`, parsed }
  }
  return parsed
}

function globToRegExp(pattern) {
  let source = "^"
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        source += ".*"
        i++
      } else {
        source += "[^/]*"
      }
    } else if (/[a-zA-Z0-9_]/.test(char)) {
      source += char
    } else {
      source += `\\${char}`
    }
  }
  return new RegExp(`${source}$`)
}

function groupFor(path, groups) {
  for (const rule of [...groups].reverse()) {
    if (rule.regexp.test(path)) return rule.token
  }
  return CONTENT_DEFAULT_GROUP
}

function mediaTypeFor(path) {
  const dot = path.lastIndexOf(".")
  if (dot === -1) return "application/octet-stream"
  return MEDIA_TYPES[path.slice(dot + 1).toLowerCase()] ?? "application/octet-stream"
}

/** 扫描结果 → 声明文件表（排序、校验、哈希、分组）。失败返回 { error }。 */
function buildDeclareFiles(tree, groups) {
  if (tree.length === 0) return { error: "目录中没有可发布的文件。" }
  if (tree.length > CONTENT_MAX_FILES) return { error: `文件数超过上限 ${CONTENT_MAX_FILES}。` }
  const files = []
  let size = 0
  for (const file of tree) {
    const issue = validateLogicalPath(file.path)
    if (issue) return { error: `文件路径 ${file.path} 非法：${issue}` }
    if (file.bytes.length > 256 * 1024 * 1024) return { error: `文件 ${file.path} 超过单文件上限 256MB。` }
    size += file.bytes.length
    files.push({
      path: file.path,
      sha256: createHash("sha256").update(file.bytes).digest("hex"),
      size: file.bytes.length,
      mediaType: mediaTypeFor(file.path),
      group: groupFor(file.path, groups),
    })
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  if (size > CONTENT_MAX_PACKAGE_BYTES) {
    return { error: `发布包总大小超过 ${CONTENT_MAX_PACKAGE_BYTES} 字节。` }
  }
  return { files, size }
}

async function jsonFetch(fetchImpl, url, init) {
  const response = await fetchImpl(url, init)
  const text = await response.text()
  let payload = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
  }
  return { status: response.status, ok: response.ok, payload }
}

function serverMessage(payload, status) {
  if (payload && typeof payload.error === "object" && typeof payload.error.message === "string") {
    return payload.error.path ? `${payload.error.message}（path: ${payload.error.path}）` : payload.error.message
  }
  if (payload && typeof payload.error === "string") {
    return payload.path ? `${payload.error}（path: ${payload.path}）` : payload.error
  }
  return `服务返回了无法解析的错误响应（HTTP ${status}）。`
}

/** 可注入依赖版入口（测试用）。返回 {exitCode, output, parsed}。 */
export async function runContentPublishCli(argv, { fetchImpl = globalThis.fetch, readTree } = {}) {
  const lines = []
  const say = (text) => lines.push(text)
  const parsed = parseArgs(argv)
  if (parsed.error) return { exitCode: 1, output: parsed.error, parsed }
  const { flags, capabilities, groups, baseUrl, json } = parsed
  const entry = flags.entry ?? "items.json"
  const minSdkVersion = flags["min-sdk"] ?? "1.0.0"
  if (typeof readTree !== "function") {
    return { exitCode: 1, output: "此环境未提供 readTree 依赖。", parsed }
  }

  let tree
  try {
    tree = await readTree(flags.dir)
  } catch (error) {
    return { exitCode: 1, output: `无法扫描目录 ${flags.dir}：${error.message}`, parsed }
  }
  if (!Array.isArray(tree) || tree.some((file) => typeof file?.path !== "string" || !file.bytes)) {
    return { exitCode: 1, output: "readTree 返回形状不正确（期望 [{path, bytes}]）。", parsed }
  }

  const groupRules = groups.map((rule) => {
    const separator = rule.indexOf(":")
    return { token: rule.slice(0, separator), regexp: globToRegExp(rule.slice(separator + 1)) }
  })
  const built = buildDeclareFiles(tree, groupRules)
  if (built.error) return { exitCode: 1, output: built.error, parsed }
  if (!built.files.some((file) => file.path === entry)) {
    return { exitCode: 1, output: `入口文件 ${entry} 不在发布目录中。`, parsed }
  }
  if (capabilities.length > 0 && new Set(capabilities).size !== capabilities.length) {
    return { exitCode: 1, output: "--capability 不得重复。", parsed }
  }
  const declareCapabilities = capabilities.length > 0 ? capabilities : ["content.v1"]

  const base = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "")
  const declareUrl = `${base}/api/v1/content/${encodeURIComponent(flags.game)}/${encodeURIComponent(flags.project)}/publish`
  const blobUrl = (sha256) =>
    `${base}/api/v1/content/${encodeURIComponent(flags.game)}/${encodeURIComponent(flags.project)}/blobs/${sha256}`
  const body = {
    entry,
    capabilities: declareCapabilities,
    minSdkVersion,
    files: built.files,
    ...(flags.note === undefined ? {} : { note: flags.note }),
  }
  const bytesByPath = new Map(tree.map((file) => [file.path, file.bytes]))

  let declared = null
  for (let attempt = 1; attempt <= MAX_DECLARE_ATTEMPTS; attempt++) {
    let response
    try {
      response = await jsonFetch(fetchImpl, declareUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    } catch {
      return { exitCode: 5, output: "网络请求失败，请确认服务地址可访问（--base-url）。", parsed }
    }
    if (response.ok) {
      declared = response
      break
    }
    // 409 缺字节 → 补传后重试声明；其他 409 / 4xx → 直接失败。
    if (
      response.status === 409 &&
      response.payload?.error?.code === "missing_blobs" &&
      Array.isArray(response.payload.error.missing)
    ) {
      const missing = response.payload.error.missing.filter((sha256) => SHA256_PATTERN.test(sha256))
      const toUpload = built.files.filter((file) => missing.includes(file.sha256))
      if (toUpload.length === 0) {
        say(json ? JSON.stringify(response.payload) : serverMessage(response.payload, 409))
        return { exitCode: 4, output: lines.join("\n"), parsed }
      }
      if (!json) say(`缺 ${missing.length} 个字节文件，开始补传……`)
      for (const file of toUpload) {
        let uploaded
        try {
          uploaded = await fetchImpl(blobUrl(file.sha256), {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: bytesByPath.get(file.path),
          })
        } catch {
          return { exitCode: 5, output: `补传 ${file.path} 时网络请求失败。`, parsed }
        }
        if (!uploaded.ok) {
          const text = await uploaded.text().catch(() => "")
          let payload = null
          try {
            payload = text ? JSON.parse(text) : null
          } catch {
            payload = null
          }
          say(json ? JSON.stringify(payload ?? { error: "上传失败" }) : serverMessage(payload, uploaded.status))
          return { exitCode: 2, output: lines.join("\n"), parsed }
        }
      }
      if (attempt === MAX_DECLARE_ATTEMPTS) {
        return { exitCode: 4, output: `补传后服务端仍报缺字节（已重试 ${MAX_DECLARE_ATTEMPTS} 轮）。`, parsed }
      }
      continue
    }
    say(json ? JSON.stringify(response.payload ?? { error: "发布被拒绝" }) : serverMessage(response.payload, response.status))
    // 409 但非缺字节（槽位冲突等）单独给退出码 4，方便脚本区分"可补传"与"需人工处理"。
    const exitCode = response.status === 409 ? 4 : response.status >= 500 ? 5 : 2
    return { exitCode, output: lines.join("\n"), parsed }
  }
  if (!declared) {
    return { exitCode: 5, output: "发布未完成。", parsed }
  }

  const result = declared.payload ?? {}
  if (json) {
    say(JSON.stringify({ ok: true, projectId: flags.project, gameId: flags.game, ...result }))
  } else {
    say(`已发布：${flags.game}/${flags.project}@${result.version}（${result.recovered ? "恢复登记" : result.created ? "新建" : "幂等"}）。`)
    say(`文件 ${built.files.length} 个，共 ${built.size} 字节；入口 ${entry}；推荐指针已随版本。`)
    say(`回退到历史版本：node cli/index.mjs content.recommend --game-id ${flags.game} --project-id ${flags.project} --json '{"version":"1"}'`)
  }
  return { exitCode: 0, output: lines.join("\n"), parsed }
}

// 直接执行（node cli/content-publish.mjs ...）。默认 readTree：递归扫描目录，
// 跳过点开头的文件/目录与符号链接，逻辑路径用正斜杠。
if (process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("cli/content-publish.mjs")) {
  const { readdir, readFile } = await import("node:fs/promises")
  const { join, relative, resolve } = await import("node:path")
  const readTree = async (root, current = root) => {
    const entries = await readdir(current, { withFileTypes: true })
    const files = []
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue
      if (entry.isSymbolicLink()) continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) files.push(...(await readTree(root, full)))
      else if (entry.isFile()) {
        files.push({ path: relative(resolve(root), full).split("\\").join("/"), bytes: await readFile(full) })
      }
    }
    return files
  }
  const result = await runContentPublishCli(process.argv.slice(2), {
    fetchImpl: globalThis.fetch,
    readTree,
  })
  if (result.output) console.log(result.output)
  process.exit(result.exitCode)
}
