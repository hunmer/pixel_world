// previews/CharacterPreview.tsx — 角色专项预览：帧格 sheet 总览（可点选）
// + 动作播放（animation.actions，语义对齐 studio_unit_visual.gd）。
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  ACTION_POSE_LABELS,
  UNIT_ACTION_POSES,
  characterFrameStyle,
  effectiveRender,
  frameGrid,
  normalizeAnimationActions,
} from "../descriptor.mjs"
import { EmptyPreview } from "./EmptyPreview"
import { PivotCross } from "./PivotCross"
import { PIXELATED, type AssetPreviewProps } from "./shared"

export function CharacterPreview({ form, blobUrl, hasImage }: AssetPreviewProps) {
  const [frame, setFrame] = useState(0)
  const [pose, setPose] = useState<string | null>(null)
  const [playIndex, setPlayIndex] = useState(0)
  const grid = frameGrid(form)
  const render = effectiveRender(form)
  const total = grid ? grid.cols * grid.rows : 0
  // 宽松归一（Godot _normalize_actions 镜像）：非法声明整组丢弃，fps 钳制。
  const actions = useMemo(
    () => (total > 0 ? normalizeAnimationActions(form.animation, total) : {}),
    [form, total],
  )
  const activeDecl = pose ? actions[pose] : undefined

  useEffect(() => {
    if (!pose) return
    const decl = actions[pose]
    if (!decl) {
      setPose(null)
      return
    }
    const interval = window.setInterval(() => {
      setPlayIndex((index) => (index + 1) % decl.frames.length)
    }, Math.max(16, 1000 / decl.fps))
    return () => window.clearInterval(interval)
  }, [pose, actions])

  if (!hasImage) {
    return (
      <EmptyPreview hint={`角色素材按帧格播放；默认帧 64 × 64（对齐 free_character_sheet 语义）`} />
    )
  }
  if (!grid) {
    return (
      <div className="space-y-2">
        <img src={blobUrl} alt={`${form.name} 整图`} className="max-w-full rounded-lg border" style={PIXELATED} />
        <p className="text-xs text-muted-foreground">
          帧格尚未配置或与图片尺寸不整除——在右侧「动画」页填写帧宽/帧高后即可逐帧预览。
        </p>
      </div>
    )
  }

  const activeFrame = activeDecl ? activeDecl.frames[playIndex % activeDecl.frames.length] : frame
  const clampedFrame = Math.min(activeFrame, total - 1)
  const col = clampedFrame % grid.cols
  const row = Math.floor(clampedFrame / grid.cols)
  const poseList = UNIT_ACTION_POSES.filter((name) => actions[name])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          帧格 {grid.cols} × {grid.rows}（单帧 {grid.frameWidth} × {grid.frameHeight}，共 {total} 帧）
        </span>
        {poseList.length > 0 && (
          <span className="ml-auto flex flex-wrap items-center gap-1">
            {poseList.map((name) => (
              <Button
                key={name}
                type="button"
                variant={pose === name ? "default" : "outline"}
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setPlayIndex(0)
                  setPose(pose === name ? null : name)
                }}
              >
                {ACTION_POSE_LABELS[name]}
              </Button>
            ))}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <div className="relative">
          <img src={blobUrl} alt={`${form.name} 帧格总览`} className="max-w-56 rounded-lg border" style={PIXELATED} />
          <div
            className="absolute inset-0 grid"
            style={{ gridTemplateColumns: `repeat(${grid.cols}, 1fr)`, gridTemplateRows: `repeat(${grid.rows}, 1fr)` }}
          >
            {Array.from({ length: total }, (_, index) => (
              <button
                key={index}
                type="button"
                onClick={() => {
                  setPose(null)
                  setFrame(index)
                }}
                aria-label={`选择第 ${index} 帧`}
                className={cn(
                  "border transition-colors",
                  index === clampedFrame ? "border-primary bg-primary/25" : "border-transparent hover:border-ring/60",
                )}
              />
            ))}
          </div>
        </div>

        <div className="relative w-32 shrink-0">
          <div
            className="w-full rounded-lg border bg-[repeating-conic-gradient(hsl(var(--muted))_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]"
            style={{
              ...characterFrameStyle(form, col, row),
              backgroundImage: `url(${blobUrl})`,
              aspectRatio: `${grid.frameWidth} / ${grid.frameHeight}`,
              ...PIXELATED,
            }}
            role="img"
            aria-label={activeDecl ? `动作 ${ACTION_POSE_LABELS[pose ?? ""] ?? pose} 第 ${playIndex % activeDecl.frames.length + 1}/${activeDecl.frames.length} 帧` : `第 ${clampedFrame} 帧（列 ${col} 行 ${row}）`}
          />
          <PivotCross x={render.pivot.x} y={render.pivot.y} />
          <p className="mt-2 text-center text-xs text-muted-foreground">
            {activeDecl
              ? `${ACTION_POSE_LABELS[pose ?? ""] ?? pose} · ${activeDecl.fps} fps · 第 ${(playIndex % activeDecl.frames.length) + 1}/${activeDecl.frames.length} 帧`
              : `第 ${clampedFrame} 帧（列 ${col} 行 ${row}）`}
          </p>
        </div>
      </div>
      {poseList.length === 0 && (
        <p className="text-xs text-muted-foreground">未配置动作帧——在右侧「动作帧」页填写帧序后可在此播放预览。</p>
      )}
    </div>
  )
}
