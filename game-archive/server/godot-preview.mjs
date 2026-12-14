import { spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ARCHIVE_ROOT = fileURLToPath(new URL("../", import.meta.url))
const BATTLE_SCENE = "res://scenes/Battle.tscn"
const STORY_SCENE = "res://scenes/StoryFlowPreview.tscn"
const EFFECT_SCENE = "res://scenes/ImmersiveStagePreview.tscn"
const MACOS_GODOT_APP = "/Applications/Godot.app/Contents/MacOS/Godot"

export function resolveGodotProject(directory = "..") {
  const root = resolve(ARCHIVE_ROOT, directory || "..")
  const nested = join(root, "game")
  return !existsSync(join(root, "project.godot")) && existsSync(join(nested, "project.godot")) ? nested : root
}

export function createGodotPreview({ gameRoot, godotBin, assetsRoot }) {
  return createPreviewLauncher({
    gameRoot, godotBin, scene: BATTLE_SCENE, snapshotName: "map.json", argument: "studio-map-preview",
    extraArgs: [`--studio-assets-root=${resolve(assetsRoot)}`],
  })
}

export function createGodotStoryPreview({ gameRoot, godotBin }) {
  return createPreviewLauncher({
    gameRoot, godotBin, scene: STORY_SCENE, snapshotName: "story.json", argument: "story-flow-preview",
  })
}

export function createGodotStagePreview({ gameRoot, godotBin, assetsRoot }) {
  return createPreviewLauncher({
    gameRoot, godotBin: resolveGodotBinary(godotBin), scene: EFFECT_SCENE, snapshotName: "stage.json",
    argument: "studio-stage-preview", extraArgs: [`--studio-assets-root=${resolve(assetsRoot)}`],
  })
}

// 特效预览：快照内嵌图集，无需 --studio-assets-root。
export function createGodotEffectPreview({ gameRoot, godotBin }) {
  return createPreviewLauncher({
    gameRoot, godotBin: resolveGodotBinary(godotBin), scene: EFFECT_SCENE, snapshotName: "effect.json",
    argument: "studio-effect-preview",
  })
}

// 启动期解析本机 Godot 可执行文件：显式配置（.env GODOT_BIN）优先；
// 未配置且 PATH 上无 godot 时，macOS 识别常见 .app 安装路径；都找不到则
// 兜底 "godot"（由 spawn 报 ENOENT，转成可读 503）。只读不写，不改用户环境。
export function resolveGodotBinary(godotBin) {
  if (godotBin) return godotBin
  const separator = process.platform === "win32" ? ";" : ":"
  const pathDirectories = (process.env.PATH ?? "").split(separator)
  if (pathDirectories.some((directory) => directory && existsSync(join(directory, "godot")))) return "godot"
  if (process.platform === "darwin" && existsSync(MACOS_GODOT_APP)) return MACOS_GODOT_APP
  return "godot"
}

function createPreviewLauncher({ gameRoot, godotBin, scene, snapshotName, argument, extraArgs = [] }) {
  return async function launchPreview(document) {
    if (!existsSync(join(gameRoot, "project.godot")) || !existsSync(join(gameRoot, scene.slice("res://".length)))) {
      throw new Error("找不到 Godot 工程或预览场景，请检查 STUDIO_GAME_ROOT。")
    }
    const directory = await mkdtemp(join(tmpdir(), "studio-godot-preview-"))
    const snapshot = join(directory, snapshotName)
    const cleanup = () => rm(directory, { recursive: true, force: true })
    try {
      await writeFile(snapshot, JSON.stringify(document), { mode: 0o600 })
      const child = spawn(godotBin || "godot", [
        "--path", gameRoot, scene, "--", `--${argument}=${snapshot}`, ...extraArgs,
      ], { cwd: gameRoot, detached: true, stdio: "ignore" })
      child.once("exit", () => void cleanup().catch((error) => console.warn(error.message)))
      await once(child, "spawn")
      child.unref()
    } catch (error) {
      await cleanup()
      if (error.code === "ENOENT" || error.code === "EACCES") {
        throw new Error("无法启动 Godot，请检查 PATH 或在 .env 中设置 GODOT_BIN。", { cause: error })
      }
      throw error
    }
  }
}
