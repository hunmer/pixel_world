extends SceneTree

const Cheats := preload("res://scripts/battle/test_cheats.gd")


func _initialize() -> void:
	call_deferred("_run")
	# 脚本异常中止时仍返回非零退出码。
	create_timer(8).timeout.connect(func(): quit(1))


func _run() -> void:
	var battle_script = load("res://scripts/scenes/battle.gd")
	assert(battle_script.can_instantiate())
	var doc := {
		"testMap": true, "rows": ["...#", "...."],
		"playerUnits": [{"class": "mage", "x": 0, "y": 0}],
		"enemyUnits": [{"class": "mage", "x": 1, "y": 0}],
	}
	assert(not BattlefieldLoader.load_battlefield_inline(doc).chapter.has("testMap"))
	var chapter: Dictionary = BattlefieldLoader._build_chapter(doc, "test", true).chapter
	assert(chapter.testMap)
	var grid := GridSystem.new(chapter.width, chapter.height, chapter.map)
	var player: Dictionary = chapter.playerUnits[0]
	var enemy: Dictionary = chapter.enemyUnits[0]
	grid.place_unit(player, 0, 0)
	grid.place_unit(enemy, 1, 0)
	var cheats := Cheats.new()
	root.add_child(cheats)
	cheats.setup(grid, func(): return true, func(): pass)
	var normal := CombatSystem.preview(player, enemy, 0, 0)
	cheats._crit.button_pressed = true
	var forced := CombatSystem.preview(player, enemy, 0, 0)
	assert(forced.atkCrit == 100 and forced.atkHit == normal.atkHit)
	assert(forced.atkDmg == normal.atkDmg * 3 and forced.defDmg == normal.defDmg)
	assert(CombatSystem.preview(enemy, player, 0, 0).atkCrit < 100)
	seed(42)
	var result := CombatSystem.execute(player.duplicate(true), enemy.duplicate(true), -100, 0)
	assert(result.isCrit and result.attackerDamage == forced.atkDmg)
	assert(not CombatSystem.execute(player.duplicate(true), enemy.duplicate(true), 999, 0).isCrit)
	cheats._crit.button_pressed = false
	assert(CombatSystem.preview(player, enemy, 0, 0) == normal)
	player.hp = 1
	player.mp = 0
	cheats._hp.button_pressed = true
	cheats._mp.button_pressed = true
	var hp := EquipmentData.capacity_hp(player)
	var mp := EquipmentData.capacity_mp(player)
	assert(player.hp == hp and player.mp == mp)
	assert(FacingRules.apply_backstab(enemy.position, player, 999) == 0)
	assert(SkillSystem.execute(player, [enemy], &"fireball").mp_cost == 0)
	assert(player.mp == mp and not enemy.get("_test_hp", false))
	cheats._teleport.button_pressed = true
	assert(cheats.pick_cell(Vector2i.ZERO))
	assert(cheats.pick_cell(Vector2i(1, 0)) and player.position == Vector2i.ZERO)
	assert(cheats.pick_cell(Vector2i(3, 0)) and player.position == Vector2i.ZERO)
	assert(cheats.pick_cell(Vector2i(2, 1)) and player.position == Vector2i(2, 1))
	assert(grid.unit_at(0, 0).is_empty() and grid.unit_at(2, 1) == player)
	cheats._hp.button_pressed = false
	cheats._mp.button_pressed = false
	assert(FacingRules.apply_backstab(enemy.position, player, 10) > 0)
	assert(SkillData.mp_cost(player, SkillData.get_skill(&"fireball")) > 0)
	cheats.free()
	print("test_map_cheats_contract PASS")
	quit(0)
