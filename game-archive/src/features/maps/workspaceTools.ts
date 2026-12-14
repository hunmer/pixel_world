// workspaceTools.ts — 地图工作区的工具规格与纯工具函数：TOOLS 定义（画布左
// 侧工具栏 / 快捷键 / 提示语共用一份）、快捷键监听用的文本输入判定、显式
// block_layout 的最小读取形状。不持有状态，供装配层与各功能 hook 复用。
import {
	ArrowDownFromLine,
	ArrowUpToLine,
	Eraser,
	Mountain,
	MousePointer2,
	Move,
	PaintBucket,
	Package,
	Pipette,
	type LucideIcon,
} from "lucide-react"
import type { BlockLayoutLike } from "../../../shared/battlefield.mjs"
import type { BattlefieldDocument } from "./shared"
import type { CanvasBuildingFootprint, EditorTool } from "./types"

export interface ToolSpec {
  value: EditorTool
  label: string
  hint: string
  icon: LucideIcon
  shortcut: string
}

export const TOOLS: ToolSpec[] = [
  { value: "select", label: "1 选择 / 移动", hint: "点选单位后点击空格移动，拖动可框选区域，Ctrl 点击建筑或植物可多选。", icon: MousePointer2, shortcut: "1" },
  { value: "terrain", label: "2 地形绘制", hint: "点击或按住拖动绘制所选地形，保留格子高度。一次拖动只记一步撤销。", icon: Mountain, shortcut: "2" },
  { value: "fill", label: "3 洪水填充", hint: "点击格子把同地形四连通区域整片填充为调色板所选地形（填充格会清除贴图覆盖）；可撤销。", icon: PaintBucket, shortcut: "3" },
  { value: "pick", label: "取色", hint: "点击格子吸取贴图覆盖、植物素材或地形，成功后返回上一个工具。", icon: Pipette, shortcut: "Alt" },
  { value: "height-raise", label: "7 升高高度", hint: "点击或拖动升高一层。命中建筑或植物时，整片占地同步升高，任一格达到 16 层时停止。", icon: ArrowUpToLine, shortcut: "7" },
  { value: "height-lower", label: "8 降低高度", hint: "点击或拖动降低一层。命中建筑或植物时，整片占地同步降低，任一格达到 0 层时停止。", icon: ArrowDownFromLine, shortcut: "8" },
  { value: "erase", label: "E 橡皮擦", hint: "点击或拖过植物、建筑及其占地即可擦除。每笔可撤销。", icon: Eraser, shortcut: "e" },
  { value: "asset", label: "9 素材摆放", hint: "从项目素材库选择地皮/植物/建筑/角色，点击画布应用引用；建筑按所选朝向占旋转后占地（T 键旋转）。", icon: Package, shortcut: "9" },
  { value: "move", label: "M 区域移动", hint: "拖动任一选中建筑可整组平移，也可按方向键移动。框选区域后可整体移动，右键可设置原区域的处理方式。", icon: Move, shortcut: "m" },
]

export const TERRAIN_SLOT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "Shift+1"] as const

export function canvasCells({ x, y, w, h, offsets }: CanvasBuildingFootprint): [number, number][] {
  return offsets ? offsets.map(([dx, dy]) => [x + dx, y + dy])
    : Array.from({ length: w * h }, (_, i) => [x + i % w, y + Math.floor(i / w)])
}

export function buildingContainsCell(building: CanvasBuildingFootprint, x: number, y: number) {
  if (building.offsets) return building.offsets.some(([dx, dy]) => x === building.x + dx && y === building.y + dy)
  return x >= building.x && x < building.x + building.w && y >= building.y && y < building.y + building.h
}

export function buildingAtCell<T extends CanvasBuildingFootprint>(
  buildings: ReadonlyArray<T> | undefined, x: number, y: number,
) {
  return buildings?.find((building) => !building.locked && buildingContainsCell(building, x, y))
}

// 快捷键监听里忽略文本输入控件，避免打字触发工具切换。
export function isTypingTarget(target: unknown): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
}

// 显式 block_layout 的最小形状（供等距投影/高度命令读取）。
export type { BlockLayoutLike } from "../../../shared/battlefield.mjs"

export function readBlockLayout(source: unknown): BlockLayoutLike | undefined {
  return (source as BattlefieldDocument & { block_layout?: unknown })?.block_layout as BlockLayoutLike | undefined
}
