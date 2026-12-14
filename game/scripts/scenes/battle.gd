## scenes/battle.gd — 核心战场（场景编排器）
##
## 完整回合制循环：选单位→蓝格移动/红格攻击→移动→菜单(攻击/技能/物品/等待)→战斗演出→敌方AI回合→胜负。
## 2D 等距（pixel_world 融合版）：IsoBoard(Node2D) + UnitSprite3D(Node2D)；UI 用 CanvasLayer。
##
## 本文件只保留场景编排核心：生命周期/状态机/输入/选择/移动/战斗演出调度/胜负。
## 已按职责拆出的助手模块（scripts/battle/，均通过 setup()+Callable 注入，不持有本场景引用）：
##   - RangeOverlay (Node2D)      地形回退铺底 + 移动/攻击范围菱形描边 + 光标金色呼吸框
##   - TurnDirector (Node)        敌方 AI 回合 + 玩家方托管编排 + 偏好数据
##   - BattleUI    (CanvasLayer)  屏幕空间 UI 装配层（信号/注入面/共用容器/预览面板/演出包装；
##     HUD/单位菜单/单位详情/结果横幅再拆为 battle_ui_{hud,unit_menu,unit_detail,banner}.gd 子模块）
##   - BattleFx    (Node)         飘字/抖动
##   - BattleSfx   (Node)         出手/受击/结算演出音效（含程序化回退波形）
##   - BattleResultStage (Node)   结算演出视觉（欢呼/倒地/死亡淡出 + 姿态捕获恢复）
##   - BattlePrefPanel (Node)     托管偏好面板（优先目标 + 策略）
##   - BattleSave (RefCounted)    战旗持久化（完整行动边界提交）
##   - BattleCameraKick (Node)    行动演出镜头踢击（strike/return 相位附加位移）
##   - BattleStoryFlow (Node)     章回剧情幕（装配/触发播放/HUD 遮挡与 mode 锁恢复）
##   - BattleHistoryFlow (RefCounted) 【记录】Tab 记录/回退接线与快照回写（数据本体仍在本文件 _action_history）
##   - BattleSettlementFlow (Node) campaign 收据/结算落盘/结果演出数据与收尾（胜负判定仍在本文件）
##   - BattleSpriteFlow (RefCounted) 单位 sprite 流水线（生成/自定义立绘帧/朝向/刷新；_unit_sprites 共享）
## 契约测试兼容面：_presentation_audio/_presentation_sound_cache/_result_visual_states 为
## 模块实例/字典的别名变量；_on_presentation_*/_restore_result_visuals/_on_impact_presented/
## _open_pref_panel/_commit_snapshot/_rewind_player_action/_units_by_life/_settle_campaign/
## _on_result_presentation_finished/_studio_frame_for/_sync_sprite_facing 为薄委托
## （tests/ 直戳这些成员）。

extends Node2D

const BattlefieldRendererScript = preload("res://scripts/iso/battlefield_renderer.gd")
const BattlefieldLoaderScript = preload("res://scripts/core/battlefield_loader.gd")
const BattleBackdropScript = preload("res://scripts/battle/battle_backdrop.gd")
const DEBUG_BATTLEFIELD := "res://tests/fixtures/battlefields/building_demo.json"
const BATTLE_LIST_SCENE := "res://scenes/Game.tscn"
const UserAssetVisualAdapterScript = preload("res://scripts/assets/user_asset_visual_adapter.gd")
const StudioLocalSyncScript = preload("res://scripts/studio/studio_local_sync.gd")
const AIDifficulty = preload("res://scripts/systems/ai_difficulty.gd")
const SunlightSystemScript = preload("res://scripts/sunlight_system.gd")
const EncounterTransitionScript = preload("res://scripts/battle/encounter_transition.gd")
const CampaignAdapter = preload("res://scripts/campaign/srpg_campaign_adapter.gd")
const BattlePresentationScript = preload("res://scripts/battle/battle_presentation.gd")
const IsoProjection = preload("res://scripts/iso/iso_projection_3d.gd")
const ActionAnimScript = preload("res://scripts/battle/action_anim.gd")
const ImmersiveCameraScript = preload("res://scripts/battle/immersive_camera.gd")
const BattleActionResolver = preload("res://scripts/battle/battle_action_resolver.gd")
const BattleThreatDataScript = preload("res://scripts/battle/battle_threat_data.gd")
const FacingRules = preload("res://scripts/systems/facing_rules.gd")
const PincerRules = preload("res://scripts/systems/pincer_rules.gd")
const BattleFxScript = preload("res://scripts/battle/battle_fx.gd")
const BattleSfxScript = preload("res://scripts/battle/battle_sfx.gd")
const BattleResultStageScript = preload("res://scripts/battle/battle_result_stage.gd")
const BattlePrefPanelScript = preload("res://scripts/battle/battle_pref_panel.gd")
const BattleSaveScript = preload("res://scripts/battle/battle_save.gd")
const BattleHotReloadScript = preload("res://scripts/battle/battle_hot_reload.gd")
const BattleActionHistoryScript = preload("res://scripts/battle/battle_action_history.gd")
const BattleCameraKickScript = preload("res://scripts/battle/battle_camera_kick.gd")
const LevelUpPresentationScript = preload("res://scripts/battle/level_up_presentation.gd")
const SrpgBattleAdapterScript = preload("res://scripts/battle/srpg_battle_adapter.gd")
const ImmersiveStageScript = preload("res://scenes/ImmersiveStage.tscn")
const BattleStoryFlowScript = preload("res://scripts/battle/battle_story_flow.gd")
const BattleHistoryFlowScript = preload("res://scripts/battle/battle_history_flow.gd")
const BattleSettlementFlowScript = preload("res://scripts/battle/battle_settlement_flow.gd")
const BattleSpriteFlowScript = preload("res://scripts/battle/battle_sprite_flow.gd")

var action_anim: Node = null
var _immersive_camera: Node = null
# 独立沉浸舞台（SubViewport 场景；开关开启时战斗演出整体进入舞台）。
var _pixel_library: Dictionary = {}
var _immersive_stage: ImmersiveStage = null
var _stage_layer: CanvasLayer = null
## 独演期间隐藏的战场侧栏 → 原可见性（演出结束/取消后精确恢复；原本隐藏的不强行打开）。
var _stage_hidden_columns: Dictionary = {}
# 演出助手模块（职责见各模块头注释；battle.gd 只保留编排与契约兼容委托）
var _fx: BattleFx = null
var _sfx: BattleSfx = null
var _result_stage: BattleResultStage = null
var _pref_panel: BattlePrefPanel = null
var _save: BattleSave = null
## 战场内容热重载控制器（仅 debug + live-sync studio 战役出征时激活；见 battle_hot_reload.gd）。
var _hot_reload: Node = null
## 玩家行动记录与回退（回合内撤销；【记录】Tab 数据源）。
## 不写类型标注：新 class_name 未进 .godot 全局类缓存时会 unknown identifier
## （同 grid_system.gd 的 preload 惯例）。
var _action_history = BattleActionHistoryScript.new()
var _camera_kick: BattleCameraKick = null
## 记录/回退接线簇（数据本体仍在本文件的 _action_history，模块只做接线与快照回写）。
var _history_flow = null
# 契约测试别名（指向模块实例/模块内部字典，勿重赋值）
var _presentation_audio: AudioStreamPlayer = null
var _presentation_sound_cache: Dictionary = {}
var _result_visual_states: Dictionary = {}

var grid: GridSystem
var turn: TurnManager
var chapter: Dictionary
var return_to_scene: String = BATTLE_LIST_SCENE
## 战斗是否已结束（胜利/败北）。置位后不再推进回合，防止 turn_director 循环空转。
var _battle_ended: bool = false
var block_titles: Array = []

## 新 SRPG 全幅 HUD。置 false 可使用旧常驻侧栏布局。
var srpg_ui := true

## 统一开场链：EncounterStart → 转场/对峙 anim → BattleReady → 首个玩家回合。
signal encounter_started(mode: StringName)
signal battle_ready
## 热重载预建（prepare_prebuilt 模式）：战场实例装配完成、已就绪未开局时发出。
## battle_hot_reload.apply_candidate 预建阶段等待本信号确认候选可用后才提交。
signal prebuilt_ready
## 预建装配失败（参数缺失/结构非法）时发出；控制器释放候选、保留旧局。
signal prebuilt_failed(reason: String)

var _encounter_transition: CanvasLayer = null
var _battle_presentation: Node = null

var board: IsoBoard
## B2 等距方块地形层（复用世界渲染管线：ColumnBatch + TerrainMaterialRegistry）
var renderer: Node2D = null

## 纯表现时钟：不写战斗回合、地图、存档或随机种子。
const LIGHTING_CYCLE_SECONDS := 180.0
var _lighting_progress := 0.35
var _sunlight: Node3D = null
var _battle_bgm_player: AudioStreamPlayer
var _battle_bgm_previous_stream: AudioStream
var _battle_bgm_previous_playing := false
var _battle_bgm_previous_paused := false
var _battle_bgm_previous_position := 0.0
var _standalone_debug := false
var _unit_sprites: Dictionary = {}  # unitId -> UnitSprite3D
# 范围/光标可视化层（地形回退铺底 + 移动/攻击范围菱形墙 + 光标金色呼吸墙）
var range_overlay: RangeOverlay = null
# 屏幕空间 UI（HUD + 菜单/面板/预览/横幅）
var battle_ui: BattleUI = null
# 场内升级薄演出弹窗（挂 battle_ui 顶层；只消费 resolver.gain_exp 的 levels）
# 类型用 preload 常量注解：新 class_name 未入 .godot 全局类缓存前 headless 也能解析。
var _level_up: LevelUpPresentationScript = null

# 状态机
enum Mode { IDLE, UNIT_SELECTED, MOVING, MENU, ENEMY_TURN, ANIMATING }
const NEXT_UNIT_DELAY := 0.35
const NEXT_UNIT_FOCUS_DURATION := 0.30
var mode: int = Mode.IDLE
var selected_unit: Dictionary = {}
var _next_unit_handoff: Tween
var _next_unit_focus: Tween
var current_move_range: Dictionary = {}   # { "x,y" -> cost }
var current_attack_tiles: Dictionary = {} # { "x,y" -> true }
## 当前移动落点预览可攻击的敌方单位 ID。
var _attack_preview_ids: Dictionary = {}
var cursor_pos: Vector2i = Vector2i.ZERO
var cursor_visible := false
# 可撤销移动：移动完成后弹出菜单期间记录「移动前位置」，按 ESC 取消移动时把单位送回。
# { unit: Dictionary, from: Vector2i } —— 菜单确认（攻击/等待）后清空。
var _pending_move_undo: Dictionary = {}
## 固定范围按单位 ID 保存；签名变化时才重新计算危险格。
var _pinned_enemy_ids: Dictionary = {}
var _show_all_enemy_danger: bool = false
var _danger_signature: String = ""
var _hovered_enemy: Dictionary = {}

# 托管（autoplay）编排器：敌方回合 + 玩家方托管 + 偏好数据。
# hosting_active=true 时玩家回合自动跑，手动输入路径被锁。
# 仅本场战斗有效，偏好存 turn_director 内（key=unitId → {priorityTargetId, strategy}）。
var turn_director: TurnDirector = null

# ---- 战旗持久化（GameSession 自动存档；逻辑在 BattleSave 模块）----
# _save.identity 非空 → 本场战斗在完整行动边界自动提交；pending_state 非空 → 恢复进度。
# SceneArgs 读出的记录参数暂存为成员，供 _ready 拆分件之间传递（原 _ready 局部变量）。
var _save_identity := ""
var _save_state: Dictionary = {}
var _save_notice := ""
var _campaign_token := ""
var _args_difficulty: StringName = &""
var _studio_map_preview := false
var _studio_battle := false
const TestCheats := preload("res://scripts/battle/test_cheats.gd")
var _cheats: TestCheats
## ---- 战场热重载预建（docs/plans/godot_content_sdk.md §P3-3）----
## prepare_prebuilt(args) 后本实例成为「候选战场」：配置链完整执行（网格/回合/
## 渲染/UI），但输入、自动存档、全局音频、热重载监听全部抑制；停在就绪态
## （prebuilt_ready），等 start_prebuilt()（控制器提交成功后调用）才正式开局。
## 交接全程旧战场保持在场——候选失败直接释放，旧局不受任何影响。
var _prebuilt_mode := false
var _prebuilt_args: Dictionary = {}
var _prebuilt_started := false
# 击杀掉落（W4）：独立 RNG + pending 数组（挂 chapter.pending_loot，胜利结算随收据入账；
# 失败/撤退不入账——新一次出征构建新 chapter，pending 自然清空）。
var _drop_rng: RandomNumberGenerator = null
var _drop_ctx: Dictionary = {}

# ---- 章回剧情幕（story/captions 幕/lines 格式；与 studio_dialogue graph 通道并行）----
# 装配与播放逻辑在 BattleStoryFlow 模块；本文件只保留装配时机与钩子薄委托。
# campaign 战斗（_campaign_token 非空）按绑定表装配；未装配时钩子零行为。
var _story_flow: BattleStoryFlowScript = null

# ---- 胜负结算（receipt/result 演出接线在 BattleSettlementFlow 模块）----
# 判定（_check_battle_end 状态机部分）留本文件；收据/结果数据本体在模块，
# 经 campaign_result()/has_receipt() 读取。
var _settlement: BattleSettlementFlowScript = null

# ---- 单位 sprite 流水线（生成/朝向/刷新；_unit_sprites 字典仍归本文件并按引用共享）----
var _sprites: BattleSpriteFlowScript = null


## _ready 装配序列（各拆分件内部顺序与拆分前逐句一致，勿调整调用顺序）：
## ① SceneArgs 参数 → ② 核心（网格/回合/编排器/存档/托管）→ ③ 渲染层+音效/结算
## → ④ UI 层+单位 sprite → ⑤ 演出模块 → 帧边界 → ⑥ 回合信号 → 开场 → ⑦ 首回合。
func _ready() -> void:
	if not _configure_scene_args():
		set_process_input(false)
		set_process_unhandled_input(false)
		return
	if _studio_map_preview and chapter.get("mapType") == "scene" and not chapter.playerUnits.is_empty():
		set_process(false)
		set_process_input(false)
		set_process_unhandled_input(false)
		var town = load("res://scripts/scenes/campaign_town.gd").new()
		town.name = "Town"
		town.chapter = chapter
		town.studio_preview = true
		add_child(town)
		get_window().title = "场景测试 · %s" % chapter.name
		return
	_configure_battle_grid()
	if _studio_map_preview:
		_setup_b2_render()
		for unit in grid.units.values():
			_sprites.spawn(unit)
		_sprites.orient_to_opponents()
		get_window().title = "地图预览 · %s" % chapter.get("name", "")
		set_process(false)
		set_process_input(false)
		return
	_configure_battle_core()
	_configure_render_layer()
	_configure_ui_layer()
	_configure_action_modules()
	await get_tree().process_frame
	_sprites.debug_print_alignment()
	_configure_turn_signals()
	# 开场期间锁住所有输入；演出完成前不启动首个玩家回合。
	mode = Mode.ANIMATING
	set_process_input(false)
	set_process_unhandled_input(false)
	if _prebuilt_mode:
		# 热重载预建：装配到此为止（禁输入/存档休眠/无音频），保持就绪未开局；
		# 开场演出与首回合由 start_prebuilt()（提交成功后）驱动。
		print("[Battle] PrebuiltReady units=%d" % _unit_sprites.size())
		prebuilt_ready.emit()
		return
	var dialogue: Dictionary = chapter.get("studio_dialogue", {})
	if not dialogue.is_empty() and _save_state.is_empty():
		var overlay := preload("res://scripts/battle/studio_dialogue_overlay.gd").new()
		add_child(overlay)
		# 战前对话期间隐藏战斗 HUD（layer 101 高于对话层 40 会遮盖立绘/底部
		# 按钮，且 HUD 控件仍参与命中测试会抢对话点击）；对话结束恢复，只动
		# 显示，不碰战斗规则。
		var hud_visible := battle_ui.visible
		battle_ui.visible = false
		overlay.start(dialogue, str(chapter.get("name", "战前对话")), {
			"root": String(chapter.get("studio_asset_root", "")),
			"snapshot": chapter.get("user_assets", {}) if chapter.get("user_assets", {}) is Dictionary else {},
			"blob_root": String(chapter.get("studio_blob_root", "")),
		})
		await overlay.finished
		battle_ui.visible = hud_visible
	# 章回剧情战前幕（story/captions 幕/lines 格式）：与上方 graph 战前对话并行，
	# 未装配/已看过的幕为空字典直接跳过。播放期间沿用同一套输入锁与 HUD 遮挡。
	await _play_story_pre_battle_act()
	if not is_inside_tree() or _battle_ended:
		return
	await _play_encounter_opening()
	if not is_inside_tree() or _battle_ended:
		return
	range_overlay.create_cursor_particles()
	set_process_input(true)
	set_process_unhandled_input(true)
	if _studio_battle and chapter.get("testMap") == true:
		_cheats = TestCheats.new()
		add_child(_cheats)
		_cheats.setup(grid, _is_hot_reload_idle, _sprites.refresh_all)
		_cheats.teleported.connect(func(unit: Dictionary):
			var sprite: UnitSprite3D = _unit_sprites[unit.id]
			sprite.global_position = sprite._b2_cell_world(unit.position)
			_sync_sprite_facing(unit)
			_refresh_enemy_danger()
			battle_ui.show_info_at(unit.position.x, unit.position.y)
		)
	if _standalone_debug:
		BattleBackdropScript.add_debug_controls(
			self, _immersive_stage.set_backdrop_scene, _reset_debug_battle, true
		)
	print("[Battle] BattleReady units=%d" % _unit_sprites.size())
	_start_first_turn_or_resume()


func _reset_debug_battle() -> void:
	get_tree().reload_current_scene()


## 热重载预建入口（battle_hot_reload 控制器在 add_child 之前调用）：
## 注入候选参数并切预建模式。此后本实例的 _ready 走配置链但停在就绪态
## （prebuilt_ready）；SceneArgs 交接时才被控制器写入正式参数。
func prepare_prebuilt(args: Dictionary) -> void:
	_prebuilt_mode = true
	_prebuilt_args = args


## 预建候选正式接管（控制器 commit 成功后调用）：解除存档休眠/音频抑制，
## 走与常规 _ready 一致的开场 → 首回合链（战前对话 → 章回幕 → 遭遇开场 →
## 解锁输入 → 首个玩家回合 / 恢复）。此时旧战场已释放、BGM 已复位，本函数
## 接管全局 BGM 快照不会与旧局退出恢复打架。
func start_prebuilt() -> void:
	if not _prebuilt_mode or _prebuilt_started:
		return
	_prebuilt_started = true
	# 落盘解除休眠：从现在起完整行动边界恢复自动提交。
	if _save != null:
		_save.dormant = false
	# 延迟到此刻的续玩提示（预建期间弹 toast 会落在隐藏的候选上且被开场遮盖）。
	battle_ui.visible = true
	if not _save_notice.is_empty():
		battle_ui.show_toast(_save_notice)
	_apply_battle_bgm(String(chapter.get("bgm", "")))
	# 候选成为现役战场：挂自己的热重载控制器（新监听基线 = 本次提交后的指纹）。
	_setup_hot_reload()
	_start_prebuilt_openings()


## start_prebuilt 的演出链（拆出以便协程独立续跑；内容与 _ready 后半逐句一致）。
func _start_prebuilt_openings() -> void:
	var dialogue: Dictionary = chapter.get("studio_dialogue", {})
	if not dialogue.is_empty() and _save_state.is_empty():
		var overlay := preload("res://scripts/battle/studio_dialogue_overlay.gd").new()
		add_child(overlay)
		var hud_visible := battle_ui.visible
		battle_ui.visible = false
		overlay.start(dialogue, str(chapter.get("name", "战前对话")), {
			"root": String(chapter.get("studio_asset_root", "")),
			"snapshot": chapter.get("user_assets", {}) if chapter.get("user_assets", {}) is Dictionary else {},
			"blob_root": String(chapter.get("studio_blob_root", "")),
		})
		await overlay.finished
		battle_ui.visible = hud_visible
	await _play_story_pre_battle_act()
	if not is_inside_tree() or _battle_ended:
		return
	await _play_encounter_opening()
	if not is_inside_tree() or _battle_ended:
		return
	range_overlay.create_cursor_particles()
	set_process_input(true)
	set_process_unhandled_input(true)
	print("[Battle] BattleReady units=%d" % _unit_sprites.size())
	_start_first_turn_or_resume()


func _load_studio_map(path: String) -> Dictionary:
	var loaded := BattlefieldLoaderScript.load_battlefield(path, true)
	if not loaded.ok or loaded.chapter.get("mapType") == "scene" or loaded.chapter.enemyUnits.is_empty():
		return loaded
	var draft: Dictionary = loaded.chapter
	if not draft.has("deploymentLimit") or draft.get("initialRoster", []).is_empty():
		return loaded
	var roster := CampaignRoster.build_initial_from_chapter(draft)
	if not roster.ok:
		return roster
	return CampaignRoster.deploy(draft, roster.roster, roster.inventory, roster.templates)


func _configure_scene_args() -> bool:
	# 预建候选：参数由控制器注入（SceneArgs 此时仍描述旧战场，不能读）。
	var args: Dictionary = _prebuilt_args if _prebuilt_mode else SceneArgs.battle_args
	var preview_path := CmdArgs.get_string("studio-map-preview", "")
	if not preview_path.is_empty():
		# 预建路径不支持地图预览分支（那是编辑器独立窗口用法）。
		if _prebuilt_mode:
			prebuilt_failed.emit("预建候选不支持地图预览模式")
			return false
		var loaded := _load_studio_map(preview_path)
		if not loaded.get("ok", false):
			var message := "地图预览加载失败：%s" % loaded.get("error", "未知错误")
			push_error(message)
			if DisplayServer.get_name() != "headless":
				OS.alert(message, "Godot 地图预览")
			get_tree().quit(1)
			return false
		chapter = loaded.chapter
		chapter["studio_asset_root"] = CmdArgs.get_string("studio-assets-root", "")
		if chapter.get("mapType") == "scene" or chapter.playerUnits.is_empty() or chapter.enemyUnits.is_empty():
			_studio_map_preview = true
			return true
		_studio_battle = true
		get_window().title = "战斗测试 · %s" % chapter.name
		args = {"chapter": chapter, "return_to": scene_file_path}
	if _prebuilt_mode:
		# 候选参数最小结构校验：controller 已做过详尽校验，这里兜底装配期失败
		# （缺 chapter / 非 Dictionary → 预建失败而非静默回退独立调试图）。
		var candidate_chapter: Variant = args.get("chapter", null)
		if not (candidate_chapter is Dictionary) or (candidate_chapter as Dictionary).is_empty():
			prebuilt_failed.emit("预建候选缺少战场数据（chapter）")
			return false
	if chapter.is_empty() and args.is_empty():
		var sample := BattlefieldLoaderScript.load_battlefield(DEBUG_BATTLEFIELD)
		if not sample.get("ok", false):
			push_error("独立战场调试地图加载失败：%s" % sample.get("error", "未知错误"))
			if _prebuilt_mode:
				prebuilt_failed.emit("预建候选参数为空")
			return false
		setup_battle(sample.chapter, scene_file_path)
		_standalone_debug = true
	if args.has("chapter"):
		chapter = args["chapter"]
		return_to_scene = args.get("return_to", BATTLE_LIST_SCENE)
		block_titles = chapter.get("blockTitles", [])
		_remap_legacy_studio_roots()
	# 战旗记录参数：save_identity 非空开启自动存档；save_state 非空表示恢复进度
	_save_identity = String(args.get("save_identity", ""))
	_save_state = args.get("save_state", {})
	_save_notice = String(args.get("save_notice", ""))
	_campaign_token = String(args.get("campaign_token", ""))
	# 冒险出征注入的档案难度档（campaign_battle_bridge）；空 = 非冒险局，
	# 敌方 AI 难度回退全局 Settings（_configure_battle_core 消费）。
	_args_difficulty = StringName(String(args.get("difficulty", "")))
	if not _campaign_token.is_empty():
		_save_identity = ""
		if not bool(args.get("campaign_resume", false)):
			_save_state = {}
	# 击杀掉落上下文（W4）：种子 = 战场 id + campaign token 的哈希 —— 独立随机流，
	# 不消耗全局 randf（结算/经验契约不变），同一场战斗重放/保存重试掷出相同掉落；
	# 无 drop_table 的敌人零随机消费。pending_loot 每次 进 战 斗 重 置（chapter 每次新建，
	# 此处显式赋空防实例复用污染）。
	_drop_rng = RandomNumberGenerator.new()
	_drop_rng.seed = hash("%s|%s" % [String(chapter.get("id", "")), _campaign_token])
	if _save_state.is_empty():
		chapter["pending_loot"] = []
	_drop_ctx = { "rng": _drop_rng, "loot": chapter["pending_loot"], "rolled": {} }
	_setup_story_captions()
	return true


## _ready 拆分件②：网格 + 单位 + 回合 + 回合编排器 + 战旗持久化 + 托管接管。
func _configure_battle_grid() -> void:
	# 死亡单位只在恢复局出现，跳过入格。
	grid = GridSystem.new(chapter.width, chapter.height, chapter.map)

	grid.apply_buildings(chapter.get("buildings", []), chapter.get("user_assets", {}))
	for u in chapter.playerUnits + chapter.enemyUnits:
		if not u.isDead:
			grid.place_unit(u, u.position.x, u.position.y)


func _configure_battle_core() -> void:
	turn = TurnManager.new(chapter.playerUnits + chapter.enemyUnits)
	turn.victory = chapter.get("victory", { &"type": &"rout" })
	turn.defeat = chapter.get("defeat", {})
	add_child(turn)
	# 1b. 回合编排器（敌方 AI + 玩家方托管）
	turn_director = TurnDirector.new()
	turn_director.setup(grid, turn, chapter, _unit_sprites)
	turn_director.tactical_enemy_positioning = bool(chapter.get("tactical_enemy_positioning", false))
	_action_history.rewinds_remaining = int(chapter.get("undo_limit", -1))
	# AI 难度档：冒险出征注入的档案难度优先（非法/缺失由 validate 拦下）；
	# 非冒险局或未注入时回全局设置（非法/缺失由 normalize 回 normal）。
	if AIDifficulty.validate(_args_difficulty):
		turn_director.enemy_difficulty = _args_difficulty
	else:
		turn_director.enemy_difficulty = AIDifficulty.normalize(Settings.enemy_ai_difficulty)
	turn_director.host_difficulty = AIDifficulty.normalize(Settings.host_ai_difficulty)
	# 1a. 战旗持久化模块（完整行动边界提交；toast 经 battle_ui 回交，调用时才求值）
	_save = BattleSaveScript.new()
	var campaign_commit := Callable()
	if not _campaign_token.is_empty():
		campaign_commit = func(saved_chapter: Dictionary, saved_state: Dictionary) -> Dictionary:
			var campaign_session: Node = get_tree().root.get_node_or_null("CampaignSession")
			if campaign_session == null:
				return {"ok": false, "error": "冒险服务不可用"}
			return campaign_session.save_battle_progress(_campaign_token, saved_chapter, saved_state)
	_save.setup(
		_save_identity,
		_save_state,
		turn,
		turn_director,
		func(msg: String) -> void: battle_ui.show_toast(msg),
		campaign_commit
	)
	# 预建候选在就绪前不落盘（dormant）；start_prebuilt 解除。
	if _prebuilt_mode:
		_save.dormant = true
	_inject_turn_director_callables()
	add_child(turn_director)
	var args: Dictionary = _prebuilt_args if _prebuilt_mode else SceneArgs.battle_args
	if args.get("hosting", false):
		turn_director.set_hosting(true)

func _configure_render_layer() -> void:

	_setup_b2_render()
	# 2b. 演出音效/结算视觉模块（_build_ui 的信号连接走 battle 侧委托，先建实例与别名）
	_sfx = BattleSfxScript.new()
	_sfx.name = "BattleSfx"
	add_child(_sfx)
	_sfx.setup(grid)
	_presentation_audio = _sfx.audio_player
	_presentation_sound_cache = _sfx.sound_cache
	_result_stage = BattleResultStageScript.new()
	_result_stage.name = "BattleResultStage"
	add_child(_result_stage)
	_result_stage.setup(_unit_sprites)
	_result_visual_states = _result_stage.states


## _ready 拆分件④：UI 层 + 托管偏好面板 + 退出按钮/续玩提示 + 单位 sprite。
func _configure_ui_layer() -> void:
	# 3. UI 层（屏幕空间，两种模式共用）
	_build_ui()
	# 预建候选：battle_ui 是 CanvasLayer，不随父 Node2D 的 visible 隐藏，
	# 须显式收起 HUD，start_prebuilt（正式接管）时恢复。
	if _prebuilt_mode:
		battle_ui.visible = false
	# 章回剧情幕表现接线（HUD 遮挡 + mode 锁经回调，模块不持有本场景）
	if _story_flow != null:
		_story_flow.setup_presentation(
			battle_ui, Callable(self, "_mode_now"), _set_mode_from_director, Mode.ANIMATING
		)
	# 记录/回退接线簇（数据本体在 _action_history；快照回写后状态机复位经回调回本场景）
	_history_flow = BattleHistoryFlowScript.new()
	_history_flow.setup(
		_action_history, grid, turn, chapter, _unit_sprites, _result_stage, _drop_ctx, battle_ui,
		Callable(self, "_sync_sprite_facing"),
		Callable(self, "_reset_state_after_rewind"),
		Callable(self, "_cancel_next_unit_handoff"),
		Callable(self, "_commit_snapshot")
	)
	# 胜负结算接线（收据/结果演出在模块；_check_battle_end 判定仍在本文件）
	_settlement = BattleSettlementFlowScript.new()
	_settlement.name = "BattleSettlementFlow"
	add_child(_settlement)
	_settlement.setup(
		turn, grid, chapter, battle_ui, _campaign_token, _standalone_debug or _studio_battle, return_to_scene,
		Callable(self, "_restore_result_visuals"),
		Callable(self, "_play_story_post_battle_act")
	)
	# 托管偏好面板模块（容器由 battle_ui 提供；数据面读写走 turn_director）
	_pref_panel = BattlePrefPanelScript.new()
	_pref_panel.name = "BattlePrefPanel"
	add_child(_pref_panel)
	_pref_panel.setup(grid, turn_director, battle_ui.get_pref_panel_container())
	turn_director.update_host_btn_text()

	if not _save_identity.is_empty() or not _campaign_token.is_empty():
		battle_ui.set_exit_callback(_on_exit_to_list)
	if _save_notice != "" and not _prebuilt_mode:
		battle_ui.show_toast(_save_notice)
	# 战场内容热重载：本地 live-sync 战役出征时监听战役侧变化（控制器自判激活条件）。
	# 预建候选不在此挂载（隐藏候选弹提示/换基线都为时过早），start_prebuilt 才挂。
	if not _prebuilt_mode:
		_setup_hot_reload()
	# 4. 单位
	for u in grid.units.values():
		_sprites.spawn(u)
	_sprites.orient_to_opponents()


## 把逻辑朝向 unit.facing（网格空间）同步到 sprite 世界朝向。

## 开场、移动撤销和攻击演出复用；旧档没有朝向时保留 sprite 原朝向。
## （契约兼容委托：BattleHistoryFlow 经 Callable 注入本名；权威实现 BattleSpriteFlow.sync_facing）
func _sync_sprite_facing(unit: Dictionary) -> void:
	_sprites.sync_facing(unit)


## _ready 拆分件⑤：沉浸相机 + 演出特效/镜头踢击/行动演出模块。
func _configure_action_modules() -> void:
	# 沉浸演出相机（先建：镜头踢击/演出开关联动用它）
	_immersive_camera = ImmersiveCameraScript.new()
	_immersive_camera.name = "ImmersiveCamera"
	add_child(_immersive_camera)
	_immersive_camera.setup(board.camera)
	_immersive_camera.set_enabled(Settings.battle_immersive_presentation)
	battle_ui.immersive_presentation_changed.connect(_immersive_camera.set_enabled)

	# B2 headless 无相机时 renderer._terrain_3d 为 null，遮挡自然停用。
	_immersive_camera.setup_occlusion(renderer._terrain_3d)
	# 演出特效模块（飘字/抖动；坐标经适配方法注入）
	_fx = BattleFxScript.new()
	_fx.name = "BattleFx"
	add_child(_fx)
	_fx.setup(
		grid,
		_unit_sprites,
		Callable(self, "_float_cell_to_screen"),
		Callable(battle_ui, "get_float_text_container")
	)
	# 行动演出镜头踢击（strike/return 相位附加位移；strike 出手音经 BattleSfx 回调）
	_camera_kick = BattleCameraKickScript.new()
	_camera_kick.name = "BattleCameraKick"
	add_child(_camera_kick)
	_camera_kick.setup(
		_unit_sprites,
		_immersive_camera,
		Callable(self, "_b2_camera"),
		Callable(_sfx, "play_strike")
	)
	action_anim = ActionAnimScript.new()
	action_anim.name = "ActionAnim"
	add_child(action_anim)
	action_anim.setup(
		_unit_sprites,
		board.camera,
		Callable(_fx, "spawn_action_float_text")
	)
	action_anim.phase_started.connect(_camera_kick.on_phase_started)
	action_anim.finished.connect(_camera_kick.on_anim_finished)
	# 命中时播放音效与实际伤害数字。
	action_anim.impact_presented.connect(_on_impact_presented)

	# 开关跟随沉浸设置，旧沉浸相机从此不再被驱动（模块保留，契约另测）。
	# 平时隐藏（否则空舞台/收尾黑幕会盖住战场），演出开始才显示。
	_stage_layer = CanvasLayer.new()
	_stage_layer.name = "ImmersiveStageLayer"
	_stage_layer.layer = 99
	_stage_layer.visible = false
	add_child(_stage_layer)
	var stage_container := SubViewportContainer.new()
	stage_container.name = "ImmersiveStageContainer"
	stage_container.set_anchors_preset(Control.PRESET_FULL_RECT)
	stage_container.stretch = true
	stage_container.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_stage_layer.add_child(stage_container)
	_immersive_stage = ImmersiveStageScript.instantiate() as ImmersiveStage
	_immersive_stage.weapon_chapter = chapter
	stage_container.add_child(_immersive_stage)
	_immersive_stage.set_enabled(_standalone_debug or Settings.battle_immersive_presentation)
	# 关卡配置的演出背景（按快照取场景，未指定时默认花海）。
	var backdrop_id := String(chapter.get("backdrop", ""))
	var asset: Variant = chapter.get("user_assets", {}).get(backdrop_id)
	var config: Dictionary = {}
	if asset is Dictionary and asset.get("kind") == "stage" and asset.get("stage") is Dictionary:
		config = asset.stage
	_immersive_stage.set_backdrop_scene(
		BattleBackdropScript.scene_index_for_id(str(config.get("preset", ""))), config
	)
	if _standalone_debug:
		battle_ui.immersive_toggle.set_pressed_no_signal(true)
	battle_ui.immersive_presentation_changed.connect(_immersive_stage.set_enabled)
	_immersive_stage.strike_scheduled.connect(_sfx.play_strike)
	_immersive_stage.impact_presented.connect(_sfx.play_impact)
	_immersive_stage.presentation_started.connect(_on_immersive_stage_started)
	_immersive_stage.presentation_finished.connect(_on_immersive_stage_finished)


## _ready 拆分件⑥：回合信号 + viewport resize（仅 B2 需要重居中）。
func _configure_turn_signals() -> void:
	# 5. 输入 + 回合
	turn.condition_tick.connect(_on_condition_tick)
	turn.phase_player.connect(_on_player_phase)
	turn.phase_enemy.connect(_on_enemy_phase)
	get_viewport().size_changed.connect(_on_viewport_resized)


## _ready 拆分件⑦：恢复进度或启动首个玩家回合，最后发出 battle_ready
## （battle_ready 语义 = 完全就绪，含首回合复位/冷却/buff tick）。
func _start_first_turn_or_resume() -> void:
	var resume_state := _save.consume_pending_state()
	if not resume_state.is_empty():
		# 恢复进度：不复位列标志/不重跑开局 tick，直接进保存时的阶段
		_apply_resume_state(resume_state)
	else:
		# 首个玩家回合必须在 battle_ready 之前启动：
		# 监听方恢复后会立即行动结算，若 start_player_phase 仍在其后执行，
		# 复位 hasActed 会覆盖已落地的结算置位。
		turn.start_player_phase()
	battle_ready.emit()


func _play_encounter_opening() -> void:
	var transition_mode: StringName = &"b2_reveal"
	battle_ui.set_phase_text("遭遇战", Color(0.95, 0.78, 0.32))
	encounter_started.emit(transition_mode)
	print("[Battle] EncounterStart mode=%s" % String(transition_mode))
	_encounter_transition = EncounterTransitionScript.new()
	add_child(_encounter_transition)
	await _encounter_transition.play(transition_mode)
	if not is_inside_tree() or _battle_ended:
		return
	_battle_presentation = BattlePresentationScript.new()
	add_child(_battle_presentation)
	var presentation_camera: Camera3D = board.camera
	await _battle_presentation.play_standoff(
		_unit_sprites, presentation_camera, true
	)
	if not is_inside_tree() or _battle_ended:
		return
	await battle_ui.play_opening(
		CampaignAdapter.victory_text(turn.victory), CampaignAdapter.defeat_text(turn.victory, turn.defeat)
	)


## B2 切场景模式渲染初始化：等距方块地形（像素版 Minecraft 风格，复用世界渲染管线）
func _setup_b2_render() -> void:

	_sunlight = SunlightSystemScript.new()
	_sunlight.name = "BattleSunlight"
	add_child(_sunlight)
	board = IsoBoard.new()
	board.name = "Board"
	add_child(board)
	# 地形柱层（ColumnBatch 逐柱渲染，y_sort 处理柱间遮挡）
	renderer = BattlefieldRendererScript.new()
	board.add_child(renderer)
	# JSON 战场植物层（chapter.props，编辑器放置的具体树/植物）——setup 前注入生效
	renderer.set_custom_props(chapter.get("props", []))
	# 发布战场使用安装版本中的素材快照，编辑器战场继续使用本地素材库。
	# 本地同步模式（studio_blob_root）额外传入服务器扁平 blob 库，素材原位读取。
	var asset_root := String(chapter.get("studio_asset_root", ""))
	var blob_root := String(chapter.get("studio_blob_root", ""))
	var visual_adapter: RefCounted = UserAssetVisualAdapterScript.new() if asset_root.is_empty() else UserAssetVisualAdapterScript.new(asset_root, blob_root)
	var snapshot: Dictionary = chapter.get("user_assets", {})
	renderer.set_custom_assets(visual_adapter.visual_for_entries(
		chapter.get("props", []), chapter.get("tile_overrides", {}),
		{} if asset_root.is_empty() else snapshot))
	renderer.set_building_visuals(visual_adapter.visual_for_buildings(
		chapter.get("buildings", []), snapshot, not asset_root.is_empty()), false)
	renderer.set_block_layout(chapter.get("block_layout", {}))
	renderer.enable_environment()
	renderer.atmosphere.landscape_override = chapter.get("landscape", "")
	renderer.atmosphere.units = _unit_sprites
	renderer.atmosphere.use_sky(_sunlight.world_environment.environment)
	renderer.setup(grid)
	renderer.atmosphere.set_weather(chapter.get("weather", "clear"))
	renderer.set_torch_blocks(chapter.get("torches", []))
	if chapter.has("time_of_day"):
		_lighting_progress = float(chapter["time_of_day"]) / 24.0
	set_lighting_cycle_progress(_lighting_progress)
	# 预建候选不接管全局音频（旧战场 BGM 仍在放；此刻换歌还会打架），
	# start_prebuilt（旧局已释放）时才应用。
	if not _prebuilt_mode:
		_apply_battle_bgm(String(chapter.get("bgm", "")))
	_sync_building_view()
	# 单位 sprite 流水线模块（本函数为预览/完整两条路径共用段，模块在此就位；
	# _unit_sprites 按引用共享，字典仍由本文件持有，契约直戳不受影响）。
	_sprites = BattleSpriteFlowScript.new()
	_sprites.setup(board, renderer, grid, chapter, _sunlight, _unit_sprites, Callable(self, "_damage_camera"))

	range_overlay = RangeOverlay.new()
	add_child(range_overlay)
	range_overlay.setup_world(
		board, grid, block_titles,
		Callable(self, "_b2_cell_to_screen"),
		Callable(renderer, "sort_for"),
		Callable(renderer, "visual_top_level")
	)
	board.center_on_map(chapter.width, chapter.height)
	# B2 相机取景：新全幅布局（srpg_ui）战场占满窗口，不再为侧栏预留；

	# 预留换算用名义 size（isometric_camera_3d._reserved_lateral_world），不受 ActionAnim
	# 推近影响，strike 相位相机位移仍只来自 presentation_offset（演出契约保持）。
	if board.camera != null:
		board.camera.reserved_right_px = 0.0 if srpg_ui else BattleUI.SIDEBAR_WIDTH


func _b2_cell_to_screen(x: int, y: int, level := -1.0) -> Vector2:
	# 范围/路径默认贴可见顶面；显式 level 的菜单定位仍沿用单位站立层。
	if level < 0.0:
		return renderer.top_center_for(x, y)
	return board.cell_to_screen(x, y, level)


## 飘字/特效脚点坐标（默认站立/可见顶面层；BattleFx 经 cell_screen_fn 注入使用，

func _float_cell_to_screen(x: int, y: int) -> Vector2:
	var lvl: int = renderer.visual_top_level(x, y) if renderer != null else 0
	return board.cell_to_screen(x, y, float(lvl))

func _damage_camera() -> Camera3D:
	if is_instance_valid(board):
		return board.camera
	return null


## B2 演出相机（BattleCameraKick 的 presentation_offset 通道）。
func _b2_camera() -> Camera3D:
	if is_instance_valid(board):
		return board.camera
	return null

## renderer.pick_cell 逐层尝试柱顶投影，支持高低起伏地形。
func _pick_battle_cell(screen_pos: Vector2) -> Vector2i:
	return renderer.pick_cell(screen_pos, get_viewport().get_visible_rect().size)


## 把 battle.gd 自己的方法注入 turn_director（让它能回交战斗演出 / 胜负 / 状态机修改，
## 而无需持有父场景引用）。
func _inject_turn_director_callables() -> void:
	turn_director.on_resolve_combat = _resolve_combat
	turn_director.on_resolve_skill = _resolve_skill
	turn_director.on_resolve_item = _resolve_item
	# 普攻统一在 ActionAnim 完成后再刷新死亡/经验；敌方与托管也走同一入口。
	turn_director.on_resolve_combat_async = _resolve_combat_async
	turn_director.on_check_battle_end = _check_battle_end
	# 完整回合结束（敌方相位末尾）走带 end_of_round 语境的判定：defend_turns/seize 生效点
	turn_director.on_round_end_check = _check_battle_end.bind(true)
	turn_director.on_clear_range_highlight = _clear_range_highlight
	turn_director.on_clear_selection = _clear_selection
	turn_director.on_set_mode = _set_mode_from_director
	# 敌方/托管每个单位行动完成后提交一次完整快照
	turn_director.on_action_committed = _commit_snapshot


func _clear_selection() -> void:
	selected_unit = {}


func _set_mode_from_director(m: int) -> void:
	mode = m


func _mode_now() -> int:
	return mode


func _on_viewport_resized() -> void:
	if is_instance_valid(board) and not chapter.is_empty():
		board.center_on_map(chapter.width, chapter.height)


# ============================================================
# UI（屏幕空间）—— 委托给 BattleUI
# ============================================================
func _build_ui() -> void:
	battle_ui = BattleUI.new()
	battle_ui.srpg_ui = srpg_ui
	battle_ui.setup(board, grid, _unit_sprites, turn)
	battle_ui.chapter = chapter

	battle_ui.cell_screen_fn = Callable(self, "_b2_cell_to_screen")
	battle_ui.level_fn = Callable(renderer, "visual_top_level")
	add_child(battle_ui)
	battle_ui.cheer_requested.connect(_on_presentation_cheer)
	battle_ui.collapse_requested.connect(_on_presentation_collapse)
	battle_ui.presentation_sound_requested.connect(_on_presentation_sound)
	_inject_battle_ui_callables()
	battle_ui.build(_on_end_turn, _toggle_hosting, _open_pref_panel)
	# 升级薄演出：挂 battle_ui 顶层（build 后加入 → 绘制序在菜单/预览/结算演出之上），
	# 音效信号复用结算演出的真实素材链（_on_presentation_sound → BattleSfx）。
	_level_up = LevelUpPresentationScript.new()
	_level_up.name = "LevelUpPresentation"
	battle_ui.add_child(_level_up)
	_level_up.sound_requested.connect(_on_presentation_sound)


## 把 battle.gd 的方法注入 battle_ui（让它能回交战斗演出 / 状态机修改 / 胜负判定，
## 而无需持有父场景引用）。
func _inject_battle_ui_callables() -> void:
	battle_ui.on_resolve_combat = _resolve_combat
	battle_ui.on_resolve_skill = _resolve_skill
	battle_ui.on_resolve_item = _resolve_item
	battle_ui.on_finish_player_action = _finish_player_action
	battle_ui.on_clear_selection = _clear_selection
	battle_ui.on_clear_pending_move_undo = _clear_pending_move_undo
	battle_ui.on_cancel_move = _cancel_move
	battle_ui.on_area_preview = _show_area_preview
	battle_ui.on_show_support_range = _show_support_range
	battle_ui.on_clear_support_range = _clear_support_range
	battle_ui.on_select_unit = _select_unit
	battle_ui.on_set_mode = _set_mode_from_director
	# 行动记录（【记录】Tab）：记一条 / 点条目回退
	battle_ui.on_record_action = _on_ui_record_action
	battle_ui.on_rewind_action = _rewind_player_action
	# host_btn 由 battle_ui.build 内部创建，通过回调交给 turn_director
	battle_ui.set_host_btn_callback(func(btn: Button): turn_director.set_host_btn(btn))
	# close_menu 复位 mode（仅当当前是 MENU 态）
	battle_ui.set_menu_closed_callback(_on_menu_closed)
	# SRPG 全幅 HUD：模型构建 / 签名 / 动作转发（状态机仍在本类）
	battle_ui.on_build_hud_model = _build_hud_model
	battle_ui.on_hud_signature = _hud_signature
	battle_ui.on_hud_select_unit = _hud_select_unit
	battle_ui.on_hud_command = _hud_command
	battle_ui.on_hud_undo = _hud_undo
	battle_ui.can_submit_plan = func() -> bool:
		return mode == Mode.MENU and turn.phase == &"player" and not turn_director.is_hosting() and not _battle_ended


# ============================================================
# SRPG 全幅 HUD（模型 + 动作；全部走本类状态机与权威接口）
# ============================================================
## 状态签名：任何影响 HUD 的量变化才重建模型（每帧比对，字符串拼接成本可忽略）。
func _hud_signature() -> String:
	var parts: PackedStringArray = []
	parts.append(str(mode))
	parts.append(String(selected_unit.get(&"id", "")))
	parts.append(str(turn.phase))
	parts.append(str(turn.turn_number))
	parts.append(str(turn_director.is_hosting()))
	parts.append(str(_battle_ended))
	parts.append(str(_action_history.labels().size()))
	parts.append(str(_action_history.rewinds_remaining))
	parts.append(str(not _pending_move_undo.is_empty()))
	parts.append(str(battle_ui.is_presentation_active()))
	parts.append(str(battle_ui.is_unit_detail_open()))
	for u in turn.units:
		parts.append("%s:%d:%d:%s" % [String(u.get(&"id", "")), int(u.get(&"hp", 0)), int(u.position.x) * 1000 + int(u.position.y), str(bool(u.get(&"hasActed", false)))])
	return "|".join(parts)


func _build_hud_model() -> Dictionary:
	var unit := selected_unit
	# 详情卡打开时不显示左上指令表（二者同占左上区域；详情卡关闭即恢复）。
	var selected := not unit.is_empty() and mode == Mode.UNIT_SELECTED and not battle_ui.is_unit_detail_open()
	var targets: Array = battle_ui.attack_targets_for(unit, unit.position) if selected else []
	var commands := SrpgBattleAdapterScript.commands_model(
		unit if selected else {},
		targets,
		selected and not SkillData.owned_skills(unit).is_empty(),
		selected and not (unit.get(&"items", []) as Array).is_empty(),
		not turn_director.is_hosting() and mode != Mode.ANIMATING and mode != Mode.ENEMY_TURN
	)
	var can_end := turn.phase == &"player" and not turn_director.is_hosting() \
		and (mode == Mode.IDLE or mode == Mode.UNIT_SELECTED) and not _battle_ended
	var can_undo: bool = turn.phase == &"player" and not turn_director.is_hosting() \
		and mode != Mode.ANIMATING and mode != Mode.ENEMY_TURN and not _battle_ended \
		and _action_history.rewinds_remaining != 0 and not _action_history.entries.is_empty()
	var hud := SrpgBattleAdapterScript.hud_model(
		turn, grid, chapter, unit, commands, can_end, can_undo,
		turn.phase == &"player" and mode == Mode.IDLE and not _battle_ended,
		turn_director.is_hosting()
	)
	hud["action_menu_open"] = mode == Mode.MENU
	return hud


## 行动序头像点选：我方未行动 → 选中并把光标移过去；其它 → 详情面板。
func _hud_select_unit(unit_id: String) -> void:
	if unit_id.is_empty() or mode == Mode.ANIMATING or mode == Mode.ENEMY_TURN \
			or turn_director.is_hosting() or battle_ui.is_picking_skill_target() or battle_ui.has_attack_plan() \
			or (mode == Mode.MENU and not battle_ui.preview_engagement_pair().is_empty()):
		return
	var unit: Dictionary = grid.units.get(StringName(unit_id), {})
	if unit.is_empty():
		for u in turn.units:
			if String(u.get(&"id", "")) == unit_id:
				unit = u
				break
	if unit.is_empty() or bool(unit.get(&"isDead", false)):
		return
	battle_ui.close_unit_detail()
	if StringName(unit.faction) == &"player" and turn.phase == &"player" and not bool(unit.get(&"hasActed", false)):
		cursor_pos = unit.position
		_select_unit(unit)
	else:
		battle_ui.open_unit_detail(unit)


## HUD 指令：仅在我方选中态分发；全部复用现有菜单 / 状态机路径。
func _hud_command(command_id: String, unit_id: String) -> void:
	if command_id == SrpgBattleAdapterScript.CMD_PANEL:
		_toggle_battle_panel()
		return
	if mode == Mode.ANIMATING or mode == Mode.ENEMY_TURN or turn_director.is_hosting():
		return
	var unit := selected_unit
	if not unit_id.is_empty() and String(unit.get(&"id", "")) != unit_id:
		_hud_select_unit(unit_id)
		unit = selected_unit
	if unit.is_empty() or mode != Mode.UNIT_SELECTED:
		return
	match command_id:
		SrpgBattleAdapterScript.CMD_ATTACK, SrpgBattleAdapterScript.CMD_SKILL:
			battle_ui.close_unit_detail()
			if _pending_move_undo.is_empty():
				_pending_move_undo = { &"unit": unit, &"from": unit.position, &"facing": FacingRules.get_facing(unit) }
			battle_ui.open_skill_picker(unit)
		SrpgBattleAdapterScript.CMD_ITEM:
			battle_ui.close_unit_detail()
			if _pending_move_undo.is_empty():
				_pending_move_undo = { &"unit": unit, &"from": unit.position, &"facing": FacingRules.get_facing(unit) }
			battle_ui.open_item_picker(unit)
		SrpgBattleAdapterScript.CMD_WAIT:
			_hud_wait(unit)
		SrpgBattleAdapterScript.CMD_CANCEL:
			_on_cancel()
		_:
			pass


## 待机：与行动菜单「等待」同语义（移动生效、不可撤销、记一条行动、可能自动结束回合）。
func _hud_wait(unit: Dictionary) -> void:
	battle_ui.close_menu()
	battle_ui.close_unit_detail()
	_pending_move_undo.clear()
	unit.hasActed = true
	battle_ui.update_unit_sprite(unit)
	_finish_player_action(unit, "等待 " + String(unit.get(&"name", unit.id)))


## 行动回溯：回退最近一条已结算行动（【记录】Tab 同路径）。
func _hud_undo() -> void:
	var labels := _action_history.labels()
	if labels.is_empty():
		return
	_rewind_player_action(labels.size() - 1)


func _clear_pending_move_undo() -> void:
	_pending_move_undo.clear()


## close_menu 回调：仅当当前是 MENU 态时回到 IDLE（复刻原 _close_menu 的 if mode==MENU 判断）。
func _on_menu_closed() -> void:
	if mode == Mode.MENU:
		mode = Mode.IDLE


func _on_condition_tick(unit: Dictionary, delta: int) -> void:
	_fx.spawn_float_text(unit, "%+d" % delta, Color.LIGHT_GREEN if delta > 0 else Color.SALMON)
	if unit.isDead:
		_on_unit_death(unit)
		_check_battle_end()


func _on_player_phase(turn_num: int) -> void:
	_cancel_next_unit_handoff()
	if _battle_ended:
		return  # 战斗已分胜负，丢弃后续回合信号
	# L1 埋点：回合切换（按 AGENTS.md 调试埋点强制原则）
	print("[turn] === 玩家回合 #%d 开始 ===" % turn_num)
	Sfx.play(&"turn_player")
	mode = Mode.IDLE
	battle_ui.set_phase_text("第 %d 轮 · 我方行动" % turn_num, Color(0.29, 0.87, 0.50))
	# 章回剧情幕：turn_<N>_start 与 boss 幕的回合兜底（boss_engage_or_turn_<N>，
	# 两条件先到先播，播过一个即不再播）。播完再刷新单位、记 baseline、提交快照，
	# 幕期间 mode=ANIMATING 锁输入，玩家无法在对话下行动。
	await _play_story_turn_act(turn_num)
	_sprites.refresh_all()
	# 行动记录：首个玩家回合开始记 baseline，整场战斗累积（跨回合可回退）
	if _history_flow != null:
		_history_flow.ensure_baseline()
	_commit_snapshot()
	# 托管模式下不需要手动选中（托管自己驱动），跳过 debug_auto_select 避免范围墙未入树报错
	if SceneArgs.battle_args.get("debug_auto_select_first_player", false) and not turn_director.is_hosting():
		SceneArgs.battle_args.erase("debug_auto_select_first_player")
		for u in grid.units.values():
			if u.faction == &"player" and not u.hasActed and not u.isDead:
				_select_unit(u)
				break
	# 托管：玩家回合自动跑移动+攻击
	if turn_director.is_hosting():
		turn_director.start_player_auto_phase()
	elif turn.all_player_acted():
		_on_end_turn.call_deferred()


func _on_enemy_phase(turn_num: int) -> void:
	_cancel_next_unit_handoff()
	if _battle_ended:
		return  # 战斗已分胜负，丢弃后续回合信号
	# L1 埋点：回合切换
	print("[turn] === 敌方回合 #%d 开始 ===" % turn_num)
	Sfx.play(&"turn_enemy")
	battle_ui.set_phase_text("第 %d 轮 · 敌方行动" % turn_num, Color(0.97, 0.44, 0.44))
	mode = Mode.ENEMY_TURN
	_clear_range_highlight()
	# TurnManager 已在信号前复位敌方行动状态；立即恢复存活单位亮度与顶部状态。
	_sprites.refresh_all()
	_commit_snapshot()

	# 增援：敌方回合开始时刷入到点波次（先于 AI，使新单位本回合即可行动）
	_spawn_due_reinforcements(turn_num)

	turn_director.start_enemy_phase()


## 刷入到点增援并补齐 sprite/快照。恢复局敌方回合重入时同样走这里。
func _spawn_due_reinforcements(turn_num: int) -> void:
	var spawned: Array = ReinforcementSpawner.spawn_due(chapter, grid, turn, turn_num)
	if spawned.is_empty():
		return
	if _cheats != null:
		_cheats.sync_units()
	for u in spawned:
		_sprites.spawn(u)
		var us: UnitSprite3D = _unit_sprites[u.id]
		us.update_state()
	_sprites.orient_to_opponents()
	print("[reinforcement] 第 %d 轮敌方回合刷入 %d 个增援" % [turn_num, spawned.size()])
	_commit_snapshot()


# ============================================================
# 战旗持久化（BattleSave 模块；battle.gd 保留委托以维持注入面）
# ============================================================
## 在完整行动边界提交（回合开始 / 行动收尾 / 终局）。result 非空表示终局记录。
## 逻辑在 BattleSave.commit；turn_director.on_action_committed 与终局路径都调本委托。
func _commit_snapshot(result: StringName = &"") -> void:
	if _save != null:
		_save.commit(chapter, result)


## 恢复进度：不复位行动标志、不重跑开局 tick（冷却/buff 由存档单位数据承载）。
## 保存时若已分胜负则直接重演结算画面。
func _apply_resume_state(state: Dictionary) -> void:
	var phase: StringName = state.get("phase", &"player")
	turn.restore_state(phase, int(state.get("turn_number", 1)))
	turn_director.restore_prefs(state.get("prefs", {}))
	turn_director.set_hosting(bool(state.get("hosting", false)))
	var result: StringName = state.get("result", &"")
	print("[battle] Resume turn=%d phase=%s hosting=%s result=%s" % [
		turn.turn_number, String(phase), str(turn_director.is_hosting()), String(result)])
	if result == &"win" or result == &"lose":
		_battle_ended = true
		mode = Mode.ANIMATING
		_restore_result_visuals()
		_settlement.present_result(result)
		return
	if phase == &"player":
		_on_player_phase(turn.turn_number)
	else:
		battle_ui.set_phase_text("第 %d 轮 · 敌方行动" % turn.turn_number, Color(0.97, 0.44, 0.44))
		mode = Mode.ENEMY_TURN
		_clear_range_highlight()
		_sprites.refresh_all()
		_spawn_due_reinforcements(turn.turn_number)
		turn_director.start_enemy_phase()


## 「退出战斗」按钮：回到 return_to_scene；落盘由 _exit_tree 的 flush 兜底。
func _on_exit_to_list() -> void:
	if mode == Mode.ANIMATING and not _battle_ended:
		return  # 行动演出中不允许退出（防半行动快照）
	if mode == Mode.ENEMY_TURN:
		return  # 敌方回合推进中不允许退出
	if not _campaign_token.is_empty():
		var result: StringName = _settlement.campaign_result() if _battle_ended else &"abandon"
		if not _settle_campaign(result):
			return
	battle_ui.close_menu()
	var tree := get_tree()
	if tree != null:
		if not _campaign_token.is_empty():
			SceneArgs.battle_args = {}
		if _studio_battle:
			tree.quit()
			return
		tree.change_scene_to_file(return_to_scene)


## ---------------------------------------------------------------------------
## 战场内容热重载（P2/P3，见 docs/plans/godot_content_sdk.md 与 battle_hot_reload.gd）
## ---------------------------------------------------------------------------


## 仅 debug 构建 + campaign_token 非空 + 会话端具备 live 出征来源时挂载控制器。
## 控制器内部再做二次判定（studio_live_source 非空、监听端可用），不满足即全惰性。
func _setup_hot_reload() -> void:
	if _studio_map_preview or _standalone_debug:
		return
	if not OS.is_debug_build():
		return
	if _campaign_token.is_empty():
		return
	var session: Node = get_tree().root.get_node_or_null("CampaignSession")
	if session == null or not session.has_method("studio_live_source"):
		return
	_hot_reload = BattleHotReloadScript.new()
	_hot_reload.name = "BattleHotReload"
	add_child(_hot_reload)
	_hot_reload.setup(self, battle_ui)


## 战场热重载的「玩家空闲」口径：控制器按此排队弹提示与执行交接。
func _is_hot_reload_idle() -> bool:
	if mode != Mode.IDLE or _battle_ended:
		return false
	if turn_director != null and is_instance_valid(turn_director) and turn_director.is_hosting():
		return false
	if turn != null and is_instance_valid(turn) and String(turn.phase) != "player":
		return false
	return not (battle_ui != null and is_instance_valid(battle_ui) and (
		battle_ui.has_open_menu()
		or battle_ui.is_intel_modal_open()
		or battle_ui.is_unit_detail_open()
		or battle_ui.is_preview_open()
		or battle_ui.is_picking_skill_target()
	))


## 出征令牌只读访问（battle_hot_reload 交接事务用）。
func campaign_token() -> String:
	return _campaign_token


## 战场热重载交接成功后由控制器调用：本场战斗被新场景原子取代，
## BattleSave 停写回（新出征态已由会话端 commit_live_reload 落盘）。
func mark_hot_reload_superseded() -> void:
	if _save != null:
		_save.retired = true


## 解析单位的自定义角色立绘帧（P3）（契约兼容委托，studio_presentation_scene
## 直戳；权威实现 BattleSpriteFlow.studio_frame_for；注释见模块）。
func _studio_frame_for(u: Dictionary) -> Dictionary:
	return _sprites.studio_frame_for(u)


# ============================================================
# 输入
# ============================================================
var _panning := false
var _pan_last := Vector2.ZERO
var _dragged := false
## hover 路径重算节流：上次重算时间（毫秒），避免鼠标快速移动时高频跑 find_path + 重建箭头。
var _last_path_update_msec := 0
## 临时平移（按住空格）：松开恢复普通点击/拖拽语义。
var _space_pan_active := false


func _is_presentation_skip_event(event: InputEvent) -> bool:
	if event is InputEventKey:
		var key := event as InputEventKey
		return key.pressed and not key.echo and key.keycode in [
			KEY_SPACE, KEY_ENTER, KEY_KP_ENTER, KEY_ESCAPE
		]
	if event is InputEventMouseButton:
		var mouse := event as InputEventMouseButton
		return mouse.pressed and mouse.button_index == MOUSE_BUTTON_LEFT
	return false


func _skip_action_presentation() -> void:
	# 独立舞台演出中：当前出手立即收尾，剩余 impact 只推进状态。
	if _immersive_stage != null and _immersive_stage.is_presenting():
		_immersive_stage.request_skip()
	if action_anim != null and action_anim.is_playing():
		action_anim.skip()


## 舞台路径判定（开关开启 + 事件可演出 + 舞台实例可用）。
func _use_immersive_stage(event: Dictionary, skipped: bool) -> bool:
	return _immersive_stage != null \
		and _immersive_stage.should_present(event, _unit_sprites, skipped)


## 演出开始/结束才显示舞台层：平时空舞台（或收尾黑幕）会盖住真实战场。
## 同时隐藏左右战场侧栏（画布层 100/101 压在舞台层 99 之上），结束后按记录的
## 原可见性精确恢复（原本隐藏的不强行打开）。
func _on_immersive_stage_started(_event: Dictionary) -> void:
	if _stage_layer != null and is_instance_valid(_stage_layer):
		_stage_layer.visible = true
	_hide_battle_side_columns()


func _on_immersive_stage_finished(_event: Dictionary, _skipped: bool) -> void:
	if _stage_layer != null and is_instance_valid(_stage_layer):
		_stage_layer.visible = false
	_restore_battle_side_columns()


func _battle_side_column_nodes() -> Array:
	var nodes: Array = []
	if battle_ui != null and is_instance_valid(battle_ui):
		var sidebar: Control = battle_ui.get_sidebar()
		if sidebar != null:
			nodes.append(sidebar)
	return nodes


func _hide_battle_side_columns() -> void:
	_stage_hidden_columns.clear()
	for column in _battle_side_column_nodes():
		var item: CanvasItem = column
		_stage_hidden_columns[item] = item.visible
		item.visible = false


func _restore_battle_side_columns() -> void:
	for column in _stage_hidden_columns.keys():
		if column != null and is_instance_valid(column):
			var item: CanvasItem = column
			item.visible = _stage_hidden_columns[column]
	_stage_hidden_columns.clear()


## 手势 / 空格 / 滚轮：用 _input（GUI 处理前）确保一定能收到。
## 战场 UI（结束回合按钮 / 菜单面板）命中时让出缩放手势，避免误触。

func _input(event: InputEvent) -> void:
	# B2 遭遇转场期间锁死平移、缩放与旋转。
	if mode == Mode.ANIMATING:
		if battle_ui != null and battle_ui.is_presentation_active() and _is_presentation_skip_event(event):
			battle_ui.skip_presentation()
		elif _is_presentation_skip_event(event):
			_skip_action_presentation()
		get_viewport().set_input_as_handled()
		return
	if event is InputEventKey:
		var cancel_key: InputEventKey = event as InputEventKey
		if mode == Mode.MENU and cancel_key.pressed and not battle_ui.is_intel_modal_open() and cancel_key.keycode in [KEY_UP, KEY_DOWN, KEY_W, KEY_S, KEY_ENTER, KEY_KP_ENTER, KEY_J, KEY_Z]:
			if cancel_key.echo and not CURSOR_KEY_DIRECTIONS.has(cancel_key.keycode) or battle_ui.handle_action_menu_shortcut(cancel_key.keycode):
				get_viewport().set_input_as_handled()
				return
		if cancel_key.is_action_pressed("ui_cancel") or cancel_key.is_action_pressed("menu_back"):
			_on_cancel()
			get_viewport().set_input_as_handled()
			return
	if battle_ui != null and battle_ui.is_intel_modal_open():
		return
	# 按住空格 = 临时平移模式（左键拖地图），松开恢复（与编辑器一致）
	if event is InputEventKey:
		var k := event as InputEventKey
		if k.keycode == KEY_SPACE and not k.echo:
			if k.pressed:
				_space_pan_active = true
			elif _space_pan_active:
				_space_pan_active = false
			get_viewport().set_input_as_handled()
			return
	# 捏合/滚动手势分支必须与上面的 Key 分支平级——
	# 曾误写成 elif 挂在 `if event is InputEventKey` 内，手势事件永远不可能是 Key，整段成为死代码。
	if event is InputEventMagnifyGesture:
		var g := event as InputEventMagnifyGesture
		if battle_ui.is_over_ui(g.position):
			return
		var factor := clampf(1.0 / g.factor, 0.5, 2.0)
		board.zoom_by(factor, g.position, get_viewport().get_visible_rect().size)
		get_viewport().set_input_as_handled()
		return
	if event is InputEventPanGesture:
		var g := event as InputEventPanGesture
		if battle_ui.is_over_ui(g.position):
			return
		if absf(g.delta.y) > absf(g.delta.x):
			var factor := clampf(1.0 + g.delta.y * 0.08, 0.75, 1.25)
			board.zoom_by(factor, g.position, get_viewport().get_visible_rect().size)
			get_viewport().set_input_as_handled()
		return


# ============================================================
# 输入路由
# ============================================================
## 方向键与 WASD 共用移动方向，允许系统按键重复事件。
const CURSOR_KEY_DIRECTIONS := {
	KEY_UP: Vector2i.UP,
	KEY_W: Vector2i.UP,
	KEY_DOWN: Vector2i.DOWN,
	KEY_S: Vector2i.DOWN,
	KEY_LEFT: Vector2i.LEFT,
	KEY_A: Vector2i.LEFT,
	KEY_RIGHT: Vector2i.RIGHT,
	KEY_D: Vector2i.RIGHT,
}

var _key_handlers: Dictionary = {}


func _unhandled_input(event: InputEvent) -> void:
	if _studio_map_preview:
		_handle_studio_preview_input(event)
		return
	if mode == Mode.ANIMATING:
		_handle_input_while_animating(event)
		return
	if battle_ui != null and battle_ui.is_intel_modal_open():
		if event is InputEventKey and event.keycode == KEY_I and event.pressed and not event.echo:
			_toggle_battle_panel()
		get_viewport().set_input_as_handled()
		return
	if event is InputEventKey:
		_handle_key_input(event as InputEventKey)
	elif event is InputEventMouseButton:
		_handle_mouse_button_input(event as InputEventMouseButton)
	elif event is InputEventMouseMotion:
		_handle_mouse_motion_input(event as InputEventMouseMotion)


## 演出期间只保留「跳过」语义，其余输入一律吞掉。
func _handle_input_while_animating(event: InputEvent) -> void:
	if battle_ui != null and battle_ui.is_showing_objectives():
		get_viewport().set_input_as_handled()
		return
	if battle_ui != null and battle_ui.is_presentation_active() and _is_presentation_skip_event(event):
		battle_ui.skip_presentation()
	elif _is_presentation_skip_event(event):
		_skip_action_presentation()
	get_viewport().set_input_as_handled()


func _handle_studio_preview_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		match event.button_index:
			MOUSE_BUTTON_LEFT, MOUSE_BUTTON_MIDDLE:
				_handle_middle_click(event)
			MOUSE_BUTTON_WHEEL_UP:
				_handle_wheel_zoom(event, 0.9)
			MOUSE_BUTTON_WHEEL_DOWN:
				_handle_wheel_zoom(event, 1.1)
	elif event is InputEventMouseMotion and _panning:
		board.pan(event.relative.x, event.relative.y)
	elif event is InputEventKey and event.pressed and not event.echo:
		match event.keycode:
			KEY_X:
				_rotate_camera(1)
			KEY_R:
				_reset_camera_rotation()
			KEY_ESCAPE:
				get_tree().quit()


func _handle_key_input(k: InputEventKey) -> void:
	if not k.pressed or (k.echo and not CURSOR_KEY_DIRECTIONS.has(k.keycode)):
		return
	if not k.echo and battle_ui != null and battle_ui.handle_action_menu_shortcut(k.keycode):
		get_viewport().set_input_as_handled()
		return
	var handler: Callable = _key_route().get(k.keycode, Callable())
	if handler.is_valid():
		handler.call()
		if k.keycode in [KEY_Q, KEY_E]:
			get_viewport().set_input_as_handled()


func _key_route() -> Dictionary:
	if _key_handlers.is_empty():
		_key_handlers = {
			KEY_ESCAPE: Callable(self, "_on_cancel"),
			KEY_K: Callable(self, "_on_cancel"),
			KEY_ENTER: Callable(self, "_on_confirm"),
			KEY_Z: Callable(self, "_on_confirm"),
			KEY_J: Callable(self, "_on_confirm"),
			KEY_Q: Callable(self, "_cycle_movable_unit").bind(-1),
			KEY_E: Callable(self, "_cycle_movable_unit").bind(1),
			KEY_X: Callable(self, "_rotate_camera").bind(1),
			KEY_R: Callable(self, "_reset_camera_rotation"),
			KEY_T: Callable(self, "_toggle_enemy_danger"),
			KEY_G: Callable(self, "_toggle_all_enemy_danger"),
			KEY_I: Callable(self, "_toggle_battle_panel"),
		}
		for key: Key in CURSOR_KEY_DIRECTIONS:
			var direction: Vector2i = CURSOR_KEY_DIRECTIONS[key]
			_key_handlers[key] = Callable(self, "_move_cursor").bind(direction.x, direction.y)
	return _key_handlers


func _rotate_camera(step: int) -> void:
	board.camera.rotate_step(step)
	_sync_building_view()


func _reset_camera_rotation() -> void:
	board.camera.reset_rotation()
	_sync_building_view()


## 建筑前背图按目标四向视角切换；地形几何与站立高度保持原有契约。
func _sync_building_view() -> void:
	if renderer == null or board == null or board.camera == null:
		return
	var quadrant := roundi((float(board.camera.target_yaw_radians) - PI * 0.25) / (PI * 0.5))
	renderer.set_camera_quadrant(posmod(quadrant, 4))


func _handle_mouse_button_input(mb: InputEventMouseButton) -> void:
	match mb.button_index:
		MOUSE_BUTTON_WHEEL_UP:
			_handle_wheel_zoom(mb, 0.9)
		MOUSE_BUTTON_WHEEL_DOWN:
			_handle_wheel_zoom(mb, 1.1)
		MOUSE_BUTTON_LEFT:
			_handle_left_click(mb)
		MOUSE_BUTTON_RIGHT:
			_handle_right_click(mb)
		MOUSE_BUTTON_MIDDLE:
			_handle_middle_click(mb)


func _handle_wheel_zoom(mb: InputEventMouseButton, factor: float) -> void:
	if mb.pressed:
		board.zoom_by(factor, mb.position, get_viewport().get_visible_rect().size)


## 左键：按下（B2）进入平移；释放时非空格平移/非拖拽视为选格点击。
func _handle_left_click(mb: InputEventMouseButton) -> void:
	if mb.pressed:
		_panning = true
		_pan_last = mb.position
	else:
		# 左键释放：非平移、非拖拽时视为选格点击
		if not _space_pan_active and not _dragged:
			_on_tile_click_at_screen(mb.position)
		_panning = false
		_dragged = false


## 右键：查看单位详情面板（任意阵营，不干扰左键的选中/攻击）。
func _handle_right_click(mb: InputEventMouseButton) -> void:
	if not mb.pressed:
		return
	if battle_ui.is_over_ui(mb.position):
		return
	if battle_ui.is_picking_area():
		_on_cancel()
		return
	var detail_cell := _pick_battle_cell(mb.position)
	if detail_cell.x >= 0 and detail_cell.x < grid.width \
			and detail_cell.y >= 0 and detail_cell.y < grid.height:
		var du := grid.unit_at(detail_cell.x, detail_cell.y)
		if not du.is_empty():
			battle_ui.open_unit_detail(du)


## 中键：B2 平移拖拽（按下/释放）。
func _handle_middle_click(mb: InputEventMouseButton) -> void:
	if mb.pressed:
		_panning = true
		_pan_last = mb.position
	else:
		_panning = false


## 屏幕上多个立绘重叠时，悬浮和点击都命中离相机最近的单位。
func _unit_sprite_at_screen(screen_pos: Vector2) -> UnitSprite3D:
	var candidate: UnitSprite3D = null
	var closest := INF
	for raw_sprite in _unit_sprites.values():
		var sprite := raw_sprite as UnitSprite3D
		if not is_instance_valid(sprite) or not sprite.hit_test_screen(screen_pos):
			continue
		var camera := sprite._active_camera()
		var distance := camera.global_position.distance_squared_to(sprite.global_position)
		if distance < closest:
			closest = distance
			candidate = sprite
	return candidate


## 供调试和契约冻结在指定时刻；仅驱动表现层。
func set_lighting_cycle_progress(progress: float) -> void:
	_lighting_progress = fposmod(progress, 1.0)
	var night := SunlightSystemScript.night_amount_for_progress(_lighting_progress)
	if is_instance_valid(_sunlight):
		_sunlight.apply_time(_lighting_progress, night)
	if is_instance_valid(renderer):
		renderer.set_torch_night_amount(night)
		if renderer.atmosphere != null:
			renderer.atmosphere.set_night(night)


func _apply_battle_bgm(bgm_id: String) -> bool:
	if bgm_id.is_empty():
		return false
	var stream := preload("res://scripts/studio/seed_content_resolver.gd").load_audio("res://assets/audio/bgm/%s.mp3" % bgm_id)
	if stream == null:
		push_warning("Battle: 地图 BGM 缺失（%s），保持当前音乐" % bgm_id)
		return false
	var player := get_tree().root.get_node_or_null("Bgm") as AudioStreamPlayer
	if player == null:
		return false
	# 主城连续换曲时只记录首次进入前的播放状态。
	if not is_instance_valid(_battle_bgm_player):
		_battle_bgm_player = player
		_battle_bgm_previous_stream = player.stream
		_battle_bgm_previous_playing = player.playing
		_battle_bgm_previous_paused = player.stream_paused
		_battle_bgm_previous_position = player.get_playback_position()
	var looping := stream.duplicate() as AudioStream
	if looping is AudioStreamMP3:
		(looping as AudioStreamMP3).loop = true
	player.stream = looping
	player.stream_paused = false
	player.play()
	return true


func _restore_battle_bgm() -> void:
	if not is_instance_valid(_battle_bgm_player):
		return
	_battle_bgm_player.stream = _battle_bgm_previous_stream
	if _battle_bgm_previous_playing and _battle_bgm_previous_stream != null:
		_battle_bgm_player.play(_battle_bgm_previous_position)
	else:
		_battle_bgm_player.stop()
	_battle_bgm_player.stream_paused = _battle_bgm_previous_paused
	_battle_bgm_player = null


## 鼠标静止时也更新指针，保证镜头移动、死亡和演出切换后不会留下旧目标。
func _process(delta: float) -> void:
	set_lighting_cycle_progress(_lighting_progress + delta / LIGHTING_CYCLE_SECONDS)
	_refresh_pointer_hover(get_viewport().get_mouse_position())


func _refresh_pointer_hover(mouse: Vector2) -> void:
	if grid == null or battle_ui == null or turn_director == null:
		return
	var candidate: UnitSprite3D = null
	var can_hover := mode in [Mode.IDLE, Mode.UNIT_SELECTED, Mode.MENU] \
		and not turn_director.is_hosting() and not _panning \
		and not battle_ui.is_over_ui(mouse)
	if can_hover:
		candidate = _unit_sprite_at_screen(mouse)
	battle_ui.show_hovered_unit(candidate.unit if candidate != null else {})
	var menu_target := false
	var menu_attack_pick := false
	if mode == Mode.MENU and not turn_director.is_hosting():
		var control := get_viewport().gui_get_hovered_control()
		while control != null:
			if control.has_meta("hover_target_id"):
				candidate = _unit_sprites.get(control.get_meta("hover_target_id")) as UnitSprite3D
				menu_target = true
				# 攻击目标 picker 按钮带 hover_attack_target 标记；
				# 技能/物品 picker 的目标按钮不触发背击/追击战场标记。
				menu_attack_pick = control.has_meta("hover_attack_target")
				break
			control = control.get_parent_control()
	_hovered_enemy = {}
	if candidate != null and candidate.unit.faction != &"player":
		_hovered_enemy = candidate.unit
	_refresh_enemy_danger()
	# 选择物理攻击目标时自动出现背击/追击标记：菜单攻击 picker hover、
	# UNIT_SELECTED 悬停攻击格内敌人、攻击预览面板确认期（pair 由 battle_ui 记录）。
	# hover 离开 / 取消（close_preview 清 pair）/ 技能切换 / 模式变化在此统一兜底清理。
	var engage_defender: Dictionary = {}
	var preview_pair: Dictionary = battle_ui.preview_engagement_pair()
	var selected_id: StringName = selected_unit.get(&"id", &"")
	for raw_sprite in _unit_sprites.values():
		var sprite := raw_sprite as UnitSprite3D
		if not is_instance_valid(sprite):
			continue
		var attack_target := menu_target and sprite == candidate
		if sprite == candidate and not selected_unit.is_empty():
			var pos: Vector2i = sprite.unit.position
			var in_tiles: bool = current_attack_tiles.has("%d,%d" % [pos.x, pos.y])
			attack_target = attack_target or (sprite.unit.faction != selected_unit.faction \
				and in_tiles)
			var can_engage: bool = (menu_attack_pick or mode == Mode.UNIT_SELECTED) \
				and sprite.unit.faction != selected_unit.faction \
				and (in_tiles or menu_attack_pick)
			if can_engage:
				engage_defender = sprite.unit
		var is_selected: bool = sprite.unit.id == selected_id
		sprite.set_hovered(is_selected or sprite == candidate, attack_target and not is_selected)
	if engage_defender.is_empty() and not preview_pair.is_empty():
		engage_defender = preview_pair.get(&"defender", {})
	_update_engagement_marks(engage_defender)


# ============================================================
# 夹击/背击目标标记（选择攻击目标时自动出现）
# ============================================================
## engage 标记缓存 key：hover/目标变化时才重查（_process 每帧调用，避免重复判定）。
var _engage_marks_key := ""


## 统一更新入口（_process 每帧调）：defender 为空或场景不符时清理。
## 判定复用共享权威逻辑（PincerRules/FacingRules，与 CombatSystem.preview 同源），
## 表现层不复写结算口径。
func _update_engagement_marks(defender: Dictionary) -> void:
	if range_overlay == null:
		return
	if defender.is_empty() or selected_unit.is_empty() \
			or mode not in [Mode.UNIT_SELECTED, Mode.MENU]:
		if not _engage_marks_key.is_empty():
			_engage_marks_key = ""
			range_overlay.clear_engagement_marks()
		return
	var key := "%s>%s|%d" % [String(selected_unit.get(&"id", &"")),
		String(defender.get(&"id", &"")), current_attack_tiles.size()]
	if key == _engage_marks_key:
		return
	_engage_marks_key = key
	range_overlay.show_engagement_marks(_build_engagement_marks(selected_unit, defender, turn.units))


## 组装背击/追击标记数据：背击=目标格（FacingRules.is_backstab，与预览面板
## atkBackstab 同式，不分武器类型）；追击=对侧友军格（物理武器才提示——
## PincerRules.pincer_partner + is_physical_weapon，与 preview/结算同口径）。
## allies 池由调用方传全量单位（turn.units / grid.units.values()），
## PincerRules 内部按阵营/存活/位置过滤。静态纯函数：契约测试直调。
static func _build_engagement_marks(attacker: Dictionary, defender: Dictionary, allies: Array) -> Array:
	var marks: Array = []
	if FacingRules.is_backstab(attacker.position, defender):
		marks.append({
			cell = defender.position,
			kind = &"backstab",
			aim = _attack_line_dir(attacker.position, defender.position),
		})
	if PincerRules.is_physical_weapon(attacker):
		var partner: Dictionary = PincerRules.pincer_partner(attacker, defender, allies)
		if not partner.is_empty():
			marks.append({
				cell = partner.position,
				kind = &"pincer",
				aim = _attack_line_dir(partner.position, defender.position),
			})
	return marks


## 正交攻击线方向（斜向或同格返回 ZERO → 无向标记）。
static func _attack_line_dir(from: Vector2i, to: Vector2i) -> Vector2i:
	var dir := to - from
	if (dir.x != 0 and dir.y != 0) or dir == Vector2i.ZERO:
		return Vector2i.ZERO
	if dir.x != 0:
		return Vector2i(signi(dir.x), 0)
	return Vector2i(0, signi(dir.y))


func _handle_mouse_motion_input(mm: InputEventMouseMotion) -> void:
	if _panning:
		_handle_pan_motion(mm)
	elif not _panning:
		_handle_hover_motion(mm)


## 平移拖拽：Ctrl 只水平转视角，否则平移棋盘；位移超阈值记为拖拽（抑制释放点击）。
func _handle_pan_motion(mm: InputEventMouseMotion) -> void:
	if mm.ctrl_pressed:
		board.camera.drag_by(Vector2(mm.position.x - _pan_last.x, 0.0))
	else:
		board.pan(mm.position.x - _pan_last.x, mm.position.y - _pan_last.y)
	_pan_last = mm.position
	if mm.relative.length() > 3:
		_dragged = true

func _handle_hover_motion(mm: InputEventMouseMotion) -> void:
	if mode == Mode.MENU and battle_ui.is_picking_area() and not battle_ui.is_over_ui(mm.position):
		var center := _pick_battle_cell(mm.position)
		if center != cursor_pos and grid.in_bounds(center.x, center.y):
			battle_ui.aim_area(center)
		return
	if turn_director.is_hosting() or mode == Mode.ENEMY_TURN or mode == Mode.ANIMATING \
			or battle_ui.has_open_menu() or battle_ui.is_over_ui(mm.position):
		return
	var hover_cell := _pick_battle_cell(mm.position)
	if hover_cell != cursor_pos:
		cursor_pos = hover_cell
		cursor_visible = true
		range_overlay.update_cursor_particles(hover_cell.x, hover_cell.y, true)
		if grid.in_bounds(hover_cell.x, hover_cell.y):
			battle_ui.show_info_at(hover_cell.x, hover_cell.y)
			_update_hover_path(hover_cell)


func _on_tile_click_at_screen(screen_pos: Vector2) -> void:
	if turn_director.is_hosting():
		return
	if mode == Mode.ENEMY_TURN or mode == Mode.ANIMATING:
		return
	var picking_skill_target := mode == Mode.MENU and battle_ui.is_picking_skill_target()
	if battle_ui.has_open_menu() and not picking_skill_target:
		return
	# 详情面板打开时，左键先关闭它（详情是临时查看，不与操作混用）
	if battle_ui.is_unit_detail_open():
		battle_ui.close_unit_detail()
		return
	if picking_skill_target:
		if battle_ui.is_over_ui(screen_pos):
			return
		if battle_ui.is_picking_area():
			battle_ui.aim_area(_pick_battle_cell(screen_pos), true)
			return
		var sprite := _unit_sprite_at_screen(screen_pos)
		if sprite != null:
			battle_ui.select_skill_target(sprite.unit.id)
			return
	var cell := _pick_battle_cell(screen_pos)
	if cell.x < 0 or cell.x >= grid.width or cell.y < 0 or cell.y >= grid.height:
		return
	if picking_skill_target:
		var unit := grid.unit_at(cell.x, cell.y)
		battle_ui.select_skill_target(unit.get(&"id", &""))
		return
	cursor_pos = cell
	cursor_visible = true
	range_overlay.update_cursor_particles(cell.x, cell.y, true)
	_on_tile_click(cell.x, cell.y)


func _move_cursor(dx: int, dy: int) -> void:
	if turn_director.is_hosting():
		return
	if mode == Mode.ENEMY_TURN or mode == Mode.ANIMATING:
		return
	if battle_ui.is_picking_area():
		battle_ui.aim_area(Vector2i(clampi(cursor_pos.x + dx, 0, grid.width - 1), clampi(cursor_pos.y + dy, 0, grid.height - 1)))
		return
	if battle_ui.has_open_menu():
		return
	cursor_pos = Vector2i(clampi(cursor_pos.x + dx, 0, grid.width - 1), clampi(cursor_pos.y + dy, 0, grid.height - 1))
	cursor_visible = true
	range_overlay.update_cursor_particles(cursor_pos.x, cursor_pos.y, true)
	battle_ui.show_info_at(cursor_pos.x, cursor_pos.y)
	_update_hover_path(cursor_pos)


func _on_confirm() -> void:
	if turn_director.is_hosting():
		return
	if mode == Mode.MENU and battle_ui.is_picking_area():
		battle_ui.aim_area(cursor_pos, true)
		return
	if mode == Mode.MENU and battle_ui.has_open_menu():
		battle_ui.handle_action_menu_shortcut(KEY_ENTER)
		return
	if not grid.in_bounds(cursor_pos.x, cursor_pos.y):
		return
	_on_tile_click(cursor_pos.x, cursor_pos.y)


func _on_cancel() -> void:
	if _cheats != null and _cheats.cancel_teleport():
		return
	if battle_ui != null and battle_ui.is_intel_modal_open():
		battle_ui.set_sidebar_visible(false)
		return
	if turn_director.is_hosting():
		return
	if mode in [Mode.ANIMATING, Mode.ENEMY_TURN]:
		return
	_cancel_next_unit_handoff()
	if mode == Mode.MENU and battle_ui.has_action_submenu():
		if battle_ui.go_back_in_action_menu():
			return
		var unit: Dictionary = _pending_move_undo.get(&"unit", selected_unit)
		if not unit.is_empty():
			battle_ui.cancel_action_preview()
			battle_ui.close_menu()
			battle_ui.open_unit_menu(unit, unit.position, _pending_move_undo.get(&"from", unit.position))
			return
	# 顶层行动菜单的 Esc 才撤销未提交的移动。
	if not _pending_move_undo.is_empty():
		battle_ui.close_unit_detail()
		_cancel_move()
		return
	# 详情面板打开时，ESC 优先关闭它
	if battle_ui.is_unit_detail_open():
		battle_ui.close_unit_detail()
		return
	if battle_ui.has_open_menu():
		# 移动完成后的菜单：ESC = 取消移动，把单位送回原位并重新选中。
		_cancel_move()
		return
	if mode == Mode.UNIT_SELECTED:
		_clear_range_highlight()
		selected_unit = {}

		mode = Mode.IDLE


func _on_end_turn() -> void:
	if turn_director.is_hosting():
		return
	if mode == Mode.IDLE or mode == Mode.UNIT_SELECTED:
		_clear_range_highlight()
		selected_unit = {}
		
		mode = Mode.IDLE
		turn.end_turn()


# ============================================================
# 点击逻辑（与 TS 版一致）
# ============================================================
func _on_tile_click(x: int, y: int) -> void:
	if turn_director.is_hosting():
		return
	if mode == Mode.ENEMY_TURN or mode == Mode.ANIMATING:
		return
	if battle_ui.has_open_menu():
		return
	if _cheats != null and _cheats.pick_cell(Vector2i(x, y)):
		return
	battle_ui.show_info_at(x, y)
	var u := grid.unit_at(x, y)
	if mode == Mode.IDLE:
		if not u.is_empty() and u.faction == &"player" and not u.hasActed:
			_select_unit(u)
	elif mode == Mode.UNIT_SELECTED and not selected_unit.is_empty():
		var key := "%d,%d" % [x, y]
		# 原地点击当前角色：不移动，直接弹行动菜单（攻击/技能/物品/等待无需先移动）。
		if not u.is_empty() and u.id == selected_unit.id:
			_open_menu_in_place()
			return
		if current_move_range.has(key) and u.is_empty():
			_perform_move(selected_unit, Vector2i(x, y))
		elif current_attack_tiles.has(key) and not u.is_empty() and u.faction != &"player":
			var reach: Array = ProfessionData.unit_attack_range(selected_unit)
			var distance: int = GridSystem.distance(selected_unit.position, u.position)
			if distance >= int(reach[0]) and distance <= int(reach[1]):
				_pending_move_undo = { &"unit": selected_unit, &"from": selected_unit.position, &"facing": FacingRules.get_facing(selected_unit) }
				battle_ui.open_skill_picker(selected_unit)
			else:
				# 红格包含移动后射程，必须先走到合法站位，不能隔空结算。
				var stand: Vector2i = _find_attack_stand(u.position)
				if stand.x >= 0:
					_perform_move(selected_unit, stand)
		elif not u.is_empty() and u.faction == &"player" and not u.hasActed:
			_clear_range_highlight()
			_select_unit(u)
		else:
			_on_cancel()


# ============================================================
# 选中 & 范围高亮
# ============================================================
func _select_unit(u: Dictionary) -> void:
	_cancel_next_unit_handoff()
	_clear_attack_preview_targets()
	var selection_changed: bool = selected_unit.get(&"id") != u.id
	selected_unit = u
	mode = Mode.UNIT_SELECTED
	if selection_changed:
		Sfx.play(&"ui_select")
	var res: Dictionary = BattleThreatDataScript.unit_ranges(grid, u)
	current_move_range = res.moveRange
	current_attack_tiles = res.attackTiles
	range_overlay.highlight_range(current_move_range, current_attack_tiles, selected_unit)
	range_overlay.update_cursor_particles(u.position.x, u.position.y, true)


func _clear_range_highlight() -> void:
	range_overlay.clear_range_highlight()
	current_move_range.clear()
	current_attack_tiles.clear()
	_clear_attack_preview_targets()


func _clear_attack_preview_targets() -> void:
	for unit_id: Variant in _attack_preview_ids.keys():
		var sprite := _unit_sprites.get(unit_id) as UnitSprite3D
		if is_instance_valid(sprite):
			sprite.set_attack_preview(false)
	_attack_preview_ids.clear()


func _update_attack_preview_targets(target: Vector2i) -> void:
	var preview_targets: Dictionary = {}
	if selected_unit.is_empty() or mode not in [Mode.UNIT_SELECTED, Mode.MENU]:
		_clear_attack_preview_targets()
		return
	if mode == Mode.UNIT_SELECTED and not current_move_range.has("%d,%d" % [target.x, target.y]):
		_clear_attack_preview_targets()
		return
	var reach: Array = ProfessionData.unit_attack_range(selected_unit)
	for enemy: Dictionary in _living_enemies():
		var distance: int = GridSystem.distance(target, enemy[&"position"])
		if distance < int(reach[0]) or distance > int(reach[1]):
			continue
		var unit_id: Variant = enemy.get(&"id", &"")
		preview_targets[unit_id] = true
	for unit_id: Variant in _attack_preview_ids.keys():
		if preview_targets.has(unit_id):
			continue
		var old_sprite := _unit_sprites.get(unit_id) as UnitSprite3D
		if is_instance_valid(old_sprite):
			old_sprite.set_attack_preview(false)
	for unit_id: Variant in preview_targets.keys():
		var sprite := _unit_sprites.get(unit_id) as UnitSprite3D
		if is_instance_valid(sprite):
			sprite.set_attack_preview(true)
	_attack_preview_ids = preview_targets


## hover 路径指示：选中单位时，按 hover 格类型画路径——
## - hover 移动范围内的空格 → 蓝色路径（移动路径，单位走过去）
## - hover 攻击范围内的敌方单位 → 红色路径（攻击路径）：找一个「相邻于敌人、在移动范围内、空」
##   的攻击站位，画从单位→站位的红色路径（单位走到站位就能打到目标）。
##   要求该站位在移动范围内（单位可达）——否则不显示（单位打不到该目标）。
## 否则清路径。
func _update_hover_path(hover_cell: Vector2i) -> void:
	# 节流：至少 50ms 才重算一次路径（find_path + 重建箭头较重，防鼠标快速移动卡顿）
	var now_msec := Time.get_ticks_msec()
	if now_msec - _last_path_update_msec < 50:
		return
	_last_path_update_msec = now_msec
	if selected_unit.is_empty() or mode != Mode.UNIT_SELECTED:
		range_overlay.clear_path()
		range_overlay.clear_threat_arrows()
		_clear_attack_preview_targets()
		return
	var key := "%d,%d" % [hover_cell.x, hover_cell.y]
	if current_move_range.has(key):
		_update_attack_preview_targets(hover_cell)
	else:
		_clear_attack_preview_targets()
	var hover_unit := grid.unit_at(hover_cell.x, hover_cell.y)
	if not hover_unit.is_empty() and hover_unit.faction != &"player":
		_clear_attack_preview_targets()
		var stand := _find_attack_stand(hover_cell)
		if stand.x >= 0:
			var atk_path := grid.find_path(selected_unit.position, stand, selected_unit.moveType, selected_unit.stats.mov)
			if not atk_path.is_empty() and atk_path.size() >= 2:
				range_overlay.show_path(atk_path, Color(1.0, 0.25, 0.25))
				range_overlay.clear_threat_arrows()
				return
		range_overlay.clear_path()
		range_overlay.clear_threat_arrows()
		return
	# 移动路径：hover 移动范围内的空格 → 蓝色路径 + 所有威胁该落点的敌人抛物线。
	if current_move_range.has(key):
		_update_threat_arrows(hover_cell)
		var path := grid.find_path(selected_unit.position, hover_cell, selected_unit.moveType, selected_unit.stats.mov)
		if not path.is_empty() and path.size() >= 2:
			range_overlay.show_path(path, Color(0.25, 0.55, 1.0))   # 蓝
		else:
			# 当前站位也可能被敌方下回合攻击；无移动路径不能清掉威胁线。
			range_overlay.clear_path()
		return
	range_overlay.clear_path()
	range_overlay.clear_threat_arrows()


## —— 敌方危险预览与技能辅助范围（数据源 battle_threat_data.gd；钉住/全局两层） ——


## 按敌方下回合移动后的完整射程预警，每个能攻击落点的存活敌人各产生一条线。
func _update_threat_arrows(target: Vector2i) -> void:
	if selected_unit.is_empty():
		range_overlay.clear_threat_arrows()
		return
	var sources: Array = BattleThreatDataScript.threats_to(
		grid, _living_enemies(), selected_unit, target,
		BattleThreatDataScript.DEFAULT_CRIT_THRESHOLD, true)
	range_overlay.show_threat_arrows(sources, target)




func _living_enemies() -> Array:
	var enemies: Array = []
	for unit_value: Variant in grid.units.values():
		var unit: Dictionary = unit_value
		if not bool(unit.get(&"isDead", false)) and unit.get(&"faction", &"") != &"player":
			enemies.append(unit)
	return enemies


func _show_area_preview(unit: Dictionary, skill_id: StringName, center: Vector2i, valid: bool) -> void:
	if unit.is_empty():
		range_overlay.clear_area_tiles()
		return
	if not grid.in_bounds(center.x, center.y):
		return
	cursor_pos = center
	cursor_visible = true
	range_overlay.update_cursor_particles(center.x, center.y, true)
	var skill := SkillData.get_skill(skill_id)
	var centers := BattleThreatDataScript.tiles_in_range(grid, unit.position, skill.range)
	var coverage := BattleThreatDataScript.area_tiles(grid, unit.position, center, skill) if valid else {}
	range_overlay.show_area_tiles(centers, coverage)


func _show_support_range(unit: Dictionary, skill_id: StringName) -> void:
	var skill: Dictionary = SkillData.get_skill(skill_id)
	if skill.get(&"targetType", &"") not in [&"self", &"ally", &"aoe_ally"]:
		_clear_support_range()
		return
	var support: Dictionary = BattleThreatDataScript.tiles_in_range(grid, unit[&"position"], skill.get(&"range", [0, 0]))
	if skill.get(&"targetType", &"") == &"self":
		var pos: Vector2i = unit[&"position"]
		support = {"%d,%d" % [pos.x, pos.y]: true}
	range_overlay.show_support_tiles(support)


func _clear_support_range() -> void:
	range_overlay.clear_support_tiles()


func _toggle_enemy_danger() -> void:
	if _hovered_enemy.is_empty():
		return
	var id: StringName = _hovered_enemy.get(&"id", &"")
	if _pinned_enemy_ids.has(id):
		_pinned_enemy_ids.erase(id)
	else:
		_pinned_enemy_ids[id] = true
	_refresh_enemy_danger()


func _toggle_all_enemy_danger() -> void:
	_show_all_enemy_danger = not _show_all_enemy_danger
	_refresh_enemy_danger()


func _refresh_enemy_danger() -> void:
	var enemies: Array = _living_enemies()
	var shown: Array = []
	var signature_parts: Array[String] = [str(_show_all_enemy_danger), str(mode)]
	for unit_value: Variant in grid.units.values():
		var unit: Dictionary = unit_value
		signature_parts.append(str([unit.get(&"id"), unit.get(&"position"), unit.get(&"isDead"), unit.get(&"stats"), unit.get(&"weapon"), unit.get(&"attackRange")]))
	for enemy: Dictionary in enemies:
		var id: StringName = enemy.get(&"id", &"")
		if _show_all_enemy_danger or _pinned_enemy_ids.has(id) or id == _hovered_enemy.get(&"id", &""):
			shown.append(enemy)
			signature_parts.append("显示:" + String(id))
	var signature: String = "|".join(signature_parts)
	if signature == _danger_signature:
		return
	_danger_signature = signature
	range_overlay.show_danger_tiles(BattleThreatDataScript.danger_tiles(grid, shown))


## 返回站位 Vector2i；找不到返回 Vector2i(-1,-1)。
func _find_attack_stand(target_cell: Vector2i) -> Vector2i:
	var best := Vector2i(-1, -1)
	var best_len := 9999
	var attack_range: Array = ProfessionData.unit_attack_range(selected_unit)
	var min_range: int = int(attack_range[0])
	var max_range: int = int(attack_range[1])
	for move_key in current_move_range.keys():
		var p := (move_key as String).split(",")
		var stand := Vector2i(p[0].to_int(), p[1].to_int())
		if stand != selected_unit.position and not grid.unit_at(stand.x, stand.y).is_empty():
			continue
		var attack_dist := absi(stand.x - target_cell.x) + absi(stand.y - target_cell.y)
		if attack_dist < min_range or attack_dist > max_range:
			continue
		var path := grid.find_path(selected_unit.position, stand, selected_unit.moveType, selected_unit.stats.mov)
		if not path.is_empty() and path.size() < best_len:
			best_len = path.size()
			best = stand
	return best


# ============================================================
# 移动
# ============================================================
## 原地弹出行动菜单：不移动即可攻击/技能/物品/等待。
## _pending_move_undo 记录 from == 当前位置，ESC 取消时
## _cancel_move 的无位移分支只关菜单并回到选中态，天然兼容。
func _open_menu_in_place() -> void:
	var u: Dictionary = selected_unit
	_pending_move_undo = { &"unit": u, &"from": u.position, &"facing": FacingRules.get_facing(u) }
	battle_ui.open_unit_menu(u, u.position, u.position)


func _perform_move(u: Dictionary, target: Vector2i) -> void:
	var from_pos: Vector2i = u.position
	var path := grid.find_path(from_pos, target, u.moveType, u.stats.mov)
	_clear_range_highlight()
	if path.is_empty():
		_select_unit(u)
		return
	if path.size() == 1:
		_open_menu_in_place()
		return
	mode = Mode.ANIMATING
	# 取消行动菜单时恢复移动前的位置和朝向。
	_pending_move_undo = { &"unit": u, &"from": from_pos, &"facing": FacingRules.get_facing(u) }
	var us: UnitSprite3D = _unit_sprites[u.id]
	var play_footstep := func(cell: Vector2i) -> void:
		Sfx.play_step(StringName(grid.tile_at(cell.x, cell.y).get(&"type", &"plain")))
	var finish_move := func() -> void:
		grid.place_unit(u, target.x, target.y)
		# 逻辑朝向与逐格动画一致，采用最后一步方向。
		FacingRules.face_move(u, path[path.size() - 2], path[path.size() - 1])
		u.hasMoved = true
		us.update_state()
		battle_ui.open_unit_menu(u, target, from_pos)
		_update_attack_preview_targets(target)
		_update_threat_arrows(target)
	us.move_along_path(path.slice(1), finish_move, play_footstep)


# ============================================================
# 战斗演出
# ============================================================
## 夹击追击结果日志（读 resolver result.pincer，纯表现：结算/死亡已由 resolver
## 落地，这里只补一条引擎日志，玩家在【日志】Tab 可见追击攻击者与伤害）。
func _log_pincer_result(tag: String, result: Dictionary) -> void:
	var pincer: Dictionary = result.get(&"pincer", {})
	if not bool(pincer.get(&"active", false)):
		return
	var partner_id := StringName(pincer.get(&"partner_id", &""))
	var partner_name := String(partner_id)
	if grid != null and grid.units.has(partner_id):
		partner_name = String((grid.units[partner_id] as Dictionary).get(&"name", partner_name))
	print("[%s-pincer] %s 追击 +%d%s" % [
		tag, partner_name, int(pincer.get(&"damage", 0)),
		" 击倒" if bool(pincer.get(&"died", false)) else ""])


## 演出会恢复开演时的姿态；先应用结算后的朝向，使收尾时仍面向目标。
func _sync_attack_facings(attacker: Dictionary, result: Dictionary) -> void:
	_sync_sprite_facing(attacker)
	var pincer: Dictionary = result.get(&"pincer", {})
	if bool(pincer.get(&"active", false)):
		_sync_sprite_facing(grid.units.get(pincer[&"partner_id"], {}))


func _resolve_combat(attacker: Dictionary, defender: Dictionary, on_done: Callable) -> void:
	await _resolve_combat_async(attacker, defender)
	if is_inside_tree() and on_done.is_valid():
		on_done.call()


## 唯一普攻结算入口：先落地 CombatSystem，再完整播放事件，最后统一刷新死亡/经验。
## TurnDirector 敌方/托管直接 await 本函数；手动路径经上方回调包装保持原状态机。
func _resolve_combat_async(attacker: Dictionary, defender: Dictionary) -> void:
	_clear_pending_move_undo()
	_clear_range_highlight()
	mode = Mode.ANIMATING
	print("[combat] %s → %s atk_hp=%d def_hp=%d" % [
		attacker.name, defender.name, attacker.hp, defender.hp])
	var atk_us: UnitSprite3D = _unit_sprites[attacker.id]
	var def_us: UnitSprite3D = _unit_sprites[defender.id]
	# 结算（execute+死亡标志+hasActed+经验）走共享 resolver；演出在结算后播放。
	var outcome := BattleActionResolver.resolve_attack(attacker, defender, grid, _drop_ctx)
	var result: Dictionary = outcome[&"combat"]
	_sync_attack_facings(attacker, result)
	var event: Dictionary = result.get(&"attack_event", {})
	var options := turn_director.get_action_anim_options(attacker.id)
	print("[combat-event] impacts=%d anim_speed=%.2f skip=%s" % [
		(event.get(&"impacts", []) as Array).size(),
		float(options.get(&"anim_speed", 1.0)),
		str(options.get(&"skip", false)),
	])
	_log_pincer_result("combat", result)
	if action_anim != null and not event.is_empty():
		var animation_speed := float(options.get(&"anim_speed", 1.0))
		var skipped := bool(options.get(&"skip", false))
		if _use_immersive_stage(event, skipped):
			# 独立舞台路径：隔离 World3D 内逐 impact 演出，真实战场链路不被驱动。
			await _immersive_stage.present(event, _unit_sprites, animation_speed, skipped)
			if not is_inside_tree():
				return
		else:
			await action_anim.play(event, animation_speed, skipped)
			if not is_inside_tree():
				return
	atk_us.update_state()
	def_us.update_state()
	# 死亡收尾（isDead 已由 resolver 置位，这里补 grid 移除 + 演出）
	for victim in outcome[&"deaths"]:
		_on_unit_death(victim)
	atk_us.update_state()
	# 升级薄演出：结算/死亡收尾后、on_done 返还控制与终局判定前，按 exp.levels 播放。
	await _present_level_up(attacker, outcome.get(&"exp", {}))
	# 章回剧情幕：boss 接战（attacker 或 defender 是 boss——被攻击/成为目标/出手
	# 都算接战）触发 boss_engage_or_turn_<N> 幕；纯表现钩子，结算已由共享
	# resolver 完成，未装配/已播过为空跳过。
	await _play_story_boss_engage_act(attacker, defender)


# ============================================================
# 战斗音效（BattleSfx 模块；battle.gd 只留 impact 委托）
# ============================================================
## impact 呈现回调：受击音（伤害飘字由 ActionAnim 的 float_text 链路直达 BattleFx）。
func _on_impact_presented(impact: Dictionary) -> void:
	_sfx.play_impact(impact)
	if renderer != null and renderer.atmosphere != null:
		renderer.atmosphere.impact(impact)


# ============================================================
# 技能 / 物品 演出（统一 ActionAnim；物品保留自身短动画）
# ============================================================
## 技能先落地 SkillSystem，再播放其 attack_event；返回 true 告知 TurnDirector 已自行 await。
func _resolve_skill(caster: Dictionary, targets: Array, skill_id: StringName, center := Vector2i(-1, -1)) -> bool:
	_clear_pending_move_undo()
	_clear_range_highlight()
	if targets.is_empty():
		caster.hasActed = true
		return true
	mode = Mode.ANIMATING
	var atk_us: UnitSprite3D = _unit_sprites.get(caster.id)
	# 结算（execute+死亡标志+hasActed+经验）走共享 resolver；演出在结算后播放。
	# grid 实参启用物理伤害技能的夹击追击（与普攻同规则，见 resolver 文件头）。
	var outcome := BattleActionResolver.resolve_skill(caster, targets, skill_id, _drop_ctx, grid)
	for victim in outcome.deaths:
		var sprite: UnitSprite3D = _unit_sprites.get(victim.id)
		if is_instance_valid(sprite):
			sprite.hold_death_visual = true
	var result: Dictionary = outcome[&"skill"]
	_sync_attack_facings(caster, result)
	var event: Dictionary = result.get(&"attack_event", {})
	var options := turn_director.get_action_anim_options(caster.id)
	print("[skill-event] skill=%s impacts=%d skip=%s" % [
		String(skill_id),
		(event.get(&"impacts", []) as Array).size(),
		str(options.get(&"skip", false)),
	])
	_log_pincer_result("skill", result)
	if action_anim != null and not event.is_empty():
		var animation_speed := float(options.get(&"anim_speed", 1.0))
		var skipped := bool(options.get(&"skip", false))
		var impacts: Array = event.get(&"impacts", [])
		var self_only := impacts.all(func(impact: Dictionary) -> bool:
			return impact[&"target_id"] == caster.id)
		if not skipped:
			var skill := SkillData.get_skill(skill_id)
			if not String(skill.get("effectId", "")).is_empty():
				if _pixel_library.is_empty():
					_pixel_library = PixelEffectLibrary.load_skills()
				var effect := PixelEffectLibrary.resolve_effect(skill, _pixel_library.get("effects", {}))
				if not effect.is_empty():
					var atlas := PixelEffectLibrary.build_atlas(effect)
					if atlas.ok:
						event = event.duplicate()
						event[&"pixel_fx"] = atlas
		# 选格技能以真实地块为中心，所有受影响单位共享一次战棋演出。
		if center.x >= 0:
			event = event.duplicate()
			event[&"area_world"] = IsoProjection.grid_to_world(center, renderer.visual_top_level(center.x, center.y))
			event[&"area_cell"] = center
		if center.x < 0 and not self_only and _use_immersive_stage(event, skipped):
			# 独立舞台路径：隔离 World3D 内逐 impact 演出，真实战场链路不被驱动。
			await _immersive_stage.present(event, _unit_sprites, animation_speed, skipped)
			if not is_inside_tree():
				return true
		else:
			for impact in impacts:
				if impact.has("destination"):
					_fx.impact_cells[impact.target_id] = impact.target_cell
			await action_anim.play(event, animation_speed, skipped)
			if not is_inside_tree():
				return true
			_fx.impact_cells.clear()
		if not skipped:
			var slide: Tween
			for impact in impacts:
				if not impact.has("destination"):
					continue
				var pushed: UnitSprite3D = _unit_sprites.get(impact.target_id)
				if not is_instance_valid(pushed) or pushed.unit.get("isDead", false):
					continue
				if slide == null:
					slide = create_tween().set_parallel().set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
				var cell: Vector2i = impact.destination
				var end := IsoProjection.grid_to_world(cell, renderer.visual_top_level(cell.x, cell.y))
				slide.tween_property(pushed, "global_position", end, 0.16 / maxf(animation_speed, 0.1))
			if slide != null:
				await slide.finished
				if not is_inside_tree():
					return true
	# 统一刷新施法者与全部目标（命中、未命中、治疗、buff 均由事件负责表现）。
	if atk_us != null:
		atk_us.update_state()
	for target_value in targets:
		var target: Dictionary = target_value
		var target_sprite: UnitSprite3D = _unit_sprites.get(target.id)
		if target_sprite != null:
			target_sprite.update_state()
	# 死亡收尾（isDead 已由 resolver 置位，这里补 grid 移除 + 演出）
	for victim in outcome[&"deaths"]:
		_on_unit_death(victim)
	# 升级薄演出：死亡收尾后、返还控制与终局判定前，按 exp.levels 播放。
	await _present_level_up(caster, outcome.get(&"exp", {}))
	mode = Mode.IDLE
	_check_battle_end()
	return true


## 物品演出。item_entry 为 {id, uses}。内部调 ItemSystem.execute。
func _resolve_item(user: Dictionary, targets: Array, item_entry: Dictionary) -> bool:
	_clear_pending_move_undo()
	_clear_range_highlight()
	if targets.is_empty() or item_entry.is_empty():
		user.hasActed = true
		return true
	mode = Mode.ANIMATING
	var us: UnitSprite3D = _unit_sprites.get(user.id)
	# 结算先行（execute+死亡标志+hasActed）走共享 resolver；投掷致死在演出后收尾。
	var outcome := BattleActionResolver.resolve_item(user, targets, item_entry, _drop_ctx)
	_sync_sprite_facing(user)
	var result: Dictionary = outcome[&"item"]
	# 简短使用动画：沿真实世界 Y 轴上抬 6 个美术像素。
	if us != null:
		var start: Vector3 = us.global_position
		var tween := create_tween()
		tween.tween_property(us, "global_position", start + Vector3(0, 6.0 / 32.0, 0), 0.12)
		tween.tween_property(us, "global_position", start, 0.12)
		await tween.finished
	# HP 变化飘字（治疗绿 / 伤害红）
	for h in result.get(&"hp_deltas", []):
		var t: Dictionary = h[&"unit"]
		var delta: int = int(h[&"delta"])
		if delta > 0:
			_fx.spawn_float_text(t, "+%d" % delta, Color(0.29, 0.87, 0.50))
		elif delta < 0:
			_fx.spawn_float_text(t, "-%d" % -delta, Color(0.95, 0.30, 0.30))
			if _unit_sprites.get(t.id) != null:
				_fx.shake_sprite(_unit_sprites[t.id])
	# MP 恢复飘字（蓝）
	for h in result.get(&"mp_deltas", []):
		var t: Dictionary = h[&"unit"]
		_fx.spawn_float_text(t, "+%d MP" % int(h[&"delta"]), Color(0.35, 0.6, 1.0))
	# buff 飘字
	for b in result.get(&"buffed", []):
		var t: Dictionary = b[&"unit"]
		_fx.spawn_float_text(t, String(b[&"desc"]), Color(0.98, 0.84, 0.30))
	# 刷新 sprite
	for h in result.get(&"hp_deltas", []):
		var t: Dictionary = h[&"unit"]
		if _unit_sprites.get(t.id) != null:
			(_unit_sprites[t.id] as UnitSprite3D).update_state()
	await get_tree().create_timer(0.4).timeout
	# 结算（execute+死亡标志+hasActed）走共享 resolver；投掷致死在演出后收尾。
	for victim in outcome[&"deaths"]:
		_on_unit_death(victim)
	mode = Mode.IDLE
	_check_battle_end()
	return true


func _on_unit_death(u: Dictionary) -> void:
	var us: UnitSprite3D = _unit_sprites.get(u.id)
	grid.remove_unit(u)
	if us != null:
		us.hold_death_visual = false
		_result_stage.play_death_fade(StringName(u[&"id"]), us)


# ============================================================
# 经验/升级
# ============================================================
## 经验/升级结算已迁入 BattleActionResolver.gain_exp（与 headless automation 共享单一事实源）。
## 这里保留薄包装：刷新立绘状态，供残留的动态调用兼容。
func _gain_exp(u: Dictionary, amount: int) -> Dictionary:
	var info: Dictionary = BattleActionResolver.gain_exp(u, amount)
	# gain_exp 顶层返回 {amount,gained,levels}；levels 在顶层而非 exp 子字典。
	if not (info.get(&"levels", []) as Array).is_empty():
		Sfx.play(&"ui_levelup")
	if _unit_sprites.has(u.id):
		(_unit_sprites[u.id] as UnitSprite3D).update_state()
	return info


## 升级薄演出入口（普攻/技能结算后统一走这里）：exp_info 为 resolver 返回的
## 顶层 exp 字典 {amount,gained,levels}；空 levels 不展示，options.skip（敌方/
## 托管跳过演出）只发音效不弹窗。await 到弹窗收尾，保证回合状态机不被卡死。
func _present_level_up(u: Dictionary, exp_info: Dictionary) -> void:
	if exp_info.is_empty():
		return
	var levels: Array = exp_info.get(&"levels", [])
	if levels.is_empty() or _level_up == null or not is_inside_tree():
		return
	var options := turn_director.get_action_anim_options(u.id)
	print("[levelup] unit=%s levels=%d skip=%s" % [
		String(u.get(&"name", u.id)), levels.size(), str(bool(options.get(&"skip", false)))])
	await _level_up.play(u, levels, options)


# ============================================================
# 玩家行动收尾（菜单UI在 battle_ui；这里只保留状态机收尾）
# ============================================================
## 玩家手动行动（攻击/技能/物品/等待）结束后的统一收尾。
## label：行动记录文案（battle_ui 传入；空则记「行动 · 单位名」）。
func _finish_player_action(u: Dictionary, label: String = "") -> void:
	_cancel_next_unit_handoff()
	if label.is_empty():
		label = "行动 · " + String(u.get(&"name", u.id))
	_record_player_action(label)
	_clear_range_highlight()
	selected_unit = {}
	if _battle_ended:
		return
	mode = Mode.IDLE
	_commit_snapshot()
	_check_battle_end()
	if _battle_ended or turn.phase != &"player" or turn_director.is_hosting():
		return
	if turn.all_player_acted():
		await get_tree().create_timer(0.3).timeout
		if not _battle_ended and turn.phase == &"player" and turn.all_player_acted() and mode == Mode.IDLE:
			turn.end_turn()
		return
	_next_unit_handoff = create_tween()
	_next_unit_handoff.tween_interval(NEXT_UNIT_DELAY)
	_next_unit_handoff.tween_callback(_select_next_ready_unit.bind(u.id))


func _cancel_next_unit_handoff() -> void:
	if _next_unit_handoff != null:
		_next_unit_handoff.kill()
		_next_unit_handoff = null
	if _next_unit_focus != null:
		_next_unit_focus.kill()
		_next_unit_focus = null


func _select_next_ready_unit(previous_id: StringName) -> void:
	_next_unit_handoff = null
	if _battle_ended or mode != Mode.IDLE or turn.phase != &"player" or turn_director.is_hosting():
		return
	_select_ready_unit(previous_id, 1)


## Q/E 按行动顺序循环。行动菜单内需先确认或撤销当前移动。
func _cycle_movable_unit(step: int) -> void:
	if _battle_ended or turn.phase != &"player" or turn_director.is_hosting():
		return
	if mode not in [Mode.IDLE, Mode.UNIT_SELECTED] or battle_ui.has_open_menu():
		return
	_select_ready_unit(selected_unit.get(&"id", &""), step, true)


func _select_ready_unit(previous_id: StringName, step: int, require_move := false) -> void:
	var current_index := turn.units.find_custom(func(unit: Dictionary) -> bool: return unit.id == previous_id)
	if current_index == -1 and step < 0:
		current_index = 0
	for offset in range(1, turn.units.size() + 1):
		var next_unit: Dictionary = turn.units[posmod(current_index + offset * step, turn.units.size())]
		if next_unit.faction != &"player" or next_unit.isDead or next_unit.hasActed:
			continue
		if require_move and (next_unit.id == previous_id or not _has_legal_move(next_unit)):
			continue
		if require_move:
			battle_ui.close_unit_detail()
		cursor_pos = next_unit.position
		cursor_visible = true
		_select_unit(next_unit)
		_focus_next_unit(next_unit)
		return


func _has_legal_move(unit: Dictionary) -> bool:
	var movement: int = unit.stats.mov
	if unit.hasMoved or movement <= 0:
		return false
	var pos: Vector2i = unit.position
	var reachable := grid.compute_move_range(pos.x, pos.y, unit.moveType, movement, unit.faction)
	for cell_key: String in reachable:
		if grid.unit_at(cell_key.get_slice(",", 0).to_int(), cell_key.get_slice(",", 1).to_int()).is_empty():
			return true
	return false


func _focus_next_unit(unit: Dictionary) -> void:
	var sprite := _unit_sprites.get(unit.id) as UnitSprite3D
	if not is_instance_valid(sprite):
		return
	_next_unit_focus = create_tween().set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_IN_OUT)
	_next_unit_focus.tween_property(board.camera, "focus_position", sprite.global_position, NEXT_UNIT_FOCUS_DURATION)


# ============================================================
# 玩家行动记录与回退（battle_history_flow.gd 模块；battle.gd 委托）
# ============================================================
## battle_ui 注入回调：记录菜单侧的自由动作（交换）。
func _on_ui_record_action(label: String) -> void:
	_record_player_action(label)


## 记一条玩家行动并刷新【记录】Tab（数据本体在 _action_history）。
func _record_player_action(label: String) -> void:
	if _history_flow == null:
		return
	_history_flow.record(label)


## 刷新【记录】Tab（headless 契约测试无 battle_ui 时跳过）。
func _refresh_action_history_ui() -> void:
	if _history_flow == null:
		return
	_history_flow.refresh_ui()


## 点【记录】Tab 第 index 条（0-based）→ 恢复到该行动开始之前。
## 仅玩家回合、非托管、非演出中可回退；第 1 条回退到战斗开始（baseline）。
## 支持跨回合回退（整场战斗累积历史）。
func _rewind_player_action(index: int) -> void:
	if _battle_ended or turn.phase != &"player":
		return
	if mode == Mode.ENEMY_TURN or mode == Mode.ANIMATING:
		return
	if turn_director != null and turn_director.is_hosting():
		return
	if _history_flow == null:
		return
	_history_flow.rewind(index)


## 快照回写后的状态机复位（battle_history_flow 回调）：回退后回到空闲态，玩家重新选择。
func _reset_state_after_rewind() -> void:
	if _cheats != null:
		_cheats.cancel_teleport()
		_cheats.sync_units()
	selected_unit = {}
	_pending_move_undo.clear()
	_clear_range_highlight()
	mode = Mode.IDLE
	_sprites.refresh_all()


## 取消移动（移动完成后弹出菜单、按 ESC 时调用）：
## 关菜单 → 单位送回出发点 → 复位 hasMoved → 重新进入 UNIT_SELECTED 并重算移动/攻击范围。
## 对「没真正移动」（from == 当前位置）的情况只关菜单、回到选中态即可。
func _cancel_move() -> void:
	battle_ui.cancel_action_preview()
	battle_ui.close_menu()
	if _pending_move_undo.is_empty():
		return
	var u: Dictionary = _pending_move_undo[&"unit"]
	var from: Vector2i = _pending_move_undo[&"from"]
	var undo_facing: Vector2i = _pending_move_undo.get(&"facing", FacingRules.NO_FACING)
	_pending_move_undo.clear()
	if u.is_empty():
		return
	# 仅当确实发生了位移时才回送；原地（path 为空）直接回到选中态。
	if u.position != from:
		grid.place_unit(u, from.x, from.y)
		# 恢复移动前朝向（place_unit 已把朝向转成移动方向；undo_facing 为旧存档兼容缺省）。
		u[&"facing"] = undo_facing
		# 视觉朝向一并恢复（update_state 不处理朝向，sprite 仍停在移动末段朝向）。
		_sync_sprite_facing(u)
		u.hasMoved = false
		if _unit_sprites.has(u.id):
			var sprite: UnitSprite3D = _unit_sprites[u.id]
			sprite.global_position = sprite._b2_cell_world(from)
			sprite.update_state()
	assert(grid.unit_at(from.x, from.y).get(&"id", &"") == u.id, "撤销后网格占位必须回到出发点")
	print("[battle-move] 撤销 %s → %s" % [String(u.id), str(from)])
	cursor_pos = from
	cursor_visible = true
	# 重新选中：重算移动/攻击范围、高亮、光标归位。
	_select_unit(u)


# ============================================================
# 托管开关（薄封装：实际状态/编排在 turn_director）
# ============================================================
## host_btn 按下：交给 turn_director.toggle_hosting。can_start_now 由当前状态判断。
## I 键或 HUD「情报面板」切换战场情报。
func _toggle_battle_panel() -> void:
	if battle_ui != null:
		if battle_ui.srpg_ui and not battle_ui.is_intel_modal_open():
			_panning = false
			_dragged = false
			_space_pan_active = false
		battle_ui.toggle_sidebar()


func _toggle_hosting() -> void:
	_cancel_next_unit_handoff()
	turn_director.toggle_hosting(turn.phase == &"player" and mode == Mode.IDLE)


# ============================================================
# 托管偏好面板（BattlePrefPanel 模块；battle.gd 只留委托）
# ============================================================
## host_btn 旁的偏好按钮入口：面板构建/事件读写在 BattlePrefPanel.open。
func _open_pref_panel() -> void:
	_pref_panel.open()


# ============================================================
# 胜负（判定状态机；收据/结果演出数据与收尾在 BattleSettlementFlow 模块）
# ============================================================
func _check_battle_end(p_end_of_round: bool = false) -> bool:
	if _battle_ended:
		return true  # 已结束，避免重复结算演出
	# 敌存活集合 = chapter.enemyUnits（含已刷入增援）+ 未到点波次（防提前判胜）
	var enemies: Array = (chapter.enemyUnits as Array).duplicate()
	enemies.append_array(ReinforcementSpawner.pending_units(chapter))
	var ctx := {}
	if p_end_of_round:
		# 完整回合结束：defend_turns / seize 在此判定（rout 随时判定，兼容旧调用）
		ctx["end_of_round"] = true
		ctx["turns_survived"] = turn.turn_number
		ctx["seize_held"] = _settlement.seize_cell_held()
	var result := turn.check_victory(enemies, ctx)
	if result != &"win" and result != &"lose":
		return false
	if result == &"win":
		print("[battle] 胜利！回合数=%d 存活玩家=%d" % [turn.turn_number, _settlement.alive_count(&"player")])
	else:
		print("[battle] 败北 回合数=%d 存活敌方=%d" % [turn.turn_number, _settlement.alive_count(&"enemy")])

	# 置位结束标志，阻止 turn_director 继续推进回合；先演算，后退出。
	_battle_ended = true
	mode = Mode.ANIMATING
	_restore_result_visuals()
	_commit_snapshot(result)  # 终局记录先行落盘：结算演出中断也不丢胜负
	_settlement.present_result(result)
	return true


## 结果名单（契约兼容委托；权威实现 BattleSettlementFlow.units_by_life）。
func _units_by_life(faction: StringName, alive: bool) -> Array:
	return _settlement.units_by_life(faction, alive)


# ============================================================
# 结算演出视觉 / 演出音（BattleResultStage / BattleSfx 模块；battle.gd 只留委托）
# ============================================================
func _on_presentation_cheer(unit: Dictionary) -> void:
	_result_stage.cheer(unit)


func _on_presentation_collapse(unit: Dictionary) -> void:
	_result_stage.collapse(unit)


## 跳过/退出只结束显示时间轴；恢复姿态与透明度，绝不写 HP、isDead 或逻辑格。
func _restore_result_visuals() -> void:
	if _result_stage != null:
		_result_stage.restore()


func _on_presentation_sound(cue: StringName) -> void:
	# 探针观测点（纯 meta，不影响真实播放链）：按 cue 计数 + 记录最近 cue。
	var counts: Dictionary = get_meta(&"presentation_sfx_counts", {})
	counts[cue] = int(counts.get(cue, 0)) + 1
	set_meta(&"presentation_sfx_counts", counts)
	set_meta(&"presentation_sfx_last", cue)
	_sfx.on_presentation_sound(cue)


## campaign 幂等结算（契约兼容委托；权威实现 BattleSettlementFlow.settle）。
func _settle_campaign(result: StringName) -> bool:
	return _settlement.settle(result)


## 结算演出结束收尾（契约兼容委托；权威实现 BattleSettlementFlow._on_result_finished）。
func _on_result_presentation_finished(result: StringName, skipped: bool) -> void:
	await _settlement._on_result_finished(result, skipped)


# ============================================================
# 章回剧情幕（story/captions 幕/lines 通道；与 studio_dialogue graph 通道并行）
# ============================================================

## 装配剧情幕（模块懒建：campaign 战斗按绑定表定位章回 captions；装配与幂等
## 底座在 BattleStoryFlow，非 campaign/绑定未命中 → 空装配，各钩子零行为）。
func _setup_story_captions() -> void:
	if _story_flow == null:
		_story_flow = BattleStoryFlowScript.new()
		_story_flow.name = "BattleStoryFlow"
		add_child(_story_flow)
	_story_flow.setup_captions(chapter, _campaign_token)


func _play_story_pre_battle_act() -> void:
	if _story_flow == null:
		return
	await _story_flow.pre_battle_act()


func _play_story_turn_act(turn_num: int) -> void:
	if _story_flow == null:
		return
	await _story_flow.turn_act(turn_num)


func _play_story_boss_engage_act(attacker: Dictionary, defender: Dictionary) -> void:
	if _story_flow == null:
		return
	await _story_flow.boss_engage_act(attacker, defender)


func _play_story_post_battle_act() -> void:
	if _story_flow == null:
		return
	await _story_flow.post_battle_act()


# ============================================================
# 切换场景入口
# ============================================================
func _exit_tree() -> void:
	_restore_battle_bgm()
	if is_instance_valid(_immersive_camera):
		_immersive_camera.cancel()
	# 独立舞台：中止在途演出并清理代理（finished 信号不再保证顺序）。
	if _immersive_stage != null and is_instance_valid(_immersive_stage):
		_immersive_stage.cancel()

	# 左栏/右侧栏属于世界场景，不随战斗释放，漏恢复会永久隐藏。
	_restore_battle_side_columns()

	# 升级薄演出：作废在途弹窗时间轴，避免退出战斗后残留 finished/协程。
	if is_instance_valid(_level_up):
		_level_up.cancel()
	# 防御：加载遮罩只在战斗演出预热窗口内使用，任何退出路径（胜/负/切场景/异常）都不残留。
	LoadingScreen.hide_loading()
	_restore_result_visuals()
	# 战场热重载交接：先停监听/收提示 UI；superseded 的旧战场不再补落盘。
	if _hot_reload != null and is_instance_valid(_hot_reload):
		_hot_reload.shutdown()
	if _save != null and not _save.retired and (_settlement == null or not _settlement.has_receipt()):
		_save.flush()  # 防半途退出：用最近一次完整快照补落盘（幂等）
	if _presentation_audio != null:
		_presentation_audio.stop()
	# 镜头踢击复位由 BattleCameraKick._exit_tree 自理（children 先于父退出）。


func setup_battle(p_chapter: Dictionary, p_return_to: String = BATTLE_LIST_SCENE) -> void:
	chapter = p_chapter
	return_to_scene = p_return_to
	block_titles = p_chapter.get("blockTitles", [])
	_remap_legacy_studio_roots()


## 将旧存档中已失效的仓库 server_data 素材路径改写到用户数据目录。
## 仅在新目录中存在对应路径时改写，仍可用的路径和自定义目录原样保留。
func _remap_legacy_studio_roots() -> void:
	var blob_root := String(chapter.get("studio_blob_root", ""))
	var remapped := StudioLocalSyncScript.remap_legacy_root(blob_root)
	if remapped != blob_root:
		chapter["studio_blob_root"] = remapped
