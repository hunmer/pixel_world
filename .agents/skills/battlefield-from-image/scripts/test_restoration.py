"""Offline regression tests. Run python3 scripts/test_restoration.py from the skill directory."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from zipfile import ZipFile

from check_restoration import check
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
