# 战棋（SRPG）全流程 UI 交互原型与美术资源交接（2026-12-02）

## 当前状态与下一步

用户明确要求将交接文档保存到当前工程目录下（优先于 `handoff` 技能默认的系统临时目录），按本仓库惯例存放于 `handoff/2026-12-02-srpg-ui-prototype.md`。

本轮已完成《艾尔迦德战纪》战棋全流程 HTML 交互原型（共 8 个核心界面）的设计、多轮视觉迭代、补充图标与敌我角色立绘生成、实体美术资源复制及本地 Git 提交（commit `e7141b3`）。本地临时预览服务（`8791` 端口）已关闭，当前无挂起后台进程或未完成的开发承诺。

下一会话可能的方向（以用户实际指令为准）：
1. **继续深化 Web 原型**：补充特定弹窗、手柄/触屏径向菜单、地图格子细节或更多角色/兵种立绘。
2. **向 Godot 主工程移植落地**：将 `srpg-ui-prototype/` 已验证定型的布局、九宫格切片参数、十色滤镜映射、底部对称战斗预测栏与星盘技能树迁移至仓库内 Godot `ui/`、`scenes/` 与 `scripts/battle/battle_ui.gd`。

---

## 事实来源与入口

请直接阅读对应源码与规范文档，不要凭记忆重写结构：

- **HTML 原型**：[srpg-ui-prototype/](../srpg-ui-prototype/)。HTTP 预览时从仓库根提供静态文件，再访问 `/srpg-ui-prototype/`。
  - 页面骨架与内联十色 `<feColorMatrix>` 滤镜：[index.html](../srpg-ui-prototype/index.html)
  - 十色变量、九宫格边框、按钮切图与通用组件样式：[theme.css](../srpg-ui-prototype/css/theme.css)
  - 八大界面布局（含全幅战场底部对称预测栏、无框贴边对话、极坐标星盘技能树）与过渡动画：[screens.css](../srpg-ui-prototype/css/screens.css)
  - 角色/职业转职树/武器防具/技能卷轴/地图/星盘拓扑与 137 张素材分类索引：[data.js](../srpg-ui-prototype/js/data.js)
  - 敌我立绘与头像渲染及朝向翻转映射：[portraits.js](../srpg-ui-prototype/js/portraits.js)
  - 全流程状态机与键鼠快捷键逻辑：[app.js](../srpg-ui-prototype/js/app.js)
- **已入库实体美术资源**：
  - UI 控件与图标（137 张纯白透明通道 PNG）：[assets/ui/](../game/srpg-ui-prototype/assets/ui/)
  - 敌我角色透明半身立绘与圆形头像（9 角色 × 2 = 18 张 PNG）：[assets/portraits/](../game/srpg-ui-prototype/assets/portraits/)
- **上游美术源与生图画布**：
  - 原始 UI 素材库：`/Users/Zhuanz/Documents/game-asset-canvas/configs/workspaces/ws-mwqjsy3d-6x4g/素材库/UI`
  - LibTV 补充素材画布：`https://www.liblib.tv/canvas?projectId=1549042359f3453995a06a80f45623ee`（含节点：`UI风格参考`、`战棋补充图标3x3`、`战棋角色半身立绘6人组`、`战棋敌军半身立绘3人组`）
- **仓库内设计规范与既有 Godot UI 基线**：
  - [story/00_design_pillars.md](../story/00_design_pillars.md)、[story/10_ui_ux.md](../story/10_ui_ux.md)、[ui/README.md](../game/ui/README.md)
- **Git 提交基线**：`e7141b3`（`feat: 添加战棋(SRPG)全流程UI交互原型与美术资源`，新增 161 个文件，尚未 `git push`）。

---

## 已确认的设计契约、视觉修订与踩坑记录

### 1. 纯白透明 UI 素材着色与九宫格切片参数
- `assets/ui/` 下全部 137 张 PNG 均为纯白（`#FFFFFF`）前景 + Alpha 透明背景。
- Web 端通过 `color-interpolation-filters="sRGB"` 的 SVG `<feColorMatrix>` 对独立装饰层 `.ui-frame-layer` 着色，严格锁定十色规范（`#2B2B3A`、`#1A1A24`、`#C9A227`、`#408CFF`、`#B22222`、`#BF59FF`、`#3CB371`、`#E07B2A`、`#E8D9B0`、`#F2EDE0`），不污染面板内正文颜色；移植 Godot 时可直接映射为 `NinePatchRect` / `StyleBoxTexture` + `self_modulate`。
- 实测九宫格切片参数：
  - `frame_01.png`：`slice 115`；`frame_02.png`：`slice 90`；`frame_04/07/08.png`：`slice 85`；`frame_05.png`：`slice 88`。
  - 左侧开口刀锋指令条 `button_02.png`：非对称切片 `24 95 24 20`（左端平齐贴边、右端保留矛尖）。
  - 对称菱尖主按钮 `button_09.png`：切片 `24 85 24 85`；牌匾次按钮 `button_13/18/20.png`：切片 `24 52~55`。
  - 四角雕花 `corner_01..08.png`：**原图统一为左下角 `└` 朝向**，拼合四角时须分别做 `scaleY(-1)`（左上）、`scale(-1,-1)`（右上）、`scaleX(-1)`（右下）。

### 2. 用户明确指定的视觉与交互约束（后续迭代勿回退）
- **`.cta-plaque-btn` 无四边黄色阴影**：严禁给 `.plaque-skin` 加黄色 `drop-shadow`，且按钮底色必须通过六边形 `clip-path` 内切在 `button_09` 边框内部，避免尖角外侧露出矩形黄底。
- **复选框与系统状态全部使用图标素材**：出击名册勾选、设置开关、章节锁、弹窗关闭与武器克制条统一使用 LibTV 补充生成的同风格纯白图标（`checkbox_checked.png`、`checkbox_unchecked.png`、`icon_check.png`、`icon_close.png`、`icon_lock.png`、`icon_settings.png`、`icon_lance.png`、`icon_axe.png`、`icon_bow.png`），不使用原生 HTML 方框或纯文本字符 `✓`/`✕`。
- **战场 HUD 采用无右侧栏 + 底部对称双立绘预测栏**（对标《Fire Emblem: Fortune's Weave》）：
  - **取消右侧边栏**，释放全幅等距棋盘视野；右上角放置 `8×7` 实时战术小地图与回合操作按钮；左上角放置刀锋指令菜单。
  - **顶栏顺位头像放大**：高度 `82px`，角色圆环头像 `54px`（当前行动角色 `64px`）并在环底附带实时血条。
  - **底部全宽对称交锋预测栏**（`.fe-bottom-hud`）：左右底角分立我方（`先攻`）与敌方（`后攻`）大型透明半身立绘（肩后衬慢速旋转魔法阵）及底角 `地面` 地形加成铭牌；内侧双翼展示姓名、职业等级、可点击切换战技槽与武器条；中央顶部设 `Ⓐ 攻击交锋` 按钮，中段对称展示 `必杀 / 命中 / ◆HP◆` 与红橙伤害交换线，底部居中显示大号斜体战后剩余血量，两侧展开带刻度的蓝/红对称血槽与扣血闪烁段。
- **剧情对话立绘无边框且紧贴对话框**：发言角色不套卡牌框与底色块，使用 `415px` 透明半身立绘直接下沉贴合 `.vn-dialog-box` 上沿；根据原图朝向（除 `elwin` 原图朝右外，其余 8 名敌我角色原图均朝左）由 `SRPGPortraits.shouldFlipForSide()` 自动水平翻转，保证左右角色自然对视。
- **同心圆弧星盘技能树面板**（`#screen-skilltree`，对标《Star Wars Jedi: Fallen Order》）：以底部中心 `(640, 625)` 为极坐标原点展开多重半圆轨道与三大放射分支（源脉秘法 / 兵刃武技 / 守御生存 + 卢恩符文）；同轨节点用 SVG 圆弧 `A` 指令绘制流光弧线，跨轨用直线连接；区分已点亮（纯白发光实心圆 + 深色图标）、可解锁（冰蓝双环）、未解锁（暗灰双环）三态，左上无框悬浮详情支持点击或按 `Y` 消耗技能点实时点亮并解锁相邻节点。
- **过渡动画与注释规范**：界面切换、页签底线延展、列表选中、复选框盖章回弹、刀锋菜单级联与立绘切入均保持平滑过渡动效；**源码禁止堆砌横幅分隔注释与冗余解释性注释**。

### 3. 已知环境踩坑
- **浏览器拦截规则兼容**：部分 Chromium 内置过滤规则会拦截 URL 含 `tooltip_` 或 `icon_settings` 的图片请求导致裂图，`app.js` 与 `index.html` 已对 `tooltip_bracket_01/02.png` 与 `icon_settings.png` 做内联 Base64 Data URI 兜底，Web 端实测零裂图。
- **敌军立绘裁切比例**：`战棋敌军半身立绘3人组` 原始生成图为全身/七分身构图，切分入 `assets/portraits/enemy_*_bust.png` 时已按上部 `60%~64%` 裁切为半身像，使其头身比与我方 6 人半身像在底部对称预测栏中严格一致；后续若重切敌军图需保持半身裁切。

---

## Git 与仓库操作约束

- 编写本交接文档前核实：`srpg-ui-prototype/` 已在 `e7141b3` 完整提交。
- 仓库工作区仍存留用户先前的其它未提交项（`config/startup.cfg` 修改，以及 `assets/buildings/`、`meowa_tiles/` 下的未跟踪 `.import` 文件）。后续操作严禁使用 `git add .`、`git checkout -- .` 或 `git reset --hard`，仅按明确路径暂存本次相关文件。
- 若后续向 Godot 工程写入 GDScript 代码，必须遵守根目录 [AGENTS.md](../AGENTS.md) 与 [CLAUDE.md](../CLAUDE.md) 规范（Tab 缩进、模块化、不向 `main.gd` 堆砌业务分支、UI 走主题与组件）。

---

## Suggested skills（建议技能）

下一会话接手时，按任务性质优先加载以下技能：

- **`libtv-cli`**：需要继续生成或修改同风格哥特纯白 UI 图标、角色赛璐璐半身立绘或地图背景素材时调用。
- **`ego-browser`**：需要启动本地 HTTP 服务对 HTML 原型做交互测试与逐屏截图视觉验收时调用。
- **`godot-debug`**（仓库内 `.dsh/skills/godot-debug/SKILL.md`）：若下一阶段将此 HTML 原型移植到 Godot 场景与 `battle_ui.gd` 并运行契约/画面验证时必读。
- **`handoff`**：完成下一阶段迭代后更新交接记录时调用。
