// HelpOverlay.tsx — 快捷键说明浮层（? 键 / 页头按钮开关）：全屏遮罩点击关闭，
// 内容为编辑工具/区域/粘贴/旋转等快捷键对照表。
import { Button } from "@/components/ui/button"

const ROWS: [string, string][] = [
  ["1 – 4 / 7 – 9", "切换编辑工具"],
  ["M", "切换到区域移动工具"],
  ["Shift + 拖拽", "3D 移动工具中上下拖动，升降建筑占地或选区"],
  ["Alt", "启用吸取方块，长按后松开返回原工具"],
  ["Ctrl + 拖拽建筑", "在 3D 视图的选择工具中复制建筑"],
  ["5", "打开区域页进行方块替换"],
  ["Ctrl + 1–9 / 0 / Shift+1", "切换历史方块，长按后松开恢复原方块"],
  ["Ctrl/⌘ + S", "保存地图"],
  ["Ctrl/⌘ + Z / Y", "撤销 / 重做"],
  ["Ctrl/⌘ + C / X / V", "复制 / 剪切选区 / 装载粘贴（再点网格选落点）"],
  ["方向键", "区域移动工具：整块平移选区内容"],
  ["Ctrl + 拖动角点", "按 1:1 调整选区宽度和进深"],
  ["Shift + 拖动角点 / ↑↓", "只调整选区高度"],
  ["T", "素材工具：建筑顺时针旋转 90°"],
  ["G", "打开群系生成对话框"],
  ["B / F", "地形笔刷 / 洪水填充工具"],
  ["E", "橡皮擦：擦除建筑和植物"],
  ["Esc", "退出吸管 / 取消粘贴、目标格拾取与选择"],
  ["?", "开关本快捷键说明"],
]

export function HelpOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      role="dialog"
      aria-label="快捷键说明"
      onClick={onClose}
    >
      <div
        className="grid max-w-lg gap-3 rounded-xl border bg-card p-4 shadow-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="text-sm font-semibold">键盘快捷键</h2>
        <table className="text-xs text-muted-foreground">
          <tbody className="grid gap-1.5">
            {ROWS.map(([keys, description]) => (
              <tr key={keys} className="grid grid-cols-[150px_1fr] gap-2">
                <td className="font-mono text-foreground">{keys}</td>
                <td>{description}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="justify-self-end">
          <Button variant="outline" size="xs" onClick={onClose}>
            关闭
          </Button>
        </div>
      </div>
    </div>
  )
}
