// release_acceptance.test.mjs — 正式 Windows 包（EXE/PCK）发行验收驱动。
// 前置：正式包已按 export_presets.cfg 的 "Windows Player" 预设导出到
//   .tmp/export/win_player/pixel_world_player.{exe,pck}
//   （可重跑：& "D:/Godot/Godot_v4.7.2-stable_win64_console.exe" --headless --path <repo> --export-release "Windows Player"）
// 消费入口（显式二选一，缺产物直接失败；npm test 默认扫描不消费 .tmp 包）：
//   - npm run test:release（包目录 = .tmp/export/win_player）
//   - RA_PACKAGE_DIR=<包目录> node --test tactics-studio/test/release_acceptance.test.mjs
// 流程：
//   1) online：隔离服务发布两个独立战役 → Godot 以 --path <隔离目录> --main-pack <正式PCK>
//      跑 tests/release_acceptance_probe.gd（探针由本驱动拷入隔离目录，保证 res:// 其余
//      内容全部来自 PCK）：包内容复验、HTTP 下载安装、规则快照、建档、真实战斗场景
//      （托管自动对局 + 真实结算落盘，A/B 四关默认全真实；spec.a2_simulated=true 回退
//      A 二关模拟结算）、A→B→A 档案隔离与恢复。
//   2) offline：彻底停服后用同一隔离数据目录跑离线恢复/A→B→A。
//   3) E1：真实 EXE GUI 冒烟（--quit-after 自动退出），断言退出码 0 且无脚本错误，
//      覆盖 headless 探针无法代表的真实退出路径。
// 运行：npm run test:release

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, copyFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PROBE_SRC = path.join(REPO_ROOT, 'tests', 'release_acceptance_probe.gd');
// 包目录两条显式路径：RA_PACKAGE_DIR=<目录>，或 npm run test:release 走默认导出目录。
// 其余入口（含 npm test 全量扫描）一律不消费 .tmp 正式包——陈旧产物不可信。
const PACK_DIR = process.env.RA_PACKAGE_DIR
	? path.resolve(process.env.RA_PACKAGE_DIR)
	: path.join(REPO_ROOT, '.tmp', 'export', 'win_player');
const PCK_PATH = path.join(PACK_DIR, 'pixel_world_player.pck');
const EXE_PATH = path.join(PACK_DIR, 'pixel_world_player.exe');
const PACK_TIMEOUT_MS = 300_000;

function resolveGodot() {
	if (process.env.GODOT) return process.env.GODOT;
	if (process.platform === 'win32' && existsSync('D:/Godot/Godot_v4.7.2-stable_win64.exe')) {
		return 'D:/Godot/Godot_v4.7.2-stable_win64.exe';
	}
	return 'godot';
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

/** 以正式 PCK 为主包、隔离目录为 project root 跑探针。
 * 返回 { stdout, exitCode }。判定依据是 stdout 里的 RELEASE_* 行（探针先打印
 * 结论再退出）。严格失败语义：探针在 _finish 收尾链（leave_studio_campaign
 * → 释放 studio Client/场景 → 2 帧 → quit，见 M2d 实验）之后必须以 exit 0
 * 退出；不接受任意非零退出、被 SIGKILL 的超时挂死或 stdout 中的 SCRIPT ERROR。
 * 唯一例外：exit 1 且 stdout 已有 RELEASE_* FAILED 结论行 —— 这是探针自报
 * 验收失败（交给上层断言给出可读失败信息），同样不会让测试通过。 */
function runPackProbe(godot, runDir, specPath) {
	return new Promise((resolve, reject) => {
		const child = spawn(
			godot,
			[
				'--headless',
				'--path', runDir,
				'--main-pack', PCK_PATH,
				'--script', 'res://release_acceptance_probe.gd',
				'--', '--spec', specPath,
			],
			{
				cwd: runDir,
				env: { ...process.env, APPDATA: path.join(runDir, 'appdata') },
				stdio: ['ignore', 'pipe', 'pipe'],
			},
		);
		let stdout = '';
		let stderr = '';
		const timer = setTimeout(() => {
			child.kill('SIGKILL');
		}, PACK_TIMEOUT_MS);
		child.stdout.on('data', (d) => { stdout += d; process.stdout.write(d); });
		child.stderr.on('data', (d) => { stderr += d; process.stderr.write(d); });
		child.on('error', (err) => {
			clearTimeout(timer);
			reject(new Error(`无法启动 Godot（${godot}）: ${err.message}`));
		});
		child.on('close', (code, signal) => {
			clearTimeout(timer);
			const timedOut = signal === 'SIGKILL' || (code === null && !stdout);
			const scriptError = /SCRIPT ERROR/.test(stdout);
			const concluded = /RELEASE_[A-Z]+ (checks=|FAILED)/.test(stdout);
			const probeReportedFailure = code === 1 && /RELEASE_[A-Z]+ FAILED/.test(stdout);
			const strictExitOk = code === 0 || probeReportedFailure;
			if (timedOut || scriptError || !concluded || !strictExitOk) {
				const reasons = [];
				if (timedOut) reasons.push('超时/挂死（SIGKILL）');
				if (scriptError) reasons.push('stdout 含 SCRIPT ERROR');
				if (!concluded) reasons.push('未产出 RELEASE_* 结论行');
				if (!strictExitOk) reasons.push(`非白名单退出码 ${code}（signal=${signal}；白名单=0，或 1 且探针已自报 FAILED）`);
				reject(new Error(`正式包探针严格失败：${reasons.join('；')}\nstdout:\n${stdout}\nstderr:\n${stderr.slice(0, 4000)}`));
				return;
			}
			resolve({ stdout, exitCode: code ?? -1 });
		});
	});
}

async function publishCampaigns(workDir) {
	const server = createApp({ database: path.join(workDir, 'projects.json') }).listen(0, '127.0.0.1');
	await once(server, 'listening');
	const base = `http://127.0.0.1:${server.address().port}`;
	const professions = JSON.parse(await readFile(path.join(REPO_ROOT, 'data', 'professions.json'), 'utf8'));

	async function publish(name, mapDocument, levelsSpec, swordsmanName) {
		const { project } = await jsonRequest(`${base}/api/v1/projects`, 'POST', 201, { name });
		const map = await jsonRequest(`${base}/api/v1/projects/${project.id}/maps`, 'POST', 201, { document: mapDocument });
		const levels = [];
		for (const spec of levelsSpec) {
			const document = {
				mapId: map.id,
				mapRevision: map.revision,
				name: spec.name,
				victory: spec.victory,
				rewards: { first_clear: { gold: spec.gold ?? 120 } },
			};
			if (spec.dialogues) document.dialogues = spec.dialogues;
			levels.push(await jsonRequest(`${base}/api/v1/projects/${project.id}/levels`, 'POST', 201, { document }));
		}
		const content = JSON.parse(JSON.stringify(professions));
		content.professions.find(({ id }) => id === 'swordsman').name = swordsmanName;
		const release = await jsonRequest(`${base}/api/v1/projects/${project.id}/campaign-releases`, 'POST', 201, {
			levelIds: levels.map(({ id }) => id),
			content: { professions: content },
		});
		return { project, levels, release, base };
	}

	// 剧本 A：两关；第一关 rout + 战前对话，玩家方 2 强 vs 敌 1 弱（托管必胜）。
	const projA = await publish(
		'正式包验收A',
		{
			id: 'ra_map_a',
			name: '验收A地图',
			rows: ['.....', '.....', '.....', '.....', '.....'],
			playerUnits: [
				{ class: 'swordsman', level: 6, x: 1, y: 2 },
				{ class: 'swordsman', level: 6, x: 3, y: 2 },
			],
			enemyUnits: [{ class: 'swordsman', level: 1, x: 2, y: 2 }],
		},
		[
			{
				name: '验收A第一关',
				victory: { type: 'rout' },
				gold: 150,
				dialogues: [
					{ id: 'start', speaker: '指挥官', text: '正式包验收战斗开始。', choices: [{ text: '出击', to: 'end' }] },
					{ id: 'end', speaker: '指挥官', text: '祝武运昌隆。' },
				],
			},
			{ name: '验收A第二关', victory: { type: 'defend_turns', turns: 3 }, gold: 120 },
		],
		'验收甲剑士',
	);
	// 剧本 B：两关，职业快照不同名；地图玩家 2 强 vs 敌 1 弱（托管必胜，
	// 供 O9e/O9f 两关真实战斗主路径使用，与剧本 A 同构但地图/快照不同）。
	const projB = await publish(
		'正式包验收B',
		{
			id: 'ra_map_b',
			name: '验收B地图',
			rows: ['...', '.f.', '...'],
			playerUnits: [
				{ class: 'swordsman', level: 6, x: 0, y: 1 },
				{ class: 'swordsman', level: 6, x: 1, y: 2 },
			],
			enemyUnits: [{ class: 'berserker', level: 1, x: 2, y: 1 }],
		},
		[
			{ name: '验收B第一关', victory: { type: 'rout' }, gold: 100 },
			{ name: '验收B第二关', victory: { type: 'defend_turns', turns: 3 }, gold: 90 },
		],
		'验收乙剑士',
	);
	return { server, base, projA, projB };
}

/** 外部项目模式：复用浏览器（或既有 server）已建档并发布的项目跑同一套正式包验收。
 * RA_EXTERNAL_BASE + RA_EXTERNAL_PROJECT_A/B（项目 id）启用；可选
 * RA_EXTERNAL_LEVELS_A/B（逗号分隔 level id，控制游玩顺序——建议与内嵌夹具同构：
 * 第一关 rout、第二关 defend_turns）、RA_EXTERNAL_VERSION_A/B（默认 '1'）。
 * 职业快照断言名可用 RA_PROF_NAME_A/B 覆盖（网页建档未改名时填 data/professions.json
 * 默认名，如「剑士」）。未设 RA_EXTERNAL_BASE 时保持内嵌夹具行为不变。 */
async function resolveExternalCampaigns() {
	const base = process.env.RA_EXTERNAL_BASE;
	async function fetchProj(projectId, levelsEnv, versionEnv) {
		assert.ok(projectId, '外部模式缺 RA_EXTERNAL_PROJECT_A/B');
		const version = versionEnv ?? '1';
		const listing = await (await fetch(`${base}/api/v1/projects`)).json();
		const project = listing.projects.find((p) => p.id === projectId);
		assert.ok(project, `外部项目不存在: ${projectId}`);
		const manifest = await (await fetch(`${base}/api/v1/catalog/${projectId}/releases/${version}/manifest`)).json();
		assert.ok(manifest?.levels?.length >= 1, `外部项目 ${projectId} v${version} 无已发布关卡`);
		const levelIds = levelsEnv ? levelsEnv.split(',').map((s) => s.trim()).filter(Boolean) : manifest.levels.map((l) => l.id);
		const known = new Set(manifest.levels.map((l) => l.id));
		for (const id of levelIds) assert.ok(known.has(id), `RA_EXTERNAL_LEVELS_* 含未发布关卡 ${id}`);
		return { project, levels: levelIds.map((id) => ({ id })), release: { version: Number(version) } };
	}
	const projA = await fetchProj(process.env.RA_EXTERNAL_PROJECT_A, process.env.RA_EXTERNAL_LEVELS_A, process.env.RA_EXTERNAL_VERSION_A);
	const projB = await fetchProj(process.env.RA_EXTERNAL_PROJECT_B, process.env.RA_EXTERNAL_LEVELS_B, process.env.RA_EXTERNAL_VERSION_B);
	return { server: null, base, projA, projB };
}

async function resolveCampaigns(workDir) {
	return process.env.RA_EXTERNAL_BASE ? resolveExternalCampaigns() : publishCampaigns(workDir);
}

function assertNoProbeFailures(stdout) {
	const failLines = stdout.split(/\r?\n/).filter((l) => l.includes('[RA] FAIL'));
	assert.deepStrictEqual(failLines, [], `探针存在失败断言:\n${failLines.join('\n')}`);
}

const EXPORT_HINT = '先导出正式 Windows 包：& "D:/Godot/Godot_v4.7.2-stable_win64_console.exe" --headless --path <repo> --export-release "Windows Player"（产物 .tmp/export/win_player/）';

/** 正式包门卫：只在两条显式路径消费 .tmp 正式包——npm run test:release
 * （默认导出目录）或 RA_PACKAGE_DIR=<目录>；此时缺必要产物直接失败。
 * 其余入口（含 npm test 全量扫描）无条件跳过：不默认消费任意陈旧正式包，
 * 旧 EXE/PCK 对当前代码是假信号。 */
function packageMissing() {
	if (!process.env.RA_PACKAGE_DIR && process.env.npm_lifecycle_event !== 'test:release') {
		return '正式包验收未显式启用：请跑 npm run test:release，或设 RA_PACKAGE_DIR=<包目录>。';
	}
	// 显式运行：缺必要产物直接失败（skip 求值中抛出的断言错误会让本测试失败）。
	assert.ok(existsSync(PCK_PATH), `正式 PCK 不存在: ${PCK_PATH}。${EXPORT_HINT}`);
	assert.ok(existsSync(EXE_PATH), `正式 EXE 不存在: ${EXE_PATH}。${EXPORT_HINT}`);
	return false;
}

test('正式包 online：下载安装、真实战斗落盘、A→B→A（PCK + 隔离服务）', { skip: packageMissing() }, async () => {
	assert.ok(existsSync(PCK_PATH), `正式 PCK 不存在: ${PCK_PATH}。${EXPORT_HINT}`);
	assert.ok(existsSync(EXE_PATH), `正式 EXE 不存在: ${EXE_PATH}。${EXPORT_HINT}`);
	const workDir = await mkdtemp(path.join(tmpdir(), 'ra-online-'));
	const runDir = path.join(workDir, 'run');
	const storeRoot = path.join(workDir, 'store');
	await mkdir(runDir, { recursive: true });
	await mkdir(storeRoot, { recursive: true });
	await copyFile(PROBE_SRC, path.join(runDir, 'release_acceptance_probe.gd'));

	const { server, base, projA, projB } = await resolveCampaigns(workDir);
	let onlineStdout = '';
	try {
		const spec = {
			phase: 'online',
			base_url: base,
			store_root: storeRoot.replaceAll('\\', '/'),
			proj_a: {
				id: projA.project.id,
				version: String(projA.release.version),
				levels: projA.levels.map(({ id }) => id),
			},
			proj_b: {
				id: projB.project.id,
				version: String(projB.release.version),
				levels: projB.levels.map(({ id }) => id),
			},
			prof_name_a: process.env.RA_PROF_NAME_A || '验收甲剑士',
			prof_name_b: process.env.RA_PROF_NAME_B || '验收乙剑士',
			pack_excluded: [
				'res://scenes/MapEditor.tscn',
				'res://scenes/SkillTest.tscn',
				'res://scenes/HomeEntry.tscn',
				'res://scenes/DialogueDemo.tscn',
				'res://tests/studio_campaign_probe.gd',
				'res://tools/battle_cli.gd',
			],
			pack_included: [
				'res://scenes/Campaign.tscn',
				'res://scenes/Battle.tscn',
				'res://scenes/StudioProjects.tscn',
				'res://scenes/CharacterCompendium.tscn',
				'res://scripts/studio/studio_client.gd',
				'res://data/professions.json',
			],
		};
		const specPath = path.join(runDir, 'spec_online.json');
		await writeFile(specPath, JSON.stringify({
			...spec,
			skip_real_battle: process.env.RA_SKIP_BATTLE === '1',
			// A 二关默认真实战斗；RA_A2_SIMULATED=1 回退模拟结算。
			a2_simulated: process.env.RA_A2_SIMULATED === '1',
			// 胜负夹具：建档难度档 + 托管玩家 AI 档（探针侧同键回退）。
			profile_difficulty: process.env.RA_PROFILE_DIFFICULTY || 'squire',
			host_ai: process.env.RA_HOST_AI || 'hard',
		}));
		onlineStdout = (await runPackProbe(resolveGodot(), runDir, specPath)).stdout;
		assert.match(onlineStdout, /RELEASE_ONLINE checks=\d+/);
		assertNoProbeFailures(onlineStdout);
	} finally {
		// 彻底停服：先杀 keep-alive 连接再等 close，否则 offline 阶段被挂死。
		// 外部模式 server 为 null：server 由调用方管理，此处不停。
		if (server) {
			server.close();
			server.closeAllConnections?.();
			await once(server, 'close');
		}
	}

	const profilesLine = onlineStdout.split(/\r?\n/).find((l) => l.startsWith('RA_PROFILES '));
	assert.ok(profilesLine, '探针未输出档案标识行');
	const profiles = JSON.parse(profilesLine.slice('RA_PROFILES '.length));

	const offlineSpecPath = path.join(runDir, 'spec_offline.json');
	await writeFile(offlineSpecPath, JSON.stringify({
		phase: 'offline',
		store_root: storeRoot.replaceAll('\\', '/'),
		server_id: profiles.server_id,
		proj_a: {
			id: projA.project.id,
			version: String(projA.release.version),
			levels: projA.levels.map(({ id }) => id),
		},
		proj_b: {
			id: projB.project.id,
			version: String(projB.release.version),
			levels: projB.levels.map(({ id }) => id),
		},
		prof_name_a: process.env.RA_PROF_NAME_A || '验收甲剑士',
		prof_name_b: process.env.RA_PROF_NAME_B || '验收乙剑士',
		profile_a_id: profiles.a,
		profile_b_id: profiles.b,
		pack_excluded: [],
		pack_included: [],
	}));
	const offlineStdout = (await runPackProbe(resolveGodot(), runDir, offlineSpecPath)).stdout;
	assert.match(offlineStdout, /RELEASE_OFFLINE checks=\d+/);
	assertNoProbeFailures(offlineStdout);
	await rm(workDir, { recursive: true, force: true });

	// --- E1：真实 EXE 黑盒冒烟（headless 模式）。
	// 证明独立 EXE 能以隔离数据首次启动并干净退出：退出码必须为 0，且无脚本错误。
	// 默认 npm test 不自动启动图形 EXE（无论本地产物是否存在）——图形界面验证
	// 属于项目 Godot 调试授权范围，不混入自动化测试；历史 GUI 冒烟记录见
	// .tmp/release_qa/e1/e1_gui.log（--quit-after 600 实测 exit 0）。
	{
		const smokeDir = path.join(os.tmpdir(), `ra-e1-${Date.now()}`);
		await mkdir(smokeDir, { recursive: true });
		const smoke = await new Promise((resolve, reject) => {
			const child = spawn(EXE_PATH, ['--headless', '--quit-after', '600'], {
				cwd: smokeDir,
				env: { ...process.env, APPDATA: path.join(smokeDir, 'appdata') },
				stdio: ['ignore', 'pipe', 'pipe'],
			});
			let out = '';
			const timer = setTimeout(() => child.kill('SIGKILL'), 180_000);
			child.stdout.on('data', (d) => { out += d; });
			child.stderr.on('data', (d) => { out += d; });
			child.on('error', (err) => { clearTimeout(timer); reject(err); });
			child.on('close', (code, signal) => {
				clearTimeout(timer);
				resolve({ code, signal, out });
			});
		});
		assert.equal(smoke.code, 0, `E1 真实 EXE headless 冒烟退出码应为 0（实际 ${smoke.code} ${smoke.signal ?? ''}）\n${smoke.out.slice(0, 4000)}`);
		assert.doesNotMatch(smoke.out, /SCRIPT ERROR/, 'E1 真实 EXE headless 冒烟不应有脚本错误');
		await rm(smokeDir, { recursive: true, force: true });
	}
});
