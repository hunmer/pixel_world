// 发布对话框：从编辑器顶栏「发布…」按钮弹出的独立对话框，内嵌发布面板
// （面板自带完整交互契约：地址防抖、请求纪元、清单查看器，均不因宿主变化）。
import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ReleasePanel } from "./ReleasePanel"

export interface ReleaseDialogProps {
  /** 当前游戏档案（项目）id。 */
  projectId: string
  /** 编辑器当前地图草稿 id。 */
  mapId: string
  /** 当前草稿已保存的修订号。 */
  revision: number | null
  /** 编辑器是否有未保存修改；dirty 时面板内禁止发布并提示先保存。 */
  dirty: boolean
  onClose: () => void
}

export function ReleaseDialog({ projectId, mapId, revision, dirty, onClose }: ReleaseDialogProps) {
  // 记录打开者，关闭时把焦点还给触发按钮（对齐 dialogs.tsx 的 returnFocus 约定）。
  const [opener] = useState(() => document.activeElement)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        showCloseButton
        className="sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>发布战场</DialogTitle>
          <DialogDescription>把已保存的草稿修订固定为不可变版本。</DialogDescription>
        </DialogHeader>
        <div className="max-h-[calc(85vh-9rem)] overflow-y-auto pr-0.5">
          <ReleasePanel projectId={projectId} mapId={mapId} revision={revision} dirty={dirty} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
