// useWorkspaceShortcuts.ts — 全局快捷键（对齐 Godot map_editor_shortcuts.gd）：
// 工具数字键 1–9/0、撤销/重做、复制/剪切/装载粘贴、建筑旋转 T、生成 G、帮助 ?。
// 文本输入控件与打开中的对话框内不触发。区域移动的方向键监听在
// useRegionEditing（只有区域移动工具激活时挂载），Esc 在 MapWorkspace 装配层。
import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react"
import { TOOLS, isTypingTarget } from "./workspaceTools"
import type { ConfirmConfig } from "./dialogs"
import type { Rect, RegionSnapshot } from "./regionOps.mjs"
import type { ConflictState } from "./useMapEditor"
import type { EditorTool } from "./types"

export interface WorkspaceShortcutsOptions {
  workspaceRef: RefObject<HTMLElement | null>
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

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const workspace = workspaceRef.current
      if (!workspace || !(event.target instanceof Node) || !workspace.contains(event.target)) return
      if (event.defaultPrevented || isTypingTarget(event.target)) return
      if (showNew || showImport || showSaveAs || showGenerate || confirm !== null || conflict !== null) return
      const key = event.key.toLowerCase()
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
    const workspace = workspaceRef.current
    if (!workspace) return
    workspace.addEventListener("keydown", onKeyDown)
    return () => workspace.removeEventListener("keydown", onKeyDown)
  }, [workspaceRef, showNew, showImport, showSaveAs, showGenerate, confirm, conflict, regionRect, clipboard, doUndo, doRedo, copyRegion, cutRegion, setTool])
}
