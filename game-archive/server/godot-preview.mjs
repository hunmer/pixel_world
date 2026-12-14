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
