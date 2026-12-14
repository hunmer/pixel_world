# studio_legacy_gate — 本地同步读取通道按项目回退开关

> 计划 `plans/godot_content_sdk.md` §九（P7）：SDK 迁移期保留旧实现切换点，按项目切回旧读取路径。

## 通道

| 通道 | 实现 | 用途 |
| --- | --- | --- |
| `sdk`（默认） | `studio_local_sync.gd` 经 SDK storage（`ContentSdkBlobCache` 哈希寻址读取 + 读时大小/哈希复核） | 新读取路径 |
| `legacy` | `studio_local_sync.gd` 既有原位 `FileAccess` 通道（存在性 + 大小 + 哈希核对） | 旧读取路径（回退） |

两通道读同一份服务器磁盘字节（`releases/blobs` 共享库或 `releases/<pid>/live/blobs` 私有库）：同一数字版结果一致、坏哈希均被拒；SDK 通道只读复用同一扁平库，不写、不产生内容副本。本地同步原有的"零安装副本"语义对两通道同样成立。

## 用法

按项目（UUID）指定，优先级：显式注入 > 环境变量；未指定的项目一律走 `sdk`。

1. 进程内注入（测试/临时回退）：

   ```gdscript
   var sync := StudioLocalSync.new(root)
   sync.legacy_overrides = {"2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a": true}
   ```

2. 启动前环境变量（整批回退，逗号分隔，大小写不敏感）：

   ```sh
   STUDIO_SYNC_LEGACY_PROJECTS=2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a
   ```

   注入 `{"<UUID>": false}` 可在环境变量命中时强制该项目走新通道。

开关只影响 `load_project` / `load_level` 的字节读取通道；`catalog` 列表、版本选择（live 优先）与素材根注入不变。`load_project` / `load_level` 结果的 `read_channel` 键标记实际通道，供验收与诊断。

## 验收

```sh
godot --headless --path game --script res://tests/studio_legacy_gate_contract.gd
```

覆盖：开关纯逻辑（注入优先级 / env 解析 / 大小写不敏感）；单项目切旧通道不影响另一项目；旧新读同一数字版结果一致（含关卡 chapter 深度相等）；坏哈希（同尺寸篡改 / 缺文件）两通道均拒绝；env 整批指定回退。
