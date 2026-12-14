// editor/SkillAssetEditor.tsx — 技能素材（纯描述符）编辑器：通过 effectId 引用同档案特效。
// 正式技能增加战斗参数，群体技能和预览素材提供范围设置。特效选项独立拉取（listAssets(projectId, "effect") 全量列表，
// 不依赖左侧素材列表的当前分页与 kind 筛选），选择即写入表单 effectId（保存时提交），
// 可一键清除（effectId 置 undefined，序列化时省略键）。
// 左侧预览 = PixelEffectPlayer 播放当前选择（含未保存选择）的特效载荷，切换即停旧动画。
// 悬空引用（引用的特效不存在）在列表加载后内联提示并引导清除，保存时服务端还会兜底校验。
import { useCallback, useEffect, useState } from "react"
import { Loader2, RefreshCw, Sparkles, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { AssetApiError, listAssets } from "../api"
import type { AssetDescriptor, PixelEffectField } from "../descriptor.mjs"
import { BattleSkillFields } from "./BattleSkillFields"
import { SkillAreaField } from "./SkillAreaField"
import { BoardScaleField } from "./BoardScaleField"
import { PixelEffectPlayer } from "./PixelEffectPlayer"
import { AssetEditorShell, type EditorTabSpec } from "./AssetEditorShell"
import { BasicFieldsForm } from "./BasicFieldsForm"
import type { AssetsController } from "../useAssets"

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function effectPayloadOf(asset: AssetDescriptor): PixelEffectField | null {
  return isPlainObject(asset.effect) ? (asset.effect as PixelEffectField) : null
}

function apiErrorText(error: unknown): string {
  if (error instanceof AssetApiError) return `${error.message}（HTTP ${error.status}）`
  return error instanceof Error ? error.message : String(error)
}

interface EffectOptions {
  assets: AssetDescriptor[] | null
  error: string
  refresh: () => void
}

function EffectSelectPanel({ controller, options }: { controller: AssetsController; options: EffectOptions }) {
  const { form, patchForm } = controller
  if (!form) return null
  const selectedId = typeof form.effectId === "string" && form.effectId !== "" ? form.effectId : null
  const selected = options.assets?.find((asset) => asset.id === selectedId) ?? null
  // 列表已加载完但引用不在其中 = 悬空引用（被删或跨档案粘贴的 ID）。
  const dangling = selectedId !== null && options.assets !== null && selected === null && options.error === ""

  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-background p-4">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-sm font-semibold">绑定特效</h4>
          <Button type="button" variant="outline" size="sm" onClick={options.refresh} disabled={options.assets === null}>
            <RefreshCw aria-hidden />
            刷新列表
          </Button>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {selected
            ? `已选择：${selected.name}（${selected.id}）· 保存后技能通过 effectId 引用它。`
            : selectedId && options.assets === null
              // 列表还在拉取：不能断言引用不存在。
              ? "正在核对技能引用的特效…"
              : selectedId
                ? "当前引用的特效不在档案中。"
                : "技能本体不内嵌动画：从下方同档案特效中选择一个绑定（可留空 = 未绑定）。"}
        </p>
        {selectedId && (
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => patchForm({ effectId: undefined })}>
            <X aria-hidden />
            清除特效引用
          </Button>
        )}
      </div>

      {selected && (
        <fieldset className="flex flex-wrap items-center gap-4 rounded-lg border p-4 text-sm">
          <legend>Godot 演出参数</legend>
          <BoardScaleField value={form.effectParams?.boardScale}
            onChange={boardScale => patchForm({ effectParams: { ...form.effectParams, boardScale } })} />
          <p className="w-full text-xs text-muted-foreground">地图倍率仅影响战棋演出。战役发布默认沿用正式技能的设置，单独创建快照后以快照为准。</p>
          <label>叠加色 <input type="color" value={form.effectParams?.color ?? "#ffffff"}
            onChange={e => patchForm({ effectParams: { ...form.effectParams, color: e.target.value } })} /></label>
          <label>每次事件附加粒子数 <input type="number" min={0} max={100} className="w-16 rounded border px-1"
            value={form.effectParams?.particleDensity ?? 0}
            onChange={e => patchForm({ effectParams: { ...form.effectParams, particleDensity: Number(e.target.value) } })} /></label>
          <Button type="button" variant="outline" size="sm" onClick={() => patchForm({ effectParams: undefined })}>恢复原图</Button>
        </fieldset>
      )}
      {options.error ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          特效列表拉取失败：{options.error}
        </p>
      ) : options.assets === null ? (
        <p className="flex items-center gap-2 rounded-lg border border-dashed bg-muted/30 p-3 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          正在拉取特效选项…
        </p>
      ) : options.assets.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-muted/30 p-4 text-sm text-muted-foreground">
          档案里还没有特效素材。先在素材库新建「特效」并导入动画 JSON，再回来绑定技能。
        </p>
      ) : (
        <div className="space-y-1.5">
          {options.assets.map((asset) => {
            const isSelected = asset.id === selectedId
            const payload = effectPayloadOf(asset)
            // 无图集（草稿）特效不能被技能绑定：预览需要 pngBase64，服务端也要求特效可播放。
            const hasAtlas = payload !== null && typeof payload.pngBase64 === "string" && payload.pngBase64 !== ""
            const gif = payload && typeof payload.gifBase64 === "string" && payload.gifBase64 !== "" ? payload.gifBase64 : null
            return (
              <button
                key={asset.id}
                type="button"
                aria-pressed={isSelected}
                disabled={!hasAtlas}
                onClick={() => patchForm({ effectId: isSelected ? undefined : asset.id })}
                title={hasAtlas ? undefined : "草稿特效暂不可绑定：先在特效编辑器导入动画 JSON。"}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg border p-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent",
                  isSelected && "border-primary bg-accent font-medium",
                )}
              >
                {gif ? (
                  <img src={`data:image/gif;base64,${gif}`} alt="" aria-hidden className="size-6 shrink-0 object-contain [image-rendering:pixelated]" />
                ) : (
                  <Sparkles className={cn("size-4 shrink-0 text-muted-foreground", !payload && "opacity-40")} aria-hidden />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{asset.name}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">{asset.id}</span>
                </span>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {hasAtlas ? `${payload?.frameCount ?? "?"} 帧 · ${payload?.fps ?? "?"}fps` : "草稿（无图集）"}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {dangling && selectedId && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400" role="alert">
          引用的特效 “{selectedId}” 不存在（可能已被删除）。请清除引用或重新选择，保存时服务端也会校验。
        </p>
      )}
    </div>
  )
}

export function SkillAssetEditor({ controller }: { controller: AssetsController }) {
  const { form, projectId } = controller
  const [assets, setAssets] = useState<AssetDescriptor[] | null>(null)
  const [optionsError, setOptionsError] = useState("")

  // 特效选项独立拉取：全量列表（listAssets 不分页），与左侧素材列表的筛选互不影响。
  const refresh = useCallback(() => {
    let cancelled = false
    setAssets(null)
    setOptionsError("")
    listAssets(projectId, "effect")
      .then((result) => {
        if (!cancelled) setAssets(result.assets)
      })
      .catch((error) => {
        if (!cancelled) setOptionsError(apiErrorText(error))
      })
    return () => {
      cancelled = true
    }
  }, [projectId])

  useEffect(() => refresh(), [refresh])

  if (!form) return null
  const effectId = typeof form.effectId === "string" && form.effectId !== "" ? form.effectId : null
  // 预览载荷跟随选择（含未保存选择）：从选项列表取该特效的 effect 载荷。
  const selected = effectId ? assets?.find((asset) => asset.id === effectId) ?? null : null
  const resolvedEffect = selected ? effectPayloadOf(selected) : null

  const tabs: EditorTabSpec[] = [
    { value: "basic", label: "基本", content: <BasicFieldsForm controller={controller} /> },
    ...(form.skillId ? [{ value: "battle", label: "战斗", content: <BattleSkillFields controller={controller} /> }] : []),
    ...(!form.skillId || ["aoe_enemy", "aoe_ally"].includes(form.targetType ?? "") ? [{ value: "area", label: "范围", content: <div className="grid gap-3">
      <SkillAreaField value={form} onChange={controller.patchForm} />
      <p className="text-xs text-muted-foreground">{form.skillId ? "施法中心的射程可在「战斗」页调整。" : "演示技能仅供档案预览。"}</p>
    </div> }] : []),
    { value: "effect", label: "特效", content: <EffectSelectPanel controller={controller} options={{ assets, error: optionsError, refresh: () => refresh() }} /> },
  ]
  // 纯描述符素材无图像字节：uploadPanel=null（技能无上传面板）。
  return (
    <AssetEditorShell
      controller={controller}
      tabs={tabs}
      uploadPanel={null}
      preview={<PixelEffectPlayer previewScale={form.effectParams?.boardScale} effect={resolvedEffect} emptyHint="选择特效后在此预览动画。" />}
    />
  )
}
