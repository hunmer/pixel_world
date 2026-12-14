import { assetsPath } from "./api"
import { useAssetImage } from "./useAssetImage"
import { findStageBackdrop, type StageSlot, type StageConfig } from "../../../shared/stages.mjs"

import { STAGE_ASPECT, stageProjection, previewCount } from "./stageProjection"

export function useStageImage(projectId: string, id: string, stage: StageConfig, slot: StageSlot) {
  const sha = stage.textures?.[slot]
  const src = useAssetImage(sha ? `${assetsPath(projectId, id)}/stage/${slot}?v=${sha}` : null)
  if (sha) return src
  const preset = findStageBackdrop(stage.preset)
  if (!preset?.image) return undefined
  if (slot !== "background" && (stage.textures?.background || !preset[slot])) return undefined
  return `/api/v1/stages/${encodeURIComponent(stage.preset)}/${slot === "background" ? "image" : slot}`
}

export function StageTexture({ projectId, id, stage, slot, className, alt }: {
  projectId: string; id: string; stage: StageConfig; slot: StageSlot; className: string; alt: string
}) {
  const src = useStageImage(projectId, id, stage, slot)
  return <img src={src} alt={alt} loading="lazy" className={className} />
}

export function StageBackdropPreview({ stage, label, projectId, id }: {
  stage: StageConfig; label: string; projectId: string; id: string
}) {
  const preset = findStageBackdrop(stage.preset)
  if (!preset) return null
  const camera = stageProjection(stage)
  const count = previewCount(stage)
  return (
    <div className="mt-4 space-y-2">
      <div style={{ aspectRatio: STAGE_ASPECT }} className="relative mx-auto max-w-xl overflow-hidden rounded-lg border bg-gradient-to-b from-sky-200/50 to-emerald-300/40 dark:from-sky-900/50 dark:to-emerald-900/40">
        {preset.image && (
          <StageTexture projectId={projectId} id={id} stage={stage} slot="background"
            alt={`${label}背景`}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        {stage.allyCells.slice(0, count).map((cell, index) => (
          <span
            key={`ally-${index}`}
            style={camera.style(cell)}
            title={`我方站位 ${index + 1}（${cell[0]}, ${cell[1]}）`}
            className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70 bg-blue-500 shadow"
          />
        ))}
        {stage.enemyCells.slice(0, count).map((cell, index) => (
          <span
            key={`enemy-${index}`}
            style={camera.style(cell)}
            title={`敌方站位 ${index + 1}（${cell[0]}, ${cell[1]}）`}
            className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70 bg-red-500 shadow"
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {label} · 默认演示每方 {count} 人 · 我方 {stage.allyCells.length} 槽 · 敌方 {stage.enemyCells.length} 槽
        {preset.useStageFloor ? " · 复用舞台地板" : ""}
      </p>
    </div>
  )
}
