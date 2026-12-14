import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { findStageBackdrop, stageFromPreset, STAGE_BACKDROPS } from "../../../shared/stages.mjs"

const vite = await createServer({
  root: fileURLToPath(new URL("../../../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
})
const { stageProjection } = await vite.ssrLoadModule("/src/features/assets/stageProjection.ts")
  .finally(() => vite.close())

test("巨木古林默认演示与 Godot stage_backdrop_contract 的四个脚点对齐", () => {
  const stage = stageFromPreset(findStageBackdrop("ancient_grove"))
  const camera = stageProjection(stage)
  const expected = [[570, 606], [366, 551], [1070, 606], [1274, 551]]
  const slots = [...stage.allyCells.slice(0, 2), ...stage.enemyCells.slice(0, 2)]
  slots.forEach((cell, i) => {
    const [x, y] = camera.point(cell)
    assert.ok(Math.hypot(x * 1640 - expected[i][0], y * 800 - expected[i][1]) < 1)
  })
})

test("全员取景、旋转、焦距和远距离站位都能反投影回原格", () => {
  const stages = STAGE_BACKDROPS.map(stageFromPreset)
  stages.push({ ...stages[0], yaw: -38, elevation: 28, focus: 2, allyCells: [[-24, -12]], enemyCells: [[15, 21]] })
  for (const stage of stages) {
    const camera = stageProjection(stage, true)
    for (const cell of [...stage.allyCells, ...stage.enemyCells]) {
      const [x, y] = camera.point(cell)
      assert.ok(x > 0 && x < 1 && y > 0 && y < 1)
      const [gx, gy] = camera.grid(x, y)
      assert.ok(Math.hypot(gx - cell[0], gy - cell[1]) < 1e-6)
    }
  }
})
