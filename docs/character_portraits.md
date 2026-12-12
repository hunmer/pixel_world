# 角色立绘生成指南（LibTV CLI × Niji 8）

> 适用对象：要按 `story/04_characters.md` 的设定批量产出**同一画风**角色立绘的开发者 / agent。
> 工具：LibTV 官方 CLI `libtv`（v1.2.0）+ 模型「Style Image Niji 8」；CLI 完整手册见各子命令 `--help`（agent 可加载 skill `libtv-cli`）。
> 产出位置：LibTV 画布的分组「角色立绘-高端JRPG立绘」
> （[画布链接](https://www.liblib.tv/canvas?projectId=8f05da05e6c942508e62ce7b4fd35806)）。
> 状态（2026-12-02）：8 角色立绘已生成并逐张目检；**最终选用哪一版待定，图片尚未入库为游戏素材**。

## 1. 一句话方法

**先定一个「风格基准」（一张满意的成图 + 一段逐字固定的画风句），再用 `sref` 把基准图挂到每个角色上批量生成；
角色之间的差异只写在提示词开头的「角色描述段」里。**

整套统一靠三样东西，缺一不可：

1. `sref`：基准图的 CDN 地址，负责线条、上色、光影、质感；
2. 画风句：每个提示词逐字包含同一段画风词，负责构图（单人、全身、纯白背景）；
3. 画风句里**专属于基准角色**的词（她的铠甲、她的配色）必须换成当前角色自己的，否则整套会被带成同一个造型（§4.3）。

没有基准图、只靠画风词的两次失败尝试：写 `medieval fantasy anime style` / `soft painterly rendering` 出了欧美卡通；
写 `vintage JRPG official character art` 出了带假日文和页码的杂志设定页。

## 2. 风格基准

### 2.1 基准图

- 一张**单角色、全身、纯白背景**的成图，比例与目标一致（本次 9:16，816×1456）；来源可以是同模型抽到的最佳一张。
- 本次基准是天马斥候-飞行斥候：银白板甲 + 钴蓝披风 + 金饰边、白羽翼、金发长辫、尖顶翼盔。
- 基准图会把它自己的特征带给所有角色，选图时注意：**冷色调基准会把整套拉冷，金发基准会把别人也画成金发**（对策见 §6）。

### 2.2 画风句（逐字保留，不要改写）

```text
anime game character design, high-end JRPG full-body tachi-e illustration,
intricate fantasy armor details,
crisp thin lineart, refined cel-shading with subtle soft gradients,
semi-matte metallic texture,
cool silver-white and slate-blue color scheme with gold and cobalt blue accents,
clean silhouette, studio lighting,
isolated on solid pure white background, no background elements --ar 9:16
```

### 2.3 三段拆解

| 段 | 内容 | 处理 |
| --- | --- | --- |
| HEAD | `anime game character design, high-end JRPG full-body tachi-e illustration` | 固定 |
| WEAR | `intricate fantasy armor details` | 按角色替换（服装类型） |
| 固定 | `crisp thin lineart, refined cel-shading with subtle soft gradients` | 固定 |
| MAT | `semi-matte metallic texture` | 按角色替换（材质） |
| COLOR | `cool silver-white and slate-blue color scheme with gold and cobalt blue accents` | 按角色替换（配色） |
| TAIL | `clean silhouette, studio lighting, isolated on solid pure white background, no background elements --ar 9:16` | 固定 |

完整提示词：

```text
{角色描述}, {HEAD}, {WEAR}, {固定}, {MAT}, {COLOR}, {TAIL}
```

## 3. 操作步骤

以下 `$L` 指 libtv 可执行文件（Windows Git Bash 下为 `~/.libtv/libtv.exe`），`$G` 为分组名：

```bash
L=~/.libtv/libtv.exe
G="角色立绘-高端JRPG立绘"
```

### 3.0 前置

- 登录：`$L login web`（浏览器授权，凭据写入 `~/.libtv/credentials.json`）；`$L status` 查看登录态与当前目录的绑定。
- 画布绑定：项目根的 `.libtv/project.json` **已入库**，绑定了画布 `8f05da05e6c942508e62ce7b4fd35806`，clone 后登录即可用，
  不必再 `project use`。它是本机与线上画布的绑定，**在该目录执行的每条 libtv 写命令都直接作用于这张线上画布**。
- **一律在项目根执行**：子目录里没有 `.libtv/project.json` 时，命令会静默输出空且不报错。
- **一律串行**：两路 libtv 请求并发会 `ECONNRESET`，而且服务端可能已经建了节点（§7）。

### 3.1 建分组

```bash
$L group create "$G"     # 已有同名分组会失败，这是保护
$L node list -g "$G"     # 列出组内节点
$L group "$G"            # 分组详情（含 childNodeIds）
```

### 3.2 上传基准图

```bash
$L upload "天马斥候-飞行斥候(风格基准)" -f <基准图.png> -t image -g "$G" --x 0 --y 760 \
  > results/ref_upload.json
```

- 回执 JSON 里的 `cdnUrl` 就是后面的 `sref`，形如
  `https://libtv-res.liblib.art/upload-images/<uuid>/<sha1>.png`。
- stdout 可能不止一段 JSON，取带目标字段的那一段。
- 生成结果的图片地址形如
  `https://libtv-res.liblib.art/sd-gen-save-img/genius_playground/image/<uuid>/<数字>_<hash>.png`。

### 3.3 逐个角色生成

`--run` 会阻塞到出图终态再退出（实测约 1 分钟 / 节点）；不要后台运行，也不要自己加 timeout 或轮询。
下面是主角暖栗发补充批实际执行过的命令：

```bash
SREF=<上一步的 cdnUrl>
$L node --x 480 --y 2280 create "主角-中立国保卫者-设定修正2" -t image -g "$G" \
  -s "model=Style Image Niji 8" -s quality=hd -s render_speed=fast -s ratio=9:16 -s count=4 \
  -s "sref=$SREF" --run \
  --prompt "a young man in his early twenties, short warm dark chestnut brown hair with a rich reddish-brown tone, gray-blue eyes, an old sword scar over his left eyebrow, slim lean lightweight build, silver-white light plate armor with a dark blue surcoat, simple modest squire-like knight outfit, a small family crest medallion on his chest, sheathed longsword at his side, calm resolute expression, young volunteer knight defending his homeland, anime game character design, high-end JRPG full-body tachi-e illustration, intricate light armor details, crisp thin lineart, refined cel-shading with subtle soft gradients, semi-matte steel and leather texture, cool silver-white and slate-blue color scheme with gold and cobalt blue accents, clean silhouette, studio lighting, isolated on solid pure white background, no background elements --ar 9:16" \
  > results/gen_01.json
```

- `--x/--y` 写在 `node` 与 `create` 之间；不要在 `create` 后重复声明，否则坐标落为 0。
  同一分组用固定网格摆放：`x = 0 / 480 / 960 / 1440`，每行 `y += 760`。
- 节点命名 `{角色名}-{设定称号}-设定修正`，与「模板原样版」区分，不覆盖旧节点。
- **重跑已有节点**不要重新 `create`（重名会被拒绝，而且退出码仍是 0）：

  ```bash
  $L node <节点ID> -g "$G" -s "model=Style Image Niji 8" -s quality=hd -s render_speed=fast \
    -s ratio=9:16 -s count=4 -s "sref=$SREF" --prompt "<完整提示词>" --run
  ```

### 3.4 取回与目检

- 回执末段 JSON：`status` 为 `2` 即成功；`data.url` 是 4 张图的地址，直接按 URL 下载即可；
  `data.resourceMeta.items[0]` 含宽高。
- `$L download -n <节点ID或名>` 也可以把节点图片下载到本地（CLI 提供，本次流程未使用）。
- 目检不要只看缩略图：先把 4 张拼成一张看整体，再把每张的**头部区域裁出来放大**看发色、眼睛、疤、年龄。
  缩略图里金色与栗色、四十岁与六十岁几乎分不出来。

## 4. 提示词怎么写

### 4.1 角色描述段

逗号分隔的英文短语，顺序固定，只写**画得出来**的东西（性格、身世不要写）：

```text
a <年龄> <性别/种族>, <发型与发色>, <眼睛颜色>, <标志性特征>, <体型>, <服装>, <配饰与持物>, <表情>, <一句身份定位>
```

实例（老将副官）：

```text
a veteran soldier in his mid-thirties, short military buzz-cut blond hair, dark green eyes,
a thick old scar running down his right cheek to his neck, tall broad muscular heavyset build,
well-polished old heavy plate armor of a republic army with a dark blue tabard,
holding a large kite shield and an arming sword, stern loyal expression, veteran front-line commander
```

写法要点（均为实测结论）：

- **发色加冷暖修饰词**：写 `short warm dark chestnut brown hair with a rich reddish-brown tone`。
  只写 `dark chestnut hair` 时，会被金发基准图带成金发或冷黑色。
- **年龄要给画面词**：老人写 `wrinkled aged face with deep facial wrinkles`，否则「60 余岁」画出来是四十多岁。
- **不要的东西直接用否定短语写进描述**，实测有效：`unarmored, no armor`、`no plate armor`、`no silver armor`。
- 该模型**没有负面提示词字段**，`--no ...` 是否生效无法确认，不要依赖它。
- 同一阵营共用配色时，靠发色、体型、持物把人区分开。

### 4.2 WEAR / MAT / COLOR 选句

| 穿着类型 | WEAR | MAT |
| --- | --- | --- |
| 轻甲 | `intricate light armor details` | `semi-matte steel and leather texture` |
| 重甲 | `intricate heavy plate armor details` | `semi-matte polished steel and dark wool texture` |
| 通用铠甲 | `intricate fantasy armor details` | `semi-matte metallic texture` |
| 皮甲 | `intricate fantasy costume details` | `semi-matte leather texture` |
| 布衣 | `intricate fantasy costume details` | `semi-matte cloth texture` |
| 刺绣长袍 | `intricate embroidered robe details` | `semi-matte silk and gold thread texture` |

COLOR 统一句式：`{主色} and {辅色} color scheme with {点缀色} accents`。

### 4.3 八个角色的三句对照

| 角色 | WEAR | MAT | COLOR |
| --- | --- | --- | --- |
| 天马斥候（基准，原模板） | intricate fantasy armor details | semi-matte metallic texture | cool silver-white and slate-blue color scheme with gold and cobalt blue accents |
| 天马斥候（设定修正） | intricate light armor details | semi-matte steel and leather texture | 同基准（同为中立国制式） |
| 主角 | intricate light armor details | semi-matte steel and leather texture | 同基准（同为中立国制式） |
| 老将副官 | intricate heavy plate armor details | semi-matte polished steel and dark wool texture | cool silver-white and slate-blue color scheme with muted gold accents |
| 精灵同伴 | intricate fantasy costume details | semi-matte cloth texture | cool silver-white and sage green color scheme with soft emerald accents |
| 佣兵弓手 | intricate fantasy costume details | semi-matte leather texture | warm tan and brown color scheme with dark green accents |
| 随军司祭 | intricate fantasy costume details | semi-matte cloth texture | plain white and soft gray color scheme with subtle gold accents |
| 神权国圣座 | intricate embroidered robe details | semi-matte silk and gold thread texture | pure white and gold color scheme with pale blue crystal accents |
| 恶魔君主 | intricate fantasy armor details | semi-matte metallic texture | jet-black and crimson color scheme with dark steel accents |

七个生成角色的完整角色描述段见 `gen_v3fix.sh`（附录 B）；天马斥候是基准图，没有用提示词生成。

## 5. 生成参数

| 参数 | 取值 | 说明 |
| --- | --- | --- |
| `model` | `Style Image Niji 8` | `-s model=` 只接受模型展示名；`$L model search niji` 查名字 |
| `quality` | `hd` | 可选 `auto` / `hd`。hd 下 9:16 出 1648×2944，2:3 出 1792×2688；**短边都不到 2048，模型没有更高档**。hd 下不支持 7:1、1:7、14:1、1:14 |
| `render_speed` | `fast` | `fast` = 普通速度，`turbo` = 加速 |
| `ratio` | `9:16` | 须与画风句末尾的 `--ar 9:16` 一致 |
| `count` | `4` | 每个节点的出图张数 |
| `sref` | 基准图的 `cdnUrl` | 风格参考，整套统一的关键，必填 |
| `stylize` | `100`（默认） | 0–1000，本次未调 |
| `iw` | `1`（默认） | 图像权重，本次未调 |
| `mode` | `normal` | 唯一取值 |
| `chaos` / `weird` | `0`（默认） | 本次未调 |

完整字段定义：`$L model mj-niji8`（输出 tool_spec 的 schema JSON）。

## 6. 质检清单

每个节点的 4 张图逐张过：

1. 单人、全身、纯白背景；没有多角色设定页、杂志页、页码、假日文栏。
2. 画面底部与道具（盾面、袍角）上没有伪水印、伪字母。
3. 发色、眼睛、疤 / 水晶等标志性特征与设定一致。
4. 服装类型与设定一致，没有被基准图带成板甲。
5. 年龄观感与设定一致。
6. 背景没有淡色草稿线。
7. 刀疤等左右位置与设定相反时，水平翻转即可，不必重抽。

出现偏差时：

| 偏差 | 对策 |
| --- | --- |
| 服装类型、配色被带偏 | 改 WEAR / MAT / COLOR 三句（§4.2），描述里加否定短语 |
| 发色被基准图带偏 | 给发色加冷暖修饰词，另开节点再抽一批，不覆盖原节点 |
| 个别图出成杂志页、多角色 | 换一张；或删掉 `vintage` / `official` / `artwork` 这类词，加 `one single character centered` |
| 整套色调被拉冷 | 换色调中性的基准图，或在 COLOR 里把配色写明确 |

## 7. 踩坑记录

| 现象 | 原因 | 对策 |
| --- | --- | --- |
| 整套出成欧美卡通（粗黑描边、方下巴） | 画风词指向西方奇幻插画，且没有基准图 | 基准图 `sref` + 日式赛璐璐画风句 |
| 出成带假日文、页码的杂志设定页 | 画风词里的 `vintage` / `official` / `artwork` | 删掉这类词，加强单人构图描述 |
| 法师、弓手、司祭全部变成银白板甲骑士 | 画风句里的铠甲句与银白蓝配色是基准角色专属 | 三句按角色替换（§4.3） |
| 恶魔君主的漆黑重甲出成银白 | 同上 | COLOR 写 `jet-black and crimson`，描述加 `no silver armor` |
| 60 余岁出成四十多岁 | 只写了年龄 | 加 `wrinkled aged face` 等画面词 |
| 栗色头发出成金发或冷黑 | 金发基准图，发色词不够强 | 加冷暖修饰词重抽 |
| libtv 输出为空且不报错 | 在子目录执行，找不到 `.libtv/project.json` | 回项目根执行 |
| `API 请求失败: POST https://api.liblib.tv/api/canvas/nodes/batch`，`ECONNRESET` | 两路 libtv 请求并发 | 串行执行 |
| 断连后画布上多出一个**不在任何分组里的空壳节点**（`url` 为空），并与正式节点重名 | 服务端已建节点，客户端却收到失败 | 重试前先 `$L node <名称>` 查是否已存在（返回 `count` 与 `matches`）；空壳用 `$L node delete <节点ID>` 清掉 |
| `create` 报 `已存在显示名为「…」的节点`，但退出码是 0 | 重名节点 | 判断成败看回执里的 `status`，不看退出码；重跑用 `node <节点ID> … --run` |
| 按名称找节点有歧义 | 画布上有同名节点 | 一律用节点 ID |
| 下载图片失败但没有任何提示 | `curl -sL` 静默失败 | `curl` 加 `--fail`，并校验文件大小 |

## 8. 角色动画 sheet 法线贴图

角色动画 sheet 可通过 LibTV「General Image 3」（`nebula-3`）图生图生成切线空间法线图。模型可能改变画布尺寸、角色轮廓或格子细节；生成结果只能作为候选，不能直接覆盖原图。

归档前需要满足：

1. 法线 PNG 与角色精灵图的整张宽高完全一致，帧格按同样的行列与顺序排列。
2. 法线方向为 OpenGL +Y；RGB 保存法线数据，不能做 sRGB 色彩校正。
3. alpha 逐像素复制精灵图；透明像素填平面法线 `(128, 128, 255)`。
4. 在实际游戏灯光下检查多个动作帧，发现明暗断层、错位或轮廓外溢就重新生成/修正。仅改成同样宽高不代表逐帧对齐。

角色描述符使用独立可选字段 `normal_map`（包含内容寻址 `sha256`、`bytes`、`width`、`height`、`mime`，以及可选生成来源 `source`）。图像由素材编辑器动画页单独上传；发布包和 live sync 会一并携带该 blob，缺少此字段的旧角色沿用原有渲染路径。运行时按精灵动画帧同步采样法线 atlas。

## 附录 A　本次产物

画布上与本指南相关的节点共 35 个（2026-12-02）。分组「角色立绘-高端JRPG立绘」`g-wiYqNVJUNf` 内 17 个：

| 角色 | 模板原样版 | 设定修正版 |
| --- | --- | --- |
| 主角-中立国保卫者 | `i-eIdGjGYDOO` | `i-6w7BmlOQZo`；暖栗发补充批 `i-ikXfFd1bz2` |
| 精灵同伴-被解放的法师 | `i-D2aWoIri7V` | `i-oBJoJSCMQa` |
| 老将副官-中立国老兵 | `i-nhNRsW0ZrD` | `i-CfwsCb7vJW` |
| 佣兵弓手-自由佣兵 | `i-5qXdLg0zwt` | `i-iC1sKvflpt` |
| 天马斥候-飞行斥候 | 风格基准 `i-tRpEEnUuuv` | `i-Uefz2rkoBZ` |
| 随军司祭-学院派司祭 | `i-x0BGQl9KYU` | `i-rMRDgjop5u` |
| 神权国圣座-中期反派 | `i-Uvwcd7IHJT` | `i-p8eidxeoei` |
| 恶魔君主-终局boss | `i-MmtXCF8P3v` | `i-5PNTJqsNJy` |

目检结论：

- 精灵同伴、佣兵弓手、随军司祭、恶魔君主的模板原样版被带成了银白板甲，应以**设定修正版**为准。
- 主角、老将副官、神权国圣座两版都基本符合设定，修正版更贴近（老将的刀疤更清晰，圣座是真正的老人，主角体型更瘦）。
- 天马斥候（`i-Uefz2rkoBZ`）已按设定补齐 4 张 HD（1648×2944）设定修正版：去除了基准图的厚重尖顶翼盔，保留浅金色长辫、翠绿眼眸、银白轻型骑甲与羽翼披风；第 1、4 张右耳银色耳钉清晰且整体最贴合设定（第 1 张左下角有极淡伪签名，第 4 张纯白背景最干净）。

已被否定的两套旧图仍在画布上，**尚未删除**：

| 分组 | 分组 ID | 内容 |
| --- | --- | --- |
| 角色立绘-JRPG复古中世纪 | `g-1JxsmfvJSA` | v1，欧美卡通风，组内 8 个节点 |
| 角色立绘-日韩动漫风 | `g-M7P00XT8Ol` | v2，90 年代赛璐璐风，组内 8 个；另有 2 个在分组之外：`i-EcEHnhnApe`（恶魔君主-终局boss）、`i-syNSDPTPlz`（主角-中立国保卫者-现代立绘，测试） |

## 附录 B　本次脚本与预览

脚本、回执与预览图都在 `.tmp/libtv_portraits/`。`.tmp/` 在 `.gitignore` 里，**以下文件未入库**，需要长期保留时再移入 `tools/`。

| 文件 | 用途 |
| --- | --- |
| `gen_v3.sh <index>` | 模板原样版：`{角色描述}, {画风句}` 原样生成 |
| `gen_v3fix.sh <index>` | 设定修正版：按 §2.3 拼接，内含 8 角色的描述段与三句对照；`NODE_ID=<节点ID>` 时改为重跑已有节点 |
| `collect_v3fix.py [index ...] [--tag <x>]` | 解析回执、按 URL 下载、拼预览图、写 `results/manifest_v3fix.json` |
| `make_compare.py [index ...]` | 拼「模板原样版 / 设定修正版」上下对比图 |
| `results/manifest_v3fix.json` | 8 个修正版节点的图片地址 |

预览图（`preview/`，每行从左到右为第 1–4 张）：

| 文件 | 内容 |
| --- | --- |
| `v3_compare1.jpg` | 主角：模板原样 / 设定修正 / 暖栗发补充批 |
| `v3_compare3.jpg` | 老将副官：模板原样 / 设定修正 |
| `v3_compare7.jpg` | 神权国圣座：模板原样 / 设定修正 |
| `v3_compare.jpg` | 精灵同伴、佣兵弓手、随军司祭、恶魔君主：模板原样 / 设定修正 |
