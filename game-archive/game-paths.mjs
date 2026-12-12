// Repository paths shared by archive Node code.
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url))
export const GAME_ROOT = fileURLToPath(new URL("../game/", import.meta.url))

// On-disk source for the built-in project, independent of the server database override.
export const FIXED_PROJECT_ID = "2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a"
export const BUILTIN_PROJECT_ROOT = fileURLToPath(new URL(`./game_data/projects/${FIXED_PROJECT_ID}`, import.meta.url))
export const BUILTIN_CONTENT_ROOT = join(BUILTIN_PROJECT_ROOT, "content")
export const BUILTIN_TERRAIN_ROOT = join(BUILTIN_PROJECT_ROOT, "terrain")
