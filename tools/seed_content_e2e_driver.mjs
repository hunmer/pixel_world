// seed_content_e2e_driver.mjs — 真实进程两次启动下验证种子内容与游戏原位消费一致（隔离数据根）。
// 走 server/index.mjs 启动入口（env 接线 + seedBuiltinContent + live 自愈全链路）。
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const workDir = await mkdtemp(path.join(tmpdir(), 'pw-seed-e2e-'));
const port = 40000 + Math.floor(Math.random() * 20000);
let failures = 0;
const check = (ok, label) => { if (!ok) { failures += 1; console.error('E2E_FAIL:', label); } };

function startServer() {
	const child = spawn(process.execPath, ['server/index.mjs'], {
		cwd: path.join(REPO_ROOT, 'tactics-studio'),
		env: {
			...process.env,
			STUDIO_DATABASE: path.join(workDir, 'projects.json'),
			STUDIO_RELEASES_ROOT: path.join(workDir, 'releases'),
			STUDIO_ASSETS_ROOT: path.join(workDir, 'assets'),
			STUDIO_MAPS_ROOT: path.join(workDir, 'maps'),
			STUDIO_PORT: String(port),
		},
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	return new Promise((resolveStart, rejectStart) => {
		let started = false;
		child.stdout.on('data', (chunk) => {
			if (!started && chunk.toString().includes(`http://127.0.0.1:${port}`)) {
				started = true;
				resolveStart(child);
			}
		});
		child.stderr.on('data', (c) => process.stderr.write('[srv] ' + c));
		child.on('error', rejectStart);
		setTimeout(() => {
			if (!started) { rejectStart(new Error('server start timeout')); }
		}, 15000);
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
	child.on('exit', () => res());
	child.kill('SIGTERM');
});

let child = null;
try {
	// ---- 第一次启动：播种固定档案 ----
	child = await startServer();
	const base = `http://127.0.0.1:${port}`;
	await waitForFixedProject(base);
	const projects = await (await fetch(`${base}/api/v1/projects`)).json();
	const fixed = (projects.projects || []).find((p) => p.name === '内置战棋内容');
	check(fixed, 'fixed builtin project present on first start');
	const releases = await (await fetch(`${base}/api/v1/projects/${fixed?.id}/releases`)).json();
	check(Array.isArray(releases.releases) && releases.releases.length >= 2,
		'fixed project exposes releases (battlefield + campaign)');
	check(String(releases.recommendedVersion || '') !== '', 'recommended version is set');

	const heroSha = '28477fdb0644869800c76c1523f2519f60164dbb641b68f8e962a7592e97a63f'; // registry hero.png
	const heroSeed = await readFile(path.join(
		REPO_ROOT, 'tactics-studio', 'server', 'seed', 'content', 'characters', 'story_cast', 'hero.png'));
	// 角色图集字节登记进项目素材库（<assetsRoot>/blobs/<sha前2>/<sha>），
	// Godot 工作室编辑器经资产路由消费；游戏运行时按 default_sheet_dir 原位读种子目录。
	const heroLib = await readFile(path.join(workDir, 'assets', 'blobs', heroSha.slice(0, 2), heroSha));
	check(heroLib.equals(heroSeed), 'asset-library hero blob bytes == seed content bytes (in-place read parity)');

	const towerSha = '3a44869debc92e0d7bbdd3811320e1500611cb549021b355ca9eeee60cb5a377';
	const towerSeed = await readFile(path.join(
		REPO_ROOT, 'tactics-studio', 'server', 'seed', 'content', 'buildings', 'medieval_watchtower', 'sheet.png'));
	// 建筑字节随战场发布进共享发布库（releases/blobs/<sha>）——本地同步的磁盘消费路径。
	const towerDisk = await readFile(path.join(workDir, 'releases', 'blobs', towerSha));
	check(towerDisk.equals(towerSeed), 'released tower blob bytes == seed content bytes');
	const firstCount = (projects.projects || []).length;
	await stopServer(child);
	child = null;

	// ---- 第二次启动：种子幂等，无重复登记 ----
	child = await startServer();
	await waitForFixedProject(base);
	const projects2 = await (await fetch(`${base}/api/v1/projects`)).json();
	const fixed2 = (projects2.projects || []).filter((p) => p.name === '内置战棋内容');
	check(fixed2.length === 1, 'fixed project exactly once after restart');
	check(projects2.projects.length === firstCount, 'no duplicate projects after restart');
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
