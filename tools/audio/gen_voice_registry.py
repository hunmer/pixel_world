#!/usr/bin/env python3
"""从战斗语音清单及项目 WAV 生成图鉴语音注册表，校验全部文件后写入。"""
import csv
import json
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "game/assets"
SAMPLES = ROOT / "gen/audio/character_samples/manifest.json"
LINES = ROOT / "gen/audio/battle_ja/lines.tsv"


def main():
    samples = json.loads(SAMPLES.read_text(encoding="utf-8"))
    slots = {entry["id"]: entry["slot"] for entry in samples["voices"]}
    voice = ROOT / "game-archive/game_data/projects" / samples["project"] / "content/audio/voice"
    cast = json.loads((ASSETS / "character_art_registry.json").read_text(encoding="utf-8"))["characters"]
    with LINES.open(encoding="utf-8") as source:
        reader = csv.DictReader(source, delimiter="\t")
        order = reader.fieldnames[1:]
        lines = {row["id"]: row for row in reader}
    with LINES.with_name("reactions.tsv").open(encoding="utf-8") as source:
        reader = csv.DictReader(source, delimiter="\t")
        extra = reader.fieldnames[1:]
        if set(order).intersection(extra):
            raise ValueError("新增语音槽与已有语音重复")
        order.extend(extra)
        for row in reader:
            lines[row["id"]].update(row)
    entries = {}
    for character_id, character in cast.items():
        if not character.get("class_id"):
            continue
        asset_id = "char_" + character_id
        base = f"res://assets/audio/voice/{asset_id}/"
        folder = voice / asset_id
        for name in ("sample.wav", "battle_all.wav", "reactions_all.wav"):
            if not (folder / name).is_file():
                raise FileNotFoundError(folder / name)
        clips = {}
        for key in order:
            with wave.open(str(folder / (key + ".wav")), "rb") as wav:
                duration = wav.getnframes() / wav.getframerate()
            clips[key] = {
                "path": base + key + ".wav",
                "line_ja": lines[asset_id][key],
                "duration_s": round(duration, 3),
            }
        entries[character["voice_id"]] = {
            "name_cn": character["name_cn"],
            "sample": base + "sample.wav",
            "sample_slot": slots[asset_id],
            "battle_all": base + "battle_all.wav",
            "reactions_all": base + "reactions_all.wav",
            "voices": clips,
        }
    if len(entries) != len(lines):
        raise ValueError("战斗角色和台词表数量不一致或 voice_id 重复")
    registry = {
        "meta": {"language": "ja", "model": "seed-audio-1.5", "emo_order": order},
        "characters": entries,
    }
    target = ASSETS / "audio/voice/voice_registry.json"
    target.write_text(json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(entries)} characters, {len(entries) * len(order)} clips")


if __name__ == "__main__":
    main()
