# 验收与排错

按改动选用以下命令。根目录运行 Godot 契约，优先加函数驱动断言。检查退出码、通过标记和脚本错误，历史 SkillTest 打印汇总无法证明通过。

```bash
# 技能表、图标、列表和事件
python3 "tools/run_contracts.py" --test skill_icons skill_list attack_event
# 群体范围、AI 和战斗流程
python3 "tools/run_contracts.py" --test battle_ai_difficulty immersive_battle_integration
# 图集加载、播放器和真实内置资源
python3 "tools/run_contracts.py" --test immersive_stage_fx immersive_stage_fx_real
```

网页或发布数据有改动时，从仓库根在子 shell 执行相应检查。

```bash
(
  cd "game-archive" || exit 1
  node --test "shared/pixel_effect.test.mjs" "shared/skill_area.test.mjs" "src/features/assets/descriptor.test.mjs" "server/project-content.test.mjs" || exit 1
  "./node_modules/.bin/tsc" --noEmit
)
```

改动素材保存或导入接口时另跑 `node --test "game-archive/server/assets.test.mjs"`。新增技能时补专属断言，现有用例可能只覆盖示例技能。确定性测试固定命中条件或断言不变量。

## 验收顺序

1. **数据与装配**　从目标战役创建真实职业单位。核对技能 ID、图标、描述、武器、MP 与合法目标。缺 MP、冷却中、无可用武器时不可提交。治疗测试用已损血和满血单位各一名。
2. **预览和选格**　测试「攻击 → 技能 → 武器 → 目标 → 确认」。群体技能用空中心、边界、超射程、无目标、友军与多个敌人。鼠标和键盘移动时蓝框标中心范围，橙色标实际覆盖。取消清理覆盖，不扣费。方向型技能测试横向、纵向和斜向等距。核对 AI 选中的中心及其真实目标集合。
3. **结算**　确认后只消耗一次 MP、冷却和对应耐久。逐目标核对命中、未命中、死亡、治疗上限、状态回合与总数。使用 `game/tests/immersive_battle_integration_contract.gd` 中的选格和事件监听方式，断言图集数量、帧号、飘字对象和清理。确认第一次对应事件前无提前飘字。
4. **演出**　沉浸开关分别测试。普通技能检查适用的舞台和地图播放路径。选格群体技能两种模式均在地图选定格播放一次，多个目标共用音轨和事件帧。检查地图缩放及相机移动时锚点、乘色、粒子、尾音。下一角色攻击前图集和残余粒子应消失。缺库或未绑定特效时检查原有演出能继续且不阻塞战斗。
5. **实机与发布**　只有代码断言未覆盖的声音、视觉和交互才进入实机验证。先读 `.dsh/skills/godot-debug/SKILL.md`，按根目录约束使用已授权的 Godot MCP，从函数驱动开始。确认加载最新代码与目标战役，默认单挑场景可能没有相应职业。已发布时重载发布版本复核，未发布则说明验证所用本地数据。

## 常见定位

| 异常 | 优先检查 |
| --- | --- |
| 技能列表有，单位没有 | 职业显式列表覆盖推荐表、旧单位、战役整表快照、技能 ID 拼写 |
| 技能灰显 | `can_use`、背包耐久、武器类型、满血过滤、合法中心 |
| 网页能播，实战无特效 | 未保存临时预览、错误档案、实战表缺 effectId、旧快照、图集校验失败 |
| 飘字过早或冲击偏移 | damage 与 heal 类型、0/1 起始帧差异、帧率、前导静音、未匹配事件的回退路径 |
| 群体技能多播或提前切人 | 玩家与 AI 是否都传递 area_center、演出是否含 area_world、是否走 play_area、播放完成信号及残余粒子等待 |
