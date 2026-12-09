// useResourceManager.ts — 资源管理器全部状态与操作：树加载（seq 防乱序）、
// 导航与选中（只存路径，节点从树派生）、筛选、上传、文本编辑器、meta PATCH、
// 对话框提交（新建/重命名/移动/删除）。渲染层只消费本 hook 的返回值。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  createFolder,
  deleteResource,
  fetchResourceTree,
  moveResource,
  patchResourceMeta,
  renameResource,
  resourceFileUrl,
  saveTextResource,
  uploadResourceFile,
  type ResourceFileNode,
  type ResourceTreeResponse,
} from "../resourceApi.mjs"
import type { DialogState, EditorState } from "./types"
import {
  errorText,
  findDirNode,
  findFileNode,
  flattenFiles,
  isDirNode,
  joinPath,
  parentPathOf,
} from "./utils"

export interface ResourceManagerOptions {
  /** URL 深链目录（外部 → 内部：挂载恢复 / 浏览器后退前进时应用）。 */
  path?: string
  /** 目录切换回调（内部 → 外部：写回 URL path 参数）。 */
  onPathChange?: (path: string) => void
}

export function useResourceManager(projectId: string, options?: ResourceManagerOptions) {
  // —— 目录树数据 ——
  const [treeData, setTreeData] = useState<ResourceTreeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [treeError, setTreeError] = useState("")

  // —— 导航与选中（只存路径；节点每次渲染从树里派生，刷新后自然保持或丢弃）——
  const [dirPath, setDirPath] = useState("")
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())

  // —— 筛选（全部前端过滤）——
  const [classFilter, setClassFilter] = useState("all")
  const [scopeFilter, setScopeFilter] = useState<"all" | "ingame" | "dev">("all")
  const [searchInput, setSearchInput] = useState("")

  // —— 对话框 / 编辑器 / 操作反馈 ——
  const [dialog, setDialog] = useState<DialogState>(null)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [metaBusy, setMetaBusy] = useState(false)
  const [metaError, setMetaError] = useState("")
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState("")

  const dirPathRef = useRef("")
  const editorRef = useRef<EditorState | null>(null)
  const initializedRef = useRef(false)
  const seqRef = useRef(0)
  // URL 深链同步：pathRef 记录最近一次同步给外部的目录；optionsRef 让
  // 回调版逻辑（useCallback）不依赖 options 引用变化。
  const pathRef = useRef(options?.path ?? "")
  const optionsRef = useRef<ResourceManagerOptions>(options ?? {})
  optionsRef.current = options ?? {}

  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  /** 刷新树：修剪展开集合、回退失效目录、关闭目标已消失的编辑器，尽量保持当前状态。 */
  const reload = useCallback(async () => {
    const mySeq = ++seqRef.current
    setLoading(true)
    setTreeError("")
    try {
      const result = await fetchResourceTree(projectId)
      if (mySeq !== seqRef.current) return
      setTreeData(result)
      const firstLoad = !initializedRef.current
      setExpanded((current) => {
        const next = new Set<string>()
        for (const path of current) {
          if (path === "" || findDirNode(result.tree, path)) next.add(path)
        }
        next.add("")
        // 首次加载：自动展开根与根下的 official 目录（官方资源一眼可见）。
        if (firstLoad) {
          for (const child of result.tree.children) {
            if (isDirNode(child) && child.official) next.add(child.path)
          }
        }
        return next
      })
      if (!findDirNode(result.tree, dirPathRef.current)) {
        let parent = parentPathOf(dirPathRef.current)
        while (parent !== "" && !findDirNode(result.tree, parent)) parent = parentPathOf(parent)
        dirPathRef.current = parent
        setDirPath(parent)
        // 目录被删/移动后回退：同步回 URL 深链。
        pathRef.current = parent
        optionsRef.current.onPathChange?.(parent)
      }
      if (editorRef.current && !findFileNode(result.tree, editorRef.current.path)) {
        setEditor(null)
      }
      initializedRef.current = true
    } catch (error) {
      if (mySeq === seqRef.current) setTreeError(errorText(error))
    } finally {
      if (mySeq === seqRef.current) setLoading(false)
    }
  }, [projectId])

  // projectId 变化：复位导航与筛选（编辑器一并关闭），重新拉树。
  useEffect(() => {
    dirPathRef.current = ""
    pathRef.current = ""
    setDirPath("")
    setSelectedFilePath(null)
    setExpanded(new Set())
    setClassFilter("all")
    setScopeFilter("all")
    setSearchInput("")
    setDialog(null)
    setEditor(null)
    setMetaError("")
    setUploadError("")
    initializedRef.current = false
    void reload()
  }, [projectId, reload])

  // —— 派生数据 ——
  const root = treeData?.tree ?? null
  const currentDir = root ? (findDirNode(root, dirPath) ?? root) : null
  const selectedNode = root && selectedFilePath !== null ? findFileNode(root, selectedFilePath) : null
  const classes = treeData?.classes ?? []
  const allFiles = useMemo(() => (root ? flattenFiles(root) : []), [root])

  const subDirs = currentDir?.children.filter(isDirNode) ?? []
  const files = currentDir?.children.filter((child): child is ResourceFileNode => child.type === "file") ?? []

  const keyword = searchInput.trim().toLowerCase()
  const visibleFiles = files.filter((file) => {
    if (classFilter !== "all" && file.class !== classFilter) return false
    if (scopeFilter === "ingame" && !file.effectiveInGame) return false
    if (scopeFilter === "dev" && file.effectiveInGame) return false
    if (keyword !== "" && !file.name.toLowerCase().includes(keyword)) return false
    return true
  })
  const visibleDirs = keyword === "" ? subDirs : subDirs.filter((node) => node.name.toLowerCase().includes(keyword))

  /** 工具栏重命名/移动/删除的作用对象：优先选中文件，否则当前目录（根目录不可改）。 */
  const opsTarget: { path: string; name: string; isDir: boolean } | null = selectedNode
    ? { path: selectedNode.path, name: selectedNode.name, isDir: false }
    : currentDir && currentDir.path !== ""
      ? { path: currentDir.path, name: currentDir.name, isDir: true }
      : null

  // —— 面包屑段 ——
  const breadcrumb = useMemo(() => {
    const rows: { label: string; path: string }[] = [{ label: "资源根目录", path: "" }]
    if (dirPath !== "") {
      let acc = ""
      for (const segment of dirPath.split("/")) {
        acc = acc === "" ? segment : `${acc}/${segment}`
        rows.push({ label: segment, path: acc })
      }
    }
    return rows
  }, [dirPath])

  // —— 导航 ——
  const changeDir = useCallback((path: string) => {
    dirPathRef.current = path
    setDirPath(path)
    setSelectedFilePath(null)
    setExpanded((current) => (current.has(path) ? current : new Set([...current, path])))
    pathRef.current = path
    optionsRef.current.onPathChange?.(path)
  }, [])

  // 外部 path 变化（挂载恢复 / 浏览器后退前进 / 切档案清空）→ 应用到内部导航。
  // changeDir 会再触发一次 onPathChange，navigate 对等价路由是 no-op，无循环。
  useEffect(() => {
    const external = optionsRef.current.path ?? ""
    if (external !== pathRef.current) changeDir(external)
  }, [changeDir, options?.path])

  function toggleExpanded(path: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  // —— 编辑器 ——
  const openEditor = useCallback(
    (file: ResourceFileNode) => {
      setEditor({ path: file.path, original: "", draft: "", loading: true, saving: false, error: "" })
      void fetch(resourceFileUrl(projectId, file.path, file.sha256))
        .then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return response.text()
        })
        .then((text) => {
          setEditor((current) =>
            current && current.path === file.path ? { ...current, original: text, draft: text, loading: false } : current,
          )
        })
        .catch(() => {
          setEditor((current) =>
            current && current.path === file.path ? { ...current, loading: false, error: "文本加载失败，请重试。" } : current,
          )
        })
    },
    [projectId],
  )

  async function saveEditor() {
    const current = editorRef.current
    if (!current || current.loading || current.saving) return
    setEditor({ ...current, saving: true, error: "" })
    try {
      await saveTextResource(projectId, current.path, current.draft)
      const saved = current.draft
      await reload()
      setEditor((latest) => (latest && latest.path === current.path ? { ...latest, original: saved, saving: false } : latest))
    } catch (error) {
      setEditor((latest) => (latest && latest.path === current.path ? { ...latest, saving: false, error: errorText(error) } : latest))
    }
  }

  function setEditorDraft(draft: string) {
    setEditor((current) => (current ? { ...current, draft } : current))
  }

  // —— 元数据 PATCH（详情面板三个下拉共用）——
  async function patchMeta(file: ResourceFileNode, patch: { class?: string; parentId?: string | null; inGame?: boolean | null }) {
    setMetaBusy(true)
    setMetaError("")
    try {
      await patchResourceMeta(projectId, file.path, patch)
      await reload()
    } catch (error) {
      setMetaError(errorText(error))
    } finally {
      setMetaBusy(false)
    }
  }

  // —— 上传（多选文件，逐个上传到当前目录；结束后回调 clearInput 清空 file input）——
  async function handleUploadFiles(fileList: FileList | null, clearInput: () => void) {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    setUploadError("")
    const failures: string[] = []
    for (const file of Array.from(fileList)) {
      try {
        const bytes = await file.arrayBuffer()
        const mime = file.type || "application/octet-stream"
        await uploadResourceFile(projectId, joinPath(dirPathRef.current, file.name), bytes, mime)
      } catch (error) {
        failures.push(`${file.name}：${errorText(error)}`)
      }
    }
    clearInput()
    setUploading(false)
    if (failures.length > 0) setUploadError(`部分文件上传失败 —— ${failures.join("；")}`)
    await reload()
  }

  // —— 对话框提交（成功后由对话框自行关闭；这里负责 API + 刷新 + 状态归位）——
  async function submitNewFolder(dirPath: string, name: string) {
    await createFolder(projectId, joinPath(dirPath, name))
    await reload()
  }

  async function submitNewText(dirPath: string, name: string) {
    const fileName = name.includes(".") ? name : `${name}.md`
    const path = joinPath(dirPath, fileName)
    await saveTextResource(projectId, path, "")
    await reload()
    setSelectedFilePath(path)
  }

  async function submitRename(path: string, name: string) {
    await renameResource(projectId, path, name)
    await reload()
  }

  async function submitMove(path: string, targetDir: string) {
    await moveResource(projectId, path, targetDir)
    await reload()
  }

  async function submitDelete(path: string) {
    await deleteResource(projectId, path)
    // 删除的是当前目录或选中文件时先归位，再刷新。
    if (dirPathRef.current === path || dirPathRef.current.startsWith(`${path}/`)) {
      const parent = parentPathOf(path)
      dirPathRef.current = parent
      pathRef.current = parent
      optionsRef.current.onPathChange?.(parent)
      setDirPath(parent)
    }
    if (selectedFilePath === path) setSelectedFilePath(null)
    await reload()
  }

  return {
    // 树与加载状态
    loading,
    treeError,
    reload,
    // 导航与选中
    dirPath,
    selectedFilePath,
    setSelectedFilePath,
    expanded,
    changeDir,
    toggleExpanded,
    breadcrumb,
    // 派生数据
    root,
    currentDir,
    selectedNode,
    classes,
    allFiles,
    subDirs,
    files,
    visibleFiles,
    visibleDirs,
    opsTarget,
    // 筛选
    classFilter,
    setClassFilter,
    scopeFilter,
    setScopeFilter,
    searchInput,
    setSearchInput,
    // 对话框
    dialog,
    setDialog,
    submitNewFolder,
    submitNewText,
    submitRename,
    submitMove,
    submitDelete,
    // 编辑器
    editor,
    setEditor,
    openEditor,
    saveEditor,
    setEditorDraft,
    // meta
    metaBusy,
    metaError,
    patchMeta,
    // 上传
    uploading,
    uploadError,
    handleUploadFiles,
  }
}
