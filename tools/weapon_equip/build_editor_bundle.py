#!/usr/bin/env python3
"""Bundle sprites_manifest.json + weapons_manifest.json + R1 reference frames + calibrated weapon_attach_data.json
into editor_assets.js so editor.html works 100% offline via file:// and HTTP without CORS issues."""
import base64
import json
from pathlib import Path


def b64_png(path: Path) -> str:
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def main():
    root = Path("tools/weapon_equip")
    sprites_dir = root / "assets" / "sprites"
    sprites_r1_dir = root / "assets" / "sprites_r1"
    weapons_dir = root / "assets" / "weapons"
    data_path = root / "weapon_attach_data.json"

    sp_manifest = json.loads((sprites_dir / "sprites_manifest.json").read_text(encoding="utf-8"))
    wp_manifest = json.loads((weapons_dir / "weapons_manifest.json").read_text(encoding="utf-8"))
    default_data = json.loads(data_path.read_text(encoding="utf-8")) if data_path.exists() else None

    bundle = {
        "frameWidth": sp_manifest["frameWidth"],
        "frameHeight": sp_manifest["frameHeight"],
        "fps": sp_manifest["fps"],
        "weapons": [],
        "actions": [],
        "defaultData": default_data,
    }

    for w in wp_manifest["weapons"]:
        w_copy = dict(w)
        w_copy["dataUrl"] = b64_png(weapons_dir / w["file"])
        bundle["weapons"].append(w_copy)

    for a in sp_manifest["actions"]:
        a_copy = dict(a)
        a_copy["frameDataUrls"] = [b64_png(sprites_dir / fp) for fp in a["frames"]]
        r1_urls = []
        for fp in a["frames"]:
            p_r1 = sprites_r1_dir / fp
            r1_urls.append(b64_png(p_r1) if p_r1.exists() else None)
        a_copy["r1FrameDataUrls"] = r1_urls
        bundle["actions"].append(a_copy)

    out_js = root / "editor_assets.js"
    out_js.write_text(
        "window.WEAPON_EDITOR_ASSETS = " + json.dumps(bundle, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    print(f"Wrote {out_js} ({out_js.stat().st_size / 1024:.1f} KB), "
          f"{len(bundle['weapons'])} weapons, {len(bundle['actions'])} actions, defaultData={'yes' if default_data else 'no'}")


if __name__ == "__main__":
    main()
