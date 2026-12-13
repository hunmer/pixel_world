#!/usr/bin/env python3
"""Rebuild the nine paired mannequin tracks from the 16 sampled poses."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "weapon_attach_data.json"

# Fixed scale, then inclusive end frame -> (grip x, grip y, clockwise degrees).
# Hold identical source poses still. Match R2 hands even where R1 lost the prop.
# Facing right, the near (right) fist rests around x=22. The far fist
# at x=36 holds the bow or shield. Follow the near arm through recovery.
POSES = {
    "sword_slash": (0.74, {
        1: (22, 46, 72), 2: (21, 43, 83), 5: (13, 36, 108),
        6: (41, 41, 94), 12: (43, 39, 90), 13: (30, 44, 98),
        14: (23, 46, 83), 15: (22, 46, 72),
    }),
    "greatsword_cleave": (0.74, {
        0: (23, 46, 67), 1: (36, 27, -23), 2: (25, 21, -56),
        5: (40, 45, 121), 6: (23, 46, 92), 7: (23, 46, 77),
        15: (23, 46, 67),
    }),
    "lance_thrust": (0.89, {
        1: (22, 46, 76), 2: (21, 42, 81), 5: (21, 36, 96),
        6: (35, 40, 92), 12: (38, 39, 90), 13: (26, 46, 88),
        14: (23, 46, 82), 15: (22, 46, 76),
    }),
    "axe_sweep": (0.74, {
        0: (22, 44, 115), 1: (22, 44, 106), 2: (26, 42, 71),
        3: (17, 36, 14), 8: (16, 36, -21), 9: (11, 39, -5),
        10: (31, 42, 134), 13: (41, 39, 90), 14: (28, 45, 105),
        15: (22, 44, 115),
    }),
    "dagger_stab": (0.86, {
        1: (23, 46, 68), 3: (27, 40, 70), 5: (15, 37, 101),
        7: (47, 39, 90), 8: (20, 38, 97), 10: (46, 39, 90),
        11: (20, 38, 97), 13: (47, 39, 90), 14: (24, 46, 77),
        15: (23, 46, 68),
    }),
    "bow_shoot": (1.0, {
        0: (36, 45, 17), 1: (38, 44, 12), 3: (39, 42, 8),
        4: (40, 40, 5), 11: (41, 37, 0), 12: (41, 37, -5),
        14: (41, 37, 0), 15: (36, 45, 17),
    }),
    "staff_cast": (0.88, {
        0: (22, 46, -14), 1: (22, 43, -15), 8: (19, 38, -18),
        9: (23, 21, -48), 10: (43, 36, 45), 12: (44, 37, 40),
        13: (31, 27, -35), 14: (44, 38, 42), 15: (22, 46, -14),
    }),
    "hammer_slam": (0.76, {
        0: (23, 44, 109), 1: (20, 37, 86), 2: (19, 36, 42),
        3: (19, 36, -3), 7: (19, 36, -28),
        8: (32, 21, -68), 9: (30, 11, -89), 13: (38, 48, 97),
        14: (22, 45, 103), 15: (23, 44, 109),
    }),
    "shield_bash": (1.0, {
        0: (38, 44, 0), 1: (42, 41, 6), 8: (42, 39, 0),
        9: (35, 32, -12), 10: (53, 34, 8), 11: (42, 40, -6),
        13: (49, 38, 4), 14: (37, 44, 2), 15: (38, 44, 0),
    }),
}


def main():
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    manifest = json.loads((ROOT / "assets/sprites/sprites_manifest.json").read_text())
    # Align to the shaft rather than the tassel, and to the wooden bow grip.
    data["weapons"]["iron_lance"]["pivot"] = [4, 28]
    data["weapons"]["longbow"]["pivot"] = [9.5, 18]
    for action in manifest["actions"]:
        aid = action["id"]
        if aid not in POSES:
            continue
        scale, poses = POSES[aid]
        if action["frameCount"] != 16 or max(poses) != 15:
            raise ValueError(f"{aid}: expected 16 sampled frames")
        keys, masks = {}, {}
        for i in range(16):
            x, y, rot = next(p for end, p in poses.items() if i <= end)
            behind = aid == "hammer_slam" and i == 8
            keys[str(i)] = dict(x=x, y=y, rot=rot, scale=scale, flipX=False,
                                flipY=False, zOrder="behind" if behind else "front", visible=True)
            if not behind and aid != "shield_bash":
                # Only the fist covers the grip. Keep the guard and pommel visible.
                masks[str(i)] = [[x + dx, y + dy] for dy in range(-2, 2)
                                 for dx in range(-2, 2)]
        data["tracks"][f"{aid}::{action['defaultWeapon']}"] = dict(
            interp="linear", keyframes=keys, masks=masks, bakedFrames=list(keys.values()))
    DATA_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
