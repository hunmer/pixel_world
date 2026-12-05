# -*- coding: utf-8 -*-
"""从 turnarounds 三视图中裁出最左侧半身人物，输出透明 PNG。

源图已带正确 alpha（黑底/条纹只是预览伪影），流程：
  1. alpha>128 列投影 -> 找人物段，取最左段
  2. 按该段裁剪，再按 alpha>0 包围盒 trim（保留半透明边缘，pad 2px）
  3. 边缘黑晕清理：紧贴透明区的深色低 alpha 边缘保持原样（不过度处理）
  4. 存 busts/<name>-半身.png
"""
import glob
import os

import numpy as np
from PIL import Image

SRC_DIR = r"E:\pixel_world\gen\new\turnarounds"
OUT_DIR = os.path.join(SRC_DIR, "busts")
os.makedirs(OUT_DIR, exist_ok=True)


def leftmost_bust(arr: np.ndarray):
    fg = arr[..., 3] > 128
    colsum = fg.sum(axis=0)
    thr = 0.02 * fg.shape[0]
    occupied = colsum >= thr
    segs = []
    x = 0
    while x < len(occupied):
        if occupied[x]:
            s = x
            while x < len(occupied) and occupied[x]:
                x += 1
            segs.append((s, x))
        else:
            x += 1
    segs = [s for s in segs if s[1] - s[0] > 100]
    if not segs:
        return None, segs
    s0, s1 = segs[0]
    crop = arr[:, s0:s1]
    # trim 到 alpha>0 包围盒
    ys, xs = np.where(crop[..., 3] > 0)
    if len(ys) == 0:
        return None, segs
    pad = 2
    y0 = max(0, ys.min() - pad); y1 = min(crop.shape[0], ys.max() + 1 + pad)
    x0 = max(0, xs.min() - pad); x1 = min(crop.shape[1], xs.max() + 1 + pad)
    return crop[y0:y1, x0:x1], segs


files = sorted(glob.glob(os.path.join(SRC_DIR, "*-三视图.webp")))
print(f"共 {len(files)} 张")
for path in files:
    name = os.path.splitext(os.path.basename(path))[0].replace("-三视图", "")
    arr = np.asarray(Image.open(path).convert("RGBA"))
    bust, segs = leftmost_bust(arr)
    if bust is None:
        print(f"[跳过] {name}: 未找到人物段 segs={segs}")
        continue
    out = os.path.join(OUT_DIR, f"{name}-半身.png")
    Image.fromarray(bust).save(out, optimize=True)
    h, w = bust.shape[:2]
    print(f"[OK] {name}: 段={segs} -> {w}x{h}  {out}")
print("done")
