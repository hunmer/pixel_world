// seed_content_e2e_driver.mjs — 真实进程两次启动下验证种子内容与游戏原位消费一致（隔离数据根）。
// 走 server/index.mjs 启动入口（env 接线 + seedBuiltinContent + live 自愈全链路）。
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const GAME_ROOT = path.join(REPO_ROOT, 'game');
const workDir = await mkdtemp(path.join(tmpdir(), 'pw-seed-e2e-'));
const contentRoot = path.join(REPO_ROOT, 'game-archive', 'server', 'seed', 'content');
const mediaManifest = JSON.parse(await readFile(path.join(contentRoot, 'media_manifest.json'), 'utf8'));
let failures = 0;
const check = (ok, label) => { if (!ok) { failures += 1; console.error('E2E_FAIL:', label); } };

function startServer() {
	const child = spawn(process.execPath, ['server/index.mjs'], {
		cwd: path.join(REPO_ROOT, 'game-archive'),
		env: {
			...process.env,
			STUDIO_DATABASE: path.join(workDir, 'projects.json'),
			STUDIO_RELEASES_ROOT: path.join(workDir, 'releases'),
			STUDIO_ASSETS_ROOT: path.join(workDir, 'assets'),
			STUDIO_MAPS_ROOT: path.join(workDir, 'maps'),
			STUDIO_PORT: '0',
			STUDIO_ACCESS: 'local',
			STUDIO_SEED_BUILTIN: '1',
			STUDIO_SEED_CONTENT: contentRoot,
			STUDIO_GAME_ROOT: GAME_ROOT,
		},
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	return new Promise((resolveStart, rejectStart) => {
		let output = '';
		const deadline = setTimeout(() => {
			child.kill();
			rejectStart(new Error('server start timeout'));
		}, 15000);
		function onStdout(chunk) {
			output += chunk.toString();
			const url = output.match(/http:\/\/127\.0\.0\.1:\d+(?=\r?\n)/)?.[0];
			if (!url) return;
			child.stdout.off('data', onStdout);
			child.stdout.resume();
			clearTimeout(deadline);
			resolveStart({ child, base: url });
		}
		child.stdout.on('data', onStdout);
		child.stderr.on('data', (c) => process.stderr.write('[srv] ' + c));
		child.on('error', (error) => { clearTimeout(deadline); rejectStart(error); });
		child.on('exit', (code) => {
			clearTimeout(deadline);
			rejectStart(new Error(`server exited: ${code}`));
		});
	});
}

// 播种在 listen 之后异步进行：轮询到固定档案出现且发布推荐版本就绪。
async function waitForFixedProject(base) {
	const deadline = Date.now() + 30000;
	while (Date.now() < deadline) {
		try {
			const projects = await (await fetch(`${base}/api/v1/projects`)).json();
			const fixed = (projects.projects || []).find((p) => p.name === '内置战棋内容');
			if (fixed) {
				const releases = await (await fetch(`${base}/api/v1/projects/${fixed.id}/releases`)).json();
				if (String(releases.recommendedVersion || '') !== '') return;
			}
		} catch { /* server still booting */ }
		await new Promise((r) => setTimeout(r, 250));
	}
	throw new Error('fixed project never became ready');
}

const stopServer = (child) => new Promise((res) => {
	if (child.exitCode !== null || child.signalCode !== null) return res();
	child.once('exit', () => res());
	child.kill('SIGTERM');
});

async function checkMedia(base, id) {
	const url = `${base}/api/v1/projects/${id}/media`;
	const list = await fetch(url);
	check(list.ok, 'fixed project exposes media');
	const { files = [] } = await list.json();
	check(files.length === mediaManifest.files.length, 'served media count matches the manifest');
	const indexed = new Map(files.map((entry) => [entry.path, entry]));
	for (const entry of mediaManifest.files) {
		const actual = indexed.get(entry.path);
		check(actual?.sha256 === entry.sha256 && actual?.bytes === entry.bytes, `media entry: ${entry.path}`);
	}
	for (const sample of ['ui/equipment/11.png', 'audio/bgm/bgm_menu_title.mp3', 'bg/battle_pine_clearing.webp']) {
		const seedBytes = await readFile(path.join(contentRoot, sample));
		const download = await fetch(`${url}/file/${encodeURIComponent(sample)}`);
		check(download.ok && Buffer.from(await download.arrayBuffer()).equals(seedBytes), `served media bytes: ${sample}`);
	}
}

async function checkPlaceables(base, id) {
	const url = `${base}/api/v1/projects/${id}/assets`;
	const { library } = await (await fetch(url)).json();
	check(library.assets.filter((entry) => entry.kind === 'terrain').length === 11, '11 built-in terrain assets');
	check(library.assets.filter((entry) => entry.kind === 'plant').length === 68, '68 built-in plant assets');
	for (const [assetId, source] of [
		['terrain_plain', path.join(REPO_ROOT, 'game-archive/server/seed/terrain/plain.png')],
		['plant_trees_pine_tree', path.join(GAME_ROOT, 'tiles/trees/pine_tree.png')],
	]) {
		const bytes = await readFile(source);
		const response = await fetch(`${url}/${assetId}/blob`);
		check(response.ok && Buffer.from(await response.arrayBuffer()).equals(bytes), `asset blob bytes: ${assetId}`);
	}
}

let child = null;
try {
	// ---- 第一次启动：播种固定档案 ----
	let base;
	({ child, base } = await startServer());
	await waitForFixedProject(base);
	const projects = await (await fetch(`${base}/api/v1/projects`)).json();
	const fixed = (projects.projects || []).find((p) => p.name === '内置战棋内容');
	check(fixed?.id === '2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a', 'fixed builtin project ID is unchanged');
	await checkMedia(base, fixed?.id);
	await checkPlaceables(base, fixed?.id);
	const releases = await (await fetch(`${base}/api/v1/projects/${fixed?.id}/releases`)).json();
	check(Array.isArray(releases.releases) && releases.releases.length >= 1,
		'fixed project exposes campaign releases');
	check(String(releases.recommendedVersion || '') !== '', 'recommended version is set');

	const heroSha = '28477fdb0644869800c76c1523f2519f60164dbb641b68f8e962a7592e97a63f'; // registry hero.png
	const heroSeed = await readFile(path.join(
		REPO_ROOT, 'game-archive', 'server', 'seed', 'content', 'characters', 'story_cast', 'hero.png'));
	// 角色图集字节登记进项目素材库（<assetsRoot>/blobs/<sha前2>/<sha>），
	// Godot 工作室编辑器经资产路由消费；游戏运行时按 default_sheet_dir 原位读种子目录。
	const heroLib = await readFile(path.join(workDir, 'assets', 'blobs', heroSha.slice(0, 2), heroSha));
	check(heroLib.equals(heroSeed), 'asset-library hero blob bytes == seed content bytes (in-place read parity)');

	const towerSha = '3a44869debc92e0d7bbdd3811320e1500611cb549021b355ca9eeee60cb5a377';
	const towerSeed = await readFile(path.join(
		REPO_ROOT, 'game-archive', 'server', 'seed', 'content', 'buildings', 'medieval_watchtower', 'sheet.png'));
	// 建筑素材属于固定档案素材库；不依赖已移除的单战场展示发布。
	const towerDisk = await readFile(path.join(workDir, 'assets', 'blobs', towerSha.slice(0, 2), towerSha));
	check(towerDisk.equals(towerSeed), 'asset-library tower blob bytes == seed content bytes');
	const firstCount = (projects.projects || []).length;
	await stopServer(child);
	child = null;

	// ---- 第二次启动：种子幂等，无重复登记 ----
	({ child, base } = await startServer());
	await waitForFixedProject(base);
	const projects2 = await (await fetch(`${base}/api/v1/projects`)).json();
	const fixed2 = (projects2.projects || []).filter((p) => p.name === '内置战棋内容');
	check(fixed2.length === 1, 'fixed project exactly once after restart');
	check(projects2.projects.length === firstCount, 'no duplicate projects after restart');
	await checkMedia(base, fixed2[0]?.id);
	await checkPlaceables(base, fixed2[0]?.id);
	const releases2 = await (await fetch(`${base}/api/v1/projects/${fixed2[0]?.id}/releases`)).json();
	check(releases2.releases?.length === releases.releases?.length && releases2.recommendedVersion === releases.recommendedVersion,
		'no release changes after restart');
	const heroDisk2 = await readFile(path.join(workDir, 'assets', 'blobs', heroSha.slice(0, 2), heroSha));
	check(heroDisk2.equals(heroSeed), 'blob parity preserved after restart');
} finally {
	if (child) await stopServer(child).catch(() => {});
	await rm(workDir, { recursive: true, force: true });
}
if (failures === 0) {
	console.log('E2E_SEED_CHECK_OK');
	process.exit(0);
}
process.exit(1);
