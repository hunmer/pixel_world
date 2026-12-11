#!/usr/bin/env node
import { createWriteStream } from "node:fs"
import { link, mkdtemp, readFile, rm } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { stdin } from "node:process"
import { pathToFileURL } from "node:url"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { parseArgs } from "node:util"
import { commands } from "./commands.mjs"

const byName = new Map(commands.map((command) => [command.name, command]))
const schemaVersion = 1
const defaultTimeout = 30_000
const flag = (param) => param.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
const USAGE = `用法：node cli/index.mjs <命令> [选项]
  commands                      输出所有命令及其参数（JSON）
  describe <命令>               输出单条命令的参数（JSON）
  <命令> --help                  显示该命令用法

选项：
  --base-url URL                 STUDIO_BASE_URL 或默认 http://127.0.0.1:4318
  --timeout MS                   请求超时，默认 30000 毫秒
  --query 键=值                  查询参数，可重复指定不同的键
  --json JSON | --json-file 路径 从参数、文件或标准输入（-）读取 JSON
  --input 路径 --content-type MIME  上传原始字节，路径可用 - 读取标准输入
  --output 路径                  将响应原始字节写入新文件
  --range bytes=起点-终点        对支持的文件下载请求单区间内容

账号模式使用环境变量 STUDIO_TOKEN。业务命令统一返回 JSON。`

class CliError extends Error {
  constructor(code, message, exitCode = 1, details = {}) {
    super(message)
    this.code = code
    this.exitCode = exitCode
    this.details = details
  }
}

function usageError(message) {
  return new CliError("USAGE", message)
}

function baseUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw usageError("服务地址必须是完整的 HTTP(S) URL。")
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw usageError("服务地址必须使用 HTTP(S)，且不能包含凭据、查询参数或片段。")
  }
  return url.href.replace(/\/+$/, "")
}

function encodeSegment(value, key) {
  if (!value || value === "." || value === "..") throw usageError(`无效的路径参数 --${flag(key)}。`)
  return encodeURIComponent(value)
}

function buildUrl(command, options) {
  const path = command.path.replace(/([:*])(\w+)/g, (_, kind, key) => {
    const value = options[flag(key)]
    if (!value) throw usageError(`缺少 --${flag(key)}。`)
    return kind === "*" ? value.split("/").map((part) => encodeSegment(part, key)).join("/") : encodeSegment(value, key)
  })
  const service = options["base-url"] ?? (process.env.STUDIO_BASE_URL || "http://127.0.0.1:4318")
  const url = new URL(baseUrl(service) + path)
  for (const entry of options.query ?? []) {
    const separator = entry.indexOf("=")
    const key = entry.slice(0, separator)
    if (separator <= 0 || !command.query.includes(key) || url.searchParams.has(key)) {
      throw usageError(`无效或重复的 --query。可用键：${command.query.join(", ") || "无"}。`)
    }
    url.searchParams.set(key, entry.slice(separator + 1))
  }
  for (const key of command.requiredQuery) {
    if (!url.searchParams.has(key)) throw usageError(`缺少 --query ${key}=值。`)
  }
  return url
}

async function readInput(file) {
  if (file !== "-") return readFile(file)
  const chunks = []
  for await (const chunk of stdin) chunks.push(chunk)
  return Buffer.concat(chunks)
}

async function requestBody(command, options, headers) {
  if (command.body === "json") {
    const hasInline = options.json !== undefined
    if (hasInline === (options["json-file"] !== undefined)) {
      throw usageError("请选择 --json 或 --json-file 提供请求体。")
    }
    const source = hasInline ? options.json : (await readInput(options["json-file"])).toString("utf8")
    try {
      JSON.parse(source)
    } catch {
      throw new CliError("INPUT", "请求体不是有效 JSON。")
    }
    headers.set("Content-Type", "application/json")
    return source
  }
  if (command.body === "bytes") {
    if (!options.input || !options["content-type"]) throw usageError("上传需要 --input 和 --content-type。")
    headers.set("Content-Type", options["content-type"])
    return readInput(options.input)
  }
}

async function download(response, output) {
  const file = resolve(output)
  const directory = await mkdtemp(join(dirname(file), ".game-archive-"))
  const temporary = join(directory, "download")
  let bytes = 0
  try {
    const stream = Readable.fromWeb(response.body)
    await pipeline(stream, async function* (chunks) {
      for await (const chunk of chunks) {
        bytes += chunk.length
        yield chunk
      }
    }, createWriteStream(temporary))
    // Publish only the completed file. link() fails if the destination already exists.
    await link(temporary, file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
  return { file, bytes, contentType: response.headers.get("content-type") }
}

async function parseResponse(response) {
  let text
  try {
    text = await response.text()
  } catch {
    throw new CliError("NETWORK", "读取 API 响应时连接中断或超时。", 3, { status: response.status })
  }
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    if (!response.ok) return null
    throw new CliError("INVALID_RESPONSE", "API 返回了非 JSON 响应。", 3, { status: response.status })
  }
}

async function execute(command, options, { downloadBytes = false } = {}) {
  const url = buildUrl(command, options)
  const output = options.output
  if (output === "" || output === "-" || (command.response === "bytes" && !output && !downloadBytes)) {
    throw usageError("下载需要 --output 指定新文件的路径。")
  }
  const timeout = options.timeout === undefined ? defaultTimeout : Number(options.timeout)
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2_147_483_647) {
    throw usageError("--timeout 必须是 1 至 2147483647 毫秒的整数。")
  }
  const headers = new Headers({ Accept: output || downloadBytes ? "*/*" : "application/json" })
  if (process.env.STUDIO_TOKEN) headers.set("Authorization", `Bearer ${process.env.STUDIO_TOKEN}`)
  if (options.range !== undefined) {
    if (!/^bytes=\d+-\d*$/.test(options.range)) throw usageError("--range 格式应为 bytes=起点-终点。")
    headers.set("Range", options.range)
  }
  let body
  try {
    body = await requestBody(command, options, headers)
  } catch (error) {
    if (error instanceof CliError) throw error
    throw new CliError("INPUT", "无法读取输入或设置上传类型。")
  }

  let response
  const signal = AbortSignal.timeout(timeout)
  try {
    response = await fetch(url, { method: command.method, body, headers, redirect: "manual", signal })
  } catch {
    throw new CliError("NETWORK", "无法连接 API 或请求超时。", 3)
  }
  if (!response.ok) {
    const data = await parseResponse(response)
    throw new CliError("HTTP", typeof data?.error === "string" ? data.error : `HTTP ${response.status}`, 2, {
      status: response.status,
      data,
    })
  }
  let data
  if (output && response.body) {
    try {
      data = await download(response, output)
    } catch (error) {
      if (signal.aborted || error.name === "AbortError") {
        throw new CliError("NETWORK", "下载超时。", 3, { status: response.status })
      }
      const message = error.code === "EEXIST" ? "目标文件已存在。" : "无法保存完整的下载文件。"
      throw new CliError("OUTPUT", message, 1, { status: response.status })
    }
  } else if (downloadBytes) {
    try {
      data = Buffer.from(await response.arrayBuffer())
    } catch {
      throw new CliError("NETWORK", "读取素材时连接中断或超时。", 3, { status: response.status })
    }
  } else {
    data = await parseResponse(response)
  }
  return { ok: true, status: response.status, data }
}

export async function studioRequest(name, options) {
  const command = byName.get(name)
  if (!command) throw usageError(`未知 API 命令 ${name}。`)
  return (await execute(command, options, { downloadBytes: command.response === "bytes" })).data
}

function describe(command) {
  return { ...command, params: command.params.map((key) => ({ name: key, flag: `--${flag(key)}` })) }
}

async function main([name, ...args]) {
  if (!name || name === "--help" || name === "-h") return USAGE
  if (name === "commands" && args.length === 0) return { schemaVersion, commands: commands.map(describe) }
  if (name === "describe" && args.length === 1 && byName.has(args[0])) {
    return { schemaVersion, command: describe(byName.get(args[0])) }
  }
  const command = byName.get(name)
  if (!command) throw usageError("未知命令或参数。请使用 commands 或 --help。")

  const options = { help: { type: "boolean", short: "h" } }
  const strings = ["base-url", "timeout", ...command.params.map(flag)]
  if (command.query.length) options.query = { type: "string", multiple: true }
  if (command.method === "GET") strings.push("output")
  if (command.range) strings.push("range")
  if (command.body === "bytes") strings.push("input", "content-type")
  if (command.body === "json") strings.push("json", "json-file")
  for (const key of strings) options[key] = { type: "string" }
  let values
  try {
    values = parseArgs({ options, args }).values
  } catch (error) {
    throw usageError(error.message)
  }
  if (values.help) {
    return [name, `${command.method} ${command.path}`, `可用选项：${Object.keys(options).map((key) => `--${key}`).join(" ")}`, "使用 describe 查看各参数及其约束。"].join("\n")
  }
  return execute(command, values)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await main(process.argv.slice(2))
    console.log(typeof result === "string" ? result : JSON.stringify(result))
  } catch (error) {
    const failure = error instanceof CliError ? error : new CliError("INTERNAL", "CLI 执行失败。")
    process.exitCode = failure.exitCode
    console.error(JSON.stringify({ ok: false, error: { code: failure.code, message: failure.message }, ...failure.details }))
  }
}
