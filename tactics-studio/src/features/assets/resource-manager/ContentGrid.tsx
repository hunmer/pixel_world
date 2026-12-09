// ContentGrid.tsx — 内容网格（内部滚动）：搜索/上传/树加载三类错误横幅 + 目录
// 加载与搜索进行态 + 空态文案（区分搜索无结果 / 空目录 / 筛选隐藏）+ 子目录卡 +
// 文件区（列表 ul 或 Masonry 瀑布流）。单项渲染由 renderFile 注入。
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Masonry, type MasonryColumns } from "@/components/ui/masonry"
import { Folder, Shield } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ResourceFileNode } from "../resourceApi.mjs"
import type { ResourceManagerApi } from "./useResourceManager"

export function ContentGrid({
  rm,
  listView,
  masonryColumns,
  renderFile,
}: {
  rm: ResourceManagerApi
  /** 列表视图（true）或瀑布流（false）：影响目录条与文件区布局。 */
  listView: boolean
  /** Masonry 列数（偏好值或响应式自动档）。 */
  masonryColumns: MasonryColumns
  /** 单个文件渲染（ResourceManager.renderFile：FileCard 装配）。 */
  renderFile: (file: ResourceFileNode) => React.ReactNode
}) {
  return (
    <>
      {rm.searchError && (
        <p className="text-sm text-destructive" role="alert">
          {rm.searchError}
        </p>
      )}

      {rm.uploadError && (
        <p className="text-sm text-destructive" role="alert">
          {rm.uploadError}
        </p>
      )}
      {rm.treeError && (
        <div className="text-sm" role="alert">
          <p className="text-destructive">{rm.treeError}</p>
          <Button className="mt-2" variant="outline" size="sm" onClick={() => void rm.reload()}>
            重试
          </Button>
        </div>
      )}

      {/* 内容网格（内部滚动） */}
      <div className="scroll-area min-h-0 flex-1 rounded-xl border bg-card p-3">
        {(rm.loading || rm.dirLoading) && !rm.root && !rm.searchActive && (
          <p className="py-2 text-sm text-muted-foreground" role="status">
            正在加载资源目录…
          </p>
        )}
        {rm.root && rm.dirLoading && (
          <p className="py-2 text-sm text-muted-foreground" role="status">
            正在加载目录…
          </p>
        )}
        {rm.searchActive && rm.searching && (
          <p className="py-2 text-sm text-muted-foreground" role="status">
            正在搜索“{rm.searchQuery}”…
          </p>
        )}
        {rm.searchActive && !rm.searching && (
          <p className="pb-2 text-sm text-muted-foreground">
            搜索“{rm.searchQuery}” · {rm.visibleDirs.length + rm.visibleFiles.length} 个结果
            {rm.visibleDirs.length + rm.visibleFiles.length < rm.files.length + rm.subDirs.length && "（部分被筛选隐藏）"}
          </p>
        )}
        {(rm.root || rm.searchActive) && !rm.dirLoading && (
          <>
            {rm.visibleDirs.length === 0 && rm.visibleFiles.length === 0 && (
              <p className="py-2 text-sm text-muted-foreground">
                {rm.searchActive
                  ? `没有找到匹配“${rm.searchQuery}”的资源。`
                  : rm.files.length === 0 && rm.subDirs.length === 0
                    ? "此目录为空。上传文件或新建文件夹开始整理资源。"
                    : "没有符合筛选条件的条目。"}
              </p>
            )}
            {rm.visibleDirs.length > 0 && (
              <ul className={cn("flex gap-2 pb-3", listView ? "flex-col" : "flex-wrap")}>
                {rm.visibleDirs.map((node) => (
                  <li key={node.path}>
                    <button
                      type="button"
                      onClick={() => rm.changeDir(node.path)}
                      title={node.path}
                      className={cn(
                        "flex min-w-0 items-center gap-2 rounded-lg border bg-background px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                        listView && "w-full",
                      )}
                    >
                      <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className={cn("min-w-0 truncate", listView ? "flex-1" : "max-w-48")}>{node.name}</span>
                      {node.official && (
                        <Badge variant="warning" className="gap-0.5 px-1.5 text-[10px]">
                          <Shield aria-hidden />
                        </Badge>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {rm.visibleFiles.length > 0 && (listView ? (
              <ul className="grid gap-2" aria-label="资源文件">
                {rm.visibleFiles.map((file) => (
                  <li key={file.path}>{renderFile(file)}</li>
                ))}
              </ul>
            ) : (
              <Masonry
                data={rm.visibleFiles}
                getKey={(file) => file.path}
                autoHeight
                rowHeight={176}
                columns={masonryColumns}
                gap={10}
                enterAnimation={{ from: { opacity: 0, y: 16, scale: 0.97 }, duration: 0.28 }}
                staggerDelay={0.04}
                className="pt-1"
                renderItem={renderFile}
              />
            ))}
          </>
        )}
      </div>
    </>
  )
}
