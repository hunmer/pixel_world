#!/usr/bin/env python3
"""Split 3×3 image sheets into named PNGs. Requires Pillow."""

import argparse
import json
import os
import re
import tempfile
import unicodedata
from pathlib import Path

from PIL import Image


def grid_edges(alpha, horizontal):
    mask = alpha if horizontal else alpha.transpose(Image.Transpose.TRANSPOSE)
    width, height = mask.size
    edges = [0]
    for index in (1, 2):
        center = index * height // 3
        radius = height // 15
        candidates = range(max(1, center - radius), min(height, center + radius + 1))
        edge = next(
            (y for y in sorted(candidates, key=lambda y: abs(y - center))
             if mask.crop((0, y, width, y + 1)).getbbox() is None),
            center,
        )
        edges.append(edge)
    return (*edges, height)


def split_tiles(image, trim=False):
    if min(image.size) < 3:
        raise ValueError("image must be at least 3×3 pixels")
    image = image.convert("RGBA")
    alpha = image.getchannel("A")
    meaningful_alpha = alpha.point(lambda value: 255 if value >= 16 else 0)
    xs = grid_edges(meaningful_alpha, horizontal=False)
    ys = grid_edges(meaningful_alpha, horizontal=True)
    for row in range(3):
        for col in range(3):
            box = (xs[col], ys[row], xs[col + 1], ys[row + 1])
            tile = image.crop(box)
            if trim:
                bounds = meaningful_alpha.crop(box).getbbox()
                if bounds is not None:
                    tile = tile.crop(bounds)
            yield tile


def filename_key(filename):
    return unicodedata.normalize("NFC", filename).casefold()


def output_names(source, names, prefix_sheet):
    if not isinstance(names, list) or len(names) != 9:
        raise ValueError(f"{source.name}: expected exactly nine names")
    prefix = source.stem.removeprefix("3x3 ") + "_" if prefix_sheet else ""
    result = []
    for name in names:
        if not isinstance(name, str) or name != name.strip() or not name or re.search(r'[<>:"/\\|?*\x00-\x1f]', name):
            raise ValueError(f"{source.name}: invalid filename {name!r}")
        if name.lower().endswith(".png"):
            name = name[:-4]
        if not name.strip(" .") or name.endswith((".", " ")):
            raise ValueError(f"{source.name}: invalid filename {name!r}")
        result.append(f"{prefix}{name}.png")
    return result


def split_batch(entries, output, prefix_sheet=False, trim=False):
    if not entries:
        raise ValueError("no sheets to split")
    plan = [(source, output_names(source, names, prefix_sheet)) for source, names in entries]
    keys = set()
    for source, filenames in plan:
        for filename in filenames:
            key = filename_key(filename)
            if key in keys:
                raise ValueError(f"{source.name}: duplicate output name {filename}")
            keys.add(key)
    output.mkdir(parents=True, exist_ok=True)
    existing = {filename_key(path.name): path for path in output.iterdir()}
    with tempfile.TemporaryDirectory(prefix=".split-3x3-", dir=output) as staging:
        pending = []
        for source, filenames in plan:
            with Image.open(source) as image:
                for tile, filename in zip(split_tiles(image, trim), filenames):
                    candidate = Path(staging) / filename
                    tile.save(candidate)
                    prior = existing.get(filename_key(filename))
                    if prior is None:
                        pending.append(candidate)
                    elif prior.is_symlink() or not prior.is_file() or prior.read_bytes() != candidate.read_bytes():
                        raise FileExistsError(f"output already exists with different contents: {prior}")
        for candidate in pending:
            os.link(candidate, output / candidate.name)
    return len(keys)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--sheet", type=Path, help="source image for a single sheet")
    source.add_argument("--batch", type=Path, help="JSON object mapping source filenames to lists of nine names")
    parser.add_argument("--names", nargs=9, metavar="NAME", help="names 1–9, left to right and top to bottom")
    parser.add_argument("--source-dir", type=Path, default=Path.cwd(), help="base directory for source filenames in --batch")
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--prefix-sheet", action="store_true", help="prefix each name with its source sheet title")
    parser.add_argument("--trim", action="store_true", help="trim transparent margins around each tile")
    args = parser.parse_args()
    if bool(args.sheet) != bool(args.names):
        parser.error("--sheet and --names must be provided together")
    try:
        if args.sheet:
            entries = [(args.sheet, args.names)]
        else:
            batch = json.loads(args.batch.read_text(encoding="utf-8"))
            if not isinstance(batch, dict):
                raise ValueError("--batch must contain a JSON object")
            entries = [(args.source_dir / name, names) for name, names in batch.items()]
        count = split_batch(entries, args.out_dir, args.prefix_sheet, args.trim)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{parser.prog}: {error}\n")
    print(f"{len(entries)} sheets → {count} PNGs in {args.out_dir}")


if __name__ == "__main__":
    main()
