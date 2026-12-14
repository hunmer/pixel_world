import { difficultyView, mergeDifficulty, type Difficulty } from "./unitDifficulty"
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import { useProjectChanges } from "../../projectChanges"
import { ApiError, createMap, deleteMap, exportMapBlob, getMap, listMaps, previewMapInGodot, updateMap } from "./api"
import { defaultProfessionId, listProfessions } from "./professions"
import { toSharedFailure, tryInspectEditor, type BattlefieldDocument, type InspectOutcome } from "./shared"
import type { MapMeta, MapRecord } from "./types"
import { useFeedback, type FeedbackAction } from "./feedback"
import { syncMapBundleAssets, syncMapBundleSeedFiles, type MapBundle } from "./mapBundle.mjs"

export type EditOperation = (document: BattlefieldDocument) => BattlefieldDocument

/** applyEdit 的调用形状：一次带标签的整笔编辑（false = 命令被拒/校验失败，不入撤销栈）。 */
export type ApplyEdit = (label: string, operation: EditOperation, failureAction?: FeedbackAction) => boolean

export interface NewMapInput {
  name: string
  width: number
  height: number
}

export interface ConflictState {
  message: string
  serverRevision: number | null
}

const UNDO_LIMIT = 100

// 撤销/重做历史条目：document 为该步之前的状态，label 用于反馈消息
// （对齐 map_editor.gd 的标签化历史：撤销/重做各记一条，新编辑清空重做栈）。
interface HistoryEntry {
  document: BattlefieldDocument
  label: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function withName(document: BattlefieldDocument, name: string): BattlefieldDocument {
  return { ...(document as unknown as Record<string, unknown>), name } as unknown as BattlefieldDocument
}

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
  return slug || "custom_map"
}

function starterDocument({ name, width, height }: NewMapInput): BattlefieldDocument {
  const enemyClass = listProfessions().some((profession) => profession.id === "soldier")
    ? "soldier"
    : defaultProfessionId()
  const midY = Math.floor(height / 2)
  return {
    id: slugify(name),
    name,
    rows: Array.from({ length: height }, () => ".".repeat(width)),
    block_layout: { version: 1, default_z: 0, cells: [] },
    playerUnits: [],
    deploymentLimit: 5,
    initialRoster: [{ classId: defaultProfessionId(), name: "队长" }],
    enemyUnits: [{ classId: enemyClass, x: Math.max(1, width - 2), y: (midY + 1) % height }],
  } as unknown as BattlefieldDocument
}

export function useMapEditor(projectId: string, initialMapId: string | null, onMapChange: (mapId: string | null) => void) {
  const feedback = useFeedback()
  const [maps, setMaps] = useState<MapMeta[] | null>(null)
  const [mapsError, setMapsError] = useState("")
  const [record, setRecord] = useState<MapRecord | null>(null)
  const [difficulty, setDifficulty] = useState<Difficulty>("veteran")
  const [document, setDocument] = useState<BattlefieldDocument | null>(null)
  const [savedDocument, setSavedDocument] = useState<BattlefieldDocument | null>(null)
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([])
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([])
  const [saving, setSaving] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const listRequest = useRef(0)
  const [remoteCheck, setRemoteCheck] = useState(0)
  const [incoming, setIncoming] = useState<{ mapId: string; record: MapRecord | null } | null>(null)
  const openMapId = record?.id

  const view = useMemo(() => document && difficultyView(document, difficulty), [document, difficulty])
  const inspect: InspectOutcome | null = useMemo(
    () => (view ? tryInspectEditor(view) : null),
    [view],
  )
  const dirty = useMemo(
    () => Boolean(document && savedDocument && JSON.stringify(document) !== JSON.stringify(savedDocument)),
    [document, savedDocument],
  )

  function notifyApiError(prefix: string, error: unknown) {
    if (error instanceof ApiError) {
      feedback.notify("error", `${prefix}${error.message}`, error.path)
    } else {
      feedback.notify("error", `${prefix}${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async function refreshMaps(background = false): Promise<MapMeta[]> {
    const request = ++listRequest.current
    if (!background) setMapsError("")
    try {
      const result = await listMaps(projectId)
      if (request === listRequest.current) {
        setMaps(result)
        setMapsError("")
      }
      return result
    } catch (error) {
      if (request === listRequest.current) {
        // 后台刷新失败时保留当前卡片。首次加载失败仍由空列表错误状态呈现。
        setMaps((current) => background && current ? current : [])
        setMapsError(error instanceof Error ? error.message : "无法加载地图列表。")
      }
      return []
    }
  }

  function adopt(next: MapRecord, navigate = true) {
    setRecord(next)
    setDocument(next.document as BattlefieldDocument)
    setSavedDocument(next.document as BattlefieldDocument)
    setUndoStack([])
    setRedoStack([])
    setConflict(null)
    if (navigate) onMapChange(next.id)
  }

  async function openMap(mapId: string): Promise<boolean> {
    try {
      const next = await getMap(projectId, mapId)
      adopt(next)
      return true
    } catch (error) {
      notifyApiError("打开地图失败：", error)
      if (error instanceof ApiError && error.status === 404) {
        onMapChange(null)
        void refreshMaps()
      }
      return false
    }
  }

  function closeMap() {
    setRecord(null)
    setDocument(null)
    setSavedDocument(null)
    setUndoStack([])
    setRedoStack([])
    setConflict(null)
    onMapChange(null)
  }

  function applyEdit(label: string, operation: EditOperation, failureAction?: FeedbackAction): boolean {
    if (!document) return false
    let next: BattlefieldDocument
    try {
      const active = difficultyView(document, difficulty)
      next = mergeDifficulty(document, difficulty, active, operation(active))
    } catch (error) {
      const failure = toSharedFailure(error)
      feedback.notify("error", `${label}失败：${failure.message}`, failure.path, failureAction)
      return false
    }
    if (next === document) return false // no-op：编辑函数返回原引用，不入撤销栈。
    // 提交前用编辑器口径拦截不可渲染的中间态（terrainGrid 解析失败才拒绝）；
    // 单位层面的过渡问题（如替换粘贴把某阵营删空——Godot 编辑器允许的中间态）
    // 降级为警告，保存时由 server 侧严格校验兜底（保存即校验，同 Godot）。
    const outcome = tryInspectEditor(next)
    if (!outcome.ok) {
      feedback.notify("error", `${label}未生效：${outcome.failure.message}`, outcome.failure.path, failureAction)
      return false
    }
    setUndoStack((stack) => [...stack.slice(-(UNDO_LIMIT - 1)), { document, label }])
    setRedoStack([])
    setDocument(next)
    return true
  }

  /** 撤销上一步编辑；返回该步的标签（无步可撤销返回 null）。 */
  function undo(validate?: (next: BattlefieldDocument) => string | undefined): string | null {
    if (undoStack.length === 0 || !document) return null
    const previous = undoStack[undoStack.length - 1]
    const error = validate?.(previous.document)
    if (error) {
      feedback.notify("error", error)
      return null
    }
    setUndoStack((stack) => stack.slice(0, -1))
    setRedoStack((stack) => [...stack, { document, label: previous.label }])
    setDocument(previous.document)
    return previous.label
  }

  /** 重做被撤销的编辑；返回该步的标签（无步可重做返回 null）。 */
  function redo(validate?: (next: BattlefieldDocument) => string | undefined): string | null {
    if (redoStack.length === 0 || !document) return null
    const next = redoStack[redoStack.length - 1]
    const error = validate?.(next.document)
    if (error) {
      feedback.notify("error", error)
      return null
    }
    setRedoStack((stack) => stack.slice(0, -1))
    setUndoStack((stack) => [...stack, { document, label: next.label }])
    setDocument(next.document)
    return next.label
  }

  async function save(): Promise<boolean> {
    if (!record || !document) return false
    if (!dirty) return true
    setSaving(true)
    setConflict(null)
    try {
      const updated = await updateMap(projectId, record.id, record.revision, document)
      setRecord(updated)
      setSavedDocument(updated.document as BattlefieldDocument)
      feedback.notify("success", "地图已保存。", `当前修订 ${updated.revision}`)
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setConflict({
          message: error.message || "服务器上存在更新的版本。",
          serverRevision: typeof error.revision === "number" ? error.revision : null,
        })
        feedback.notify("error", "保存被拒绝：版本冲突，请处理后重试。")
      } else {
        notifyApiError("保存失败：", error)
      }
      return false
    } finally {
      setSaving(false)
    }
  }

  async function saveAs(name: string): Promise<boolean> {
    if (!document) return false
    try {
      const created = await createMap(projectId, withName(document, name))
      adopt(created)
      await refreshMaps()
      feedback.notify("success", `已另存为新地图「${name}」。`)
      return true
    } catch (error) {
      notifyApiError("另存失败：", error)
      return false
    }
  }

  async function importJson(text: string, nameOverride: string): Promise<boolean> {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      feedback.notify("error", "导入失败：JSON 解析错误。", error instanceof Error ? error.message : undefined)
      return false
    }
    if (!isRecord(parsed)) {
      feedback.notify("error", "导入失败：战场文档必须是 JSON 对象。")
      return false
    }
    // 导入保真：未显式改名时原样提交解析后的文档，不 trim/补写 name；
    // 显示名仅用于反馈消息派生，不落进文档。
    const explicitName = nameOverride.trim()
    const source = parsed as BattlefieldDocument
    const displayName =
      explicitName ||
      (typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "未命名地图")
    try {
      const created = await createMap(projectId, explicitName ? withName(source, explicitName) : source)
      adopt(created)
      await refreshMaps()
      feedback.notify("success", `已导入地图「${displayName}」。`)
      return true
    } catch (error) {
      notifyApiError("导入失败：", error)
      return false
    }
  }

  async function importBundle(bundle: MapBundle): Promise<void> {
    const { uploaded, reused } = await syncMapBundleAssets(projectId, bundle.assets)
    await syncMapBundleSeedFiles(projectId, bundle.seedFiles)
    const created = await createMap(projectId, bundle.document)
    adopt(created)
    await refreshMaps()
    feedback.notify("success", "已导入地图包。", `新增素材 ${uploaded} 项，复用 ${reused} 项`)
  }

  async function createNewMap(input: NewMapInput): Promise<boolean> {
    try {
      const created = await createMap(projectId, starterDocument(input))
      adopt(created)
      await refreshMaps()
      feedback.notify("success", `已创建地图「${input.name}」。`)
      return true
    } catch (error) {
      notifyApiError("创建失败：", error)
      return false
    }
  }

  // —— 列表态基础属性编辑（record === null 时调用；编辑态改名走 saveAs 另存） ——

  /** 重命名：拉取当前文档仅改 name 字段整体保存（乐观锁，一次新修订；revision 冲突返回 false 并提示）。 */
  async function renameMap(mapId: string, name: string): Promise<boolean> {
    try {
      const current = await getMap(projectId, mapId)
      const updated = await updateMap(projectId, current.id, current.revision, withName(current.document as BattlefieldDocument, name))
      void refreshMaps()
      feedback.notify("success", `已重命名地图为「${name}」。`, `当前修订 ${updated.revision}`)
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        feedback.notify("error", "重命名失败：地图已被更新，请关闭对话框重试。")
      } else {
        notifyApiError("重命名失败：", error)
      }
      return false
    }
  }

  /** 删除草稿：服务器删信封后刷新列表；列表内不再含该 id。 */
  async function removeMap(mapId: string): Promise<boolean> {
    try {
      await deleteMap(projectId, mapId)
      await refreshMaps()
      feedback.notify("success", "已删除地图。")
      return true
    } catch (error) {
      notifyApiError("删除失败：", error)
      return false
    }
  }

  async function reloadFromServer(): Promise<boolean> {
    if (!record) return false
    try {
      const next = await getMap(projectId, record.id)
      adopt(next)
      feedback.notify("info", "已加载服务器上的最新版本。")
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        closeMap()
        void refreshMaps(true)
        feedback.notify("info", "地图已从服务器删除。")
        return true
      }
      notifyApiError("加载失败：", error)
      return false
    }
  }

  async function openGodotPreview(): Promise<void> {
    if (!record || !document || previewing) return
    setPreviewing(true)
    try {
      await previewMapInGodot(projectId, record.id, difficultyView(document, difficulty))
      feedback.notify("success", "已启动 Godot 地图测试。")
    } catch (error) {
      notifyApiError("Godot 预览失败：", error)
    } finally {
      setPreviewing(false)
    }
  }

  async function downloadExport(): Promise<void> {
    if (!record) return
    if (dirty) {
      const saved = await save()
      if (!saved) {
        feedback.notify("error", "已暂停下载：请先解决版本冲突，再导出。")
        return
      }
    }
    try {
      const { blob, filename } = await exportMapBlob(projectId, record.id)
      const url = URL.createObjectURL(blob)
      const anchor = window.document.createElement("a")
      anchor.href = url
      anchor.download = filename
      anchor.rel = "noopener"
      window.document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10000)
      feedback.notify("success", "已下载最新保存的地图文件。")
    } catch (error) {
      notifyApiError("下载失败：", error)
    }
  }

  useEffect(() => {
    void refreshMaps()
    if (initialMapId) void openMap(initialMapId)
    // 仅在挂载时执行一次初始加载。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useProjectChanges(projectId, (event) => {
    if (event.type === "change" && event.resource !== "maps") return
    void refreshMaps(true)
    if (event.type === "ready" || event.id === openMapId || event.id === initialMapId) {
      setRemoteCheck((value) => value + 1)
    }
  })

  useEffect(() => {
    if (!remoteCheck || !openMapId || saving) return
    const controller = new AbortController()
    void getMap(projectId, openMapId, controller.signal).then((next) => {
      if (!controller.signal.aborted) setIncoming({ mapId: openMapId, record: next })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && error instanceof ApiError && error.status === 404) {
        setIncoming({ mapId: openMapId, record: null })
      }
    })
    return () => controller.abort()
  }, [openMapId, projectId, remoteCheck, saving])

  // 在响应进入 React 状态后读取当前编辑状态，保护请求期间产生的本地修改。
  const applyIncoming = useEffectEvent((update: NonNullable<typeof incoming>) => {
    if (!record || record.id !== update.mapId) return
    const latest = update.record
    if (latest && latest.revision <= record.revision) return
    if (dirty) {
      setConflict({
        message: latest ? "地图已在其他窗口或通过 CLI 更新。" : "地图已从服务器删除。",
        serverRevision: latest?.revision ?? null,
      })
    } else if (latest) {
      adopt(latest, false)
      feedback.notify("info", "已同步地图更新。", `当前修订 ${latest.revision}`)
    } else {
      closeMap()
      feedback.notify("info", "地图已从服务器删除。")
    }
  })

  useEffect(() => {
    if (!incoming || saving) return
    setIncoming(null)
    applyIncoming(incoming)
  }, [incoming, saving])

  return {
    maps,
    mapsError,
    refreshMaps,
    record,
    document: view,
    difficulty,
    setDifficulty,
    inspect,
    dirty,
    undoCount: undoStack.length,
    redoCount: redoStack.length,
    saving,
    conflict,
    setConflict,
    openMap,
    closeMap,
    applyEdit,
    undo,
    redo,
    save,
    saveAs,
    importJson,
    importBundle,
    createNewMap,
    renameMap,
    removeMap,
    reloadFromServer,
    downloadExport,
    openGodotPreview,
    previewing,
  }
}

export type MapEditor = ReturnType<typeof useMapEditor>
