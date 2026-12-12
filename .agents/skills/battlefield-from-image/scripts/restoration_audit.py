"""Static checks for bundles produced by build_battlefield_json.py."""
from collections import deque
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile


def at(entry):
    return entry["x"], entry["y"]


def layout(doc, reference):
    errors = []
    rows = doc["rows"]
    legend = doc["legend"]
    floor = {(x, y) for y, row in enumerate(rows) for x, char in enumerate(row)
             if legend[char] not in ("wall", "water")}
    heights = {}
    for cell in doc.get("block_layout", {}).get("cells", []):
        heights[at(cell)] = cell["z"]
        if cell.get("empty"):
            floor.discard(at(cell))
    default_z = doc.get("block_layout", {}).get("default_z", 0)
    occupied = {}
    ids = set()
    for entry in doc.get("buildings", []):
        name, asset = entry["instance_id"], entry["asset_id"]
        if not name or name in ids:
            errors.append(f"建筑实例 ID 为空或重复 {name}")
        ids.add(name)
        descriptor = doc["user_assets"].get(asset, {})
        if descriptor.get("kind") != "building":
            errors.append(f"{name} 缺建筑素材 {asset}")
            continue
        render = descriptor["render"]
        w, h = (render["footprint"][k] for k in ("w", "h"))
        r = entry.get("rotation", 0)
        if r not in range(4) or w not in range(1, 9) or h not in range(1, 9):
            errors.append(f"{name} 朝向或占地无效")
            continue
        w, h, r = int(w), int(h), int(r)
        interior = render.get("interior") or {}
        mask = interior["rows"] if interior.get("enabled") else ["#" * w] * h
        if len(mask) != h or any(len(row) != w for row in mask):
            errors.append(f"{name} 室内尺寸与占地不符")
            continue
        levels = set()
        for j, row in enumerate(mask):
            for i, char in enumerate(row):
                dx, dy = ((i, j), (h-1-j, i), (w-1-i, h-1-j), (j, w-1-i))[r]
                x, y = pos = (entry["x"] + dx, entry["y"] + dy)
                if not (0 <= y < len(rows) and 0 <= x < len(rows[y])):
                    errors.append(f"{name} 占地越界 {pos}")
                if pos in occupied:
                    errors.append(f"{name} 与 {occupied[pos]} 占地重叠 {pos}")
                occupied[pos] = name
                if char not in ".D":
                    floor.discard(pos)
                levels.add(heights.get(pos, default_z))
        if interior.get("enabled") and len(levels) > 1:
            errors.append(f"{name} 室内地面高度不一致")
    units = {}
    groups = [(k, doc.get(k, [])) for k in ("playerUnits", "enemyUnits")]
    for wave in doc.get("reinforcements", []):
        if len(wave["units"]) != len(wave["positions"]):
            errors.append(f"第 {wave['turn']} 回合增援人数与落点数不符")
        groups.append((f"第 {wave['turn']} 回合增援", wave["positions"]))
    for side, entries in groups:
        for index, entry in enumerate(entries):
            pos = at(entry)
            label = f"{side}[{index}]"
            if pos in units:
                errors.append(f"{label} 与 {units[pos]} 落点重复 {pos}")
            if pos not in floor:
                errors.append(f"{label} 落点不可站立 {pos} {occupied.get(pos, '')}")
            units[pos] = label
    for route in reference.get("routes", []):
        left, top, right, bottom = route.get("rect", [0, 0, len(rows[0])-1, len(rows)-1])
        allowed = {(x, y) for x, y in floor if left <= x <= right and top <= y <= bottom}
        if route.get("via_tiles"):
            allowed = {pos for pos in allowed if doc["tile_overrides"].get(
                f"{pos[0]},{pos[1]}", {}).get("asset_id") in route["via_tiles"]}
        start, end = tuple(route["start"]), tuple(route["end"])
        queue = deque([start])
        seen = set()
        while queue:
            x, y = pos = queue.popleft()
            if pos not in allowed or pos in seen:
                continue
            seen.add(pos)
            queue.extend(((x-1, y), (x+1, y), (x, y-1), (x, y+1)))
        if end not in seen:
            errors.append(f"{route['name']} 路线不通 {start} → {end}")
    return errors


def delivery(bundle, manifest, doc, archive=None):
    errors = []
    if doc["id"] != manifest["map_id"]:
        errors.append("清单与战场 ID 不一致")
    tiles = set(manifest["tile_files"])
    sheets = set(manifest["building_sheets_2048x512"])
    files = tiles | sheets | set(manifest["map_files"]) | {"manifest.json", manifest["battlefield_json"]}
    for name in files:
        if not (bundle / name).resolve().is_relative_to(bundle.resolve()):
            raise ValueError(f"清单路径越界 {name}")
        if not (bundle / name).is_file():
            errors.append(f"缺文件 {name}")
    for asset, item in doc["user_assets"].items():
        name = item["image"]
        if name not in (tiles if item["kind"] == "terrain" else sheets):
            errors.append(f"{asset} 未列入对应清单 {name}")
        elif (bundle / name).is_file() and sha256((bundle / name).read_bytes()).hexdigest() != item["sha256"]:
            errors.append(f"素材校验和不符 {name}")
    for pos, entry in doc.get("tile_overrides", {}).items():
        if doc["user_assets"].get(entry["asset_id"], {}).get("kind") != "terrain":
            errors.append(f"地块 {pos} 缺素材 {entry['asset_id']}")
    if archive:
        with ZipFile(archive) as z:
            roots = [n[:-len("manifest.json")] for n in z.namelist() if Path(n).name == "manifest.json"]
            if len(roots) != 1 or len(z.namelist()) != len(set(z.namelist())):
                return errors + ["ZIP 需要唯一清单且不能有重名文件"]
            for name in sorted(files):
                key = roots[0] + name
                path = bundle / name
                if key not in z.namelist():
                    errors.append(f"ZIP 缺文件 {name}")
                elif path.is_file() and (z.getinfo(key).file_size != path.stat().st_size
                                         or z.read(key) != path.read_bytes()):
                    errors.append(f"ZIP 与本地成品不同 {name}")
    return errors
