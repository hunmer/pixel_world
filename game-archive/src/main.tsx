import { createRoot } from "react-dom/client"
import { App } from "./App"
import { DevInspector } from "./components/dev-inspector"
import { StudioRouterProvider } from "./router/studioRouter"
import "./index.css"

createRoot(document.getElementById("root")!).render(
  <StudioRouterProvider>
    <App />
    {/* 开发态源码定位器：生产构建整体不渲染 */}
    <DevInspector />
  </StudioRouterProvider>,
)
