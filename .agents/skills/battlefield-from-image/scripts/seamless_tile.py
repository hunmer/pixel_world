#!/usr/bin/env python3
"""Convert an isolated isometric cube PNG (with outer outline / bevel / vignette)
into a seamless-tileable isometric cube PNG (128x128 RGBA) whose top face tiles
seamlessly in 2D (U & V) and whose left/right side faces tile seamlessly horizontally.

Can be used standalone or imported by build_battlefield_json.py.
"""
from __future__ import annotations

import math
import numpy as np
from PIL import Image


def _detect_iso_faces(rgba: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray] | None:
    """Detect the inner top, right, and left faces of an isometric cube PNG,
    inset away from outer dark outlines and bevel seams."""
    h, w, _ = rgba.shape
    alpha = rgba[:, :, 3]
    ys, xs = np.where(alpha >= 128)
    if len(xs) == 0:
        return None
    left, right = int(xs.min()), int(xs.max())
    top, bottom = int(ys.min()), int(ys.max())
    span = right - left
    if span < 12 or len(xs) >= 0.85 * (span + 1) * (bottom - top + 1):
        return None

    # Find outer left/right corner y coordinates
    probe = max(2, int(round(span * 0.04)))
    lx, rx = left + probe, right - probe
    ly_arr = np.where(alpha[:, lx] >= 128)[0]
    ry_arr = np.where(alpha[:, rx] >= 128)[0]
    if len(ly_arr) == 0 or len(ry_arr) == 0:
        return None
    ly = int(ly_arr.min())
    ry = int(ry_arr.min())
    cx = (left + right) * 0.5
    back_y = float(top)
    front_y = float(ly + ry) - back_y
    if not (ly > back_y and ry > back_y and front_y < bottom - 2):
        return None

    side_depth = float(bottom) - front_y
    back = np.array([cx, back_y], dtype=np.float64)
    l_pt = np.array([float(left), float(ly)], dtype=np.float64)
    r_pt = np.array([float(right), float(ry)], dtype=np.float64)
    front = np.array([cx, front_y], dtype=np.float64)
    down = np.array([0.0, side_depth], dtype=np.float64)

    top_quad = np.stack([back, r_pt, front, l_pt])
    right_quad = np.stack([front, r_pt, r_pt + down, front + down])
    left_quad = np.stack([l_pt, front, front + down, l_pt + down])
    return top_quad, right_quad, left_quad


def _sample_quad(rgba: np.ndarray, quad: np.ndarray, size: int, margin_u: float, margin_v: float) -> np.ndarray:
    """Bilinearly sample an inset region of a quad (a, b, c, d) into a (size, size, 3) float array."""
    h, w, _ = rgba.shape
    rgb = rgba[:, :, :3].astype(np.float64)
    alpha = rgba[:, :, 3]
    a, b, c, d = quad

    us = np.linspace(margin_u, 1.0 - margin_u, size)
    vs = np.linspace(margin_v, 1.0 - margin_v, size)
    uu, vv = np.meshgrid(us, vs)

    sx = (a[0] * (1 - uu) + b[0] * uu) * (1 - vv) + (d[0] * (1 - uu) + c[0] * uu) * vv
    sy = (a[1] * (1 - uu) + b[1] * uu) * (1 - vv) + (d[1] * (1 - uu) + c[1] * uu) * vv

    ix = np.clip(np.round(sx).astype(int), 0, w - 1)
    iy = np.clip(np.round(sy).astype(int), 0, h - 1)
    out = rgb[iy, ix]

    # Pull any stray transparent pixel toward quad center
    bad = alpha[iy, ix] < 128
    if np.any(bad):
        center = quad.mean(axis=0)
        cx, cy = int(np.clip(round(center[0]), 0, w - 1)), int(np.clip(round(center[1]), 0, h - 1))
        out[bad] = rgb[cy, cx]
    return out


def _flatten_low_freq_lighting(tex: np.ndarray, strength: float = 0.75) -> np.ndarray:
    """Remove per-tile directional gradient / edge vignette so edges match in brightness & tint,
    while preserving crisp pixel-art micro-detail."""
    h, w, c = tex.shape
    # Fit a smooth 2D quadratic illumination plane per channel: a0 + a1*x + a2*y + a3*x^2 + a4*y^2 + a5*x*y
    xs = np.linspace(-1.0, 1.0, w)
    ys = np.linspace(-1.0, 1.0, h)
    xx, yy = np.meshgrid(xs, ys)
    design = np.stack([
        np.ones_like(xx), xx, yy, xx * xx, yy * yy, xx * yy
    ], axis=-1).reshape(-1, 6)

    out = tex.copy()
    for ch in range(c):
        vals = tex[:, :, ch].reshape(-1)
        mean_val = float(vals.mean())
        coeffs, *_ = np.linalg.lstsq(design, vals, rcond=None)
        trend = (design @ coeffs).reshape(h, w)
        out[:, :, ch] = tex[:, :, ch] - strength * (trend - mean_val)
    return np.clip(out, 0.0, 255.0)


def _make_seamless_2d(tex: np.ndarray) -> np.ndarray:
    """Make a (S, S, 3) texture tile seamlessly in both U and V using toroidal diamond crossfade.
    Preserves crisp pixel detail in the center and blends smoothly across wrapped boundaries."""
    s = tex.shape[0]
    shifted = np.roll(np.roll(tex, s // 2, axis=0), s // 2, axis=1)

    # Smooth cosine-bell mask: 1.0 at center, 0.0 at all 4 edges (so boundary comes from shifted center)
    coords = (np.arange(s) + 0.5) / s
    # Distance to nearest edge in [0, 0.5]
    wx = np.sin(math.pi * coords) ** 2
    wy = np.sin(math.pi * coords) ** 2
    w_orig = np.outer(wy, wx)
    w_shift = np.roll(np.roll(w_orig, s // 2, axis=0), s // 2, axis=1)
    weight = w_orig / np.maximum(w_orig + w_shift, 1e-6)

    # Sharpen transition slightly so pixel-art crisper features stay punchy instead of ghosting
    weight = np.clip((weight - 0.5) * 1.6 + 0.5, 0.0, 1.0)
    weight = weight * weight * (3.0 - 2.0 * weight)

    blended = tex * weight[:, :, None] + shifted * (1.0 - weight[:, :, None])
    return np.clip(blended, 0.0, 255.0)


def _make_seamless_1d_horizontal(tex: np.ndarray) -> np.ndarray:
    """Make a side-face texture tile seamlessly along U (horizontal) while keeping top-to-bottom stratification."""
    h, w, _ = tex.shape
    shifted = np.roll(tex, w // 2, axis=1)
    coords = (np.arange(w) + 0.5) / w
    w_orig = np.sin(math.pi * coords) ** 2
    w_shift = np.roll(w_orig, w // 2)
    weight = w_orig / np.maximum(w_orig + w_shift, 1e-6)
    weight = np.clip((weight - 0.5) * 1.6 + 0.5, 0.0, 1.0)
    weight = weight * weight * (3.0 - 2.0 * weight)
    blended = tex * weight[None, :, None] + shifted * (1.0 - weight[None, :, None])
    return np.clip(blended, 0.0, 255.0)


def _quantize_pixel_palette(tex: np.ndarray, reference: np.ndarray, colors: int = 24) -> np.ndarray:
    """Snap blended colors back to the tile's crisp pixel-art palette so no blurry anti-aliased haze remains."""
    ref_img = Image.fromarray(np.clip(reference, 0, 255).astype(np.uint8), "RGB")
    pal_img = ref_img.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    pal_rgb = np.array(pal_img.getpalette()[: colors * 3], dtype=np.float64).reshape(-1, 3)
    flat = tex.reshape(-1, 3)
    # Nearest palette color (Euclidean in RGB)
    dists = ((flat[:, None, :] - pal_rgb[None, :, :]) ** 2).sum(axis=2)
    nearest = pal_rgb[np.argmin(dists, axis=1)]
    # Mix 65% palette-snapped + 35% continuous to keep subtle seamless gradients without banding
    out = nearest.reshape(tex.shape) * 0.65 + tex * 0.35
    return np.clip(out, 0.0, 255.0)


def _bake_iso_cube(top_tex: np.ndarray, right_tex: np.ndarray, left_tex: np.ndarray, out_size: int = 128) -> Image.Image:
    """Bake seamless top, right, and left faces into a clean, outline-free 128x128 isometric cube PNG.
    Matches the exact 2:1 diamond geometry expected by both Godot (32x26 scaled) and terrainOverrides.ts."""
    # Use a 32x32 logical pixel grid (scaled 4x to 128x128 with NEAREST for razor-sharp pixel art)
    # In 32x32: top diamond spans x in [0..31], y in [3..18] (32w x 16h), sides drop 10px to y=28.
    s = 32
    top_s = np.array(Image.fromarray(top_tex.astype(np.uint8)).resize((32, 32), Image.LANCZOS), dtype=np.uint8)
    right_s = np.array(Image.fromarray(right_tex.astype(np.uint8)).resize((32, 20), Image.LANCZOS), dtype=np.uint8)
    left_s = np.array(Image.fromarray(left_tex.astype(np.uint8)).resize((32, 20), Image.LANCZOS), dtype=np.uint8)

    # Render directly at out_size (128x128) with crisp 4x4 texels (no dark outline, clean diamond silhouette)
    canvas = np.zeros((out_size, out_size, 4), dtype=np.uint8)
    # Geometry in out_size coordinates:
    # Center cx = 64, back_y = 12, left=(4, 42), right=(124, 42), front=(64, 72), side_depth=40 -> bottom=112
    # Wait: use exact 2:1 integer proportions: half_w = 60, half_h = 30, side_h = 38
    cx = out_size * 0.5        # 64.0
    half_w = out_size * 0.46875  # 60.0 -> x in [4, 124]
    half_h = half_w * 0.5      # 30.0 -> diamond height = 60
    back_y = out_size * 0.125  # 16.0 -> back=(64,16), left=(4,46), right=(124,46), front=(64,76)
    front_y = back_y + 2.0 * half_h  # 76.0
    side_h = out_size * 0.296875     # 38.0 -> bottom=114.0

    yy, xx = np.meshgrid(np.arange(out_size) + 0.5, np.arange(out_size) + 0.5, indexing="ij")

    # 1. Top diamond: back=(cx, back_y), right=(cx+half_w, back_y+half_h), front=(cx, front_y), left=(cx-half_w, back_y+half_h)
    # Parametric (u, v) in [0, 1]^2:
    # x = cx + (u - v) * half_w
    # y = back_y + (u + v) * half_h
    dx = (xx - cx) / half_w
    dy = (yy - back_y) / half_h
    u_top = 0.5 * (dy + dx)
    v_top = 0.5 * (dy - dx)
    m_top = (u_top >= 0.0) & (u_top <= 1.0) & (v_top >= 0.0) & (v_top <= 1.0)

    # Sample 16x16 crisp pixel grid for authentic retro pixel-art look
    ts = top_s.shape[0]
    iu = np.clip((u_top[m_top] * ts).astype(int), 0, ts - 1)
    iv = np.clip((v_top[m_top] * ts).astype(int), 0, ts - 1)
    canvas[m_top, :3] = top_s[iv, iu]
    canvas[m_top, 3] = 255

    # 2. Left face: l=(cx-half_w, back_y+half_h) -> front=(cx, front_y), extending down by side_h
    # u in [0, 1] from left to front: x = (cx - half_w) + u * half_w
    # top_edge_y(u) = (back_y + half_h) + u * half_h
    u_left = (xx - (cx - half_w)) / half_w
    top_edge_l = (back_y + half_h) + u_left * half_h
    v_left = (yy - top_edge_l) / side_h
    m_left = (~m_top) & (u_left >= 0.0) & (u_left <= 1.0) & (v_left >= 0.0) & (v_left <= 1.0)
    ls_h, ls_w, _ = left_s.shape
    il_u = np.clip((u_left[m_left] * ls_w).astype(int), 0, ls_w - 1)
    il_v = np.clip((v_left[m_left] * ls_h).astype(int), 0, ls_h - 1)
    canvas[m_left, :3] = left_s[il_v, il_u]
    canvas[m_left, 3] = 255

    # 3. Right face: front=(cx, front_y) -> r=(cx+half_w, back_y+half_h), extending down by side_h
    u_right = (xx - cx) / half_w
    top_edge_r = front_y - u_right * half_h
    v_right = (yy - top_edge_r) / side_h
    m_right = (~m_top) & (~m_left) & (u_right >= 0.0) & (u_right <= 1.0) & (v_right >= 0.0) & (v_right <= 1.0)
    rs_h, rs_w, _ = right_s.shape
    ir_u = np.clip((u_right[m_right] * rs_w).astype(int), 0, rs_w - 1)
    ir_v = np.clip((v_right[m_right] * rs_h).astype(int), 0, rs_h - 1)
    canvas[m_right, :3] = right_s[ir_v, ir_u]
    canvas[m_right, 3] = 255

    return Image.fromarray(canvas, "RGBA")


def make_seamless_iso_tile(src_path: str, out_size: int = 128) -> Image.Image:
    """Load a raw isometric block PNG and return a seamless-tileable outline-free RGBA cube."""
    im = Image.open(src_path).convert("RGBA")
    rgba = np.array(im)
    detected = _detect_iso_faces(rgba)
    if detected is None:
        return im.resize((out_size, out_size), Image.LANCZOS)

    top_quad, right_quad, left_quad = detected
    # Inset 14% on top face to cleanly strip outer dark outlines & bevel highlights
    raw_top = _sample_quad(rgba, top_quad, 64, margin_u=0.14, margin_v=0.14)
    raw_right = _sample_quad(rgba, right_quad, 64, margin_u=0.14, margin_v=0.14)
    raw_left = _sample_quad(rgba, left_quad, 64, margin_u=0.14, margin_v=0.14)

    flat_top = _flatten_low_freq_lighting(raw_top, strength=0.95)
    seamless_top = _make_seamless_2d(flat_top)
    seamless_top = _quantize_pixel_palette(seamless_top, raw_top, colors=24)

    seamless_right = _make_seamless_1d_horizontal(_flatten_low_freq_lighting(raw_right, strength=0.65))
    seamless_right = _quantize_pixel_palette(seamless_right, raw_right, colors=24)

    seamless_left = _make_seamless_1d_horizontal(_flatten_low_freq_lighting(raw_left, strength=0.65))
    seamless_left = _quantize_pixel_palette(seamless_left, raw_left, colors=24)

    return _bake_iso_cube(seamless_top, seamless_right, seamless_left, out_size=out_size)
