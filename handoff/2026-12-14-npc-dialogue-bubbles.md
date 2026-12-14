# 自由漫步 NPC 对话气泡交接 · 2026-12-14

## 已落地功能

相关提交 `453ed4c8`。角色编辑、地图单位配置和 Godot 自由漫步已串通。操作入口与源码如下。

- 角色素材 →【对话】支持多个消息组、逐条指定发件人、调整顺序和设置多个条件。见 [ProfilePanels.tsx](../game-archive/src/features/assets/editor/ProfilePanels.tsx) 和 [DialogueTab.tsx](../game-archive/src/features/assets/editor/DialogueTab.tsx)。角色数据存于 `profile.dialogues`，与地图剧情 `dialogues` 分开。
- 地图编辑器 →【单位】选中角色后可查看各组条件和消息。默认【自动匹配】，指定组后单位保存 `dialogue_id`，切回自动时删除该字段。见 [UnitsPanel.tsx](../game-archive/src/features/maps/UnitsPanel.tsx) 和 [战场数据契约](../game-archive/shared/battlefield.mjs)。
- 自由漫步从 `chapter.user_assets` 读取角色对话。固定组有效时忽略条件，失效时回到自动匹配。自动模式从满足全部条件的组中随机选择，无条件组可参与。`level` 取最近一次成功出征的关卡 ID，`map` 取地图正文 `chapter.id`。详见 [调度与匹配](../game/scripts/scenes/town_bubbles.gd)。
- 组内按序发言。`senderId` 留空表示本人，其他值按角色素材 ID 查找。缺席或镜头外的发件人跳过该句。镜头外的发起者不占用播放时间，正在发言的角色出镜即结束本组，回到镜头后不续播旧句。可见性以角色头顶投影为准。见 [气泡控件](../game/scripts/scenes/town_bubble.gd)。

## 松溪行营数据

- 档案项目 `2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a`，地图记录 `39bc1e21-5e2b-48a1-b1db-ee66c86b96a7`，地图正文 ID `pinebrook_camp_56`。
- 已写入并回读 24 名 NPC 的基础对话，共 48 组独白、12 组双人对话，合计 72 句。写入时地图修订号保持 5。本次未发布新版本。

## 复现与验收记录

- 编辑器与预览联测使用临时档案。守卫和商人的消息在固定组、自动匹配两种模式下均按顺序显示并消失。
- 松溪行营镜头测试包含镜头内 13 名、镜头外 11 名 NPC。镜头外角色同时到期时未占用播放时间，镜头内角色正常发言，移出再移回后旧气泡未恢复。
- 酒馆老板 `npc_innkeeper` 首句及短句切换到长句时，旧宽度参与折行计算，面板保留过高的最小尺寸。修复后两行台词由 264×361 缩至 264×61 像素，单行高 41 像素。六次切换各观察五帧，尺寸稳定。用同一可见角色逐句测试全营地 72 句，从单字切换到每句，显示瞬间及后续帧尺寸异常为 0。
- Godot 4.7.1 headless 验证通过。[气泡契约](../game/tests/campaign_town_bubbles_contract.gd) 共 105 项断言，战役组 12 项契约通过。仓库根目录复跑命令如下。

```sh
python3 tools/run_contracts.py --no-warmup --test campaign_town_bubbles campaign_town_npc campaign_town_movement
```

## 验证边界

- 真实地图尺寸和镜头测试使用 headless 场景测量。临时探针退出时报告两个音频对象残留，退出码为 0。
- 早期运行 `npm --prefix game-archive run test:seam` 有两项失败。缺少 `game/data/battlefields/arena_1v1.json`，另有 [studio_campaign_probe.gd 第 52 行](../game/tests/studio_campaign_probe.gd#L52) 的 `loaded` 类型推断错误。上述临时档案联测独立于这两项测试。

## 相关技能（Suggested skills）

- `game-archive-cli` 覆盖档案项目、素材和地图读写及修订校验。
- `godot-debug` 覆盖契约测试、运行态断言和画面验证。
