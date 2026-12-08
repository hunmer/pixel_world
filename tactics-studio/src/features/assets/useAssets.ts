// useAssets.ts — 素材档案状态 hook：库加载、选择、创建、保存、图像上传。
// 竞态契约：所有异步响应带序号（seqRef），projectId 切换或后发请求使早先响应作废，
// 旧项目的响应绝不污染当前界面（验收要求「隔离项目状态」）。
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AssetApiError, assetBlobUrl, listAssets, profileBlobUrl, putAsset, uploadAssetBlob, uploadProfileBlob as uploadProfileBlobRequest } from "./api"
import {
  defaultDescriptor,
  mergeAfterUpload,
  mergeProfileAfterUpload,
  parseProfileSlotId,
  precheckProfileUpload,
  precheckUpload,
  validateAssetDescriptor,
  validateAssetId,
  type AssetDescriptor,
  type AssetKind,
} from "./descriptor.mjs"
import { useFeedback } from "./feedback"

export interface NewAssetInput {
  id: string
  kind: AssetKind
  name: string
  image: string
}

export interface UploadOutcome {
  ok: boolean
  message: string
}

function isSameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function useAssets(projectId: string) {
  const feedback = useFeedback()
  const [assets, setAssets] = useState<AssetDescriptor[] | null>(null)
  const [listError, setListError] = useState("")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [form, setForm] = useState<AssetDescriptor | null>(null)
  const [saved, setSaved] = useState<AssetDescriptor | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)

  // 每次发起新请求递增；响应回来时序号不一致（projectId 已切换或有更新请求）即丢弃。
  const seqRef = useRef(0)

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

  const reload = useCallback(
    async (options?: { silent?: boolean }) => {
      const mySeq = ++seqRef.current
      if (!options?.silent) setAssets(null)
      setListError("")
      try {
        const library = await listAssets(projectId)
        if (mySeq !== seqRef.current) return
        setAssets(library.assets)
      } catch (error) {
        if (mySeq !== seqRef.current) return
        if (!options?.silent) setAssets([])
        setListError(error instanceof AssetApiError ? error.message : String(error))
      }
    },
    [projectId],
  )

  // projectId 变化：清空全部会话状态后重新加载（重挂载之外的兜底隔离）。
  useEffect(() => {
    setAssets(null)
    setListError("")
    setSelectedId(null)
    setForm(null)
    setSaved(null)
    setSaving(false)
    setUploading(false)
    void reload()
    // reload 依赖 projectId，随其变化重新执行。
  }, [reload])

  const dirty = useMemo(() => Boolean(form && saved && !isSameJson(form, saved)), [form, saved])

  function upsertInList(asset: AssetDescriptor) {
    setAssets((current) => {
      if (!current) return [asset]
      const index = current.findIndex((candidate) => candidate.id === asset.id)
      if (index < 0) return [...current, asset]
      const next = [...current]
      next[index] = asset
      return next
    })
  }

  function select(assetId: string | null) {
    setSelectedId(assetId)
    if (assetId === null) {
      setForm(null)
      setSaved(null)
      return
    }
    const asset = assets?.find((candidate) => candidate.id === assetId) ?? null
    if (asset) {
      setForm(structuredClone(asset))
      setSaved(structuredClone(asset))
    } else {
      setForm(null)
      setSaved(null)
    }
  }

  function patchForm(patch: Partial<AssetDescriptor>) {
    setForm((current) => (current ? { ...current, ...patch } : current))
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

  async function createAsset(input: NewAssetInput): Promise<boolean> {
    const idError = validateAssetId(input.id)
    if (idError) {
      feedback.notify("error", idError, "id")
      return false
    }
    if (assets?.some((asset) => asset.id === input.id)) {
      feedback.notify("error", `素材 ID "${input.id}" 已存在于当前档案。`, "id")
      return false
    }
    const descriptor = defaultDescriptor(input)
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
      upsertInList(result.asset)
      setSaved(structuredClone(result.asset))
      setForm(structuredClone(result.asset))
      setSelectedId(result.asset.id)
      feedback.notify("success", `已创建素材 "${result.asset.name}"，接下来请上传图像。`)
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

  /** 上传/替换图像字节：替换保持素材 ID 不变（blob 按 sha256 内容寻址）。 */
  async function uploadImage(file: File): Promise<boolean> {
    if (!form) return false
    const size = await decodeImageSize(file)
    const precheck = precheckUpload({
      file,
      width: size?.width ?? -1,
      height: size?.height ?? -1,
      descriptor: form,
    })
    if (precheck) {
      feedback.notify("error", `图像上传失败：${precheck.error}`, precheck.path)
      return false
    }
    const mySeq = seqRef.current
    setUploading(true)
    try {
      const bytes = await file.arrayBuffer()
      const sha256 = await sha256Hex(bytes)
      const result = await uploadAssetBlob(projectId, form.id, bytes, {
        contentType: file.type,
        sha256,
      })
      if (mySeq !== seqRef.current) return false
      // 服务端已保存图像字段；表单其余未保存编辑保留，dirty 继续由 save 提交。
      const merged = mergeAfterUpload(form, result.asset)
      setForm(merged)
      setSaved(structuredClone(result.asset))
      upsertInList(result.asset)
      feedback.notify("success", `图像已上传（${result.format.toUpperCase()} ${result.asset.width} × ${result.asset.height}）。`)
      return true
    } catch (error) {
      if (mySeq !== seqRef.current) return false
      notifyApiError("图像上传失败：", error)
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
    const mySeq = seqRef.current
    setUploading(true)
    try {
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
    // 库状态
    projectId,
    assets,
    listError,
    reload,
    // 选择与编辑
    selectedId,
    select,
    form,
    saved,
    dirty,
    patchForm,
    patchRender,
    patchAnimation,
    // 操作
    createAsset,
    save,
    uploadImage,
    uploadProfileBlob: uploadProfileAssetBlob,
    saving,
    uploading,
    blobUrl,
    profileUrl,
  }
}

export type AssetsController = ReturnType<typeof useAssets>
