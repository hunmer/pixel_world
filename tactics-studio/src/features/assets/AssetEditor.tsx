// AssetEditor.tsx — 素材描述符编辑表单：公共字段 + 按 kind 的 render/animation 专项参数。
// 客户端即时校验（descriptor.mjs 镜像服务端规则），保存前拦截明显错误；
// 保存失败（描述符 PUT）与图像上传失败（blob POST）分开反馈。
import { type FormEvent, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  ACTION_FPS_DEFAULT,
  ACTION_FPS_MAX,
  ACTION_FPS_MIN,
  ACTION_POSE_LABELS,
  UNIT_ACTION_POSES,
  animationActionsFromForm,
  animationActionsToForm,
  frameGrid,
  KIND_LABELS,
  type ActionPoseForm,
  type AssetKind,
} from "./descriptor.mjs"
import { AssetPreview } from "./AssetPreview"
import type { AssetsController } from "./useAssets"

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  disabled,
}: {
  value: number | undefined
  onChange: (value: number | undefined) => void
  min?: number
  max?: number
  step?: number
  disabled?: boolean
}) {
  return (
    <Input
      type="number"
      value={value ?? ""}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onChange={(event) => {
        const raw = event.target.value
        if (raw === "") return onChange(undefined)
        const parsed = Number(raw)
        if (Number.isFinite(parsed)) onChange(parsed)
      }}
      className="max-w-36"
    />
  )
}

function ToggleGroup<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: string }[]
  value: T | undefined
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((option) => (
        <Button
          key={String(option.value)}
          type="button"
          size="sm"
          variant={option.value === value ? "default" : "outline"}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          aria-pressed={option.value === value}
        >
          {option.label}
        </Button>
      ))}
    </div>
  )
}

function UploadPanel({ controller }: { controller: AssetsController }) {
  const { form, uploading, uploadImage } = controller
  if (!form) return null
  const hasImage = typeof form.sha256 === "string" && form.sha256 !== ""
  return (
    <div className="rounded-lg border bg-background p-4">
      <h4 className="text-sm font-semibold">图像字节</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        {hasImage
          ? `已上传 ${form.width} × ${form.height} · ${form.bytes ?? "?"} 字节 · sha256 ${(form.sha256 ?? "").slice(0, 12)}…`
          : "尚未上传字节（描述符 sha256 为空）。上传或替换都不会改变素材 ID。"}
      </p>
      <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-muted">
        {uploading ? "上传中…" : hasImage ? "替换图像…" : "上传图像…"}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="sr-only"
          disabled={uploading}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (file) void uploadImage(file)
          }}
        />
      </label>
      <p className="mt-2 text-xs text-muted-foreground">支持 PNG / JPEG / WebP / GIF，最大 32 MB；按内容哈希寻址存储。</p>
    </div>
  )
}

export function AssetEditor({ controller }: { controller: AssetsController }) {
  const { form, dirty, saving, save, patchForm, patchRender, patchAnimation, blobUrl } = controller
  // 动作帧表单：本地文本中间态，素材切换时回读描述符（无 effect）。
  const [actionsForm, setActionsForm] = useState<{ [pose: string]: ActionPoseForm }>({})
  const [actionsOwner, setActionsOwner] = useState<string | null>(null)
  const [actionsError, setActionsError] = useState<string | null>(null)
  if (!form) return null
  const kind = form.kind as AssetKind
  const render = (form.render ?? {}) as Record<string, unknown>
  const pivot = (render.pivot as { x?: number; y?: number } | undefined) ?? {}
  const footprint = (render.footprint as { w?: number; h?: number } | undefined) ?? {}
  const animation = (form.animation as { frame_width?: number; frame_height?: number } | undefined) ?? {}
  const grid = frameGrid(form)
  const hasImage = typeof form.sha256 === "string" && form.sha256 !== ""
  const actionsView = actionsOwner === form.id ? actionsForm : animationActionsToForm(form.animation)
  const actionsErrorShown = actionsOwner === form.id ? actionsError : null
  const actionsFrameCount = grid ? grid.cols * grid.rows : Infinity

  function patchPose(pose: string, patch: Partial<ActionPoseForm>) {
    if (!form) return
    const next = { ...actionsView, [pose]: { ...(actionsView[pose] ?? { framesText: "", fps: ACTION_FPS_DEFAULT }), ...patch } }
    setActionsForm(next)
    setActionsOwner(form.id)
    const result = animationActionsFromForm(next, actionsFrameCount)
    if (result.error) {
      setActionsError(`${result.path}：${result.error}`)
      return
    }
    setActionsError(null)
    // 全部动作留空 → 不写 actions 键（JSON 序列化省略 undefined）。
    patchAnimation({ actions: result.actions ?? undefined })
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void save()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <section className="space-y-4 rounded-xl border bg-card p-5">
        <h3 className="text-sm font-semibold">预览 · {KIND_LABELS[kind]}</h3>
        <AssetPreview form={form} blobUrl={blobUrl} hasImage={hasImage} />
        <UploadPanel controller={controller} />
      </section>

      <section className="space-y-4 rounded-xl border bg-card p-5">
        <h3 className="text-sm font-semibold">基本字段</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="稳定 ID（创建后不可修改）">
            <Input value={form.id} readOnly className="max-w-full font-mono text-xs" />
          </Field>
          <Field label="名称">
            <Input value={form.name} onChange={(event) => patchForm({ name: event.target.value })} />
          </Field>
          <Field label="来源（URL 或文件名）">
            <Input value={form.image} onChange={(event) => patchForm({ image: event.target.value })} />
          </Field>
          <Field label="标签（逗号分隔）">
            <Input
              value={(form.tags ?? []).join(", ")}
              onChange={(event) =>
                patchForm({
                  tags: event.target.value
                    .split(",")
                    .map((tag) => tag.trim())
                    .filter((tag) => tag !== ""),
                })
              }
            />
          </Field>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border bg-card p-5">
        <h3 className="text-sm font-semibold">渲染参数</h3>

        {kind === "building" && (
          <Field label="方向模式">
            <span className="inline-flex items-center rounded-md border bg-muted/40 px-2.5 py-1.5 font-mono text-xs">
              four_directions
            </span>
          </Field>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="锚点 X（0–1）">
            <NumberInput value={pivot.x} step={0.05} min={0} max={1} onChange={(x) => patchRender({ pivot: { ...pivot, x: x ?? 0.5 } })} />
          </Field>
          <Field label="锚点 Y（0–1）">
            <NumberInput value={pivot.y} step={0.05} min={0} max={1} onChange={(y) => patchRender({ pivot: { ...pivot, y: y ?? 1 } })} />
          </Field>
        </div>

        <Field label="锚点空间">
          <ToggleGroup
            options={[
              { value: "content", label: "content（内容包围盒）" },
              { value: "frame", label: "frame（完整画布）" },
            ]}
            value={(render.pivot_space as "content" | "frame" | undefined) ?? "content"}
            onChange={(pivotSpace) => patchRender({ pivot_space: pivotSpace })}
          />
        </Field>

        {kind === "building" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="占地宽（1–8 格）">
                <NumberInput value={footprint.w} min={1} max={8} step={1} onChange={(w) => patchRender({ footprint: { ...footprint, w: w ?? 1 } })} />
              </Field>
              <Field label="占地高（1–8 格）">
                <NumberInput value={footprint.h} min={1} max={8} step={1} onChange={(h) => patchRender({ footprint: { ...footprint, h: h ?? 1 } })} />
              </Field>
            </div>
            <Field label="底座宽 ground_width_px" hint="0 = 按单帧内容包围盒自动标定；实例旋转为奇数时占地交换宽高。">
              <NumberInput value={render.ground_width_px as number | undefined} min={0} step={1} onChange={(ground) => patchRender({ ground_width_px: ground ?? 0 })} />
            </Field>
          </>
        )}

        {kind !== "terrain" && (
          <Field label="额外缩放 scale（0–16）">
            <NumberInput value={render.scale as number | undefined} min={0.01} max={16} step={0.1} onChange={(scale) => patchRender({ scale })} />
          </Field>
        )}

        {kind === "character" && (
          <div className="space-y-2 rounded-lg border bg-background p-4">
            <h4 className="text-sm font-semibold">动画帧格</h4>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="帧宽（px）">
                <NumberInput value={animation.frame_width} min={1} max={8192} step={1} onChange={(frameWidth) => patchAnimation({ frame_width: frameWidth ?? 64 })} />
              </Field>
              <Field label="帧高（px）">
                <NumberInput value={animation.frame_height} min={1} max={8192} step={1} onChange={(frameHeight) => patchAnimation({ frame_height: frameHeight ?? 64 })} />
              </Field>
            </div>
            <p className="text-xs text-muted-foreground">
              {grid
                ? `按当前图片 ${form.width} × ${form.height}：${grid.cols} × ${grid.rows} = ${grid.cols * grid.rows} 帧。`
                : "帧格必须整除图片宽高（图片未上传或数值不整除时按整图显示）。"}
            </p>
            <div className="space-y-2 rounded-md border bg-muted/20 p-3">
              <h5 className="text-xs font-semibold">动作帧（对齐 studio_unit_visual.gd）</h5>
              <p className="text-xs text-muted-foreground">
                帧序为行优先索引（0 起，逗号分隔），播放速度 fps 缺省 {ACTION_FPS_DEFAULT}、范围 {ACTION_FPS_MIN}–{ACTION_FPS_MAX}；
                留空的动作不写入描述符，其余字段保持原值。
              </p>
              <div className="grid grid-cols-[72px_1fr_92px] gap-2 text-[10px] text-muted-foreground">
                <span>动作</span>
                <span>帧序（如 0,1,2）</span>
                <span>fps</span>
              </div>
              <div className="space-y-1.5">
                {UNIT_ACTION_POSES.map((pose) => {
                  const entry = actionsView[pose] ?? { framesText: "", fps: ACTION_FPS_DEFAULT }
                  return (
                    <div key={pose} className="grid grid-cols-[72px_1fr_92px] items-center gap-2">
                      <span className="text-xs text-muted-foreground">{ACTION_POSE_LABELS[pose]}</span>
                      <Input
                        value={entry.framesText}
                        placeholder="0,1,2"
                        className="h-8 font-mono text-xs"
                        onChange={(event) => patchPose(pose, { framesText: event.target.value })}
                      />
                      <Input
                        type="number"
                        min={ACTION_FPS_MIN}
                        max={ACTION_FPS_MAX}
                        step={0.5}
                        value={entry.fps}
                        className="h-8 text-xs"
                        onChange={(event) => {
                          const raw = event.target.value
                          const fps = raw === "" ? ACTION_FPS_DEFAULT : Number(raw)
                          patchPose(pose, { fps: Number.isFinite(fps) ? fps : ACTION_FPS_DEFAULT })
                        }}
                      />
                    </div>
                  )
                })}
              </div>
              {actionsErrorShown && <p className="text-xs text-red-600">{actionsErrorShown}</p>}
            </div>
          </div>
        )}

        <Field label="渲染模式" hint={kind === "building" ? "建筑契约要求整帧模式（full），不支持裁切。" : undefined}>
          <ToggleGroup
            options={[
              { value: "full", label: "full（整帧）" },
              { value: "crop", label: "crop（裁切）" },
            ]}
            value={(render.mode as "full" | "crop" | undefined) ?? "full"}
            disabled={kind === "building"}
            onChange={(mode) => patchRender(mode === "crop" ? { mode, crop: render.crop ?? { x: 0, y: 0, w: 0, h: 0 } } : { mode, crop: null })}
          />
        </Field>

        {kind !== "building" && (render.mode ?? "full") === "crop" && (
          <div className="grid gap-4 sm:grid-cols-4">
            {(["x", "y", "w", "h"] as const).map((key) => {
              const crop = (render.crop as Record<string, number> | undefined) ?? {}
              return (
                <Field key={key} label={`crop.${key}`}>
                  <NumberInput value={crop[key]} min={0} step={1} onChange={(value) => patchRender({ crop: { ...crop, [key]: value ?? 0 } })} />
                </Field>
              )
            })}
          </div>
        )}

        {render.interior !== undefined && (
          <Field label="室内配置（保留原值，P3 后续开放编辑）">
            <pre className="max-h-32 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px] leading-relaxed">
              {JSON.stringify(render.interior, null, 2)}
            </pre>
          </Field>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={saving || !dirty}>
          {saving ? "保存中…" : "保存素材"}
        </Button>
        <span className={cn("text-xs", dirty ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>
          {dirty ? "有未保存的修改" : "与已保存版本一致"}
        </span>
      </div>
    </form>
  )
}
