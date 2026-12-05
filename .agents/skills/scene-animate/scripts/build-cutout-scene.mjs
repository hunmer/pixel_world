#!/usr/bin/env node
// Builds both web/index.html (for local preview/recording) and out/scene-live.html (standalone offline single-file HTML)
// from templates/hd2d-scene.html + scene-config.json + web/{bg,mid,fore,particles}.webp.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = path.resolve(__dirname, '../templates/hd2d-scene.html');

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
if (opt.help || !opt.dir) {
  console.log(`Usage:
  node build-cutout-scene.mjs --dir <work-dir> [--config <scene-config.json>] [--out <out.html>]`);
  process.exit(opt.help ? 0 : 1);
}

const workDir = path.resolve(String(opt.dir));
const webDir = path.join(workDir, 'web');
const outDir = path.join(workDir, 'out');
fs.mkdirSync(webDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

const cfgPath = opt.config ? path.resolve(String(opt.config)) : path.join(workDir, 'scene-config.json');
let cfg = {};
if (fs.existsSync(cfgPath)) {
  cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
} else {
  console.warn(`No config found at ${cfgPath}; using template defaults.`);
}

// Auto-disable optional layers if their webp files do not exist
const assetNames = { bg: 'bg.webp', mid: 'mid.webp', fore: 'fore.webp', particles: 'particles.webp' };
const embed = {};
for (const [key, fname] of Object.entries(assetNames)) {
  const fp = path.join(webDir, fname);
  if (fs.existsSync(fp)) {
    embed[key] = `data:image/webp;base64,${fs.readFileSync(fp).toString('base64')}`;
  } else {
    embed[key] = null;
  }
}
if (!embed.bg) throw new Error(`Missing required background asset: ${path.join(webDir, 'bg.webp')}`);

const tpl = fs.readFileSync(TEMPLATE_PATH, 'utf8');
const cfgJson = JSON.stringify(cfg);

// 1. Write web/index.html (loads relative ./bg.webp etc., used by capture-cutout.mjs)
const webHtml = tpl.replace(
  '<script id="scene-config" type="application/json">{}</script>',
  `<script id="scene-config" type="application/json">${cfgJson}</script>`,
);
fs.writeFileSync(path.join(webDir, 'index.html'), webHtml, 'utf8');

// 2. Write standalone offline single-file HTML
const standaloneHtml = webHtml.replace(
  '<script id="embedded-assets" type="application/json">{}</script>',
  `<script id="embedded-assets" type="application/json">${JSON.stringify(embed)}</script>`,
);
const outHtmlPath = opt.out ? path.resolve(String(opt.out)) : path.join(outDir, 'scene-live.html');
fs.writeFileSync(outHtmlPath, standaloneHtml, 'utf8');

console.log(`Wrote web page:        ${path.join(webDir, 'index.html')}`);
console.log(`Built standalone HTML: ${outHtmlPath} (${(Buffer.byteLength(standaloneHtml) / 1024).toFixed(1)} KB)`);
