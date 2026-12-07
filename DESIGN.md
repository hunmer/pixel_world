# Pixel World · UI 设计规范（DESIGN.md）

> 固定 UI 审美风格的单一事实来源。实现位于 `ui/theme/component_theme.gd`（token 与
> StyleBox 工厂），组件位于 `ui/components/`，画廊 `scenes/UIComponentGallery.tscn`。
> 任何 AI / 人新增界面都必须遵守本文件；改动 token 前先改这里，再同步实现与契约。

## 1. 总则

- **唯一取值来源**：间距、圆角、字号、内容边距一律从 `ComponentTheme` 的 token 常量
  取值（`SPACE_*` / `CORNER_*` / `FONT_*` / `*_MARGIN_*`），禁止在组件或业务 UI 里
  写裸数字样式值。
- **色板唯一来源**：`scripts/ui/ui_theme.gd`（`UITheme`）的 `BG / PANEL_BORDER /
  TEXT_MAIN / TEXT_DIM / ACCENT / ERROR / BTN_BG(_HOVER/_PRESSED) / HELP_BG / BORDER`
  常量；组件层不新增硬编码颜色。
- **主题实例隔离**：`ComponentTheme.create()` 每次返回全新 `Theme`；控件默认在自身
  `theme == null` 时自建一份，互相不影响；整界面共享主题时把实例挂在根节点上。
- **Type Variation 复用**：所有样式经 Theme Type Variation 下发
  （`PixelButtonPrimary` 等，见 `ui/README.md` 变体表），控件脚本只挂变体名，
  不自带 StyleBox。

## 2. 设计 token（`ui/theme/component_theme.gd`）

### 间距（8/16/24 体系）

| token | 值 | 用途 |
| --- | --- | --- |
| `SPACE_XS` | 4 | 紧凑半步：图标与文字间隙、徽标内边距、token 微调步长 |
| `SPACE_SM` | 8 | 小间距：紧凑行内控件、token 微调（如 16+8=24） |
| `SPACE_MD` | 16 | 分组节奏：`PixelVBox`/`PixelHBox`/`PixelGrid` 默认 gap、页内 separation |
| `SPACE_LG` | 24 | 页面级外边距：`PixelMargin` 默认边距 / 大区块分隔 |

### 圆角

| token | 值 | 用途 |
| --- | --- | --- |
| `CORNER_TAB` | 4 | 页签 |
| `CORNER_CONTROL` | 6 | 输入框 / 下拉 / 弹层等输入类控件 |
| `CORNER_BUTTON` | 8 | 按钮（六态统一） |
| `CORNER_CARD` | 8 | 卡片（`PixelPanel` 面） |

### 字体层级（标题 28–36 / 正文 16–18 / 辅助 12–14）

| token | 值 | 用途 |
| --- | --- | --- |
| `FONT_CAPTION` | 12 | 说明 / 辅助文字（辅助区间 12–14 的下限） |
| `FONT_BODY` | 16 | 正文（默认字号；旧常量 `DEFAULT_FONT_SIZE` 是它的别名） |
| `FONT_TAB` | 16 | 页签文字（旧常量 `TAB_FONT_SIZE` 别名；与正文同档） |
| `FONT_TITLE` | 28 | 卡片标题 / 区块标题（标题区间 28–36 的下限） |
| `FONT_DISPLAY` | 36 | 展示级大标题（标题区间上限） |

> 中间档取值（如正文 18、标题 32）必须以 token 为基准显式换算并在组件注释里注明
> 来源，禁止无来源数字。

### 内容边距

| token | 值 | 用途 |
| --- | --- | --- |
| `BUTTON_MARGIN_X` | 20 | 按钮左右内边距 |
| `BUTTON_MARGIN_Y` | 12 | 按钮上下内边距 |
| `CARD_MARGIN` | 12 | 卡片内容边距 |
| `CONTROL_MARGIN` | 8 | 输入类控件内边距 |

## 3. 按钮状态规范

`ComponentTheme._define_button` 为三个语义变体（Primary / Secondary / Danger）各自
定义**完整六态**，全部走 `_button_stylebox(bg, border)` 同一工厂，几何完全一致：
四角圆角 `CORNER_BUTTON`(8)，内容边距左/右 `BUTTON_MARGIN_X`(20)、上/下
`BUTTON_MARGIN_Y`(12)。

| 状态 | 规则 |
| --- | --- |
| `normal` | 常态底色 + `PANEL_BORDER`/`BORDER` 细边 |
| `hover` | 提亮底色（`BTN_BG_HOVER`） |
| `pressed` | 按下底色（`BTN_BG_PRESSED` 或加深色） |
| `hover_pressed` | 按下态悬停（toggle 按钮悬停在按下位置） |
| `focus` | **透明底 + ACCENT 1px 边**（只描边不填充，叠加在当前状态之上） |
| `disabled` | 低对比底 + `TEXT_DIM` 文字 |

- 语义分工：Primary=主操作（ACCENT 高亮）、Secondary=次操作（低调深底）、
  Danger=危险操作（ERROR 红系）。
- 字号 `FONT_BODY`；图标默认最大宽 `DEFAULT_ICON_SIZE`(18)，可用 `PixelButton.icon_size`
  覆盖。
- 音效：hover / click 各自可关、可换、可调音量，默认走 `Master` 总线（详见
  `ui/README.md` §2）。

## 4. 容器锚点（六个布局容器）

全部 `@tool` 薄容器：只管间距/边距/滚动行为默认值，**不隐式添加子节点、不拦截
原生属性**；间距/边距 setter 非负夹紧（`maxi(value, 0)`）且幂等。脚本位于
`ui/components/pixel_*.gd`，`snake_case` 文件名、tab 缩进。

| 组件 | 基类 | 默认值（token） | 导出 | 约定 |
| --- | --- | --- | --- | --- |
| `PixelVBox` | `VBoxContainer` | gap = `SPACE_MD`(16) | `gap: int` | 纵向排布的唯一容器 |
| `PixelHBox` | `HBoxContainer` | gap = `SPACE_MD`(16) | `gap: int` | 横向排布的唯一容器 |
| `PixelGrid` | `GridContainer` | h/v 间距 = `SPACE_MD`(16) | `h_gap: int`、`v_gap: int` | 列数用原生 `columns` |
| `PixelMargin` | `MarginContainer` | 四向 = `SPACE_LG`(24) | `margin_left_v/top_v/right_v/bottom_v: int`、`set_margin_all(v)` | 页面外边距统一 24；属性名避开原生 `margin_*` |
| `PixelCenter` | `CenterContainer` | —（零导出） | — | 单子项居中 |
| `PixelScroll` | `ScrollContainer` | 横向滚动禁用 / 纵向 `SCROLL_MODE_AUTO` | 无（构造时写死） | 双向 `SIZE_EXPAND_FILL` + `follow_focus = true` |

锚点规则：

- **横向内容永远 `PixelHBox`，纵向永远 `PixelVBox`**：页面结构
  `PixelMargin` →（`PixelVBox` 分组）→ 组内 `PixelHBox` 行 / `PixelGrid` 网格。
- **超出即滚动**：内容可能超出视口的区块套 `PixelScroll`（只允许纵向滚动；
  横向溢出视为布局错误，应改用 `PixelHBox` 换行或缩短内容）。
- **居中只靠 `PixelCenter`**：不要用 `size_flags` + 手算偏移居中。
- 容器不做样式（无边框/底色）；需要卡片外观时包 `PixelPanel`。

## 5. 响应式布局

- 页面骨架：根 `Control`（铺满）→ `PixelMargin`（外边距 24）→ `PixelVBox`
  （分组，gap 16）→ 行内 `PixelHBox`（gap 16）。
- 填满剩余空间：显式设 `size_flags_horizontal/vertical = Control.SIZE_EXPAND_FILL`
  （`PixelScroll` 默认双向 Expand Fill）。
- 最小尺寸用 `custom_minimum_size`，**不用绝对 position 摆放**；容器自动布局是
  唯一布局方式。
- 验收基准三档：`1024x640` / `1280x800` / `1920x1080`。契约在每档断言画廊铺满视口、
  关键容器尺寸有效、布局页滚动/居中不塌陷。新增响应式 UI 时至少在 1024 与 1920 两档
  目检一次。

## 6. 焦点规范

- 按钮 `focus` 态 = 透明底 + `ACCENT` 1px 描边（圆角同按钮 8），保证键盘焦点可见
  且不改变按钮占位。
- `PixelScroll.follow_focus = true`：焦点进入屏外子项时滚动容器自动跟随。
- 交互控件的 `focus_mode` 保持原生；弹层关闭后焦点交还触发按钮
  （`PixelPopup.open_for` 的约定）。
- 页面级快捷键（如画廊 ESC 退出）走 `_unhandled_input` + 原生 action
  （`ui_cancel`），不抢控件焦点。

## 7. 正误例

```gdscript
# ✗ 错误：裸数字样式、自造间距、绝对定位
var box := VBoxContainer.new()
box.add_theme_constant_override("separation", 10)   # ✗ 脱离 8/16/24 体系
btn.add_theme_stylebox_override("normal", my_sb)    # ✗ 绕过 Type Variation
child.position = Vector2(100, 50)                   # ✗ 容器内绝对定位

# ✓ 正确：token 取值 + 薄容器 + 主题变体
const ComponentThemeScript = preload("res://ui/theme/component_theme.gd")
const PixelVBoxScript = preload("res://ui/components/pixel_v_box.gd")
const PixelButtonScript = preload("res://ui/components/pixel_button.gd")

var page := PixelVBoxScript.new()          # gap 默认 SPACE_MD(16)
var row := preload("res://ui/components/pixel_h_box.gd").new()  # gap 默认 SPACE_MD(16)
var btn: Button = PixelButtonScript.new()
btn.text = "开始"
btn.set("semantic", 0)                     # 0 主 / 1 次 / 2 危险
row.add_child(btn)
page.add_child(row)
add_child(page)

# ✓ 需要微调间距时，以 token 为基准做加减，不写无来源数字
row.gap = ComponentThemeScript.SPACE_SM + ComponentThemeScript.SPACE_XS  # 12
```

```gdscript
# ✗ 错误：横向滚动兜底溢出、MarginContainer 手写四个 override
var scroll := ScrollContainer.new()
scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_SHOW_ALWAYS  # ✗ 违反纵向唯一约定

var margin := MarginContainer.new()
margin.add_theme_constant_override("margin_left", 15)   # ✗ 手写边距

# ✓ 正确
var scroll := preload("res://ui/components/pixel_scroll.gd").new()  # 横向已禁用、可跟随焦点
var margin := preload("res://ui/components/pixel_margin.gd").new()  # 四向默认 24
margin.call("set_margin_all", ComponentThemeScript.SPACE_LG)        # 页面级 24
```

## 8. SRPG 原型主题与八屏契约

`handoff/2026-12-02-srpg-ui-prototype.md` 指定的哥特原型由 `ui/srpg/` 落地为真实 Godot 组件；它是现有组件库的一套 Type Variation 皮肤，不是第二套主题系统。视觉目标与八屏结构以交接和 `srpg-ui-prototype/` 为准，运行时数据一律由 adapter 注入。

### 8.1 色彩、素材与样式边界

- 十色只从 `UiTheme` 读取：`SRPG_IRON_GRAY / DEEP_INK / DARK_GOLD / LEY_BLUE / BLOOD_RED / VIOLET / EMERALD / EMBER / PARCHMENT / BONE`。
- 面板、刀锋按钮、牌匾、页签、三态星盘节点、文字与 HP/MP/预测槽统一在 `ComponentTheme._define_srpg()` 注册；页面不得新建 StyleBox 或覆写九宫格参数。
- 137 张 UI PNG 是白色 alpha 素材，着色只能作用于独立 `TextureRect.self_modulate` 或 StyleBox，不得给包含文字的父控件染色。18 张立绘使用 `SrpgAssets` 解析路径与朝向；缺失素材必须告警，空立绘显示 `portrait_placeholder`，不能静默丢失。
- 环形头像用圆形裁剪 shader；血条、命中、伤害、剩余 HP 均展示 model 已计算的值。UI 不复制原型 JS 结算，不写存档，不伪造解锁。

### 8.2 八屏与公开 API

`SrpgScreen`（`ui/srpg/srpg_screen.gd`）支持 `title / worldmap / prep / skilltree / battle / dialogue / results / uikit`：

```gdscript
signal action_requested(action: String, payload: Dictionary)
signal screen_changed(screen_id: String)
func show_screen(screen_id: String, model: Dictionary) -> void
func get_current_screen() -> String
func get_view(screen_id: String) -> Control
```

每个 action 自动补 `payload.screen_id`；实体使用稳定 ID（如 `chapter_id / unit_id / node_id / entry_id`）。`prep.equip` 的规范键是 `entry_id`。按钮只发请求，真实规则与落盘由场景/系统确认。

战斗 HUD 为独立 `SrpgBattleHud`：`set_model(model)`、`set_forecast(model)`、`clear_forecast()`；`SrpgCombatForecast.show_forecast(model)` 只消费 attacker/defender 的预计算数据。战场保持全幅、无右侧栏；行动序条置于底部与小地图同一行（共享底边、右边界让开小地图），悬停情报卡退到该行上方，超宽时本地分页，仅外部 `selected_unit_id` 变化时自动跳到其所在页，用户主动翻页不被拉回。预测出现时行动序行与小地图随 `bottom_limit` 整体上移让位，长简报/对话/奖励与装备目录通过纵向滚动保证操作可达。

双翼战技槽消费 `attacker/defender.skills` 与 `skills_empty_text`，展示真实 owned_skills 顺序；空数据明确显示“战技待接入”。`usable=false` 时 tooltip 使用 `disabled_reason`，`selectable=false` 时使用 `select_hint`，预览阶段不伪造战技切换。只有 adapter 明确给出 `selectable=true && usable=true` 才发 `battle.select_skill{unit_id,skill_id}`；战技区纵向紧凑滚动，无横向滚动。

### 8.3 布局例外与验收

普通界面仍使用 anchors + 六个薄容器，禁止横向滚动。仅地图连线、半圆弧星盘和魔法阵允许自绘几何，节点坐标采用 0..1 归一化；装饰星盘允许有意出血，标题菜单、章节详情、整备名册/详情/检查器、对话框、结果操作和战斗操作不得越出可操作区域。

```bash
/Applications/Godot.app/Contents/MacOS/Godot --headless --path . --frame-delay 1 \
	--script res://tests/srpg_ui_contract.gd
```

整备（`SrpgPrepView`）只保留「编队配置 / 单位 / 背包」三个页签：背包用 `PixelGrid` 网格（1–6 列随容器宽度自适应，格高固定，不横向滚动），点击格子发 `prep.select_entry` 查询请求；装备与技能不再占页签，移入右侧检查器——装备按 weapon/shield/staff/relic 槽序一行横向图标展示，点击槽位弹出居中替换面板（列出 `unit.catalog` 中同槽条目与当前装备状态，选中发 `prep.equip`，已装备槽提供「卸下」发 `prep.unequip`）；技能以「左图标 + 右名称/消耗/描述」行列表展示。替换面板遮罩点击/ESC/关闭钮均可关闭，且关闭后焦点回到触发槽位。

验收覆盖八屏 × 1024x640 / 1280x800 / 1920x1080、关键命名区域 global rect、长文本滚动可达、16 单位手动翻页/外部选中跳页、背包网格列数自适应与真实库存条数、装备槽弹层与真实装备 payload、战技禁用/占位、137 UI PNG + 18 立绘和 action 路由。

## 9. AI 提示词（生成新界面时整段携带）

> 本项目 UI 必须使用 `ui/` 组件库：布局只用 `PixelVBox / PixelHBox / PixelGrid /
> PixelMargin / PixelCenter / PixelScroll` 六个薄容器（`ui/components/pixel_*.gd`），
> 按钮用 `PixelButton`（semantic 0/1/2），卡片用 `PixelPanel`，输入/数值/媒体/菜单
> 组件见 `ui/README.md`。间距、圆角、字号、内容边距一律取 `ui/theme/component_theme.gd`
> 的 token 常量（SPACE_* 8/16/24 体系、CORNER_*、FONT_* 标题 28–36 / 正文 16–18 /
> 辅助 12–14、BUTTON_MARGIN_* / CARD_MARGIN / CONTROL_MARGIN），颜色一律取
> `scripts/ui/ui_theme.gd` 色板常量；样式经 Theme Type Variation 下发，禁止自建
> StyleBox、禁止裸数字样式值、禁止容器内绝对定位、禁止横向滚动兜底溢出。页面骨架：
> PixelMargin(24) → PixelVBox(gap16) → 分组，行内 PixelHBox(gap16)。需要在
> 1024x640 / 1280x800 / 1920x1080 三档下不塌陷、无裁切。

## 10. 验证命令

```bash
# 契约（token、按钮六态几何、六容器、全部 Theme 类型、画廊布局页、多尺寸响应式）
/Applications/Godot.app/Contents/MacOS/Godot --headless --path . \
	--script res://tests/ui_components_contract.gd
# 期望输出：UI_COMPONENTS_CONTRACT_OK checks=N（N ≥ 1062）

# 运行态目检：编辑器 F6 或调试器启动画廊（ESC 退出）
# 场景 res://scenes/UIComponentGallery.tscn —— 第 7 页「布局」展示六个容器
```

验收要点：契约 0 失败；画廊七个页签齐全且原六页不回归；布局页六张卡（横排/竖排/
网格/边距/居中/滚动）几何正确（HBox 第二子 x=56、VBox 第二子 y=36、网格 2 列、
边距子项 (24,24)、居中按钮居中、滚动仅纵向）；标题 36 / 页签 16 / 卡片标题 28 /
按钮文字 16 在三档视口无裁切；运行日志无组件相关 error。
