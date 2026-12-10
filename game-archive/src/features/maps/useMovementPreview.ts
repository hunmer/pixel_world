// useMovementPreview.ts — 单位移动力预览：开启后（select 工具、非吸管/粘贴
// 模式）按选中单位的职业移动力与战场障碍（建筑占地，含旋转展宽）计算可达
// 格 movement.costs 与路径预览 movementPath；目标格悬停由画布指针回调驱动
// （setMovementTarget），点击目标格经 chooseMovementCell 优先选中新单位。
import { useMemo, useState, type Dispatch, type SetStateAction } from "react"
import professions from "../../../../game/data/professions.json"
import { movementRange } from "./movementRange.mjs"
import { cellKey } from "./regionOps.mjs"
import type { InspectOutcome } from "./shared"
import type { EditorTool, UnitSelection, UnitView } from "./types"
import type { DocumentBuildingRef } from "./useDocumentProjections"

export interface MovementPreviewOptions {
  tool: EditorTool
  seizePicking: boolean
  pasteArmed: boolean
  selection: UnitSelection | null
  setSelection: Dispatch<SetStateAction<UnitSelection | null>>
  inspect: InspectOutcome | null
  units: UnitView[]
  docBuildings: DocumentBuildingRef[]
  buildingFootprints: Record<string, { w: number; h: number }>
}

export interface MovementPreviewState {
  showMovement: boolean
  movementActive: boolean
  movement: { costs: Map<string, number>; pathTo(x: number, y: number): string[] } | null
  movementPath: Set<string>
  /** 画布指针悬停回调（移动模式下更新路径预览目标格）。 */
  setMovementTarget: Dispatch<SetStateAction<{ x: number; y: number } | null>>
  /** 移动模式下点击格：优先选中新单位，否则更新目标格。 */
  chooseMovementCell: (x: number, y: number) => void
  /** 画布工具栏「移动预览」按钮：切换开关并清掉悬停目标格。 */
  toggleMovement: () => void
}

export function useMovementPreview({
  tool,
  seizePicking,
  pasteArmed,
  selection,
  setSelection,
  inspect,
  units,
  docBuildings,
  buildingFootprints,
}: MovementPreviewOptions): MovementPreviewState {
  const [showMovement, setShowMovement] = useState(false)
  const [movementTarget, setMovementTarget] = useState<{ x: number; y: number } | null>(null)

  const movementActive = showMovement && tool === "select" && !seizePicking && !pasteArmed
  const movement = useMemo(() => {
    if (!movementActive || !selection || !inspect?.ok) return null
    const origin = units.find((unit) => unit.side === selection.side && unit.index === selection.index)
    const rule = professions.professions.find((entry) => entry.id === origin?.classId)
    if (!origin || !rule) return null
    const blocked = new Set<string>()
    for (const { x, y, asset_id, rotation } of docBuildings) {
      const { w, h } = buildingFootprints[asset_id] ?? { w: 1, h: 1 }
      const [width, height] = rotation % 2 ? [h, w] : [w, h]
      for (let dy = 0; dy < height; dy += 1) {
        for (let dx = 0; dx < width; dx += 1) blocked.add(cellKey(x + dx, y + dy))
      }
    }
    return movementRange(inspect.grid, origin, units, blocked, rule.moveType, rule.mov)
  }, [movementActive, selection, inspect, units, docBuildings, buildingFootprints])
  const movementPath = new Set(movementTarget ? movement?.pathTo(movementTarget.x, movementTarget.y) : [])

  function chooseMovementCell(x: number, y: number) {
    const hit = units.find((unit) => unit.x === x && unit.y === y)
    if (hit) setSelection({ side: hit.side, index: hit.index })
    setMovementTarget({ x, y })
  }

  const toggleMovement = () => {
    setShowMovement(!showMovement)
    setMovementTarget(null)
  }

  return {
    showMovement,
    movementActive,
    movement,
    movementPath,
    setMovementTarget,
    chooseMovementCell,
    toggleMovement,
  }
}
