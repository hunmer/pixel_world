import { fileURLToPath, URL } from "node:url"
import { transformAsync } from "@babel/core"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { inspectorServer } from "@react-dev-inspector/vite-plugin"
import inspectorBabelPlugin from "./inspector-babel-plugin"

// dev-only：在 plugin-react (oxc) 转换前，向项目内 tsx/jsx 的 JSX 根元素
// 注入 data-inspector-relative-path/line/column 属性。React 19.3 已移除
// fiber._debugSource，react-dev-inspector 的 fiber 通道失效，属性通道
// （getCodeInfoFromProps）是唯一可用来源。只注入、不做语法转换，输出仍是 JSX，
// 交给 plugin-react 继续处理；enforce:"pre" 保证先于 plugin-react 执行。
const inspectorInject = (): Plugin => ({
  name: "game-archive-inspector-inject",
  enforce: "pre",
  apply: "serve",
  async transform(code, id) {
    if (!/\.[jt]sx($|\?)/.test(id) || id.includes("node_modules")) return
    const result = await transformAsync(code, {
      babelrc: false,
      configFile: false,
      filename: id,
      parserOpts: {
        plugins: /\.tsx?($|\?)/.test(id) ? ["typescript", "jsx"] : ["jsx"],
      },
      plugins: [[inspectorBabelPlugin, { excludes: [/[\\/]node_modules[\\/]/] }]],
      sourceMaps: true,
    })
    if (!result?.code) return
    return { code: result.code, map: result.map }
  },
})

try {
  process.loadEnvFile(fileURLToPath(new URL("./.env", import.meta.url)))
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
}
const apiTarget = `http://127.0.0.1:${process.env.STUDIO_PORT ?? 4318}`

export default defineConfig({
  plugins: [
    react(),
    inspectorInject(),
    tailwindcss(),
    // dev-inspector（组件源码定位）服务端：dev server 挂载 launchEditorMiddleware，
    // 前端 gotoServerEditor 请求 /__open-stack-frame-in-editor（端点名由
    // react-dev-utils/launchEditorEndpoint 常量决定，前后端共享、自洽）打开编辑器。
    // configureServer 仅 dev server 生效，生产构建不受影响。
    inspectorServer(),
  ],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: ["react", "react-dom"],
  },
  server: {
    fs: {
      allow: [
        fileURLToPath(new URL("../tools/weapon_equip/assets/", import.meta.url)),
        fileURLToPath(new URL("../tools/weapon_equip/weapon_attach_data.json", import.meta.url)),
        fileURLToPath(new URL("./", import.meta.url)),
        fileURLToPath(new URL("../game/data/professions.json", import.meta.url)),
        fileURLToPath(new URL("../game/shaders/forest_stage_wind.gdshader", import.meta.url)),
        fileURLToPath(new URL("../game/shaders/flower_meadow_wind.gdshader", import.meta.url)),
        fileURLToPath(new URL("../game/tiles/plants/grass_tuft_lush.png", import.meta.url)),
        fileURLToPath(new URL("../game/data/battle_stages.json", import.meta.url)),
        fileURLToPath(new URL("../game/data/skills.json", import.meta.url)),
      ],
    },
    proxy: {
      "/api/v1/changes": { target: apiTarget, ws: true },
      "/api": apiTarget,
    },
  },
})
