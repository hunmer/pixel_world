import { professionLabel } from "./professions"
import type { BattlefieldDocument } from "./shared"
import type { GridShape, UnitSide, UnitView, VictoryView } from "./types"

const SIDE_KEYS: UnitSide[] = ["playerUnits", "enemyUnits", "npcUnits"]

function asRecord(document: BattlefieldDocument): Record<string, unknown> {
  return document as unknown as Record<string, unknown>
}

export function documentName(document: BattlefieldDocument): string {
  const record = asRecord(document)
  if (typeof record.name === "string" && record.name.trim()) return record.name.trim()
  if (typeof record.id === "string" && record.id.trim()) return record.id.trim()
  return "未命名地图"
}

export function documentUnits(document: BattlefieldDocument): UnitView[] {
  const record = asRecord(document)
  const units: UnitView[] = []
  for (const side of SIDE_KEYS) {
    const entries = record[side]
    if (!Array.isArray(entries)) continue
    entries.forEach((entry, index) => {
      if (typeof entry !== "object" || entry === null) return
      const unit = entry as Record<string, unknown>
      const classId =
        typeof unit.classId === "string" ? unit.classId : typeof unit.class === "string" ? unit.class : undefined
      units.push({
        side,
        index,
        x: typeof unit.x === "number" ? unit.x : -1,
        y: typeof unit.y === "number" ? unit.y : -1,
        classId,
        name: typeof unit.name === "string" ? unit.name : undefined,
        level: typeof unit.level === "number" ? unit.level : undefined,
        characterId: typeof unit.characterId === "string" ? unit.characterId : undefined,
        assetId: typeof unit.asset_id === "string" ? unit.asset_id : undefined,
        dialogueId: typeof unit.dialogue_id === "string" ? unit.dialogue_id : undefined,
        resistances: unit.resistances as UnitView["resistances"],
        immunities: unit.immunities as UnitView["immunities"],
        isBoss: unit.is_boss === true,
      })
    })
  }
  return units
}

export function unitLabel(unit: UnitView): string {
  const boss = unit.isBoss ? "首领·" : ""
  const base = unit.name ?? (unit.classId ? professionLabel(unit.classId) : undefined) ?? unit.characterId
  return base ? `${boss}${base}` : `${boss}单位 ${unit.index}`
}

export function sideLabel(side: UnitSide): string {
  return side === "npcUnits" ? "中立" : side === "playerUnits" ? "我方" : "敌方"
}

export function bossUnits(document: BattlefieldDocument): UnitView[] {
  return documentUnits(document).filter((unit) => unit.side === "enemyUnits" && unit.isBoss)
}

export function victoryView(document: BattlefieldDocument): VictoryView {
  const raw = asRecord(document).victory
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { type: "rout", editable: true, hasRaw: false }
  }
  const record = raw as Record<string, unknown>
  const type = typeof record.type === "string" ? record.type : "rout"
  const turns = typeof record.turns === "number" ? record.turns : undefined
  let cell: [number, number] | undefined
  if (
    Array.isArray(record.cell) &&
    record.cell.length === 2 &&
    typeof record.cell[0] === "number" &&
    typeof record.cell[1] === "number"
  ) {
    cell = [record.cell[0], record.cell[1]]
  }
  return { type, turns, cell, editable: type !== "defeat_boss", hasRaw: true }
}

export function documentShape(document: BattlefieldDocument): GridShape {
  const record = asRecord(document)
  if (Array.isArray(record.rows)) return "rows"
  const map = record.map
  if (Array.isArray(map)) return "map-array"
  if (typeof map === "string") return "map-string"
  return "unknown"
}

export function hasRowsAndMap(document: BattlefieldDocument): boolean {
  const record = asRecord(document)
  return Array.isArray(record.rows) && (record.map !== undefined && record.map !== null)
}

export function isBlockLayout(document: BattlefieldDocument): boolean {
  const layout = asRecord(document).block_layout
  return typeof layout === "object" && layout !== null
}
