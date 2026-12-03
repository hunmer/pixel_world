"""
Generate reusable grid-constraint templates for Seedream 5.5 / LibTV workflows.

Modes:
  - 3x3-2head: 1920x1080 transparent RGBA 3x3 grid (9 cells x 3 SIDE/FRONT/BACK sub-boxes)
               with compact 2-head chibi sub-boxes and top/chin/foot alignment ticks.
  - proportion-4scale: 1920x1080 8H/6H/3H/2H proportion boxes with outside head-unit
                       ticks, Chinese/English anatomical labels, and joint-color legend.
"""

import argparse
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


def load_font(size: int, cjk: bool = False):
    candidates = (
        [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf", "arial.ttf"]
        if cjk
        else ["arial.ttf", r"C:\Windows\Fonts\msyh.ttc"]
    )
    for fp in candidates:
        try:
            return ImageFont.truetype(fp, size)
        except Exception:
            continue
    return ImageFont.load_default()


def build_3x3_2head(out_path: Path):
    TW, TH = 1920, 1080
    canvas = Image.new("RGBA", (TW, TH), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    font_cell = load_font(20)
    font_sub = load_font(14)

    margin_x, margin_y = 48, 36
    gap_x, gap_y = 36, 36
    cell_w = (TW - 2 * margin_x - 2 * gap_x) // 3
    cell_h = (TH - 2 * margin_y - 2 * gap_y) // 3

    sub_pad_x, sub_gap = 14, 12
    sub_top, sub_bot = 52, 48
    sub_w = (cell_w - 2 * sub_pad_x - 2 * sub_gap) // 3
    sub_h = cell_h - sub_top - sub_bot
    sub_labels = ["SIDE", "FRONT", "BACK"]

    for r in range(3):
        for c in range(3):
            idx = r * 3 + c + 1
            cx0 = margin_x + c * (cell_w + gap_x)
            cy0 = margin_y + r * (cell_h + gap_y)
            draw.rectangle([cx0, cy0, cx0 + cell_w, cy0 + cell_h], outline=(70, 110, 175, 255), width=3)
            draw.text((cx0 + 12, cy0 + 8), f"#{idx}", fill=(50, 85, 145, 255), font=font_cell)
            for v in range(3):
                sx0 = cx0 + sub_pad_x + v * (sub_w + sub_gap)
                sy0 = cy0 + sub_top
                sx1 = sx0 + sub_w
                sy1 = sy0 + sub_h
                draw.rectangle([sx0, sy0, sx1, sy1], outline=(160, 175, 195, 255), width=2)
                for frac in (0.12, 0.52, 0.92):
                    ty = sy0 + int(sub_h * frac)
                    draw.line([(sx0, ty), (sx0 + 10, ty)], fill=(210, 120, 100, 220), width=2)
                    draw.line([(sx1 - 10, ty), (sx1, ty)], fill=(210, 120, 100, 220), width=2)
                draw.text((sx0 + sub_w // 2 - 20, sy1 + 6), sub_labels[v], fill=(110, 120, 135, 255), font=font_sub)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    print(f"Saved 3x3 2-head transparent template: {out_path} ({TW}x{TH}, sub={sub_w}x{sub_h})")


def build_proportion_4scale(out_path: Path):
    TW, TH = 1920, 1080
    canvas = Image.new("RGB", (TW, TH), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    font_title = load_font(26, cjk=True)
    font_sub = load_font(18, cjk=True)
    font_lbl = load_font(16, cjk=True)
    font_legend = load_font(18, cjk=True)

    draw.text(
        (48, 22),
        "CHARACTER PROPORTION & JOINT-COLOR MANNEQUIN GUIDE (8H / 6H / 3H / 2H CHIBI)",
        fill=(30, 40, 55),
        font=font_title,
    )

    legend = [
        ("头 Head", (242, 214, 179)),
        ("胸腔 Chest", (93, 169, 233)),
        ("骨盆 Pelvis", (59, 89, 152)),
        ("手臂 Arms", (72, 201, 176)),
        ("上肢关节 Arm Joints", (243, 156, 18)),
        ("腿部 Legs", (155, 89, 182)),
        ("下肢关节 Leg Joints", (231, 76, 60)),
        ("手脚 Hands/Feet", (244, 208, 63)),
    ]
    lx, ly = 48, 64
    for text, col in legend:
        draw.rectangle([lx, ly + 3, lx + 18, ly + 21], fill=col, outline=(60, 60, 60), width=1)
        draw.text((lx + 24, ly), text, fill=(50, 55, 65), font=font_legend)
        lx += 24 + int(draw.textlength(text, font=font_legend)) + 26

    y_ground = 1000
    draw.line([(36, y_ground), (TW - 36, y_ground)], fill=(80, 90, 105), width=3)

    specs = [
        (
            "八头身 (8-HEAD)", 140, 260, 800, 8, (55, 110, 185),
            [
                (0.0, "头顶 Top"),
                (1 / 8, "下巴 Chin"),
                (2 / 8, "胸/肩 Chest"),
                (3 / 8, "腰/肘 Waist"),
                (4 / 8, "胯/腕 Pelvis"),
                (6 / 8, "膝盖 Knee"),
                (8 / 8, "脚底 Feet"),
            ],
        ),
        (
            "六头身 (6-HEAD)", 610, 260, 660, 6, (45, 145, 130),
            [
                (0.0, "头顶 Top"),
                (1 / 6, "下巴 Chin"),
                (2 / 6, "胸/腰 Chest"),
                (3 / 6, "胯/腕 Pelvis"),
                (4.5 / 6, "膝盖 Knee"),
                (6 / 6, "脚底 Feet"),
            ],
        ),
        (
            "三头身 (3-HEAD CHIBI)", 1080, 250, 480, 3, (215, 125, 45),
            [
                (0.0, "头顶 Top"),
                (1 / 3, "下巴/颈 Chin"),
                (2 / 3, "胯/手腕 Pelvis"),
                (2.5 / 3, "膝盖 Knee"),
                (3 / 3, "脚底 Feet"),
            ],
        ),
        (
            "二头身 (2-HEAD CHIBI)", 1530, 240, 360, 2, (205, 75, 75),
            [
                (0.0, "头顶 Top"),
                (0.5, "下巴/肩 Chin"),
                (0.75, "胯/膝 Pelvis"),
                (1.0, "脚底 Feet"),
            ],
        ),
    ]

    for title, bx, bw, bh, heads, col, annots in specs:
        by0 = y_ground - bh
        tw = draw.textlength(title, font=font_sub)
        draw.text((bx + (bw - tw) / 2, by0 - 34), title, fill=col, font=font_sub)
        draw.rectangle([bx, by0, bx + bw, y_ground], outline=col, width=4)
        for k in range(1, heads):
            hy = by0 + int(bh * k / heads)
            for dx in range(bx + 8, bx + bw - 8, 14):
                draw.line([(dx, hy), (min(dx + 7, bx + bw - 8), hy)], fill=(210, 218, 228), width=2)
        for k in range(heads):
            hy_mid = by0 + int(bh * (k + 0.5) / heads)
            draw.text((bx - 36, hy_mid - 10), f"{k + 1}H", fill=(120, 130, 145), font=font_lbl)
            hy_top = by0 + int(bh * k / heads)
            draw.line([(bx - 12, hy_top), (bx, hy_top)], fill=col, width=2)
        for frac, label in annots:
            ay = by0 + int(bh * frac)
            draw.line([(bx + bw, ay), (bx + bw + 22, ay)], fill=col, width=2)
            draw.text((bx + bw + 28, ay - 10), label, fill=(45, 50, 60), font=font_lbl)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    print(f"Saved 4-scale proportion template: {out_path} ({TW}x{TH})")


def main():
    parser = argparse.ArgumentParser(description="Build grid-guided layout templates for LibTV")
    parser.add_argument("--mode", choices=["3x3-2head", "proportion-4scale"], required=True)
    parser.add_argument("--out", required=True, help="Output PNG path")
    args = parser.parse_args()

    out = Path(args.out)
    if args.mode == "3x3-2head":
        build_3x3_2head(out)
    else:
        build_proportion_4scale(out)


if __name__ == "__main__":
    main()
