import { spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ARCHIVE_ROOT = fileURLToPath(new URL("../", import.meta.url))
const BATTLE_SCENE = "res://scenes/Battle.tscn"

export function resolveGodotProject(directory = "..") {
  const root = resolve(ARCHIVE_ROOT, directory || "..")
  const nested = join(root, "game")
  return !existsSync(join(root, "project.godot")) && existsSync(join(nested, "project.godot")) ? nested : root
}

export function createGodotPreview({ gameRoot, godotBin, assetsRoot }) {
  return async function launchMapPreview(document) {
    if (!existsSync(join(gameRoot, "project.godot")) || !existsSync(join(gameRoot, "scenes", "Battle.tscn"))) {
      throw new Error("找不到 Godot 工程或战场场景，请检查 STUDIO_GAME_ROOT。")
    }
    const directory = await mkdtemp(join(tmpdir(), "studio-godot-preview-"))
    const snapshot = join(directory, "map.json")
    const cleanup = () => rm(directory, { recursive: true, force: true })
    try {
      await writeFile(snapshot, JSON.stringify(document), { mode: 0o600 })
      const child = spawn(godotBin || "godot", [
        "--path", gameRoot, BATTLE_SCENE, "--",
        `--studio-map-preview=${snapshot}`, `--studio-assets-root=${resolve(assetsRoot)}`,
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
