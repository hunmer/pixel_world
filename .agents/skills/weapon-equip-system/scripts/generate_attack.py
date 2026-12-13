#!/usr/bin/env python3
# /// script
# requires-python = ">=3.8"
# dependencies = ["numpy", "pillow>=9.1"]
# ///
"""Pack motion guides, transfer a sprite sheet via General Image 3, slice RGBA frames."""
import argparse
import json
import math
import re
import subprocess
import sys
import urllib.request
from datetime import datetime
from pathlib import Path
from statistics import median

import numpy as np
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[4]
ACTIONS = ROOT / "tools/weapon_equip/assets/sprites"
NEAREST = Image.Resampling.NEAREST
HINTS = {
    "sword_slash": "右手从画面左侧后拉蓄势，再从近侧肩甲横跨胸前向右挥出，远手收回。",
    "axe_sweep": "重斧起势向右下方下垂，压低重心，转腰横扫后收势。",
    "hammer_slam": "重锤起势向右下方下垂，沉肩蓄力，举起后下砸。",
    "greatsword_cleave": "双手保持握距，身体随重心移动完成劈砍。",
    "bow_shoot": "一手向前稳定伸展，另一手拉弦到脸侧后释放。",
    "lance_thrust": "保持握距，跨步前刺，随后收回。",
    "dagger_stab": "压低重心，右手快速前刺后收回。",
    "shield_bash": "前臂架盾，沉肩前撞再回位。",
    "staff_cast": "手腕引导施法动作，保持握姿。",
}


def args():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--sheet", type=Path, help="角色精灵图；省略时直接导出默认动作")
    p.add_argument("--rows", help="原图参考行，从 1 开始，逗号分隔，负数水平镜像")
    p.add_argument("--cell", type=int, default=64, help="角色原图方格边长")
    p.add_argument("--action", default="sword_slash", choices=sorted(HINTS))
    p.add_argument("--pose-dir", type=Path, help="自定义 frame_*.png 动作目录")
    p.add_argument("--hint", help="替换默认动作描述")
    p.add_argument("--out", type=Path, help="空输出目录，默认按时间新建")
    p.add_argument("--group", help="LibTV 画布分组")
    p.add_argument("--fps", type=int, default=10)
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--prepare-only", action="store_true", help="仅生成本地参考图")
    mode.add_argument("--result", type=Path, help="从已生成的完整网格离线切帧")
    a = p.parse_args()
    if not a.sheet and (a.rows or a.result or a.prepare_only):
        p.error("--rows、--result 和 --prepare-only 需要 --sheet")
    if a.cell < 1 or not 1 <= a.fps <= 100:
        p.error("cell 必须为正数，fps 范围 1–100")
    return a


def foreground(image):
    """Remove only border-connected near-white pixels, keeping white armor details."""
    pixels = np.array(image.convert("RGBA"))
    bg = (pixels[:, :, :3].min(axis=2) >= 230) | (pixels[:, :, 3] < 32)
    mask = ImageOps.expand(Image.fromarray(bg.astype("uint8")), 1, fill=1)
    ImageDraw.floodfill(mask, (0, 0), 2)
    pixels[np.asarray(mask)[1:-1, 1:-1] == 2] = 0
    return Image.fromarray(pixels)


def references(a):
    sheet = Image.open(a.sheet).convert("RGBA")
    c = a.cell
    if sheet.width % c or sheet.height % c:
        raise ValueError("角色图尺寸不能按 --cell 整除")
    rows = sheet.height // c
    chosen = list(map(int, a.rows.split(","))) if a.rows else range(1, min(4, rows) + 1)
    refs = []
    for row in chosen:
        if not 1 <= abs(row) <= rows:
            raise ValueError(f"参考行 {row} 超出 1–{rows}")
        y = (abs(row) - 1) * c
        frames = []
        for x in range(0, sheet.width, c):
            im = foreground(sheet.crop((x, y, x+c, y+c)))
            if im.getbbox():
                frames.append(ImageOps.mirror(im) if row < 0 else im)
        if not frames:
            raise ValueError(f"第 {row} 行没有角色")
        refs.append(frames)
    return refs


def place(canvas, im, col, row, scale, baseline):
    box = im.getbbox()
    sprite = im.crop(box)
    size = tuple(max(1, round(n * scale)) for n in sprite.size)
    if size[0] > 244 or size[1] > 214:
        raise ValueError("人物超出引导格，请检查原图分格或动作参考")
    x = round(128 + (box[0] - im.width / 2) * scale)
    x = max(6, min(x, 250 - size[0]))
    y = round(214 + (box[3] - baseline) * scale) - size[1]
    y = max(5, min(y, 249 - size[1]))
    sprite = sprite.resize(size, NEAREST)
    canvas.paste(sprite, (col*256+x, row*256+y), sprite)


def pack(a, poses, out):
    refs = references(a)
    n = len(poses)
    cols = 8 if n > 8 else 4
    height = math.ceil(n / cols)
    rows = height + 4
    sheet = Image.new("RGB", (cols*256, rows*256), "white")
    guide = Image.new("RGB", (cols*256, height*256), "white")
    boxes = [im.getbbox() for im in refs[0]]
    ref_h = median(b[3]-b[1] for b in boxes)
    base = median(b[3] for b in boxes)
    ref_scale = min(256 / a.cell, 164 / ref_h)
    pose_boxes = [im.getbbox() for im in poses]
    pose_scale = ref_h * ref_scale / max(b[3]-b[1] for b in pose_boxes)
    pose_base = max(b[3] for b in pose_boxes)
    for i, row in enumerate([0, 1, rows-2, rows-1]):
        src = refs[i % len(refs)]
        for col in range(cols):
            place(sheet, src[col % len(src)], col, row, ref_scale, base)
    slots = []
    draw = ImageDraw.Draw(sheet)
    for i in range(height * cols):
        r, c = divmod(i, cols)
        pose = poses[min(i, n-1)]
        place(guide, pose, c, r, pose_scale, pose_base)
        place(sheet, pose, c, r+2, pose_scale, pose_base)
        x, y = c*256, (r+2)*256
        draw.rectangle((x+2, y+2, x+253, y+253), outline="#ed2929", width=3)
        if i < n:
            slots.append([x, y, x+256, y+256])
    sheet.save(out / "rows.png")
    guide.save(out / "guide.png")
    return dict(cols=cols, rows=rows, slots=slots, action=a.action, fps=a.fps,
                native_height=min(52, round(ref_h * 64 / a.cell)),
                baseline=min(64, round(base * 64 / a.cell)))


def prompt(meta, hint, sheet, guide):
    rows = meta["rows"]
    return (f"以 {{{{Node {sheet}}}}} 为底图，保持{rows}行{meta['cols']}列等宽等高白底网格。"
            f"上下各两行保持原样，仅填第3至{rows-2}行红框，把每格引导人物换成第一行同一角色，擦除红框。"
            f"动作逐格临摹 {{{{Node {guide}}}}}，按从左至右、从上到下顺序严格对齐每格肩、手、脚、重心。"
            "重复姿势保持一致。复制原角色五官、发型、衣甲、色板、头身比例和像素颗粒。"
            f"{hint} 全程保持同一只握持手，双手空握，无武器、道具、文字、阴影或特效。")


def libtv(group, *cmd):
    argv = ["libtv", *cmd] + (["-g", group] if group else [])
    proc = subprocess.run(argv, capture_output=True, text=True)
    if proc.returncode:
        raise RuntimeError((proc.stdout + proc.stderr)[-1000:])
    decoder = json.JSONDecoder()
    for match in re.finditer(r"(?m)^\s*\{", proc.stdout):
        try:
            obj, _ = decoder.raw_decode(proc.stdout[match.start():].lstrip())
        except ValueError:
            continue
        if any(k in obj for k in ("nodeKey", "newNodeKey", "data")):
            return obj
    raise RuntimeError("LibTV 未返回可识别的节点结果")


def generate(a, meta, out, hint):
    def node(*cmd):
        info = libtv(a.group, *cmd)
        return info.get("newNodeKey") or info["nodeKey"]

    name = a.action + datetime.now().strftime("_%m%d_%H%M%S")
    keys = [node("upload", name + label, "-f", str(out / (label+".png")),
                 "--x", "60", "--y", y) for label, y in (("rows", "60"), ("guide", "500"))]
    text = prompt(meta, hint, *keys)
    ratio = {(8, 6): "4:3", (4, 5): "4:5"}.get((meta["cols"], meta["rows"]), "auto")
    job = node("node", "--x", "480", "--y", "60", "create", name, "-t", "image",
               "-s", "model=General Image 3", "-s", "modeType=image2image",
               "-s", "resolution=2K", "-s", "thinking=HIGH", "-s", "outputType=png",
               "-s", "ratio="+ratio, "--left", keys[0], "--left", keys[1], "--prompt", text)
    (out / "job.key").write_text(job, encoding="utf-8")
    print(f"General Image 3 生成中 {job}", flush=True)
    result = libtv(a.group, "node", job, "--run")
    url = result["data"]["url"][0]
    urllib.request.urlretrieve(url, out / "result.png")
    return out / "result.png"


def extract(path, meta):
    image = Image.open(path).convert("RGBA")
    sx = image.width / (256 * meta["cols"])
    sy = image.height / (256 * meta["rows"])
    if abs(sx/sy - 1) > .05:
        raise ValueError("生成图宽高比与参考网格不符")
    sprites = []
    for i, (x, y, right, bottom) in enumerate(meta["slots"]):
        tile = image.crop((round((x+9)*sx), round((y+9)*sy),
                           round((right-9)*sx), round((bottom-9)*sy)))
        tile = foreground(tile)
        box = tile.getbbox()
        if not box or box[3]-box[1] < tile.height*.16 or min(box[:2]) == 0 or (
                box[2] == tile.width or box[3] == tile.height):
            raise ValueError(f"第 {i+1} 帧为空或触边，请检查生成图布局和红框")
        sprites.append((tile, box))
    # Use one transform for the whole action, preserving lunges and airborne frames.
    foot = max(box[3] for _, box in sprites)
    scale = meta["native_height"] / max(b[3]-b[1] for _, b in sprites)
    frames = []
    for tile, box in sprites:
        sprite = tile.crop(box)
        size = tuple(max(1, round(n * scale)) for n in sprite.size)
        x = round(32 + (box[0] - tile.width/2) * scale)
        y = round(meta["baseline"] + (box[1] - foot) * scale)
        if x < 0 or y < 0 or x+size[0] > 64 or y+size[1] > 65:
            raise ValueError("还原角色高度后超出 64×64 画布，请检查原帧与生成图")
        frame = Image.new("RGBA", (64, 64))
        frame.paste(sprite.resize(size, NEAREST), (x, min(y, 64-size[1])))
        frames.append(frame)
    return frames


def export(frames, out, fps):
    strip = Image.new("RGBA", (64*len(frames), 64))
    preview = []
    for i, frame in enumerate(frames):
        frame.save(out / f"frame_{i:02d}.png")
        strip.paste(frame, (64*i, 0))
        bg = Image.new("RGB", (64, 64), "#dae1eb")
        bg.paste(frame, mask=frame)
        preview.append(bg.resize((384, 384), NEAREST))
    strip.save(out / "strip.png")
    preview[0].save(out / "preview.gif", save_all=True, append_images=preview[1:],
                    duration=round(1000/fps), loop=0, disposal=2)
    print(f"已导出 {len(frames)} 帧至 {out}")


def main():
    a = args()
    source = a.pose_dir or ACTIONS / a.action
    files = sorted(source.glob("frame_*.png"), key=lambda f: int(f.stem.split("_")[-1]))
    if not 1 <= len(files) <= 16:
        raise ValueError(f"{source} 需要 1–16 张 frame_*.png")
    poses = [Image.open(f).convert("RGBA") for f in files]
    if any(im.size != (64, 64) or not im.getbbox() for im in poses):
        raise ValueError("动作参考必须为非空的 64×64 透明帧")
    label = a.sheet.stem if a.sheet else "mannequin"
    out = (a.out or ROOT / "tools/weapon_equip/samples" / label /
           (a.action + datetime.now().strftime("_%Y%m%d_%H%M%S_%f"))).resolve()
    if out.exists() and any(out.iterdir()):
        raise ValueError(f"输出目录非空，请选择新目录：{out}")
    out.mkdir(parents=True, exist_ok=True)
    print(f"输出目录 {out}", flush=True)
    if not a.sheet:
        export(poses, out, a.fps)
        return
    meta = pack(a, poses, out)
    hint = a.hint or HINTS[a.action]
    (out / "layout.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    (out / "prompt.txt").write_text(prompt(meta, hint, "SHEET", "GUIDE"), encoding="utf-8")
    if a.prepare_only:
        return
    result = a.result or generate(a, meta, out, hint)
    export(extract(result, meta), out, a.fps)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, OSError, KeyError, IndexError) as exc:
        sys.exit(f"生成失败：{exc}")
