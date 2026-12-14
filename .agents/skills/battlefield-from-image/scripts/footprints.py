"""Resolve source footprints and mirror game-archive/shared/footprint.mjs."""
from math import ceil, floor


def rectangle(w, h):
    return [[x, y] for y in range(h) for x in range(w)]


def normalize(fp):
    if not isinstance(fp, dict):
        raise ValueError("缺少建筑 footprint")
    mask = fp.get("mask")
    if "mask" in fp:
        if ("cells" in fp or not isinstance(mask, list) or not mask
                or any(not isinstance(row, str) or len(row) != len(mask[0])
                       or set(row) - set("#.") for row in mask)):
            raise ValueError("mask 必须是等宽的 #/. 行，不能与 cells 并用")
        size = len(mask[0]), len(mask)
        if (fp.get("w", size[0]), fp.get("h", size[1])) != size:
            raise ValueError("mask 尺寸与占地不符")
        fp = dict(w=size[0], h=size[1], cells=[[x, y] for y, row in enumerate(mask)
                                              for x, char in enumerate(row) if char == "#"])
    w, h = fp.get("w"), fp.get("h")
    if any(type(n) is not int or not 1 <= n <= 8 for n in (w, h)):
        raise ValueError("占地宽高必须为 1 到 8 的整数")
    result = dict(w=w, h=h)
    if "cells" in fp:
        cells = fp["cells"]
        if not isinstance(cells, list) or not cells:
            raise ValueError("至少保留一个占地格")
        seen = set()
        for cell in cells:
            if not isinstance(cell, list) or len(cell) != 2 or any(type(v) is not int for v in cell):
                raise ValueError("占地格必须是整数坐标 [x,y]")
            x, y = cell
            if not (-2 <= x < w+2 and -2 <= y < h+2) or (x, y) in seen:
                raise ValueError(f"占地格重复或外扩超过两格 {cell}")
            seen.add((x, y))
        result["cells"] = cells
    return result


def resolved_base(render):
    fp = normalize(render["footprint"])
    w, h = fp["w"], fp["h"]
    if (render.get("interior") or {}).get("enabled"):
        if "cells" in fp and sorted(fp["cells"]) != sorted(rectangle(w, h)):
            raise ValueError("室内及桥梁保留完整矩形，请用 interior.rows 设置通道")
    return fp


def initialize(render, sheet, calibrated):
    fp = resolved_base(render)
    w, h = fp["w"], fp["h"]
    if (render.get("interior") or {}).get("enabled"):
        return fp
    if "cells" in fp or not calibrated or sheet.size != (2048, 512) or "A" not in sheet.getbands():
        return fp

    # Only test the near rim of dir0. Back-facing silhouettes include roofs.
    import numpy as np
    alpha = np.asarray(sheet.getchannel("A"))[:, :512]
    if render["ground_width_px"] <= 0 or render["scale"] <= 0:
        raise ValueError("建筑地面宽度与绘制缩放必须大于零")
    step = render["ground_width_px"] / ((w + h) * render["scale"])
    pivot = render["pivot"]
    extra = []
    for y in range(h+2):
        for x in range(w+2):
            u, v = x - (w-1)/2, y - (h-1)/2
            if (x < w and y < h) or u + v < 1:
                continue
            cx = pivot["x"] * 512 + (u-v)*step
            cy = pivot["y"] * 512 + (u+v)*step/2
            # Sample a diamond. Off-frame pixels count as transparent.
            ys = slice(max(0, floor(cy-step/2)), min(512, max(0, ceil(cy+step/2))))
            xs = slice(max(0, floor(cx-step)), min(512, max(0, ceil(cx+step))))
            yy, xx = np.ogrid[ys, xs]
            inside = abs(xx-cx) + 2*abs(yy-cy) < step
            coverage = np.count_nonzero(inside & (alpha[ys, xs] > 150)) / step**2
            # Require strong contact at the rim before extending one more cell.
            rim = (x == w and y < h) or (y == h and x < w)
            connected = [x-1, y] in extra or [x, y-1] in extra
            if (rim and coverage >= .60) or (connected and coverage >= .36):
                extra.append([x, y])
    if extra:
        fp["cells"] = rectangle(w, h) + extra
    return fp


def occupied(render, entry):
    fp = resolved_base(render)
    w, h = fp["w"], fp["h"]
    r, scale = entry.get("rotation", 0), entry.get("scale", 1)
    if type(r) is not int or r not in range(4) or type(scale) not in (int, float) or not .5 <= scale <= 4:
        raise ValueError("建筑朝向或缩放无效")
    sw, sh = ceil(w*scale), ceil(h*scale)
    interior = render.get("interior") or {}
    mask = interior.get("rows", []) if interior.get("enabled") else ["#"*w]*h
    if len(mask) != h or any(len(row) != w for row in mask):
        raise ValueError("室内尺寸与占地不符")
    result = {}
    for x, y in fp.get("cells", rectangle(w, h)):
        blocked = not interior.get("enabled") or mask[y][x] not in ".D"
        for j in range(floor(y*sh/h), ceil((y+1)*sh/h)):
            for i in range(floor(x*sw/w), ceil((x+1)*sw/w)):
                dx, dy = ((i, j), (sh-1-j, i), (sw-1-i, sh-1-j), (j, sw-1-i))[r]
                pos = entry["x"] + dx, entry["y"] + dy
                result[pos] = blocked or result.get(pos, False)
    return result
