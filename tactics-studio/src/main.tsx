import { createRoot } from "react-dom/client"
import { App } from "./App"
import { StudioRouterProvider } from "./router/studioRouter"
import "./index.css"

createRoot(document.getElementById("root")!).render(
  <StudioRouterProvider>
    <App />
  </StudioRouterProvider>,
)
