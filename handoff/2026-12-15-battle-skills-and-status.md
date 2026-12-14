# 战棋技能、命中时序与持续状态交接

2026-12-15 · 分支 `main` · 工作区基线 `0083c8fc` · 项目 `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a`

## 接手先看

用户最新范围是「特效先不用做」，本轮停在记录交接。叠层、抗性和免疫已实现，后续方向尚未选定。不要自动制作新特效、生成音频或批量修改正式技能平衡。

当前成果包含未提交和未跟踪文件，单独检出基线无法复现。工作区同时有大量剧情、素材等其他改动。先按路径检查 `git status --short`，注意 `git diff` 不显示未跟踪的 [共用技能规则](../game-archive/shared/battle_skill.mjs)、[战斗字段编辑器](../game-archive/src/features/assets/editor/BattleSkillFields.tsx) 和项目技能目录。避免全量暂存或还原。

[上次交接](2026-12-14-pixelfx-immersive-preview.md) 记录的是独立预览阶段。此后已接入真实战斗。完整操作流程见 [battle-skill-fx](../.agents/skills/battle-skill-fx/SKILL.md)，字段、目标和回合规则见 [技能与物品规则](../rules/skill-item-system.md)。

## 当前可用入口与关键约束

| 范围 | 接手位置与注意事项 |
| --- | --- |
| 声明式技能 | [素材库](../game-archive/game_data/assets/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/library.json) 中已有职业实战技能和图标。通过 [技能编辑器](../game-archive/src/features/assets/editor/SkillAssetEditor.tsx) 配置职业、头像、战斗字段和范围。新技能无需在 Godot 内置表预注册。排查配置未生效时先查 [战役发布](../game-archive/server/project-content.mjs) 的显式快照，再查 [Godot 技能加载](../game/scripts/core/skills.gd)。旧库回退仍保留。 |
| 音频与命中 | [特效编辑器](../game-archive/src/features/assets/editor/EffectAssetEditor.tsx) 和 [波形时间轴](../game-archive/src/features/assets/editor/EffectWaveform.tsx) 支持音频上传、拖动音效起点与事件标记。技能可覆盖颜色和粒子密度。多段飘字只拆分显示，不能重复扣血、吸血或挂状态。 |
| 战棋与沉浸 | [战斗场景](../game/scripts/scenes/battle.gd) 的 `_resolve_skill` 负责分流。关闭沉浸仍播放地图特效，群体选格以中心格共享一次动画。检查 [战棋动画](../game/scripts/battle/action_anim.gd)、[独立舞台](../game/scripts/battle/immersive_stage.gd) 和 [共用播放器](../game/scripts/battle/pixel_fx_player.gd)。保留先结算、按事件飘字、等图集与尾粒子结束再退场的顺序。战棋角色刷新须尊重 `hold_death_visual`，跳过演出仍需清场。 |
| 持续状态 | [技能结算](../game/scripts/systems/skill_system.gd)、[状态系统](../game/scripts/systems/buff_system.gd)、[回合调度](../game/scripts/systems/turn_manager.gd) 和 [头顶标记](../game/scripts/iso/unit_status_badges.gd)。灼烧、中毒、再生可叠层，默认只刷新。冻结、眩晕和沉默不叠层。持续伤害致死时同步检查地图占位、胜负及无头模拟。 |
| 单位防护 | 在 [地图单位面板](../game-archive/src/features/maps/UnitsPanel.tsx) 配置七类技能抗性和五类负面状态免疫。[战场加载](../game/scripts/core/battlefield_loader.gd) 与 [战役部署](../game/scripts/campaign/campaign_roster.gd) 负责传递。满抗仍算命中，状态免疫独立判断。我方固定出场位的防护只在本关生效。 |

## 验收与待确认

本次会话分批通过 Godot 契约。最后一轮状态改动覆盖 `attack_event`、`status_icons`、`battlefields`、`battle_ai_difficulty`、`campaign`、`immersive_battle_integration`。此前退场时序还通过 `immersive_stage` 与 `immersive_stage_fx_real`。前端类型检查通过，最近一组 Node 测试 204 项通过。项目技能格式校验通过。

从仓库根按改动选取相关测试。状态与地图改动可用以下命令复验。

```sh
python3 "tools/run_contracts.py" --test attack_event status_icons battlefields battle_ai_difficulty campaign immersive_battle_integration --no-warmup --timeout 85
(
  cd "game-archive" && "./node_modules/.bin/tsc" --noEmit &&
  node --test "shared/battle_skill.test.mjs" "shared/battlefield.test.mjs" "src/features/maps/regionOps.test.mjs" "server/levels.test.mjs" "server/project-content.test.mjs" "server/assets.test.mjs" "src/features/assets/descriptor.test.mjs"
)
```

尚未人工检查编辑器和游戏画面。部分 headless 日志出现调试端口 9081 监听失败及退出时资源未释放，相关契约退出码为 0。建议用临时测试数据确认以下两项。

1. 在技能编辑器设置灼烧每回合 4 点、上限 3 层。给目标设置 50% 火抗，确认直接伤害减半，连续命中后持续伤害依次为 4、8、12。再勾选灼烧免疫，用新战斗确认不挂状态。检查头顶层数与回合数字是否遮挡。
2. 分别开关沉浸式战斗，用致死技能检查目标在末帧仍可见，尾粒子结束后再退场。再检查群体选格、跳过和下一角色出手。

## 后续候选

用户尚未指定下一项。若继续纯战斗优化，优先检查 [敌方 AI](../game/scripts/systems/enemy_ai.gd) 对免疫、已有层数和刷新收益的评分。直接伤害已共用抗性公式。其他候选包括状态联动、被动技能、角色详情展示防护及状态来源。

## 建议调用的技能（suggested skills）

- [battle-skill-fx](../.agents/skills/battle-skill-fx/SKILL.md) 用于技能声明、职业绑定、状态与战斗回归。
- [godot-debug](../.dsh/skills/godot-debug/SKILL.md) 在确需游戏运行态或画面检查时先读，按 [AGENTS.md](../AGENTS.md) 使用编辑器桥接。纯逻辑和契约测试按项目命令执行。
