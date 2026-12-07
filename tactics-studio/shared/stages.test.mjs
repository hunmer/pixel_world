import test from "node:test"
import assert from "node:assert/strict"
import {
	STAGE_BACKDROPS,
	STAGE_BACKDROP_IDS,
	isStageBackdropId,
	validateStageBackdrop,
	findStageBackdrop,
} from "./stages.mjs"

test("目录与 Godot battle_backdrop.gd SCENES 白名单对齐", () => {
	assert.deepEqual(STAGE_BACKDROP_IDS, [
		"flower_meadow",
		"original",
		"pine_clearing",
		"broadleaf_path",
		"ancient_grove",
	])
	assert.equal(STAGE_BACKDROPS.length, 5)
	for (const stage of STAGE_BACKDROPS) {
		assert.equal(stage.label.length > 0, true, `${stage.id} 缺 label`)
		assert.ok(Array.isArray(stage.allyCells) && stage.allyCells.length >= 3, `${stage.id} 站位`)
		assert.ok(Array.isArray(stage.enemyCells) && stage.enemyCells.length >= 3, `${stage.id} 敌方站位`)
		assert.equal(typeof stage.useStageFloor, "boolean")
	}
	// 只有 original 无背景贴图（地板舞台）。
	assert.equal(STAGE_BACKDROPS.filter(stage => stage.image === null).length, 1)
	assert.equal(findStageBackdrop("original").image, null)
})

test("validateStageBackdrop 只放行枚举白名单", () => {
	assert.equal(validateStageBackdrop(undefined), null)
	assert.equal(validateStageBackdrop(null), null)
	assert.equal(validateStageBackdrop("ancient_grove"), null)
})

test("validateStageBackdrop 拒绝路径、自造 ID 与非字符串", () => {
	for (const bad of [
		"res://scenes/FlowerMeadowBattleStage.tscn",
		"../../etc/passwd",
		"assets/bg/battle_flower_meadow.png",
		"flower_meadow ",
		"FLOWER_MEADOW",
		"custom_stage",
		"flower_meadow2",
		42,
	]) {
		const issue = validateStageBackdrop(bad)
		assert.ok(issue, `应为非法值拒绝：${JSON.stringify(bad)}`)
		assert.equal(typeof issue.error, "string")
		assert.equal(issue.path, "backdrop")
	}
})

test("isStageBackdropId 与 findStageBackdrop 的一致性", () => {
	for (const id of STAGE_BACKDROP_IDS) {
		assert.equal(isStageBackdropId(id), true)
		assert.equal(findStageBackdrop(id).id, id)
	}
	assert.equal(isStageBackdropId("flower_meadow.png"), false)
	assert.equal(findStageBackdrop("nope"), null)
})
