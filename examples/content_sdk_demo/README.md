# Tide Pool 独立接入示例

在仓库根目录运行 `node tools/test_content_sdk_demo.mjs --serve`。需要 Node.js 22.2+ 和 Godot 4.7。终端打印临时工程路径后，用 Godot 打开其中的 `project.godot`，按 F5。服务只监听本机随机端口。按 Ctrl+C 停止服务，再次打开同一临时工程即可测试离线启动。

脚本将本目录与 `game/addons/game_content_sdk/` 复制到临时目录，生成连接配置和公钥。服务端素材、发布密钥、数据库和客户端缓存都在工程之外。每次运行会换一套项目身份和缓存。仓库里的本目录仅保存示例源码，直接在此目录按 F5 会缺少插件和连接配置。

海岸画面使用启动组中的背景、潜水员、铃声和物品表。点击 **Explore the lagoon** 才会请求潟湖背景。下载失败时，海岸仍可用。首次连接失败可点击 **Retry**，之后点击 **Check for updates** 检查新版本。

## 自动验收

在仓库根运行 `node tools/test_content_sdk_demo.mjs`。还需要 Python 3 检查导出 ZIP。非默认 Godot 路径可通过环境变量 `GODOT` 指定。测试会先导出资源包，检查连接配置、插件及素材边界，再启动两次无界面进程。第一轮模拟断网和恢复、按需组失败和重试、同路径换图与重复同步。第二轮在服务关闭后检查缓存画面，并回退到旧图。脚本只统计 blob 请求，启动组首次、换图后和重复同步的预期计数分别为 10、1、0。

## 接入自己的项目

复制 `game/addons/game_content_sdk/` 到新工程的 `addons/` 下。参考 `main.gd` 在节点进入场景树后调用 `configure()`，等待 `sync()` 返回，再按逻辑路径读取资源。进入新地图前等待 `ensure_group()`。这几个方法的结果字典都需检查 `ok`。资源未就绪时保留当前画面。可用 `rollback()` 恢复上一次安装，游戏自身负责存档版本兼容。

示例连接参数由脚本写入 `connection.cfg` 的 `[content]` 节。上线时将 `base_url` 换成 HTTPS 服务地址，关闭 `allow_local_http`，固定 `server_id`、`game_id`、`project_id` 和发布者的 PEM 公钥 `public_key`，将 `cache_root` 设为应用可写的 `user://` 子目录。仅发布端持有私钥。示例的临时公钥只适用于当次本机测试。
