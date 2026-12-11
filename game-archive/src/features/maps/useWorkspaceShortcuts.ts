// useWorkspaceShortcuts.ts — 全局快捷键（对齐 Godot map_editor_shortcuts.gd）：
// 工具数字键 1–9/0、撤销/重做、复制/剪切/装载粘贴、建筑旋转 T、生成 G、帮助 ?。
// 文本输入控件与打开中的对话框内不触发。区域移动的方向键监听在
// useRegionEditing（只有区域移动工具激活时挂载），Esc 在 MapWorkspace 装配层。
import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react"
import { TERRAIN_SLOT_KEYS, TOOLS, isTypingTarget } from "./workspaceTools"
import type { ConfirmConfig } from "./dialogs"
import type { Rect, RegionSnapshot } from "./regionOps.mjs"
import type { ConflictState } from "./useMapEditor"
import type { EditorTool } from "./types"

const TERRAIN_HOLD_MS = 300

export interface WorkspaceShortcutsOptions {
  workspaceRef: RefObject<HTMLElement | null>
  mapId: string | undefined
  recentTerrainOrder: readonly string[]
  selectTerrainShortcut: (id: string) => () => void
  showNew: boolean
  showImport: boolean
  showSaveAs: boolean
  showGenerate: boolean
  confirm: ConfirmConfig | null
  conflict: ConflictState | null
  regionRect: Rect | null
  clipboard: RegionSnapshot | null
  doUndo: () => void
  doRedo: () => void
  copyRegion: () => void
  cutRegion: () => void
  setPasteArmed: Dispatch<SetStateAction<boolean>>
  setTool: (tool: EditorTool) => void
  setEditorTab: Dispatch<SetStateAction<string>>
  setBuildingRotation: Dispatch<SetStateAction<0 | 1 | 2 | 3>>
  deleteSelection: () => void
  setShowGenerate: Dispatch<SetStateAction<boolean>>
  setShowHelp: Dispatch<SetStateAction<boolean>>
}

export function useWorkspaceShortcuts(options: WorkspaceShortcutsOptions) {
  const {
    workspaceRef,
    mapId,
    recentTerrainOrder,
    selectTerrainShortcut,
    showNew,
    showImport,
    showSaveAs,
    showGenerate,
    confirm,
    conflict,
    regionRect,
    clipboard,
    doUndo,
    doRedo,
    copyRegion,
    cutRegion,
    setPasteArmed,
    setTool,
    setEditorTab,
    setBuildingRotation,
    deleteSelection,
    setShowGenerate,
    setShowHelp,
  } = options

  const terrainHold = useRef<{ code: string; startedAt: number; restore: () => void } | null>(null)
  useEffect(() => {
    function release(forceRestore: boolean) {
      const held = terrainHold.current
      terrainHold.current = null
      if (held && (forceRestore || performance.now() - held.startedAt >= TERRAIN_HOLD_MS)) held.restore()
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key === "Control" || event.code === terrainHold.current?.code) release(false)
    }
    function onBlur() {
      release(true)
    }
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("blur", onBlur)
    return () => {
      terrainHold.current = null
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("blur", onBlur)
    }
  }, [mapId])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const workspace = workspaceRef.current
      if (!workspace || !(event.target instanceof Node)) return
      const inWorkspace = workspace.contains(event.target)
      if (!inWorkspace && event.target !== document.body) return
      if (event.defaultPrevented || isTypingTarget(event.target)) return
      if (showNew || showImport || showSaveAs || showGenerate || confirm !== null || conflict !== null) return
      const key = event.key.toLowerCase()
      if (event.ctrlKey && !event.altKey && !event.metaKey) {
        const slotKey = event.shiftKey && event.code === "Digit1" ? "Shift+1" : event.shiftKey ? "" : key
        const slot = TERRAIN_SLOT_KEYS.findIndex((shortcut) => shortcut === slotKey)
        const terrainId = recentTerrainOrder[slot]
        if (terrainId && !document.querySelector('[role="dialog"]')) {
          event.preventDefault()
          if (!event.repeat && !terrainHold.current) {
            terrainHold.current = { code: event.code, startedAt: performance.now(), restore: selectTerrainShortcut(terrainId) }
          }
          return
        }
      }
      if (!inWorkspace) return
      const meta = event.ctrlKey || event.metaKey
      if (meta && key === "z" && !event.shiftKey) {
        event.preventDefault()
        doUndo()
        return
      }
      if ((meta && key === "y") || (meta && key === "z" && event.shiftKey)) {
        event.preventDefault()
        doRedo()
        return
      }
      if (meta && key === "c" && regionRect) {
        event.preventDefault()
        copyRegion()
        return
      }
      if (meta && key === "x" && regionRect) {
        event.preventDefault()
        cutRegion()
        return
      }
      if (meta && key === "v" && clipboard) {
        event.preventDefault()
        setPasteArmed(true)
        return
      }
      if (event.key === "Delete") {
        event.preventDefault()
        if (!event.repeat) deleteSelection()
        return
      }
      if (meta || event.altKey) return
      if (key === "5") {
        setEditorTab("region")
        return
      }
      const shortcut = TOOLS.find((item) => item.shortcut === key)
      if (shortcut) {
        setTool(shortcut.value)
        return
      }
      switch (key) {
        case "t":
          setBuildingRotation((rotation) => ((rotation + 1) % 4) as 0 | 1 | 2 | 3)
          return
        case "g":
          setShowGenerate(true)
          return
        case "b":
          setTool("terrain")
          return
        case "f":
          setTool("fill")
          return
      }
      if (event.key === "?" || event.key === "？") setShowHelp((value) => !value)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [workspaceRef, recentTerrainOrder, selectTerrainShortcut, showNew, showImport, showSaveAs, showGenerate, confirm, conflict, regionRect, clipboard, doUndo, doRedo, copyRegion, cutRegion, setTool, setPasteArmed, setEditorTab, setBuildingRotation, deleteSelection, setShowGenerate, setShowHelp])
  return () => terrainHold.current !== null
}
