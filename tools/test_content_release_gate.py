"""Build an isolated PCK and exercise the production watcher with a release template."""
import argparse
from pathlib import Path
import shutil
import subprocess
import tempfile

GAME = Path(__file__).resolve().parents[1] / 'game'
PROBE = '''extends Node
const Watcher := preload("res://scripts/studio/studio_live_watcher.gd")
const Source := preload("res://addons/game_content_sdk/providers/local_source.gd")
var events := 0

func _ready() -> void:
	Watcher.preferences_path = "user://release_gate_%s.cfg" % OS.get_process_id()
	Watcher.set_enabled(true)
	var watcher := Watcher.new()
	add_child(watcher)
	watcher.changed.connect(func(_value): events += 1)
	watcher.health.connect(func(_ok, _message): events += 1)
	var passed := not OS.is_debug_build() and OS.has_feature("template") and Watcher.preference_enabled() and not Watcher.enabled()
	var source := Source.new(OS.get_user_data_dir())
	var project_id := "3105c6be-9c71-4f37-88a9-6d0a41b1e5f3"
	passed = passed and not source._has_campaign_live(project_id)
	passed = passed and source._read_manifest(project_id, "live").get("code") == "live_disabled"
	for forced in [null, true]:
		watcher.forced_supported = forced
		var result := watcher.start({"ok": true, "project_id": "test", "root": OS.get_user_data_dir(), "version": "live", "manifest": {}})
		await get_tree().create_timer(1.6).timeout
		passed = passed and result.get("ok") == false and not watcher.is_watching() and watcher.pending_tasks() == 0 and events == 0
	DirAccess.remove_absolute(ProjectSettings.globalize_path(Watcher.preferences_path))
	print("RELEASE_GATE_OK" if passed else "RELEASE_GATE_FAILED")
	get_tree().quit(0 if passed else 1)
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--godot', default='godot')
    parser.add_argument('--template', required=True, type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='content-release-') as tmp:
        root = Path(tmp)
        project = root / 'project'
        studio = project / 'scripts/studio'
        studio.mkdir(parents=True)
        for name in ('studio_live_watcher.gd', 'studio_manifest.gd'):
            shutil.copy(GAME / 'scripts/studio' / name, studio)
        shutil.copytree(GAME / 'addons/game_content_sdk', project / 'addons/game_content_sdk')
        (project / 'project.godot').write_text('config_version=5\n[application]\nconfig/name="SDK Release Gate"\nrun/main_scene="res://main.tscn"\n')
        (project / 'main.tscn').write_text('[gd_scene format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Probe" type="Node"]\nscript = ExtResource("1")\n')
        (project / 'main.gd').write_text(PROBE, encoding='utf-8')
        (project / 'export_presets.cfg').write_text('[preset.0]\nname="Probe"\nplatform="macOS"\nexport_filter="all_resources"\ninclude_filter=""\nexclude_filter=""\n[preset.0.options]\ncustom_features=""\n')
        pack = root / 'probe.pck'
        for command in (['--import'], ['--export-pack', 'Probe', str(pack)]):
            subprocess.run([args.godot, '--headless', '--path', str(project), *command], check=True, timeout=90)
        binary = root / 'probe'
        shutil.copy(args.template, binary)
        run = subprocess.run([str(binary), '--headless'],
                             cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=30)
        print(run.stdout)
        run.check_returncode()
        if 'RELEASE_GATE_OK' not in run.stdout or 'ERROR:' in run.stdout:
            raise SystemExit('Release watcher gate failed')


if __name__ == '__main__':
    main()
