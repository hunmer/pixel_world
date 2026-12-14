#!/usr/bin/env node
// pixelfx-import.mjs — 把 pixelfx-bake.mjs 烘焙出的素材描述符导入 game-archive 素材库（第二阶段）。
//
// 语义（显式、可重入）：
//   - 走 game-archive CLI（cli/index.mjs assets.list / assets.save），不直连 HTTP、不绕过鉴权；
//   - 目标档案默认且仅接受内置战棋内容档案 BUILTIN_PROJECT_ID（防误写其他项目）；
//   - 已存在且内容相同（id/kind/name/tags/effect|effectId 逐字段）→ 跳过；
//   - 已存在但内容不同 → 冲突，跳过不覆盖（需要人工决定后先删再导）；
//   - 不存在 → 创建（CLI assets.save --json-file）。
//
// 用法：
//   node game-archive/tools/pixelfx-import.mjs [--bake-dir <目录>] [--dry-run] [--only id1,id2]
//   选项 --project-id / --base-url / --cli 见 USAGE。
//
// 依赖：game-archive 服务已启动（默认 http://127.0.0.1:4318）；素材 kind=effect/skill 需服务端已支持
// （见 tools/PIXELFX.md 的阶段说明）。先跑 pixelfx-bake.mjs（或其 --check-only）再导入。

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_ARCHIVE = resolve(HERE, "..");
const REPO_ROOT = resolve(GAME_ARCHIVE, "..");
const DEFAULT_BAKE_DIR = join(REPO_ROOT, ".tmp", "pixelfx_bake");
const DEFAULT_CLI = join(GAME_ARCHIVE, "cli", "index.mjs");
const DEFAULT_BASE_URL = "http://127.0.0.1:4318";
// 内置战棋内容档案（team context/fx 约定）：唯一允许的导入目标
const BUILTIN_PROJECT_ID = "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a";
const DESCRIPTOR_MAX_BYTES = 480 * 1024;
const PAGE_SIZE = 500;
const ASSET_ID_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;

const USAGE = `用法：node game-archive/tools/pixelfx-import.mjs [选项]

  --bake-dir <目录>   烘焙输出目录（默认 ${DEFAULT_BAKE_DIR}）
  --project-id <uuid> 目标档案，默认且仅接受内置战棋内容档案 ${BUILTIN_PROJECT_ID}
  --base-url <url>    game-archive 服务地址（默认 ${DEFAULT_BASE_URL}，或环境 STUDIO_BASE_URL）
  --cli <路径>        game-archive CLI 入口（默认 ${DEFAULT_CLI}）
  --only <id,...>     只处理这些描述符 ID（fx_* / demo_*）
  --dry-run           只列出计划（创建/跳过/冲突），不写库
  --help              显示本帮助

退出码：0 全部成功（创建或跳过）；2 存在冲突（未覆盖）；1 参数/网络/保存失败。
`;

function parseArgs(argv) {
  const options = { bakeDir: null, projectId: BUILTIN_PROJECT_ID, baseUrl: process.env.STUDIO_BASE_URL || DEFAULT_BASE_URL, cli: DEFAULT_CLI, only: null, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--bake-dir") options.bakeDir = argv[++i];
    else if (arg === "--project-id") options.projectId = argv[++i];
    else if (arg === "--base-url") options.baseUrl = argv[++i];
    else if (arg === "--cli") options.cli = argv[++i];
    else if (arg === "--only") options.only = argv[++i];
    else {
      console.error(`未知参数：${arg}`);
      options.help = true;
    }
  }
  return options;
}

// 稳定序列化（键排序）用于内容比对
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// 描述符本地预检（导入前把关，与服务端校验同一约定）
function validateDescriptor(name, json, bakedFxIds, sharedValidator) {
  const errors = [];
  if (!json || typeof json !== "object") return [`${name} 不是 JSON 对象`];
  if (!ASSET_ID_PATTERN.test(json.id ?? "")) errors.push(`id 不合规：${json.id}`);
  if (json.id !== name.replace(/\.json$/, "")) errors.push(`id ${json.id} 与文件名 ${name} 不一致`);
  if (json.kind !== "effect" && json.kind !== "skill") errors.push(`kind 必须是 effect/skill，实际 ${json.kind}`);
  if (typeof json.name !== "string" || !json.name) errors.push("name 缺失");
  if (!Array.isArray(json.tags) || json.tags.some((t) => typeof t !== "string")) errors.push("tags 必须是字符串数组");
  if (json.kind === "effect") {
    const effect = json.effect;
    if (!effect || typeof effect !== "object") errors.push("缺少 effect 字段");
    else {
      if (effect.version !== 1) errors.push(`effect.version 必须是 1，实际 ${effect.version}`);
      const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
      if (!intIn(effect.frameWidth, 1, 512)) errors.push(`frameWidth 越界：${effect.frameWidth}`);
      if (!intIn(effect.frameHeight, 1, 512)) errors.push(`frameHeight 越界：${effect.frameHeight}`);
      if (!intIn(effect.frameCount, 1, 240)) errors.push(`frameCount 越界：${effect.frameCount}`);
      if (!intIn(effect.columns, 1, effect.frameCount ?? 1)) errors.push(`columns 越界：${effect.columns}`);
      if (!(effect.fps >= 1 && effect.fps <= 60)) errors.push(`fps 越界：${effect.fps}`);
      if (typeof effect.source !== "string" || !effect.source) errors.push("effect.source 缺失");
      if (typeof effect.pngBase64 !== "string" || !effect.pngBase64) errors.push("pngBase64 缺失");
      if (typeof effect.gifBase64 !== "string" || !effect.gifBase64) errors.push("gifBase64 缺失");
      if (sharedValidator) {
        const sharedError = sharedValidator(effect);
        if (sharedError) errors.push(`shared/pixel_effect 契约校验失败：${sharedError}`);
      }
    }
  } else if (typeof json.effectId !== "string" || !ASSET_ID_PATTERN.test(json.effectId)) {
    errors.push(`effectId 不合规：${json.effectId}`);
  } else if (!bakedFxIds.has(json.effectId)) {
    errors.push(`effectId ${json.effectId} 不在本批烘焙的 fx_* 之中`);
  }
  return errors;
}

// 调 CLI：返回 { ok, status, data, error }
function runCli(cliPath, baseUrl, args) {
  const res = spawnSync(process.execPath, [cliPath, ...args, "--base-url", baseUrl], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.error) return { ok: false, status: 0, error: `无法执行 CLI（${cliPath}）：${res.error.message}` };
  let parsed = null;
  try {
    parsed = JSON.parse(res.stdout.trim().split("\n").pop() || "null");
  } catch {
    parsed = null;
  }
  if (res.status !== 0 || !parsed?.ok) {
    const error = parsed?.error ? `${parsed.error.code}: ${parsed.error.message}` : res.stderr.trim().slice(0, 300) || `CLI 退出码 ${res.status}`;
    return { ok: false, status: parsed?.status ?? res.status, error };
  }
  return { ok: true, status: parsed.status, data: parsed.data };
}

// 全量拉取素材库（分页）
function listAssets(cliPath, baseUrl, projectId) {
  const assets = new Map();
  let offset = 0;
  for (let page = 0; page < 100; page++) {
    const result = runCli(cliPath, baseUrl, ["assets.list", "--project-id", projectId, "--query", `limit=${PAGE_SIZE}`, "--query", `offset=${offset}`]);
    if (!result.ok) {
      throw new Error(`拉取素材库失败（assets.list）：${result.error}
请确认 game-archive 服务已启动（默认 ${DEFAULT_BASE_URL}，可用 --base-url 指定），且项目 ${projectId} 存在。`);
    }
    for (const record of result.data.library?.assets ?? []) assets.set(record.id, record);
    if (!result.data.hasMore) break;
    offset += PAGE_SIZE;
  }
  return assets;
}

// 描述符本体字段（与库记录比对的字段集合；库记录可含派生字段如 sha256/bytes，不参与比对）
function descriptorCore(json) {
  const core = { id: json.id, kind: json.kind, name: json.name, tags: json.tags };
  if (json.kind === "effect") core.effect = json.effect;
  else core.effectId = json.effectId;
  return core;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  if (options.projectId !== BUILTIN_PROJECT_ID) {
    console.error(`✘ 拒绝导入：--project-id ${options.projectId} 不是约定的内置战棋内容档案。`);
    console.error(`  本工具只允许写入 ${BUILTIN_PROJECT_ID}；如需导入其他档案，请修改 pixelfx-import.mjs 的 BUILTIN_PROJECT_ID。`);
    return 1;
  }
  const bakeDir = options.bakeDir ? (isAbsolute(options.bakeDir) ? options.bakeDir : resolve(process.cwd(), options.bakeDir)) : DEFAULT_BAKE_DIR;
  if (!existsSync(bakeDir)) {
    console.error(`✘ 烘焙目录不存在：${bakeDir}`);
    console.error("  先运行 node game-archive/tools/pixelfx-bake.mjs（生成到 .tmp/pixelfx_bake）再导入。");
    return 1;
  }

  // 1) 读取本批描述符
  const files = readdirSync(bakeDir)
    .filter((name) => name.endsWith(".json") && name !== "manifest.json")
    .sort();
  const descriptors = [];
  const bakedFxIds = new Set(files.filter((f) => f.startsWith("fx_")).map((f) => f.replace(/\.json$/, "")));
  const only = options.only ? new Set(options.only.split(",").map((s) => s.trim()).filter(Boolean)) : null;

  // shared/pixel_effect.mjs 契约校验器（backend 落地后自动生效）
  let sharedValidator = null;
  try {
    const mod = await import(pathToFileURL(join(GAME_ARCHIVE, "shared", "pixel_effect.mjs")).href);
    if (typeof mod.validatePixelEffect === "function") sharedValidator = mod.validatePixelEffect;
  } catch {
    /* 未落地：跳过 */
  }

  const invalid = [];
  for (const name of files) {
    const path = join(bakeDir, name);
    const raw = readFileSync(path);
    let json = null;
    try {
      json = JSON.parse(raw.toString("utf8"));
    } catch (err) {
      invalid.push({ id: name, errors: [`JSON 解析失败：${err.message}`] });
      continue;
    }
    if (raw.length >= DESCRIPTOR_MAX_BYTES) {
      invalid.push({ id: name, errors: [`描述符 ${(raw.length / 1024).toFixed(0)}KiB ≥ 480KiB 上限`] });
      continue;
    }
    const errors = validateDescriptor(name, json, bakedFxIds, sharedValidator);
    if (errors.length) invalid.push({ id: json.id ?? name, errors });
    if (!only || only.has(json?.id)) descriptors.push({ name, path, json });
  }
  if (invalid.length) {
    for (const item of invalid) console.error(`✘ 校验失败 ${item.id}：${item.errors.join("；")}`);
    return 1;
  }
  if (descriptors.length === 0) {
    console.error("✘ 没有可导入的描述符（--only 过滤后为空？）");
    return 1;
  }
  if (sharedValidator) console.log("已接入 shared/pixel_effect.mjs 契约校验。");

  // 2) 拉取现有库并分类
  let assets;
  try {
    assets = listAssets(options.cli, options.baseUrl, options.projectId);
  } catch (err) {
    console.error(`✘ ${err.message}`);
    return 1;
  }
  console.log(`目标档案 ${options.projectId}：现有素材 ${assets.size} 条；本批 ${descriptors.length} 个描述符${only ? `（--only 过滤）` : ""}${options.dryRun ? "，dry-run" : ""}。`);

  const plan = { create: [], skip: [], conflict: [] };
  for (const descriptor of descriptors) {
    const existing = assets.get(descriptor.json.id);
    if (!existing) plan.create.push(descriptor);
    else if (stableStringify(descriptorCore(existing)) === stableStringify(descriptorCore(descriptor.json))) plan.skip.push({ descriptor, existing });
    else plan.conflict.push({ descriptor, existing });
  }

  const printPlan = () => {
    for (const d of plan.create) console.log(`  create  ${d.json.id}`);
    for (const s of plan.skip) console.log(`  skip    ${s.descriptor.json.id}（内容相同）`);
    for (const c of plan.conflict) console.log(`  conflict ${c.descriptor.json.id}（库中已存在且内容不同，不覆盖）`);
  };

  if (options.dryRun) {
    console.log("计划：");
    printPlan();
    console.log(`create ${plan.create.length} / skip ${plan.skip.length} / conflict ${plan.conflict.length}`);
    return plan.conflict.length ? 2 : 0;
  }

  // 3) 执行创建：特效先于技能（服务端 PUT 校验技能 effectId 必须命中已存在的 effect 素材）
  const createOrder = [...plan.create].sort((a, b) => (a.json.kind === b.json.kind ? a.json.id.localeCompare(b.json.id) : a.json.kind === "effect" ? -1 : 1));
  const failures = [];
  for (const descriptor of createOrder) {
    const result = runCli(options.cli, options.baseUrl, ["assets.save", "--project-id", options.projectId, "--asset-id", descriptor.json.id, "--json-file", descriptor.path]);
    if (result.ok) console.log(`✔ 已创建 ${descriptor.json.id}`);
    else {
      console.error(`✘ 创建失败 ${descriptor.json.id}：${result.error}`);
      failures.push(descriptor.json.id);
    }
  }
  for (const s of plan.skip) console.log(`↷ 跳过 ${s.descriptor.json.id}（内容相同）`);
  for (const c of plan.conflict) console.log(`⚠ 冲突 ${c.descriptor.json.id}（库中内容不同，未覆盖）`);

  console.log(`\n汇总：create ${plan.create.length - failures.length}/${plan.create.length}，skip ${plan.skip.length}，conflict ${plan.conflict.length}，失败 ${failures.length}`);
  if (failures.length) return 1;
  if (plan.conflict.length) return 2;
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`✘ ${err.message}`);
    process.exit(1);
  });
