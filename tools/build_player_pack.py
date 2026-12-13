#!/usr/bin/env python3
"""build_player_pack.py — 构建正式玩家分发物（主 pck + 种子内容边车包）。

产物（默认输出到 .tmp/dist_player_pack/，用 --dist 改）：
  pixel_world_player.pck — 主包（复用 export_presets.cfg 的「Windows Player」
      预设整包导出；素材位图实体按设计不进主包，见 docs/asset_entity_migration.md）。
  seed_content.pck — 固定档案媒体边车包（图集、图标、背景、音频等），
      条目路径与游戏运行时读取的 res://game-archive/server/seed/content/**
      完全一致，由 scripts/studio/seed_content_pack.gd 自动挂载。

构建边车包：只暂存固定档案媒体清单中的实体（素材格式使用 importer="keep"
保留原字节），再由 Godot --export-pack 产出；不打包服务端代码或本机数据。

--seed-only 只产出边车包。构建后自动自检：空工程挂载边车包，逐项验证
SHA-256，并验证代表性 PNG 解码/纹理及不包含服务端私数据。

用法：
  python3 tools/build_player_pack.py [--dist DIR] [--godot PATH] [--seed-only]
      [--keep-stage]
"""

import argparse
import hashlib
import json
import os
import re
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tempfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAME_ROOT = os.path.join(REPO, "game")
SEED_CONTENT_DIR = os.path.join(REPO, "game-archive", "game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a", "content")
MEDIA_MANIFEST = "media_manifest.json"
MEDIA_EXTENSIONS = {".png", ".webp", ".jpg", ".jpeg", ".mp3", ".wav", ".ogg"}

PROJECT_GODOT = """config_version=5

[application]

config/name="SeedPackStage"
config/features=PackedStringArray("4.7")
"""

EXPORT_PRESET = """[preset.0]

name="SeedPack"
platform="Windows Desktop"
runnable=false
advanced_options=false
dedicated_server=false
custom_features=""
export_filter="all_resources"
export_files=PackedStringArray()
include_filter="game-archive/server/seed/content/*"
exclude_filter=""
export_path=".tmp/dist_player_pack/seed_content.pck"
encryption_include_filters=""
encryption_exclude_filters=""
encrypt_pck=false
script_export_mode=2

[preset.0.options]

binary_format/architecture="x86_64"
"""

PROBE_SCENE = """[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://probe_root.gd" id="1"]

[node name="ProbeRoot" type="Node"]
script = ExtResource("1")
"""

PROBE_SCRIPT = """extends Node

func _sha256(b: PackedByteArray) -> String:
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	ctx.update(b)
	return ctx.finish().hex_encode()

func _ready() -> void:
	var pck := ""
	var expect := ""
	for arg in OS.get_cmdline_user_args():
		if String(arg).begins_with("--pck="):
			pck = String(arg).substr(6)
		elif String(arg).begins_with("--expect="):
			expect = String(arg).substr(9)
	var out: Array[String] = []
	out.append("MOUNT %s" % str(ProjectSettings.load_resource_pack(pck, false)))
	var hero := "res://game-archive/server/seed/content/characters/story_cast/hero.png"
	var tower := "res://game-archive/server/seed/content/buildings/medieval_watchtower/sheet.png"
	var b := FileAccess.get_file_as_bytes(hero)
	out.append("HERO_BYTES %d" % b.size())
	out.append("HERO_SHA %s" % _sha256(b))
	var t := FileAccess.get_file_as_bytes(tower)
	out.append("TOWER_BYTES %d" % t.size())
	var img := Image.new()
	out.append("HERO_DECODE %s %dx%d" % [error_string(img.load_png_from_buffer(b)), img.get_width(), img.get_height()])
	var tex := ImageTexture.create_from_image(img)
	out.append("HERO_TEX %s" % str(tex != null and tex.get_width() == 384))
	out.append("EXPECT_MATCH %s" % str(_sha256(b) == expect))
	var catalog: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(
		"res://game-archive/server/seed/content/media_manifest.json")) if FileAccess.file_exists(
		"res://game-archive/server/seed/content/media_manifest.json") else {}
	var verified := 0
	for row: Dictionary in catalog.get("files", []):
		var path := "res://game-archive/server/seed/content/" + String(row["path"])
		if FileAccess.file_exists(path) and FileAccess.get_sha256(path) == String(row["sha256"]):
			verified += 1
		else:
			out.append("BAD_MEDIA %s" % path)
	out.append("VERIFIED_MEDIA %d" % verified)
	# 私数据负向断言：种子内容包内不该出现服务端数据/源码树。
	for p in ["res://game-archive/server/projects.json",
			"res://game-archive/server/index.mjs",
			"res://main.gd"]:
		out.append("NEG %s %s" % [p, str(FileAccess.file_exists(p))])
	var f := FileAccess.open("res://probe_result.txt", FileAccess.WRITE)
	for line in out:
		f.store_line(line)
		print(line)
	f.close()
	get_tree().quit(0)
"""


def shasum(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def run(cmd, **kw):
    print("+", " ".join(cmd), flush=True)
    return subprocess.run(cmd, **kw)


def read_media_manifest():
    content = Path(SEED_CONTENT_DIR).resolve()
    manifest = json.loads((content / MEDIA_MANIFEST).read_text(encoding="utf-8"))
    if manifest.get("version") != 1 or not manifest.get("files"):
        raise ValueError("invalid seed media manifest")
    files = {}
    for row in manifest["files"]:
        name = row["path"]
        parts = PurePosixPath(name)
        if (not re.fullmatch(r"[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_.-]+)+", name)
                or any(part in {".", ".."} for part in name.split("/"))
                or parts.suffix.lower() not in MEDIA_EXTENSIONS or name.lower() in files):
            raise ValueError("invalid or duplicate media path: " + name)
        source = content.joinpath(*parts.parts)
        if (source.resolve() != source or source.stat().st_size != row["bytes"]
                or shasum(source) != row["sha256"]):
            raise ValueError("seed media does not match manifest: " + name)
        files[name.lower()] = (parts, source)
    return files.values()


def build_seed_pack(godot: str, dist_dir: str, keep_stage: bool) -> str:
    files = read_media_manifest()
    stage = tempfile.mkdtemp(prefix="seed_pack_stage_")
    try:
        content_root = Path(stage, "game-archive", "server", "seed", "content")
        content_root.mkdir(parents=True)
        shutil.copy2(Path(SEED_CONTENT_DIR, MEDIA_MANIFEST), content_root)
        # Default pose tracks for battles without an installed archive snapshot.
        (content_root / "weapons").mkdir(exist_ok=True)
        shutil.copy2(Path(SEED_CONTENT_DIR, "weapons/catalog.json"), content_root / "weapons")
        # 用明确的清单暂存；不发包整个服务端目录，也不复制源码树的 import 旁车。
        for relative, source in files:
            target = content_root.joinpath(*relative.parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            Path(str(target) + ".import").write_text('[remap]\n\nimporter="keep"\n', encoding="utf-8")
        with open(os.path.join(stage, "project.godot"), "w") as fh:
            fh.write(PROJECT_GODOT)
        preset_dir = os.path.join(stage, ".tmp", "dist_player_pack")
        os.makedirs(preset_dir, exist_ok=True)
        with open(os.path.join(stage, "export_presets.cfg"), "w") as fh:
            fh.write(EXPORT_PRESET)
        res = run([godot, "--headless", "--path", stage, "--export-pack", "SeedPack"])
        if res.returncode != 0:
            sys.exit("seed pack export failed (exit %d)" % res.returncode)
        out_pck = os.path.join(preset_dir, "seed_content.pck")
        if not os.path.isfile(out_pck):
            sys.exit("seed_content.pck not produced")
        final = os.path.join(dist_dir, "seed_content.pck")
        shutil.copy2(out_pck, final)
        print("seed pack: %s (%d media files, %.1f MB)" % (
            final, len(files), os.path.getsize(final) / 1048576.0))
        return final
    finally:
        if not keep_stage:
            shutil.rmtree(stage, ignore_errors=True)


def build_main_pack(godot: str, dist_dir: str) -> str:
    final = os.path.join(dist_dir, "pixel_world_player.pck")
    # --export-pack 需要显式 .pck 输出路径（预设的 export_path 是 .exe，仅用于整包导出）。
    res = run([godot, "--headless", "--path", GAME_ROOT, "--export-pack", "Windows Player", final])
    if res.returncode != 0:
        sys.exit("main pack export failed (exit %d)" % res.returncode)
    if not os.path.isfile(final):
        sys.exit("main pck not produced at %s" % final)
    print("main pack: %s (%.1f MB)" % (final, os.path.getsize(final) / 1048576.0))
    return final


def verify_seed_pack(godot: str, pck: str) -> None:
    hero = os.path.join(SEED_CONTENT_DIR, "characters", "story_cast", "hero.png")
    expect = shasum(hero)
    probe = tempfile.mkdtemp(prefix="seed_pack_probe_")
    try:
        with open(os.path.join(probe, "project.godot"), "w") as fh:
            fh.write(PROJECT_GODOT)
        with open(os.path.join(probe, "probe_root.tscn"), "w") as fh:
            fh.write(PROBE_SCENE.replace('path="res://probe_root.gd"', 'path="res://probe_root.gd"'))
        with open(os.path.join(probe, "probe_root.gd"), "w") as fh:
            fh.write(PROBE_SCRIPT)
        with open(os.path.join(probe, "project.godot"), "a") as fh:
            fh.write('\nrun/main_scene="res://probe_root.tscn"\n')
        res = run([godot, "--headless", "--path", probe, "--",
                   "--pck=" + pck, "--expect=" + expect],
                  capture_output=True, text=True, timeout=180)
        result_file = os.path.join(probe, "probe_result.txt")
        lines = []
        if os.path.isfile(result_file):
            lines = [ln for ln in open(result_file).read().splitlines() if ln]
        if res.returncode != 0 or not lines:
            sys.exit("probe failed (exit %d)\n%s\n%s" % (
                res.returncode, res.stdout[-2000:], res.stderr[-2000:]))
        data = {}
        for ln in lines:
            if ln.startswith("NEG "):
                parts = ln.split(" ", 2)
                data["NEG " + parts[1]] = parts[2]
            elif " " in ln:
                key, val = ln.split(" ", 1)
                data[key] = val
        problems = []
        expected_count = len(json.loads(Path(SEED_CONTENT_DIR, MEDIA_MANIFEST).read_text(encoding="utf-8"))["files"])
        if data.get("VERIFIED_MEDIA") != str(expected_count):
            problems.append("media SHA-256 coverage")
        if data.get("MOUNT") != "true":
            problems.append("mount")
        if int(data.get("HERO_BYTES", "0")) != os.path.getsize(hero):
            problems.append("hero bytes")
        if data.get("HERO_SHA") != expect:
            problems.append("hero sha")
        if int(data.get("TOWER_BYTES", "0")) <= 0:
            problems.append("tower bytes")
        if not data.get("HERO_DECODE", "").startswith("OK"):
            problems.append("hero decode")
        if data.get("HERO_TEX") != "true":
            problems.append("hero texture")
        if data.get("EXPECT_MATCH") != "true":
            problems.append("expect sha")
        for k, v in data.items():
            if k.startswith("NEG") and v != "false":
                problems.append("private data leak: %s" % k)
        if problems:
            sys.exit("seed pack verification FAILED: %s\nprobe lines:\n%s" % (
                "; ".join(problems), "\n".join(lines)))
        print("seed pack verified: bytes/sha/decode/texture OK, no private data")
    finally:
        shutil.rmtree(probe, ignore_errors=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dist", default=os.path.join(REPO, ".tmp", "dist_player_pack"))
    ap.add_argument("--godot", default="/Applications/Godot.app/Contents/MacOS/Godot")
    ap.add_argument("--seed-only", action="store_true", help="只构建并验证边车包")
    ap.add_argument("--keep-stage", action="store_true", help="保留 staging 目录（调试）")
    args = ap.parse_args()
    args.dist = os.path.abspath(args.dist)
    os.makedirs(args.dist, exist_ok=True)
    pck = build_seed_pack(args.godot, args.dist, args.keep_stage)
    verify_seed_pack(args.godot, pck)
    if not args.seed_only:
        build_main_pack(args.godot, args.dist)
    print("BUILD_PLAYER_PACK_OK dist=%s" % os.path.abspath(args.dist))


if __name__ == "__main__":
    main()
