# 冒险存档与关卡闭环

默认玩家入口为 `res://scenes/Campaign.tscn`。选择或新建独立冒险档后进入营地（Hub），查看金币、公共物品、固定队伍和关卡进度；通过世界地图的纵向关卡列表进入现有战场。

## 首版规则

- 每份存档是独立冒险，支持新建、加载、重命名、确认删除。列表显示金币、通关数、保存时间；选中最近冒险，但不自动加载。
- 新档金币为 0，以第一关现有我方角色和装备组成固定跨关队伍。角色等级、经验和成长属性保留。
- 初始随身物品汇入公共库存。出征按角色默认携带方案与固定队伍顺序分配，库存不足时不生成额外物品。
- 第一关默认解锁，其后线性解锁；已通关的关卡可重复挑战，全通后仍可继续游戏。
- 首次通关奖励 200 金币和 1 份现有恢复物品；再次通关奖励 50 金币。具体奖励由关卡配置管理，在地图展示。
- 关卡奖励可另配掉落表 `loot_table`（`{id,count,weight}` 条目）与 `loot_rolls`（缺省 1，无表为 0）：胜利时用独立随机流掷骰（不触碰战斗全局随机流，战斗复放不受影响），掷出与固定奖励分开入账。无掉落表的关卡行为与旧版完全一致。
- 敌方单位可配击杀掉落表 `drop_table`（`{id,count,weight}` 条目，仅敌方、表非空、id 须为已知物品且不重复）。普攻、反击、技能、道具四类致死入口都在共享结算器内对**新死亡**敌人各掷一次（重复致死不重掷），结果合并进 `chapter.pending_loot`（同 id 合并计数）。掷骰使用调用方注入的独立 `RandomNumberGenerator`，种子由「战场 id + 出征令牌」派生（automation 入口由场景 seed 派生），不消耗战斗全局随机流；无表敌人零随机消费。无表战场与旧版行为完全一致。
- 胜利结算将 `chapter.pending_loot` 与关卡掉落表掷出合并入账（同 id 合并、每件满 uses、名称取物品表）；失败或放弃清空本次 `pending_loot`，库存恢复出征前精确值。
- 胜利提交本次战斗实际获得的经验、等级、物品消耗、奖励和进度；结算收据以 `loot` 字段单独回报掉落（与 `items` 固定奖励、`level_ups` 升级差分并列，同 id 掉落合并计数）。返回营地全员复活、恢复 HP/MP，清除战斗临时状态。
- 失败或主动放弃恢复出征前数据，不奖励、不扣除物品、不保留本次经验。
- 创建、出征前、战斗行动边界及胜利后自动保存，营地提供立即保存。战斗中退出程序后，存档选择提示提供「继续战斗」「重新战斗」「返回选图」三个选项。继续恢复最近一次完整行动边界的战场/回合状态，重新战斗回滚至出征前状态并重进该关，返回选图按放弃战斗恢复出征前数据并解除挂起状态。旧有仅含 attempt 标记的存档没有战斗快照，会提示无法继续，提供重新战斗和返回选图。
- 每次出征有独立令牌，结算只提交一次。保存失败保留当前状态并允许重试，避免重复发奖；掉落掷骰结果在重试间缓存复用，同一令牌重试不重掷。
- 商店货架由 `data/shop.json` 管理（`{id,price,limit_per_clear}`，`limit_per_clear` 0 为不限购）。`CampaignSession.list_shop()` 返回货架与限购余量，`buy_item(id,count)` 原子购买：金币不足、售罄超限、未知物品、出征挂起或落盘失败时明确报错且内存与磁盘完整无副作用，落盘成功才扣费入账。买入每件满 uses 直接入公共库存；若物品未被任何携带方案覆盖，自动给队长行补 1 条 `{id, count:1}` 模板（已覆盖不重复追加），下次出征即可带上。
- 限购以通关数（`completed_levels.size()`）为唯一周期：新关首次通关推进周期、额度重置；重复通关或重新加载不刷新。每档限购记录 `shop_purchases`（`{clear_index, counts}`）随存档持久化。

## 模块边界

`CampaignSession` 管理当前冒险与跨场景服务；`scripts/campaign/` 中的模型、存储和配置模块管理纯数据与磁盘持久化。存档使用独立目录，带整数版本与备份；加载校验通过后才应用。

`campaign_battle_bridge.gd` 负责准备出征、注入 `SceneArgs.battle_args` 和打开战场，也负责从 campaign 存档的战斗快照恢复。`battle.gd` 复用现有战斗内核与 `BattleSaveCodec`；campaign 战斗在完整行动边界写回当前冒险档，不设置旧 `save_identity`，不会污染逐战场续玩记录。

旧入口 `res://scenes/Game.tscn` 保留，供逐战场 demo、生态世界和编辑器等开发用途。旧战场记录不导入冒险档。

## 首版范围

营地只查看四类数据及详情，不含招募、配装或编队。商店的数据与会话层（`data/shop.json` + `CampaignSession.list_shop/buy_item`）已就绪，营地商店界面由后续任务接入。世界地图先使用关卡列表，不新增地图地形、剧情或战斗内容。

## 使用与存档位置

启动项目后点击「新建冒险」，输入名称即可进入营地；以后在存档列表选择「加载」。营地的角色与物品行可打开详情，「世界地图」列出六个现有战场；点击可用关卡的「挑战」，确认奖励后出征。返回营地时显示本次结算。

冒险文件位于 `user://campaign_saves/`，与原 `user://battle_saves/` 隔离。每档保存版本、稳定 ID、队伍、公共库存、金币、已通关关卡与限购记录；`.bak` 用于损坏恢复。列表会提示不可加载的档案或备份恢复情况。最近使用索引独立记录，加载旧档也会更新最近选择。

## 验证入口

- `tests/campaign_contract.gd`：纯数据与持久化契约（28 组，含掉落表校验、胜利掉落 seed 复现/幂等/落盘重试、商店原子购买/限购周期/模板补齐），使用独立临时存档目录。
- `tests/battle_drop_contract.gd`：击杀掉落契约（9 组：plains 示范数据形状、loader 严格校验、resolver seed 复现/重复致死不重掷/同 id 合并/独立 RNG 探针对拍、四类致死入口、automation 入口、campaign 胜利入账对拍与落盘重载）。
- `tests/shop_catalog_contract.gd`：商店货架数据契约（真实货架 + 非法拒绝）。
- `tests/campaign_ui_contract.gd`：存档、营地、关卡、详情/确认弹层、焦点与三档分辨率交互契约；逐层断言页面尺寸和滚动区，并验证首末关卡可见。
- `res://tests/campaign_battle_integration_contract.tscn`：经 MCP `dbg_launch` 运行，断言根节点 `/root/CampaignBattleIntegration` 的 `finished=true`、`passed=true`。覆盖真实战斗结算、旧战场存档隔离、重复回调、失败回退，以及 Campaign → Battle → Campaign 的实际切换；测试存档与玩家档隔离。

真实场景探针已通过 30 项检查，运行日志 error/warning 为空；结算处断点确认本次令牌有效、`result=win`、旧 `save_identity` 为空。探针作为 `tests/contract_manifest.json` 的 probe 登记，不能用 `--script` 当普通 `SceneTree` 契约启动。

数据契约 28 组全部通过（`CAMPAIGN_CONTRACT_OK`，2026-11-18 含胜利掉落与商店购买/限购），货架契约通过（`SHOP_CATALOG_CONTRACT_OK`），界面契约全部通过（`campaign_ui_contract: ALL PASS`，含三档分辨率、逐层满屏布局、六关首末卡可见及链式弹窗），均 exit 0，无脚本错误；界面测试隔离自动按钮音效后退出无资源残留。三项已登记为 `campaign` 分组，可分别运行：

```sh
python3 tools/run_contracts.py --test campaign --no-warmup
python3 tools/run_contracts.py --test campaign_ui --no-warmup
python3 tools/run_contracts.py --test shop_catalog --no-warmup
python3 tools/run_contracts.py --test battle_drop --no-warmup
```

相关旧契约 `battle_save`、`battle_result_presentation`、`ui` 回归通过。最终默认入口另经 MCP 检查存档选择屏可见、三屏节点完整且 error/warning 为空。
