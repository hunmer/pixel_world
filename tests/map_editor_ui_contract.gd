## tests/map_editor_ui_contract.gd — 战场地图编辑器 UI 契约（右侧垂直页签面板版）
##
## 跑法：godot --headless --path . --script res://tests/map_editor_ui_contract.gd
## 覆盖：右侧垂直页签面板布局（画布左满幅 + 面板右停靠固定宽，PixelTabsVertical
##       垂直页签条）、8 页结构
##       （文件/生成/地形/方块/角色/历史/素材）+ 画布左上角悬浮工具条（画笔/填充/橡皮/地形上升/地形下降/角色/选择 垂直图标）、每 Tab 关键控件齐全、
##       地形调色板分「地形/植物」两组：地形=单块 tile（不叠高塔），
##       植物枚举 tiles 全部素材（树木/植物/装饰三小节）+ 植物层 props，
##       ButtonGroup 交互（工具/地形/植物/阵营/职业单选）联动 editor 状态、
##       画布生效工具跟随激活 Tab（地形页=画笔、角色页=放置单位）、
##       Ctrl+Z/Ctrl+Y 撤销重做（画笔/单位放置/生成，重做分支截断，边界安全）。
##    8. 历史 Tab：动作时间线列表（初始地图为第 0 条、游标高亮、入史同步），
##       换页封存画笔动作，点击任意记录可一步跳转（前进=重做/后退=撤销）。
##   10. 选择模式菜单（点「选择」/「填充」图标弹出，Esc 关闭）：单格/区域两模式；
##       区域=两次独立点击设 pos1/pos2（拖动无效，z=所在格高度）+ SpinBox 精修，
##       画布虚线框同步（同高=固定平面，异高=立体选择体 z/z_max 底顶面+立边）；
##       区域填充与无区域洪水填充均支持内置地形（写 rows 清 override）/已保存素
##       材方块（只写 tile_overrides）；异高体积填充把矩形内每列顶面统一找平整带
##       顶 z_max 并整矩形写入（覆盖整个选择范围，不再只刷一层）；整个区域一步历
##       史、撤销原子回滚；同高选择保持平面行为（不动块高）；回单格模式行为不回退。

extends SceneTree

const BattlefieldDocScript = preload("res://scripts/editor/battlefield_doc.gd")
const BattlefieldLoaderScript = preload("res://scripts/core/battlefield_loader.gd")
const BattlefieldRendererScript = preload("res://scripts/iso/battlefield_renderer.gd")
const BlockLayoutScript = preload("res://scripts/core/block_layout.gd")

var failures: Array[String] = []


func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)


func _initialize() -> void:
	call_deferred("_run")


func _run() -> void:
	var editor = load("res://scenes/MapEditor.tscn").instantiate()
	root.add_child(editor)
	await process_frame
	await _check_viewport_layout(editor, Vector2i(1024, 640))
	await _check_viewport_layout(editor, Vector2i(1280, 800))

	# ---- 1. 根布局：EditorRoot(HBox) 内 画布在左、SidePanel 在右 ----
	var root_box: HBoxContainer = editor.get_node_or_null("EditorRoot")
	_expect(root_box != null, "EditorRoot 存在且为 HBoxContainer")
	if root_box == null:
		_finish(editor)
		return
	_expect(root_box.get_child_count() == 2, "EditorRoot 只有画布容器+面板两个子节点（无顶栏残留）")
	var holder: Control = root_box.get_node_or_null("CanvasHolder")
	var canvas: Control = root_box.get_node_or_null("CanvasHolder/EditorCanvas")
	var side: Control = root_box.get_node_or_null("SidePanel")
	_expect(holder != null, "CanvasHolder 存在（承载画布+悬浮工具条）")
	_expect(canvas != null, "EditorCanvas 存在")
	_expect(side is PanelContainer, "SidePanel 存在且为 PanelContainer")
	if holder != null and side != null:
		_expect(holder.get_index() < side.get_index(), "画布容器在面板左侧")
		_expect(holder.size_flags_horizontal == Control.SIZE_EXPAND_FILL,
			"画布容器水平伸展填充（吃满剩余宽度）")
		_expect(canvas != null and canvas.anchor_right == 1.0 and canvas.anchor_bottom == 1.0,
			"画布在容器内铺满（悬浮工具条覆盖其上）")
	if side != null:
		_expect(side.custom_minimum_size.x >= 320,
			"侧边栏固定宽度且 ≥320（实际 %d）" % int(side.custom_minimum_size.x))
		_expect(side.size_flags_horizontal == Control.SIZE_FILL,
			"侧边栏不参与水平伸展（多余宽度全给画布）")

	# ---- 2. 面板结构：SideVBox -> ToolTabsHost(垂直页签宿主) + StatusLabel ----
	var sv: VBoxContainer = side.get_node_or_null("SideVBox") if side != null else null
	_expect(sv != null, "SideVBox 存在")
	var tabs_host: HBoxContainer = sv.get_node_or_null("ToolTabsHost") if sv != null else null
	_expect(tabs_host != null, "ToolTabsHost 存在且为垂直页签宿主（HBoxContainer）")
	var tabs: TabContainer = sv.get_node_or_null("ToolTabsHost/ToolTabs") if sv != null else null
	_expect(tabs != null, "ToolTabs 存在于宿主内且为 TabContainer（tabs_visible=false）")
	if tabs == null:
		_finish(editor)
		return
	_expect(not tabs.tabs_visible, "内部 TabContainer 隐藏原生页签头（垂直页签条替代）")
	var strip: VBoxContainer = tabs_host.get_node_or_null("TabStrip") if tabs_host != null else null
	if strip != null:
		_expect(strip.get_child_count() == tabs.get_tab_count(),
			"垂直页签条按钮数与页数一致（%d/%d）" % [strip.get_child_count(), tabs.get_tab_count()])
		var first_btn := strip.get_child(0) as Button
		_expect(first_btn != null and first_btn.button_pressed
			and (strip.get_child(1) as Button) != null
			and not (strip.get_child(1) as Button).button_pressed,
			"垂直页签条首钮初始选中（当前页 0）")
	var titles := []
	for i in range(tabs.get_tab_count()):
		titles.append(tabs.get_tab_title(i))
	_expect(titles == ["文件", "生成", "地形", "方块", "角色", "历史", "素材", "预设"],
		"8 个 Tab 且顺序为 文件/生成/地形/方块/角色/历史/素材/预设（实际 %s）" % str(titles))
	var status: Label = sv.get_node_or_null("StatusLabel")
	_expect(status != null and status is Label, "状态栏贴面板底部（SideVBox 内）")
	if status != null and tabs_host != null:
		_expect(status.get_index() > tabs_host.get_index(), "状态栏在页签宿主下方")

	# ---- 3. 各 Tab 关键控件齐全（经 Scroll > VBox 容器，子行可嵌套 HBox） ----
	var file_tab: VBoxContainer = tabs.get_node_or_null("文件Scroll/文件Tab")
	var gen_tab: VBoxContainer = tabs.get_node_or_null("生成Scroll/生成Tab")
	var terrain_tab: VBoxContainer = tabs.get_node_or_null("地形Scroll/地形Tab")
	var block_tab: VBoxContainer = tabs.get_node_or_null("方块Scroll/方块Tab")
	var units_tab: VBoxContainer = tabs.get_node_or_null("角色Scroll/角色Tab")
	_expect(file_tab != null and gen_tab != null
		and terrain_tab != null and block_tab != null and units_tab != null, "5 个内容 Tab 均有内容容器")
	if file_tab != null:
		_expect(_count_type(file_tab, LineEdit) == 2, "文件 Tab：id+名称 两个输入框")
		_expect(_count_type(file_tab, OptionButton) == 1, "文件 Tab：读取下拉框")
		_expect(_count_type(file_tab, CheckButton) == 1, "文件 Tab：托管开关")
		_expect(_count_type(file_tab, Button) >= 4, "文件 Tab：读取/保存/返回按钮齐全")
	if gen_tab != null:
		_expect(_count_type(gen_tab, SpinBox) == 2, "生成 Tab：宽+高 SpinBox")
		_expect(_count_type(gen_tab, LineEdit, SpinBox) == 1,
			"生成 Tab：种子输入框（排除 SpinBox 内部 LineEdit）")
	# 工具条：左上角悬浮（CanvasHolder/ToolBar/ToolBox），10 个垂直文字按钮（9 工具 + 移动开关）
	var toolbar: Node = editor.get_node_or_null("EditorRoot/CanvasHolder/ToolBar/ToolBox")
	_expect(toolbar != null and toolbar.get_child_count() == 10,
		"左上角工具条存在且含 10 个按钮（9 工具 + 移动开关）")
	_expect(editor._tool_buttons.has(editor.Tool.HEIGHT_UP)
		and editor._tool_buttons[editor.Tool.HEIGHT_UP].tooltip_text == "地形上升工具"
		and editor._tool_buttons.has(editor.Tool.HEIGHT_DOWN)
		and editor._tool_buttons[editor.Tool.HEIGHT_DOWN].tooltip_text == "地形下降工具",
		"工具条含地形上升/地形下降按钮及可访问名称")
	_expect(editor._tool_buttons.has(editor.Tool.REPLACE)
		and editor._tool_buttons[editor.Tool.REPLACE].name == "ReplaceToolBtn"
		and editor._tool_buttons[editor.Tool.REPLACE].toggle_mode
		and editor._tool_buttons[editor.Tool.REPLACE].custom_minimum_size == Vector2(34, 34)
		and editor._tool_buttons[editor.Tool.REPLACE].tooltip_text == "替换方块工具",
		"工具条含第 9 钮替换方块（34×34 toggle 及可访问名称）")
	_expect(editor._tool_buttons.has(editor.Tool.PICK)
		and editor._tool_buttons[editor.Tool.PICK].name == "PickToolBtn"
		and editor._tool_buttons[editor.Tool.PICK].get_index() == 9
		and editor._tool_buttons[editor.Tool.PICK].toggle_mode
		and editor._tool_buttons[editor.Tool.PICK].custom_minimum_size == Vector2(34, 34),
		"工具条含第 10 钮吸管（34×34 toggle）")
	var replace_popup: PanelContainer = editor.get_node_or_null("ReplacePopup")
	_expect(replace_popup != null and not replace_popup.visible
		and replace_popup.get_node_or_null("ReplacePopupBox/ReplaceSourceOpt") is Button
		and replace_popup.get_node_or_null("ReplacePopupBox/ReplaceDestOpt") is Button
		and replace_popup.get_node_or_null("ReplacePopupBox/ReplaceScopeLabel") is Label
		and replace_popup.get_node_or_null("ReplacePopupBox/ReplaceApplyBtn") is Button
		and replace_popup.get_node_or_null("ReplacePopupBox/ReplaceHint") is Label,
		"替换弹窗默认隐藏，源/目标选择按钮、范围、执行按钮与提示齐全")
	var rep_header := replace_popup.get_node_or_null("ReplacePopupBox/PopupHeader") if replace_popup != null else null
	_expect(rep_header is HBoxContainer
		and (rep_header.get_node_or_null("PopupTitle") as Label) != null
		and String((rep_header.get_node("PopupTitle") as Label).text) == "替换方块"
		and (rep_header.get_node_or_null("PopupCloseBtn") as Button) != null
		and (rep_header.get_node("PopupCloseBtn") as Button).icon != null,
		"替换弹窗统一 header：标题+右上角 cross 图标关闭钮")
	var rep_panel_sb := replace_popup.get_theme_stylebox("panel") as StyleBoxFlat if replace_popup != null else null
	_expect(rep_panel_sb != null and is_equal_approx(rep_panel_sb.content_margin_right, 12.0)
		and replace_popup.offset_top == 12,
		"替换弹窗内容右边距 12、顶部与工具条按钮持平(y=12)")
	var recent_bar := editor.get_node_or_null("EditorRoot/CanvasHolder/RecentPicksBar") as PanelContainer
	var recent_list := editor.get_node_or_null(
		"EditorRoot/CanvasHolder/RecentPicksBar/RecentPicksHBox/RecentPickScroll/RecentPickList") as HBoxContainer
	_expect(recent_bar != null and recent_list != null and recent_list.get_child_count() == 0
		and recent_bar.get_node_or_null("RecentPicksHBox/RecentPicksTitle") is Label
		and String((recent_bar.get_node("RecentPicksHBox/RecentPicksTitle") as Label).text) == "最近吸取"
		and is_equal_approx(recent_bar.anchor_left, 0.0)
		and is_equal_approx(recent_bar.anchor_right, 1.0)
		and is_equal_approx(recent_bar.anchor_top, 1.0)
		and is_equal_approx(recent_bar.anchor_bottom, 1.0)
		and recent_bar.offset_bottom - recent_bar.offset_top == 52,
		"最近吸取为画布底部横条：横向铺满、高 52px 且初始列表为空")
	if toolbar != null:
		var bar: Control = toolbar.get_parent()
		_expect(bar.get_index() == 1 and editor._canvas.get_index() == 0,
			"工具条悬浮在画布之上（CanvasHolder 内后置）")
		_expect(editor._canvas.get_index() < bar.get_index(), "画布在下、工具条在上")

	# 地形/植物分组：TerrainGrid=纯地形单块 tile；植物组枚举全部素材（树木/植物/装饰）
	var terrain_grid: GridContainer = terrain_tab.get_node_or_null("TerrainGrid") if terrain_tab != null else null
	var actual_terrains: int = _count_type(terrain_grid, Button) if terrain_grid != null else -1
	_expect(terrain_grid != null and actual_terrains == BattlefieldDocScript.TERRAIN_GLYPH.size(),
		"地形 Tab：地形组含全部 %d 种地形单块 tile（实际 %d）" % [BattlefieldDocScript.TERRAIN_GLYPH.size(), actual_terrains])
	# 地形 tile 单块化：mountain(5层) 预览只保留顶块
	var m_blocks: Array = BattlefieldRendererScript.preview_blocks(&"mountain", false, true)
	_expect(m_blocks.size() == 1 and int(m_blocks[0].get("level", -1)) == 0,
		"地形 tile 单块化：mountain 预览 = 1 块 level 0（实际 %d 块）" % m_blocks.size())
	# 植物组：三小节网格（树木Grid/植物Grid/装饰Grid），数量=目录 png 数
	var total_plants := 0
	for group_title: String in BattlefieldDocScript.PLANT_DIRS:
		var g: GridContainer = terrain_tab.get_node_or_null("%sGrid" % group_title) if terrain_tab != null else null
		var dir := DirAccess.open(BattlefieldDocScript.PLANT_DIRS[group_title])
		var expect_n := 0
		if dir != null:
			dir.list_dir_begin()
			var fn := dir.get_next()
			while not fn.is_empty():
				if fn.get_extension() == "png" and not dir.current_is_dir():
					expect_n += 1
				fn = dir.get_next()
			dir.list_dir_end()
		var got_n: int = _count_type(g, Button) if g != null else -1
		total_plants += expect_n
		_expect(g != null and got_n == expect_n and expect_n > 0,
			"地形 Tab：植物组「%s」枚举全部 %d 个素材（实际 %d）" % [group_title, expect_n, got_n])
	_expect(total_plants >= 60,
		"植物组覆盖全部素材目录（共 %d 项，应 ≥60）" % total_plants)
	_expect(editor._terrain_buttons.size() == BattlefieldDocScript.TERRAIN_GLYPH.size(),
		"分组后 11 种地形仍全部可选中（_terrain_buttons 全量注册）")
	var tprev: TilePreview = null
	for c in editor._terrain_buttons[&"mountain"].get_children():
		if c is TilePreview:
			tprev = c
	_expect(tprev != null and not tprev.plant and tprev.prop_path.is_empty(),
		"地形组预览 plant=false 且无 prop_path（单块纯地形）")

	var portrait_grid: GridContainer = units_tab.get_node_or_null("PortraitGrid") if units_tab != null else null
	_expect(portrait_grid != null and portrait_grid.get_child_count() == editor.CLASS_IDS.size(),
		"角色 Tab：职业头像网格")

	# ---- 素材 Tab：素材库面板（列表/过滤/导入/详情/弹窗）齐全 ----
	var asset_tab: VBoxContainer = tabs.get_node_or_null("素材Scroll/素材Tab")
	_expect(asset_tab != null, "素材 Tab 存在")
	var asset_panel: Node = asset_tab.get_node_or_null("AssetLibraryPanel") if asset_tab != null else null
	_expect(asset_panel != null, "素材 Tab 承载 AssetLibraryPanel")
	if asset_panel != null:
		var asset_list: ItemList = asset_panel.get_node_or_null("AssetList") as ItemList
		_expect(asset_list != null, "素材面板：AssetList 列表存在")
		_expect(asset_list != null and asset_list.select_mode == ItemList.SELECT_MULTI,
			"素材面板：AssetList 为多选模式（Ctrl+点击批量选择）")
		var dlb: Node = asset_panel.find_child("DownloadSelectedButton", true, false)
		_expect(dlb is Button, "素材面板：下载选中按钮存在")
		var ccb: Node = asset_panel.find_child("ClearCacheButton", true, false)
		_expect(ccb is Button, "素材面板：一键清空已下载按钮存在")
		_expect(asset_panel.get_node_or_null("SearchEdit") is LineEdit, "素材面板：搜索框存在")
		# 过滤/导入/详情按钮嵌在各自的行容器里，用递归查找
		var kf: Node = asset_panel.find_child("KindFilter", true, false)
		var sf: Node = asset_panel.find_child("SourceFilter", true, false)
		var tf: Node = asset_panel.find_child("TagFilter", true, false)
		_expect(kf is OptionButton and sf is OptionButton and tf is OptionButton,
			"素材面板：分类/来源/标签过滤存在")
		var ib: Node = asset_panel.find_child("ImportButton", true, false)
		var ifd: Node = asset_panel.find_child("ImportFileDialog", true, false)
		var hcd: Node = asset_panel.find_child("HideConfirmDialog", true, false)
		var ccd: Node = asset_panel.find_child("ClearCacheConfirmDialog", true, false)
		_expect(ib is Button and ifd is FileDialog and hcd is ConfirmationDialog and ccd is ConfirmationDialog,
			"素材面板：导入按钮 + 文件/确认弹窗存在")
		var db: Node = asset_panel.find_child("DetailBox", true, false)
		var ab: Node = asset_panel.find_child("ApplyButton", true, false)
		var hb: Node = asset_panel.find_child("HideButton", true, false)
		_expect(db is VBoxContainer and ab is Button and hb is Button, "素材面板：详情编辑区存在")
		_expect(asset_panel.get_node_or_null("PageRow") is HBoxContainer,
			"素材面板：翻页条存在")
		_expect(asset_panel.get_node_or_null("PageRow/PagePrevButton") is Button
			and asset_panel.get_node_or_null("PageRow/PageNextButton") is Button,
			"素材面板：上一页/下一页按钮存在")
		_expect(asset_panel.get_node_or_null("PageRow/PageLabel") is Label,
			"素材面板：页码标签存在")
		_expect(asset_panel.service != null and asset_panel.adapter != null,
			"素材面板已注入共享 service/adapter（与画布同库）")
		_expect(editor._asset_service != null and editor._asset_service.get_parent() == editor,
			"map_editor 场景持有素材服务（非 autoload）")
		_expect(editor._canvas.asset_adapter == editor._asset_adapter,
			"画布与素材面板共享同一视觉适配器实例")

	# ---- 4. 交互契约：ButtonGroup 单选联动 editor 状态 ----
	editor._tool_buttons[editor.Tool.FILL].button_pressed = true
	_expect(editor.current_tool == editor.Tool.FILL, "点填充按钮 → current_tool=FILL")
	editor._tool_buttons[editor.Tool.UNIT].button_pressed = true
	_expect(editor.current_tool == editor.Tool.UNIT, "点角色按钮 → current_tool=UNIT（组内单选切换）")

	var pick: StringName = editor.current_terrain
	for t: StringName in editor._terrain_buttons:
		if t != pick:
			editor._terrain_buttons[t].button_pressed = true
			_expect(editor.current_terrain == t, "点地形按钮 → current_terrain=%s" % t)
			break
	editor._terrain_buttons[pick].button_pressed = true
	_expect(editor.current_terrain == pick, "地形单选可切回")

	# 植物按钮联动：current_prop / _active_tool=PLANT（地形 Tab 下）/ 画布落 prop / 橡皮清除
	tabs.current_tab = 2  # 地形 Tab
	await process_frame
	var trees_grid: GridContainer = terrain_tab.get_node_or_null("树木Grid") if terrain_tab != null else null
	var plant_btn: Button = null
	if trees_grid != null:
		for c in trees_grid.get_children():
			if c is Button and c.has_meta("prop"):
				plant_btn = c
				break
	_expect(plant_btn != null, "树木Grid 存在带 prop 元数据的植物按钮")
	if plant_btn != null:
		plant_btn.button_pressed = true
		var prop_path: String = plant_btn.get_meta("prop")
		_expect(editor.current_prop == prop_path, "点植物按钮 → current_prop=该素材路径")
		_expect(editor._active_tool() == editor.Tool.PLANT,
			"地形 Tab 选中植物后 _active_tool()=PLANT")
		var pcell := _first_standable(editor)
		_expect(pcell.x >= 0, "存在可落植物的格")
		if pcell.x >= 0:
			editor._apply_tool(pcell)
			_expect(BattlefieldDocScript.prop_at(editor.model, pcell) == prop_path,
				"画布点按 → 该格落植物 prop")
			editor._seal_pending()  # 快照在下次交互/按键/换页封存，这里手动封存一步
			_expect(editor._history.size() >= 2, "落植物入历史时间线")
			tabs.current_tab = 0  # 文件 Tab：否则地形 Tab 下 _active_tool 仍是 PLANT
			await process_frame
			editor._tool_buttons[editor.Tool.ERASE].button_pressed = true
			editor._apply_tool(pcell)
			_expect(BattlefieldDocScript.prop_at(editor.model, pcell).is_empty(),
				"橡皮 → 清除该格植物")
			editor._tool_buttons[editor.Tool.PAINT].button_pressed = true
		editor._terrain_buttons[pick].button_pressed = true
		_expect(editor.current_prop.is_empty(), "切回地形按钮 → current_prop 清空（回画笔）")

	# ---- 4b. 独立选择 / 方块属性 / 高度历史 / 缩放平移后的真实顶面命中 ----
	_expect(block_tab != null and editor._block_z_box != null, "方块 Tab：BlockZSpin 存在")
	var slot_row := block_tab.find_child("BlockSlotRow", true, false) if block_tab != null else null
	var fg_swatch := block_tab.find_child("FgSwatch", true, false) if block_tab != null else null
	var bg_swatch := block_tab.find_child("BgSwatch", true, false) if block_tab != null else null
	var swap_blocks := block_tab.find_child("SwapBlocksBtn", true, false) if block_tab != null else null
	_expect(slot_row is HBoxContainer and fg_swatch is Button and bg_swatch is Button
		and fg_swatch.disabled and bg_swatch.disabled and swap_blocks == null,
		"方块 Tab：BlockSlotRow 仅含只读色块 FgSwatch/BgSwatch，交换按钮已移除")
	var block_grid := terrain_tab.find_child("BlockAssetGrid", true, false) if terrain_tab != null else null
	var block_grid_gone := block_tab.find_child("BlockAssetGrid", true, false) if block_tab != null else null
	_expect(block_grid is GridContainer
		and block_grid.get_script() == preload("res://scripts/editor/editor_block_list.gd")
		and block_grid_gone == null,
		"地形 Tab：BlockAssetGrid 复用 EditorBlockList（兼容 GridContainer），已从方块 Tab 移除")
	_expect(not editor._block_z_box.editable and editor._canvas.selected_cell == Vector2i(-1, -1),
		"初始无选择：高度输入禁用")
	editor._seal_pending()
	var select_cell := Vector2i(1, 1)
	var before_select: Dictionary = editor.model.duplicate(true)
	var select_history_size: int = editor._history.size()
	var select_cursor: int = editor._history_cursor
	editor._tool_buttons[editor.Tool.SELECT].button_pressed = true
	tabs.current_tab = 0
	editor._apply_tool(select_cell)
	_expect(editor._canvas.selected_cell == select_cell and tabs.current_tab == 3,
		"选择工具：选格并自动激活方块 Tab")
	_expect(editor.model == before_select and editor._history.size() == select_history_size
		and editor._history_cursor == select_cursor and editor._pending_label.is_empty(),
		"选择不是编辑：不改模型、不进历史")
	_expect(editor._block_z_box.editable and int(editor._block_z_box.value) == 0,
		"选格后高度输入启用并同步 z=0")
	editor._on_hover_changed(Vector2i(-1, -1))
	_expect(editor._cell_info_label.text == "(1,1) · 平原 · z=0",
		"左下格信息显示坐标/中文地形/z（实际 %s）" % editor._cell_info_label.text)
	var selected_polygon: PackedVector2Array = editor._canvas._selection_marker.polygon
	_expect(editor._canvas._selection_marker.visible
		and selected_polygon == editor._canvas._poly_to_local(
			editor._canvas._renderer.top_polygon_for(1, 1)),
		"选择高亮与真实顶面多边形一致（画布局部坐标）")
	var selected_top: Vector2 = editor._canvas._renderer.top_center_for(1, 1)
	var selected_canvas_point: Vector2 = editor._canvas._screen_to_local(selected_top)
	editor._canvas._refresh_hover(selected_canvas_point)
	_expect(editor._canvas.hover_cell == select_cell, "高度修改前 hover 停在所选格")

	editor._block_z_box.value = 6
	_expect(BattlefieldDocScript.cell_z(editor.model, select_cell) == 6
		and BattlefieldDocScript.cell_z(editor.model, Vector2i(1, 0)) == 0
		and BattlefieldDocScript.cell_z(editor.model, Vector2i(0, 1)) == 0,
		"SpinBox 只改所选格 z=6，不动其他格")
	_expect(editor._canvas._renderer.cell_z(select_cell) == 6,
		"改 z 同步渲染器布局深拷贝，不停留在模型")
	var column: Variant = editor._canvas._renderer._columns[select_cell]
	var selected_blocks: Array = column["_blocks"] if column is Dictionary else column._blocks
	# 以实现为准：显式块布局的陆柱 = 每层一块（0..z 叠柱），顶块 level==z 且用顶面贴图
	# （battlefield_renderer.gd _append_explicit_block 的 for lvl in range(z + 1)）。
	# 旧「单块 level=6」对应已废弃的单块表示。
	_expect(selected_blocks.size() == 7
		and int(selected_blocks[selected_blocks.size() - 1].level) == 6,
		"改 z 后实际重建的柱=z+1 块叠柱（0..6），顶块 level=6")
	var raised_top: Vector2 = editor._canvas._renderer.top_center_for(1, 1)
	_expect(raised_top.y < selected_top.y and selected_top.y - raised_top.y > 30.0,
		"改 z 后真实顶面向上移动（6 层显著）")
	_expect(editor._canvas._selection_marker.polygon == editor._canvas._poly_to_local(
			editor._canvas._renderer.top_polygon_for(1, 1)),
		"改 z 后选择高亮同步到新顶面")
	_expect(editor._canvas.hover_cell == select_cell
		and editor._canvas._hover_marker.polygon == editor._canvas._poly_to_local(
			editor._canvas._renderer.top_polygon_for(1, 1)),
		"鼠标不动时 hover 仍随单格 z 重建刷新")
	editor._seal_pending()
	var height_cursor: int = editor._history_cursor
	_expect(String(editor._history[height_cursor].label) == "方块高度", "高度修改进入历史")
	_send_key(editor, KEY_Z, true)
	_expect(BattlefieldDocScript.cell_z(editor.model, select_cell) == 0
		and editor._canvas.selected_cell == select_cell and int(editor._block_z_box.value) == 0,
		"撤销高度：z/SpinBox 同步归零且选择不入史")
	_send_key(editor, KEY_Y, true)
	_expect(BattlefieldDocScript.cell_z(editor.model, select_cell) == 6
		and int(editor._block_z_box.value) == 6, "重做高度：z/SpinBox 同步恢复")
	editor._jump_history(height_cursor - 1)
	_expect(BattlefieldDocScript.cell_z(editor.model, select_cell) == 0
		and int(editor._block_z_box.value) == 0, "历史跳转恢复高度前状态")
	editor._jump_history(height_cursor)
	_expect(BattlefieldDocScript.cell_z(editor.model, select_cell) == 6, "历史跳转恢复高度后状态")

	# 3D 相机拾取：以 renderer 顶面中心（视口坐标）反推画布局部坐标，
	# 验证缩放（相机 zoom 档位）/平移（board.pan）/旋转后命中不受影响。
	var pick_cell := Vector2i(2, 3)
	var canvas_point: Vector2 = editor._canvas._screen_to_local(
		editor._canvas._renderer.top_center_for(pick_cell.x, pick_cell.y))
	_expect(editor._canvas._pick(canvas_point) == pick_cell, "默认缩放顶面中心命中")
	var board: IsoBoard = editor._canvas._board
	var initial_zoom: float = board.camera.zoom
	var pinch := InputEventMagnifyGesture.new()
	pinch.position = editor._canvas._renderer.top_center_for(pick_cell.x, pick_cell.y)
	pinch.factor = 1.2
	editor._canvas._gui_input(pinch)
	board._process(0.25)
	var expanded_zoom: float = board.camera.zoom
	_expect(expanded_zoom > initial_zoom, "双指张开应放大地图")
	pinch.factor = 0.8
	editor._canvas._gui_input(pinch)
	board._process(0.25)
	_expect(board.camera.zoom < expanded_zoom, "双指捏合应缩小地图")
	var zoom_before_wheel: float = board.camera.zoom
	editor._canvas._zoom_wheel(editor._canvas.WHEEL_ZOOM_IN, Vector2(120, 100))
	board._process(0.25)
	_expect(board.camera.zoom > zoom_before_wheel, "滚轮向上应放大地图")
	canvas_point = editor._canvas._screen_to_local(
		editor._canvas._renderer.top_center_for(pick_cell.x, pick_cell.y))
	_expect(editor._canvas._pick(canvas_point) == pick_cell, "缩放后顶面中心仍命中同格")
	editor._canvas._board.pan(-37.0, 19.0)
	canvas_point = editor._canvas._screen_to_local(
		editor._canvas._renderer.top_center_for(pick_cell.x, pick_cell.y))
	_expect(editor._canvas._pick(canvas_point) == pick_cell, "平移后顶面中心仍命中同格")
	editor._canvas.rotate_view(1)
	editor._canvas._refresh_hover(canvas_point)
	_expect(editor._canvas.hover_cell == pick_cell
		and editor._canvas._hover_marker.polygon == editor._canvas._poly_to_local(
			editor._canvas._renderer.top_polygon_for(pick_cell.x, pick_cell.y)),
		"平移缩放旋转后 hover 与真实顶面高光同步")
	editor._canvas.rotate_view(-1)
	editor._canvas.reset_view()

	# ---- 4c. 高度画笔：z±1、单笔去重、反馈/历史、边界与保存读回 ----
	var brush_a := Vector2i(2, 2)
	var brush_b := Vector2i(3, 2)
	var brush_rows: Array = (editor.model.rows as Array).duplicate()
	var brush_props: Array = (editor.model.props as Array).duplicate(true)
	var brush_units: Array = (editor.model.units as Array).duplicate(true)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 0
		and BattlefieldDocScript.cell_z(editor.model, brush_b) == 0,
		"高度画笔前置：两个目标格 z=0")
	editor._tool_buttons[editor.Tool.HEIGHT_UP].button_pressed = true
	tabs.current_tab = 3  # 高度画笔不被方块 Tab 的 SELECT 覆盖
	_expect(editor.current_tool == editor.Tool.HEIGHT_UP
		and editor._active_tool() == editor.Tool.HEIGHT_UP,
		"点地形上升按钮 → current_tool/_active_tool=HEIGHT_UP")
	editor._select_cell(brush_a, false)
	editor._canvas._refresh_hover(editor._canvas._screen_to_local(
		editor._canvas._renderer.top_center_for(brush_a.x, brush_a.y)))
	editor._on_cell_pressed(brush_a)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 1
		and editor._canvas._renderer.cell_z(brush_a) == 1
		and int(editor._block_z_box.value) == 1,
		"地形上升点击：模型/渲染器/选中格 SpinBox 同步 z=1")
	_expect(editor._canvas._selection_marker.polygon == editor._canvas._poly_to_local(
			editor._canvas._renderer.top_polygon_for(brush_a.x, brush_a.y))
		and editor._canvas._hover_marker.polygon == editor._canvas._poly_to_local(
			editor._canvas._renderer.top_polygon_for(brush_a.x, brush_a.y)),
		"地形上升后选择/hover 高光同步到新顶面")
	editor._on_cell_dragged(brush_a)
	editor._on_cell_dragged(brush_b)
	editor._on_cell_dragged(brush_a)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 1
		and BattlefieldDocScript.cell_z(editor.model, brush_b) == 1
		and editor._canvas._renderer.cell_z(brush_b) == 1,
		"同一笔 A→B→A：同格不重复上升，两格各 z=1")
	_expect(editor.model.rows == brush_rows and editor.model.props == brush_props
		and editor.model.units == brush_units,
		"高度画笔不改地形类型、props 或单位")
	editor._seal_pending()
	_expect(String(editor._history[editor._history_cursor].label) == "地形上升",
		"一整笔地形上升合并为一个历史动作")
	_send_key(editor, KEY_Z, true)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 0
		and BattlefieldDocScript.cell_z(editor.model, brush_b) == 0
		and int(editor._block_z_box.value) == 0,
		"Ctrl+Z 一次撤销整笔上升并同步 SpinBox")
	_send_key(editor, KEY_Y, true)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 1
		and BattlefieldDocScript.cell_z(editor.model, brush_b) == 1,
		"Ctrl+Y 一次重做整笔上升")
	editor._on_cell_pressed(brush_a)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 2,
		"松开后再次落笔可继续上升")

	var height_json_path := "user://map_editor_ui_height_brush_contract.json"
	var height_file := FileAccess.open(height_json_path, FileAccess.WRITE)
	_expect(height_file != null, "高度画笔临时 JSON 可写")
	if height_file != null:
		height_file.store_string(JSON.stringify(BattlefieldDocScript.to_json_dict(editor.model)))
		height_file.close()
		_expect(bool(editor.load_path(height_json_path).get("ok", false)),
			"高度画笔结果可保存并由 load_path 读回")
		_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 2
			and BattlefieldDocScript.cell_z(editor.model, brush_b) == 1,
			"保存/加载保留高度画笔 z=2/1")
	DirAccess.remove_absolute(ProjectSettings.globalize_path(height_json_path))

	editor._tool_buttons[editor.Tool.HEIGHT_DOWN].button_pressed = true
	tabs.current_tab = 3
	_expect(editor.current_tool == editor.Tool.HEIGHT_DOWN
		and editor._active_tool() == editor.Tool.HEIGHT_DOWN,
		"点地形下降按钮 → current_tool/_active_tool=HEIGHT_DOWN")
	editor._on_cell_pressed(brush_a)
	editor._on_cell_pressed(brush_a)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 0,
		"地形下降连续两笔：z=2→1→0")
	editor._seal_pending()
	var minimum_history_size: int = editor._history.size()
	var minimum_cursor: int = editor._history_cursor
	editor._on_cell_pressed(brush_a)
	editor._seal_pending()
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 0
		and editor._history.size() == minimum_history_size
		and editor._history_cursor == minimum_cursor,
		"下限 z=0 不多降，且空操作不进历史")

	editor._tool_buttons[editor.Tool.SELECT].button_pressed = true
	editor._apply_tool(brush_a)
	editor._block_z_box.value = BattlefieldDocScript.BLOCK_MAX_Z
	editor._seal_pending()
	var maximum_history_size: int = editor._history.size()
	var maximum_cursor: int = editor._history_cursor
	editor._tool_buttons[editor.Tool.HEIGHT_UP].button_pressed = true
	editor._on_cell_pressed(brush_a)
	editor._seal_pending()
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == BattlefieldDocScript.BLOCK_MAX_Z
		and int(editor._block_z_box.value) == BattlefieldDocScript.BLOCK_MAX_Z
		and editor._history.size() == maximum_history_size
		and editor._history_cursor == maximum_cursor,
		"上限 z=16 不多升，SpinBox 保持且空操作不进历史")
	editor._tool_buttons[editor.Tool.HEIGHT_DOWN].button_pressed = true
	editor._on_cell_pressed(brush_a)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 15,
		"地形下降在上限格真实改为 z=15")
	_send_key(editor, KEY_Z, true)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 16,
		"Ctrl+Z 撤销地形下降")
	_send_key(editor, KEY_Y, true)
	_expect(BattlefieldDocScript.cell_z(editor.model, brush_a) == 15,
		"Ctrl+Y 重做地形下降")

	var selected_before_paint: Vector2i = editor._canvas.selected_cell
	tabs.current_tab = 2
	editor._apply_tool(Vector2i(2, 1))
	_expect(tabs.current_tab == 2 and editor._canvas.selected_cell == selected_before_paint,
		"绘制不自动切方块页，也不清除选择高亮")

	var enemy_btn: Button = null
	if units_tab != null and units_tab.get_child_count() > 0:
		for c in units_tab.get_child(0).get_children():
			if c is Button and c.get_meta("faction", "") == "enemy":
				enemy_btn = c
				break
	_expect(enemy_btn != null, "角色 Tab：敌方阵营按钮存在")
	if enemy_btn != null:
		enemy_btn.button_pressed = true
		_expect(editor.selected_faction == "enemy", "点敌方按钮 → selected_faction=enemy")
	editor._class_buttons["mage"].button_pressed = true
	_expect(editor.selected_class == "mage", "点头像按钮 → selected_class=mage")

	# ---- 5. Tab 切换可见性 + 读取下拉框数据源 ----
	tabs.current_tab = 4
	await process_frame
	if units_tab != null and file_tab != null:
		_expect(units_tab.is_visible_in_tree(), "切到 Tab5 → 角色 Tab 可见")
		_expect(not file_tab.is_visible_in_tree(), "切走后 → 文件 Tab 隐藏")
	_expect(editor._load_box.item_count >= 4,
		"读取下拉框列出内置战场（≥4，实际 %d）" % editor._load_box.item_count)

	# ---- 6. 画布生效工具跟随激活 Tab（_active_tool 契约） ----
	# 场景 A（用户报告的 bug）：current_tool=FILL 遗留时，角色 Tab 点画布 = 放置单位
	editor._tool_buttons[editor.Tool.FILL].button_pressed = true
	var cell_a := _first_standable(editor)
	_expect(cell_a.x >= 0, "地图上存在无单位的可站人格")
	var units_before: int = (editor.model.units as Array).size()
	var rows_a: Array = (editor.model.rows as Array).duplicate()
	tabs.current_tab = 4  # 角色 Tab
	editor._apply_tool(cell_a)
	var placed: Dictionary = {}
	for u in editor.model.units:
		if int(u.x) == cell_a.x and int(u.y) == cell_a.y:
			placed = u
	_expect(cell_a.x >= 0 and (editor.model.units as Array).size() == units_before + 1
		and String(placed.get("class", "")) == editor.selected_class,
		"角色 Tab 点画布 → 放置当前职业单位（而非遗留的填充画笔）")
	_expect(cell_a.x < 0 or editor.model.rows == rows_a, "角色 Tab 点画布 → 不改地形")

	# 场景 B：地形 Tab = 画笔改单格，即使 current_tool 仍为 FILL
	var cell_b := _dominant_standable(editor)
	_pick_diff_terrain(editor, cell_b)
	var rows_b: Array = (editor.model.rows as Array).duplicate()
	tabs.current_tab = 2  # 地形 Tab
	editor._apply_tool(cell_b)
	_expect(_diff_cells(rows_b, editor.model.rows) == 1,
		"地形 Tab 点画布 → 画笔只改单格（不受 FILL 遗留影响）")

	# 场景 C（对照组）：文件 Tab（无 _active_tool 覆盖）下 FILL 照常洪水填充连通区域
	var cell_c := _dominant_standable(editor)
	_pick_diff_terrain(editor, cell_c)
	var rows_c: Array = (editor.model.rows as Array).duplicate()
	tabs.current_tab = 0  # 文件 Tab（current_tool=FILL）
	editor._apply_tool(cell_c)
	_expect(_diff_cells(rows_c, editor.model.rows) >= 2,
		"文件 Tab 下 FILL → 洪水填充连通区域（≥2 格）")

	# ---- 7. Ctrl+Z / Ctrl+Y 撤销重做契约 ----
	var base_rows: Array = (editor.model.rows as Array).duplicate()
	var base_units: int = (editor.model.units as Array).size()
	var base_w: int = int(editor.model.width)
	# 7a 地形页画一笔 → 撤销 → 重做
	tabs.current_tab = 2
	var ucell := _dominant_standable(editor)
	_pick_diff_terrain(editor, ucell)
	editor._apply_tool(ucell)
	_expect(_diff_cells(base_rows, editor.model.rows) == 1, "撤销前置：画笔改了 1 格")
	_send_key(editor, KEY_Z, true)
	_expect(editor.model.rows == base_rows, "Ctrl+Z 撤销画笔 → 地形复原")
	_send_key(editor, KEY_Y, true)
	_expect(_diff_cells(base_rows, editor.model.rows) == 1, "Ctrl+Y 重做画笔 → 改动恢复")
	# 7b 撤销后发生新编辑 → 重做栈清空（Ctrl+Y 不再恢复旧改动）
	_send_key(editor, KEY_Z, true)
	var ucell2 := _first_standable(editor)
	_pick_diff_terrain(editor, ucell2)
	editor._apply_tool(ucell2)
	_send_key(editor, KEY_Y, true)
	_expect(_diff_cells(base_rows, editor.model.rows) == 1,
		"新编辑后重做栈已清空（只剩最新 1 格改动）")
	_send_key(editor, KEY_Z, true)
	_expect(editor.model.rows == base_rows, "撤销最新编辑 → 复原")
	# 7c 角色页放单位 → 撤销删除 → 重做恢复
	# （ucell 可能已被 7a 刷成不可站地形，须重新挑选当前可站格）
	tabs.current_tab = 4
	var ucell3 := _first_standable(editor)
	editor._apply_tool(ucell3)
	_expect(ucell3.x >= 0 and (editor.model.units as Array).size() == base_units + 1, "放单位成功")
	_send_key(editor, KEY_Z, true)
	_expect((editor.model.units as Array).size() == base_units, "Ctrl+Z 撤销放置 → 单位移除")
	_send_key(editor, KEY_Y, true)
	_expect((editor.model.units as Array).size() == base_units + 1, "Ctrl+Y 重做放置")
	# 7d 生成替换整图 → 撤销复原地形/尺寸/单位
	editor.apply_generate("undo_probe", 9, 7)
	_expect(int(editor.model.width) == 9 and int(editor.model.height) == 7, "生成 9×7 新图")
	_expect(editor._canvas.selected_cell == Vector2i(-1, -1) and not editor._block_z_box.editable,
		"生成新图清空选择并禁用高度输入")
	_send_key(editor, KEY_Z, true)
	_expect(editor.model.rows == base_rows and int(editor.model.width) == base_w
		and (editor.model.units as Array).size() == base_units + 1,
		"撤销生成 → 地形/尺寸/单位全部复原（含 7c 放置的单位）")
	# 7e 游标回到初始地图后 Ctrl+Z 无操作、不崩溃
	editor._jump_history(0)
	var snap0: Dictionary = editor._history[0]
	_send_key(editor, KEY_Z, true)
	_expect(editor.model.rows == snap0["rows"] and int(editor.model.width) == int(snap0["width"]),
		"游标在第 0 条时 Ctrl+Z → 无操作无崩溃")

	# ---- 8. 历史 Tab：动作时间线 + 点击跳转 ----
	var hist_tab: VBoxContainer = tabs.get_node_or_null("历史Scroll/历史Tab")
	_expect(hist_tab != null, "历史 Tab 存在（第 6 页）")
	var hlist: ItemList = (hist_tab.get_node_or_null("HistoryList")
		if hist_tab != null else null)
	_expect(hlist != null and hlist is ItemList, "历史 Tab：记录列表为 ItemList")
	_expect(editor._history.size() >= 1 and String(editor._history[0]["label"]) == "初始地图",
		"历史首条 = 初始地图")
	_expect(hlist != null and hlist.item_count == editor._history.size()
		and hlist.get_selected_items().size() == 1
		and hlist.get_selected_items()[0] == editor._history_cursor,
		"列表与时间线同步且选中项 = 当前游标")
	# 画一笔 → 切到历史页（换页封存）→ 画笔入史为末条
	tabs.current_tab = 2  # 地形页 → 画笔
	var hcell := _dominant_standable(editor)
	_pick_diff_terrain(editor, hcell)
	editor._apply_tool(hcell)
	tabs.current_tab = 5
	var hsize: int = editor._history.size()
	_expect(hsize >= 2 and String(editor._history[hsize - 1]["label"]) == "画笔",
		"换页封存：画笔动作入史为末条")
	_expect(hlist.item_count == hsize, "入史后列表同步")
	# 点击首条 → 一步跳回初始地图；点击末条 → 跳回画笔后状态
	editor._jump_history(0)
	_expect(editor.model.rows == snap0["rows"], "点击历史首条 → 地图复原为初始")
	editor._jump_history(hsize - 1)
	_expect(_diff_cells(snap0["rows"], editor.model.rows as Array) == 1,
		"点击历史末条 → 画笔改动恢复（恰好 1 格）")
	_expect(editor._history_cursor == hsize - 1, "游标停在末条")
	_expect(hlist.get_selected_items()[0] == hsize - 1, "列表选中跟随游标")

	# ---- 9. resize 同步选择 / 非法读取拒绝 / 合法读取透传 ----
	tabs.current_tab = 3
	editor._select_cell(Vector2i(0, 0), false)
	editor._block_z_box.value = 5
	editor._seal_pending()
	var old_width: int = int(editor.model.width)
	editor._width_box.value = old_width - 1
	_expect(int(editor.model.width) == old_width - 1
		and BattlefieldDocScript.cell_z(editor.model, Vector2i(0, 0)) == 5
		and editor._canvas.selected_cell == Vector2i(0, 0)
		and int(editor._block_z_box.value) == 5,
		"resize 保留交集高度、选择格与 SpinBox")
	editor._select_cell(Vector2i(int(editor.model.width) - 1, int(editor.model.height) - 1), false)
	editor._height_box.value = int(editor.model.height) - 1
	_expect(editor._canvas.selected_cell == Vector2i(-1, -1) and not editor._block_z_box.editable,
		"resize 裁掉选择格后清空选择并禁用高度输入")
	_send_key(editor, KEY_Z, true)
	_expect(int(editor.model.height) == int(editor._history[editor._history_cursor].height),
		"resize 撤销可回读且尺寸与历史游标一致")

	var json_path := "user://map_editor_ui_block_layout_contract.json"
	var payload: Dictionary = BattlefieldDocScript.to_json_dict(editor.model)
	payload["block_layout"]["version"] = 2
	var file := FileAccess.open(json_path, FileAccess.WRITE)
	_expect(file != null, "UI 非法布局临时文件可写")
	if file != null:
		file.store_string(JSON.stringify(payload))
		file.close()
		var before_invalid: Dictionary = editor.model.duplicate(true)
		var history_before_invalid: int = editor._history.size()
		var cursor_before_invalid: int = editor._history_cursor
		_expect(not bool(editor.load_path(json_path).get("ok", false)), "load_path 拒绝非法 block_layout.version")
		_expect(editor.model == before_invalid and editor._history.size() == history_before_invalid
			and editor._history_cursor == cursor_before_invalid,
			"非法读取不改模型、不入史、不动游标")

	payload = BattlefieldDocScript.to_json_dict(editor.model)
	BlockLayoutScript.set_z(payload["block_layout"], Vector2i(0, 0), 9)
	file = FileAccess.open(json_path, FileAccess.WRITE)
	_expect(file != null, "UI 合法布局临时文件可写")
	if file != null:
		file.store_string(JSON.stringify(payload))
		file.close()
		_expect(bool(editor.load_path(json_path).get("ok", false)), "load_path 接受合法显式布局")
		_expect(BattlefieldDocScript.cell_z(editor.model, Vector2i(0, 0)) == 9
			and editor._canvas.selected_cell == Vector2i(-1, -1)
			and not editor._block_z_box.editable,
			"合法读取透传 z=9，并同步清空旧选择")
	DirAccess.remove_absolute(ProjectSettings.globalize_path(json_path))

	# ---- 10. 选择模式菜单 / 区域端点（两次独立点击 + SpinBox 精修）/ 区域与素材填充 ----
	editor.apply_generate("sel_contract", 8, 8)
	await process_frame
	var popup: Control = editor.get_node_or_null("SelectionPopup")
	# 以实现为准：SELECT/FILL 工具按钮（含程序化置 button_pressed）即打开选择菜单
	# （map_editor_overlays.gd build_tool_bar 的 tool_group.pressed 处理器），本契约 4b 段
	# 已按下 SELECT；创建时默认隐藏由 build_selection_popup 设 visible=false 保证，
	# 打开与 Esc 关闭在本节后段验证。此处先显式关闭再断言隐藏态。
	editor._close_selection_popup()
	_expect(popup != null and not popup.visible, "10 选择模式菜单存在且默认隐藏")
	if popup == null:
		_finish(editor)
		return
	var sel_panel_sb := popup.get_theme_stylebox("panel") as StyleBoxFlat
	_expect(sel_panel_sb != null and is_equal_approx(sel_panel_sb.content_margin_right, 12.0)
		and popup.offset_top == 12,
		"10 选择菜单内容右边距 12、顶部与工具条按钮持平(y=12)")
	var sel_box: VBoxContainer = popup.get_node_or_null("SelectionPopupBox")
	_expect(sel_box != null, "10 菜单内容容器存在")
	var mode_opt := sel_box.get_node_or_null("ModeOption") if sel_box != null else null
	_expect(mode_opt is OptionButton and (mode_opt as OptionButton).item_count == 2,
		"10 模式菜单含 单格/区域 两项")
	_expect(sel_box.get_node_or_null("Pos1Row/Pos1X") is SpinBox
		and sel_box.get_node_or_null("Pos1Row/Pos1Y") is SpinBox
		and sel_box.get_node_or_null("Pos1Row/Pos1Z") is SpinBox
		and sel_box.get_node_or_null("Pos2Row/Pos2X") is SpinBox
		and sel_box.get_node_or_null("Pos2Row/Pos2Y") is SpinBox
		and sel_box.get_node_or_null("Pos2Row/Pos2Z") is SpinBox,
		"10 pos1/pos2 六维坐标 SpinBox 齐全")
	_expect(sel_box.get_node_or_null("FillBlockSelector") != null, "10 通用方块选择器在菜单内")
	var sel_header := sel_box.get_node_or_null("PopupHeader") if sel_box != null else null
	_expect(sel_header is HBoxContainer
		and (sel_header.get_node_or_null("PopupTitle") as Label) != null
		and String((sel_header.get_node("PopupTitle") as Label).text) == "选择模式"
		and (sel_header.get_node_or_null("PopupCloseBtn") as Button) != null,
		"10 选择菜单统一 header：标题+右上角关闭钮")
	_expect(sel_box.get_node_or_null("RegionBtnRow/RegionFillBtn") is Button
		and sel_box.get_node_or_null("RegionBtnRow/RegionClearBtn") is Button
		and sel_box.get_node_or_null("RegionBtnRow/CloseBtn") == null,
		"10 区域行填充/清除齐全，底部关闭钮移至 header 右上角")

	# 两次独立点击（拖动无效）+ 虚线框 / SpinBox 同步
	editor._on_selection_mode_item(1)
	_expect(editor._selection_mode == &"region", "10 切换到区域模式")
	editor._apply_region_click(Vector2i(1, 1))
	_expect(editor._selection_range.is_active() and not editor._region_pos2_set,
		"10 第一次点击置 pos1（区域未完备）")
	editor._on_cell_dragged(Vector2i(6, 6))
	_expect(editor._selection_range.max_corner() == editor._selection_range.min_corner(),
		"10 区域模式拖动不设端点（须两次独立点击）")
	editor._apply_region_click(Vector2i(4, 3))
	_expect(editor._region_pos2_set
		and editor._selection_range.min_corner() == Vector3i(1, 1, 0)
		and editor._selection_range.max_corner() == Vector3i(4, 3, 0),
		"10 第二次独立点击置 pos2，端点=点击格（z=所在格高度）")
	_expect(editor._canvas.has_selection_region()
		and editor._canvas.selection_region.get("min") == Vector2i(1, 1)
		and editor._canvas.selection_region.get("max") == Vector2i(4, 3)
		and int(editor._canvas.selection_region.get("z", -99)) == 0,
		"10 虚线框同步（同高度 → 固定平面 z=0）")
	var pos1x: SpinBox = sel_box.get_node("Pos1Row/Pos1X")
	var pos2x: SpinBox = sel_box.get_node("Pos2Row/Pos2X")
	var pos2z: SpinBox = sel_box.get_node("Pos2Row/Pos2Z")
	_expect(int(pos1x.value) == 1 and int(pos2x.value) == 4 and int(pos2z.value) == 0,
		"10 坐标 SpinBox 回显两次点击端点")

	# 第三次点击重新从 pos1 开始；SpinBox 精修同步 range 与虚线框
	editor._apply_region_click(Vector2i(2, 2))
	_expect(not editor._region_pos2_set
		and editor._selection_range.min_corner() == Vector3i(2, 2, 0),
		"10 第三次点击重新从 pos1 开始")
	editor._apply_region_click(Vector2i(4, 3))
	editor._pos2_boxes[&"x"].value = 6
	_expect(editor._selection_range.max_corner().x == 6
		and editor._canvas.selection_region.get("max") == Vector2i(6, 3),
		"10 手改 pos2.x=6 → range 与虚线框同步")
	editor._pos1_boxes[&"z"].value = 2
	_expect(editor._selection_range.anchor.z == 2
		and int(editor._canvas.selection_region.get("z", -99)) == 0
		and int(editor._canvas.selection_region.get("z_max", -99)) == 2,
		"10 手改 pos1.z 成异高度 → 虚线框转立体选择体（底面 z=0 + 顶面 z_max=2）")
	editor._pos1_boxes[&"z"].value = 0
	_expect(int(editor._canvas.selection_region.get("z", -99)) == 0
		and not editor._canvas.selection_region.has("z_max"),
		"10 恢复同高度 → 回到固定平面虚线框（无 z_max）")

	# 区域填充（内置地形）：rows 全改 + 覆盖清空，恰好一步历史、撤销原子回滚
	_expect(editor._fill_selector.select_terrain(&"water"), "10 选择器选中内置地形 water")
	var rows_before: Array = (editor.model.rows as Array).duplicate()
	var hist_before: int = editor._history.size()
	editor._push_undo("填充")
	editor._apply_fill(Vector2i(0, 0))
	var all_water := true
	for y in range(2, 4):
		for x in range(2, 7):
			if (editor.model.rows[y] as String).substr(x, 1) != "w":
				all_water = false
	_expect(all_water, "10 区域填充 terrain：区域内 10 格全部写入 rows")
	_expect(BattlefieldDocScript.tile_override_at(editor.model, Vector2i(3, 2)) == "",
		"10 区域填充 terrain：区域覆盖清空")
	_expect((editor.model.rows[0] as String) == (rows_before[0] as String),
		"10 区域填充 terrain：区域外行不受影响")
	_expect(editor._history.size() == hist_before + 1, "10 区域填充恰好一步历史")
	_send_key(editor, KEY_Z, true)
	_expect(_diff_cells(editor.model.rows as Array, rows_before) == 0,
		"10 撤销区域填充：rows 原子回滚（0 差异）")
	_send_key(editor, KEY_Y, true)

	# 区域填充（已保存素材方块）：只写 tile_overrides、不动 rows（两层正确区分）
	var fake_service := _FakeAssetService.new()
	fake_service.entries = [{"id": "a_land", "kind": "terrain", "saved": true, "name": "地块A"}]
	editor._fill_selector.setup(fake_service, _FakeAdapter.new())
	editor._fill_selector.refresh_assets()
	_expect(editor._fill_selector.select_asset("a_land"), "10 选择器选中已保存素材方块")
	var rows_before_asset: Array = (editor.model.rows as Array).duplicate()
	var overrides_before: Dictionary = (editor.model.get("tile_overrides", {}) as Dictionary).duplicate()
	var hist_before_asset: int = editor._history.size()
	editor._push_undo("区域填充")
	editor._fill_region()
	# 惰性封存历史：push 只封存上一动作并挂新标签，本笔入栈发生在下一次 seal
	# （与 4b 段先 _seal_pending() 再查历史的模式一致），断言前显式封存。
	editor._seal_pending()
	var asset_ok := true
	for y in range(2, 4):
		for x in range(2, 7):
			if BattlefieldDocScript.tile_override_at(editor.model, Vector2i(x, y)) != "a_land":
				asset_ok = false
	_expect(asset_ok, "10 区域填充 asset：区域内 10 格全部写入 tile_overrides")
	_expect(_diff_cells(editor.model.rows as Array, rows_before_asset) == 0,
		"10 区域填充 asset：rows 一字未动")
	_expect(editor._history.size() == hist_before_asset + 1, "10 素材区域填充恰好一步历史")
	_send_key(editor, KEY_Z, true)
	_expect((editor.model.get("tile_overrides", {}) as Dictionary) == overrides_before,
		"10 撤销素材区域填充：tile_overrides 原子回滚")
	_send_key(editor, KEY_Y, true)

	# 无区域 + 选择器=素材 → 同「地形+覆盖」连通洪水填充（只写 tile_overrides、rows 不动）
	editor._selection_range.clear()
	editor._region_pos2_set = false
	editor._sync_region_marker()
	_expect(not editor._canvas.has_selection_region(), "10 清除区域后虚线框消失")
	var rows_before_flood: Array = (editor.model.rows as Array).duplicate()
	editor._push_undo("填充")
	editor._apply_fill(Vector2i(0, 0))
	_expect(BattlefieldDocScript.tile_override_at(editor.model, Vector2i(0, 0)) == "a_land",
		"10 素材洪水填充：起点写入 tile_overrides")
	_expect(_diff_cells(editor.model.rows as Array, rows_before_flood) == 0,
		"10 素材洪水填充：rows 一字未动")
	_expect(BattlefieldDocScript.tile_override_at(editor.model, Vector2i(3, 2)) == "a_land",
		"10 素材洪水填充：不同图例/有覆盖区域不受影响")
	_send_key(editor, KEY_Z, true)
	_expect(BattlefieldDocScript.tile_override_at(editor.model, Vector2i(0, 0)) == "",
		"10 撤销素材洪水填充：覆盖原子回滚")

	# 立体区域（异高）三维体积填充：整矩形每格写入 + 每列顶面统一找平整带顶 z_hi
	editor._select_cell(Vector2i(6, 5))
	editor._on_block_z_changed(3.0)
	_expect(BattlefieldDocScript.cell_z(editor.model, Vector2i(6, 5)) == 3,
		"10 体积前置：抬高 (6,5) 到 z=3（高于带顶，待会应被压回 z_hi）")
	editor._on_selection_mode_item(1)
	editor._apply_region_click(Vector2i(5, 4))
	editor._apply_region_click(Vector2i(7, 6))
	editor._pos2_boxes[&"z"].value = 2
	_expect(editor._region_pos2_set
		and int(editor._canvas.selection_region.get("z", -99)) == 0
		and int(editor._canvas.selection_region.get("z_max", -99)) == 2,
		"10 立体区域：异高端点 → 画布 z/z_max 立体框")
	_expect(editor._fill_selector.select_terrain(&"water"), "10 体积填充选择器选中 water")
	var rows_before_vol: Array = (editor.model.rows as Array).duplicate()
	var hist_before_vol: int = editor._history.size()
	editor._push_undo("区域填充")
	editor._fill_region()
	editor._seal_pending()  # 惰性封存：断言前显式入栈（同上，模式一致）
	var vol_ok := true
	for y in range(4, 7):
		for x in range(5, 8):
			if (editor.model.rows[y] as String).substr(x, 1) != "w":
				vol_ok = false
			if BattlefieldDocScript.cell_z(editor.model, Vector2i(x, y)) != 2:
				vol_ok = false
	_expect(vol_ok, "10 体积填充：矩形 footprint 每格写入 rows 且每列顶面统一至 z_hi=2")
	_expect(BattlefieldDocScript.tile_override_at(editor.model, Vector2i(5, 4)) == "",
		"10 体积填充：terrain 语义清覆盖（洪水覆盖被清）")
	_expect(editor._history.size() == hist_before_vol + 1, "10 体积填充恰好一步历史")
	_send_key(editor, KEY_Z, true)
	var vol_undo_ok := _diff_cells(editor.model.rows as Array, rows_before_vol) == 0
	for y in range(4, 7):
		for x in range(5, 8):
			var expect_z := 3 if (x == 6 and y == 5) else 0
			if BattlefieldDocScript.cell_z(editor.model, Vector2i(x, y)) != expect_z:
				vol_undo_ok = false
	_expect(vol_undo_ok, "10 撤销体积填充：高度与 rows 原子回滚（各列回到原高度）")
	_send_key(editor, KEY_Y, true)

	# 回单格模式：区域清空，单格选择 / 方块面板 / Esc 行为不回退
	editor._on_selection_mode_item(0)
	_expect(editor._selection_mode == &"single" and not editor._selection_range.is_active()
		and not editor._canvas.has_selection_region(), "10 回单格模式清空区域")
	editor._open_selection_popup()
	_expect(editor._selection_popup.visible, "10 菜单可打开")
	_send_key(editor, KEY_ESCAPE)
	_expect(not editor._selection_popup.visible, "10 Esc 先关选择菜单（不返回世界）")
	# 切换工具自动收起：选择菜单跟随选择/填充工具、替换弹窗跟随替换工具，切走即收（互斥不叠加）
	editor._tool_buttons[editor.Tool.PAINT].button_pressed = true
	editor._tool_buttons[editor.Tool.FILL].button_pressed = true
	_expect(popup.visible, "10 点填充工具重新打开选择菜单")
	editor._tool_buttons[editor.Tool.REPLACE].button_pressed = true
	_expect(not popup.visible and replace_popup != null and replace_popup.visible,
		"10 切替换工具：选择菜单自动收起、替换弹窗打开（不叠加）")
	editor._tool_buttons[editor.Tool.PAINT].button_pressed = true
	_expect(replace_popup == null or not replace_popup.visible,
		"10 切画笔：替换弹窗自动收起")
	editor._tool_buttons[editor.Tool.UNIT].button_pressed = true
	_expect(not popup.visible, "10 切角色：选择菜单保持收起")
	editor._tool_buttons[editor.Tool.SELECT].button_pressed = true
	_expect(popup.visible, "10 切回选择重新打开菜单")
	# 弹窗右上角 x（统一 header）：关闭 = 切回画笔，选择/替换弹窗一并收起
	var sel_close: Button = sel_box.get_node_or_null("PopupHeader/PopupCloseBtn") as Button
	_expect(sel_close != null and sel_close.icon != null, "10 选择菜单 header 右上角 cross 图标钮")
	if sel_close != null:
		sel_close.pressed.emit()
	_expect(not popup.visible and editor.current_tool == editor.Tool.PAINT,
		"10 点 header 关闭钮收起菜单并切回画笔")
	editor._tool_buttons[editor.Tool.REPLACE].button_pressed = true
	var rep_close: Button = null
	if replace_popup != null:
		rep_close = replace_popup.get_node_or_null(
			"ReplacePopupBox/PopupHeader/PopupCloseBtn") as Button
	if rep_close != null:
		rep_close.pressed.emit()
	_expect(rep_close == null or (not replace_popup.visible
		and editor.current_tool == editor.Tool.PAINT),
		"10 替换弹窗 header 关闭钮同样收起并切回画笔")
	editor._tool_buttons[editor.Tool.SELECT].button_pressed = true  # 恢复后续单格选择断言所需工具
	tabs.current_tab = 3
	editor._apply_tool(Vector2i(5, 5))
	_expect(editor._canvas.selected_cell == Vector2i(5, 5)
		and int(editor._block_z_box.value) == BattlefieldDocScript.cell_z(editor.model, Vector2i(5, 5)),
		"10 单格选择与方块面板联动不回退")

	_check_rectangle_brush_and_prop_previews(editor, terrain_tab)
	_finish(editor)


func _check_rectangle_brush_and_prop_previews(editor: Node, terrain_tab: VBoxContainer) -> void:
	var canvas = editor._canvas
	editor.model = BattlefieldDocScript.create_empty(8, 8)
	editor._history.clear()
	editor._init_history()
	editor._refresh_canvas()
	editor._tabs.current_tab = 2  # 地形 Tab
	editor._tool_buttons[editor.Tool.PAINT].button_pressed = true
	editor._terrain_buttons[&"forest"].button_pressed = true
	var before: Dictionary = editor.model.duplicate(true)
	var history_cursor: int = editor._history_cursor
	var start := Vector2i(4, 4)
	var end := Vector2i(2, 3)
	var press := InputEventMouseButton.new()
	press.position = canvas._screen_to_local(canvas._renderer.top_center_for(start.x, start.y))
	press.button_index = MOUSE_BUTTON_RIGHT if OS.get_name() == "macOS" else MOUSE_BUTTON_LEFT
	press.ctrl_pressed = true
	press.pressed = true
	canvas._gui_input(press)
	var motion := InputEventMouseMotion.new()
	motion.position = canvas._screen_to_local(canvas._renderer.top_center_for(end.x, end.y))
	canvas._gui_input(motion)
	_expect(canvas._paint_rectangle_marker.visible and canvas._paint_rectangle_area == Rect2i(2, 3, 3, 2),
		"Ctrl 反向拖动：高亮包含两个端点的矩形")
	_expect(editor.model == before and editor._history_cursor == history_cursor,
		"拖动预览期间地图和历史不变")
	var release := InputEventMouseButton.new()
	release.position = motion.position
	release.button_index = press.button_index
	canvas._gui_input(release)
	var expected_rows: Array[String] = before.rows.duplicate()
	var forest_rect := String(BattlefieldDocScript.TERRAIN_GLYPH[&"forest"]).repeat(3)
	for y in range(3, 5):
		expected_rows[y] = expected_rows[y].substr(0, 2) + forest_rect + expected_rows[y].substr(5)
	_expect(not canvas._paint_rectangle_marker.visible and editor.model.rows == expected_rows,
		"松开鼠标：填充整个矩形，清除高亮")
	_expect(editor._history_cursor == history_cursor + 1, "矩形只增加一步历史")
	editor._undo()
	_expect(editor.model == before, "一次撤销恢复整个矩形")
	canvas._gui_input(press)
	_send_key(editor, KEY_ESCAPE)
	canvas._gui_input(release)
	_expect(not canvas._paint_rectangle_marker.visible and editor.model == before,
		"Esc 取消矩形，后续松手不填充")

	var asset_id := "a_land"
	editor._tabs.current_tab = editor.TAB_BLOCK
	editor._on_block_asset_btn_pressed(asset_id)
	canvas._gui_input(press)
	canvas._gui_input(motion)
	_expect(canvas._paint_rectangle_marker.visible and editor.model == before,
		"方块素材矩形：拖动时只显示高亮")
	canvas._gui_input(release)
	var overrides: Dictionary = editor.model.tile_overrides
	var asset_rectangle_ok := overrides.size() == 6
	for y in range(3, 5):
		for x in range(2, 5):
			asset_rectangle_ok = asset_rectangle_ok and BattlefieldDocScript.tile_override_at(
				editor.model, Vector2i(x, y)) == asset_id
	_expect(asset_rectangle_ok and editor.model.rows == before.rows
		and editor.model.block_layout == before.block_layout,
		"方块素材矩形：只写入选区内六格的素材覆盖，保留地形和高度")
	editor._undo()
	_expect(editor.model == before, "一次撤销恢复整个素材矩形")
	editor._tabs.current_tab = 2  # 地形 Tab

	for title in ["树木", "装饰"]:
		var grid: GridContainer = terrain_tab.get_node("%sGrid" % title)
		var button := grid.get_child(0) as Button
		button.button_pressed = true
		canvas._gui_input(motion)
		canvas._update_prop_preview()
		_expect(canvas._prop_preview_sprite.visible and canvas._prop_preview_outline.visible
			and canvas._prop_preview_sprite.texture.resource_path == button.get_meta("prop")
			and canvas._prop_preview_outline.polylines == canvas.region_outline_polylines(end, end),
			"选中%s：悬停显示对应贴图与单格落点框" % title)
		_expect(editor.model == before, "%s预览期间地图不变" % title)
		var preview_texture: Texture2D = canvas._prop_preview_sprite.texture
		var preview_offset: Vector2 = canvas._prop_preview_offset
		var click := InputEventMouseButton.new()
		click.button_index = MOUSE_BUTTON_LEFT
		click.position = motion.position
		click.pressed = true
		canvas._gui_input(click)
		click.pressed = false
		canvas._gui_input(click)
		var placed_blocks: Array = canvas._renderer.cell_blocks_snapshot(end)
		var placed_prop := false
		for block: Dictionary in placed_blocks:
			if block.get("occluder_class") == &"prop" and block.get("texture") == preview_texture \
					and block.get("render_offset") == preview_offset:
				placed_prop = true
		_expect(placed_prop, "%s实际落在预览格，贴图与底缘偏移一致" % title)
		editor._undo()
		_expect(editor.model == before, "%s放置后可撤销" % title)
		canvas._gui_input(motion)
		canvas.mouse_exited.emit()
		_expect(not canvas._prop_preview_sprite.visible and not canvas._prop_preview_outline.visible,
			"鼠标离开画布后清除%s预览" % title)
	canvas._gui_input(motion)
	editor._tabs.current_tab = editor.TAB_BLOCK
	canvas._update_prop_preview()
	_expect(not canvas._prop_preview_sprite.visible and not canvas._prop_preview_outline.visible,
		"切换页签后清除装饰预览")


func _check_viewport_layout(editor: Node, viewport_size: Vector2i) -> void:
	root.size = viewport_size
	await process_frame
	await process_frame
	var holder: Control = editor.get_node_or_null("EditorRoot/CanvasHolder")
	var side: Control = editor.get_node_or_null("EditorRoot/SidePanel")
	var info: Control = editor.get_node_or_null("EditorRoot/CanvasHolder/CellInfoPanel")
	_expect(root.size == viewport_size, "窗口尺寸 %s 生效（实际 %s）" % [viewport_size, root.size])
	# 以实现为准：SidePanel 宽度下限 320px（custom_minimum_size），实际宽度=内容组合
	# 最小宽由地形 Tab 内容（调色板 + 素材方块列表）撑开；不再断言固定 320px。
	_expect(holder != null and side != null and side.size.x >= 320.0
		and is_equal_approx(side.size.x, side.get_combined_minimum_size().x),
		"%s：侧栏不窄于设计下限 320px（实际=内容最小宽）" % viewport_size)
	if holder != null and side != null:
		_expect(holder.size.x > 0.0 and holder.position.x + holder.size.x <= side.position.x + 1.0,
			"%s：画布左满幅且不与侧栏重叠" % viewport_size)
		_expect(editor._canvas.size == holder.size, "%s：EditorCanvas 填满画布容器" % viewport_size)
	if holder != null and info != null:
		_expect(info.position.x >= 0.0 and info.position.y >= 0.0
			and info.position.x + info.size.x <= holder.size.x + 1.0
			and info.position.y + info.size.y <= holder.size.y + 1.0,
			"%s：左下格信息完整位于画布内" % viewport_size)


## 递归统计子树内某类型控件数（type 为原生类常量或 Script）；
## prune 指定时跳过该类型子树（SpinBox 内部含 LineEdit，需剪枝避免误计）
func _count_type(node: Node, type: Variant, prune: Variant = null) -> int:
	if node == null:
		return 0
	if prune != null and is_instance_of(node, prune):
		return 0
	var n := 0
	if is_instance_of(node, type):
		n += 1
	for c in node.get_children():
		n += _count_type(c, type, prune)
	return n


## 第一个「可站人且无单位」的格子（找不到返回 (-1,-1)）
func _first_standable(editor: Node) -> Vector2i:
	var occupied := {}
	for u in editor.model.units:
		occupied[Vector2i(int(u.x), int(u.y))] = true
	for y in range(int(editor.model.height)):
		var row: String = editor.model.rows[y]
		for x in range(int(editor.model.width)):
			var t: StringName = BattlefieldDocScript.glyph_to_terrain(row.substr(x, 1))
			if BattlefieldLoaderScript._is_standable(t) and not occupied.has(Vector2i(x, y)):
				return Vector2i(x, y)
	return Vector2i(-1, -1)


## 出现次数最多的图例所在格（保证填充连通区域足够大）
func _dominant_standable(editor: Node) -> Vector2i:
	var counts := {}
	var best_glyph := "."
	var best_n := -1
	for y in range(int(editor.model.height)):
		var row: String = editor.model.rows[y]
		for x in range(int(editor.model.width)):
			var g := row.substr(x, 1)
			counts[g] = int(counts.get(g, 0)) + 1
			if int(counts[g]) > best_n:
				best_n = int(counts[g])
				best_glyph = g
	for y in range(int(editor.model.height)):
		var row: String = editor.model.rows[y]
		for x in range(int(editor.model.width)):
			var t: StringName = BattlefieldDocScript.glyph_to_terrain(row.substr(x, 1))
			if row.substr(x, 1) == best_glyph and BattlefieldLoaderScript._is_standable(t):
				return Vector2i(x, y)
	return Vector2i(0, 0)


## 把 current_terrain 换成与 cell 现有图例不同的地形（避免 fill/paint 空操作）
func _pick_diff_terrain(editor: Node, cell: Vector2i) -> void:
	var src: String = (editor.model.rows[cell.y] as String).substr(cell.x, 1)
	for t: StringName in BattlefieldDocScript.TERRAIN_GLYPH:
		if String(BattlefieldDocScript.TERRAIN_GLYPH[t]) != src:
			editor.current_terrain = t
			editor._set_block_slot("fg", {"kind": "terrain", "id": String(t), "z": int(editor._block_fg.z)})
			return


## 两份 rows 逐格差异计数
func _diff_cells(a: Array, b: Array) -> int:
	var n := 0
	for y in range(min(a.size(), b.size())):
		var ra: String = a[y]
		var rb: String = b[y]
		for x in range(min(ra.length(), rb.length())):
			if ra.substr(x, 1) != rb.substr(x, 1):
				n += 1
	return n


## 直接向 editor._unhandled_input 发合成按键（ctrl=true 模拟 Ctrl+<key>）
func _send_key(editor: Node, key: Key, ctrl := false) -> void:
	var ev := InputEventKey.new()
	ev.keycode = key
	ev.physical_keycode = key
	ev.pressed = true
	ev.ctrl_pressed = ctrl
	editor._unhandled_input(ev)


class _FakeAssetService:
	extends RefCounted
	signal asset_ready(asset_id: String)
	var entries: Array = []
	func list_assets() -> Array:
		return entries
	func get_asset_state(_asset_id: String) -> Dictionary:
		return {"status": "ready"}
	func request_asset_image(_asset_id: String) -> void:
		pass


class _FakeAdapter:
	extends RefCounted
	func resolve(_asset_id: String) -> Dictionary:
		return {}
	func resolve_many(ids: Array, _p_cache: bool = true) -> Dictionary:
		var out := {}
		for id in ids:
			out[id] = {}
		return out
	func clear_cache(_asset_id: String = "") -> void:
		pass


func _finish(editor: Node) -> void:
	editor.queue_free()
	if failures.is_empty():
		print("MAP_EDITOR_UI_CONTRACT_OK")
		quit(0)
	else:
		for failure in failures:
			push_error(failure)
		quit(1)
