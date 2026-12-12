// DirCard.tsx — 瀑布流目录大卡（ContentGrid 非 listView 用）：封面区展示文件夹
// 直接子文件的缩略图 —— 单图铺满、2-4 图 2×2 拼贴（空格 muted 兜底）、无媒体时
// Folder 图标；配名称/子项数与 official 盾标。单击进入目录（行为与旧横条一致）。
// 封面数据来自 useDirThumbs（独立单层拉取，未到达时 info=undefined → 图标兜底）。
import { Folder, Shield } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { resourceFileUrl, type ResourceFileNode } from "../resourceApi.mjs"
import type { DirThumbInfo } from "./useDirThumbs"

/** 目录条目最小形状：树节点（ResourceDirNode）与搜索目录条目（ResourceSearchDirEntry）共用。 */
export type DirCardNode = {
  name: string
  path: string
  official: boolean
}

/** 封面单个媒体格：图片懒加载；视频 preload=metadata 取首帧（与 FileCard 同策略）。 */
function ThumbCell({ projectId, file }: { projectId: string; file: ResourceFileNode }) {
  const src = resourceFileUrl(projectId, file.path, file.sha256)
  if (file.mime.startsWith("video/")) {
    return (
      <video
        src={src}
        preload="metadata"
        muted
        playsInline
        tabIndex={-1}
        className="h-full w-full object-cover"
      />
    )
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      className="h-full w-full object-cover"
    />
  )
}

export function DirCard({
  projectId,
  node,
  info,
  onSelect,
}: {
  projectId: string
  node: DirCardNode
  /** useDirThumbs 结果；undefined = 该目录封面尚未加载（图标兜底）。 */
  info: DirThumbInfo | undefined
  onSelect: (path: string) => void
}) {
  const thumbs = info?.thumbs ?? []
  return (
    <button
      type="button"
      onClick={() => onSelect(node.path)}
      title={node.path}
      className="flex w-full min-w-0 flex-col gap-2 rounded-xl border bg-background p-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="relative aspect-[16/10] overflow-hidden rounded-lg bg-muted/40">
        {thumbs.length === 0 ? (
          <div className="grid h-full place-items-center">
            <Folder className="size-10 text-muted-foreground/70" aria-hidden />
          </div>
        ) : thumbs.length === 1 ? (
          <ThumbCell projectId={projectId} file={thumbs[0]} />
        ) : (
          <div className="grid h-full grid-cols-2 grid-rows-2 gap-px bg-muted-foreground/10">
            {[0, 1, 2, 3].map((index) => {
              const file = thumbs[index]
              if (!file) {
                return (
                  <div key={index} className="grid place-items-center bg-muted/60">
                    {index === 3 && <Folder className="size-5 text-muted-foreground/60" aria-hidden />}
                  </div>
                )
              }
              return <ThumbCell key={file.path} projectId={projectId} file={file} />
            })}
          </div>
        )}
        {node.official && (
          <Badge
            variant="warning"
            className="absolute right-2 top-2 z-10 gap-0.5 px-1.5 py-0.5 text-[10px] shadow-sm"
            title="官方资源：全局共享，改动影响所有项目"
          >
            <Shield aria-hidden />
          </Badge>
        )}
      </div>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{node.name}</span>
        <span className="mt-0.5 block text-[11px] text-muted-foreground">
          {info === undefined ? "文件夹" : info.total > 0 ? `${info.total} 个项目` : "空文件夹"}
        </span>
      </span>
    </button>
  )
}
