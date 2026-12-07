#!/usr/bin/env python3
"""libtv_gen.py - macOS/zsh stand-in for the skill's generate.ps1.

generate.ps1 targets PowerShell 5.1+ and pwsh isn't installed on this machine, so this
mirrors its libtv CLI calls one for one: same `.libtv/ref_cache.json` upload cache, node
parameters, prompt templates and `{PLACEHOLDER}` substitution. Run it from the project
root that holds `.libtv/project.json`:

  python -I tools/libtv_gen.py --stage two-stage --char inputs/char.png \
      --sheet-ref skill/ref_box.png --name sc_elf --char-desc "..." --out-dir skill

`--stage naive` is the no-skill baseline: both images attached, one plain prompt, no
Stage 1 and no slot. `--dry-run` prints the commands without touching the canvas.
parts-step1 / parts-step2 are intentionally not ported here.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

CACHE_FILE = Path(".libtv/ref_cache.json")
CACHE: dict = json.loads(CACHE_FILE.read_text(encoding="utf-8-sig")) if CACHE_FILE.exists() else {}
DRY_RUN = False


def libtv(argv: list[str], err_file: Path | None) -> str:
    """libtv writes progress logs to stderr; keep stdout (the JSON payload) like generate.ps1."""
    if DRY_RUN:
        shown = list(argv)
        if "--prompt" in shown:
            i = shown.index("--prompt")
            shown[i + 1] = f"<prompt {len(shown[i + 1])} chars>"
        print("libtv " + " ".join(shown))
        return ""
    err = open(err_file, "w", encoding="utf-8") if err_file else subprocess.DEVNULL
    try:
        p = subprocess.run([LIBTV, *argv], stdout=subprocess.PIPE, stderr=err, text=True)
    finally:
        if err_file:
            err.close()
    return p.stdout


def upload_cached(path_or_key: str, pos_x: int, pos_y: int) -> str:
    if not os.path.isfile(path_or_key):
        if re.search(r"\.(png|jpe?g|webp)$", path_or_key, re.I) and not DRY_RUN:
            raise SystemExit(f"File not found: {path_or_key}")
        if not DRY_RUN:
            return path_or_key  # already a node key
        node_name = f"ref_{Path(path_or_key).stem}_dryrun"
        print(f"[upload] {path_or_key} -> <{node_name}>")
        return f"<key of {node_name}>"
    sha = hashlib.sha1(Path(path_or_key).read_bytes()).hexdigest().upper()
    if sha in CACHE:
        return CACHE[sha]
    node_name = f"ref_{Path(path_or_key).stem}_{sha[:6]}"
    if DRY_RUN:
        print(f"[upload] {path_or_key} -> <{node_name}>")
        return f"<key of {node_name}>"
    up = json.loads(libtv(["upload", node_name, "-t", "image", "-f", path_or_key,
                           "--x", str(pos_x), "--y", str(pos_y)], None))
    key = up.get("nodeKey")
    if not key:
        raise SystemExit(f"Upload failed for {path_or_key}: {up}")
    CACHE[sha] = key
    CACHE_FILE.write_text(json.dumps(CACHE, ensure_ascii=False, indent=4), encoding="utf-8-sig")
    print(f"[upload] {path_or_key} -> {key}")
    return key


def run_image_node(node_name: str, left_keys: list[str], model: str, ratio: str,
                   prompt: str, pos_x: int, pos_y: int, count: int, out_stem: str) -> list[str]:
    clean_prompt = prompt.replace('"', "'")  # same quote swap generate.ps1 applies
    argv = ["node", "--x", str(pos_x), "--y", str(pos_y), "create", node_name, "-t", "image"]
    for lk in left_keys:
        argv += ["--left", lk]
    argv += ["-s", f"model={model}", "-s", "modeType=image2image", "-s", f"ratio={ratio}", "-s", f"count={count}"]
    if model.startswith("Lib Image"):
        argv += ["-s", f"resolution={args.resolution}", "-s", f"quality={args.lib_quality}",
                 "-s", "background=opaque", "-s", "output_format=png"]
    elif model.startswith("Seedream"):
        argv += ["-s", f"quality={args.resolution}", "-s", "background=opaque"]
    else:
        argv += ["-s", f"quality={args.resolution}"]
    argv += ["--prompt", clean_prompt, "--run"]

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = out_dir / out_stem
    raw = libtv(argv, None if DRY_RUN else stem.with_suffix(".stderr.log"))
    (out_dir / f"{out_stem}.prompt.txt").write_text(prompt, encoding="utf-8")
    if DRY_RUN:
        print(f"--- prompt ---\n{prompt}\n--------------")
        return [str(stem.with_suffix(".png"))]
    stem.with_suffix(".log").write_text(raw, encoding="utf-8")

    # Parse generated URL(s) from the final "url": [...] block in the output JSON
    ms = re.findall(r'"url":\s*\[([^\]]*)\]', raw)
    urls = re.findall(r'https?://[^"\s]+', ms[-1]) if ms else []
    if not urls:
        tail = stem.with_suffix(".stderr.log").read_text(encoding="utf-8", errors="replace")[-1500:]
        raise SystemExit(f"Generation failed for {node_name}. stderr tail:\n{tail}\n--- stdout tail:\n{raw[-1500:]}")
    saved = []
    for idx, u in enumerate(urls, 1):
        dst = stem.with_suffix(".png") if len(urls) == 1 else stem.parent / f"{out_stem}_{idx}.png"
        urllib.request.urlretrieve(u, dst)
        print(f"[saved] {dst}")
        saved.append(str(dst))
    return saved


def template(name: str, **subs: str) -> str:
    """Read a skill template and substitute the same {PLACEHOLDER}s generate.ps1 does."""
    text = (Path(args.skill_root) / "templates" / name).read_text(encoding="utf-8-sig").strip()
    for k, v in subs.items():
        text = text.replace("{" + k + "}", v)
    return text


ap = argparse.ArgumentParser(description="generate.ps1 equivalent for machines without PowerShell.")
ap.add_argument("--stage", choices=["two-stage", "mini", "slot", "naive"], default="two-stage")
ap.add_argument("--char", default="", help="source character image path")
ap.add_argument("--sheet-ref", default="", help="boxed/guided sheet PNG (or, for naive, the plain style sheet)")
ap.add_argument("--name", required=True, help="unique canvas node prefix and output file stem")
ap.add_argument("--mode", choices=["box", "guide"], default="box")
ap.add_argument("--char-desc", default="preserve all hair, face, outfit, armor, accessories, and weapon features faithfully")
ap.add_argument("--style-desc", default="日系手游 2 头身粗实暖深褐描边手绘 Q 版赛璐璐风格、简洁竖椭圆大眼、无像素化马赛克")
ap.add_argument("--extra-rules", default="")
ap.add_argument("--rows", type=int, default=3)
ap.add_argument("--cols", type=int, default=3)
ap.add_argument("--existing-count", type=int, default=8)
ap.add_argument("--mini-model", default="Seedream 5.5")
ap.add_argument("--model", default="Lib Image 2.6 Pro")
ap.add_argument("--ratio", default="3:4")
ap.add_argument("--mini-ratio", default="3:4")
ap.add_argument("--resolution", default="2K")
ap.add_argument("--lib-quality", default="medium")
ap.add_argument("--count", type=int, default=1)
ap.add_argument("--passes", type=int, default=1)
ap.add_argument("--meta-file", default="")
ap.add_argument("--out-dir", default=".")
ap.add_argument("--x", type=int, default=600)
ap.add_argument("--y", type=int, default=0)
ap.add_argument("--skill-root", default=".agents/skills/sprite-style-transfer")
ap.add_argument("--libtv", default="", help="libtv binary (default: $LIBTV, then ~/.libtv/libtv)")
ap.add_argument("--prompt-file", default="", help="naive only: prompt with {SHEET} / {CHAR} placeholders")
ap.add_argument("--dry-run", action="store_true")
args = ap.parse_args()

LIBTV = args.libtv or os.environ.get("LIBTV") or shutil.which("libtv") or os.path.expanduser("~/.libtv/libtv")
DRY_RUN = args.dry_run
if not os.path.exists(".libtv/project.json"):
    raise SystemExit(f"No .libtv/project.json in {os.getcwd()}. Run 'libtv project use <canvas-uuid>' first.")
if args.stage != "mini" and not args.sheet_ref:
    raise SystemExit(f"--sheet-ref is required when --stage is '{args.stage}'.")
if args.stage != "naive" and not args.char:
    raise SystemExit(f"--char is required when --stage is '{args.stage}'.")

X, Y = args.x, args.y
extra_block = args.extra_rules.strip()

if args.stage == "naive":
    sheet_key = upload_cached(args.sheet_ref, 0, Y)
    char_key = upload_cached(args.char, 0, Y + 240)
    prompt = Path(args.prompt_file).read_text(encoding="utf-8").strip()
    prompt = prompt.replace("{SHEET}", sheet_key).replace("{CHAR}", char_key)
    print(f"=== Naive baseline: one plain prompt, both images attached ({args.model}) ===")
    files = run_image_node(args.name, [sheet_key, char_key], args.model, args.ratio, prompt, X, Y, args.count, args.name)
    print("\n".join(files))
    raise SystemExit(0)

char_key = upload_cached(args.char, 0, Y + 240)

# --- Stage 1: Compress tall character to 2.5H Mini intermediate ---
if args.stage in ("mini", "two-stage"):
    p1 = template("stage1_mini_prompt.txt", CHAR=char_key, CHAR_DESC=args.char_desc, EXTRA_RULES=extra_block)
    mini_name = args.name if args.stage == "mini" else f"{args.name}_mini"
    mini_count = args.count if args.stage == "mini" else 1
    print(f"=== Stage 1: Generating 2.5H Mini Reference ({args.mini_model}) ===")
    mini_files = run_image_node(mini_name, [char_key], args.mini_model, args.mini_ratio, p1, X, Y + 240, mini_count, mini_name)
    if args.stage == "mini":
        print("\n".join(mini_files))
        raise SystemExit(0)
    char_key = upload_cached(mini_files[0], X + 420, Y + 240)
    X += 900

# --- Stage 2: Slot-Guided Style Transfer ---
sheet_key = upload_cached(args.sheet_ref, 0, Y)
tpl = "stage2_slot_guide_prompt.txt" if args.mode == "guide" else "stage2_slot_box_prompt.txt"
p2 = template(tpl, SHEET=sheet_key, CHAR=char_key, CHAR_DESC=args.char_desc, ROWS=str(args.rows),
              COLS=str(args.cols), EXISTING_COUNT=str(args.existing_count), EXTRA_RULES=extra_block)
print(f"=== Stage 2 (Pass 1): Generating Slot Transfer ({args.model}, mode={args.mode}) ===")
p1_count = 1 if args.passes > 1 else args.count
p1_stem = f"{args.name}_pass1" if args.passes > 1 else args.name
final_files = run_image_node(p1_stem, [sheet_key, char_key], args.model, args.ratio, p2, X, Y, p1_count, p1_stem)

# --- Optional Iterative Multi-Pass Sampling (Pass 2..N) ---
if args.passes > 1:
    meta_path = args.meta_file
    if not meta_path and os.path.isfile(args.sheet_ref):
        cand = os.path.splitext(args.sheet_ref)[0] + ".meta.json"
        if os.path.isfile(cand):
            meta_path = cand
    if not meta_path:
        raise SystemExit(f"--passes {args.passes} requires a .meta.json (from make_slot_ref.py) or explicit --meta-file.")
    prep = Path(args.skill_root) / "scripts" / "prep_next_pass.py"
    cur_sheet = final_files[0]
    for n in range(2, args.passes + 1):
        next_char = str(Path(args.out_dir) / f"{args.name}_pass{n - 1}_char.png")
        next_box = str(Path(args.out_dir) / f"{args.name}_pass{n}_boxed.png")
        subprocess.run([sys.executable, "-I", str(prep), "--input", cur_sheet, "--meta", meta_path,
                        "--out-char", next_char, "--out-sheet", next_box], check=True)
        next_sheet_key = upload_cached(next_box, X + (n - 1) * 900, Y)
        next_char_key = upload_cached(next_char, X + (n - 1) * 900, Y + 240)
        pn = template("stage2_slot_pass2_prompt.txt", SHEET=next_sheet_key, CHAR=next_char_key, CHAR_DESC=args.char_desc,
                      STYLE_DESC=args.style_desc, ROWS=str(args.rows), COLS=str(args.cols),
                      EXISTING_COUNT=str(args.existing_count), EXTRA_RULES=extra_block)
        stem = args.name if n == args.passes else f"{args.name}_pass{n}"
        count = args.count if n == args.passes else 1
        print(f"=== Stage 2 (Pass {n}/{args.passes}): Recursive Style Deepening ({args.model}) ===")
        final_files = run_image_node(stem, [next_sheet_key, next_char_key], args.model, args.ratio, pn,
                                     X + (n - 1) * 900 + 480, Y, count, stem)
        cur_sheet = final_files[0]

print("\n".join(final_files))
