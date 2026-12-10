// useResourceManager.ts — 资源管理器全部状态与操作：目录懒加载（GET tree?dir= 单层
// 列表；展开集合 ∪ 当前目录驱动增量拉取，seq 防乱序）、导航与选中（只存路径，节点从
// 增量树派生）、筛选、上传、文本编辑器、meta PATCH、对话框提交（新建/重命名/移动/删除）。
// 渲染层只消费本 hook 的返回值。全量树（父资源下拉 / 移动目标）由调用方按需另拉。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  createFolder,
  deleteResource,
  fetchResourceDirListing,
  moveResource,
  patchResourceMeta,
  renameResource,
  resourceFileUrl,
  saveTextResource,
  scanResourceMedia,
  searchResources,
  uploadResourceFile,
  type ResourceDirListing,
  type ResourceDirNode,
  type ResourceFileNode,
  type ResourceNode,
  type ResourceSearchEntry,
} from "../resourceApi.mjs"
import type { DialogState, EditorState } from "./types"
import {
  errorText,
  findDirNode,
  findFileNode,
  isDirNode,
  joinPath,
  parentPathOf,
  probeMediaMeta,
} from "./utils"

type LoadResult = "ok" | "missing" | "error"

/** 文件夹上传时跳过的系统噪声文件（资源管理器元数据，绝非有意上传的素材）。 */
const OS_NOISE_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"])

export interface ResourceManagerOptions {
  /** URL 深链目录（外部 → 内部：挂载恢复 / 浏览器后退前进时应用）。 */
  path?: string
  /** 目录切换回调（内部 → 外部：写回 URL path 参数）。 */
  onPathChange?: (path: string) => void
}

export function useResourceManager(projectId: string, options?: ResourceManagerOptions) {
  // —— 目录数据（增量：path → 单层 listing；"" 为根）——
  const [listings, setListings] = useState<Record<string, ResourceDirListing>>({})
  const [loading, setLoading] = useState(true)
  const [treeError, setTreeError] = useState("")
  /** 数据版本：每次成功 reload 递增，供调用方判断全量缓存是否需要刷新。 */
  const [dataVersion, setDataVersion] = useState(0)

  // —— 导航与选中（只存路径；节点每次渲染从增量树里派生，刷新后自然保持或丢弃）——
  const [dirPath, setDirPath] = useState("")
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())

  // —— 筛选（class/scope 前端过滤；搜索走服务端 query）——
  const [classFilter, setClassFilter] = useState("all")
  const [scopeFilter, setScopeFilter] = useState<"all" | "ingame" | "dev">("all")
  const [searchInput, setSearchInput] = useState("")
  /** 防抖后的提交搜索词（空串 = 未搜索）；null 结果表示请求未返回。 */
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<ResourceSearchEntry[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState("")

  // —— 对话框 / 编辑器 / 操作反馈 ——
  const [dialog, setDialog] = useState<DialogState>(null)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [metaBusy, setMetaBusy] = useState(false)
  const [metaError, setMetaError] = useState("")
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState("")

  const dirPathRef = useRef("")
  // selectedFilePath 的 ref 镜像：retireDir 清选中时读最新值，避免把
  // selectedFilePath 放进 useCallback 依赖——那会让 retireDir → reload →
  // projectId 复位 effect 的引用链随每次点击选中而重建，复位 effect 被误触发，
  // 表现为「点击任何素材都退回根目录」（URL path 参数不变、UI 停在根）。
  const selectedFilePathRef = useRef<string | null>(null)
  const editorRef = useRef<EditorState | null>(null)
  const initializedRef = useRef(false)
  const seqRef = useRef(0)
  // listings 的 ref 镜像：loadDir/reload 的异步回调里读写最新集合，避开闭包旧值。
  const listingsRef = useRef<Record<string, ResourceDirListing>>({})
  const inFlightRef = useRef<Set<string>>(new Set())
  const projectIdRef = useRef(projectId)
  // URL 深链同步：pathRef 记录最近一次同步给外部的目录；optionsRef 让
  // 回调版逻辑（useCallback）不依赖 options 引用变化。
  const pathRef = useRef(options?.path ?? "")
  const optionsRef = useRef<ResourceManagerOptions>(options ?? {})
  optionsRef.current = options ?? {}

  /** ref 与 state 同步写入一个目录的 listing。 */
  function putListing(path: string, listing: ResourceDirListing) {
    const next = { ...listingsRef.current, [path]: listing }
    listingsRef.current = next
    setListings(next)
  }

  /** 丢弃一个目录及其子目录的 listing（路径前缀失效：改名/移动/删除/404）。 */
  function dropListings(prefix: string) {
    const next: Record<string, ResourceDirListing> = {}
    for (const [key, value] of Object.entries(listingsRef.current)) {
      if (key === prefix || key.startsWith(`${prefix}/`)) continue
      next[key] = value
    }
    listingsRef.current = next
    setListings(next)
  }

  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  useEffect(() => {
    selectedFilePathRef.current = selectedFilePath
  }, [selectedFilePath])

  // —— 搜索：输入防抖 300ms 提交（清空立即提交），提交词非空才请求；seq/竞态双防护 ———
  const searchSeqRef = useRef(0)
  useEffect(() => {
    if (searchInput.trim() === "") {
      setSearchQuery("")
      return
    }
    const timer = window.setTimeout(() => setSearchQuery(searchInput.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])
  useEffect(() => {
    if (searchQuery === "") {
      searchSeqRef.current += 1
      setSearchResults(null)
      setSearching(false)
      setSearchError("")
      return
    }
    let cancelled = false
    searchSeqRef.current += 1
    const seq = searchSeqRef.current
    setSearching(true)
    setSearchError("")
    searchResources(projectId, searchQuery)
      .then((data) => {
        if (cancelled || seq !== searchSeqRef.current || projectIdRef.current !== projectId) return
        setSearchResults(data.results)
      })
      .catch((error: unknown) => {
        if (cancelled || seq !== searchSeqRef.current || projectIdRef.current !== projectId) return
        setSearchResults([])
        setSearchError(errorText(error))
      })
      .finally(() => {
        if (cancelled || seq !== searchSeqRef.current) return
        setSearching(false)
      })
    return () => {
      cancelled = true
    }
  }, [searchQuery, projectId])

  /** 拉单个目录的单层列表；missing = 目录不存在（404），error = 网络/服务异常。 */
  const loadDir = useCallback(
    async (path: string, force = false): Promise<LoadResult> => {
      if (!force && path in listingsRef.current) return "ok"
      if (inFlightRef.current.has(path)) return "ok"
      inFlightRef.current.add(path)
      try {
        const listing = await fetchResourceDirListing(projectId, path)
        // projectId 会话已切换：丢弃过期数据（复位 effect 已清空 listingsRef）。
        if (projectIdRef.current !== projectId) return "ok"
        if (listing === null) return "missing"
        putListing(path, listing)
        return "ok"
      } catch {
        return "error"
      } finally {
        inFlightRef.current.delete(path)
      }
    },
    [projectId],
  )

  /** 目录缺失时的归位：丢弃旧 listing、收起展开；若殃及当前目录则回退最近的已加载祖先并同步 URL。 */
  const retireDir = useCallback((path: string) => {
    dropListings(path)
    setExpanded((current) => {
      const next = new Set(current)
      next.delete(path)
      return next
    })
    if (dirPathRef.current === path || dirPathRef.current.startsWith(`${path}/`)) {
      let parent = parentPathOf(path)
      while (parent !== "" && !(parent in listingsRef.current)) parent = parentPathOf(parent)
      dirPathRef.current = parent
      setDirPath(parent)
      pathRef.current = parent
      optionsRef.current.onPathChange?.(parent)
    }
    if (
      selectedFilePathRef.current === path ||
      (selectedFilePathRef.current !== null && selectedFilePathRef.current.startsWith(`${path}/`))
    ) {
      setSelectedFilePath(null)
    }
  }, [])

  /** 刷新已加载目录（首载只拉根层）；修剪消失目录、回退失效目录、关闭目标已消失的编辑器。 */
  const reload = useCallback(async () => {
    const mySeq = ++seqRef.current
    setLoading(true)
    setTreeError("")
    try {
      const targets = initializedRef.current ? Object.keys(listingsRef.current) : [""]
      const results = await Promise.all(
        targets.map(async (path) => ({ path, result: await loadDir(path, true) })),
      )
      if (mySeq !== seqRef.current) return
      for (const item of results) {
        if (item.result === "missing") retireDir(item.path)
      }
      if (results.some((item) => item.result === "error")) {
        setTreeError("部分目录刷新失败，请重试。")
      }
      // 首次加载：展开根 + 根下的 official 目录（官方资源一眼可见）。
      if (!initializedRef.current) {
        const rootListing = listingsRef.current[""]
        setExpanded((current) => {
          const next = new Set(current)
          next.add("")
          for (const dir of rootListing?.dirs ?? []) {
            if (dir.official) next.add(dir.path)
          }
          return next
        })
      }
      initializedRef.current = true
      setDataVersion((current) => current + 1)
      // 编辑器目标已消失（其所在目录 listing 已刷新）→ 关闭。
      if (editorRef.current) {
        const listing = listingsRef.current[parentPathOf(editorRef.current.path)]
        if (!listing || !listing.files.some((file) => file.path === editorRef.current!.path)) {
          setEditor(null)
        }
      }
    } finally {
      if (mySeq === seqRef.current) setLoading(false)
    }
  }, [loadDir, retireDir])

  // projectId 变化：复位导航与筛选（编辑器一并关闭），重新拉根层。
  useEffect(() => {
    projectIdRef.current = projectId
    dirPathRef.current = ""
    pathRef.current = ""
    selectedFilePathRef.current = null
    listingsRef.current = {}
    inFlightRef.current.clear()
    setListings({})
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

  // 懒加载核心：展开集合 ∪ 当前目录里未加载的目录 → 逐个增量拉取。
  useEffect(() => {
    const wanted = new Set<string>([...expanded, dirPath])
    const pending = [...wanted].filter(
      (path) => !(path in listingsRef.current) && !inFlightRef.current.has(path),
    )
    if (pending.length === 0) return
    let cancelled = false
    void (async () => {
      for (const path of pending) {
        const result = await loadDir(path)
        if (cancelled) return
        if (result === "missing") retireDir(path)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [expanded, dirPath, loadDir, retireDir])

  // —— 派生：增量树（已加载目录拼成；未加载目录 children 为空，展开箭头仍可点）——
  const root = useMemo<ResourceDirNode | null>(() => {
    if (!listings[""]) return null
    const buildDirNode = (entry: { name: string; path: string; official: boolean }): ResourceDirNode => {
      const listing = listings[entry.path]
      const children: ResourceNode[] = []
      if (listing) {
        // 服务端 dirs/files 已分别按名称排序，dir 在前 file 在后，合并即有序。
        for (const dir of listing.dirs) children.push(buildDirNode(dir))
        for (const file of listing.files) children.push(file)
      }
      return { name: entry.name, path: entry.path, type: "dir", official: entry.official, children }
    }
    return buildDirNode({ name: "", path: "", official: false })
  }, [listings])

  const dirLoaded = dirPath in listings
  const currentDir = root && dirLoaded ? (findDirNode(root, dirPath) ?? root) : null
  const classes = listings[""]?.classes ?? []
  /** 搜索结果态：提交词非空且结果已返回（含空结果）——内容区改显搜索结果。 */
  const searchActive = searchQuery !== "" && searchResults !== null
  const searchFiles = useMemo(
    () => (searchResults ?? []).filter((entry): entry is ResourceFileNode => entry.type === "file"),
    [searchResults],
  )
  const searchDirs = useMemo(
    () => (searchResults ?? []).filter((entry): entry is Extract<ResourceSearchEntry, { type: "dir" }> => entry.type === "dir"),
    [searchResults],
  )
  /** 选中文件优先从增量树取；搜索结果里的文件可能在未加载目录，从结果兜底。 */
  const selectedNode =
    (root && selectedFilePath !== null ? findFileNode(root, selectedFilePath) : null) ??
    (searchActive && selectedFilePath !== null
      ? (searchFiles.find((file) => file.path === selectedFilePath) ?? null)
      : null)
  /** 当前目录还没拉到（深链直入未展开目录）：内容区显示加载态而非空目录；搜索态不适用。 */
  const dirLoading = !searchActive && !dirLoaded && !treeError

  const subDirs = searchActive
    ? searchDirs
    : (currentDir?.children.filter(isDirNode) ?? [])
  const files = searchActive
    ? searchFiles
    : (currentDir?.children.filter((child): child is ResourceFileNode => child.type === "file") ?? [])

  /** class/scope 仍在前端过滤（对当前目录或搜索结果生效）；关键词匹配已由服务端完成。 */
  const visibleFiles = files.filter((file) => {
    if (classFilter !== "all" && file.class !== classFilter) return false
    if (scopeFilter === "ingame" && !file.effectiveInGame) return false
    if (scopeFilter === "dev" && file.effectiveInGame) return false
    return true
  })
  const visibleDirs = subDirs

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
    // 目录导航一律退出搜索态（含点击搜索结果目录卡跳转）。
    setSearchInput("")
    setSearchQuery("")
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

  // —— 元数据 PATCH（详情面板三个下拉 + 描述文本域共用）——
  async function patchMeta(
    file: ResourceFileNode,
    patch: { class?: string; parentId?: string | null; inGame?: boolean | null; description?: string | null },
  ) {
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
        // 音视频：先用浏览器解码器采集时长/宽高（失败不阻塞），随上传传给服务端落盘。
        const meta = await probeMediaMeta(file)
        await uploadResourceFile(projectId, joinPath(dirPathRef.current, file.name), bytes, mime, meta)
      } catch (error) {
        failures.push(`${file.name}：${errorText(error)}`)
      }
    }
    clearInput()
    setUploading(false)
    if (failures.length > 0) setUploadError(`部分文件上传失败 —— ${failures.join("；")}`)
    await reload()
  }

  // —— 上传文件夹（webkitdirectory 选目录：按 webkitRelativePath 保留相对层级，
  // 含所选顶层夹名，逐个上传到当前目录；服务端 atomicWriteFile 自动创建缺失的
  // 父目录并登记索引，目录树刷新后即出现，无需先逐层 createFolder。浏览器限制：
  // 空目录不会出现在 FileList 里，无法上传。结束后回调 clearInput 清空 input）——
  async function handleUploadFolder(fileList: FileList | null, clearInput: () => void) {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    setUploadError("")
    const failures: string[] = []
    for (const file of Array.from(fileList)) {
      if (OS_NOISE_FILES.has(file.name)) continue
      // webkitRelativePath 形如 "myFolder/sub/a.png"（正斜杠、真实文件名）；个别
      // 浏览器或拖拽场景下为空串，退化为按文件名平铺上传。
      const relPath = file.webkitRelativePath || file.name
      try {
        const bytes = await file.arrayBuffer()
        const mime = file.type || "application/octet-stream"
        const meta = await probeMediaMeta(file)
        await uploadResourceFile(projectId, joinPath(dirPathRef.current, relPath), bytes, mime, meta)
      } catch (error) {
        failures.push(`${relPath}：${errorText(error)}`)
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
    // 目录改名：旧路径前缀的 listing 失效（文件路径从不在已加载集合里，不误伤）。
    if (path in listingsRef.current) dropListings(path)
    await reload()
  }

  async function submitMove(path: string, targetDir: string) {
    await moveResource(projectId, path, targetDir)
    if (path in listingsRef.current) dropListings(path)
    await reload()
  }

  async function submitDelete(path: string) {
    await deleteResource(projectId, path)
    if (path in listingsRef.current) dropListings(path)
    // 删除的是当前目录或选中文件时先归位，再刷新。
    if (dirPathRef.current === path || dirPathRef.current.startsWith(`${path}/`)) {
      const parent = parentPathOf(path)
      dirPathRef.current = parent
      pathRef.current = parent
      optionsRef.current.onPathChange?.(parent)
      setDirPath(parent)
    }
    if (selectedFilePath === path || (selectedFilePath !== null && selectedFilePath.startsWith(`${path}/`))) {
      setSelectedFilePath(null)
    }
    await reload()
  }

  // —— 媒体元数据重扫：图片服务端字节探测，音视频服务端 ffprobe 解析（后端完成）——
  // 只更新单文件节点：把返回 entry 局部替换进所在目录的 listing，dataVersion 推进
  // 让父资源下拉的全量缓存失效。
  async function scanMedia(path: string) {
    const { entry } = await scanResourceMedia(projectId, path)
    const dir = parentPathOf(path)
    const listing = listingsRef.current[dir]
    if (listing) {
      putListing(dir, {
        ...listing,
        files: listing.files.map((file) => (file.path === path ? entry : file)),
      })
    }
    setDataVersion((version) => version + 1)
  }

  return {
    // 树与加载状态
    loading,
    dirLoading,
    treeError,
    dataVersion,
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
    searchQuery,
    searchActive,
    searching,
    searchError,
    // 对话框
    dialog,
    setDialog,
    submitNewFolder,
    submitNewText,
    submitRename,
    submitMove,
    submitDelete,
    // 媒体元数据重扫
    scanMedia,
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
    handleUploadFolder,
  }
}

/** useResourceManager 返回的操作面：渲染层子组件（目录树栏/工具栏/内容网格/
 *  详情栏/对话框组）按需取字段，状态与提交动作统一从这里走。 */
export type ResourceManagerApi = ReturnType<typeof useResourceManager>
