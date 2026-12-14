#!/usr/bin/env node
// pixelfx-bake.mjs — 烘焙 PixelFX 特效为单文件素材描述符（内嵌透明 PNG atlas + GIF 缩略图）。
//
// 职责（阶段一）：只生成到输出目录（默认 <repo>/.tmp/pixelfx_bake）并自检，不写素材库；
// 第二阶段写库走 pixelfx-import.mjs。渲染复用本机 pixelfx-studio 的 tools/lib/fxlib.mjs
// （bg:'none' 透明背景、actor:false 无角色），来源目录用 --fx-root 指定，默认 $PIXELFX_ROOT。
//
// 再生成方式（保持字节可复现）：
//   node game-archive/tools/pixelfx-bake.mjs --fx-root <pixelfx-studio 目录> --out <输出目录>
// 描述符本体（fx_*.json / demo_*.json）确定性生成；manifest.json 含时间戳仅供溯源。
//
// 量化：RGBA→索引色（中位切分 ≤255 色调色板 + 1 个全透明索引，tRNS 逐索引 alpha）。
// 相对原始 RGBA 渲染的合成 PSNR 实测 40dB+（见 manifest.psnrDb / 工具自检门槛 30dB）。
//
// 依赖：Node 18+；ffmpeg / ffprobe（GIF 缩略图与动帧校验）。
// 许可与出处见同目录 PIXELFX_LICENSE.md、PIXELFX.md。

import { pixelCues, skillCues } from "./pixelfx-cues.mjs";
import { SKILL_EFFECTS } from "./pixelfx-skills.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_ARCHIVE = resolve(HERE, "..");
const REPO_ROOT = resolve(GAME_ARCHIVE, "..");
const DEFAULT_FX_ROOT = process.env.PIXELFX_ROOT || "/Users/Zhuanz/Documents/game-asset-canvas/src/vendor/pixelfx-studio";
const DEFAULT_OUT = join(REPO_ROOT, ".tmp", "pixelfx_bake");
const DEFAULT_SKILLS_OUT = join(REPO_ROOT, ".tmp", "skill-fx");

// 描述符上限（与 game-archive 服务 512kb body 上限对齐，留余量）
const DESCRIPTOR_MAX_BYTES = 480 * 1024;
// 约定硬限制（team context/fx）：帧边 1..512、帧数 1..240、fps 1..60、atlas 边 ≤4096、面积 ≤8388608
const ATLAS_MAX_SIDE = 4096;
const ATLAS_MAX_AREA = 8388608;
// 量化参数：调色板彩色项上限（1 透明索引之外），alpha 低于该值的源像素并入全透明
const PALETTE_MAX_COLORS = 254;
const ALPHA_TRANSPARENT_BELOW = 16;
// 质量门槛：量化结果相对原始渲染的合成 PSNR（暗/亮背景取低者）低于该值判失败
const PSNR_MIN_DB = 30;
// GIF 缩略图：整数倍缩放目标 ≤256px（k=0 时取 1，即原尺寸已接近上限则不再缩放），最多采样 48 帧
const GIF_TARGET_SIDE = 256;
const GIF_MAX_FRAMES = 48;

// 六款选定特效：slug=素材 ID 后缀，fxId=pixelfx 相对 id，fps=烘焙帧率（约定 1..60）
const EFFECTS = [
  { slug: "sword_slash", fxId: "melee/sword-slash", fps: 30, name: "剑击斩痕", tags: ["builtin", "pixelfx", "melee", "slash", "one-shot"] },
  { slug: "flame_pillar", fxId: "fire/flame-pillar", fps: 12, name: "火焰立柱", tags: ["builtin", "pixelfx", "fire", "spell", "one-shot"] },
  { slug: "frost_nova", fxId: "ice/frost-nova", fps: 15, name: "霜寒新星", tags: ["builtin", "pixelfx", "ice", "aoe", "one-shot"] },
  { slug: "lightning_strike", fxId: "lightning/lightning-strike", fps: 20, name: "雷霆轰击", tags: ["builtin", "pixelfx", "lightning", "spell", "one-shot"] },
  { slug: "heal", fxId: "holy/heal", fps: 24, name: "治疗辉光", tags: ["builtin", "pixelfx", "holy", "heal", "one-shot"] },
  { slug: "shield_block", fxId: "holy/divine-shield", fps: 15, name: "圣盾守护", tags: ["builtin", "pixelfx", "holy", "shield", "loop"] },
];

// ---------------------------------------------------------------------------
// CLI 参数
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = { fxRoot: null, out: null, checkOnly: false, skills: false, only: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--check-only") options.checkOnly = true;
    else if (arg === "--skills") options.skills = true;
    else if (arg === "--only") options.only = argv[++i];
    else if (arg === "--fx-root") options.fxRoot = argv[++i];
    else if (arg === "--out") options.out = argv[++i];
    else {
      console.error(`未知参数：${arg}`);
      options.help = true;
    }
  }
  return options;
}

const USAGE = `用法：node game-archive/tools/pixelfx-bake.mjs [--fx-root <pixelfx-studio 目录>] [--out <目录>] [--check-only] [--skills [--only <slug,...>]]

  --fx-root    PixelFX studio 源码目录（默认 $PIXELFX_ROOT 或 ${DEFAULT_FX_ROOT}）
  --out        烘焙输出目录（默认 ${DEFAULT_OUT}；--skills 时默认 ${DEFAULT_SKILLS_OUT}）
  --check-only 不重新渲染，只校验输出目录中已有产物
  --skills     技能扩充路径：烘焙 pixelfx-skills.mjs 的 23 个无演员图集及音轨，仅输出 fx_*.json 与预览（无 demo）
  --only       仅烘焙指定 slug（逗号分隔，可配 --skills 做抽样验证）
  --help       显示本帮助

产物（输出目录下）：
  fx_<slug>.json       特效描述符（kind=effect，内嵌 pngBase64/gifBase64）
  demo_<slug>.json     演示技能描述符（kind=skill，引用 fx_<slug>）
  preview/fx_<slug>.png 与 .gif  base64 解码后的原件（预览/校验用，字节一致）
  manifest.json        出处、命令、量化质量、逐文件 sha256/大小
`;

// ---------------------------------------------------------------------------
// PNG：索引色编码器 + 解码器（校验用）
// ---------------------------------------------------------------------------

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
const crc32 = (buf) => {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const pngChunk = (type, data) => {
  const len = Buffer.alloc(4);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

// 索引色 PNG：color type 3，8bit 索引，PLTE + tRNS（每个调色板项独立 alpha），行滤波固定 Sub
function encodeIndexedPNG(width, height, indices, palette) {
  const plte = Buffer.alloc(palette.length * 3);
  const trns = Buffer.alloc(palette.length);
  for (let i = 0; i < palette.length; i++) {
    plte[i * 3] = palette[i].r;
    plte[i * 3 + 1] = palette[i].g;
    plte[i * 3 + 2] = palette[i].b;
    trns[i] = palette[i].a;
  }
  const stride = width;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1);
    raw[o] = 1; // Sub 滤波
    for (let x = 0; x < stride; x++) {
      raw[o + 1 + x] = (indices[y * stride + x] - (x >= 1 ? indices[y * stride + x - 1] : 0)) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // color type indexed
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("PLTE", plte),
    pngChunk("tRNS", trns),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// 解码本编码器产出的索引色 PNG（仅支持 filter 0/1，bit depth 8，color type 3）→ { w, h, rgba, palette }
function decodeIndexedPNG(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("PNG 魔数不符");
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  let bitDepth = 0;
  let plte = null;
  let trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "PLTE") plte = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(data);
    pos += 12 + len;
    if (type === "IEND") break;
  }
  if (bitDepth !== 8 || colorType !== 3 || !plte) throw new Error(`非预期 PNG 形态：bitDepth=${bitDepth} colorType=${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width;
  const rows = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    const fo = y * (stride + 1);
    const filter = raw[fo];
    if (filter !== 0 && filter !== 1) throw new Error(`不支持的行滤波类型：${filter}`);
    for (let x = 0; x < width; x++) {
      const o = fo + 1 + x;
      const left = x >= 1 ? rows[y * width + x - 1] : 0;
      const v = filter === 1 ? (raw[o] + left) & 255 : raw[o];
      rows[y * width + x] = v;
    }
  }
  const palette = [];
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = rows[i];
    if (idx * 3 + 2 >= plte.length) throw new Error(`索引 ${idx} 超出调色板`);
    const r = plte[idx * 3];
    const g = plte[idx * 3 + 1];
    const b = plte[idx * 3 + 2];
    const a = trns ? trns[idx] : 255;
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = a;
    palette[idx] = { r, g, b, a };
  }
  return { w: width, h: height, rgba, palette };
}

// ---------------------------------------------------------------------------
// 量化：精确 RGBA 直方图 → 中位切分调色板 → 最近邻映射（带缓存）
// ---------------------------------------------------------------------------

function buildPalette(histogram, maxColors) {
  const colors = [...histogram.entries()].map(([key, count]) => {
    const [r, g, b, a] = key.split(",").map(Number);
    return { r, g, b, a, count };
  });
  const boxes = [colors];
  while (boxes.length < maxColors) {
    // 选「最长轴范围 × √人口」最大的盒子切分：兼顾空间跨度和像素权重
    let best = -1;
    let bestScore = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.length < 2) continue;
      let pop = 0;
      for (const c of box) pop += c.count;
      let maxRange = 0;
      for (let k = 0; k < 4; k++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const c of box) {
          const v = k === 0 ? c.r : k === 1 ? c.g : k === 2 ? c.b : c.a;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        maxRange = Math.max(maxRange, hi - lo);
      }
      const score = maxRange * Math.sqrt(pop);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) break;
    const box = boxes[best];
    let axis = 0;
    let bestRange = -1;
    for (let k = 0; k < 4; k++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const c of box) {
        const v = k === 0 ? c.r : k === 1 ? c.g : k === 2 ? c.b : c.a;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const range = hi - lo;
      if (range > bestRange) {
        bestRange = range;
        axis = k;
      }
    }
    box.sort((x, y) => (axis === 0 ? x.r - y.r : axis === 1 ? x.g - y.g : axis === 2 ? x.b - y.b : x.a - y.a));
    let pop = 0;
    for (const c of box) pop += c.count;
    let acc = 0;
    let cut = 0;
    for (let i = 0; i < box.length - 1; i++) {
      acc += box[i].count;
      if (acc >= pop / 2) {
        cut = i + 1;
        break;
      }
    }
    if (cut <= 0) cut = 1;
    if (cut >= box.length) cut = box.length - 1;
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }
  const palette = [];
  for (const box of boxes) {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    let n = 0;
    for (const c of box) {
      r += c.r * c.count;
      g += c.g * c.count;
      b += c.b * c.count;
      a += c.a * c.count;
      n += c.count;
    }
    const entry = { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), a: Math.round(a / n) };
    if (entry.a >= ALPHA_TRANSPARENT_BELOW) palette.push(entry);
  }
  return palette;
}

// 最近邻映射：只在彩色项中搜索（索引 0 = 全透明，禁止可见像素映过去）；
// 距离 = dr²+dg²+db²+da²（alpha 等权）。缓存保证同一颜色跨帧映射稳定（无时间闪烁）。
function mapIndex(cache, palette, r, g, b, a) {
  const key = `${r},${g},${b},${a}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i];
    const dr = p.r - r;
    const dg = p.g - g;
    const db = p.b - b;
    const da = p.a - a;
    const d = dr * dr + dg * dg + db * db + da * da;
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  cache.set(key, best);
  return best;
}

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function pixelBuffer(pixels) {
  // 兼容 Uint8ClampedArray / ImageData（尊重 byteOffset）
  const data = pixels?.data ?? pixels;
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function runTool(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, { encoding: "buffer", maxBuffer: 1 << 30, ...options });
  if (res.error) throw new Error(`无法执行 ${cmd}：${res.error.message}（GIF 缩略图需要 ffmpeg/ffprobe）`);
  if (res.status !== 0) throw new Error(`${cmd} ${args.slice(0, 6).join(" ")} 失败：${res.stderr?.toString?.().slice(0, 400) || res.status}`);
  return res;
}

function ffmpegVersion() {
  try {
    return runTool("ffmpeg", ["-version"]).stdout.toString().split("\n")[0].trim();
  } catch {
    return null;
  }
}

function gitCommit(dir) {
  const res = spawnSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" });
  return res.status === 0 ? res.stdout.trim() : null;
}

// ---------------------------------------------------------------------------
// GIF 缩略图：ffmpeg palettegen/paletteuse 透明 GIF
// ---------------------------------------------------------------------------

function encodeGIF(frames, width, height, fps, step) {
  const parts = frames.map(pixelBuffer);
  const input = Buffer.concat(parts);
  const rate = (fps / step).toFixed(4);
  const videoFilter = "split[a][b];[a]palettegen=reserve_transparent=on:stats_mode=full[p];[b][p]paletteuse=dither=none:alpha_threshold=128";
  // paletteuse 无 alpha_mode 选项（ffmpeg 7 实测），透明由 alpha_threshold 索引实现
  const res = runTool("ffmpeg", [
    "-v", "error",
    "-y",
    "-f", "rawvideo",
    "-pix_fmt", "rgba",
    "-s", `${width}x${height}`,
    "-r", rate,
    "-i", "-",
    "-vf", videoFilter,
    "-loop", "0",
    "-f", "gif",
    "-",
  ], { input });
  return res.stdout;
}

function probeGIF(path) {
  const res = runTool("ffprobe", [
    "-v", "error",
    "-count_frames",
    "-select_streams", "v:0",
    "-show_entries", "stream=nb_read_frames,width,height",
    "-of", "json",
    path,
  ]);
  const info = JSON.parse(res.stdout.toString()).streams[0];
  return { frames: Number(info.nb_read_frames), width: Number(info.width), height: Number(info.height) };
}

function gifFirstFrameRGBA(path) {
  const res = runTool("ffmpeg", ["-v", "error", "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
  return res.stdout;
}

// ---------------------------------------------------------------------------
// 烘焙单个特效
// ---------------------------------------------------------------------------

async function bakeEffect(entry, fxlib, fxRoot, options = {}) {
  const fx = await fxlib.loadEffect(entry.fxId);
  const meta = fx.meta ?? {};
  const size = meta.size ?? [0, 0];
  if (!Array.isArray(size) || size.length !== 2) throw new Error(`${entry.fxId} 缺少 meta.size`);
  // --skills：除了不叠加 stock actor，也传入空 actor，避免效果自身（life-steal、thunderclap）
  // 把 o.actor.pixels/mask 复写进 bare 层。真实游戏由运行时演员承担，素材只保留特效。
  const blankActor = { mask: { w: 0, h: 0, data: new Uint8Array(0) }, pixels: new Uint32Array(0), x: 0, y: 0, w: 0, h: 0, k: 1 };
  const rendered = fxlib.renderFrames(fx, {
    bg: "none",
    actor: false,
    fps: entry.fps,
    ...(options.skills ? { options: { actor: blankActor } } : {}),
  });
  const { w, h, fps } = rendered;
  if (w !== size[0] || h !== size[1]) throw new Error(`${entry.fxId} 渲染尺寸 ${w}x${h} 与 meta.size ${size[0]}x${size[1]} 不符`);
  // trimStart（秒）：剪掉源动画前段（封喉的暗影移动），事件帧按裁剪后的图集编号。
  const sourceFrameCount = rendered.frames.length;
  const trimStart = Number(entry.trimStart ?? 0);
  const startIndex = trimStart > 0 ? Math.max(0, Math.min(sourceFrameCount - 1, Math.round(trimStart * fps))) : 0;
  const frames = startIndex > 0 ? rendered.frames.slice(startIndex) : rendered.frames;
  const n = frames.length;
  if (n < 2) throw new Error(`${entry.fxId} 帧数 ${n} < 2，无法生成动效`);

  // atlas 布局：沿用 fxlib spriteSheet 公式（近方形，行优先）
  const columns = Math.min(n, Math.max(1, Math.ceil(Math.sqrt((n * h) / w))));
  const rows = Math.ceil(n / columns);
  const atlasWidth = columns * w;
  const atlasHeight = rows * h;
  if (atlasWidth > ATLAS_MAX_SIDE || atlasHeight > ATLAS_MAX_SIDE) throw new Error(`${entry.fxId} atlas 边超限：${atlasWidth}x${atlasHeight} > ${ATLAS_MAX_SIDE}`);
  if (atlasWidth * atlasHeight > ATLAS_MAX_AREA) throw new Error(`${entry.fxId} atlas 面积超限：${atlasWidth * atlasHeight} > ${ATLAS_MAX_AREA}`);

  // 1) 全帧精确 RGBA 直方图（a < 16 视作透明，不入调色板）
  const histogram = new Map();
  for (const frame of frames) {
    const data = frame.clear;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < ALPHA_TRANSPARENT_BELOW) continue;
      const key = `${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`;
      histogram.set(key, (histogram.get(key) ?? 0) + 1);
    }
  }
  const colorEntries = buildPalette(histogram, PALETTE_MAX_COLORS);
  if (colorEntries.length === 0) throw new Error(`${entry.fxId} 量化后无彩色项`);
  const palette = [{ r: 0, g: 0, b: 0, a: 0 }, ...colorEntries]; // 索引 0 = 全透明
  const cache = new Map();

  // 2) 逐帧映射到索引
  const indices = Buffer.alloc(atlasWidth * atlasHeight);
  for (let fi = 0; fi < n; fi++) {
    const data = frames[fi].clear;
    const ox = (fi % columns) * w;
    const oy = Math.floor(fi / columns) * h;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const si = (y * w + x) * 4;
        const alpha = data[si + 3];
        const value = alpha < ALPHA_TRANSPARENT_BELOW ? 0 : mapIndex(cache, colorEntries, data[si], data[si + 1], data[si + 2], alpha) + 1;
        indices[(oy + y) * atlasWidth + ox + x] = value;
      }
    }
  }

  // 3) 编码 PNG atlas
  const pngBuf = encodeIndexedPNG(atlasWidth, atlasHeight, indices, palette);

  // 4) 量化质量：解码回 RGBA，与原始渲染在暗/亮背景合成比对（PSNR）
  const decoded = decodeIndexedPNG(pngBuf);
  const quality = { psnrDarkDb: 0, psnrLightDb: 0, maxAlphaError: 0, maxColorError: 0 };
  {
    let mseDark = 0;
    let mseLight = 0;
    const total = n * w * h * 3;
    for (let fi = 0; fi < n; fi++) {
      const src = frames[fi].clear;
      const ox = (fi % columns) * w;
      const oy = Math.floor(fi / columns) * h;
      for (let p = 0; p < w * h; p++) {
        const si = p * 4;
        const di = ((oy + Math.floor(p / w)) * atlasWidth + ox + (p % w)) * 4;
        const sa = src[si + 3];
        const qa = decoded.rgba[di + 3];
        quality.maxAlphaError = Math.max(quality.maxAlphaError, Math.abs(sa - qa));
        if (sa > 0 && qa > 0) {
          quality.maxColorError = Math.max(
            quality.maxColorError,
            Math.abs(src[si] - decoded.rgba[di]),
            Math.abs(src[si + 1] - decoded.rgba[di + 1]),
            Math.abs(src[si + 2] - decoded.rgba[di + 2]),
          );
        }
        const so = sa / 255;
        const qo = qa / 255;
        for (let c = 0; c < 3; c++) {
          const sc = src[si + c];
          const qc = decoded.rgba[di + c];
          const od = sc * so + 30 * (1 - so);
          const qd = qc * qo + 30 * (1 - qo);
          const ol = sc * so + 225 * (1 - so);
          const ql = qc * qo + 225 * (1 - qo);
          mseDark += (od - qd) * (od - qd);
          mseLight += (ol - ql) * (ol - ql);
        }
      }
    }
    quality.psnrDarkDb = 10 * Math.log10((255 * 255) / (mseDark / total));
    quality.psnrLightDb = 10 * Math.log10((255 * 255) / (mseLight / total));
  }
  if (Math.min(quality.psnrDarkDb, quality.psnrLightDb) < PSNR_MIN_DB) {
    throw new Error(`${entry.fxId} 量化质量不足：PSNR ${Math.min(quality.psnrDarkDb, quality.psnrLightDb).toFixed(1)}dB < ${PSNR_MIN_DB}dB`);
  }

  // 5) GIF 缩略图（缩放 + 采样，保持时序）
  const k = Math.max(1, Math.floor(GIF_TARGET_SIDE / Math.max(w, h)));
  const step = n > GIF_MAX_FRAMES ? n / GIF_MAX_FRAMES : 1;
  const picked = [];
  for (let i = 0; i < n && picked.length < GIF_MAX_FRAMES; i += step) picked.push(frames[Math.floor(i)]);
  const gifWidth = w * k;
  const gifHeight = h * k;
  const upscaled = picked.map((frame) => fxlib.upscale(frame.clear, w, h, k));
  const gifBuf = encodeGIF(upscaled, gifWidth, gifHeight, fps, step);

  // 6) 描述符（字段顺序与 team context/fx 约定一致）
  const pivotOverride = Array.isArray(entry.pivot) && entry.pivot.length === 2 ? entry.pivot : null;
  const origin = pivotOverride ?? (Array.isArray(meta.origin) && meta.origin.length === 2 ? meta.origin : [Math.floor(w / 2), Math.floor(h / 2)]);
  const pivotX = Math.max(0, Math.min(w, Math.round(origin[0])));
  const pivotY = Math.max(0, Math.min(h, Math.round(origin[1])));
  const cues = options.skills ? skillCues(entry.slug, n, fps) : pixelCues(entry.slug, fps, n);
  const descriptor = {
    id: `fx_${entry.slug}`,
    kind: "effect",
    name: entry.name,
    tags: entry.tags,
    effect: {
      version: 1,
      frameWidth: w,
      frameHeight: h,
      columns,
      frameCount: n,
      fps,
      pivotX,
      pivotY,
      pngBase64: pngBuf.toString("base64"),
      gifBase64: gifBuf.toString("base64"),
      source: entry.fxId,
      ...cues,
    },
  };
  const skill = options.skills ? null : {
    id: `demo_${entry.slug}`,
    kind: "skill",
    name: `演示·${entry.name}`,
    tags: ["builtin", "pixelfx", "demo"],
    effectId: descriptor.id,
  };
  return {
    slug: entry.slug,
    descriptor,
    skill,
    pngBuf,
    gifBuf,
    metrics: {
      fxId: entry.fxId,
      frameCount: n,
      columns,
      frameWidth: w,
      frameHeight: h,
      fps,
      pivotX,
      pivotY,
      atlas: `${atlasWidth}x${atlasHeight}`,
      paletteColors: colorEntries.length,
      pngBytes: pngBuf.length,
      gifBytes: gifBuf.length,
      gifFrames: picked.length,
      gifDims: `${gifWidth}x${gifHeight}`,
      descriptorBytes: Buffer.byteLength(JSON.stringify(descriptor)),
      psnrDarkDb: Number(quality.psnrDarkDb.toFixed(1)),
      psnrLightDb: Number(quality.psnrLightDb.toFixed(1)),
      maxAlphaError: quality.maxAlphaError,
      maxColorError: quality.maxColorError,
      sourceFrameCount,
      sourceFrameOffset: startIndex,
      events: cues.events,
    },
  };
}

// ---------------------------------------------------------------------------
// 校验（产物落盘后统一跑；--check-only 也走这里）
// ---------------------------------------------------------------------------

const ASSET_ID_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const b64Strict = (str) => (Buffer.from(str, "base64").toString("base64") === str ? Buffer.from(str, "base64") : null);

async function loadSharedValidator() {
  // backend 契约校验器（shared/pixel_effect.mjs）尚未落地时跳过；落地后自动接入
  const path = join(GAME_ARCHIVE, "shared", "pixel_effect.mjs");
  try {
    const mod = await import(pathToFileURL(path).href);
    if (typeof mod.validatePixelEffect === "function") return mod.validatePixelEffect;
  } catch {
    /* 未落地 */
  }
  return null;
}

function verifyDescriptors(outDir, entries = EFFECTS, options = {}) {
  const failures = [];
  const checks = [];
  const withDemo = options.skills !== true;
  const expectedJsonCount = entries.length * (withDemo ? 2 : 1);
  const add = (ok, label, detail) => {
    checks.push({ ok, label, detail: detail ?? "" });
    if (!ok) failures.push(`${label}${detail ? `：${detail}` : ""}`);
  };
  const files = readdirSync(outDir).filter((name) => name.endsWith(".json") && name !== "manifest.json").sort();
  add(files.length === expectedJsonCount, "描述符数量", `${files.length} 个 JSON（期望 ${expectedJsonCount}）`);
  const previewDir = join(outDir, "preview");
  const effects = [];
  const skills = [];
  for (const name of files) {
    const path = join(outDir, name);
    const raw = readFileSync(path);
    let json = null;
    try {
      json = JSON.parse(raw.toString("utf8"));
    } catch (err) {
      add(false, `${name} JSON 可解析`, err.message);
      continue;
    }
    add(raw.length < DESCRIPTOR_MAX_BYTES, `${name} 大小 <480KiB`, `${(raw.length / 1024).toFixed(0)}KiB`);
    const isEffect = json?.kind === "effect";
    const isSkill = json?.kind === "skill";
    add(isEffect || isSkill, `${name} kind`, String(json?.kind));
    if (!ASSET_ID_PATTERN.test(json?.id ?? "")) add(false, `${name} id 合法`, json?.id);
    const known = entries.some((e) => (isEffect ? `fx_${e.slug}` : (withDemo && `demo_${e.slug}`)) === json?.id);
    add(known, `${name} id 在烘焙清单`, json?.id);
    if (!isEffect && !isSkill) continue;
    (isEffect ? effects : skills).push(json);

    if (isEffect) {
      const effect = json.effect ?? {};
      const intIn = (value, lo, hi) => Number.isInteger(value) && value >= lo && value <= hi;
      add(intIn(effect.frameWidth, 1, 512), `${name} frameWidth 1..512`, String(effect.frameWidth));
      add(intIn(effect.frameHeight, 1, 512), `${name} frameHeight 1..512`, String(effect.frameHeight));
      add(intIn(effect.frameCount, 1, 240), `${name} frameCount 1..240`, String(effect.frameCount));
      add(intIn(effect.columns, 1, effect.frameCount), `${name} columns 1..frameCount`, String(effect.columns));
      add(effect.fps >= 1 && effect.fps <= 60, `${name} fps 1..60`, String(effect.fps));
      add(intIn(effect.pivotX, 0, effect.frameWidth), `${name} pivotX 帧内`, String(effect.pivotX));
      add(intIn(effect.pivotY, 0, effect.frameHeight), `${name} pivotY 帧内`, String(effect.pivotY));
      add(effect.version === 1, `${name} effect.version`, String(effect.version));
      const entry = entries.find((e) => `fx_${e.slug}` === json.id);
      add(effect.source === entry?.fxId, `${name} source 出处`, String(effect.source));
      if (options.skills && entry) {
        const expected = skillCues(entry.slug, effect.frameCount, effect.fps);
        add(effect.audio?.format === expected.audio.format && effect.audio.frame === expected.audio.frame &&
          effect.audio.base64 === expected.audio.base64, `${name} 技能音轨与源文件、起始帧一致`);
      }
      // PNG：严格 base64 → 解码校验
      const pngBuf = b64Strict(effect.pngBase64 ?? "");
      add(!!pngBuf, `${name} pngBase64 严格 base64`);
      if (pngBuf) {
        let decoded = null;
        try {
          decoded = decodeIndexedPNG(pngBuf);
        } catch (err) {
          add(false, `${name} PNG 可解码`, err.message);
        }
        if (decoded) {
          const rows = Math.ceil(effect.frameCount / effect.columns);
          add(decoded.w === effect.columns * effect.frameWidth, `${name} atlas 宽=列×帧宽`, `${decoded.w} vs ${effect.columns * effect.frameWidth}`);
          add(decoded.h === rows * effect.frameHeight, `${name} atlas 高=行×帧高`, `${decoded.h} vs ${rows * effect.frameHeight}`);
          add(decoded.w <= ATLAS_MAX_SIDE && decoded.h <= ATLAS_MAX_SIDE, `${name} atlas 边 ≤4096`);
          add(decoded.w * decoded.h <= ATLAS_MAX_AREA, `${name} atlas 面积 ≤8388608`);
          add(decoded.palette.length <= 256, `${name} 调色板 ≤256`, String(decoded.palette.length));
          // 透明度：每帧都有全透明像素；动帧：至少 2 个不同帧
          let framesWithTransparent = 0;
          const signatures = new Set();
          for (let fi = 0; fi < effect.frameCount; fi++) {
            const ox = (fi % effect.columns) * effect.frameWidth;
            const oy = Math.floor(fi / effect.columns) * effect.frameHeight;
            let transparent = false;
            const block = Buffer.alloc(effect.frameWidth * effect.frameHeight);
            for (let y = 0; y < effect.frameHeight; y++) {
              for (let x = 0; x < effect.frameWidth; x++) {
                const di = ((oy + y) * decoded.w + ox + x) * 4;
                if (decoded.rgba[di + 3] === 0) transparent = true;
                block[y * effect.frameWidth + x] = decoded.rgba[di + 3] === 0 ? 0 : 1;
              }
            }
            if (transparent) framesWithTransparent++;
            signatures.add(block.toString("hex"));
          }
          add(framesWithTransparent === effect.frameCount, `${name} 每帧含透明像素`, `${framesWithTransparent}/${effect.frameCount}`);
          add(signatures.size >= 2, `${name} 帧间有差异（动帧）`, `${signatures.size} 个不同帧`);
          // 不透明像素占比 > 0（画面非空）
          let opaque = 0;
          for (let i = 3; i < decoded.rgba.length; i += 4) if (decoded.rgba[i] >= 128) opaque++;
          add(opaque > 0, `${name} 画面非空`, `${opaque} 个不透明像素`);
          // 预览文件字节一致
          const previewPng = join(previewDir, `${json.id}.png`);
          try {
            const preview = readFileSync(previewPng);
            add(sha256(preview) === sha256(pngBuf), `${name} preview PNG 字节一致`, previewPng);
          } catch (err) {
            add(false, `${name} preview PNG 存在`, previewPng);
          }
        }
      }
      // GIF：魔数 + ffprobe 帧数 + 首帧透明
      const gifBuf = b64Strict(effect.gifBase64 ?? "");
      add(!!gifBuf, `${name} gifBase64 严格 base64`);
      if (gifBuf) {
        add(gifBuf.subarray(0, 6).toString("ascii") === "GIF89a", `${name} GIF89a 魔数`);
        const previewGif = join(previewDir, `${json.id}.gif`);
        try {
          const preview = readFileSync(previewGif);
          add(sha256(preview) === sha256(gifBuf), `${name} preview GIF 字节一致`, previewGif);
          const probe = probeGIF(previewGif);
          add(probe.frames >= 2, `${name} GIF ≥2 帧（动帧）`, `${probe.frames} 帧 ${probe.width}x${probe.height}`);
          const first = gifFirstFrameRGBA(previewGif);
          let transparentCount = 0;
          for (let i = 3; i < first.length; i += 4) if (first[i] === 0) transparentCount++;
          add(transparentCount > 0, `${name} GIF 首帧含透明像素`, `${transparentCount} 个`);
        } catch (err) {
          add(false, `${name} preview GIF 校验`, err.message.slice(0, 120));
        }
      }
    } else {
      // skill：引用已烘焙的 fx id
      const fxIds = new Set(entries.map((e) => `fx_${e.slug}`));
      add(fxIds.has(json.effectId), `${name} effectId 引用烘焙特效`, String(json.effectId));
    }
  }
  add(effects.length === entries.length, "特效描述符数量", String(effects.length));
  add(skills.length === (withDemo ? entries.length : 0), "技能描述符数量", String(skills.length));
  // manifest 与实际文件对账
  const manifestPath = join(outDir, "manifest.json");
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const mismatch = [];
    for (const record of [...(manifest.effects ?? []), ...(manifest.skills ?? [])]) {
      const path = join(outDir, record.file);
      try {
        const actual = sha256(readFileSync(path));
        if (actual !== record.sha256) mismatch.push(record.file);
      } catch {
        mismatch.push(record.file);
      }
    }
    add(mismatch.length === 0, "manifest sha256 对账", mismatch.join(","));
  } catch (err) {
    add(false, "manifest.json 读取", err.message.slice(0, 120));
  }
  return { checks, failures, effects, skills };
}

// 技能扩充路径必须实际调用 backend 契约校验器 validatePixelEffect（旧六款不增加检查项）。
async function validateDescriptors(outDir, entries) {
  const validate = await loadSharedValidator();
  const results = [];
  const failures = [];
  if (!validate) {
    failures.push("shared/pixel_effect.mjs 的 validatePixelEffect 不可用");
    return { results, failures };
  }
  for (const entry of entries) {
    const path = join(outDir, `fx_${entry.slug}.json`);
    try {
      const json = JSON.parse(readFileSync(path, "utf8"));
      const error = validate(json?.effect);
      results.push({ id: json?.id ?? `fx_${entry.slug}`, ok: !error, error: error ?? "" });
      if (error) failures.push(`${json?.id ?? `fx_${entry.slug}`}: ${error}`);
    } catch (err) {
      results.push({ id: `fx_${entry.slug}`, ok: false, error: err.message });
      failures.push(`fx_${entry.slug}: ${err.message}`);
    }
  }
  return { results, failures };
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const allEntries = options.skills ? SKILL_EFFECTS : EFFECTS;
  let entries = allEntries;
  if (options.only) {
    const needles = String(options.only).split(",").map((s) => s.trim()).filter(Boolean);
    entries = allEntries.filter((e) => needles.includes(e.slug) || needles.includes(`fx_${e.slug}`) || needles.includes(e.fxId));
    const missing = needles.filter((n) => !entries.some((e) => n === e.slug || n === `fx_${e.slug}` || n === e.fxId));
    if (missing.length) {
      console.error(`未知 --only 条目：${missing.join(", ")}`);
      return 1;
    }
  }
  const defaultOut = options.skills ? DEFAULT_SKILLS_OUT : DEFAULT_OUT;
  const outDir = options.out ? (isAbsolute(options.out) ? options.out : resolve(process.cwd(), options.out)) : defaultOut;

  if (options.checkOnly) {
    console.log(`校验已有产物：${outDir}`);
    const { checks, failures } = verifyDescriptors(outDir, entries, { skills: options.skills });
    const failed = checks.filter((c) => !c.ok).length;
    for (const check of checks) console.log(`${check.ok ? "✔" : "✘"} ${check.label}${check.detail ? `（${check.detail}）` : ""}`);
    console.log(`共 ${checks.length} 项检查，失败 ${failed} 项`);
    let validatorFailed = 0;
    if (options.skills) {
      const validation = await validateDescriptors(outDir, entries);
      for (const row of validation.results) console.log(`${row.ok ? "✔" : "✘"} validatePixelEffect ${row.id}${row.error ? `（${row.error}）` : ""}`);
      validatorFailed = validation.failures.length;
      console.log(`validatePixelEffect：${validation.results.filter((r) => r.ok).length}/${entries.length} 通过`);
      if (validatorFailed) for (const failure of validation.failures) console.error(`✘ ${failure}`);
    }
    return failed === 0 && validatorFailed === 0 ? 0 : 1;
  }

  const fxRoot = options.fxRoot ? (isAbsolute(options.fxRoot) ? options.fxRoot : resolve(process.cwd(), options.fxRoot)) : DEFAULT_FX_ROOT;
  const fxlibPath = join(fxRoot, "tools", "lib", "fxlib.mjs");
  let fxlib;
  try {
    fxlib = await import(pathToFileURL(fxlibPath).href);
  } catch (err) {
    console.error(`无法加载 fxlib（${fxlibPath}）：${err.message}`);
    console.error("用 --fx-root 指定 pixelfx-studio 目录（含 tools/lib/fxlib.mjs）。");
    return 1;
  }
  const fxPackage = (() => {
    try {
      const pkg = JSON.parse(readFileSync(join(fxRoot, "package.json"), "utf8"));
      return { name: pkg.name, version: pkg.version, license: pkg.license };
    } catch {
      return null;
    }
  })();

  mkdirSync(join(outDir, "preview"), { recursive: true });
  const results = [];
  for (const entry of entries) {
    process.stdout.write(`烘焙 ${entry.fxId} @${entry.fps}fps ... `);
    const result = await bakeEffect(entry, fxlib, fxRoot, { skills: options.skills });
    writeFileSync(join(outDir, `fx_${entry.slug}.json`), JSON.stringify(result.descriptor));
    if (result.skill) writeFileSync(join(outDir, `demo_${entry.slug}.json`), JSON.stringify(result.skill));
    writeFileSync(join(outDir, "preview", `fx_${entry.slug}.png`), result.pngBuf);
    writeFileSync(join(outDir, "preview", `fx_${entry.slug}.gif`), result.gifBuf);
    console.log(`${result.metrics.pngBytes / 1024 | 0}KiB png + ${result.metrics.gifBytes / 1024 | 0}KiB gif，psnr ${result.metrics.psnrDarkDb}/${result.metrics.psnrLightDb}dB`);
    results.push(result);
  }

  // manifest：出处、命令、逐文件指纹
  const manifest = {
    generatedBy: "game-archive/tools/pixelfx-bake.mjs",
    generatedAt: new Date().toISOString(),
    fxRoot,
    fxSource: {
      package: fxPackage ? `${fxPackage.name}@${fxPackage.version} (${fxPackage.license})` : null,
      upstream: "https://github.com/patch-gg/pixelfx",
      vendoredIn: "https://github.com/hunmer/game-asset-canvas",
      gitCommit: gitCommit(fxRoot),
    },
    regenerate: `node game-archive/tools/pixelfx-bake.mjs --fx-root ${fxRoot} --out ${outDir}${options.skills ? " --skills" : ""}${options.only ? ` --only ${options.only}` : ""}`,
    license: "tools/PIXELFX_LICENSE.md（MIT © Patch / Hugo Duprez，含 Sprite Fusion 适配声明）",
    dependencies: { node: process.version, ffmpeg: ffmpegVersion() },
    quantization: `中位切分索引色（≤${PALETTE_MAX_COLORS} 色 + 1 全透明索引，源 alpha<${ALPHA_TRANSPARENT_BELOW} 并入透明）；相对原始渲染的合成 PSNR 见各条目，门槛 ${PSNR_MIN_DB}dB`,
    effects: results.map((r) => ({
      id: r.descriptor.id,
      file: `fx_${r.slug}.json`,
      sha256: sha256(Buffer.from(JSON.stringify(r.descriptor))),
      bytes: r.metrics.descriptorBytes,
      ...r.metrics,
    })),
    skills: results.filter((r) => r.skill).map((r) => ({
      id: r.skill.id,
      file: `demo_${r.slug}.json`,
      sha256: sha256(Buffer.from(JSON.stringify(r.skill))),
      bytes: Buffer.byteLength(JSON.stringify(r.skill)),
      effectId: r.skill.effectId,
    })),
  };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

  // 落盘后统一自检（尺寸/透明度/动帧/大小/路径 + manifest 对账）
  if (options.skills) {
    console.log("\n事件表（帧号从 0 计）：");
    for (const r of results) console.log(`  ${r.descriptor.id}: ${r.descriptor.effect.events.map((e) => `${e.type}@${e.frame}`).join(", ")}`);
  }
  const { checks, failures } = verifyDescriptors(outDir, entries, { skills: options.skills });
  const failed = checks.filter((c) => !c.ok);
  for (const check of checks) console.log(`${check.ok ? "✔" : "✘"} ${check.label}${check.detail ? `（${check.detail}）` : ""}`);
  console.log(`\n产物目录：${outDir}`);
  console.log(`共 ${checks.length} 项检查，失败 ${failed.length} 项`);
  let validatorFailures = [];
  if (options.skills) {
    const validation = await validateDescriptors(outDir, entries);
    for (const row of validation.results) console.log(`${row.ok ? "✔" : "✘"} validatePixelEffect ${row.id}${row.error ? `（${row.error}）` : ""}`);
    validatorFailures = validation.failures;
    console.log(`validatePixelEffect：${validation.results.filter((r) => r.ok).length}/${entries.length} 通过`);
    if (validatorFailures.length) for (const failure of validatorFailures) console.error(`✘ ${failure}`);
  }
  if (failures.length) {
    for (const failure of failures) console.error(`✘ ${failure}`);
    return 1;
  }
  if (validatorFailures.length) return 1;
  console.log("烘焙与自检全部通过。第二阶段导入命令：");
  console.log(`  node game-archive/tools/pixelfx-import.mjs --bake-dir ${outDir}`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`✘ ${err.message}`);
    process.exit(1);
  });
