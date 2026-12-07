// AssetPreview.tsx — 素材预览：按 kind 提供专项视图。
// building：四方向帧（4:1 横排，帧 0..3 从左到右）+ 锚点十字 + 占地网格（奇数旋转换宽高）；
// character：帧格 sheet 总览（可点选）+ 动作播放（animation.actions，语义对齐 studio_unit_visual.gd）；
// terrain/plant：整图 + 锚点 + 裁切框。帧定位用 background 百分比公式（见 descriptor.mjs spritePosition）。
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  ACTION_POSE_LABELS,
  UNIT_ACTION_POSES,
  buildingFrameStyle,
  characterFrameStyle,
  effectiveRender,
  footprintAfterRotation,
  frameGrid,
  normalizeAnimationActions,
  type AssetDescriptor,
} from "./descriptor.mjs"

const PIXELATED = { imageRendering: "pixelated" } as const

interface AssetPreviewProps {
  form: AssetDescriptor
  blobUrl: string
  hasImage: boolean
}

function PivotCross({ x, y }: { x: number; y: number }) {
  return (
    <div
      className="pointer-events-none absolute size-0"
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      aria-hidden
    >
      <span className="absolute left-1/2 top-1/2 block size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-red-500 bg-red-500/30" />
      <span className="absolute left-1/2 top-1/2 h-px w-5 -translate-x-1/2 -translate-y-1/2 bg-red-500/80" />
      <span className="absolute left-1/2 top-1/2 h-5 w-px -translate-x-1/2 -translate-y-1/2 bg-red-500/80" />
    </div>
  )
}

function EmptyPreview({ hint }: { hint: string }) {
  return (
    <div className="grid aspect-video w-full max-w-80 place-items-center rounded-lg border border-dashed bg-muted/30 p-6 text-center">
      <div>
        <p className="text-sm text-muted-foreground">尚未上传图像</p>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  )
}

function BuildingPreview({ form, blobUrl, hasImage }: AssetPreviewProps) {
  const [direction, setDirection] = useState(0)
  const [rotation, setRotation] = useState(0)
  const render = effectiveRender(form)
  const footprint = footprintAfterRotation(render.footprint, rotation)

  if (!hasImage) {
    return (
      <div className="space-y-3">
        <EmptyPreview hint="建筑需要 4:1 横排精灵图：宽 = 高 × 4，四个等大正方形帧从左到右为方向 0、1、2、3" />
        <FootprintGrid footprint={render.footprint} rotation={rotation} onRotationChange={setRotation} />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">预览方向</span>
        {[0, 1, 2, 3].map((candidate) => (
          <Button
            key={candidate}
            type="button"
            size="sm"
            variant={candidate === direction ? "default" : "outline"}
            onClick={() => setDirection(candidate)}
            aria-pressed={candidate === direction}
          >
            方向 {candidate}
          </Button>
        ))}
      </div>

      <div className="relative w-44">
        <div
          className="aspect-square w-full rounded-lg border bg-[repeating-conic-gradient(hsl(var(--muted))_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]"
          style={{ ...buildingFrameStyle(direction), backgroundImage: `url(${blobUrl})`, ...PIXELATED }}
          role="img"
          aria-label={`建筑方向 ${direction} 预览`}
        />
        <PivotCross x={render.pivot.x} y={render.pivot.y} />
      </div>
      <p className="text-xs text-muted-foreground">
        帧序从左到右为方向 0、1、2、3；游戏内按相对方向取帧（相机象限 − 实例旋转）。
        锚点 {render.pivot.x.toFixed(2)}, {render.pivot.y.toFixed(2)}（{render.pivotSpace} 空间）。
      </p>

      <FootprintGrid footprint={render.footprint} rotation={rotation} onRotationChange={setRotation} />
      <p className="text-xs text-muted-foreground">
        当前占地 {footprint.w} × {footprint.h}
        {footprint.w !== render.footprint.w && "（旋转后宽高已交换）"}；底面等高、不重叠等校验由地图放置执行。
      </p>
    </div>
  )
}

function FootprintGrid({
  footprint,
  rotation,
  onRotationChange,
}: {
  footprint: { w: number; h: number }
  rotation: number
  onRotationChange: (rotation: number) => void
}) {
  const rotated = footprintAfterRotation(footprint, rotation)
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">占地（实例旋转）</span>
        {[0, 1, 2, 3].map((candidate) => (
          <Button
            key={candidate}
            type="button"
            size="sm"
            variant={candidate === rotation ? "default" : "outline"}
            onClick={() => onRotationChange(candidate)}
            aria-pressed={candidate === rotation}
          >
            旋转 {candidate * 90}°
          </Button>
        ))}
      </div>
      <div
        className="grid w-fit rounded-md border border-border/70 bg-muted/40"
        style={{ gridTemplateColumns: `repeat(${rotated.w}, 20px)` }}
        role="img"
        aria-label={`占地网格 ${rotated.w} 乘 ${rotated.h}`}
      >
        {Array.from({ length: rotated.w * rotated.h }, (_, index) => (
          <span key={index} className="m-px block h-5 rounded-[2px] bg-primary/25" />
        ))}
      </div>
    </div>
  )
}

function CharacterPreview({ form, blobUrl, hasImage }: AssetPreviewProps) {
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
          帧格尚未配置或与图片尺寸不整除——在下方填写帧宽/帧高后即可逐帧预览。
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
        <p className="text-xs text-muted-foreground">未配置动作帧——在下方「动作帧」区填写帧序后可在此播放预览。</p>
      )}
    </div>
  )
}

function SimplePreview({ form, blobUrl, hasImage }: AssetPreviewProps) {
  const render = effectiveRender(form)
  if (!hasImage) {
    return <EmptyPreview hint="上传 PNG / JPEG / WebP / GIF 后在此预览" />
  }
  return (
    <div className="space-y-2">
      <div className="relative w-fit">
        <img src={blobUrl} alt={`${form.name} 预览`} className="max-w-full max-h-72 rounded-lg border" style={PIXELATED} />
        {render.mode === "crop" && render.crop && form.width && form.height ? (
          <div
            className="pointer-events-none absolute border-2 border-red-500/90"
            style={{
              left: `${(render.crop.x / form.width) * 100}%`,
              top: `${(render.crop.y / form.height) * 100}%`,
              width: `${(render.crop.w / form.width) * 100}%`,
              height: `${(render.crop.h / form.height) * 100}%`,
            }}
            aria-label="裁切框"
          />
        ) : null}
        <PivotCross x={render.pivot.x} y={render.pivot.y} />
      </div>
      <p className="text-xs text-muted-foreground">
        锚点 {render.pivot.x.toFixed(2)}, {render.pivot.y.toFixed(2)}（{render.pivotSpace} 空间）
        {render.mode === "crop" && render.crop
          ? `；裁切区域 ${render.crop.x}, ${render.crop.y} ${render.crop.w} × ${render.crop.h}`
          : ""}
        {render.scale !== 1 ? `；缩放 ×${render.scale}` : ""}
      </p>
    </div>
  )
}

import { useAssetImage } from "./useAssetImage"

export function AssetPreview(input: AssetPreviewProps) {
  const url = useAssetImage(input.hasImage ? input.blobUrl : null)
  const props = { ...input, blobUrl: url ?? "", hasImage: Boolean(url) }
  switch (props.form.kind) {
    case "building":
      return <BuildingPreview {...props} />
    case "character":
      return <CharacterPreview {...props} />
    default:
      return <SimplePreview {...props} />
  }
}
