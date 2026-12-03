"""
Slice a borderless 3x3 transparent PNG into 9 tight RGBA candidate sprites.
Automatically detects opaque pure-black (#000000) or pure-white (#FFFFFF) backgrounds
and converts ONLY the exterior connected background to transparent via border floodFill,
preserving internal white highlights and dark outlines.
"""

import argparse
from pathlib import Path
import cv2
import numpy as np


def ensure_transparent(img: np.ndarray) -> np.ndarray:
    if img.shape[2] == 3:
        img = cv2.cvtColor(img, cv2.COLOR_BGR2BGRA)
    trans_ratio = float((img[:, :, 3] == 0).mean())
    if trans_ratio >= 0.15:
        return img

    # Detect solid corner background (pure black or pure white) and floodFill from edges
    h, w = img.shape[:2]
    corners = np.array([img[0, 0, :3], img[0, w - 1, :3], img[h - 1, 0, :3], img[h - 1, w - 1, :3]])
    med = np.median(corners, axis=0)
    if np.all(med <= 15):
        cand = ((img[:, :, 0] <= 12) & (img[:, :, 1] <= 12) & (img[:, :, 2] <= 12)).astype(np.uint8)
        mode = "black"
    elif np.all(med >= 240):
        cand = ((img[:, :, 0] >= 240) & (img[:, :, 1] >= 240) & (img[:, :, 2] >= 240)).astype(np.uint8)
        mode = "white"
    else:
        return img

    ff = cand.copy()
    ff_m = np.zeros((h + 2, w + 2), np.uint8)
    for x in range(w):
        if ff[0, x] == 1:
            cv2.floodFill(ff, ff_m, (x, 0), 2)
        if ff[h - 1, x] == 1:
            cv2.floodFill(ff, ff_m, (x, h - 1), 2)
    for y in range(h):
        if ff[y, 0] == 1:
            cv2.floodFill(ff, ff_m, (0, y), 2)
        if ff[y, w - 1] == 1:
            cv2.floodFill(ff, ff_m, (w - 1, y), 2)

    out = img.copy()
    out[ff == 2] = [0, 0, 0, 0]
    print(f"Auto-removed opaque {mode} exterior background -> transparent={(out[:, :, 3] == 0).mean():.1%}")
    return out


def slice_3x3(input_path: Path, out_dir: Path, prefix: str, pad: int = 16):
    img = cv2.imread(str(input_path), cv2.IMREAD_UNCHANGED)
    if img is None:
        raise FileNotFoundError(f"Cannot read image: {input_path}")
    img = ensure_transparent(img)

    h, w = img.shape[:2]
    cell_w, cell_h = w // 3, h // 3
    out_dir.mkdir(parents=True, exist_ok=True)

    for r in range(3):
        for c in range(3):
            idx = r * 3 + c + 1
            crop = img[r * cell_h:(r + 1) * cell_h, c * cell_w:(c + 1) * cell_w].copy()
            ch, cw = crop.shape[:2]
            ys, xs = np.where(crop[:, :, 3] > 10)
            if len(ys) > 0:
                crop = crop[
                    max(0, int(ys.min()) - pad):min(ch, int(ys.max()) + 1 + pad),
                    max(0, int(xs.min()) - pad):min(cw, int(xs.max()) + 1 + pad),
                ]
            out_file = out_dir / f"{prefix}_{idx}.png"
            cv2.imwrite(str(out_file), crop)
            print(f"Saved #{idx}: {out_file} ({crop.shape[1]}x{crop.shape[0]})")


def main():
    parser = argparse.ArgumentParser(description="Slice borderless 3x3 RGBA sheet into 9 transparent PNGs")
    parser.add_argument("--input", required=True, help="Input 3x3 RGBA PNG path")
    parser.add_argument("--out-dir", required=True, help="Output directory")
    parser.add_argument("--prefix", default="char_var", help="Output filename prefix")
    parser.add_argument("--pad", type=int, default=16, help="Transparent padding around tight crop")
    args = parser.parse_args()
    slice_3x3(Path(args.input), Path(args.out_dir), args.prefix, args.pad)


if __name__ == "__main__":
    main()
