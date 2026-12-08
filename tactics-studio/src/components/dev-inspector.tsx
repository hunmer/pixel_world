import { useState } from "react"
import { Inspector } from "react-dev-inspector"
import { MousePointer2 } from "lucide-react"

/**
 * 开发态组件源码定位器（移植自 flow_spaces apps/web/src/components/layout/dev-inspector.tsx）。
 *
 * tactics-studio 的 @vitejs/plugin-react v6 已移除 babel 选项，无法注入
 * data-inspector-* 属性，因此走 fiber `_debugSource` 通道（React dev 运行时
 * 由 oxc jsxDev 注入 __source）：点击元素向上定位到渲染组件的源码位置，
 * 经库默认流程 gotoServerEditor 请求 dev server 的编辑器端点打开编辑器
 * （端点名由 react-dev-utils/launchEditorEndpoint 决定，现为
 * /__open-stack-frame-in-editor）。
 *
 * 依赖 vite.config.ts 中 inspectorServer() 挂载的 launchEditorMiddleware。
 *
 * 使用：右下角鼠标按钮切换，或热键 Mac: Ctrl+Shift+Cmd+C / 其他: Ctrl+Shift+Alt+C，
 * Esc 退出。生产构建（NODE_ENV !== "development"）整体不渲染。
 */

export function DevInspector() {
  const [active, setActive] = useState(false)

  if (process.env.NODE_ENV !== "development") return null

  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
  const inspectorKeys = isMac
    ? ["Ctrl", "Shift", "Command", "C"]
    : ["Ctrl", "Shift", "Alt", "C"]
  const hotkey = inspectorKeys.join(" + ")

  return (
    <>
      <Inspector
        keys={inspectorKeys}
        active={active}
        onActiveChange={setActive}
      />
      <button
        type="button"
        // Radix Dialog 遮罩层会盖住页面，最高 z-index 保证定位入口始终可点。
        data-react-aria-top-layer=""
        onClick={() => setActive((value) => !value)}
        aria-pressed={active}
        title={`Inspect React component source (${hotkey})`}
        className="fixed bottom-3 right-3 z-[2147483647] flex h-8 w-8 items-center justify-center rounded border border-border bg-background shadow hover:bg-muted"
      >
        <MousePointer2 className={active ? "text-primary" : "text-muted-foreground"} size={16} />
      </button>
    </>
  )
}
