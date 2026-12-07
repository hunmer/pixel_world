import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { FeedbackProvider, useFeedback } from "./feedback"
import {
  ConfirmDialog,
  ConflictDialog,
  ImportDialog,
  NewMapDialog,
  SaveAsDialog,
  type ConfirmConfig,
} from "./dialogs"
import { MapGridView } from "./MapGridView"
import { MapListPanel } from "./MapListPanel"
import { TerrainPalette } from "./TerrainPalette"
import { UnitsPanel } from "./UnitsPanel"
import { VictoryPanel } from "./VictoryPanel"
import { terrainMeta } from "./terrain"
import {
  bossUnits,
  documentName,
  documentUnits,
  hasRowsAndMap,
  documentShape,
  victoryView,
} from "./documentView"
import { defaultProfessionId } from "./professions"
import { setTerrain, setVictory, moveUnit, placeUnit } from "./shared"
import { writeUrlState } from "./url"
import type { EditorTool, UnitSide } from "./types"
import type { Project } from "@/App"
import { useMapEditor } from "./useMapEditor"

const TOOLS: { value: EditorTool; label: string; hint: string }[] = [
  { value: "select", label: "选择 / 移动", hint: "点选单位，再点空格移动位置。" },
  { value: "terrain", label: "地形绘制", hint: "在调色板选地形，然后点击或键入网格绘制。" },
  { value: "place", label: "放置单位", hint: "选择阵营与职业，点击网格空位放置新单位。" },
]

interface MapWorkspaceProps {
  project: Project
  initialMapId: string | null
  onExit: () => void
}

function MapWorkspaceInner({ project, initialMapId, onExit }: MapWorkspaceProps) {
  const { notify } = useFeedback()
  const editor = useMapEditor(project.id, initialMapId, (mapId) => writeUrlState({ map: mapId }))

  const [tool, setTool] = useState<EditorTool>("select")
  const [selectedTerrain, setSelectedTerrain] = useState("plain")
  const [placeSide, setPlaceSide] = useState<UnitSide>("playerUnits")
  const [placeClassId, setPlaceClassId] = useState(defaultProfessionId())
  const [selection, setSelection] = useState<{ side: UnitSide; index: number } | null>(null)
  const [seizePicking, setSeizePicking] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showSaveAs, setShowSaveAs] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmConfig | null>(null)

  const document = editor.document
  const inspect = editor.inspect

  const units = useMemo(() => (document ? documentUnits(document) : []), [document])
  const bosses = useMemo(() => (document ? bossUnits(document) : []), [document])
  const victory = useMemo(() => (document ? victoryView(document) : null), [document])
  const shape = useMemo(() => (document ? documentShape(document) : null), [document])
  const dualField = useMemo(() => (document ? hasRowsAndMap(document) : false), [document])

  // 打开的地图变化时重置选择/放置等瞬态状态。
  useEffect(() => {
    setSelection(null)
    setSeizePicking(false)
  }, [editor.record?.id])

  // Esc：取消目标格拾取 / 取消选择。
  useEffect(() => {
    if (!seizePicking && !selection) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSeizePicking(false)
        setSelection(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [seizePicking, selection])

  // 有未保存修改时拦截关闭页签。
  useEffect(() => {
    if (!editor.dirty) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [editor.dirty])

  const terrainDisabled = inspect !== null && inspect.ok && inspect.terrainReadOnly

  const applyEdit = editor.applyEdit

  const activateCell = useCallback(
    (x: number, y: number) => {
      if (seizePicking && victory?.editable) {
        applyEdit("设置目标格", (doc) => setVictory(doc, { type: "seize", cell: [x, y] }))
        setSeizePicking(false)
        return
      }
      if (tool === "terrain") {
        if (terrainDisabled) {
          notify("info", "该地图地形由 block_layout 生成，不可在网页端修改。")
          return
        }
        applyEdit("绘制地形", (doc) => setTerrain(doc, x, y, selectedTerrain))
        return
      }
      if (tool === "place") {
        applyEdit("放置单位", (doc) => placeUnit(doc, placeSide, placeClassId, x, y))
        return
      }
      // select：优先选中新单位；否则移动已选单位。
      const hit = units.find((unit) => unit.x === x && unit.y === y) ?? null
      if (hit) {
        setSelection({ side: hit.side, index: hit.index })
        return
      }
      if (selection) {
        const from = units.find((unit) => unit.side === selection.side && unit.index === selection.index)
        if (from && (from.x !== x || from.y !== y)) {
          applyEdit("移动单位", (doc) => moveUnit(doc, selection.side, selection.index, x, y))
        }
        setSelection(null)
      }
    },
    [seizePicking, victory, tool, terrainDisabled, notify, applyEdit, selectedTerrain, placeSide, placeClassId, units, selection],
  )

  const requestSwitchFromBoss = () => {
    setConfirm({
      title: "切换为常规胜利条件？",
      description: "当前地图使用「首领存活」作为胜利条件（由首领字段推导）。切换后将写入 rout 胜利条件；此操作可通过撤销恢复。",
      confirmLabel: "切换为歼灭全部敌人",
      onConfirm: () => {
        if (!document) return
        applyEdit("切换胜利条件", (doc) => setVictory(doc, { type: "rout" }))
      },
    })
  }

  function goToList() {
    if (editor.dirty) {
      setConfirm({
        title: "放弃未保存的修改？",
        description: "返回列表将丢失未保存的本地修改（可先另存为新地图）。",
        confirmLabel: "放弃修改并返回",
        destructive: true,
        onConfirm: () => {
          editor.closeMap()
        },
      })
      return
    }
    editor.closeMap()
  }

  function exitToOverview() {
    if (editor.dirty) {
      setConfirm({
        title: "放弃未保存的修改？",
        description: "返回总览将丢失未保存的本地修改（可先另存为新地图）。",
        confirmLabel: "放弃修改并返回总览",
        destructive: true,
        onConfirm: onExit,
      })
      return
    }
    onExit()
  }

  if (editor.record === null) {
    return (
      <div className="grid gap-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">地图工作区</h1>
            <p className="mt-1 text-sm text-muted-foreground">{project.name} · 网页战场地图编辑</p>
          </div>
          <Button id="map-back" variant="outline" onClick={exitToOverview}>返回总览</Button>
        </div>
        <MapListPanel
          maps={editor.maps}
          mapsError={editor.mapsError}
          onRefresh={() => void editor.refreshMaps()}
          onOpen={(mapId) => void editor.openMap(mapId)}
          onNew={() => setShowNew(true)}
          onImport={() => setShowImport(true)}
        />
        {showNew && <NewMapDialog onClose={() => setShowNew(false)} onCreate={editor.createNewMap} />}
        {showImport && <ImportDialog onClose={() => setShowImport(false)} onImport={editor.importJson} />}
      </div>
    )
  }

  // record 存在时 document/inspect 同批设置；此守卫仅用于类型收窄。
  if (!document || !inspect) return null

  if (inspect.ok === false) {
    return (
      <div className="grid gap-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">地图工作区</h1>
            <p className="mt-1 text-sm text-muted-foreground">无法解析地图文档</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={goToList}>返回列表</Button>
            <Button variant="outline" onClick={exitToOverview}>返回总览</Button>
          </div>
        </div>
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4" role="alert">
          <p className="text-sm text-destructive">{inspect.failure.message}</p>
          {inspect.failure.path && (
            <p className="mt-1 font-mono text-xs text-muted-foreground">{inspect.failure.path}</p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            可以返回列表重新打开，或导入修正后的 JSON。
          </p>
        </div>
      </div>
    )
  }

  const activeTool = TOOLS.find((item) => item.value === tool)

  // 网格中实际出现的地形 id（去重，用于右侧图例）。
  const terrainInGrid: string[] = []
  {
    const seen = new Set<string>()
    for (const row of inspect.grid) {
      for (const id of row) {
        if (terrainMeta(id)) seen.add(id)
      }
    }
    terrainInGrid.push(...seen)
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Button id="map-back" variant="ghost" size="sm" onClick={goToList} className="px-2">← 地图列表</Button>
            <Button variant="ghost" size="sm" onClick={exitToOverview} className="px-2">← 总览</Button>
            {editor.dirty && (
              <span className="rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-600">
                未保存
              </span>
            )}
          </div>
          <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight">{documentName(document)}</h1>
          <p className="mt-1 text-sm text-muted-foreground">修订 {editor.record.revision}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={editor.undoCount === 0} onClick={() => editor.undo()}>
            撤销{editor.undoCount > 0 ? `（${editor.undoCount}）` : ""}
          </Button>
          <Button disabled={editor.saving || !editor.dirty} onClick={() => void editor.save()}>
            {editor.saving ? "保存中…" : "保存"}
          </Button>
          <Button variant="outline" disabled={editor.saving} onClick={() => void editor.downloadExport()}>
            导出文件
          </Button>
        </div>
      </div>

      {terrainDisabled && (
        <div className="rounded-md border bg-muted/40 p-3 text-sm" role="note">
          该地图地形由 <code className="font-mono text-xs">block_layout</code> 生成，地形绘制已禁用，仍可移动或放置单位。
        </div>
      )}
      {inspect.warnings.length > 0 && (
        <div className="rounded-md border border-amber-500/50 bg-amber-500/5 p-3" role="note">
          <p className="text-sm font-medium text-amber-600">解析警告</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-muted-foreground">
            {inspect.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
      {shape !== "rows" && (
        <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground" role="note">
          {shape === "map-string" && "该地图以「map 空格分隔字符串」描述地形：按原形状编辑，保存时将写回同一格式。"}
          {shape === "map-array" && "该地图以「map 二维数组」描述地形：按原形状编辑，保存时将写回同一格式。"}
          {shape === "unknown" && "未识别到 rows 或 map 地形字段，仅可编辑单位与胜利条件。"}
        </div>
      )}
      {dualField && (
        <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground" role="note">
          文档同时包含 rows 与 map 字段：以 rows 为准编辑，map 字段保持原样输出。
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 content-start gap-4">
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="编辑工具">
            {TOOLS.map((item) => {
              const selected = item.value === tool
              return (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setTool(item.value)}
                  className={`rounded-md border px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    selected ? "border-primary bg-accent font-medium" : "border-border hover:bg-muted"
                  }`}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
          {activeTool && (
            <p className="text-xs text-muted-foreground">
              {seizePicking ? "点击网格选择目标格（Esc 取消）。" : activeTool.hint}
            </p>
          )}
          {tool === "terrain" && (
            <TerrainPalette
              selected={selectedTerrain}
              onSelect={setSelectedTerrain}
              disabled={terrainDisabled}
            />
          )}
          <MapGridView
            grid={inspect.grid}
            units={units}
            selection={selection}
            targetCell={victory?.type === "seize" ? victory.cell ?? null : null}
            onActivate={activateCell}
          />
        </div>

        <div className="grid content-start gap-4">
          <UnitsPanel
            tool={tool}
            units={units}
            selection={selection}
            placeSide={placeSide}
            onPlaceSideChange={setPlaceSide}
            placeClassId={placeClassId}
            onPlaceClassIdChange={setPlaceClassId}
            onSelectUnit={setSelection}
          />
          {victory && (
            <VictoryPanel
              victory={victory}
              bosses={bosses}
              seizing={seizePicking}
              onToggleSeize={() => setSeizePicking((value) => !value)}
              onChange={(next) => applyEdit("更新胜利条件", (doc) => setVictory(doc, next))}
              onRequestSwitchFromBoss={requestSwitchFromBoss}
            />
          )}
          <section aria-labelledby="terrain-legend-heading" className="rounded-xl border bg-card">
            <h2 id="terrain-legend-heading" className="border-b p-3 text-sm font-semibold">地形图例</h2>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 p-3 text-xs text-muted-foreground">
              {terrainInGrid.map((id) => {
                const meta = terrainMeta(id)
                if (!meta) return null
                return (
                  <li key={id} className="flex items-center gap-2">
                    <span
                      className="inline-block size-3 rounded-sm border"
                      style={{ backgroundColor: meta.color }}
                      aria-hidden
                    />
                    <span>{meta.label}</span>
                    {!meta.standable && <span aria-hidden>✕</span>}
                  </li>
                )
              })}
            </ul>
            <p className="border-t p-3 text-xs text-muted-foreground">✕ = 单位不可驻留。</p>
          </section>
        </div>
      </div>

      {confirm && <ConfirmDialog config={confirm} onClose={() => setConfirm(null)} />}
      {showSaveAs && (
        <SaveAsDialog defaultName={documentName(document)} onClose={() => setShowSaveAs(false)} onSaveAs={editor.saveAs} />
      )}
      {editor.conflict && (
        <ConflictDialog
          conflict={editor.conflict}
          onKeepLocal={() => editor.setConflict(null)}
          onSaveAs={() => {
            editor.setConflict(null)
            setShowSaveAs(true)
          }}
          onReload={() => void editor.reloadFromServer()}
        />
      )}
    </div>
  )
}

export function MapWorkspace(props: MapWorkspaceProps) {
  return (
    <FeedbackProvider>
      <MapWorkspaceInner {...props} />
    </FeedbackProvider>
  )
}
