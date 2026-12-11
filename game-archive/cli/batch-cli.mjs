// cli/batch-cli.mjs — P5 结构化批次的命令行入口（与网页共用 shared/aiBatch.mjs）。
//
// 用法：
//   node cli/batch-cli.mjs preview --project <uuid> --map <mapId> --batch <file.json> [--base-url URL] [--json]
//   node cli/batch-cli.mjs apply   --project <uuid> --map <mapId> --batch <file.json> [--base-url URL] [--json]
//
// 批次文件形状（JSON）：
//   {
//     "baseRevision": 3,            // 可选：批次基于的草稿修订；与服务端不一致 → 拒绝（过期修订）
//     "selection": { "x": 0, "y": 0, "width": 4, "height": 4 },  // 可选：选区约束
//     "assetIds": ["plant-a"],       // 可选：可用素材集合（assetId 约束）
//     "footprints": { "b-a": { "w": 2, "h": 2 } }, // 可选：建筑占地（越界/重叠校验）
//     "commands": [ { "op": "setTerrain", "x": 1, "y": 1, "terrainId": "forest" }, ... ]
//   }
//
// 退出码：0 成功（preview 通过 / apply 保存）；1 参数或批次文件错误；2 批次被引擎拒绝
//         （命令错误/深校验失败）；3 过期修订；4 服务端 409 修订冲突；5 网络/服务错误。
import { resolve } from "node:path"
import { applyAiBatch, describeDocumentChanges, validateAiBatch } from "../shared/aiBatch.mjs"

const USAGE = `用法：node cli/batch-cli.mjs <preview|apply> --project <uuid> --map <mapId> --batch <file.json> [--base-url URL] [--json] [--document-out PATH（仅 preview）]`

function parseArgs(argv) {
  const parsed = { command: null, baseUrl: "", json: false, flags: {} }
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (i === 0 && !token.startsWith("--")) {
      parsed.command = token
      continue
    }
    if (token === "--json") {
      parsed.json = true
      continue
    }
    const value = argv[i + 1]
    if (value === undefined) return { error: `参数 ${token} 缺少值。${USAGE}` }
    if (token === "--base-url") parsed.baseUrl = value
    else if (["--project", "--map", "--batch", "--document-out"].includes(token)) parsed.flags[token.slice(2)] = value
    else return { error: `未知参数 ${token}。${USAGE}` }
    i++
  }
  if (parsed.command !== "preview" && parsed.command !== "apply") {
    return { error: `第一个参数必须是 preview 或 apply。${USAGE}` }
  }
  for (const key of ["project", "map", "batch"]) {
    if (!parsed.flags[key]) return { error: `缺少 --${key}。${USAGE}` }
  }
  if (parsed.flags["document-out"] && parsed.command !== "preview") {
    return { error: "--document-out 仅用于 preview。" }
  }
  return parsed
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

function errorPayloadMessage(payload, status) {
  if (payload && typeof payload.error === "string") {
    return payload.path ? `${payload.error}（path: ${payload.path}）` : payload.error
  }
  return `服务返回了无法解析的错误响应（HTTP ${status}）。`
}

/** 可注入依赖版入口（测试用）。返回 {exitCode, output}。 */
export async function runBatchCli(argv, { fetchImpl = globalThis.fetch, readFile, writeFile } = {}) {
  const lines = []
  const say = (text) => lines.push(text)
  const parsed = parseArgs(argv)
  if (parsed.error) return { exitCode: 1, output: parsed.error, parsed }
  const { command, flags, baseUrl, json } = parsed
  if (typeof readFile !== "function") {
    return { exitCode: 1, output: "此环境未提供 readFile 依赖。", parsed }
  }

  let batchText
  try {
    batchText = await readFile(flags.batch)
  } catch {
    return { exitCode: 1, output: `无法读取批次文件：${flags.batch}`, parsed }
  }
  let batch
  try {
    batch = JSON.parse(batchText)
  } catch (error) {
    return { exitCode: 1, output: `批次文件不是有效 JSON：${error.message}`, parsed }
  }
  if (!Array.isArray(batch.commands)) {
    return { exitCode: 1, output: "批次文件缺少 commands 数组。", parsed }
  }

  const base = baseUrl.replace(/\/+$/, "")
  const mapUrl = `${base}/api/v1/projects/${encodeURIComponent(flags.project)}/maps/${encodeURIComponent(flags.map)}`
  let envelopeResponse
  try {
    envelopeResponse = await jsonFetch(fetchImpl, mapUrl)
  } catch {
    return { exitCode: 5, output: "网络请求失败，请确认服务地址可访问（--base-url）。", parsed }
  }
  if (envelopeResponse.status === 404) {
    return { exitCode: 5, output: errorPayloadMessage(envelopeResponse.payload, 404), parsed }
  }
  if (!envelopeResponse.ok || !envelopeResponse.payload || typeof envelopeResponse.payload.revision !== "number") {
    return { exitCode: 5, output: errorPayloadMessage(envelopeResponse.payload, envelopeResponse.status), parsed }
  }
  const envelope = envelopeResponse.payload

  const options = {
    selection: batch.selection,
    assetIds: batch.assetIds,
    footprints: batch.footprints,
    baseRevision: batch.baseRevision,
    revision: envelope.revision,
  }

  // 过期修订：批次基准 ≠ 当前草稿修订，直接拒绝（提示重算）。
  if (batch.baseRevision !== undefined && batch.baseRevision !== envelope.revision) {
    const message = `批次基于修订 ${batch.baseRevision}，但草稿已是修订 ${envelope.revision}：请在最新草稿上重算批次。`
    say(json ? JSON.stringify({ stale: true, baseRevision: batch.baseRevision, revision: envelope.revision }) : message)
    return { exitCode: 3, output: lines.join("\n"), parsed }
  }

  const validated = validateAiBatch(envelope.document, batch.commands, options)
  if (!validated.ok) {
    if (json) {
      say(JSON.stringify(validated))
    } else if (validated.validation) {
      say(`批次未通过深校验：${validated.validation.message}（path: ${validated.validation.path}）`)
    } else {
      say(`第 ${validated.index + 1} 条命令被拒绝：${validated.message}（path: ${validated.path}）`)
    }
    return { exitCode: 2, output: lines.join("\n"), parsed }
  }

  const documentFile = flags["document-out"] ? resolve(flags["document-out"]) : null
  if (documentFile) {
    try {
      await writeFile(documentFile, `${JSON.stringify(validated.document, null, 2)}\n`, { flag: "wx" })
    } catch (error) {
      return { exitCode: 1, output: `无法导出候选文档：${error.message}`, parsed }
    }
  }

  if (json) {
    say(JSON.stringify({
      ok: true,
      ...(documentFile ? { documentFile } : {}),
      map: flags.map,
      revision: envelope.revision,
      counts: validated.counts,
      diff: describeDocumentChanges(envelope.document, validated.document),
    }))
  } else {
    say(`批次试算通过：${validated.changes.length} 条命令，草稿修订 ${envelope.revision}。`)
    const diff = describeDocumentChanges(envelope.document, validated.document)
    for (const entry of diff.terrain) say(`  地形 (${entry.x},${entry.y}) ${entry.from ?? "∅"} → ${entry.to ?? "∅"}`)
    for (const entry of diff.units) {
      if (entry.kind === "added") say(`  单位 +${entry.side}[${entry.index}] ${entry.unit}`)
      else if (entry.kind === "removed") say(`  单位 -${entry.side}[${entry.index}] ${entry.unit}`)
      else say(`  单位 ~${entry.side}[${entry.index}] ${entry.from} → ${entry.to}`)
    }
    for (const entry of diff.buildings) say(`  建筑 ${entry.kind} ${entry.key} ${entry.detail ?? ""}`)
    for (const entry of diff.props) say(`  植物 ${entry.kind} #${entry.index} ${entry.detail ?? `${entry.from ?? ""} → ${entry.to ?? ""}`}`)
    for (const entry of diff.tileOverrides) say(`  地皮 ${entry.cell} ${entry.from ?? "无"} → ${entry.to ?? "无"}`)
    for (const entry of diff.heights) {
      if (entry.kind === "explicit") say("  高度 升级为显式 block_layout")
      else if (entry.kind === "implicit") say("  高度 回退为隐式")
      else say(`  高度 (${entry.cell}) ${entry.from ?? "?"} → ${entry.to}`)
    }
    if (documentFile) say(`候选文档已导出：${documentFile}`)
    if (diff.truncated) say("  （差异条目过多，已截断）")
  }

  if (command === "preview") return { exitCode: 0, output: lines.join("\n"), parsed }

  const applied = applyAiBatch(envelope.document, batch.commands, options)
  if (!applied.ok) return { exitCode: 2, output: "应用阶段批次被拒绝（试算后文档已变化）。", parsed }

  let saved
  try {
    saved = await jsonFetch(fetchImpl, mapUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: envelope.revision, document: applied.document }),
    })
  } catch {
    return { exitCode: 5, output: "网络请求失败，请确认服务地址可访问（--base-url）。", parsed }
  }
  if (saved.status === 409) {
    const current = saved.payload?.revision
    const message = `保存冲突：草稿已被其他编辑更新（当前修订 ${current}）。请在最新草稿上重算批次。`
    say(json ? JSON.stringify({ conflict: true, revision: current }) : message)
    return { exitCode: 4, output: lines.join("\n"), parsed }
  }
  if (!saved.ok) {
    say(json ? JSON.stringify(saved.payload ?? { error: "保存失败" }) : errorPayloadMessage(saved.payload, saved.status))
    return { exitCode: 5, output: lines.join("\n"), parsed }
  }
  say(json ? "" : `已保存：新修订 ${saved.payload.revision}。`)
  const output = lines.filter((line) => line !== "").join("\n")
  return { exitCode: 0, output, parsed }
}

// 直接执行（node cli/batch-cli.mjs ...）。
if (process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("cli/batch-cli.mjs")) {
  const { readFile, writeFile } = await import("node:fs/promises")
  const result = await runBatchCli(process.argv.slice(2), {
    fetchImpl: globalThis.fetch,
    readFile: (path) => readFile(path, "utf8"),
    writeFile,
  })
  if (result.output) console.log(result.output)
  process.exit(result.exitCode)
}
