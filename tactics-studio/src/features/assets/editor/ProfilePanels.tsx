// editor/ProfilePanels.tsx — 角色档案面板：立绘页（头像 + 三视图 + 表情集）与语音页（语音集）。
// 字节经 /profile/.../blob 子资源端点上传（上传/替换不换键），label 等元数据编辑
// 走统一保存行；图片/音频预览经 useAssetImage 鉴权取流（objectURL 复用同一机制）。
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  AUDIO_TYPES,
  IMAGE_TYPES,
  MAX_PROFILE_ENTRIES,
  formatBytes,
  validateAssetId,
  type AssetProfileAudioEntry,
  type AssetProfileImageEntry,
  type ProfileSlotKind,
} from "../descriptor.mjs"
import { useAssetImage } from "../useAssetImage"
import type { AssetsController } from "../useAssets"
import { PIXELATED } from "../previews/shared"

const IMAGE_ACCEPT = IMAGE_TYPES.join(",")
const AUDIO_ACCEPT = AUDIO_TYPES.join(",")

// ---- 描述符档案补丁辅助（全部走 patchForm，由保存行统一提交）--------------------

type ProfileEntry = AssetProfileImageEntry & AssetProfileAudioEntry

function patchProfileEntry(controller: AssetsController, slotKind: ProfileSlotKind, key: string | null, patch: Partial<ProfileEntry>) {
  const form = controller.form
  if (!form) return
  const profile = { ...(form.profile ?? {}) }
  if (slotKind === "avatar") {
    profile.avatar = { ...(profile.avatar ?? {}), ...patch }
  } else if (slotKind === "turnaround") {
    profile.turnaround = { ...(profile.turnaround ?? {}), ...patch }
  } else if (slotKind === "expression" && key !== null) {
    profile.expressions = { ...(profile.expressions ?? {}), [key]: { ...(profile.expressions?.[key] ?? {}), ...patch } }
  } else if (slotKind === "voice" && key !== null) {
    profile.voices = { ...(profile.voices ?? {}), [key]: { ...(profile.voices?.[key] ?? {}), ...patch } }
  } else {
    return
  }
  controller.patchForm({ profile })
}

function removeProfileEntry(controller: AssetsController, slotKind: ProfileSlotKind, key: string | null) {
  const form = controller.form
  if (!form) return
  const profile = { ...(form.profile ?? {}) }
  if (slotKind === "avatar") {
    delete profile.avatar
  } else if (slotKind === "turnaround") {
    delete profile.turnaround
  } else if (slotKind === "expression") {
    const expressions = { ...(profile.expressions ?? {}) }
    delete expressions[key ?? ""]
    // 空集合不留在描述符里（保持 JSON 干净）。
    profile.expressions = Object.keys(expressions).length > 0 ? expressions : undefined
  } else if (slotKind === "voice") {
    const voices = { ...(profile.voices ?? {}) }
    delete voices[key ?? ""]
    profile.voices = Object.keys(voices).length > 0 ? voices : undefined
  } else {
    return
  }
  controller.patchForm({ profile })
}

/** 新增集合键（表情/语音）：校验键名、查重、条数上限；成功返回 null。 */
function addProfileKey(controller: AssetsController, slotKind: "expression" | "voice", key: string): string | null {
  const form = controller.form
  if (!form) return "未选择素材"
  const trimmed = key.trim()
  const idError = validateAssetId(trimmed)
  if (idError) return idError
  const profile = form.profile ?? {}
  const collection = (slotKind === "expression" ? profile.expressions : profile.voices) ?? {}
  if (collection[trimmed] !== undefined) return `键 "${trimmed}" 已存在`
  if (Object.keys(collection).length >= MAX_PROFILE_ENTRIES) {
    return `${slotKind === "expression" ? "表情集" : "语音集"}最多 ${MAX_PROFILE_ENTRIES} 条`
  }
  // 登记即占位（sha256 空 = 待上传，对齐主图语义）。
  patchProfileEntry(controller, slotKind, trimmed, { sha256: "", bytes: 0 })
  return null
}

// ---- 共享小控件 -----------------------------------------------------------------

function UploadSlotButton({
  accept,
  uploading,
  text,
  onFile,
}: {
  accept: string
  uploading: boolean
  text: string
  onFile: (file: File) => void
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-muted">
      {uploading ? "上传中…" : text}
      <input
        type="file"
        accept={accept}
        className="sr-only"
        disabled={uploading}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) onFile(file)
        }}
      />
    </label>
  )
}

function AddKeyRow({
  label,
  placeholder,
  disabled,
  onAdd,
}: {
  label: string
  placeholder: string
  disabled?: boolean
  onAdd: (key: string) => string | null
}) {
  const [draft, setDraft] = useState("")
  const [error, setError] = useState<string | null>(null)

  function submit() {
    const failure = onAdd(draft)
    if (failure) setError(failure)
    else {
      setDraft("")
      setError(null)
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <Input
          value={draft}
          placeholder={placeholder}
          className="h-8 max-w-56 font-mono text-xs"
          onChange={(event) => {
            setDraft(event.target.value)
            setError(null)
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              submit()
            }
          }}
        />
        <Button type="button" size="sm" disabled={disabled} onClick={submit}>
          {label}
        </Button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}

function SlotThumb({ url, hasBytes }: { url: string | undefined; hasBytes: boolean }) {
  return (
    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-md border bg-muted/40 text-center text-[10px] leading-tight text-muted-foreground">
      {url ? (
        <img src={url} alt="档案预览" className="h-full w-full rounded-md object-contain" style={PIXELATED} />
      ) : hasBytes ? (
        "解码中…"
      ) : (
        "未上传"
      )}
    </div>
  )
}

// ---- 头像 -----------------------------------------------------------------------

function AvatarCard({ controller }: { controller: AssetsController }) {
  const { form, uploading, uploadProfileBlob, profileUrl } = controller
  if (!form) return null
  const entry = form.profile?.avatar
  const sha = typeof entry?.sha256 === "string" ? entry.sha256 : ""
  const has = sha !== ""
  const url = useAssetImage(has ? profileUrl("avatar", sha) : null)
  return (
    <div className="rounded-lg border bg-background p-4">
      <h4 className="text-sm font-semibold">头像</h4>
      <div className="mt-2 flex items-start gap-4">
        <SlotThumb url={url} hasBytes={has} />
        <div className="min-w-0 flex-1 space-y-2">
          <Input
            value={typeof entry?.label === "string" ? entry.label : ""}
            placeholder="显示名（可选，如「骑士·微笑」）"
            className="h-8 text-xs"
            onChange={(event) => patchProfileEntry(controller, "avatar", null, { label: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            {has
              ? `${entry?.width ?? "?"} × ${entry?.height ?? "?"} · ${formatBytes(Number(entry?.bytes ?? 0))} · sha256 ${sha.slice(0, 12)}…`
              : "尚未上传头像（建议 1:1 头像或半身立绘）。"}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <UploadSlotButton
              accept={IMAGE_ACCEPT}
              uploading={uploading}
              text={has ? "替换头像…" : "上传头像…"}
              onFile={(file) => void uploadProfileBlob("avatar", file)}
            />
            {has && (
              <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => removeProfileEntry(controller, "avatar", null)}>
                移除
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ---- 三视图 -----------------------------------------------------------------------

/** 三视图卡：宽幅 16:9 整图（正/侧/背全身），单值槽位（同头像）。 */
function TurnaroundCard({ controller }: { controller: AssetsController }) {
  const { form, uploading, uploadProfileBlob, profileUrl } = controller
  if (!form) return null
  const entry = form.profile?.turnaround
  const sha = typeof entry?.sha256 === "string" ? entry.sha256 : ""
  const has = sha !== ""
  const url = useAssetImage(has ? profileUrl("turnaround", sha) : null)
  return (
    <div className="rounded-lg border bg-background p-4">
      <h4 className="text-sm font-semibold">三视图</h4>
      <div className="mt-2 space-y-2">
        <div className="flex min-h-24 items-center justify-center overflow-hidden rounded-md border bg-muted/40 text-center text-[10px] text-muted-foreground">
          {url ? (
            <img src={url} alt="三视图预览" className="max-h-56 w-full object-contain" style={PIXELATED} />
          ) : has ? (
            "解码中…"
          ) : (
            "未上传"
          )}
        </div>
        <Input
          value={typeof entry?.label === "string" ? entry.label : ""}
          placeholder="显示名（可选，如「设定图·正面侧背面」）"
          className="h-8 text-xs"
          onChange={(event) => patchProfileEntry(controller, "turnaround", null, { label: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          {has
            ? `${entry?.width ?? "?"} × ${entry?.height ?? "?"} · ${formatBytes(Number(entry?.bytes ?? 0))} · sha256 ${sha.slice(0, 12)}…`
            : "尚未上传三视图（全身正/侧/背设定图，建议横幅布局）。"}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <UploadSlotButton
            accept={IMAGE_ACCEPT}
            uploading={uploading}
            text={has ? "替换三视图…" : "上传三视图…"}
            onFile={(file) => void uploadProfileBlob("turnaround", file)}
          />
          {has && (
            <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => removeProfileEntry(controller, "turnaround", null)}>
              移除
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

// ---- 表情集 ---------------------------------------------------------------------

function ExpressionCard({ controller, entryKey }: { controller: AssetsController; entryKey: string }) {
  const { form, uploading, uploadProfileBlob, profileUrl } = controller
  if (!form) return null
  const entry = form.profile?.expressions?.[entryKey]
  const sha = typeof entry?.sha256 === "string" ? entry.sha256 : ""
  const has = sha !== ""
  const url = useAssetImage(has ? profileUrl(`expression/${entryKey}`, sha) : null)
  return (
    <div className="rounded-lg border bg-background p-3">
      <div className="flex items-start gap-3">
        <SlotThumb url={url} hasBytes={has} />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <code className="truncate text-xs">{entryKey}</code>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs text-muted-foreground"
              onClick={() => removeProfileEntry(controller, "expression", entryKey)}
            >
              删除
            </Button>
          </div>
          <Input
            value={typeof entry?.label === "string" ? entry.label : ""}
            placeholder="显示名（可选，如「微笑」）"
            className="h-8 text-xs"
            onChange={(event) => patchProfileEntry(controller, "expression", entryKey, { label: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            {has ? `${entry?.width ?? "?"} × ${entry?.height ?? "?"} · ${formatBytes(Number(entry?.bytes ?? 0))}` : "尚未上传字节。"}
          </p>
          <UploadSlotButton
            accept={IMAGE_ACCEPT}
            uploading={uploading}
            text={has ? "替换表情…" : "上传表情…"}
            onFile={(file) => void uploadProfileBlob(`expression/${entryKey}`, file)}
          />
        </div>
      </div>
    </div>
  )
}

// ---- 语音集 ---------------------------------------------------------------------

function VoiceCard({ controller, entryKey }: { controller: AssetsController; entryKey: string }) {
  const { form, uploading, uploadProfileBlob, profileUrl } = controller
  if (!form) return null
  const entry = form.profile?.voices?.[entryKey]
  const sha = typeof entry?.sha256 === "string" ? entry.sha256 : ""
  const has = sha !== ""
  const url = useAssetImage(has ? profileUrl(`voice/${entryKey}`, sha) : null)
  return (
    <div className="rounded-lg border bg-background p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <code className="truncate text-xs">{entryKey}</code>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs text-muted-foreground"
              onClick={() => removeProfileEntry(controller, "voice", entryKey)}
            >
              删除
            </Button>
          </div>
          <Input
            value={typeof entry?.label === "string" ? entry.label : ""}
            placeholder="台词显示名（可选，如「出击台词」）"
            className="h-8 text-xs"
            onChange={(event) => patchProfileEntry(controller, "voice", entryKey, { label: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            {has ? `${formatBytes(Number(entry?.bytes ?? 0))}${entry?.mime ? ` · ${entry.mime}` : ""}` : "尚未上传字节。"}
          </p>
          {url && <audio controls preload="metadata" src={url} className="h-8 w-full" />}
          <UploadSlotButton
            accept={AUDIO_ACCEPT}
            uploading={uploading}
            text={has ? "替换语音…" : "上传语音…"}
            onFile={(file) => void uploadProfileBlob(`voice/${entryKey}`, file)}
          />
        </div>
      </div>
    </div>
  )
}

// ---- 页组件 ---------------------------------------------------------------------

/** 「立绘」页：头像 + 三视图 + 表情集。 */
export function ProfileTab({ controller }: { controller: AssetsController }) {
  const { form } = controller
  if (!form) return null
  const expressionKeys = Object.keys(form.profile?.expressions ?? {}).sort()
  return (
    <div className="space-y-4">
      <AvatarCard controller={controller} />
      <TurnaroundCard controller={controller} />
      <div className="rounded-lg border bg-background p-4">
        <h4 className="text-sm font-semibold">表情集</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          键名规则同素材 ID（小写字母开头，a-z0-9_.-，≤64 字符），最多 {MAX_PROFILE_ENTRIES} 条；支持 PNG / JPEG / WebP / GIF，最大 32 MB。
        </p>
        <div className="mt-3">
          <AddKeyRow label="添加表情" placeholder="如 smile" onAdd={(key) => addProfileKey(controller, "expression", key)} />
        </div>
        {expressionKeys.length > 0 && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {expressionKeys.map((entryKey) => (
              <ExpressionCard key={entryKey} controller={controller} entryKey={entryKey} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** 「语音」页：语音集。 */
export function VoiceTab({ controller }: { controller: AssetsController }) {
  const { form } = controller
  if (!form) return null
  const voiceKeys = Object.keys(form.profile?.voices ?? {}).sort()
  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-background p-4">
        <h4 className="text-sm font-semibold">语音集</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          键名规则同素材 ID（小写字母开头，a-z0-9_.-，≤64 字符），最多 {MAX_PROFILE_ENTRIES} 条；支持 MP3 / WAV / OGG，最大 32 MB。
        </p>
        <div className="mt-3">
          <AddKeyRow label="添加语音" placeholder="如 attack_line" onAdd={(key) => addProfileKey(controller, "voice", key)} />
        </div>
        {voiceKeys.length > 0 && (
          <div className="mt-3 space-y-3">
            {voiceKeys.map((entryKey) => (
              <VoiceCard key={entryKey} controller={controller} entryKey={entryKey} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
