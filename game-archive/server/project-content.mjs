// project-content.mjs — P4 项目规则快照校验与归一化（发布侧，纯声明式，零副作用）。
//
// 契约源头（勿在此改规则，先改 Godot 侧再镜像）：
//   - scripts/core/game_content_context.gd:10-20 快照 schema（六表，缺表 = 用内置）；
//     :109 _validate_all 单表校验 + 跨表桥（equipment→professions、shop→items、
//     characters.class_defaults 闭环）。
//   - 单表规则镜像：professions.gd validate_context、skills.gd validate_context、
//     items.gd validate_context、equipment.gd validate_catalog/_validate_entry、
//     shop_catalog.gd _parse_catalog_impl、free_character_sheet.gd validate_registry。
//   - weapon_id→type、iconId "01".."53" 是客户端静态能力（weapons.gd / skill_icons.gd），
//     不注入快照，但发布校验仍按其白名单核对。
//
// 与 Godot 的两点刻意差异（发布收紧，见 plan §6.3）：
//   1) 角色图集 file：Godot 运行时允许 user:// 与本机绝对路径（单机调试语义）；
//      发布快照只接受 res:// 前缀（引用内置图集）或受控相对路径，且提供
//      manifestPaths 时必须在发布清单内可定位——禁止客户端绝对路径。
//   2) normalizeSnapshot 把五张规则表缺省回填为内置表（发布产物自包含，防内置表
//      后续版本漂移）；characters 表不回填——内置 registry 的 file 是相对名、
//      pack_dir 为空的注入语义无法自洽，快照缺该键时客户端按 Godot 语义回内置。
//
// 同 ID 不同值：快照条目覆盖内置同 ID 条目是合法语义（计划 §6.5 的 A/B 同名剧本），
// 各表校验只看快照表自身；表内 id 重复仍拒绝（与 Godot 一致）。
//
// 错误定位：所有校验返回 {ok, errors: [{path, message}]}，path 形如
// "equipment[2].allowed_professions[0]" / "characters.registry.characters.hero.file"。
import { skillRangeError, validateCondition, validateOnHit } from "../shared/battle_skill.mjs"
import { validateArea } from "../shared/skill_area.mjs"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { GAME_ROOT } from "../game-paths.mjs"

export const TABLE_ORDER = ["professions", "skills", "items", "equipment", "shop", "characters"]

const WEAPON_TYPES = ["sword", "lance", "axe", "bow", "anima", "dark", "staff"]
const MOVE_TYPES = ["foot", "armor", "cavalry", "flying"]
const SKILL_TYPES = ["damage", "heal", "aoe", "buff", "debuff"]
const SKILL_TARGET_TYPES = ["self", "ally", "enemy", "aoe_ally", "aoe_enemy"]
const ITEM_TYPES = ["consumable", "throwable", "equip", "buff"]
const ITEM_TARGETS = ["self", "ally", "enemy", "aoe_enemy"]
const ITEM_EFFECTS = ["heal_hp", "heal_mp", "damage", "buff", "cleanse", "equip"]
const EQUIP_SLOTS = ["weapon", "shield", "staff", "relic"]
// Unit.empty_stats() 十键去掉 mov = 可加成九键（equipment.gd _equippable_stat_keys）。
const EQUIP_STAT_KEYS = ["hp", "mp", "str", "mag", "skl", "spd", "luk", "def", "res"]
const GROWTH_KEYS = ["hp", "mp", "str", "mag", "skl", "spd", "luk", "def", "res"]
// weapons.gd WEAPONS 的 id→type（客户端静态能力，镜像仅供校验）。
const WEAPONS = {
	ironSword: "sword",
	steelSword: "sword",
	ironLance: "lance",
	ironAxe: "axe",
	ironBow: "bow",
	fire: "anima",
	heal: "staff",
}
const ICON_IDS = new Set(Array.from({ length: 53 }, (_, i) => String(i + 1).padStart(2, "0")))
const SHEET_EXTS = [".png", ".webp", ".jpg", ".jpeg"]

const BUILTIN_FILES = {
	professions: "data/professions.json",
	skills: "data/skills.json",
	items: "data/items.json",
	equipment: "data/equipment.json",
	shop: "data/shop.json",
	characters: "assets/character_art_registry.json",
}

function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isJsonInt(value) {
	return typeof value === "number" && Number.isInteger(value)
}

function nonEmptyString(value) {
	return typeof value === "string" && value !== ""
}

function str(value) {
	return typeof value === "string" ? value : ""
}

function err(path, message) {
	return { path, message }
}

// ---- 受控相对路径 ----------------------------------------------------------

// 发布快照内的资源定位：非空、POSIX 分隔、不以 / 开头、无盘符/scheme、
// 无 "." / ".." / 空段。res:// 前缀由调用方单独放行（内置引用）。
export function isControlledRelativePath(value) {
	if (!nonEmptyString(value) || value.includes("\\")) return false
	if (value.includes("://") || value.includes(":")) return false
	if (value.startsWith("/")) return false
	const segments = value.split("/")
	return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..")
}

function posixJoin(base, relative) {
	const base_ = base.endsWith("/") ? base.slice(0, -1) : base
	return `${base_}/${relative}`
}

// ---- 内置表 ----------------------------------------------------------------

// 读六张内置表（Godot 端 res://data/*.json + res://assets/character_art_registry.json）。
// characters 以注入形态返回 {registry, pack_dir: ""}（file 为相对名，仅作缺省回退参照，
// 不回填进发布快照）。读取/解析失败返回 {error, path}。
export function loadBuiltinTables(gameRoot = GAME_ROOT, provided = {}) {
	const tables = {}
	for (const [table, relative] of Object.entries(BUILTIN_FILES)) {
		if (table === "skills" && isPlainObject(provided.skills)) continue
		const path = join(gameRoot, relative)
		let parsed
		try {
			parsed = JSON.parse(readFileSync(path, "utf8"))
		} catch (error) {
			return { error: `读取内置${table}表失败：${error.message}`, path: relative }
		}
		if (!isPlainObject(parsed)) return { error: `内置${table}表必须是 JSON 对象`, path: relative }
		if (table === "characters") tables.characters = { registry: parsed, pack_dir: "" }
		else tables[table] = parsed
	}
	return { tables }
}

// ---- 单表校验（镜像各模块 validate_*）--------------------------------------

export function validateProfessions(config) {
	const errors = []
	if (!isPlainObject(config)) return { ok: false, errors: [err("professions", "必须是对象")] }
	const profs = config.professions
	if (!Array.isArray(profs) || profs.length === 0) {
		return { ok: false, errors: [err("professions.professions", "缺少非空 professions 数组")] }
	}
	const seen = new Set()
	profs.forEach((raw, i) => {
		if (!isPlainObject(raw)) {
			errors.push(err(`professions[${i}]`, "条目必须是对象"))
			return
		}
		const pid = str(raw.id)
		if (pid === "") {
			errors.push(err(`professions[${i}]`, "缺少 id"))
			return
		}
		if (seen.has(pid)) {
			errors.push(err(`professions[${i}]`, `id 重复 ${pid}`))
			return
		}
		seen.add(pid)
		if (!nonEmptyString(raw.name)) errors.push(err(`professions[${pid}].name`, "缺少 name"))
		if (!nonEmptyString(raw.title)) errors.push(err(`professions[${pid}].title`, "缺少 title"))
		if (!nonEmptyString(raw.image)) errors.push(err(`professions[${pid}].image`, "缺少 image"))
		if (!WEAPON_TYPES.includes(str(raw.weaponType))) {
			errors.push(err(`professions[${pid}].weaponType`, `未知值 ${str(raw.weaponType) || "(空)"}（合法: ${WEAPON_TYPES.join(", ")}）`))
		}
		if (!MOVE_TYPES.includes(str(raw.moveType))) {
			errors.push(err(`professions[${pid}].moveType`, `未知值 ${str(raw.moveType) || "(空)"}（合法: ${MOVE_TYPES.join(", ")}）`))
		}
		for (const key of ["hp", "power", "agility", "skl", "luk", "def", "res", "mov"]) {
			if (!isJsonInt(raw[key]) || raw[key] < 0) {
				errors.push(err(`professions[${pid}].${key}`, "必须是 >= 0 的整数"))
			}
		}
		const range = raw.attackRange
		const rangeOk =
			Array.isArray(range) && range.length === 2 && isJsonInt(range[0]) && isJsonInt(range[1]) && range[0] >= 1 && range[1] >= range[0]
		if (!rangeOk) errors.push(err(`professions[${pid}].attackRange`, "必须是 [min,max] 且 1 <= min <= max"))
		const growths = raw.growths
		if (growths !== undefined && !isPlainObject(growths)) {
			errors.push(err(`professions[${pid}].growths`, "必须是对象"))
		} else if (isPlainObject(growths)) {
			for (const [key, value] of Object.entries(growths)) {
				if (!GROWTH_KEYS.includes(key)) {
					errors.push(err(`professions[${pid}].growths.${key}`, `未知键（九键之外）`))
				} else if (!isJsonInt(value) || value < 0 || value > 100) {
					errors.push(err(`professions[${pid}].growths.${key}`, "必须是 0-100 整数"))
				}
			}
		}
	})
	const defId = str(config.defaultProfession) || "swordsman"
	if (!seen.has(defId)) errors.push(err("professions.defaultProfession", `'${defId}' 未定义于本表`))
	return { ok: errors.length === 0, errors }
}

export function validateSkills(config) {
	const errors = []
	if (!isPlainObject(config)) return { ok: false, errors: [err("skills", "必须是对象")] }
	const skills = config.skills
	if (Array.isArray(skills) && !skills.length && config.defaultSkill === "") return { ok: true, errors: [] }
	if (!Array.isArray(skills) || skills.length === 0) {
		return { ok: false, errors: [err("skills.skills", "缺少非空 skills 数组")] }
	}
	const seen = new Set()
	skills.forEach((raw, i) => {
		if (!isPlainObject(raw)) {
			errors.push(err(`skills[${i}]`, "条目必须是对象"))
			return
		}
		const sid = str(raw.id)
		if (sid === "") {
			errors.push(err(`skills[${i}]`, "缺少 id"))
			return
		}
		if (seen.has(sid)) {
			errors.push(err(`skills[${i}]`, `id 重复 ${sid}`))
			return
		}
		seen.add(sid)
		if (!nonEmptyString(raw.name)) errors.push(err(`skills[${sid}].name`, "缺少 name"))
		if (!nonEmptyString(raw.desc)) errors.push(err(`skills[${sid}].desc`, "缺少 desc"))
		const type = str(raw.type)
		if (!SKILL_TYPES.includes(type)) {
			errors.push(err(`skills[${sid}].type`, `未知值 ${type || "(空)"}（合法: ${SKILL_TYPES.join(", ")}）`))
		}
		if (!nonEmptyString(raw.element)) errors.push(err(`skills[${sid}].element`, "缺少 element"))
		if (raw.professionIds !== undefined && (!Array.isArray(raw.professionIds) || !raw.professionIds.every(nonEmptyString))) {
			errors.push(err(`skills[${sid}].professionIds`, "必须是职业 ID 数组"))
		}
		const conditionError = validateCondition(raw)
		if (conditionError) errors.push(err(`skills[${sid}].condition`, conditionError))
		const onHitError = validateOnHit(raw)
		if (onHitError) errors.push(err(`skills[${sid}].onHit`, onHitError))
		const areaError = validateArea(raw)
		if (areaError) errors.push(err(`skills[${sid}].areaShape`, areaError))
		if (!SKILL_TARGET_TYPES.includes(str(raw.targetType))) {
			errors.push(err(`skills[${sid}].targetType`, `未知值 ${str(raw.targetType) || "(空)"}（合法: ${SKILL_TARGET_TYPES.join(", ")}）`))
		}
		const rangeError = skillRangeError(raw)
		if (rangeError) errors.push(err(`skills[${sid}].range`, rangeError))
		for (const key of ["mpCost", "cooldown", "power"]) {
			if (!isJsonInt(raw[key]) || raw[key] < 0) errors.push(err(`skills[${sid}].${key}`, "必须是 >= 0 的整数"))
		}
		if (raw.hitBonus !== undefined && (!isJsonInt(raw.hitBonus) || raw.hitBonus < 0)) {
			errors.push(err(`skills[${sid}].hitBonus`, "必须是 >= 0 的整数"))
		}
		if (type === "buff" || type === "debuff") {
			if (!nonEmptyString(raw.stat)) errors.push(err(`skills[${sid}].stat`, `${type} 类技能必须提供 stat`))
			if (!isJsonInt(raw.buffTurns) || raw.buffTurns < 1) {
				errors.push(err(`skills[${sid}].buffTurns`, `${type} 类技能 buffTurns 必须是 >= 1 的整数`))
			}
			if (!isJsonInt(raw.buffValue) || raw.buffValue === 0) {
				errors.push(err(`skills[${sid}].buffValue`, `${type} 类技能 buffValue 必须是非零整数`))
			}
		}
	})
	const defId = str(config.defaultSkill)
	if (config.defaultSkill !== undefined && !seen.has(defId)) errors.push(err("skills.defaultSkill", `'${defId}' 未定义于本表`))
	return { ok: errors.length === 0, errors }
}

export function validateItems(config) {
	const errors = []
	if (!isPlainObject(config)) return { ok: false, errors: [err("items", "必须是对象")] }
	const items = config.items
	if (!Array.isArray(items) || items.length === 0) {
		return { ok: false, errors: [err("items.items", "缺少非空 items 数组")] }
	}
	const seen = new Set()
	items.forEach((raw, i) => {
		if (!isPlainObject(raw)) {
			errors.push(err(`items[${i}]`, "条目必须是对象"))
			return
		}
		const iid = str(raw.id)
		if (iid === "") {
			errors.push(err(`items[${i}]`, "缺少 id"))
			return
		}
		if (seen.has(iid)) {
			errors.push(err(`items[${i}]`, `id 重复 ${iid}`))
			return
		}
		seen.add(iid)
		if (!nonEmptyString(raw.name)) errors.push(err(`items[${iid}].name`, "缺少 name"))
		if (!nonEmptyString(raw.desc)) errors.push(err(`items[${iid}].desc`, "缺少 desc"))
		const type = str(raw.type)
		if (!ITEM_TYPES.includes(type)) {
			errors.push(err(`items[${iid}].type`, `未知值 ${type || "(空)"}（合法: ${ITEM_TYPES.join(", ")}）`))
		}
		if (!ITEM_TARGETS.includes(str(raw.target))) {
			errors.push(err(`items[${iid}].target`, `未知值 ${str(raw.target) || "(空)"}（合法: ${ITEM_TARGETS.join(", ")}）`))
		}
		const effect = str(raw.effect)
		if (!ITEM_EFFECTS.includes(effect)) {
			errors.push(err(`items[${iid}].effect`, `未知值 ${effect || "(空)"}（合法: ${ITEM_EFFECTS.join(", ")}）`))
		}
		if (raw.range !== undefined) {
			const range = raw.range
			const rangeOk =
				Array.isArray(range) && range.length === 2 && isJsonInt(range[0]) && isJsonInt(range[1]) && range[0] >= 0 && range[1] >= range[0]
			if (!rangeOk) errors.push(err(`items[${iid}].range`, "必须是 [min,max] 且 0 <= min <= max"))
		}
		for (const key of ["power", "uses"]) {
			if (raw[key] !== undefined && (!isJsonInt(raw[key]) || raw[key] < 0)) {
				errors.push(err(`items[${iid}].${key}`, "必须是 >= 0 的整数"))
			}
		}
		if (effect === "buff") {
			if (!nonEmptyString(raw.stat)) errors.push(err(`items[${iid}].stat`, "buff 类物品必须提供 stat"))
			if (!isJsonInt(raw.buffTurns) || raw.buffTurns < 1) {
				errors.push(err(`items[${iid}].buffTurns`, "buff 类物品 buffTurns 必须是 >= 1 的整数"))
			}
			if (!isJsonInt(raw.buffValue) || raw.buffValue === 0) {
				errors.push(err(`items[${iid}].buffValue`, "buff 类物品 buffValue 必须是非零整数"))
			}
		}
		if (type === "equip") {
			if (!nonEmptyString(raw.equipStat)) errors.push(err(`items[${iid}].equipStat`, "equip 类物品必须提供 equipStat"))
			if (!isJsonInt(raw.equipValue) || raw.equipValue === 0) {
				errors.push(err(`items[${iid}].equipValue`, "equip 类物品 equipValue 必须是非零整数"))
			}
		}
	})
	const defId = str(config.defaultItem) || "hpPotion"
	if (!seen.has(defId)) errors.push(err("items.defaultItem", `'${defId}' 未定义于本表`))
	return { ok: errors.length === 0, errors }
}

function professionEntries(professionsTable) {
	const profs = isPlainObject(professionsTable) ? professionsTable.professions : null
	const map = new Map()
	if (Array.isArray(profs)) {
		for (const raw of profs) {
			if (isPlainObject(raw) && str(raw.id) !== "") map.set(str(raw.id), raw)
		}
	}
	return map
}

// professionsTable：快照 professions 表或内置表（桥语义由 validateProjectContent 决定）。
// 镜像 equipment.gd validate_catalog：fail-fast（首个错误即返回，与 Godot 一致）。
export function validateEquipment(catalog, professionsTable) {
	if (!isPlainObject(catalog)) return { ok: false, errors: [err("equipment", "必须是对象")] }
	if (!isJsonInt(catalog.version) || catalog.version !== 1) {
		return { ok: false, errors: [err("equipment.version", `装备目录版本不支持：${JSON.stringify(catalog.version ?? null)}（当前 1）`)] }
	}
	const entries = catalog.equipment
	if (!Array.isArray(entries)) return { ok: false, errors: [err("equipment.equipment", "不是数组")] }
	const bridge = professionEntries(professionsTable)
	const seen = new Set()
	for (let i = 0; i < entries.length; i++) {
		const raw = entries[i]
		const where = `equipment[${i}]`
		if (!isPlainObject(raw)) return { ok: false, errors: [err(where, "不是对象")] }
		const id = str(raw.id)
		if (id.trim() === "") return { ok: false, errors: [err(`${where}.id`, "缺少 id")] }
		if (seen.has(id)) return { ok: false, errors: [err(`${where}.id`, `装备 id 重复：${id}`)] }
		if (!EQUIP_SLOTS.includes(str(raw.slot))) {
			return { ok: false, errors: [err(`${where}.slot`, `槽位非法：${str(raw.slot) || "(空)"}（固定四槽 ${EQUIP_SLOTS.join("/")}）`)] }
		}
		if (!nonEmptyString(raw.name) || str(raw.name).trim() === "") {
			return { ok: false, errors: [err(`${where}.name`, `装备 ${id} 缺少 name`)] }
		}
		const stats = raw.stats
		if (!isPlainObject(stats) || Object.keys(stats).length === 0) {
			return { ok: false, errors: [err(`${where}.stats`, `装备 ${id} stats 必须是非空对象`)] }
		}
		for (const [key, value] of Object.entries(stats)) {
			if (!EQUIP_STAT_KEYS.includes(key)) {
				return { ok: false, errors: [err(`${where}.stats.${key}`, `装备 ${id} 属性 ${key} 不可加成（九键子集，不含 mov）`)] }
			}
			if (!isJsonInt(value) || value < 1) {
				return { ok: false, errors: [err(`${where}.stats.${key}`, `装备 ${id} 加成 ${key} 必须是 >=1 的整数：${JSON.stringify(value)}`)] }
			}
		}
		if (!Array.isArray(raw.allowed_professions)) {
			return { ok: false, errors: [err(`${where}.allowed_professions`, `装备 ${id} allowed_professions 不是数组`)] }
		}
		for (let j = 0; j < raw.allowed_professions.length; j++) {
			const pid = str(raw.allowed_professions[j])
			if (!bridge.has(pid)) {
				return { ok: false, errors: [err(`${where}.allowed_professions[${j}]`, `装备 ${id} 授权未知职业：${pid}`)] }
			}
		}
		const slot = str(raw.slot)
		const hasWeaponKey = Object.hasOwn(raw, "weapon_id")
		if (slot === "weapon" || slot === "staff") {
			if (!hasWeaponKey) {
				return { ok: false, errors: [err(`${where}.weapon_id`, `${slot} 槽装备 ${id} 缺少 weapon_id`)] }
			}
			const weaponId = str(raw.weapon_id)
			if (!Object.hasOwn(WEAPONS, weaponId)) {
				return { ok: false, errors: [err(`${where}.weapon_id`, `${slot} 槽装备 ${id} 引用未知武器：${weaponId}`)] }
			}
			if (raw.allowed_professions.length === 0) {
				return { ok: false, errors: [err(`${where}.allowed_professions`, `${slot} 槽装备 ${id} 必须声明 allowed_professions（通用武器绕过类型一致性）`)] }
			}
			const wtype = WEAPONS[weaponId]
			if (slot === "weapon" && wtype === "staff") {
				return { ok: false, errors: [err(`${where}.weapon_id`, `weapon 槽装备 ${id} 不得收 staff 类型武器（治疗杖走 staff 槽）`)] }
			}
			if (slot === "staff" && wtype !== "staff") {
				return { ok: false, errors: [err(`${where}.weapon_id`, `staff 槽装备 ${id} 的武器不是 staff 类型：${weaponId}`)] }
			}
			for (let j = 0; j < raw.allowed_professions.length; j++) {
				const pid = str(raw.allowed_professions[j])
				const prof = bridge.get(pid)
				if (!isPlainObject(prof) || str(prof.weaponType) !== wtype) {
					return { ok: false, errors: [err(`${where}.allowed_professions[${j}]`, `装备 ${id} 授权职业 ${pid} 的武器类型与 ${weaponId} 不一致`)] }
				}
			}
		} else if (hasWeaponKey) {
			return { ok: false, errors: [err(`${where}.weapon_id`, `非 weapon/staff 槽装备 ${id} 不得携带 weapon_id`)] }
		}
		const iconId = str(raw.iconId)
		if (iconId === "" || !ICON_IDS.has(iconId)) {
			return { ok: false, errors: [err(`${where}.iconId`, `装备 ${id} iconId 非法：${iconId}`)] }
		}
		if (!nonEmptyString(raw.acquisition) || str(raw.acquisition).trim() === "") {
			return { ok: false, errors: [err(`${where}.acquisition`, `装备 ${id} 缺少 acquisition`)] }
		}
		seen.add(id)
	}
	return { ok: true, errors: [] }
}

// itemsTable：快照 items 表或内置表。镜像 shop_catalog.gd _parse_catalog_impl：fail-fast。
export function validateShop(shop, itemsTable) {
	if (!isPlainObject(shop)) return { ok: false, errors: [err("shop", "必须是对象")] }
	if (!isJsonInt(shop.version) || shop.version !== 1) {
		return { ok: false, errors: [err("shop.version", `商店配置版本不支持：${JSON.stringify(shop.version ?? null)}（支持 1）`)] }
	}
	const stock = shop.stock
	if (!Array.isArray(stock)) return { ok: false, errors: [err("shop.stock", "商店配置 stock 必须是数组")] }
	const known = new Set()
	const rawItems = isPlainObject(itemsTable) && Array.isArray(itemsTable.items) ? itemsTable.items : []
	for (const raw of rawItems) {
		if (isPlainObject(raw) && str(raw.id) !== "") known.add(str(raw.id))
	}
	const seen = new Set()
	for (let i = 0; i < stock.length; i++) {
		const raw = stock[i]
		const where = `shop.stock[${i}]`
		if (!isPlainObject(raw)) return { ok: false, errors: [err(where, "必须是对象")] }
		const itemId = str(raw.id)
		if (itemId === "") return { ok: false, errors: [err(`${where}.id`, "缺少 id")] }
		if (!known.has(itemId)) return { ok: false, errors: [err(`${where}.id`, `引用未知物品：${itemId}`)] }
		if (seen.has(itemId)) return { ok: false, errors: [err(`${where}.id`, `id 重复：${itemId}`)] }
		seen.add(itemId)
		if (!isJsonInt(raw.price) || raw.price < 0) {
			return { ok: false, errors: [err(`${where}.price`, `（${itemId}）price 必须是 >= 0 的整数`)] }
		}
		const limit = raw.limit_per_clear === undefined ? 0 : raw.limit_per_clear
		if (!isJsonInt(limit) || limit < 0) {
			return { ok: false, errors: [err(`${where}.limit_per_clear`, `（${itemId}）limit_per_clear 必须是 >= 0 的整数`)] }
		}
	}
	return { ok: true, errors: [] }
}

// 角色图集注册表。发布收紧：file 只接受 res://（内置引用）或受控相对路径；
// 相对路径时 pack_dir 必须非空且自身受控；提供 manifestPaths（发布 files 的 path
// 集合）时 join(pack_dir, file) 必须可在清单内定位。收集式返回全部错误。
export function validateCharacters(entry, { manifestPaths } = {}) {
	const errors = []
	if (!isPlainObject(entry)) return { ok: false, errors: [err("characters", "必须是对象 {registry, pack_dir}")] }
	const registry = entry.registry
	if (!isPlainObject(registry)) return { ok: false, errors: [err("characters.registry", "缺少 registry 对象")] }
	const characters = registry.characters
	if (!isPlainObject(characters) || Object.keys(characters).length === 0) {
		return { ok: false, errors: [err("characters.registry.characters", "缺少非空 characters 对象")] }
	}
	const packDir = str(entry.pack_dir)
	if (packDir !== "" && !isControlledRelativePath(packDir)) {
		errors.push(err("characters.pack_dir", `必须是受控相对路径（禁止绝对路径、.. 与盘符）：${packDir}`))
	}
	const manifest = manifestPaths instanceof Set ? manifestPaths : null
	for (const [cid, raw] of Object.entries(characters)) {
		const where = `characters.registry.characters.${cid}`
		if (!isPlainObject(raw)) {
			errors.push(err(where, "条目必须是对象"))
			continue
		}
		const file = str(raw.file)
		if (file === "") {
			errors.push(err(`${where}.file`, "缺少 file"))
			continue
		}
		const lower = file.toLowerCase()
		if (!SHEET_EXTS.some((ext) => lower.endsWith(ext))) {
			errors.push(err(`${where}.file`, `file 必须是 ${SHEET_EXTS.join("/")} 图像`))
			continue
		}
		if (file.startsWith("res://")) continue // 内置图集引用，无需打包
		if (file.includes("://") || file.startsWith("/") || file.includes("\\") || file.includes(":")) {
			errors.push(err(`${where}.file`, `发布快照禁止客户端绝对路径或带 scheme 的引用：${file}`))
			continue
		}
		if (!isControlledRelativePath(file)) {
			errors.push(err(`${where}.file`, `必须是受控相对路径（禁止 ..、前导 / 与盘符）：${file}`))
			continue
		}
		if (packDir === "") {
			errors.push(err(`${where}.file`, "file 为相对路径时必须提供 pack_dir"))
			continue
		}
		if (manifest && !manifest.has(posixJoin(packDir, file))) {
			errors.push(err(`${where}.file`, `图集未包含在发布清单内：${posixJoin(packDir, file)}`))
		}
	}
	const defaults = registry.class_defaults
	if (defaults !== undefined && defaults !== null) {
		if (!isPlainObject(defaults)) {
			errors.push(err("characters.registry.class_defaults", "必须是对象"))
		} else {
			for (const [klass, target] of Object.entries(defaults)) {
				if (!Object.hasOwn(characters, str(target))) {
					errors.push(err(`characters.registry.class_defaults.${klass}`, `悬空引用 ${str(target)}（不在 characters 内）`))
				}
			}
		}
	}
	return { ok: errors.length === 0, errors }
}

// ---- 归一化 + 整体校验 -----------------------------------------------------

// 缺表回退：五张规则表回填内置（发布产物自包含）；characters 仅快照提供时保留
// （pack_dir 缺省补 ""；快照缺该键 = 客户端回内置，见文件头差异说明 2）。
// 返回 {snapshot, sources}；sources[table] = "snapshot" | "builtin" | "absent"。
export function normalizeSnapshot(snapshot, builtinTables) {
	const sources = {}
	const normalized = {}
	for (const table of TABLE_ORDER) {
		if (table === "characters") {
			if (isPlainObject(snapshot?.characters)) {
				normalized.characters = { ...snapshot.characters, pack_dir: str(snapshot.characters.pack_dir) }
				sources.characters = "snapshot"
			} else {
				sources.characters = "absent"
			}
			continue
		}
		if (isPlainObject(snapshot?.[table])) {
			normalized[table] = structuredClone(snapshot[table])
			sources[table] = "snapshot"
		} else {
			normalized[table] = structuredClone(builtinTables[table])
			sources[table] = "builtin"
		}
	}
	return { snapshot: normalized, sources }
}

// 整体校验（game_content_context._validate_all 的发布侧镜像）：
//   1) 快照必须是对象且顶层键 ∈ TABLE_ORDER（发布数据必须可被客户端完全理解）；
//   2) 逐表校验（跨表桥绑快照表，缺表绑内置——与 Godot 桥语义一致）；
//   3) characters 图集按发布收紧规则校验。
// builtin 缺省时自动 loadBuiltinTables()。返回 {ok, errors, snapshot, sources}；
// snapshot 为归一化后的完整快照（校验失败时 snapshot 仍返回，供调用方诊断，
// 与 Godot prepare() 失败返回空快照不同——发布侧需要错误上下文）。
export function validateProjectContent(snapshot, { builtin, manifestPaths } = {}) {
	const errors = []
	if (!isPlainObject(snapshot)) {
		return { ok: false, errors: [err("", "项目内容快照必须是对象")], snapshot: null, sources: null }
	}
	for (const key of Object.keys(snapshot)) {
		if (!TABLE_ORDER.includes(key)) {
			errors.push(err(key, `未知顶层键（支持 ${TABLE_ORDER.join(" / ")}）`))
		} else if (!isPlainObject(snapshot[key])) {
			errors.push(err(key, "规则表必须是对象"))
		}
	}
	let builtinTables = builtin
	if (!builtinTables) {
		const loaded = loadBuiltinTables(GAME_ROOT, snapshot)
		if (loaded.error) return { ok: false, errors: [err("builtin", loaded.error)], snapshot: null, sources: null }
		builtinTables = loaded.tables
	}
	const { snapshot: normalized, sources } = normalizeSnapshot(snapshot, builtinTables)
	for (const table of ["professions", "skills", "items"]) {
		if (sources[table] !== "snapshot") continue
		const check =
			table === "professions" ? validateProfessions(normalized[table]) : table === "skills" ? validateSkills(normalized[table]) : validateItems(normalized[table])
		errors.push(...check.errors)
	}
	// 桥语义：快照有 professions/items 时绑快照，否则绑内置（Godot _equipment_prof_bridge / _shop_item_lookup）。
	if (sources.equipment === "snapshot") {
		const bridgeTable = sources.professions === "snapshot" ? normalized.professions : builtinTables.professions
		errors.push(...validateEquipment(normalized.equipment, bridgeTable).errors)
	}
	if (sources.shop === "snapshot") {
		const itemsTable = sources.items === "snapshot" ? normalized.items : builtinTables.items
		errors.push(...validateShop(normalized.shop, itemsTable).errors)
	}
	if (sources.characters === "snapshot") {
		errors.push(...validateCharacters(normalized.characters, { manifestPaths }).errors)
	}
	return { ok: errors.length === 0, errors, snapshot: normalized, sources }
}
