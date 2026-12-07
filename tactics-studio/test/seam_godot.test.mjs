// seam_godot.test.mjs — 通过工作室 HTTP API 保存和导出战场，再由 Godot 加载。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.mjs';
import { moveUnit, setTerrain } from '../shared/battlefield.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BATTLEFIELDS_DIR = path.join(REPO_ROOT, 'data', 'battlefields');
const CONTRACT_SCRIPT = 'res://tests/tactics_studio_battlefield_contract.gd';
const SEAM_TIMEOUT_MS = 180_000;

function resolveGodot() {
	if (process.env.GODOT) return process.env.GODOT;
	if (process.platform === 'darwin') {
		return '/Applications/Godot.app/Contents/MacOS/Godot';
	}
	return 'godot';
}

/** 拉起 headless Godot 跑接缝契约；非零退出/超时都 reject 并携带完整输出。 */
function runGodotSeam(godot, specPath, homeDir) {
	return new Promise((resolve, reject) => {
		const child = spawn(
			godot,
			[
				'--headless',
				'--path', REPO_ROOT,
				'--script', CONTRACT_SCRIPT,
				'--', '--seam-spec', specPath,
			],
			{
				cwd: REPO_ROOT,
				env: { ...process.env, HOME: homeDir },
			},
		);
		let stdout = '';
		let stderr = '';
		const timer = setTimeout(() => {
			child.kill('SIGKILL');
			reject(new Error(`Godot 接缝运行超时（>${SEAM_TIMEOUT_MS}ms）\nstdout:\n${stdout}\nstderr:\n${stderr}`));
		}, SEAM_TIMEOUT_MS);
		child.stdout.on('data', (d) => { stdout += d; });
		child.stderr.on('data', (d) => { stderr += d; });
		child.on('error', (err) => {
			clearTimeout(timer);
			reject(new Error(`无法启动 Godot（${godot}）: ${err.message}`));
		});
		child.on('close', (code) => {
			clearTimeout(timer);
			if (code === 0) {
				resolve(stdout);
			} else {
				reject(new Error(`Godot 接缝契约退出码 ${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`));
			}
		});
	});
}

async function jsonRequest(url, method, expectedStatus, payload) {
	const response = await fetch(url, {
		method,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(payload),
	});
	const text = await response.text();
	assert.equal(response.status, expectedStatus, `${method} ${url}: ${text}`);
	return JSON.parse(text);
}

async function exportFixtures(workDir) {
	const server = createApp({ database: path.join(workDir, 'projects.json') }).listen(0, '127.0.0.1');
	await once(server, 'listening');
	try {
		const projects = `http://127.0.0.1:${server.address().port}/api/v1/projects`;
		const { project } = await jsonRequest(projects, 'POST', 201, { name: 'Godot 接缝' });
		const maps = `${projects}/${project.id}/maps`;
		const cases = [];
		async function exportCase(kind, original, edited = original) {
			const draft = await jsonRequest(maps, 'POST', 201, { document: original });
			const draftUrl = `${maps}/${draft.id}`;
			if (edited !== original) {
				const saved = await jsonRequest(draftUrl, 'PUT', 200, { revision: draft.revision, document: edited });
				assert.equal(saved.revision, draft.revision + 1);
			}
			const response = await fetch(`${draftUrl}/export`);
			const bytes = Buffer.from(await response.arrayBuffer());
			assert.equal(response.status, 200, bytes.toString());
			assert.match(response.headers.get('content-disposition') ?? '', /^attachment\b/);
			assert.deepEqual(JSON.parse(bytes.toString()), edited, `${kind}: 导出修改了预期文档`);
			const file = path.join(workDir, `${kind}.json`);
			await writeFile(file, bytes);
			cases.push({ file, kind });
		}

		const readFixture = async (name) => JSON.parse(await readFile(path.join(BATTLEFIELDS_DIR, `${name}.json`), 'utf8'));
		const arena = await readFixture('arena_1v1');
		const arenaEdited = moveUnit(setTerrain(arena, 0, 2, 'forest'), 'playerUnits', 0, 0, 2);
		const expectedArena = structuredClone(arena);
		expectedArena.rows[2] = 'f....';
		expectedArena.playerUnits[0].x = 0;
		assert.deepEqual(arenaEdited, expectedArena);
		await exportCase('arena_edited', arena, arenaEdited);

		const matrix = {
			id: 'matrix_fixture',
			name: '非方阵夹具',
			map: [['plain', 'plain', 'plain'], ['water', 'plain', 'forest']],
			playerUnits: [{ class: 'swordsman', name: '玛蒂尔达', level: 2, x: 2, y: 1 }],
			enemyUnits: [{ class: 'archer', name: '游弓手', level: 2, x: 1, y: 1 }],
		};
		await exportCase('matrix', matrix, setTerrain(matrix, 1, 0, 'forest'));

		const river = await readFixture('river_crossing');
		const riverEdited = setTerrain(river, 0, 0, 'forest');
		assert.equal(typeof riverEdited.map[0], 'string');
		assert.equal(riverEdited.map[0].split(' ')[0], 'forest');
		await exportCase('river', river, riverEdited);
		await exportCase('ambush', await readFixture('ambush_reinforce'));
		await exportCase('building', await readFixture('building_demo'));
		return cases;
	} finally {
		await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
	}
}

test('tactics-studio HTTP 导出战场 → Godot BattlefieldLoader', async (t) => {
	const godot = resolveGodot();
	if (!process.env.GODOT && process.platform === 'darwin' && !existsSync(godot)) {
		t.skip(`Godot 未找到（${godot}）；设置 GODOT 环境变量后重跑本测试`);
		return;
	}

	const workDir = await mkdtemp(path.join(tmpdir(), 'pw-seam-'));
	try {
		const cases = await exportFixtures(workDir);
		const specPath = path.join(workDir, 'seam_spec.json');
		await writeFile(specPath, JSON.stringify({ cases }));

		const stdout = await runGodotSeam(godot, specPath, workDir);

		const passLines = [...stdout.matchAll(/^SEAM_CASE (\S+) (\S+) PASS$/gm)];
		const failLines = [...stdout.matchAll(/^SEAM_CASE (\S+) (\S+) FAIL$/gm)];
		assert.equal(failLines.length, 0, `存在 FAIL case：\n${failLines.map((m) => m[0]).join('\n')}`);

		const passed = new Set(passLines.map((m) => `${m[1]} ${m[2]}`));
		const expected = cases.map((c) => `${c.kind} ${path.basename(c.file)}`);
		const missing = expected.filter((pair) => !passed.has(pair));
		assert.deepEqual(missing, [], `缺少预期 PASS 行（实际通过 ${passed.size}/${expected.length}）`);
		assert.equal(passLines.length, expected.length, 'PASS 行数应与 case 数一致');

		assert.ok(
			stdout.includes('TACTICS_STUDIO_SEAM_OK'),
			`缺少总通过标记 TACTICS_STUDIO_SEAM_OK\nstdout:\n${stdout}`,
		);
	} finally {
		await rm(workDir, { recursive: true, force: true });
	}
});
