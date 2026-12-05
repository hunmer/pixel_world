#!/usr/bin/env node
// Reusable Mode B extractor: uploads a static scene image to LibTV and runs Seedream 5.5 (2K)
// to decompose it into clean background + transparent midground + transparent foreground + 3x3 particle atlas.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

function parseArgs(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opt.help = true;
    else if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) opt[k] = true;
      else { opt[k] = next; i++; }
    }
  }
  return opt;
}

const opt = parseArgs(process.argv.slice(2));
if (opt.help || (!opt['clean-bg-only'] && (!opt.input || !opt.out)) || (opt['clean-bg-only'] && !opt.out)) {
  console.log(`Usage:
  node extract-layers.mjs --input <image> --out <dir> [options]
  node extract-layers.mjs --clean-bg-only --out <dir> [--clean-bg-prompt "..."]

Options:
  --input <path>           Source static scene image (webp/png/jpg)
  --out <dir>              Output working directory (creates assets/, web/, out/)
  --name <label>           Scene name for LibTV canvas (default: input filename)
  --project <uuid>         Reuse an existing LibTV canvas UUID (otherwise creates a new one)
  --ratio <ratio>          Aspect ratio for scene layers (default: 16:9)
  --quality <1.5K|2K|3K>   Seedream 5.5 resolution (default: 2K)
  --mid-desc <text>        Description of main moving midground elements to extract
  --fore-desc <text>       Description of foreground framing elements to extract
  --particle-desc <text>   Description of 3x3 floating particle sprites (leaves/snow/petals/embers)
  --no-fore                Skip foreground extraction
  --no-particles           Skip 3x3 particle sprite sheet extraction
  --clean-bg-only          Run a 2nd-pass Seedream 5.5 cleanup on the existing bg_clean node
  --clean-bg-prompt <text> Custom prompt for 2nd-pass background cleanup`);
  process.exit(opt.help ? 0 : 1);
}

const outDir = path.resolve(String(opt.out));
const assetsDir = path.join(outDir, 'assets');
const webDir = path.join(outDir, 'web');
const renderOutDir = path.join(outDir, 'out');
const statePath = path.join(outDir, 'libtv-state.json');
fs.mkdirSync(assetsDir, { recursive: true });
fs.mkdirSync(webDir, { recursive: true });
fs.mkdirSync(renderOutDir, { recursive: true });

function runLibtv(args, cwd = outDir) {
  return new Promise((resolve, reject) => {
    const child = spawn('libtv', args, { cwd, shell: false, windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => {
      const s = d.toString();
      stderr += s;
      if (s.includes('[run]') || s.includes('[upload]')) process.stderr.write(s);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`libtv ${args.join(' ')} failed (${code}): ${stderr || stdout}`));
      // libtv --run may emit multiple JSON blocks to stdout; parse the LAST complete JSON object
      const objs = [];
      let depth = 0, start = -1, inStr = false, esc = false;
      for (let i = 0; i < stdout.length; i++) {
        const ch = stdout[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{') { if (depth === 0) start = i; depth++; }
        else if (ch === '}') {
          depth--;
          if (depth === 0 && start >= 0) {
            try { objs.push(JSON.parse(stdout.slice(start, i + 1))); } catch {}
            start = -1;
          }
        }
      }
      resolve(objs.length ? objs[objs.length - 1] : { raw: stdout });
    });
  });
}

async function downloadFile(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}

function encodeWebAssets(bgPngPath) {
  const runFf = (args) => {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ')}`);
  };

  runFf(['-i', bgPngPath, '-vf', 'scale=1920:1080:flags=lanczos', '-quality', '90', path.join(webDir, 'bg.webp')]);
  const midPng = path.join(assetsDir, 'mid_cutout.png');
  const forePng = path.join(assetsDir, 'fore_cutout.png');
  const partPng = path.join(assetsDir, 'particles_3x3.png');

  if (fs.existsSync(midPng)) {
    runFf(['-i', midPng, '-vf', 'scale=1920:1080:flags=lanczos', '-quality', '92', '-pix_fmt', 'yuva420p', path.join(webDir, 'mid.webp')]);
  }
  if (fs.existsSync(forePng)) {
    runFf(['-i', forePng, '-vf', 'scale=1920:1080:flags=lanczos', '-quality', '92', '-pix_fmt', 'yuva420p', path.join(webDir, 'fore.webp')]);
  }
  if (fs.existsSync(partPng)) {
    runFf(['-i', partPng, '-vf', 'scale=900:900:flags=lanczos', '-quality', '92', '-pix_fmt', 'yuva420p', path.join(webDir, 'particles.webp')]);
  }

  // Generate static composite_check.png so the user/agent can immediately inspect alignment
  const compInputs = ['-i', path.join(webDir, 'bg.webp')];
  const hasMid = fs.existsSync(path.join(webDir, 'mid.webp'));
  const hasFore = fs.existsSync(path.join(webDir, 'fore.webp'));
  if (hasMid) compInputs.push('-i', path.join(webDir, 'mid.webp'));
  if (hasFore) compInputs.push('-i', path.join(webDir, 'fore.webp'));
  const compOut = path.join(renderOutDir, 'composite_check.png');
  if (hasMid && hasFore) {
    runFf([...compInputs, '-filter_complex', '[0:v][1:v]overlay=0:0[tmp];[tmp][2:v]overlay=0:0', compOut]);
  } else if (hasMid || hasFore) {
    runFf([...compInputs, '-filter_complex', '[0:v][1:v]overlay=0:0', compOut]);
  } else {
    runFf([...compInputs, compOut]);
  }
  console.log(`Composite check written: ${compOut}`);
}

const ratio = String(opt.ratio || '16:9');
const quality = String(opt.quality || '2K');

if (opt['clean-bg-only']) {
  if (!fs.existsSync(statePath)) throw new Error(`Missing ${statePath}; run full extraction first.`);
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const srcBgKey = state.nodes?.bg_clean_v2 || state.nodes?.bg_clean;
  if (!srcBgKey) throw new Error('No bg_clean nodeKey found in libtv-state.json');
  const suffix = Date.now().toString().slice(-4);
  const prompt = String(opt['clean-bg-prompt'] || `基于 {{Node ${srcBgKey}}} 彻底移除画面中所有剩下的清晰锐利前排主角物体与树干（一个清晰前排主体都不要留），严格保持完全一致的天空、光线、地面透视与画风，用柔和朦胧的远景雾气与远景轮廓自然无缝填补。`);
  console.log(`Running 2nd-pass clean background from node ${srcBgKey}...`);
  const res = await runLibtv([
    'node', '--x', '920', '--y', '-360', 'create', `纯净远景底图_${suffix}`, '-t', 'image',
    '--left', srcBgKey,
    '-s', 'model=Seedream 5.5', '-s', 'modeType=image2image',
    '-s', `quality=${quality}`, '-s', `ratio=${ratio}`, '-s', 'background=opaque',
    '--prompt', prompt, '--run',
  ]);
  const url = res?.data?.url?.[0];
  if (!url) throw new Error('Seedream 5.5 returned no URL for clean background pass');
  const dest = path.join(assetsDir, 'bg_clean_v2.png');
  await downloadFile(url, dest);
  state.nodes.bg_clean_v2 = res.nodeKey;
  state.urls.bg_clean_v2 = url;
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
  encodeWebAssets(dest);
  console.log(`Updated clean background: ${dest}`);
  console.log(`LibTV canvas: https://www.liblib.tv/canvas?projectId=${state.projectUuid}`);
  process.exit(0);
}

// --- Full extraction flow ---
const inputPath = path.resolve(String(opt.input));
if (!fs.existsSync(inputPath)) throw new Error(`Input file not found: ${inputPath}`);
const sceneName = String(opt.name || path.basename(inputPath, path.extname(inputPath)));

let projectUuid = opt.project ? String(opt.project) : null;
if (!projectUuid) {
  const proj = await runLibtv(['project', 'create', `${sceneName} · 动态图层拆解`, '-d', 'Seedream 5.5 原画风拆层提取']);
  projectUuid = proj?.projectMeta?.uuid || proj?.uuid;
  if (!projectUuid) throw new Error(`Failed to create LibTV canvas: ${JSON.stringify(proj)}`);
}
await runLibtv(['project', 'use', projectUuid]);
console.log(`LibTV canvas: https://www.liblib.tv/canvas?projectId=${projectUuid}`);

const up = await runLibtv(['upload', '原图', '-f', inputPath, '--x', '0', '--y', '0']);
const srcKey = up.nodeKey;
if (!srcKey) throw new Error(`Upload failed: ${JSON.stringify(up)}`);
console.log(`Uploaded source image -> node ${srcKey}`);

const midDesc = String(opt['mid-desc'] || '中景最前排清晰锐利的主角景物（如树木、植物、旗帜或建筑主体直到其底部根基）');
const foreDesc = String(opt['fore-desc'] || '画面最底部约15%高度的暗调虚化前景草叶或遮挡剪影带');
const particleDesc = String(opt['particle-desc'] || '与原图画风和配色一致的飘落元素（如红枫叶、花瓣或雪花），呈现正面、侧翻、微卷等9种姿态');

const jobs = [];

// 1. Clean Background (opaque)
jobs.push({
  id: 'bg_clean',
  file: 'bg_clean.png',
  promise: runLibtv([
    'node', '--x', '460', '--y', '-360', 'create', '纯净背景层', '-t', 'image',
    '--left', srcKey,
    '-s', 'model=Seedream 5.5', '-s', 'modeType=image2image',
    '-s', `quality=${quality}`, '-s', `ratio=${ratio}`, '-s', 'background=opaque',
    '--prompt', `基于 {{Node ${srcKey}}} 制作纯净背景底图，严格保持完全一致的构图、透视、镜头机位、色调与原图画风：完整保留天空、光线光柱、远景朦胧环境与中景地面；彻底移除 ${midDesc}、空中飘浮的零散粒子以及 ${foreDesc}，自然无缝补全被遮挡的远景雾气与地面背景。`,
    '--run',
  ]),
});

// 2. Midground cutout (transparent)
jobs.push({
  id: 'mid_cutout',
  file: 'mid_cutout.png',
  promise: runLibtv([
    'node', '--x', '460', '--y', '0', 'create', '中景主角抠图层', '-t', 'image',
    '--left', srcKey,
    '-s', 'model=Seedream 5.5', '-s', 'modeType=image2image',
    '-s', `quality=${quality}`, '-s', `ratio=${ratio}`, '-s', 'background=transparent',
    '--prompt', `严格从 {{Node ${srcKey}}} 中精确提取 ${midDesc}，严格保持原图中的精确坐标位置、比例大小、颜色排布、光影质感与画风，输出在纯透明背景上。彻底移除天空、远景背景、空中飘浮粒子、地面以及底部前景，仅保留这一层清晰的主角元素。`,
    '--run',
  ]),
});

// 3. Foreground cutout (optional, transparent)
if (!opt['no-fore']) {
  jobs.push({
    id: 'fore_cutout',
    file: 'fore_cutout.png',
    promise: runLibtv([
      'node', '--x', '460', '--y', '360', 'create', '前景遮挡层', '-t', 'image',
      '--left', srcKey,
      '-s', 'model=Seedream 5.5', '-s', 'modeType=image2image',
      '-s', `quality=${quality}`, '-s', `ratio=${ratio}`, '-s', 'background=transparent',
      '--prompt', `严格从 {{Node ${srcKey}}} 中仅提取 ${foreDesc}，严格保持原位置、比例与柔和景深虚化质感，输出在纯透明背景上。其余上方区域完全清空为纯透明。`,
      '--run',
    ]),
  });
}

// 4. 3x3 Particle atlas (optional, transparent 1:1)
if (!opt['no-particles']) {
  jobs.push({
    id: 'particles_3x3',
    file: 'particles_3x3.png',
    promise: runLibtv([
      'node', '--x', '460', '--y', '720', 'create', '粒子素材3x3', '-t', 'image',
      '--left', srcKey,
      '-s', 'model=Seedream 5.5', '-s', 'modeType=image2image',
      '-s', `quality=${quality}`, '-s', 'ratio=1:1', '-s', 'background=transparent',
      '--prompt', `严格匹配 {{Node ${srcKey}}} 的画风与色彩体系，生成一张整齐的3行3列共9个独立飘浮元素素材图（${particleDesc}），输出在纯透明背景上。每个元素居中分布于各自3x3网格内且彼此留有充足透明间距，绝不重叠、无网格线、无文字、无阴影底板。`,
      '--run',
    ]),
  });
}

console.log(`Launching ${jobs.length} Seedream 5.5 extraction nodes in parallel...`);
const settled = await Promise.all(jobs.map(async (j) => ({ ...j, res: await j.promise })));

const state = { projectUuid, sourceNodeKey: srcKey, inputPath, sceneName, nodes: {}, urls: {} };
for (const item of settled) {
  const url = item.res?.data?.url?.[0];
  if (!url) throw new Error(`Node ${item.id} returned no image URL`);
  const dest = path.join(assetsDir, item.file);
  await downloadFile(url, dest);
  state.nodes[item.id] = item.res.nodeKey;
  state.urls[item.id] = url;
  console.log(`Saved ${item.id} -> ${dest}`);
}
fs.writeFileSync(statePath, JSON.stringify(state, null, 2));

encodeWebAssets(path.join(assetsDir, 'bg_clean.png'));
console.log('Done! Inspect assets/bg_clean.png and out/composite_check.png before building the live scene.');
