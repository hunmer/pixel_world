#!/usr/bin/env python3
"""Compose the 'naive prompt vs skill' comparison sheets for the demo video.

  python -I tools/make_compare.py --demo . --sheet inputs/sheet/sheet.jpeg

Every sprite is bottom-aligned and drawn at the same standing height, so scale,
outline weight and shading can be compared directly. The head row crops the top
62% of each sprite and zooms all columns by the same factor.
"""
from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT = "/System/Library/Fonts/Hiragino Sans GB.ttc"
REG, BOLD = 0, 2  # face indices inside the .ttc
INK, MUTED, RULE, ACCENT = (32, 32, 36), (110, 110, 118), (214, 214, 220), (0, 104, 220)


def fit_h(im: Image.Image, h: float, scale: float = 1.0) -> Image.Image:
    """Resize so the sprite stands `h * scale` tall in the layout (`scale` > 1 zooms in)."""
    f = h / im.height * scale
    return im.resize((max(1, round(im.width * f)), max(1, round(im.height * f))), Image.LANCZOS)


def text(d: ImageDraw.ImageDraw, xy, s: str, size: int, *, bold: bool = False, fill=INK, leading=1.35) -> float:
    font = ImageFont.truetype(FONT, size, index=BOLD if bold else REG)
    x, y = xy
    for line in s.split("\n"):
        d.text((x, y), line, font=font, fill=fill, anchor="ma")
        y += size * leading
    return y


def row(d: ImageDraw.ImageDraw, canvas: Image.Image, y: float, items, gap: float, W: int, head: int = 44) -> float:
    """items: (image, header, caption[, accent]). Header, bottom-aligned image, caption. Returns y below."""
    stand = max(im.height for im, *_ in items)
    total = sum(im.width for im, *_ in items) + gap * (len(items) - 1)
    x = (W - total) // 2
    y_img = y + head * 1.35 + 18
    y_end = y_img + stand
    for it in items:
        im, header, caption = it[:3]
        accent = it[3] if len(it) > 3 else INK
        cx = x + im.width // 2
        text(d, (cx, y), header, head, bold=True, fill=accent)
        canvas.paste(im, (int(x), int(y_img + stand - im.height)), im)
        if caption:
            y_end = max(y_end, text(d, (cx, y_img + stand + 20), caption, 31, fill=MUTED) - 31 * 0.35)
        x += im.width + gap
    return y_end


def zoom_top(im: Image.Image, frac: float, zoom: float) -> Image.Image:
    """Crop the top `frac` of a sprite and enlarge it by `zoom` (same factor for every column)."""
    c = im.crop((0, 0, im.width, int(im.height * frac)))
    return c.resize((round(c.width * zoom), round(c.height * zoom)), Image.LANCZOS)


def rule(d: ImageDraw.ImageDraw, W: int, y: float, pad: float = 70) -> None:
    d.line([(pad, y), (W - pad, y)], fill=RULE, width=2)


def load(p: Path) -> Image.Image:
    return Image.open(p).convert("RGBA")


def figure_sprites(demo: Path, ref_override: dict | None = None, W: int = 2800, stand: int = 840) -> Image.Image:
    ref_override = ref_override or {}
    skill, base = demo / "skill", demo / "baseline"
    canvas = Image.new("RGB", (W, 3600), "white")
    d = ImageDraw.Draw(canvas)
    y = text(d, (W // 2, 64), "直出 vs Skill：同一个角色、同一个模型、同样的两张输入图", 58, bold=True)
    y = text(d, (W // 2, y + 6), "Lib Image 2.6 Pro · 2K · 标准画质 · 3:4 · 各生成 1 张，未挑选", 33, fill=MUTED) + 46

    char = fit_h(load(demo / "inputs" / "char.png"), 560)
    sheet = fit_h(load(demo / "inputs" / "sheet" / "sheet.jpeg"), 560)
    d.text((W // 2, y + 42 * 1.35 + 18 + 280), "→", font=ImageFont.truetype(FONT, 120, index=REG), fill=RULE, anchor="mm")
    y = row(d, canvas, y, [
        (char, "输入① 原角色", "7 头身立绘"),
        (sheet, "输入② 目标风格图集", "3×3，白底手绘 Q 版"),
    ], gap=420, W=W, head=42) + 56
    rule(d, W, y)
    y += 64

    refs = [fit_h(load(ref_override.get(s, skill / f"ref_{s}_rgba.png")), stand) for s in ("2_2", "3_3")]
    items = [
        (refs[0], "图集原版角色", ""),
        (fit_h(load(base / "sc1206_baseline_sprite_rgba.png"), stand), "直出",
         "一句提示词 + 两张参考图\n裙子保留了原画的排线阴影\n眼睛偏小，没对上图集的闪瞳", (170, 40, 40)),
        (fit_h(load(skill / "sc1206_elf_sprite_rgba.png"), stand), "Skill",
         "两阶段 + 红框填空\n平涂赛璐璐，排线消失\n个头与邻居对齐；眼睛仍偏小", ACCENT),
        (refs[1], "图集原版角色", ""),
    ]
    y = row(d, canvas, y, items, gap=190, W=W) + 40
    rule(d, W, y)
    y += 58

    y = text(d, (W // 2, y), "头部放大（四列同一缩放比例）", 42, bold=True) + 6
    zoom = 1.2  # hats and hoods push the chin past 50% of the sprite, so crop 62%
    heads = [zoom_top(im, 0.62, zoom) for im, *_ in items]
    y = row(d, canvas, y, [(h, "", "") for h in heads], gap=90, W=W, head=24)
    return canvas.crop((0, 0, W, int(y) + 70))


def figure_sheet(demo: Path, W: int = 3200, stand: int = 1240) -> Image.Image:
    canvas = Image.new("RGB", (W, 2400), "white")
    d = ImageDraw.Draw(canvas)
    y = text(d, (W // 2, 64), "红框参考图 → 填空结果", 58, bold=True) + 40
    items = [
        (fit_h(load(demo / "skill" / "ref_box.png"), stand), "① 腾出一格，画红框", "make_slot_ref.py（本地脚本）", MUTED),
        (fit_h(load(demo / "skill" / "sc1206_elf.png"), stand), "② Skill 填空结果", "Seedream 5.5 压比例 → Lib Image 2.6 Pro 填空", ACCENT),
        (fit_h(load(demo / "baseline" / "sc1206_baseline.png"), stand), "直出（不用 Skill）", "同一模型、同样的两张输入图", (170, 40, 40)),
    ]
    y = row(d, canvas, y, items, gap=150, W=W)
    return canvas.crop((0, 0, W, int(y) + 70))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--demo", required=True)
    ap.add_argument(
        "--ref22", default="", help="Optional replacement for skill/ref_2_2_rgba.png (a wider re-extraction that keeps the hat top)."
    )
    a = ap.parse_args()
    demo = Path(a.demo)
    ref_override = {"2_2": Path(a.ref22)} if a.ref22 else {}
    for name, im in (
        ("compare_sprites.png", figure_sprites(demo, ref_override)),
        ("compare_sheet.png", figure_sheet(demo)),
    ):
        im.save(demo / name, optimize=True)
        print(name, im.size)
