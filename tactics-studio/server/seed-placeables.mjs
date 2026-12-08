// 固定战棋档案的可摆放地皮与植物。原生运行路径保持不变，入库/发布复用内容寻址。
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const TERRAIN_ROOT = fileURLToPath(new URL("./seed/terrain/", import.meta.url))
// 对齐 BattlefieldDoc.TERRAIN_CN；PNG 从 Godot 的内置方块预览导出。
const TERRAIN_NAMES = {
  plain: "平原", forest: "森林", mountain: "山地", water: "水域", fort: "要塞",
  village: "村庄", wall: "城墙", sand: "沙地", snow: "雪地", grass: "草地", rocky: "岩坡",
}
// 对齐 Godot 战棋地图编辑器的 BattlefieldDoc.PLANT_DIRS，不包含世界生态的其他目录。
const PLANT_GROUPS = { trees: "树木", plants: "植物", decorations: "装饰" }
const PLANT_NAMES = {
  broadleaf_tree: "阔叶树", pine_tree: "松树", birch_tree: "桦树", apple_tree: "苹果树",
  mossy_boulder_large: "大苔岩", mossy_boulder_small: "小苔岩",
  snowy_tree_stump: "积雪树桩", snowy_tree_stump_tall: "高积雪树桩",
}

function readPlaceable(path, { id, kind, name, image, tags }) {
  const bytes = readFileSync(path)
  if (bytes.length < 24 || bytes.subarray(0, 16).toString("hex") !== "89504e470d0a1a0a0000000d49484452") {
    throw new Error(`可摆放种子素材必须是 PNG: ${path}`)
  }
  return {
    id,
    bytes,
    label: kind === "terrain" ? "地皮素材" : "植物素材",
    descriptor: {
      id, kind, name, image, tags,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
      render: { mode: "full", pivot: { x: 0.5, y: 1 }, scale: 1, footprint: { w: 1, h: 1 } },
    },
  }
}

export function readSeedPlaceables(gameRoot) {
  const terrain = Object.entries(TERRAIN_NAMES).map(([key, name]) =>
    readPlaceable(join(TERRAIN_ROOT, `${key}.png`), {
      id: `terrain_${key}`, kind: "terrain", name,
      image: `seed/terrain/${key}.png`, tags: ["战棋内置", "地皮"],
    }),
  )
  const plants = Object.entries(PLANT_GROUPS).flatMap(([group, label]) => {
    const directory = join(gameRoot, "tiles", group)
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && entry.name.endsWith(".png"))
      .map((entry) => entry.name)
      .sort()
      .map((file) => {
        const key = file.slice(0, -4)
        const id = `plant_${group}_${key}`
        if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(id)) {
          throw new Error(`无法从植物文件名生成稳定的素材 ID: ${file}`)
        }
        return readPlaceable(join(directory, file), {
          id, kind: "plant", name: PLANT_NAMES[key] ?? key.replaceAll("_", " "),
          image: `res://tiles/${group}/${file}`, tags: ["战棋内置", label],
        })
      })
  })
  return [...terrain, ...plants]
}
