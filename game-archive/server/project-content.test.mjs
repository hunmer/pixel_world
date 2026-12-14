// project-content.test.mjs — P4 项目规则快照校验测试（node --test）。
// 覆盖：内置六表恒通过（契约锚，镜像 Godot 校验锚）、缺表回退归一化、
// 同 ID 不同值覆盖、坏跨表引用定位（equipment→professions、shop→items、
// class_defaults）、角色图集受控相对路径与发布清单可定位、fail-fast 与
// 枚举白名单、顶层未知键拒绝、自定义 gameRoot 的内置表加载失败定位。
import assert from "node:assert/strict"
import { mkdtemp, writeFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { existsSync } from "node:fs"
import { GAME_ROOT } from "../game-paths.mjs"

import {
	TABLE_ORDER,
	isControlledRelativePath,
	loadBuiltinTables,
	normalizeSnapshot,
	validateCharacters,
	validateEquipment,
	validateItems,
	validateProfessions,
	validateProjectContent,
	validateShop,
	validateSkills,
} from "./project-content.mjs"

const BUILTIN = loadBuiltinTables().tables

function validProfession(overrides = {}) {
	return {
		id: "testKnight",
		name: "测试骑士",
		title: "见习",
		hp: 30,
		power: 8,
		agility: 6,
		skl: 6,
		luk: 5,
		def: 7,
		res: 2,
		mov: 5,
		attackRange: [1, 1],
		weaponType: "sword",
		moveType: "foot",
		image: "testKnight.png",
		growths: { hp: 60, mp: 10, str: 40, mag: 0, skl: 40, spd: 45, luk: 30, def: 25, res: 15 },
		...overrides,
	}
}

function validSkill(overrides = {}) {
	return {
		id: "testBolt",
		name: "测试雷击",
		desc: "测试用",
		type: "damage",
		element: "anima",
		targetType: "enemy",
		range: [1, 2],
		mpCost: 5,
		cooldown: 0,
		power: 9,
		...overrides,
	}
}

function validItem(overrides = {}) {
	return {
		id: "testPotion",
		name: "测试药水",
		desc: "测试用",
		type: "consumable",
		target: "ally",
		effect: "heal_hp",
		power: 10,
		range: [0, 0],
		uses: 3,
		...overrides,
	}
}

function validEquipment(overrides = {}) {
	return {
		id: "testBlade",
		name: "测试之刃",
		slot: "weapon",
		stats: { str: 3 },
		allowed_professions: ["testKnight"],
		weapon_id: "ironSword",
		iconId: "01",
		acquisition: "shop",
		...overrides,
	}
}

const SNAP_PROFESSIONS = { defaultProfession: "testKnight", professions: [validProfession()] }
const SNAP_ITEMS = { defaultItem: "testPotion", items: [validItem()] }

// ---- 契约锚：内置表恒通过 --------------------------------------------------

test("内置六表可加载且全部通过镜像校验（契约锚）", () => {
	assert.ok(BUILTIN.professions && BUILTIN.skills && BUILTIN.items && BUILTIN.equipment && BUILTIN.shop && BUILTIN.characters)
	assert.equal(validateProfessions(BUILTIN.professions).ok, true)
	assert.equal(validateSkills(BUILTIN.skills).ok, true)
	assert.equal(validateItems(BUILTIN.items).ok, true)
	assert.equal(validateEquipment(BUILTIN.equipment, BUILTIN.professions).ok, true)
	assert.equal(validateShop(BUILTIN.shop, BUILTIN.items).ok, true)
	// 内置 registry 作为参照表不做发布校验（file 相对名 + pack_dir 空是客户端内置语义）。
	assert.ok(Object.keys(BUILTIN.characters.registry.characters).length > 0)
})

test("GAME_ROOT 定位同仓库 Godot 工程（内置表真实可读）", () => {
	assert.ok(existsSync(join(GAME_ROOT, "project.godot")))
})

// ---- normalizeSnapshot：缺表回退 -------------------------------------------

test("normalizeSnapshot 五张规则表缺省回填内置，characters 仅快照提供时保留", () => {
	const snapshot = { shop: { version: 1, stock: [{ id: "hpPotion", price: 1, limit_per_clear: 0 }] } }
	const { snapshot: normalized, sources } = normalizeSnapshot(snapshot, BUILTIN)
	assert.equal(sources.professions, "builtin")
	assert.equal(sources.skills, "builtin")
	assert.equal(sources.items, "builtin")
	assert.equal(sources.equipment, "builtin")
	assert.equal(sources.shop, "snapshot")
	assert.equal(sources.characters, "absent")
	assert.equal(Object.hasOwn(normalized, "characters"), false)
	assert.deepEqual(normalized.professions, BUILTIN.professions)
	// 回填是深拷贝，改归一化结果不污染内置表。
	normalized.shop.stock[0].price = 99
	assert.equal(snapshot.shop.stock[0].price, 1)
})

test("normalizeSnapshot 对 characters 补默认 pack_dir 并保留快照内容", () => {
	const registry = { characters: { hero: { file: "hero.png" } } }
	const { snapshot: normalized, sources } = normalizeSnapshot({ characters: { registry } }, BUILTIN)
	assert.equal(sources.characters, "snapshot")
	assert.deepEqual(normalized.characters.registry, registry)
	assert.equal(normalized.characters.pack_dir, "")
})

// ---- 整体校验：桥语义与跨表引用 ---------------------------------------------

test("validateProjectContent：空快照通过（全内置回退）并给出完整快照", () => {
	const result = validateProjectContent({}, { builtin: BUILTIN })
	assert.equal(result.ok, true)
	assert.deepEqual(result.errors, [])
	assert.deepEqual(result.snapshot.professions, BUILTIN.professions)
	assert.equal(result.snapshot.characters, undefined)
	assert.equal(result.sources.equipment, "builtin")
})

test("validateProjectContent：shop 引用走快照 items 桥（快照缺物品 → 未知物品定位）", () => {
	const result = validateProjectContent(
		{ shop: { version: 1, stock: [{ id: "hpPotion", price: 80, limit_per_clear: 0 }] } },
		{ builtin: BUILTIN },
	)
	// 快照没有 items 表 → 绑内置 items → hpPotion 已知，通过。
	assert.equal(result.ok, true)

	const withItems = validateProjectContent(
		{
			items: SNAP_ITEMS,
			shop: { version: 1, stock: [{ id: "hpPotion", price: 80, limit_per_clear: 0 }] },
		},
		{ builtin: BUILTIN },
	)
	assert.equal(withItems.ok, false)
	assert.equal(withItems.errors[0].path, "shop.stock[0].id")
	assert.match(withItems.errors[0].message, /未知物品/)
})

test("validateProjectContent：equipment 授权走快照 professions 桥并核对 weaponType 一致", () => {
	// 同 ID 不同值：快照 testKnight 覆盖内置语义之外的新职业（同名策略合法），
	// 但 weaponType 与武器不一致 → 定位到 allowed_professions。
	const clash = validateProjectContent(
		{
			professions: { defaultProfession: "testKnight", professions: [validProfession({ weaponType: "lance" })] },
			equipment: { version: 1, equipment: [validEquipment()] }, // ironSword = sword
		},
		{ builtin: BUILTIN },
	)
	assert.equal(clash.ok, false)
	assert.equal(clash.errors[0].path, "equipment[0].allowed_professions[0]")
	assert.match(clash.errors[0].message, /武器类型与 ironSword 不一致/)

	// 类型一致后通过（同 ID 不同值的合法覆盖）。
	const aligned = validateProjectContent(
		{
			professions: SNAP_PROFESSIONS,
			equipment: { version: 1, equipment: [validEquipment({ stats: { hp: 3 } })] },
		},
		{ builtin: BUILTIN },
	)
	assert.deepEqual(aligned.errors, [])
	assert.equal(aligned.ok, true)
})

test("validateProjectContent：equipment 快照缺 professions 表时授权绑内置职业", () => {
	// 内置有 swordsman（sword），ironSword 也是 sword → 通过。
	const result = validateProjectContent(
		{ equipment: { version: 1, equipment: [validEquipment({ allowed_professions: ["swordsman"] })] } },
		{ builtin: BUILTIN },
	)
	assert.equal(result.ok, true)
	// 内置未知职业 → 定位。
	const bad = validateProjectContent(
		{ equipment: { version: 1, equipment: [validEquipment({ allowed_professions: ["noSuchClass"] })] } },
		{ builtin: BUILTIN },
	)
	assert.equal(bad.ok, false)
	assert.equal(bad.errors[0].path, "equipment[0].allowed_professions[0]")
	assert.match(bad.errors[0].message, /授权未知职业/)
})

test("validateProjectContent：拒绝未知顶层键并定位", () => {
	const result = validateProjectContent({ quests: {} }, { builtin: BUILTIN })
	assert.equal(result.ok, false)
	assert.equal(result.errors[0].path, "quests")
})

test("validateProjectContent：拒绝类型错误的显式规则表", () => {
	const result = validateProjectContent({ professions: [], items: null, characters: false }, { builtin: BUILTIN })
	assert.equal(result.ok, false)
	assert.deepEqual(result.errors.map(({ path }) => path), ["professions", "items", "characters"])
})

// ---- 单表规则镜像 ----------------------------------------------------------

test("validateProfessions：数值/枚举/growths/defaultProfession 规则与定位", () => {
	const cases = [
		[validProfession({ weaponType: "katana" }), "professions[testKnight].weaponType"],
		[validProfession({ moveType: "teleport" }), "professions[testKnight].moveType"],
		[validProfession({ mov: -1 }), "professions[testKnight].mov"],
		[validProfession({ hp: 1.5 }), "professions[testKnight].hp"],
		[validProfession({ attackRange: [2, 1] }), "professions[testKnight].attackRange"],
		[validProfession({ growths: { mov: 10 } }), "professions[testKnight].growths.mov"],
		[validProfession({ growths: { hp: 101 } }), "professions[testKnight].growths.hp"],
		[validProfession({ title: "" }), "professions[testKnight].title"],
	]
	for (const [config, path] of cases) {
		const result = validateProfessions({ defaultProfession: "testKnight", professions: [config] })
		assert.equal(result.ok, false, path)
		assert.equal(result.errors[0].path, path, JSON.stringify(result.errors[0]))
	}
	// id 重复与 defaultProfession 未定义
	const dup = validateProfessions({ professions: [validProfession(), validProfession()] })
	assert.equal(dup.errors[0].path, "professions[1]")
	const missingDefault = validateProfessions({ defaultProfession: "ghost", professions: [validProfession()] })
	assert.equal(missingDefault.errors[0].path, "professions.defaultProfession")
})

test("validateSkills：buff 分支与数值规则", () => {
	const result = validateSkills({ skills: [validSkill({ type: "buff", stat: "", buffTurns: 0, buffValue: 2 })] })
	const paths = result.errors.map((error) => error.path)
	assert.ok(paths.includes("skills[testBolt].stat"))
	assert.ok(paths.includes("skills[testBolt].buffTurns"))
	assert.equal(result.ok, false)
	assert.equal(validateSkills({ defaultSkill: "testBolt", skills: [validSkill()] }).ok, true)
})

test("validateItems：equip 分支与 effect 白名单", () => {
	const result = validateItems({ items: [validItem({ type: "equip", effect: "equip" })] })
	const paths = result.errors.map((error) => error.path)
	assert.ok(paths.includes("items[testPotion].equipStat"))
	assert.ok(paths.includes("items[testPotion].equipValue"))
	assert.equal(validateItems({ defaultItem: "testPotion", items: [validItem()] }).ok, true)
})

test("validateEquipment：fail-fast 首错返回（与 Godot validate_catalog 一致）", () => {
	const result = validateEquipment(
		{ version: 1, equipment: [validEquipment({ slot: "weapon", weapon_id: "heal" })] },
		SNAP_PROFESSIONS,
	)
	assert.equal(result.errors.length, 1)
	assert.match(result.errors[0].message, /不得收 staff 类型武器/)
	assert.equal(validateEquipment({ version: 2, equipment: [] }, SNAP_PROFESSIONS).errors[0].path, "equipment.version")
	assert.equal(validateEquipment({ version: 1, equipment: [validEquipment({ iconId: "99" })] }, SNAP_PROFESSIONS).errors[0].path, "equipment[0].iconId")
	// 非 weapon/staff 槽禁止 weapon_id
	assert.match(
		validateEquipment({ version: 1, equipment: [validEquipment({ slot: "shield", weapon_id: undefined })] }, SNAP_PROFESSIONS).errors[0]?.message ?? "",
		/weapon_id|stats/,
	)
})

test("validateShop：fail-fast 与版本拒绝", () => {
	assert.equal(validateShop({ version: 2, stock: [] }, BUILTIN.items).errors[0].path, "shop.version")
	assert.equal(validateShop({ version: 1, stock: [{ id: "testPotion", price: -1 }] }, SNAP_ITEMS).errors[0].path, "shop.stock[0].price")
	assert.equal(validateShop({ version: 1, stock: [{ id: "testPotion", price: 1, limit_per_clear: -2 }] }, SNAP_ITEMS).errors[0].path, "shop.stock[0].limit_per_clear")
	assert.equal(validateShop({ version: 1, stock: [{ id: "testPotion", price: 1 }] }, SNAP_ITEMS).ok, true)
})

// ---- 角色图集：受控相对路径 + 发布清单可定位 ---------------------------------

test("validateCharacters：扩展名、scheme、绝对路径、.. 逃逸全部拦截", () => {
	const entry = (file, packDir = "characters") => ({ registry: { characters: { hero: { file } } }, pack_dir: packDir })
	assert.equal(validateCharacters(entry("hero.bmp")).errors[0].path, "characters.registry.characters.hero.file")
	assert.equal(validateCharacters(entry("user://sheets/hero.png")).errors[0].path, "characters.registry.characters.hero.file")
	assert.equal(validateCharacters(entry("/abs/hero.png")).errors[0].path, "characters.registry.characters.hero.file")
	assert.equal(validateCharacters(entry("C:/sheets/hero.png")).errors[0].path, "characters.registry.characters.hero.file")
	assert.equal(validateCharacters(entry("../escape/hero.png")).errors[0].path, "characters.registry.characters.hero.file")
	assert.equal(validateCharacters(entry("sheets\\hero.png")).errors[0].path, "characters.registry.characters.hero.file")
	// res:// 内置引用放行
	assert.equal(validateCharacters(entry("res://assets/characters/story_cast/hero.png", "")).ok, true)
	// 相对路径缺 pack_dir
	assert.equal(validateCharacters(entry("hero.png", "")).errors[0].path, "characters.registry.characters.hero.file")
	// pack_dir 自身非法
	assert.equal(validateCharacters(entry("hero.png", "/abs/pack")).errors[0].path, "characters.pack_dir")
})

test("validateCharacters：manifestPaths 提供时 join(pack_dir, file) 必须在清单内", () => {
	const entry = { registry: { characters: { hero: { file: "sheets/hero.png" } } }, pack_dir: "characters" }
	const hit = validateCharacters(entry, { manifestPaths: new Set(["characters/sheets/hero.png"]) })
	assert.equal(hit.ok, true)
	const miss = validateCharacters(entry, { manifestPaths: new Set(["other/file.png"]) })
	assert.equal(miss.ok, false)
	assert.equal(miss.errors[0].path, "characters.registry.characters.hero.file")
	assert.match(miss.errors[0].message, /未包含在发布清单内：characters\/sheets\/hero\.png/)
})

test("validateCharacters：class_defaults 悬空引用定位", () => {
	const entry = { registry: { characters: { hero: { file: "hero.png" } }, class_defaults: { recruitKnight: "ghost" } }, pack_dir: "characters" }
	const result = validateCharacters(entry)
	assert.equal(result.errors[0].path, "characters.registry.class_defaults.recruitKnight")
	assert.match(result.errors[0].message, /悬空引用 ghost/)
})

test("isControlledRelativePath 白名单语义", () => {
	assert.equal(isControlledRelativePath("characters/hero.png"), true)
	assert.equal(isControlledRelativePath("a/b/c.png"), true)
	assert.equal(isControlledRelativePath(""), false)
	assert.equal(isControlledRelativePath("./hero.png"), false)
	assert.equal(isControlledRelativePath("a//b.png"), false)
	assert.equal(isControlledRelativePath("a/../b.png"), false)
	assert.equal(isControlledRelativePath("res://a.png"), false) // scheme 由 validateCharacters 单独放行
	assert.equal(isControlledRelativePath("C:/a.png"), false)
	assert.equal(isControlledRelativePath(42), false)
})

// ---- 同 ID 不同值的完整快照 --------------------------------------------------

test("同 ID 不同值的项目快照整体通过（A/B 同名剧本语义）", () => {
	const result = validateProjectContent(
		{
			// professions id 与内置 swordsman 同名但数值不同——合法覆盖。
			professions: { defaultProfession: "swordsman", professions: [validProfession({ id: "swordsman", name: "魔剑士" })] },
			items: SNAP_ITEMS,
			shop: { version: 1, stock: [{ id: "testPotion", price: 5, limit_per_clear: 1 }] },
		},
		{ builtin: BUILTIN },
	)
	assert.deepEqual(result.errors, [])
	assert.equal(result.ok, true)
	assert.equal(result.snapshot.professions.professions[0].name, "魔剑士")
	assert.equal(result.sources.professions, "snapshot")
	assert.equal(result.sources.equipment, "builtin")
})

// ---- 内置表加载失败定位 ------------------------------------------------------

test("loadBuiltinTables 自定义 gameRoot 缺文件时返回可定位错误", async () => {
	const root = await mkdtemp(join(tmpdir(), "pc-content-"))
	await mkdir(join(root, "data"), { recursive: true })
	await mkdir(join(root, "assets"), { recursive: true })
	// 只放 professions，其余缺失 → 第一张缺失表报错。
	await writeFile(join(root, "data", "professions.json"), JSON.stringify({ defaultProfession: "swordsman", professions: [] }))
	const result = loadBuiltinTables(root)
	assert.ok(result.error)
	assert.equal(result.path, "data/skills.json")

	const broken = await mkdtemp(join(tmpdir(), "pc-content-"))
	await mkdir(join(broken, "data"), { recursive: true })
	await mkdir(join(broken, "assets"), { recursive: true })
	for (const name of ["professions", "skills", "items", "equipment", "shop"]) {
		await writeFile(join(broken, "data", `${name}.json`), name === "professions" ? "{oops" : JSON.stringify({ ok: true }))
	}
	await writeFile(join(broken, "assets", "character_art_registry.json"), "{}")
	const bad = loadBuiltinTables(broken)
	assert.ok(bad.error)
	assert.equal(bad.path, "data/professions.json")
})

test("TABLE_ORDER 与 Godot TABLE_ORDER 一致（六表依赖序）", () => {
	assert.deepEqual(TABLE_ORDER, ["professions", "skills", "items", "equipment", "shop", "characters"])
})

test("战役技能选格仅允许合法形状、整数半径和群体目标", () => {
	const check = patch => validateSkills({ defaultSkill: "testBolt", skills: [validSkill({ type: "aoe", targetType: "aoe_enemy", areaRadius: 2, ...patch })] }).ok
	assert.equal(check({ areaShape: "ring" }), true)
	assert.equal(check({ areaShape: "unknown" }), false)
	assert.equal(check({ areaRadius: 1.5 }), false)
	assert.equal(check({ targetType: "enemy" }), false)
})

test("战役技能快照：原地菱形仅限群体敌军，self 保持射程 0", () => {
	const inPlace = patch => validSkill({ type: "aoe", targetType: "aoe_enemy", areaShape: "diamond", areaRadius: 1, range: [0, 0], ...patch })
	const check = patch => validateSkills({ defaultSkill: "testBolt", skills: [inPlace(patch)] }).ok
	assert.equal(check({}), true)
	assert.equal(check({ areaShape: undefined }), true)
	for (const patch of [{ targetType: "aoe_ally" }, { areaShape: "line" }, { areaShape: "ring" },
		{ areaRadius: 0 }, { areaRadius: 1.5 }, { range: [1, 0] }, { type: "damage", targetType: "enemy" }]) {
		assert.equal(check(patch), false, JSON.stringify(patch))
	}
	const self = patch => validateSkills({ defaultSkill: "testBolt", skills: [validSkill({
		type: "buff", targetType: "self", range: [0, 0], stat: "str", buffValue: 3, buffTurns: 2, ...patch })] }).ok
	assert.equal(self({}), true)
	assert.equal(self({ range: [1, 1] }), false)
})
