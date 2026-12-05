#!/usr/bin/env node
// Zero-dependency deterministic headless Chrome recorder for Mode B cutout HD-2D scenes.
// Verifies byte-identical seamless loop (t=0 === t=T) and exports MP4, GIF, still PNG, and 4x3 contact sheet.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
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
if (opt.help || !opt.dir) {
  console.log(`Usage:
  node capture-cutout.mjs --dir <work-dir> [--seconds 6] [--fps 30] [--width 1280] [--height 720] [--name scene] [--gif-width 800] [--gif-fps 20]`);
  process.exit(opt.help ? 0 : 1);
}

const workDir = path.resolve(String(opt.dir));
const webDir = path.join(workDir, 'web');
const outDir = path.join(workDir, 'out');
const framesDir = path.join(outDir, '_frames');
if (!fs.existsSync(path.join(webDir, 'index.html'))) {
  throw new Error(`Missing ${path.join(webDir, 'index.html')}; run build-cutout-scene.mjs first.`);
}
fs.mkdirSync(framesDir, { recursive: true });

const W = parseInt(String(opt.width || 1280), 10);
const H = parseInt(String(opt.height || 720), 10);
const FPS = parseInt(String(opt.fps || 30), 10);
const SECONDS = parseFloat(String(opt.seconds || 6));
const TOTAL = Math.round(FPS * SECONDS);
const BASE_NAME = String(opt.name || 'scene');
const GIF_W = parseInt(String(opt['gif-width'] || 800), 10);
const GIF_FPS = parseInt(String(opt['gif-fps'] || 20), 10);

function findChrome() {
  const candidates = [
    process.env.CHROME,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error('Chrome/Edge not found. Set CHROME=/path/to/chrome');
}

// Minimal static HTTP server for web/
const MIME = { '.html': 'text/html; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
  const clean = (req.url || '/').split('?')[0];
  const fp = path.join(webDir, clean === '/' ? 'index.html' : clean);
  if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const pageUrl = `http://127.0.0.1:${port}/index.html?record=1&w=${W}&h=${H}`;

// Launch headless Chrome over CDP (Node >= 22 built-in WebSocket)
const chromePath = findChrome();
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-anim-chrome-'));
const flags = [
  '--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
  '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--enable-gpu-rasterization',
  `--user-data-dir=${userDataDir}`, `--window-size=${W},${H}`, 'about:blank',
];
if (process.env.PX_GPU === 'vulkan') flags.push('--use-angle=vulkan', '--enable-features=Vulkan');
else if (process.env.PX_GPU === 'swiftshader') flags.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');

const chrome = spawn(chromePath, flags, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  const timer = setTimeout(() => reject(new Error('Timed out waiting for Chrome DevTools WS')), 15000);
  chrome.stderr.on('data', (d) => {
    buf += d.toString();
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { clearTimeout(timer); resolve(m[1]); }
  });
  chrome.on('exit', (c) => { clearTimeout(timer); reject(new Error(`Chrome exited early (${c}): ${buf}`)); });
});

async function connectTarget(browserWsUrl) {
  const infoUrl = browserWsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '/json/list');
  const list = await (await fetch(infoUrl)).json();
  const tab = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || list[0];
  if (!tab?.webSocketDebuggerUrl) throw new Error('No page target found in Chrome');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
      else res(msg.result);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || JSON.stringify(r.exceptionDetails));
    return r.result?.value;
  };
  return { ws, send, evalJs };
}

let cdp;
try {
  cdp = await connectTarget(wsUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.navigate', { url: pageUrl });

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const st = await cdp.evalJs('({ ready: !!window.__hd2d?.ready, err: window.__hd2dError || null })');
    if (st?.err) throw new Error(st.err);
    if (st?.ready) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const gpuInfo = await cdp.evalJs(`(() => {
    const c = document.getElementById('gl');
    const g = c.getContext('webgl2');
    const ext = g && g.getExtension('WEBGL_debug_renderer_info');
    return ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'WebGL2';
  })()`);
  console.log(`Ready on ${gpuInfo}`);

  const f0 = await cdp.evalJs('(() => { window.__hd2d.renderAt(0); return window.__hd2d.capturePng(); })()');
  const fT = await cdp.evalJs(`(() => { window.__hd2d.renderAt(${SECONDS}); return window.__hd2d.capturePng(); })()`);
  console.log(`Seam check (t=0 === t=${SECONDS}s): ${f0 === fT ? 'PASS (byte-identical!)' : 'DIFF'}`);

  const tStart = Date.now();
  for (let i = 0; i < TOTAL; i++) {
    const t = i / FPS;
    const dataUrl = await cdp.evalJs(`(() => { window.__hd2d.renderAt(${t.toFixed(6)}); return window.__hd2d.capturePng(); })()`);
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    fs.writeFileSync(path.join(framesDir, `f_${String(i).padStart(4, '0')}.png`), Buffer.from(b64, 'base64'));
    if ((i + 1) % 45 === 0 || i === TOTAL - 1) {
      console.log(`Captured ${i + 1}/${TOTAL} frames (${((Date.now() - tStart) / 1000).toFixed(1)}s)`);
    }
  }

  // Still frame at ~20% into loop
  const stillIdx = Math.min(TOTAL - 1, Math.round(TOTAL * 0.2));
  const stillOut = path.join(outDir, `${BASE_NAME}-still.png`);
  fs.copyFileSync(path.join(framesDir, `f_${String(stillIdx).padStart(4, '0')}.png`), stillOut);

  const runFf = (args) => {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ')}`);
  };

  const mp4Out = path.join(outDir, `${BASE_NAME}.mp4`);
  runFf([
    '-framerate', String(FPS), '-i', path.join(framesDir, 'f_%04d.png'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', '-preset', 'medium', '-movflags', '+faststart',
    mp4Out,
  ]);

  const gifOut = path.join(outDir, `${BASE_NAME}.gif`);
  const palTmp = path.join(outDir, '_gif_pal.png');
  runFf([
    '-framerate', String(FPS), '-i', path.join(framesDir, 'f_%04d.png'),
    '-vf', `fps=${GIF_FPS},scale=${GIF_W}:-1:flags=lanczos,palettegen=stats_mode=diff`, palTmp,
  ]);
  runFf([
    '-framerate', String(FPS), '-i', path.join(framesDir, 'f_%04d.png'), '-i', palTmp,
    '-lavfi', `fps=${GIF_FPS},scale=${GIF_W}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3`,
    '-loop', '0', gifOut,
  ]);

  const step = Math.max(1, Math.floor(TOTAL / 12));
  const sheetOut = path.join(outDir, `${BASE_NAME}-sheet.png`);
  runFf([
    '-framerate', String(FPS), '-i', path.join(framesDir, 'f_%04d.png'),
    '-vf', `select=not(mod(n\\,${step})),scale=480:270,tile=4x3`, '-frames:v', '1', '-update', '1', sheetOut,
  ]);

  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.rmSync(palTmp, { force: true });

  console.log(`MP4:   ${mp4Out} (${(fs.statSync(mp4Out).size / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`GIF:   ${gifOut} (${(fs.statSync(gifOut).size / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`Still: ${stillOut}`);
  console.log(`Sheet: ${sheetOut}`);
} finally {
  try { cdp?.ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  server.close();
  setTimeout(() => { try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {} }, 300);
}
