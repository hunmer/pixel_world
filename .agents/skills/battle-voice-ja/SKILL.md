---
name: battle-voice-ja
description: 为 pixel_world 战斗角色制作或补录日语配音。用 LibTV Seed Audio 1.5 引用角色 sample，每人生成一条带宽松时间提示的九句战斗合辑或七句暴击、闪避和日常对白合辑，结合日语转写和实际停顿切分，核对声线，导入游戏档案与 Godot 图鉴。也适用于盘点旧配音、重切已有合辑和排查语音缺失。
---

# 日语战斗配音

从仓库根执行。先按用户范围选择角色与步骤。只要清单时只读盘点，已有合辑需要重切时跳过生成。仅在用户要求生成时运行付费任务，未要求替换的已有音频保留。

## 1. 确定角色、原声和目标

- 以 `game/assets/character_art_registry.json` 中有 `class_id` 的角色为默认战斗阵容。角色键如 `hero`，档案 ID 为 `char_hero`。按 ID 关联，重名角色不可混用。人物设定读 `story/04_characters.md`。
- 从 `gen/audio/character_samples/manifest.json` 读取项目 UUID、画布、角色节点、样本槽及 SHA-256。游戏档案 UUID 和 LibTV 画布 ID 分开使用。用 `game-archive/game_data/assets/<项目>/library.json` 核对 `profile.voices`。有些新音色在 `sample_2`，保留旧 `sample`。缺少参考时先查现有档案，若本次包含补样本，按下节先生成一句独白并登记。
- 下文以 `CONTENT=game-archive/game_data/projects/<项目>/content` 表示项目内容根。虚拟路径 `official/audio/voice/cut/` 对应 `$CONTENT/audio/voice/cut/`。按文件名最后一个下划线拆分旧角色和槽名。需要归档时复制到 `audio/voice/char_<角色>/legacy/<槽>.wav` 并校验哈希。旧 `veteran` 属于骑士团副官 `char_knight_officer`，旧 `demon` 单存 `legacy/demon/`，不绑定帝国君主。未知归属先列出，保留原件。
- 参考 `gen/audio/character_samples/lines.tsv` 的声线设定和 `gen/audio/battle_ja/lines.tsv` 的日语台词。按人物口吻写短句，区分死亡与哭泣。固定九列依次为攻击、受伤、阵亡、胜利、疑惑、笑声、害羞、哭泣、惊慌。仅补个别槽时只导入所需条目。

## 2. 生成一人一条合辑

使用 `libtv-cli` 技能。LibTV 画布、节点、生成与下载全部走官方 CLI。先用 `libtv model "Seed Audio 1.5"` 和 `libtv node --help` 确认当前参数。查参考节点的实际 WAV 与样本哈希，节点经过重录可能已换音频。若不匹配，用 CLI 上传正确的本地样本作参考。不要把试音台词读进合辑。

下例在仓库根运行。先设置 `CANVAS`、`REF`、`ROLE`、`TAKE`，分别为画布 ID、同画布的参考节点 ID、角色档案 ID、唯一录次名。新写的台词可以用 `prompt --lines "候选台词.tsv"` 读取。

```bash
V=".agents/skills/battle-voice-ja/scripts/voice.py"
WORK="$(mktemp -d)"
NAME="战斗九声·${ROLE}·${TAKE}"
python3 "$V" prompt "$ROLE" > "$WORK/prompt.txt" || exit 1
libtv node create "$NAME" -p "$CANVAS" -t audio \
  -s "scene=Text-to-Speech" -s "model=Seed Audio 1.5" \
  -s "language=ja" -s "force_instrumental=0" -s "expression=自然" \
  --left "$REF" --prompt "$(cat "$WORK/prompt.txt")"
libtv node "$NAME" -p "$CANVAS"
```

串行建节点，避免并发写画布导致分组丢失。创建带入边的节点可能返回多行 JSON，按唯一名称查回 `nodeKey`，确认 `params.audioList` 只有该角色的参考音，`audioListOrder` 与之相符。新建独白样本时省略入边，提示词只含声线、无配乐干声要求及一句日文。新样本登记在独白清单并写入空闲样本槽。

用查询到的 `NODE` 执行，按会员实际状态设置 `WATERMARK`。先试一名，验证后批量处理。保留 CLI 终态、任务 ID 和原始 WAV。

```bash
libtv node "$NODE" -p "$CANVAS" --run > "$WORK/job.ndjson"
libtv download -p "$CANVAS" -n "$NODE" --watermark "$WATERMARK" -o "$WORK"
```

等待 CLI 返回终态，确认成功再下载。中断时先查节点已有结果，避免重复计费。失败先定位原因，单次纠正仍无改善时保留候选并报告，避免无界重录。

## 3. 按实际发声切分

脚本使用 Python 3.9+ 和 ffmpeg。将 `WAV` 设为下载的实际路径。时间戳 0、2、4、7、10、13、15、18、21 秒只引导表演。以下八个切点仅为现有主角合辑的实测示例。

```bash
python3 "$V" inspect "$WAV"
python3 "$V" split "$WAV" "$WORK/clips" 1.82 3.39 6.60 10.50 12.75 14.75 16.44 19.29
```

- 对整段做日语转写，优先使用本地 Whisper，指定 `language=ja`、词级时间戳。对齐九句，结合波形和试听核对短喝、喘息、笑声、哭声。转写经常跳过这些声音。检查有无漏句、重复、串读中文和读出时间。
- `inspect` 的星号仅标记最长八处停顿。主角胜利台词在 8.24 秒有句内停顿，笑声和害羞之间的 14.75 秒才应切开。不要均分录音。把核实后的八个秒数传给 `split`，它会检查静音、裁边、淡入淡出，输出 24 kHz 单声道 16 位 WAV 和含实际起止时间、哈希的 `cuts.json`。使用新目录，切点错误时返回上一步。
- 对照同一人的样本和相对平静的台词试听。音高、说话人向量相似度只能辅助判断。明显变声时固定参考节点，减弱夸张演绎，读音有误时用假名消歧。优先整条重录再选一版，避免拼接不同声线。无法试听时明确说明自动核验范围。

## 4. 导入和验收

1. 在 `$CONTENT/audio/voice/<档案ID>/` 保存选定的 `sample.wav`、`battle_all.wav` 与九个槽位 WAV。保留旧版和其他角色。将确认的日语台词写回台词表，按 `gen/audio/battle_ja/manifest.json` 现有结构合并参考节点、样本槽、任务 ID、哈希与切点。更新 `$CONTENT/media_manifest.json` 的相对路径、字节数和 SHA-256，同一路径只留一项。
2. 经本地游戏档案服务读取角色最新槽位，再对空槽执行 `POST /api/v1/projects/{project}/assets/{assetId}/profile/voices/{slot}/blob`，请求体为 WAV 字节，带 `Content-Type: audio/wav` 与 `X-Asset-Sha256`。同哈希跳过，冲突时只替换用户指定的版本。逐条 GET 回读核对。不要直接覆写运行中服务的素材库 JSON。
3. 图鉴使用角色注册表中的 `voice_id` 关联语音注册表，现行键为去掉 `char_` 的角色名。确认整张台词表、样本清单及所有角色音频已齐，再运行全量生成器 `python3 "tools/audio/gen_voice_registry.py"`。该工具面向当前内置项目。仅处理其他项目时不要改内置图鉴。
4. 用 `python3 "$V" verify "$ROLE"` 核对指定角色，省略 ID 可查全部。该命令只读检查清单、参考哈希、图鉴路径、媒体文件及档案 blob。按需用 Godot headless 契约通过 `SeedContentResolver.load_audio` 验证可解码性。更新 `gen/audio/battle_ja/index.html` 中受影响的试听链接和台词，报告导入数、跳过数、重录及未验证项。图鉴可播放与战斗自动触发分别验收。


## 暴击、闪避和日常短句

保留原九句，在同一角色的样本节点上另建一条合辑。台词用 `gen/audio/battle_ja/reactions.tsv`，按人物口吻调整。顺序为暴击、闪避、询问、惊讶、道歉、思索、领会。前两句短促，后五句回到自然音区。七个起点约为 0 至 12 秒，每隔两秒一句。沿用上面的 LibTV、复核和导入步骤，命令改为

```sh
python3 "$V" --pack reactions prompt "$ROLE"
python3 "$V" --pack reactions inspect "$WAV"
python3 "$V" --pack reactions split "$WAV" "$DEST" "$T1" "$T2" "$T3" "$T4" "$T5" "$T6"
python3 "$V" --pack reactions verify
```

六个切点按实测填写。注意句内停顿与短促鼻音。整段存为 `reactions_all.wav`，任务和切点写入 `reactions.json`，与原九句分开校验。导入后运行注册表生成器并同步试听页。

项目 `story/captions/*.json` 的对白行可选填 `voice_slot`，与仓库同名章节保持同步。用 `char_<speaker>` 核对真实角色及其日语短句。仅在语境相符时选用 `question`、`surprise`、`sorry`、`thinking` 或 `understand`。保留正文、情绪和音效，避免给旁白标注。双击归档章节试听，短句只表达角色反应。
