"""Offline regression tests. Run python3 scripts/test_restoration.py from the skill directory."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from zipfile import ZipFile

from check_restoration import check
from footprints import initialize, normalize, occupied
from restoration_audit import delivery, layout


class RestorationTests(TestCase):
    def setUp(self):
        gate = {"footprint": {"w": 3, "h": 5},
                "interior": {"enabled": True, "rows": ["###", "###", "D.D", "###", "###"]}}
        self.entry = dict(asset_id="gate", instance_id="east", x=1, y=0, rotation=0)
        self.doc = dict(rows=["....."]*5, legend={".": "plain", "#": "wall"},
                        buildings=[self.entry], user_assets={"gate": dict(kind="building", render=gate)},
                        tile_overrides={f"{i},2": dict(asset_id="ice") for i in range(5)})
        self.ref = dict(size=[5, 5], anchors=[["gate", 1, 0, 0]], tile_rects=[[0, 2, 4, 2, "ice"]],
                        routes=[dict(name="跨门", start=[0, 2], end=[4, 2], via_tiles=["ice"])])

    def test_mask_and_rotated_open_cell(self):
        fp = normalize({"mask": ["##", "#."]})
        self.assertEqual(fp, dict(w=2, h=2, cells=[[0, 0], [1, 0], [0, 1]]))
        self.doc["user_assets"]["gate"]["render"] = dict(footprint=fp)
        self.entry["rotation"] = 1
        self.doc["npcUnits"] = [dict(x=1, y=1)]
        self.assertEqual(layout(self.doc, {}), [])
        self.doc["npcUnits"][0]["x"] = 2
        self.assertTrue(layout(self.doc, {}))

    def test_manual_extension_and_scaling(self):
        fp = dict(w=2, h=1, cells=[[-1, 0], [0, 0]])
        render = dict(footprint=fp)
        self.assertEqual(initialize(render, None, True), fp)
        entry = dict(x=3, y=3, rotation=1, scale=1.5)
        self.assertEqual(set(occupied(render, entry)), {(x, y) for x in (3, 4) for y in range(1, 5)})
        self.doc["user_assets"]["gate"]["render"] = render
        self.entry["x"] = 0
        self.assertIn("占地越界", layout(self.doc, {})[0])

    def test_invalid_footprints(self):
        for cells in ([], [[0, 0], [0, 0]], [[1.2, 0]], [[-3, 0]], [[0, 3]]):
            with self.assertRaises(ValueError):
                normalize(dict(w=1, h=1, cells=cells))
        with self.assertRaises(ValueError):
            normalize({"mask": ["##", "#"]})
        gate = self.doc["user_assets"]["gate"]["render"]
        self.assertEqual(initialize(gate, None, True), gate["footprint"])
        gate["footprint"]["cells"] = [[0, 0]]
        self.assertTrue(layout(self.doc, {}))

    def test_calibrated_front_counter(self):
        try:
            import numpy as np
            from PIL import Image
        except ImportError:
            self.skipTest("需要构建依赖 Pillow 和 NumPy")
        render = dict(footprint=dict(w=2, h=2), scale=1, ground_width_px=160, pivot=dict(x=.5, y=.5))
        y, x = np.indices((512, 2048))
        pixels = (abs(x-216) + 2*abs(y-296) < 40) | (y < 200)
        sheet = Image.fromarray((pixels * 255).astype("uint8")).convert("RGBA")
        sheet.putalpha(sheet.getchannel("R"))
        self.assertEqual(initialize(render, sheet, False), render["footprint"])
        self.assertEqual(initialize(render, sheet, True)["cells"][4:], [[1, 2]])

    def test_passage_and_missing_tile(self):
        self.assertFalse(check(self.doc, self.ref) + layout(self.doc, self.ref))
        del self.doc["tile_overrides"]["2,2"]
        self.assertIn("(2, 2)", check(self.doc, self.ref)[0])
        self.assertIn("路线不通", layout(self.doc, self.ref)[0])

    def test_rotated_door_and_reinforcement(self):
        self.entry.update(x=0, y=1, rotation=1)
        self.assertTrue(check(self.doc, self.ref))
        wave = dict(turn=4, units=[{}], positions=[dict(x=2, y=1)])
        self.doc["reinforcements"] = [wave]
        self.assertFalse(layout(self.doc, {}))
        wave["positions"][0]["x"] = 1
        self.assertIn("增援", layout(self.doc, {})[0])

    def test_overlap_and_bounds(self):
        self.doc["buildings"].append(dict(self.entry, x=3, instance_id="west"))
        errors = " ".join(layout(self.doc, {}))
        self.assertIn("重叠", errors)
        self.assertIn("越界", errors)

    def test_stale_zip(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / "map.zip"
            manifest = dict(map_id="map", battlefield_json="map.json", tile_files=[],
                            building_sheets_2048x512=[], map_files=[])
            doc = dict(id="map", user_assets={})
            with ZipFile(archive, "w") as z:
                for name in ("manifest.json", "map.json"):
                    (root / name).write_bytes(b"v1")
                    z.write(root / name, "map/" + name)
            self.assertFalse(delivery(root, manifest, doc, archive))
            (root / "map.json").write_bytes(b"v2")
            self.assertIn("map.json", delivery(root, manifest, doc, archive)[0])


if __name__ == "__main__":
    main()
