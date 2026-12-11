import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

function userDataRoot() {
  const home = homedir()
  let dataHome
  switch (process.platform) {
    case "darwin":
      dataHome = join(home, "Library", "Application Support")
      break
    case "win32":
      dataHome = process.env.APPDATA || join(home, "AppData", "Roaming")
      break
    default:
      dataHome = process.env.XDG_DATA_HOME || join(home, ".local", "share")
  }
  return join(dataHome, "pixel_world", "game-archive")
}

export function defaultDatabasePath() {
  const root = userDataRoot()
  const database = join(root, "projects.json")
  if (existsSync(root)) return database

  const source = ["../server_data", "../.local", "../../tactics-studio/.local"]
    .map((path) => fileURLToPath(new URL(path, import.meta.url)))
    .find((path) => existsSync(join(path, "projects.json")))
  if (!source) return database

  // Copy beside the destination so a failed import cannot leave a partial database.
  mkdirSync(dirname(root), { recursive: true })
  const staging = mkdtempSync(join(dirname(root), ".game-archive-"))
  try {
    cpSync(source, staging, { recursive: true })
    renameSync(staging, root)
  } catch (error) {
    if (!["EEXIST", "ENOTEMPTY"].includes(error.code) || !existsSync(database)) throw error
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return database
}
