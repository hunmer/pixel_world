// useAssets.ts — 素材档案状态 hook：渐进式分页加载、选择、创建、保存、图像上传。
// 列表按 60 条/页从服务端拉取（kind 过滤下推到查询参数），hasMore 时可续拉；
// 选中不在已加载页里的素材（深链/搜索）时按 ID 单独拉取描述符。
// 竞态契约：所有异步响应带序号（seqRef），projectId 切换或后发请求使早先响应作废，
// 旧项目的响应绝不污染当前界面（验收要求「隔离项目状态」）。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { StageSlot } from "../../../shared/stages.mjs"
import { assetsPath, requestJson, AssetApiError, assetBlobUrl, deleteAsset, getAsset, listAssetsPage, profileBlobUrl, putAsset, uploadAssetBlob, uploadNormalMapBlob, uploadProfileBlob as uploadProfileBlobRequest } from "./api"
import {
  defaultDescriptor,
  formatBytes,
  mergeAfterUpload,
  mergeProfileAfterUpload,
  parseProfileSlotId,
  PURE_DESCRIPTOR_KINDS,
  precheckProfileUpload,
  precheckUpload,
  textContentType,
  validateAssetDescriptor,
  validateAssetId,
  type AssetDescriptor,
  type AssetKind,
  type CreatableAssetKind,
} from "./descriptor.mjs"
import { useFeedback } from "./feedback"

export interface NewAssetInput {
  skillType?: string
  id: string
  kind: CreatableAssetKind
  name: string
  image: string
  /** 仅 kind=text：剧本 / 设定文档分类。 */
  category?: "script" | "setting"
}

export interface UploadOutcome {
  ok: boolean
  message: string
}

/** 渐进式列表的页大小：素材清单通常几十条，一页即可覆盖；超大批量按 60 续拉。 */
const ASSET_PAGE_SIZE = 60

function isSameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function useAssets(projectId: string, single?: { assetId: string; onSaved: () => void }) {
  const feedback = useFeedback()
  // 已加载的素材页（null = 首页加载中）；kind 过滤时即过滤后的列表。
  const [assets, setAssets] = useState<AssetDescriptor[] | null>(null)
  const [listError, setListError] = useState("")
  // 服务端返回的过滤后总数与续页信号；total 为 null 表示尚未拿到。
  const [total, setTotal] = useState<number | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  // kind 过滤（下推到服务端查询参数）；切换即从第一页重拉。
  const [kindFilter, setKindFilter] = useState<AssetKind | "all">("all")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [form, setForm] = useState<AssetDescriptor | null>(null)
  const [saved, setSaved] = useState<AssetDescriptor | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)

  // 每次发起新请求递增；响应回来时序号不一致（projectId 已切换或有更新请求）即丢弃。
  const seqRef = useRef(0)
  // 下一页的起始偏移（已加载条数）；loadMore 专用，reload 时复位。
  const nextOffsetRef = useRef(0)
  // loadMore 去重（滚动触发可能与按钮并发）。
  const loadingMoreRef = useRef(false)
  // selectedId 的 ref 镜像：select 的按 ID 异步拉取回来后核对仍是当前选择。
  const selectedIdRef = useRef<string | null>(null)

  const commitSelectedId = useCallback((next: string | null) => {
    selectedIdRef.current = next
    setSelectedId(next)
  }, [])

  const notifyApiError = useCallback(
    (prefix: string, error: unknown) => {
      if (error instanceof AssetApiError) {
        feedback.notify("error", `${prefix}${error.message}`, error.path)
      } else {
        feedback.notify("error", `${prefix}${error instanceof Error ? error.message : String(error)}`)
      }
    },
    [feedback],
  )

  const kindParam = kindFilter === "all" ? undefined : kindFilter

  const reload = useCallback(
    async (options?: { silent?: boolean }) => {
      const mySeq = ++seqRef.current
      if (!options?.silent) setAssets(null)
      setListError("")
      setTotal(null)
      setHasMore(false)
      setLoadingMore(false)
      loadingMoreRef.current = false
      try {
        const page = await listAssetsPage(projectId, { kind: kindParam, limit: ASSET_PAGE_SIZE })
        if (mySeq !== seqRef.current) return
        nextOffsetRef.current = page.assets.length
        setAssets(page.assets)
        setTotal(page.total)
        setHasMore(page.hasMore)
      } catch (error) {
        if (mySeq !== seqRef.current) return
        if (!options?.silent) setAssets([])
        setListError(error instanceof AssetApiError ? error.message : String(error))
      }
    },
    [projectId, kindParam],
  )

  /** 续拉下一页（渐进式加载）：把下一页并入已加载列表并更新 hasMore/total。 */
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return
    loadingMoreRef.current = true
    const mySeq = seqRef.current
    setLoadingMore(true)
    try {
      const page = await listAssetsPage(projectId, {
        kind: kindParam,
        limit: ASSET_PAGE_SIZE,
        offset: nextOffsetRef.current,
      })
      if (mySeq !== seqRef.current) return
      nextOffsetRef.current += page.assets.length
      // 并发保存/新建期间可能已插入同 ID 条目，去重后并入。
      setAssets((current) => {
        if (!current) return page.assets
        const seen = new Set(current.map((asset) => asset.id))
        return [...current, ...page.assets.filter((asset) => !seen.has(asset.id))]
      })
      setTotal(page.total)
      setHasMore(page.hasMore)
    } catch (error) {
      if (mySeq !== seqRef.current) return
      notifyApiError("加载更多素材失败：", error)
    } finally {
      if (mySeq === seqRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }, [projectId, kindParam, hasMore, notifyApiError])

  // projectId 变化：清空全部会话状态（列表由下方 kind/reload effect 重拉）。
  useEffect(() => {
    setAssets(null)
    setListError("")
    setTotal(null)
    setHasMore(false)
    commitSelectedId(null)
    setForm(null)
    setSaved(null)
    setSaving(false)
    setUploading(false)
  }, [projectId, commitSelectedId])

  // 地图内的单素材弹窗只加载目标描述符，无需请求素材列表。
  const singleId = single?.assetId
  useEffect(() => {
    if (singleId) void select(singleId)
    else void reload()
  }, [reload, singleId])

  const dirty = useMemo(() => Boolean(form && saved && !isSameJson(form, saved)), [form, saved])

  function upsertInList(asset: AssetDescriptor) {
    if (kindFilter !== "all" && asset.kind !== kindFilter) return
    setAssets((current) => {
      if (!current) return [asset]
      const index = current.findIndex((candidate) => candidate.id === asset.id)
      if (index < 0) return [...current, asset]
      const next = [...current]
      next[index] = asset
      return next
    })
  }

  /** 删除素材档案（仅 library 条目）；当前选中被删时清空选择与编辑表单。 */
  async function removeAsset(assetId: string): Promise<boolean> {
    const mySeq = seqRef.current
    try {
      const key = projectId + "/" + assetId
      const pending = writes.current.get(key)
      if (pending) {
        window.clearTimeout(pending.timer)
        writes.current.delete(key)
        await pending.tail
      }
      await deleteAsset(projectId, assetId)
      if (mySeq !== seqRef.current) return false
      setAssets((current) => (current ? current.filter((candidate) => candidate.id !== assetId) : current))
      setTotal((current) => (current === null ? null : Math.max(0, current - 1)))
      if (selectedIdRef.current === assetId) {
        commitSelectedId(null)
        setForm(null)
        setSaved(null)
      }
      return true
    } catch (error) {
      if (mySeq !== seqRef.current) return false
      notifyApiError("删除失败：", error)
      return false
    }
  }

  async function select(assetId: string | null) {
    commitSelectedId(assetId)
    if (assetId === null) {
      setForm(null)
      setSaved(null)
      return
    }
    const local = writes.current.get(projectId + "/" + assetId)?.draft ?? assets?.find((candidate) => candidate.id === assetId) ?? null
    if (local) {
      setForm(structuredClone(local))
      setSaved(structuredClone(local))
      return
    }
    // 不在已加载页内（渐进式未拉到 / 不在当前 kind 过滤范围）：按 ID 单独拉取。
    setForm(null)
    setSaved(null)
    try {
      const asset = await getAsset(projectId, assetId)
      if (selectedIdRef.current !== assetId) return
      setForm(structuredClone(asset))
      setSaved(structuredClone(asset))
    } catch (error) {
      if (selectedIdRef.current !== assetId) return
      if (singleId) setListError("无法加载建筑素材，请关闭后重试。")
      notifyApiError("加载素材失败：", error)
    }
  }

  function patchForm(patch: Partial<AssetDescriptor>) {
    setForm((current) => (current ? { ...current, ...patch } : current))
  }

  // Keep the debounce and write queue above the keyed editor. Switching assets
  // must neither cancel a pending edit nor apply its response to another form.
  const writes = useRef(new Map<string, {timer?: number; tail: Promise<void>; draft?: AssetDescriptor}>())
  const [writeState, setWriteState] = useState<Record<string, string>>({})
  function editWeapon(patch: Partial<AssetDescriptor>) {
    if (form?.kind !== "weapon") return
    const id = form.id
    const key = projectId + "/" + id
    const job = writes.current.get(key) ?? {tail: Promise.resolve()}
    writes.current.set(key, job)
    const next = {...(job.draft ?? form), ...patch}
    job.draft = next
    setForm(next)
    upsertInList(next)
    window.clearTimeout(job.timer)
    const status = (message: string) => setWriteState(old => ({...old, [key]:message}))
    const error = validateAssetDescriptor(next)
    if (error) { status(error.error); return }
    status("保存中…")
    job.timer = window.setTimeout(() => {
      job.tail = job.tail.then(async () => {
        if (job.draft !== next) return
        try {
          const {asset} = await putAsset(projectId, id, next)
          if (job.draft !== next) return
          writes.current.delete(key)
          if (selectedIdRef.current === id && currentProject.current === projectId) {
            setSaved(asset)
          }
          status("已保存")
        } catch (e) {
          if (job.draft === next) status("保存失败 · 点击重试")
        }
      })
    }, 300)
  }
  const currentProject = useRef(projectId)
  currentProject.current = projectId

  function clearNormalMap() {
    setForm((current) => {
      if (!current) return current
      const next = { ...current }
      delete next.normal_map
      return next
    })
  }

  function patchRender(patch: Record<string, unknown>) {
    setForm((current) => (current ? { ...current, render: { ...(current.render ?? {}), ...patch } } : current))
  }

  function patchAnimation(patch: Record<string, unknown>) {
    setForm((current) => {
      if (!current) return current
      const animation = current.animation ?? { frame_width: 1, frame_height: 1 }
      return { ...current, animation: { ...animation, ...patch } }
    })
  }

  /** 重置：放弃未保存的修改，把表单恢复到最近一次保存的版本。 */
  function resetForm() {
    if (!saved) return
    setForm(structuredClone(saved))
  }

  async function createAsset(input: NewAssetInput): Promise<boolean> {
    const idError = validateAssetId(input.id)
    if (idError) {
      feedback.notify("error", idError, "id")
      return false
    }
    // 渐进式列表可能未包含已存在的同 ID 素材：先探测服务端（404 = 不存在，可创建）。
    try {
      await getAsset(projectId, input.id)
      feedback.notify("error", `素材 ID "${input.id}" 已存在于当前档案。`, "id")
      return false
    } catch (error) {
      if (error instanceof AssetApiError && error.status === 404) {
        // 不存在：继续创建。
      } else if (error instanceof AssetApiError && error.status === 0) {
        // 网络不可达：直接放行到 PUT，由其给出明确错误。
      } else if (!(error instanceof AssetApiError)) {
        throw error
      } else {
        notifyApiError("检查素材 ID 失败：", error)
        return false
      }
    }
    // 文本 / 特效 / 技能无来源图：image 留空时省略字段（纯描述符不带 image）。
    const imageOptional = input.kind === "text" || PURE_DESCRIPTOR_KINDS.includes(input.kind)
    const descriptor = defaultDescriptor(imageOptional ? { ...input, image: input.image === "" ? undefined : input.image } : input)
    const error = validateAssetDescriptor(descriptor)
    if (error) {
      feedback.notify("error", error.error, error.path)
      return false
    }
    const mySeq = seqRef.current
    setSaving(true)
    try {
      const result = await putAsset(projectId, input.id, descriptor)
      if (mySeq !== seqRef.current) return false
      if (kindFilter === "all" || result.asset.kind === kindFilter) {
        upsertInList(result.asset)
        setTotal((current) => current === null ? null : current + 1)
      }
      setSaved(structuredClone(result.asset))
      setForm(structuredClone(result.asset))
      commitSelectedId(result.asset.id)
      feedback.notify(
        "success",
        `已创建素材 "${result.asset.name}"，${
          input.kind === "text"
            ? "接下来请上传文本。"
            : input.kind === "effect"
              ? "接下来请导入 PixelFX 动画 JSON。"
              : input.kind === "skill"
                ? input.skillType ? "请在「战斗」页设置数值和所属职业。" : "接下来可在「特效」页选择绑定的特效。"
                : input.kind === "stage" ? "接下来可调整背景、站位和相机。" : "接下来请上传图像。"
        }`,
      )
      return true
    } catch (error) {
      if (mySeq !== seqRef.current) return false
      notifyApiError("创建失败：", error)
      return false
    } finally {
      if (mySeq === seqRef.current) setSaving(false)
    }
  }

  async function save(): Promise<boolean> {
    if (!form) return false
    const error = validateAssetDescriptor(form)
    if (error) {
      feedback.notify("error", `保存失败：${error.error}`, error.path)
      return false
    }
    const mySeq = seqRef.current
    setSaving(true)
    try {
      const result = await putAsset(projectId, form.id, form)
      if (mySeq !== seqRef.current) return false
      upsertInList(result.asset)
      setSaved(structuredClone(result.asset))
      // 采用服务端归一化结果（如 building 补 direction_mode），保留为查看基线。
      setForm(structuredClone(result.asset))
      single?.onSaved()
      feedback.notify("success", "素材已保存。")
      return true
    } catch (error) {
      if (mySeq !== seqRef.current) return false
      notifyApiError("保存失败：", error)
      return false
    } finally {
      if (mySeq === seqRef.current) setSaving(false)
    }
  }

  // 浏览器解码图片尺寸（预检用；失败返回 null）。
  async function decodeImageSize(file: File): Promise<{ width: number; height: number } | null> {
    const url = URL.createObjectURL(file)
    try {
      const image = new Image()
      const loaded = new Promise<boolean>((resolve) => {
        image.onload = () => resolve(true)
        image.onerror = () => resolve(false)
      })
      image.src = url
      if (!(await loaded)) return null
      return { width: image.naturalWidth, height: image.naturalHeight }
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", buffer)
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  }

  /** 上传/替换图像字节：替换保持素材 ID 不变（blob 按 sha256 内容寻址）。文本素材走同一路由上传文本字节。 */
  async function uploadImage(file: File, previousSha256?: string): Promise<boolean> {
    if (form && PURE_DESCRIPTOR_KINDS.includes(form.kind)) return false
    if (!form || form.kind === "bgm" || selectedIdRef.current !== form.id) return false
    const isText = form.kind === "text"
    const mySeq = seqRef.current
    const isCurrentAsset = () => mySeq === seqRef.current && selectedIdRef.current === form.id
    setUploading(true)
    try {
      const size = isText ? null : await decodeImageSize(file)
      if (!isCurrentAsset()) return false
      const precheck = precheckUpload({
        file,
        width: size?.width ?? -1,
        height: size?.height ?? -1,
        descriptor: form,
      })
      if (precheck) {
        feedback.notify("error", `${isText ? "文本" : "图像"}上传失败：${precheck.error}`, precheck.path)
        return false
      }
      const bytes = await file.arrayBuffer()
      const sha256 = await sha256Hex(bytes)
      if (!isCurrentAsset()) return false
      const result = await uploadAssetBlob(projectId, form.id, bytes, {
        // .md 文件浏览器常报空 MIME：按扩展名兜底成文本 Content-Type。
        contentType: isText ? (textContentType(file) ?? file.type) : file.type,
        sha256,
        previousSha256,
      })
      if (mySeq !== seqRef.current) return false
      upsertInList(result.asset)
      if (!isCurrentAsset()) return true
      single?.onSaved()
      // 服务端已保存图像字段；表单其余未保存编辑保留，dirty 继续由 save 提交。
      setForm((current) => current?.id === form.id ? mergeAfterUpload(current, result.asset) : current)
      setSaved(structuredClone(result.asset))
      feedback.notify(
        "success",
        isText
          ? `文本已上传（${formatBytes(result.asset.bytes ?? 0)}）。`
          : `图像已上传（${result.format.toUpperCase()} ${result.asset.width} × ${result.asset.height}）。`,
      )
      return true
    } catch (error) {
      if (!isCurrentAsset()) return false
      notifyApiError(isText ? "文本上传失败：" : "图像上传失败：", error)
      return false
    } finally {
      if (mySeq === seqRef.current) setUploading(false)
    }
  }

  async function uploadStageTexture(slot: StageSlot, file: File) {
    if (!form?.stage || saving || uploading) return
    const mySeq = seqRef.current
    const id = form.id
    const isCurrentAsset = () => mySeq === seqRef.current && selectedIdRef.current === id
    setUploading(true)
    try {
      if (file.size > 32 * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        throw new Error("请选择不超过 32 MiB 的 PNG、JPEG 或 WebP。")
      }
      const size = await decodeImageSize(file)
      if (!size || Math.max(size.width, size.height) > 8192) throw new Error("图片无法读取或单边超过 8192 像素。")
      if (!isCurrentAsset()) return
      const { asset } = await requestJson<{ asset: AssetDescriptor }>(`${assetsPath(projectId, id)}/stage/${slot}`, {
        method: "POST", body: file,
        headers: { "Content-Type": file.type, "X-Asset-Previous-SHA256": saved?.stage?.textures?.[slot] ?? "" },
      })
      if (mySeq !== seqRef.current) return
      upsertInList(asset)
      if (!isCurrentAsset()) return
      const sha = asset.stage?.textures?.[slot]
      setForm(current => current?.id === id && current.stage ? {
        ...current, stage: { ...current.stage, textures: { ...current.stage.textures, [slot]: sha } },
      } : current)
      setSaved(asset)
      feedback.notify("success", "纹理已上传，其他表单修改仍需保存。")
      return true
    } catch (error) {
      if (isCurrentAsset()) notifyApiError("纹理上传失败：", error)
    } finally {
      if (mySeq === seqRef.current) setUploading(false)
    }
  }

  /** 上传与素材主图逐像素对齐的法线 PNG。 */
  async function uploadNormalMap(file: File): Promise<boolean> {
    if (!form || !["character", "building"].includes(form.kind) || selectedIdRef.current !== form.id) return false
    const mySeq = seqRef.current
    const isCurrentAsset = () => mySeq === seqRef.current && selectedIdRef.current === form.id
    setUploading(true)
    try {
      if (file.type !== "image/png" && !file.name.toLowerCase().endsWith(".png")) {
        feedback.notify("error", "法线贴图必须是 PNG。", "normal_map")
        return false
      }
      if (file.size < 1 || file.size > 32 * 1024 * 1024) {
        feedback.notify("error", "法线贴图必须小于等于 32 MiB。", "normal_map.bytes")
        return false
      }
      const size = await decodeImageSize(file)
      if (!isCurrentAsset()) return false
      if (!size || size.width !== form.width || size.height !== form.height) {
        feedback.notify("error", `法线贴图尺寸必须与精灵图一致（${form.width} × ${form.height}）。`, "normal_map.width")
        return false
      }
      const bytes = await file.arrayBuffer()
      const sha256 = await sha256Hex(bytes)
      if (!isCurrentAsset()) return false
      const result = await uploadNormalMapBlob(projectId, form.id, bytes, {
        contentType: "image/png",
        sha256,
        previousSha256: form.normal_map?.sha256,
      })
      const uploadedNormalMap = result.asset.normal_map
      if (!uploadedNormalMap) throw new Error("服务端未返回法线贴图描述符。")
      if (mySeq !== seqRef.current) return false
      upsertInList(result.asset)
      if (!isCurrentAsset()) return true
      setForm((current) => current?.id === form.id ? { ...current, normal_map: uploadedNormalMap } : current)
      setSaved(structuredClone(result.asset))
      feedback.notify("success", `法线贴图已上传（PNG ${uploadedNormalMap.width} × ${uploadedNormalMap.height}）。`)
      return true
    } catch (error) {
      if (!isCurrentAsset()) return false
      notifyApiError("法线贴图上传失败：", error)
      return false
    } finally {
      if (mySeq === seqRef.current) setUploading(false)
    }
  }

  /** 上传/替换角色档案子资源字节（头像 / 表情 / 语音）；slot 见 profileSlotId()。 */
  async function uploadProfileAssetBlob(slot: string, file: File): Promise<boolean> {
    if (!form) return false
    const parsed = parseProfileSlotId(slot)
    if (!parsed) {
      feedback.notify("error", `非法档案槽位 ${slot}`, "slot")
      return false
    }
    const mySeq = seqRef.current
    setUploading(true)
    try {
      const audio = parsed.slotKind === "voice"
      const size = audio ? null : await decodeImageSize(file)
      const precheck = precheckProfileUpload({
        file,
        width: size?.width ?? -1,
        height: size?.height ?? -1,
        audio,
      })
      if (precheck) {
        feedback.notify("error", `档案上传失败：${precheck.error}`, precheck.path)
        return false
      }
      const bytes = await file.arrayBuffer()
      const sha256 = await sha256Hex(bytes)
      const result = await uploadProfileBlobRequest(projectId, form.id, slot, bytes, {
        contentType: file.type,
        sha256,
      })
      if (mySeq !== seqRef.current) return false
      // 服务端已把字节字段写进描述符对应条目；表单其余未保存编辑（label、其他键）保留。
      const merged = mergeProfileAfterUpload(form, result.asset, parsed.slotKind, parsed.key)
      setForm(merged)
      setSaved(structuredClone(result.asset))
      upsertInList(result.asset)
      feedback.notify("success", `档案已上传（${result.format.toUpperCase()}）。`)
      return true
    } catch (error) {
      if (mySeq !== seqRef.current) return false
      notifyApiError("档案上传失败：", error)
      return false
    } finally {
      if (mySeq === seqRef.current) setUploading(false)
    }
  }

  const blobUrl = useMemo(
    () => (form ? assetBlobUrl(projectId, form.id, typeof form.sha256 === "string" ? form.sha256 : undefined) : ""),
    [projectId, form],
  )

  /** 档案子资源预览地址（配合 useAssetImage 做鉴权取图/取音频）。 */
  const profileUrl = useMemo(
    () => (slot: string, sha256?: string) => (form ? profileBlobUrl(projectId, form.id, slot, sha256) : ""),
    [projectId, form],
  )

  return {
    // 库状态（渐进式分页）
    projectId,
    assets,
    /** 当前 kind 过滤；设置后从第一页重拉（服务端过滤）。 */
    kindFilter,
    setKindFilter,
    /** kind 过滤后的总条数（null = 尚未返回）。 */
    total,
    hasMore,
    loadingMore,
    loadMore,
    listError,
    reload,
    // 选择与编辑
    selectedId,
    select,
    form,
    saved,
    dirty,
    patchForm,
    editWeapon,
    weaponStatus: writeState[projectId + "/" + form?.id] ?? "",
    patchRender,
    patchAnimation,
    clearNormalMap,
    resetForm,
    // 操作
    createAsset,
    save,
    removeAsset,
    uploadImage,
    uploadNormalMap,
    uploadStageTexture,
    uploadProfileBlob: uploadProfileAssetBlob,
    saving,
    uploading,
    blobUrl,
    profileUrl,
  }
}

export type AssetsController = ReturnType<typeof useAssets>
