// maps_api.test.mjs — 地图草稿 CRUD 的纯 HTTP 契约：POST 创建 / GET 读取 /
// PUT 改名（新修订 + 旧修订 409 乐观锁）/ DELETE 删除（204 → GET 404、列表
// 不再包含、二次删除 404）。不依赖 Godot；createApp + jsonRequest 断言
// 模式与 seam_godot.test.mjs 一致（DELETE 与 404 无 JSON 响应体，用 fetch 断言）。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.mjs';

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

test('地图草稿：创建 → 改名（新修订 + 乐观锁 409）→ 删除 → 终态 404', async () => {
	const workDir = await mkdtemp(path.join(tmpdir(), 'maps-api-'));
	const server = createApp({ database: path.join(workDir, 'projects.json') }).listen(0, '127.0.0.1');
	await once(server, 'listening');
	try {
		const projects = `http://127.0.0.1:${server.address().port}/api/v1/projects`;
		const { project } = await jsonRequest(projects, 'POST', 201, { name: '地图 API 契约' });
		const maps = `${projects}/${project.id}/maps`;

		const starter = {
			id: 'maps_api_fixture',
			name: '原始名字',
			map: [['plain', 'forest'], ['water', 'plain']],
			playerUnits: [{ class: 'swordsman', name: '甲', level: 1, x: 0, y: 0 }],
			enemyUnits: [{ class: 'archer', name: '乙', level: 1, x: 1, y: 1 }],
		};
		const draft = await jsonRequest(maps, 'POST', 201, { document: starter });
		assert.equal(draft.revision, 1);
		// POST/PUT 响应只有 { id, revision, updatedAt, document }（无 name）；
		// name 的存在性由列表端点（envelope 派生）验证。
		assert.equal(draft.document.name, '原始名字');

		// 改名口径（与 useMapEditor.renameMap 一致）：GET 最新 → 只改 name 整体 PUT。
		const current = await jsonRequest(`${maps}/${draft.id}`, 'GET', 200);
		assert.equal(current.revision, 1);
		const renamed = structuredClone(current.document);
		renamed.name = '新名字';
		const saved = await jsonRequest(`${maps}/${draft.id}`, 'PUT', 200, {
			revision: current.revision,
			document: renamed,
		});
		assert.equal(saved.revision, current.revision + 1);
		assert.equal(saved.document.name, '新名字');

		// 乐观锁：旧 revision 再 PUT → 409，且携带服务器当前 revision。
		const stalePut = await jsonRequest(`${maps}/${draft.id}`, 'PUT', 409, {
			revision: current.revision,
			document: renamed,
		});
		assert.equal(stalePut.revision, saved.revision);

		// 列表（{ maps: [...] } 信封）反映新名字。
		const list = await jsonRequest(maps, 'GET', 200);
		assert.equal(list.maps.find((m) => m.id === draft.id)?.name, '新名字');

		// 删除：204 无响应体；之后 GET 404、列表不再包含、二次删除 404。
		const deleteResponse = await fetch(`${maps}/${draft.id}`, { method: 'DELETE' });
		assert.equal(deleteResponse.status, 204);

		const goneGet = await fetch(`${maps}/${draft.id}`);
		assert.equal(goneGet.status, 404);

		const afterList = await jsonRequest(maps, 'GET', 200);
		assert.equal(afterList.maps.find((m) => m.id === draft.id), undefined);

		const secondDelete = await fetch(`${maps}/${draft.id}`, { method: 'DELETE' });
		assert.equal(secondDelete.status, 404);
	} finally {
		server.close();
		await rm(workDir, { recursive: true, force: true });
	}
});