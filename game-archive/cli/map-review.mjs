#!/usr/bin/env node
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual, parseArgs } from "node:util"
import { describeDocumentChanges } from "../shared/aiBatch.mjs"
import {
  assetDigests, checkRegion, digest, fetchDraft, hash, loadAssets, loadPlan, readJson, regionCells,
  requestedAssets, saveDraft, validatePatch,
} from "./map-review-data.mjs"

const USAGE = `用法：node cli/map-review.mjs <status|inspect|preview|accept|defer> --plan PATH [--base-url URL]
  status    查看已通过、待复核和未完成的选区
  inspect   输出下一个选区的原图、现状和格点标注，可传 --region ID
  preview   --baseline PATH --batch PATH  试算并渲染候选文档
  accept    --review PATH --note TEXT       验收通过。传 candidate.json 写回，传 baseline.json 直接通过
  defer     --review PATH --note TEXT       记为待复核并推进到下一区域`

const createRenderer = async () => (await import("../scripts/render-map.mjs")).createMapRenderer()
const jsonBytes = (value) => `${JSON.stringify(value, null, 2)}\n`

function regionById(plan, id) {
  const region = plan.regions.find((entry) => entry.id === id)
  if (!region) throw new Error(`未找到选区 ${id}。`)
  return region
}

const receiptFile = (plan, id) => join(plan.output, "progress", `${id}.json`)

async function progress(plan) {
  const regions = await Promise.all(plan.regions.map(async ({ id }) => {
    try {
      const receipt = await readJson(receiptFile(plan, id))
      if (receipt.scope !== plan.scope) throw new Error("输出目录属于另一份复核配置，请指定新的 output 目录。")
      const { verdict, revision, note } = receipt
      return { id, status: verdict, revision, note }
    } catch (error) {
      if (error.code !== "ENOENT") throw error
      return { id, status: "pending" }
    }
  }))
  return { regions, nextRegion: regions.find((region) => region.status === "pending")?.id ?? null }
}

async function createRun(plan, region, prefix) {
  const dir = join(plan.output, region.id)
  await mkdir(dir, { recursive: true })
  return mkdtemp(join(dir, prefix))
}

function renderOptions(plan, region) {
  const { x, y, width, height } = region
  return { width: plan.width, height: plan.height, quadrant: 0, hideUnits: true,
    region: { x, y, width, height }, padding: plan.padding }
}

async function inspect(plan, id, renderFactory) {
  const state = await progress(plan)
  id ??= state.nextRegion
  if (!id) return state
  const region = regionById(plan, id)
  if (state.regions.find((entry) => entry.id === id).status === "passed") throw new Error(`选区 ${id} 已通过。`)
  const record = await fetchDraft(plan)
  const { grid, warnings } = checkRegion(record.document, region)
  const [assets, referenceBytes, render] = await Promise.all([
    loadAssets(plan, record.document), readFile(plan.reference), renderFactory(),
  ])
  const bundle = { document: record.document, assets }
  const opts = renderOptions(plan, region)
  const { png, crop, referencePng } = await render(bundle, { ...opts, referenceBytes, referenceCrop: region.referenceCrop })
  const { png: labeled } = await render(bundle, { ...opts, crop, labelGrid: true })
  const dir = await createRun(plan, region, `r${record.revision}-baseline-`)
  const images = { "reference.png": referencePng, "current.png": png, "current-grid.png": labeled }
  const imageDigests = await writeImages(dir, images)
  const file = join(dir, "baseline.json")
  await writeFile(file, jsonBytes({
    kind: "baseline", scope: plan.scope, regionId: id, crop, draft: record, imageDigests,
    referenceDigest: hash(referenceBytes), assets: assetDigests(assets), warnings,
    cells: regionCells(record.document, grid, region),
  }))
  return { baseline: file, region: id, revision: record.revision, crop, images: imagePaths(dir, images) }
}

const imagePaths = (dir, images) => Object.keys(images).map((file) => join(dir, file))

async function writeImages(dir, images) {
  const entries = await Promise.all(Object.entries(images).map(async ([file, bytes]) => {
    await writeFile(join(dir, file), bytes)
    return [file, hash(bytes)]
  }))
  return Object.fromEntries(entries)
}

async function verifyImages(file, review, names) {
  await Promise.all(names.map(async (name) => {
    if (hash(await readFile(join(dirname(file), name))) !== review.imageDigests?.[name]) {
      throw new Error(`复核图片 ${name} 有变更，请重新渲染。`)
    }
  }))
}

async function loadBaseline(plan, file) {
  const base = await readJson(file)
  if (base?.kind !== "baseline" || base.scope !== plan.scope || base.draft?.id !== plan.mapId) {
    throw new Error("基线与当前复核配置或目标草稿不匹配。")
  }
  if (hash(await readFile(plan.reference)) !== base.referenceDigest) throw new Error("参考原图已变更，请重新 inspect。")
  await verifyImages(file, base, ["reference.png", "current.png", "current-grid.png"])
  return base
}

function verifyDraftRevision(base, record) {
  if (base.draft.revision !== record.revision || !isDeepStrictEqual(base.draft.document, record.document)) {
    throw new Error(`复核基于修订 ${base.draft.revision}，当前修订为 ${record.revision}，请重新 inspect。`)
  }
}

function verifyAssets(expected, assets) {
  const live = assetDigests(assets)
  for (const [id, saved] of Object.entries(expected)) {
    if (live[id] !== saved) throw new Error(`地图素材 ${id} 已变更，请重新 inspect。`)
  }
}

async function preview(plan, baselineFile, batchFile, renderFactory) {
  const base = await loadBaseline(plan, baselineFile)
  const region = regionById(plan, base.regionId)
  const record = await fetchDraft(plan)
  verifyDraftRevision(base, record)
  const batch = await readJson(batchFile)
  const assets = await loadAssets(plan, record.document, requestedAssets(batch))
  verifyAssets(base.assets, assets)
  const validated = validatePatch(record, region, batch, assets)
  const render = await renderFactory()
  const bundle = { document: validated.document, assets }
  const opts = { ...renderOptions(plan, region), crop: base.crop }
  const { png } = await render(bundle, opts)
  const { png: labeled } = await render(bundle, { ...opts, labelGrid: true })
  const dir = await createRun(plan, region, `r${record.revision}-candidate-`)
  const images = { "candidate.png": png, "candidate-grid.png": labeled }
  const imageDigests = await writeImages(dir, images)
  const documentFile = join(dir, "document.json")
  await writeFile(documentFile, jsonBytes(validated.document))
  const file = join(dir, "candidate.json")
  await writeFile(file, jsonBytes({
    kind: "candidate", scope: plan.scope, baseline: baselineFile, regionId: region.id, revision: record.revision,
    batch, documentDigest: digest(validated.document), assets: assetDigests(assets), imageDigests,
    diff: describeDocumentChanges(record.document, validated.document), warnings: validated.warnings,
  }))
  return { candidate: file, baseline: baselineFile, region: region.id, revision: record.revision,
    document: documentFile, images: imagePaths(dir, images) }
}

async function recordDecision(plan, id, receipt) {
  const file = receiptFile(plan, id)
  const dir = dirname(file)
  await mkdir(dir, { recursive: true })
  const temp = await mkdtemp(join(dir, ".receipt-"))
  try {
    const source = join(temp, "decision.json")
    await writeFile(source, jsonBytes(receipt))
    await rename(source, file)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

async function decide(plan, file, note, accept) {
  const review = await readJson(file)
  if (!["baseline", "candidate"].includes(review?.kind) || review.scope !== plan.scope) throw new Error("复核文件与当前配置不匹配。")
  const region = regionById(plan, review.regionId)
  const lock = join(plan.output, "progress", `${region.id}.lock`)
  await mkdir(dirname(lock), { recursive: true })
  try {
    await mkdir(lock)
  } catch (error) {
    if (error.code !== "EEXIST") throw error
    throw new Error(`选区 ${region.id} 已有验收操作。进程异常退出时，确认操作已停止后可移除空锁目录 ${lock} 并重试。`)
  }
  try {
    return await finalizeDecision(plan, region, file, review, note, accept)
  } finally {
    await rmdir(lock)
  }
}

async function finalizeDecision(plan, region, file, review, note, accept) {
  const candidate = review.kind === "candidate"
  const verdict = accept ? "passed" : "deferred"
  const existing = (await progress(plan)).regions.find((entry) => entry.id === region.id)
  if (existing.status !== "pending") {
    const receipt = await readJson(receiptFile(plan, region.id))
    if (receipt.review === file && receipt.verdict === verdict && receipt.note === note) {
      return { region: region.id, verdict, revision: receipt.revision, ...(await progress(plan)) }
    }
    if (existing.status === "passed") throw new Error(`选区 ${region.id} 已通过。`)
  }
  const base = await loadBaseline(plan, candidate ? review.baseline : file)
  if (base.regionId !== review.regionId || (candidate && base.draft.revision !== review.revision)) {
    throw new Error("基线与候选文件的区域或修订不匹配。")
  }
  const record = await fetchDraft(plan)
  let revision = base.draft.revision
  if (accept && candidate) {
    await verifyImages(file, review, ["candidate.png", "candidate-grid.png"])
    const assets = await loadAssets(plan, base.draft.document, requestedAssets(review.batch), false)
    verifyAssets(base.assets, assets)
    verifyAssets(review.assets, assets)
    const { document } = validatePatch(base.draft, region, review.batch, assets)
    if (digest(document) !== review.documentDigest || !isDeepStrictEqual(document, await readJson(join(dirname(file), "document.json")))) {
      throw new Error("候选文档与已渲染补丁不匹配，请重新 preview。")
    }
    if (record.revision === revision + 1 && isDeepStrictEqual(record.document, document)) {
      // 保存成功但结果尚未写入本地记录时，可以用同一候选重试。
      revision = record.revision
    } else {
      verifyDraftRevision(base, record)
      revision = await saveDraft(plan, revision, document)
    }
  } else {
    verifyDraftRevision(base, record)
    if (accept) verifyAssets(base.assets, await loadAssets(plan, record.document, [], false))
  }
  await recordDecision(plan, region.id, { scope: plan.scope, verdict, revision, note, review: file })
  return { region: region.id, verdict, revision, ...(await progress(plan)) }
}

export async function runMapReview(argv, renderFactory = createRenderer) {
  const [command, ...args] = argv
  if (!command || command === "--help") return USAGE
  const required = { status: [], inspect: [], preview: ["baseline", "batch"], accept: ["review", "note"], defer: ["review", "note"] }
  if (!Object.hasOwn(required, command)) throw new Error(USAGE)
  const flags = ["plan", "base-url", ...required[command], ...(command === "inspect" ? ["region"] : [])]
  const { values } = parseArgs({ args, options: Object.fromEntries(flags.map((name) => [name, { type: "string" }])) })
  for (const key of ["plan", ...required[command]]) {
    if (!values[key]?.trim()) throw new Error(`缺少 --${key}。\n${USAGE}`)
  }
  const plan = await loadPlan(resolve(values.plan), values["base-url"])
  if (command === "status") return progress(plan)
  if (command === "inspect") return inspect(plan, values.region, renderFactory)
  if (command === "preview") return preview(plan, resolve(values.baseline), resolve(values.batch), renderFactory)
  return decide(plan, resolve(values.review), values.note.trim(), command === "accept")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runMapReview(process.argv.slice(2))
    console.log(typeof result === "string" ? result : JSON.stringify(result))
  } catch (error) {
    process.exitCode = error.details?.status === 409 ? 4 : 1
    console.error(JSON.stringify({ ok: false, error: error.message, ...error.details }))
  }
}
