// useStoryEditor.ts — 故事工作区数据层：story 文档信封（positions / manualEdges / flows /
// revision 乐观锁）的读取 / 保存 / 撤销 / 导入，章节 / 幕源数据编辑（fingerprint
// 乐观锁，409 时置 sourceStale 并展示冲突横幅），以及脏判定 dirty（退出守卫与
// 保存按钮）。视图装配见 StoryWorkspace.tsx，API 客户端见 api.ts。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  emptyStoryDocument,
  getStory,
  importStoryChapters,
  saveStory,
  StoryApiError,
  updateStoryChapter,
  updateStoryScene,
  type StoryEdgeDraft,
  type StoryEnvelope,
  type StoryFlow,
  type StoryPosition,
  type StorySource,
} from "./api"

function emptyEnvelope(): StoryEnvelope {
  return {
    revision: 0,
    updatedAt: null,
    document: emptyStoryDocument(),
    source: { root: "", chapters: [], derivedEdges: [], fingerprint: "" },
  }
}

export interface UseStoryEditorOptions {
  /** 顶部提示条回调（导入结果 / 源编辑成功反馈），3.2s 自动消退由视图层负责。 */
  onNotice?: (message: string) => void
}

const EMPTY_FLOWS: StoryFlow[] = []

export function useStoryEditor(projectId: string, { onNotice }: UseStoryEditorOptions = {}) {
  const noticeRef = useRef(onNotice)
  noticeRef.current = onNotice

  const [envelope, setEnvelope] = useState<StoryEnvelope>(emptyEnvelope)
  const [positions, setPositions] = useState<Record<string, StoryPosition>>({})
  const [manualEdges, setManualEdges] = useState<StoryEdgeDraft[]>([])
  const [flows, setFlows] = useState<StoryFlow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveErrorPath, setSaveErrorPath] = useState<string | null>(null)
  const [conflictRevision, setConflictRevision] = useState<number | null>(null)
  const [sourceStale, setSourceStale] = useState(false)
  const [importing, setImporting] = useState(false)

  const document = envelope.document
  const savedSnapshot = useMemo(() => JSON.stringify({
    positions: document.positions,
    edges: document.edges,
    flows: document.flows ?? EMPTY_FLOWS,
  }), [document])
  const currentSnapshot = useMemo(() => JSON.stringify({ positions, edges: manualEdges, flows }), [positions, manualEdges, flows])
  const dirty = currentSnapshot !== savedSnapshot

  /** 套用新信封：布局与连线回到已保存值，同时清空保存错误 / 冲突 / 源过期状态。 */
  const applyEnvelope = useCallback((next: StoryEnvelope) => {
    setEnvelope(next)
    setPositions({ ...(next.document.positions ?? {}) })
    setManualEdges([...(next.document.edges ?? [])])
    setFlows(next.document.flows ?? EMPTY_FLOWS)
    setSaveError(null)
    setSaveErrorPath(null)
    setConflictRevision(null)
    setSourceStale(false)
  }, [])

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const fresh = await getStory(projectId)
      applyEnvelope(fresh)
      setError(null)
    } catch (cause) {
      setError(cause instanceof StoryApiError ? cause.message : "读取故事数据失败，请稍后重试。")
    } finally {
      setLoading(false)
    }
  }, [applyEnvelope, projectId])

  useEffect(() => {
    void reload()
  }, [reload])

  const save = useCallback(async () => {
    setSaving(true)
    try {
      const next = await saveStory(projectId, envelope.revision, { positions, edges: manualEdges, flows })
      applyEnvelope(next)
    } catch (cause) {
      if (cause instanceof StoryApiError) {
        setSaveError(cause.message)
        setSaveErrorPath(cause.path ?? null)
        if (cause.status === 409 && typeof cause.revision === "number") {
          setConflictRevision(cause.revision)
          setSaveErrorPath(null)
        }
      } else {
        setSaveError("保存失败，请稍后重试。")
      }
    } finally {
      setSaving(false)
    }
  }, [applyEnvelope, envelope.revision, flows, manualEdges, positions, projectId])

  /** 撤销本地未保存修改：重新套用当前已保存的信封（布局 / 连线回到已保存值）。 */
  const revert = useCallback(() => {
    applyEnvelope(envelope)
  }, [applyEnvelope, envelope])

  /** 导入本地章节 JSON：浏览器选择文件 → 拷贝进项目源目录（同名覆盖），
   * 此后源 / 编辑 / 详情都作用于项目拷贝（服务端不读取仓库或其它本机目录）。 */
  const importFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return
      const files: { name: string; text: string }[] = []
      for (const file of Array.from(fileList)) {
        if (!file.name.toLowerCase().endsWith(".json")) continue
        files.push({ name: file.name, text: await file.text() })
      }
      if (files.length === 0) {
        noticeRef.current?.("请选择 .json 章节文件。")
        return
      }
      setImporting(true)
      try {
        const next = await importStoryChapters(projectId, files)
        // 导入更新章节源，保留本地正在编辑的画布。
        setEnvelope((prev) => ({ ...prev, source: next.source }))
        setSourceStale(false)
        noticeRef.current?.(`已导入 ${next.imported} 个章节文件（同名文件已覆盖）。`)
      } catch (cause) {
        setSaveError(cause instanceof StoryApiError ? cause.message : "导入失败，请稍后重试。")
      } finally {
        setImporting(false)
      }
    },
    [projectId],
  )

  const applySourceUpdate = useCallback((source: StorySource) => {
    setEnvelope((prev) => ({ ...prev, source }))
  }, [])

  /** 编辑章节源信息（fingerprint 乐观锁）：返回 null 表示已写回（或 409 冲突已置
   * sourceStale + 冲突横幅，调用方应关闭编辑器），返回错误文案由调用方在对话框内展示。 */
  const updateChapter = useCallback(
    async (chapterId: string, patch: { title: string; stageName?: string }): Promise<string | null> => {
      try {
        const { source } = await updateStoryChapter(projectId, chapterId, patch, envelope.source.fingerprint)
        applySourceUpdate(source)
        noticeRef.current?.("章节信息已写回源文件。")
        return null
      } catch (cause) {
        if (cause instanceof StoryApiError && cause.status === 409) {
          setSaveError(cause.message)
          setSourceStale(true)
          return null
        }
        if (cause instanceof StoryApiError) {
          return cause.path ? `${cause.message}（${cause.path}）` : cause.message
        }
        return "保存失败，请稍后重试。"
      }
    },
    [applySourceUpdate, envelope.source.fingerprint, projectId],
  )

  /** 编辑幕源信息（fingerprint 乐观锁）：返回值语义同 updateChapter。 */
  const updateScene = useCallback(
    async (sceneId: string, patch: { title: string; trigger?: string }): Promise<string | null> => {
      try {
        const { source } = await updateStoryScene(projectId, sceneId, patch, envelope.source.fingerprint)
        applySourceUpdate(source)
        noticeRef.current?.("幕信息已写回源文件。")
        return null
      } catch (cause) {
        if (cause instanceof StoryApiError && cause.status === 409) {
          setSaveError(cause.message)
          setSourceStale(true)
          return null
        }
        if (cause instanceof StoryApiError) {
          return cause.path ? `${cause.message}（${cause.path}）` : cause.message
        }
        return "保存失败，请稍后重试。"
      }
    },
    [applySourceUpdate, envelope.source.fingerprint, projectId],
  )

  return {
    envelope,
    positions,
    manualEdges,
    flows,
    loading,
    error,
    saving,
    saveError,
    saveErrorPath,
    conflictRevision,
    sourceStale,
    importing,
    dirty,
    reload,
    save,
    revert,
    importFiles,
    updateChapter,
    updateScene,
    setPositions,
    setManualEdges,
    setFlows,
  }
}
