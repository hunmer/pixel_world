/**
 * 战场草稿文档的共享校验与纯编辑 API。
 *
 * 一个 battlefield 草稿是一个普通 JSON 对象（来自编辑器保存或服务端存储），核心字段：
 * - `rows`: 字符画数组（如 `["...", ".f."]`），每字符经 `legend` 解析为地形 id；
 * - `map`: 二维地形 id 数组，或每行空格分隔的地形 id 字符串（如 `"plain forest"`）；
 *   `rows` 与 `map` 同时存在时以 `rows` 为准（`map` 原样保留，不参与解析）；
 * - `legend`: 自定义字形 → 地形 id 映射（可选，覆盖默认表）；
 * - `playerUnits` / `enemyUnits`: 单位数组（class 必填或 characterId，坐标整数）；
 * - `victory`: 胜利条件（rout / defend_turns / seize / defeat_boss）；
 * - `block_layout` / `buildings` / `user_assets`: 建筑相关字段（保留字段，不校验细节）。
 *
 * 所有编辑函数都是**纯函数**：返回新文档，绝不修改输入；未被编辑的数组与嵌套对象
 * 与输入共享引用（浅共享、路径级拷贝）。任何校验失败都抛 {@link BattlefieldError}，
 * 其 `path` 字段可直接用于 HTTP 400 的错误定位。
 *
 * 与 Godot 侧 `scripts/core/battlefield_loader.gd` 同口径：地形字符表、非站立地形、
 * 单位落点/胜利条件校验、错误消息语义均保持一致。
 */

/** 校验错误：`path` 是错误在文档中的定位（如 `"enemyUnits[0].x"`），空串表示文档顶层。 */
export class BattlefieldError extends Error {
  /** 错误发生位置（文档路径），如 `"map[2][3]"`、`"rows[1]"`、`"playerUnits[0].class"`、`""`。 */
  path: string
  constructor(message: string, path?: string)
}

/** 战棋可用地形 id（11 种），与 `battlefield_loader.gd` 的 `TERRAINS` 同表。 */
export const TERRAIN_IDS: ReadonlyArray<
  "plain" | "forest" | "mountain" | "water" | "fort" | "village" | "wall" | "sand" | "snow" | "grass" | "rocky"
>

/** 地形 id → 中文名。 */
export const TERRAIN_CN: Readonly<Record<string, string>>

/** 默认地形字形表（13 键：`". f # ~ m F v s S g p r w"` → 地形 id）。 */
export const DEFAULT_LEGEND: Readonly<Record<string, string>>

/** `inspectBattlefield` 的结果。 */
export interface BattlefieldInspection {
  /** `grid[y][x]` 的地形 id 矩阵（`rows` 或 `map` 解析结果）。 */
  grid: string[][]
  /** 未知字段/被忽略内容的警告（中文，供编辑器提示；不影响 200 响应）。 */
  warnings: string[]
  /** `true` 表示文档带显式 `block_layout`（建筑地块层），地形只读，`setTerrain` 将报错。 */
  terrainReadOnly: boolean
}

/**
 * 校验战场草稿文档。
 *
 * 成功返回网格与警告摘要；校验失败抛 `BattlefieldError`（`path` 定位、中文消息）。
 * 严格模式：`playerUnits` / `enemyUnits` 各至少 1 人、落点不重叠且不在非站立地形上、
 * `victory` / `defeat` 字段合法。不设尺寸上限（线性解析，6000 宽大图同样支持）。
 */
export function inspectBattlefield(document: unknown, options?: { allowEmptySides?: boolean }): BattlefieldInspection

/**
 * 设置格子地形（纯函数：返回新文档，输入不变）。
 *
 * `rows` 文档在目标行内原位替换字形（必要时把目标地形铸入 `legend`）；
 * `map` 字符串行在保留空格布局的前提下替换 token；`map` 矩阵返回新的行数组。
 * 目标已是该地形时返回原文档引用（no-op）。文档带 `block_layout` 时报
 * `BattlefieldError`（path `"block_layout"`，地形只读）。
 *
 * @param document 战场草稿（须有 `rows` 或 `map`）。
 * @param x 列坐标（0 起，整数）。
 * @param y 行坐标（0 起，整数）。
 * @param terrain 地形 id（见 {@link TERRAIN_IDS}）。
 * @param options.allowWithBlockLayout 编辑器内核解锁显式 block_layout 的地形编辑
 *   （map_editor.gd 移植：画笔/填充需要），默认 false 保持只读语义。
 * @throws {@link BattlefieldError} 坐标越界（path `"x"` / `"y"`）、地形未知（path `"terrain"`）。
 */
export function setTerrain(
  document: object,
  x: number,
  y: number,
  terrain: string,
  options?: { allowWithBlockLayout?: boolean },
): object

/** 地形默认站立层（对照 Godot battlefield_renderer.gd TERRAIN_STYLES.height；未知按 plain=2）。 */
export const TERRAIN_STAND_LEVELS: Readonly<Record<string, number>>

/** block_layout 高度契约（同 scripts/core/block_layout.gd）。 */
export const BLOCK_LAYOUT_MIN_Z: 0
export const BLOCK_LAYOUT_MAX_Z: 16

/** 读取地形默认站立层；未知地形按 plain=2 兜底。 */
export function terrainStandLevel(terrainId: string): number
export type BlockLayoutLike = { default_z?: number; cells?: Array<{ x: number; y: number; z: number; empty?: boolean }> }
export function blockLayoutLevelAt(layout: BlockLayoutLike, x: number, y: number): number
export function isBlockCellEmpty(layout: BlockLayoutLike | null | undefined, x: number, y: number): boolean

/** 地形是否可站人（water/wall 不可；与 Godot _is_standable 同口径）。 */
export function isStandableTerrain(terrainId: string): boolean

/**
 * 只读地形网格：{ grid, width, height, shape }（rows/map 解析结果，shape 为
 * "rows" | "map-array" | "map-string"）。不校验单位、只解析地形；编辑器内核
 * （paintOps/regionOps）用它与 setTerrain 的 allowWithBlockLayout 组合
 * 驱动区域级编辑。
 */
export function terrainGrid(document: object): {
  grid: string[][]
  width: number
  height: number
  shape: "rows" | "map-array" | "map-string"
}

/**
 * 反查地形的主字形（合并图例第一个映射键；无映射时铸新单字符并返回
 * 写入新键的 legend 浅拷贝）。画布整批重建（canvasResize.mjs）复用。
 */
export function glyphForTerrain(
  document: object,
  terrain: { legend: Record<string, string> },
  terrainId: string,
): { glyph: string; legend?: Record<string, string> }

/**
 * 隐式高度地图升级为显式 block_layout（每格 z 取地形默认站立层）；
 * 已显式返回原引用（幂等）。
 */
export function ensureBlockLayout(document: object): object

/**
 * 设置显式 block_layout 中某格独立高度（set_z 语义：同值原引用、未命中 append）。
 * 隐式地图抛错（先 ensureBlockLayout）；z 限 0..16、坐标界内。
 */
export function setBlockHeight(document: object, x: number, y: number, z: number): object
export function clearBlockCell(document: object, x: number, y: number): object

/**
 * 设置地块贴图覆盖（tile_overrides，key "x,y" → { asset_id }）。
 * assetId 为 null 时删除该格覆盖；贴图与地形通行独立，不动 rows/map。
 */
export function setTileOverride(document: object, x: number, y: number, assetId: string | null): object

/**
 * 追加一个单位（纯函数：新条目追加到目标阵营数组末尾，其余内容共享引用）。
 *
 * 新条目只写 `class` 与 `x` / `y` 三键（与编辑器保存口径一致；名字、等级等由调用方
 * 决定是否补充）。宽容模式：阵营字段缺失时视为空数组并创建，便于从零搭草稿；
 * 落点校验与 `inspectBattlefield` 相同（越界 / 与既有单位重叠 / 不可站立地形都会报错）。
 *
 * @param side 目标阵营，`"playerUnits"` 或 `"enemyUnits"`。
 * @param classId 职业 id（非空字符串，对应 Godot 职业表）。
 * @throws {@link BattlefieldError} path `"side"` / `"classId"` / `"x"` / `"y"`，或落点
 *   `"playerUnits[i]"` / `"enemyUnits[i]"` / `"rows[y]"` / `"map[y][x]"`。
 */
export function placeUnit(document: object, side: "playerUnits" | "enemyUnits" | "npcUnits", classId: string, x: number, y: number): object

/** 摆放植物素材引用：props 追加 {x, y, asset_id}（同格允许多株）。 */
export function placeProp(document: object, assetId: string, x: number, y: number): object
/** 删除第 index 个植物条目（0 起）；删空后移除 props 字段。 */
export function removeProp(document: object, index: number): object

/** 建筑素材占地表（asset_id → footprint；UI 从项目素材库构建）。 */
export interface BuildingFootprint {
  cells?: [number, number][]
  w: number
  h: number
}

/** 返回建筑实例按比例取整后的未旋转占地。 */
export function scaledBuildingFootprint(footprint: Partial<BuildingFootprint> | undefined, scale?: number): BuildingFootprint

export function buildingOccupiedCells(
  entry: { asset_id: string; x: number; y: number; rotation?: number; scale?: number },
  footprints?: Record<string, BuildingFootprint>,
): Array<[number, number]>

/** 摆放建筑入参（instance_id 省缺时自动生成 b1/b2…）。 */
export interface BuildingEntryInput {
  instanceId?: string
  assetId: string
  x: number
  y: number
  rotation?: number
  /** 实例缩放比例；省缺为 1，范围 0.5..4。 */
  scale?: number
}

export interface PlaceBuildingOptions {
  footprints?: { [assetId: string]: BuildingFootprint }
}

/** 摆放建筑（占地/重叠/越界网页侧整笔拒绝；interior 校验由 Godot 执行）。 */
export function placeBuilding(document: object, entry: BuildingEntryInput, options?: PlaceBuildingOptions): object
/** 按 instance_id 删除建筑；删空后移除 buildings 字段。 */
export function removeBuilding(document: object, instanceId: string): object
export function eraseScenery(document: object, keys: readonly string[], footprints: Record<string, BuildingFootprint>, lockedBuildingIds?: ReadonlySet<string>): object
/** 给单位附加/清除角色素材引用（unit.asset_id；null 删除）。换/清引用时连带删除该单位的 `dialogue_id`（对话组引用随角色失效）。 */
export function attachUnitAsset(
  document: object,
  side: "playerUnits" | "enemyUnits" | "npcUnits",
  index: number,
  assetId: string | null,
): object

/**
 * 移动既有单位（纯函数：只重写目标条目的 `x` / `y`，条目内其余字段与顺序保真）。
 *
 * 目标坐标与当前一致时返回原文档引用（no-op）。移动时豁免自身原占位（自旋合法）。
 *
 * @param side 单位所在阵营。
 * @param index 单位在阵营数组中的下标（0 起，整数）。
 * @throws {@link BattlefieldError} path `"index"` / `"x"` / `"y"`，或落点冲突路径
 *   （指向占位的既有单位或不可站立地形）。
 */
export function moveUnit(document: object, side: "playerUnits" | "enemyUnits" | "npcUnits", index: number, x: number, y: number): object

/**
 * 删除第 index 个单位（0 起，纯函数）。阵营缺省视为空数组（index 必为越界）；
 * 越界抛 `BattlefieldError`（path `"index"`）。删空后保留空数组（与 Godot
 * 单位表口径一致——「空阵营」是合法中间态，保存校验兜底）。
 */
export function removeUnit(document: object, side: "playerUnits" | "enemyUnits" | "npcUnits", index: number): object

/**
 * 更新单位元数据（纯函数，字段级）：`name` trim 非空写入（空串删除该键）、
 * `level` 夹取 1..9、`characterId` 非空写入、`isBoss` 写/删 `is_boss`、
 * `dialogueId` 非空写入 `dialogue_id`（固定对话组；`null` 删除该键回落自动匹配，省略不动）。
 * 同笔变更 `characterId` 且未提供 `dialogueId` 时，视为换角色并清除旧 `dialogue_id`
 * （避免指向新角色不存在的对话组）；同笔显式提供 `dialogueId` 则以调用方为准。
 * 全部字段与现值等价时返回原引用（no-op）。越界 index 抛错（path `"index"`）。
 */
export function setUnitMeta(
  document: object,
  side: "playerUnits" | "enemyUnits" | "npcUnits",
  index: number,
  meta: {
    name?: string
    level?: number
    characterId?: string
    isBoss?: boolean
    /** 固定对话组 id（写入 `dialogue_id`）；`null` 删除回落自动匹配；省略不修改。 */
    dialogueId?: string | null
  },
): object

/**
 * 设置或删除胜利条件（纯函数：字段级合并，不整对象替换）。
 *
 * 仅更新已知字段（`type` / `turns` / `cell`）并按新类型移除不再适用的已知字段
 * （如切换到 `rout` 会移除 `cell`）；原 `victory` 的未知字段（自定义备注等）
 * 原样保留、值共享引用；输入里的未知字段不写入（编辑面只认已知字段）。
 * 传入 `null` 删除整个 `victory` 字段（含未知字段）；与现有值等价（键序无关）
 * 时返回原引用。四种类型：`rout`（无附加字段）、`defend_turns`（`turns` ≥ 1）、
 * `seize`（`cell: [x, y]`，越界检查）、`defeat_boss`（要求敌方恰好 1 名 `is_boss` 单位）。
 *
 * @throws {@link BattlefieldError} path `"victory"` / `"victory.type"` / `"victory.turns"` /
 *   `"victory.cell"`，或 `"victory"`（defeat_boss 人数不符）。
 */
export function setVictory(document: object, victory: {
  type: "rout"
} | {
  type: "defend_turns"
  turns: number
} | {
  type: "seize"
  cell: [number, number]
} | {
  type: "defeat_boss"
} | null): object
