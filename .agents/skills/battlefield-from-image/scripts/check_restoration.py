"""Compare a built battlefield with independently recorded reference landmarks."""
import argparse
from collections import Counter
import json
from pathlib import Path
from zipfile import BadZipFile
from restoration_audit import layout, delivery


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def check(doc, reference):
    errors = []
    width, height = reference["size"]
    if len(doc["rows"]) != height or any(len(row) != width for row in doc["rows"]):
        errors.append(f"地图尺寸与参考 {width}×{height} 不符")
    if not any(reference.get(k) for k in ("regions", "tiles", "tile_rects", "anchors", "routes")):
        raise ValueError("至少提供一条参考检查")
    for region in reference.get("regions", []):
        left, top, right, bottom = region["rect"]
        if not (0 <= left <= right < width and 0 <= top <= bottom < height):
            raise ValueError(f"区域越界 {region['rect']}")
        counts = Counter(b["asset_id"] for b in doc.get("buildings", [])
                         if left <= b["x"] <= right and top <= b["y"] <= bottom)
        for asset, expected in region["counts"].items():
            if counts[asset] != expected:
                errors.append(f"{region['name']} {asset} 预期 {expected}，实际 {counts[asset]}")
    for asset, x, y, rotation in reference.get("anchors", []):
        if not any(b["asset_id"] == asset and (b["x"], b["y"], b.get("rotation", 0)) == (x, y, rotation)
                   for b in doc.get("buildings", [])):
            errors.append(f"{asset} 位置或朝向不符，预期 {(x, y)} 朝向 {rotation}")
    samples = list(reference.get("tiles", []))
    for left, top, right, bottom, asset in reference.get("tile_rects", []):
        if not (0 <= left <= right < width and 0 <= top <= bottom < height):
            raise ValueError("连续地块区域越界或为空")
        samples.extend((x, y, asset) for y in range(top, bottom+1) for x in range(left, right+1))
    for x, y, expected in samples:
        if not (0 <= x < width and 0 <= y < height):
            raise ValueError(f"采样点越界 {(x, y)}")
        actual = doc.get("tile_overrides", {}).get(f"{x},{y}", {}).get("asset_id")
        if actual != expected:
            errors.append(f"地块 {(x, y)} 预期 {expected}，实际 {actual}")
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", required=True, type=Path)
    parser.add_argument("--reference", required=True, type=Path)
    parser.add_argument("--zip", type=Path, help="比对实际交付 ZIP 与本地清单及其引用文件")
    parser.add_argument("--baseline", type=Path, help="修复前的 spec 或战场 JSON，核对战斗配置")
    args = parser.parse_args()
    try:
        manifest = read(args.bundle / "manifest.json")
        path = (args.bundle / manifest["battlefield_json"]).resolve()
        if not path.is_relative_to(args.bundle.resolve()):
            raise ValueError("战场路径越界")
        doc, ref = read(path), read(args.reference)
        errors = check(doc, ref)
        errors.extend(layout(doc, ref))
        errors.extend(delivery(args.bundle, manifest, doc, args.zip))
        if args.baseline:
            old = read(args.baseline)
            for key in ("id", "rows", "playerUnits", "enemyUnits", "reinforcements", "victory", "defeat"):
                if doc.get(key, []) != old.get(key, []):
                    errors.append(f"战斗配置与基线不同 {key}")
    except (OSError, ValueError, TypeError, IndexError, KeyError, BadZipFile) as exc:
        parser.error(f"自检输入异常 {exc}")
    if errors:
        raise SystemExit("\n".join(dict.fromkeys(errors)))
    print(f"{doc['id']} 静态检查通过。指定路线 {len(ref.get('routes', []))} 条，"
          f"基线{'已核对' if args.baseline else '未提供'}，ZIP{'已核对' if args.zip else '未提供'}。"
          "仍需看局部渲染确认朝向、比例和遮挡。")


if __name__ == "__main__":
    main()
