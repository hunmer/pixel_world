"""本地准备、切分及核对。不会提交 LibTV 任务或修改游戏档案。"""
import argparse
import array
import csv
import hashlib
import json
import math
import subprocess
import sys
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
AUDIO = ROOT / "gen/audio"
BATTLE = AUDIO / "battle_ja"
SAMPLES = AUDIO / "character_samples"
DATA = ROOT / "game-archive/game_data"
SLOTS = "attack hurt death victory confused laugh shy cry panic".split()
TIMES = (0, 2, 4, 7, 10, 13, 15, 18, 21)
CUES = "攻击短喝 受伤闷哼 阵亡渐弱 胜利释然 疑惑 笑声 害羞 啜泣 惊慌".split()
EXTRA = "critical dodge question surprise sorry thinking understand".split()
EXTRA_CUES = "暴击有力 闪避敏捷 日常询问 惊讶 道歉 思索 恍然大悟".split()
RATE = 24000
STEP = RATE // 100


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def prompt(role, lines):
    with lines.open(encoding="utf-8-sig") as fh:
        table = csv.DictReader(fh, delimiter="\t")
        require(table.fieldnames == ["id", *SLOTS], "台词表列或顺序有误")
        rows = [r for r in table if r["id"] == role]
    require(len(rows) == 1 and all(rows[0].get(k) for k in SLOTS), "需唯一角色和完整台词")
    with (SAMPLES / "lines.tsv").open(encoding="utf-8-sig") as fh:
        style = next((r[2] for r in csv.reader(fh, delimiter="\t") if r and r[0] == role), "")
    if SLOTS == EXTRA:
        print("前两句是短促有力的战斗台词，后五句恢复参考音区自然交谈。")
    print("使用输入参考录音中同一人的音色、年龄、自然音区和口音。" + style +
          "。日语母语游戏配音，克制自然，录音棚干声，无音乐、无音效。"
          "依次演完全部短句，各句间留约一秒完全静音。时间为大致起点，可灵活调整。"
          "只读日文引号内台词，不念标签、时间或说明，不复述参考录音。")
    for t, cue, key in zip(TIMES, CUES, SLOTS):
        print(f"{t}秒 {cue}「{rows[0][key]}」")


def audio(path):
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1",
                                   "-ar", str(RATE), "-f", "s16le", "-"])
    x = array.array("h", raw)
    if sys.byteorder != "little":
        x.byteswap()
    rms = [math.sqrt(sum(v*v for v in x[i:i+STEP])/STEP)/32768
           for i in range(0, len(x), STEP)]
    return x, rms


def inspect(path):
    x, rms = audio(path)
    active = [i for i, v in enumerate(rms) if v > .017]
    gaps = sorted(((b-a-1, a+1, b) for a, b in zip(active, active[1:]) if b-a > 12),
                  reverse=True)
    print(f"总长 {len(x)/RATE:.3f} 秒，按时间列出最长的至多 14 处内部停顿（* 为初选）")
    for length, a, b in sorted(gaps[:14], key=lambda g: g[1]):
        print(f"{'*' if (length,a,b) in gaps[:len(SLOTS)-1] else ' '} {a/100:.2f}–{b/100:.2f}  中点 {(a+b)/200:.3f}")
    require(len(gaps) >= len(SLOTS)-1, "停顿不足，需结合日语转写与波形手工定位或重录")


def split(path, cuts, dest):
    x, rms = audio(path)
    require(len(cuts) == len(SLOTS)-1, f"需要 {len(SLOTS)-1} 个切点")
    require(all(math.isfinite(c) for c in cuts), "切点必须为有限秒数")
    bounds = [0, *[round(c*100) for c in cuts], len(rms)]
    require(all(a < b for a, b in zip(bounds, bounds[1:])), "切点越界或未递增")
    require(not dest.exists(), "请使用新的输出目录，避免覆盖已有录音")
    clips = {}
    for slot, a, b in zip(SLOTS, bounds, bounds[1:]):
        if a:
            require(max(rms[max(0,a-2):a+2]) < .03, f"{a/100} 秒处可能有发声，请检查")
        voiced = [i for i in range(a, b) if rms[i] > .01]
        require(len(voiced) >= 9, f"{slot} 有效声音过短，请复核")
        start = max(a, voiced[0]-9)*STEP
        end = min(len(x), min(b, voiced[-1]+17)*STEP)
        clip = x[start:end]
        gain = min(.89*32767/max(map(abs, clip)), 1.8)
        for i, value in enumerate(clip):
            clip[i] = round(value*gain*min(1, i/119, (len(clip)-1-i)/239))
        if sys.byteorder != "little":
            clip.byteswap()
        clips[slot] = (start, end, clip.tobytes())
    dest.mkdir(parents=True)
    meta = {"master_sha256": digest(path), "cuts": {}}
    for slot, (a, b, raw) in clips.items():
        target = dest / (slot + ".wav")
        with wave.open(str(target), "wb") as wav:
            wav.setparams((1, 2, RATE, 0, "NONE", ""))
            wav.writeframes(raw)
        meta["cuts"][slot] = dict(start=a/RATE, end=b/RATE, sha256=digest(target))
    (dest / "cuts.json").write_text(json.dumps(meta, indent=2)+"\n", encoding="utf-8")
    print(dest / "cuts.json")


def verify(role, manifest, master):
    m = load(BATTLE / manifest)
    s = load(SAMPLES / "manifest.json")
    require((m["project"], m["canvas"]) == (s["project"], s["canvas"]), "项目或画布不一致")
    project = m["project"]
    assets = {a["id"]: a for a in load(DATA / "assets" / project / "library.json")["assets"]}
    refs = {r["id"]: r for r in s["voices"]}
    content = DATA / "projects" / project / "content"
    media = {r["path"]: r["sha256"] for r in load(content / "media_manifest.json")["files"]}
    art = load(ROOT / "game/assets/character_art_registry.json")["characters"]
    registry = load(ROOT / "game/assets/audio/voice/voice_registry.json")["characters"]
    roles = [role] if role else ["char_"+k for k, v in art.items() if v.get("class_id")]
    require(roles, "未找到战斗角色")
    for rid in roles:
        row, ref = m["characters"][rid], refs[rid]
        entry = registry[art[rid.removeprefix("char_")]["voice_id"]]
        voices = assets[rid]["profile"]["voices"]
        require((row["reference"], row["sample_slot"], row["sample_sha256"]) ==
                (ref["node"], ref["slot"], ref["sha256"]), rid+" 音色参考不一致")
        folder = content / "audio/voice" / rid
        require(set(row["cuts"]) == set(SLOTS), rid+" 语音槽不完整")
        for key in ["sample", master, *SLOTS]:
            f = folder / (key+".wav")
            rel = f.relative_to(content).as_posix()
            path = entry[key] if key not in SLOTS else entry["voices"][key]["path"]
            h = digest(f)
            expected = row["cuts"][key]["sha256"] if key in SLOTS else row[
                "master_sha256" if key == master else "sample_sha256"]
            require(path == "res://assets/"+rel and media[rel] == h == expected, rel+" 文件或注册表不匹配")
            if key != master:
                slot = ref["slot"] if key == "sample" else key
                require(voices[slot]["sha256"] == h == digest(DATA/"assets/blobs"/h[:2]/h),
                        rel+" 档案哈希不匹配")
    if SLOTS == EXTRA:
        count = 0
        for chapter in (content.parent / "story/captions").glob("*.json"):
            for scene in load(chapter).get("scenes", []):
                for line in scene.get("lines", []):
                    slot = line.get("voice_slot")
                    if not slot:
                        continue
                    rid = "char_" + line["speaker"]
                    if role and rid != role:
                        continue
                    require(rid in roles and slot in EXTRA[2:] and slot in m["characters"][rid]["cuts"],
                            f"{chapter.name} {scene['id']} {rid} 无效短句 {slot}")
                    count += 1
        print(f"已核对 {count} 处对白标注")
    print(f"通过：{len(roles)} 名角色，{len(roles)*len(SLOTS)} 条语音及对应样本、合辑")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", choices=["battle", "reactions"], default="battle")
    sub = parser.add_subparsers(dest="action", required=True)
    p = sub.add_parser("prompt")
    p.add_argument("role")
    p.add_argument("--lines", type=Path)
    sub.add_parser("inspect").add_argument("file", type=Path)
    p = sub.add_parser("split")
    p.add_argument("file", type=Path)
    p.add_argument("dest", type=Path)
    p.add_argument("cuts", type=float, nargs="+")
    sub.add_parser("verify").add_argument("role", nargs="?")
    args = vars(parser.parse_args())
    action = args.pop("action")
    extra = args["pack"] == "reactions"
    if extra:
        SLOTS, CUES, TIMES = EXTRA, EXTRA_CUES, range(0, 14, 2)
    if action == "prompt":
        prompt(args["role"], args["lines"] or BATTLE / ("reactions.tsv" if extra else "lines.tsv"))
    elif action == "inspect":
        inspect(args["file"])
    elif action == "split":
        split(args["file"], args["cuts"], args["dest"])
    else:
        verify(args["role"], "reactions.json" if extra else "manifest.json",
               "reactions_all" if extra else "battle_all")
