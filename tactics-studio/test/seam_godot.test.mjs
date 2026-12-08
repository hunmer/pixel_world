// seam_godot.test.mjs — 通过工作室 HTTP API 保存、导出、发布，并由 Godot 验证安装后的内容。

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
function runGodotSeam(godot, script, args, homeDir) {
	return new Promise((resolve, reject) => {
		const child = spawn(
			godot,
			[
				'--headless',
				'--path', REPO_ROOT,
				'--script', script,
				'--', ...args,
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

		const stdout = await runGodotSeam(godot, CONTRACT_SCRIPT, ['--seam-spec', specPath], workDir);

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

test('tactics-studio 发布 → Godot 下载、离线加载与项目隔离', async (t) => {
	const godot = resolveGodot();
	if (!process.env.GODOT && process.platform === 'darwin' && !existsSync(godot)) {
		t.skip(`Godot 未找到（${godot}）；设置 GODOT 环境变量后重跑本测试`);
		return;
	}
	const workDir = await mkdtemp(path.join(tmpdir(), 'pw-studio-release-'));
	const server = createApp({ database: path.join(workDir, 'projects.json') }).listen(0, '127.0.0.1');
	try {
		await once(server, 'listening');
		const base = `http://127.0.0.1:${server.address().port}`;
		const projects = [];
		for (const [name, middle] of [['A', '.f.'], ['B', '...']]) {
			const { project } = await jsonRequest(`${base}/api/v1/projects`, 'POST', 201, { name });
			const projectUrl = `${base}/api/v1/projects/${project.id}`;
			const assetUrl = `${projectUrl}/assets/test.plant`;
			await jsonRequest(assetUrl, 'PUT', 201, {
				id: 'test.plant', kind: 'plant', name: `素材 ${name}`, image: 'test.png',
			});
			// 素材实体已迁移至服务端种子内容（docs/asset_entity_migration.md）。
			const artwork = await readFile(path.join(
				REPO_ROOT, 'tactics-studio', 'server', 'seed', 'content', 'buildings', 'medieval_watchtower', 'sheet.png'));
			const upload = await fetch(`${assetUrl}/blob`, {
				method: 'POST', headers: { 'Content-Type': 'image/png' }, body: artwork,
			});
			assert.equal(upload.status, 200, await upload.text());
			const unitUrl = `${projectUrl}/assets/test.character`;
			await jsonRequest(unitUrl, 'PUT', 201, {
				id: 'test.character', kind: 'character', name: `角色 ${name}`, image: 'unit.png',
				animation: { frame_width: artwork.readUInt32BE(16) / 4, frame_height: artwork.readUInt32BE(20) },
			});
			const unitUpload = await fetch(`${unitUrl}/blob`, {
				method: 'POST', headers: { 'Content-Type': 'image/png' }, body: artwork,
			});
			assert.equal(unitUpload.status, 200, await unitUpload.text());
			const draft = await jsonRequest(`${projectUrl}/maps`, 'POST', 201, { document: {
				id: 'shared_battle', name, rows: ['...', middle, '...'],
				props: [{ x: 0, y: 0, asset_id: 'test.plant' }],
				playerUnits: [{ class: 'swordsman', level: 3, x: 0, y: 1, asset_id: 'test.character' }],
				enemyUnits: [{ class: 'berserker', level: 3, x: 2, y: 1 }],
			} });
			await jsonRequest(`${projectUrl}/releases`, 'POST', 201, { mapId: draft.id, revision: draft.revision });
			projects.push(project.id);
		}
		const zipResponse = await fetch(`${base}/api/v1/catalog/${projects[1]}/releases/1/package.zip`);
		assert.equal(zipResponse.status, 200);
		const zipPath = path.join(workDir, 'release.zip');
		await writeFile(zipPath, Buffer.from(await zipResponse.arrayBuffer()));
		const stdout = await runGodotSeam(godot, 'res://tests/studio_release_probe.gd', [base, workDir, ...projects, zipPath], workDir);
		assert.match(stdout, /STUDIO_LIVE_SEAM_OK/);
	} finally {
		await new Promise((resolve) => server.close(resolve));
		await rm(workDir, { recursive: true, force: true });
	}
});

test('tactics-studio 战役发布 → Godot 安装同图不同目标的两关', async (t) => {
	const godot = resolveGodot();
	if (!process.env.GODOT && process.platform === 'darwin' && !existsSync(godot)) {
		t.skip(`Godot 未找到（${godot}），设置 GODOT 环境变量后重跑本测试`);
		return;
	}
	const workDir = await mkdtemp(path.join(tmpdir(), 'pw-studio-campaign-'));
	const server = createApp({ database: path.join(workDir, 'projects.json') }).listen(0, '127.0.0.1');
	try {
		await once(server, 'listening');
		const base = `http://127.0.0.1:${server.address().port}`;
		const projectsUrl = `${base}/api/v1/projects`;
		const { project } = await jsonRequest(projectsUrl, 'POST', 201, { name: '两关战役' });
		const projectUrl = `${projectsUrl}/${project.id}`;
		const map = await jsonRequest(`${projectUrl}/maps`, 'POST', 201, { document: {
			id: 'campaign_test_map', name: '共用地图', rows: ['...', '.f.', '...'],
			playerUnits: [{ class: 'swordsman', level: 3, x: 0, y: 1 }],
			enemyUnits: [{ class: 'berserker', level: 3, x: 2, y: 1 }],
		} });
		const first = await jsonRequest(`${projectUrl}/levels`, 'POST', 201, {
			document: {
				mapId: map.id, mapRevision: map.revision, name: '歼灭战', victory: { type: 'rout' },
				rewards: { first_clear: { gold: 120 } },
				dialogues: [
					{ id: 'start', speaker: '守卫', text: '请回答。', choices: [{ text: '通行', to: 'end' }] },
					{ id: 'end', speaker: '队长', text: '开始行动。' },
				],
			},
		});
		const second = await jsonRequest(`${projectUrl}/levels`, 'POST', 201, {
			document: { mapId: map.id, mapRevision: map.revision, name: '坚守战', victory: { type: 'defend_turns', turns: 3 } },
		});
		const professions = JSON.parse(await readFile(path.join(REPO_ROOT, 'data/professions.json'), 'utf8'));
		professions.professions.find(({ id }) => id === 'swordsman').name = '工作室剑士';
		const skills = JSON.parse(await readFile(path.join(REPO_ROOT, 'data/skills.json'), 'utf8'));
		const heal = skills.skills.find(({ id }) => id === 'heal');
		Object.assign(heal, { power: 8, mpCost: 7, cooldown: 2 });
		const release = await jsonRequest(`${projectUrl}/campaign-releases`, 'POST', 201, {
			levelIds: [first.id, second.id], content: { professions, skills },
		});
		const zip = await fetch(`${base}/api/v1/catalog/${project.id}/releases/${release.version}/package.zip`);
		assert.equal(zip.status, 200);
		const zipPath = path.join(workDir, 'campaign.zip');
		await writeFile(zipPath, Buffer.from(await zip.arrayBuffer()));
		const newer = await jsonRequest(`${projectUrl}/campaign-releases`, 'POST', 201, { levelIds: [second.id, first.id] });
		assert.notEqual(newer.version, release.version);
		const other = (await jsonRequest(projectsUrl, 'POST', 201, { name: '另一套两关战役' })).project;
		const otherUrl = `${projectsUrl}/${other.id}`;
		const otherMap = await jsonRequest(`${otherUrl}/maps`, 'POST', 201, { document: map.document });
		const otherLevels = [];
		for (const level of [first, second]) {
			otherLevels.push(await jsonRequest(`${otherUrl}/levels`, 'POST', 201, {
				document: { ...level.document, mapId: otherMap.id, mapRevision: otherMap.revision },
			}));
		}
		professions.professions.find(({ id }) => id === 'swordsman').name = '另一项目剑士';
		const otherSkills = JSON.parse(await readFile(path.join(REPO_ROOT, 'data/skills.json'), 'utf8'));
		const otherHeal = otherSkills.skills.find(({ id }) => id === 'heal');
		Object.assign(otherHeal, { power: 12, mpCost: 4, cooldown: 1 });
		const otherRelease = await jsonRequest(`${otherUrl}/campaign-releases`, 'POST', 201, {
			levelIds: otherLevels.map(({ id }) => id), content: { professions, skills: otherSkills },
		});
		const stdout = await runGodotSeam(godot, 'res://tests/studio_campaign_probe.gd', [
			base, workDir, project.id, release.version, zipPath, first.id, second.id, newer.version,
			other.id, otherRelease.version, ...otherLevels.map(({ id }) => id),
		], workDir);
		assert.match(stdout, /STUDIO_CAMPAIGN_SEAM_OK/);
	} finally {
		await new Promise((resolve) => server.close(resolve));
		await rm(workDir, { recursive: true, force: true });
	}
});
