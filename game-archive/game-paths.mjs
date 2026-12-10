// Paths shared by archive Node code that reads from the sibling Godot project.
import { fileURLToPath } from "node:url"

export const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url))
export const GAME_ROOT = fileURLToPath(new URL("../game/", import.meta.url))
