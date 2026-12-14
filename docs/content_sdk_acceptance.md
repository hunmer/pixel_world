# 内容 SDK 接入与验收

[实施计划](plans/godot_content_sdk.md) · [架构速查](archive_flow.md) · [独立游戏示例](../examples/content_sdk_demo/README.md)

## 2026-12-14 验收记录

在 macOS 27.2.1 arm64、Godot 4.7.1、Node 25.8.1 上验证，工作区基于 `e305f797`。所有发布均使用隔离测试项目。

| 范围 | 实测结果 |
| --- | --- |
| 发布和 CLI | live、战役发布、通用路由 26 项通过，通用发布 CLI 8 项通过。入口位于按需组时，发布端和客户端均拒绝。 |
| 跨来源 | [两关夹具哈希和退出码](evidence/content_sdk/baseline_report.json)。本地版本、HTTP、ZIP、live 两阶段分别通过 52 和 47 项，子进程均退出 0。第二阶段改动草稿后验证已发布内容隔离及中断续战。 |
| 真实渲染 | 1640 × 800，关卡 `l1`，进程 18287，提示用时 0.7 秒，焦点在应用按钮。自动化检查 17 项通过。见[更新前](evidence/content_sdk/baseline.png)、[提示](evidence/content_sdk/st_defer.png)、[稍后角标](evidence/content_sdk/st_badge.png)、[应用后](evidence/content_sdk/st_verify.png)、[进程与清单哈希](evidence/content_sdk/capture.json)。此场景更换地形和敌方职业，独立示例另测同路径换图。 |
| 示例与增量 | 导出 ZIP 36 项，未含业务素材。首次 10 个 blob，第二地图首次 1 个、再入 0 个，同路径换图 1 个、重复同步 0 个。关服重启和回退通过。 |
| 最终回归 | [18 项 Godot 契约](evidence/content_sdk/contracts.tsv)全部通过，另有 7 项 Python 运行器测试通过。六关重启驱动完成 80 项检查。 |
| 热更重建（P3） | [四阶段重建报告](evidence/content_sdk/hot_reload_driver_report.json)共 420 项检查，含 Godot 探针 388 项。43 代草稿，进程正常退出。 |

`node tools/sdk_battle_hot_reload_driver.mjs --keep` 直接改写临时目录中的 live 清单。首次应用检查地形、敌位和同 ID 素材解码后的橙色像素。删除候选图片后，旧局仍可存档，恢复字节后重试成功。随后连续保存 20 次，合并为一次应用。最后逐次换场 20 次，检查每一代只有一个战场处理输入、一个监听器和一条更新连接。开场演出结束后再等待 0.5 秒采样，核对播放器和孤儿节点数量。最后一次胜利结算后，旧令牌无法再写档。详见[探针日志](evidence/content_sdk/hot_reload_probe_output.log)。

渲染复验使用 Godot MCP，工程根指定为 `game/`，通过 `dbg_launch` 启动 `res://tests/live_visual_capture.tscn`。该场景自动推进开场、稍后、角标重开和确认，截图写入 `user://live_evidence/<进程号>/`。手动检查可启动 `res://tests/live_visual_probe.tscn`。调试启动会改变项目记录的最近场景，验收后恢复原值。

使用 Godot 4.7.1 官方签名 macOS release 模板和独立导出 PCK 运行生产监听器和本地来源，得到 `RELEASE_GATE_OK`。强制开启偏好后，默认环境和强制测试开关两种情况均未启动监听，无后台任务，无通知。目录探测不提供 live，显式读取 live 清单返回 `live_disabled`。未打包完整 Windows 游戏。

`studio_live_restart` 改用临时六关和角色图集，通过真实服务播种和发布，校验四次保存、推荐切换、旧进程延迟加载、新进程读取、未发布内容隔离和 live 索引目录。未恢复已退役的内置战役。

仍有退出诊断。基准和换场探针退出时提示 2 个 ObjectDB 实例残留，部分契约提示 1–2 个资源仍被引用，角色视觉测试还出现节点未入树的 Transform3D 诊断。连续 20 次换场空闲采样的播放器均为 55 个，孤儿节点均为 1 个，仅能说明取样期间未见增长。坏 JSON、坏图和拒写测试会主动触发错误日志。

## 兼容范围

| 来源 | 消费端 | 更新与回退 |
| --- | --- | --- |
| 本地战役 live | 编辑器调试启动的战棋 | 工作室默认关闭监听。开启后按当前关卡 ID 比较，确认会从出征前状态重开。战役规则或关卡顺序有变化时需重新进入档案。 |
| 战役 v1 数字版、本机指定版本、HTTP、ZIP | 保留 Studio 接口和安装登记 | 不监听草稿。回退时在工作室选择旧版，单独确认存档兼容性。 |
| 通用内容 v2 | 独立插件，客户端能力 `content.v1` | 通过签名清单同步启动组，其他组按需下载。`rollback()` 切回本机上一可用版。旧战役目录不展示通用项目。 |

## 通用清单示例

下例以两个字节的 UTF-8 文件 `items.json`（内容为 `{}`，无换行）演示最小载荷。实际服务返回 `payload` 和 `signature` 两个 Base64 字段。客户端使用预装的发布公钥和 RSA-SHA256 验证原始载荷字节，再解析 JSON。重新排版会改变签名字节。

```json
{
  "schemaVersion": 2,
  "kind": "content",
  "serverId": "b57cc866-f8c7-4cd4-a7b5-f5dfe180dbc0",
  "gameId": "tide-pool",
  "projectId": "126c358f-721f-4525-9e3c-53cc6b326916",
  "version": "1",
  "minSdkVersion": "1.0.0",
  "entry": "items.json",
  "capabilities": ["content.v1"],
  "files": [{
    "path": "items.json",
    "sha256": "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
    "size": 2,
    "mediaType": "application/json",
    "group": "startup"
  }]
}
```

实际接入时将入口放在 `startup` 组中。正式服务使用 HTTPS，客户端固定来源、项目身份和公钥。示例脚本只在同一进程创建的临时回环服务中获取测试公钥。发布端备份签名私钥，禁止将其打进工程、导出包或验收日志。

## 复验顺序

从仓库根目录执行。基准与重启测试使用临时服务，换场测试直接改写隔离目录。需 Node.js、Python 3 和 Godot 4.7。采用默认串行执行，避免共享游戏设置及测试目录的冲突。

```sh
node --test game-archive/server/{live-sync,releases,content_routes}.test.mjs
node --test game-archive/cli/content-publish.test.mjs
python3 tools/test_run_contracts.py RunContractTests
python3 tools/run_contracts.py --test studio_live_restart studio_content_baseline studio_live_diff studio_live_watcher studio_legacy_gate battle_live_session battle_hot_reload_ui battle_hot_reload
python3 tools/run_contracts.py --test studio_local_sync studio_install studio_http studio_zip studio_projects_startup studio_unit_visual campaign_battle_integration campaign_save_recovery
python3 tools/run_contracts.py --test content_sdk content_sdk_demo
python3 tools/test_content_release_gate.py --template /path/to/godot_macos_release.universal
```

要追溯文件哈希，运行 `node tools/sdk_content_baseline_driver.mjs --keep`，查看 `BASELINE_JSON` 和两阶段日志。每次生成的服务器和项目 UUID 不同，应在同一次运行内比较不同来源。独立工程的 `node tools/test_content_sdk_demo.mjs` 先检查导出 ZIP，再实测启动、按需进入、更新、关服重启和离线回退。文件请求计数只包含 blob。

## 故障处置

- 本地读取异常时，启动前将 `STUDIO_SYNC_LEGACY_PROJECTS` 设为需要回退的项目 UUID，多项以逗号分隔。清除此变量后重新启动即可恢复默认读取路径。两条路径均校验哈希。
- 监听异常时在工作室关闭战场热更新。仍在旧局时可正常退出续战，重新选档后再加载最新内容。
- 若发现旧回调覆盖新场景、正式包监听草稿、串项目或损坏版本被激活，停止发布并保留日志和目录快照。保留当前版与上一版，排查期间避免清理缓存。
- 远程异常时先将推荐版切到已验证的兼容版本。本机可执行 `rollback()`，确认返回 `ok` 后重新读取资源。游戏独立判断玩家存档是否兼容，避免旧版自动覆盖新版进度。
