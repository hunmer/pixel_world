#!/usr/bin/env python3
"""Split a 3x3 MAGI-2 video into 9 individual cell videos + GIFs + timeline contact sheet + review HTML."""
import argparse
import json
import subprocess
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

ACTIONS = [
    (0, 0, "sword_slash", "单手剑横斩", "iron_sword"),
    (0, 1, "greatsword_cleave", "双手大剑重劈", "greatsword"),
    (0, 2, "lance_thrust", "长枪突刺", "iron_lance"),
    (1, 0, "axe_sweep", "战斧蓄力横扫", "battle_axe"),
    (1, 1, "dagger_stab", "匕首快速连刺", "dagger"),
    (1, 2, "bow_shoot", "弓箭拉弦射击", "longbow"),
    (2, 0, "staff_cast", "法杖举起施法", "magic_staff"),
    (2, 1, "hammer_slam", "战锤砸地重击", "war_hammer"),
    (2, 2, "shield_bash", "盾击格挡反击", "knight_shield"),
]


def ffprobe_info(video_path: Path):
    cmd = [
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate,nb_frames,duration",
        "-of", "json", str(video_path)
    ]
    out = subprocess.check_output(cmd, text=True)
    st = json.loads(out)["streams"][0]
    num, den = map(float, st["r_frame_rate"].split("/"))
    return {
        "width": int(st["width"]),
        "height": int(st["height"]),
        "fps": num / den if den else 24.0,
        "duration": float(st.get("duration", 5.0)),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video", help="Input 3x3 grid MP4")
    ap.add_argument("--out-dir", default="tools/weapon_equip/review")
    ap.add_argument("--samples", type=int, default=10, help="Timeline samples per action")
    args = ap.parse_args()

    video = Path(args.video)
    out_dir = Path(args.out_dir)
    cells_dir = out_dir / "cells"
    cells_dir.mkdir(parents=True, exist_ok=True)

    info = ffprobe_info(video)
    W, H = info["width"], info["height"]
    cw, ch = W // 3, H // 3
    dur = info["duration"]
    print(f"Video: {W}x{H}, fps={info['fps']:.2f}, duration={dur:.2f}s, cell={cw}x{ch}")

    # Split each cell into MP4 and GIF
    for r, c, aid, label, weapon in ACTIONS:
        x0, y0 = c * cw, r * ch
        mp4_out = cells_dir / f"{aid}.mp4"
        gif_out = cells_dir / f"{aid}.gif"
        crop_filter = f"crop={cw}:{ch}:{x0}:{y0}"
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(video), "-vf", crop_filter,
             "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", str(mp4_out)],
            check=True,
        )
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(mp4_out),
             "-vf", "fps=12,scale=240:-1:flags=neighbor,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
             str(gif_out)],
            check=True,
        )
        print(f"  split ({r},{c}) {aid} -> {mp4_out.name}, {gif_out.name}")

    # Sample N evenly spaced frames across the full video to build a 9-row timeline contact sheet
    n_samples = args.samples
    sample_dir = out_dir / "_tmp_samples"
    sample_dir.mkdir(exist_ok=True)
    timestamps = [dur * i / max(1, n_samples - 1) * 0.98 for i in range(n_samples)]
    sampled_imgs = []
    for i, ts in enumerate(timestamps):
        fp = sample_dir / f"s_{i:02d}.png"
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-ss", f"{ts:.3f}", "-i", str(video),
             "-frames:v", "1", str(fp)],
            check=True,
        )
        sampled_imgs.append(Image.open(fp).convert("RGB"))

    thumb = 128
    label_w = 150
    sheet = Image.new("RGB", (label_w + thumb * n_samples, thumb * 9), (245, 245, 248))
    draw = ImageDraw.Draw(sheet)

    metrics = []
    for idx, (r, c, aid, label, weapon) in enumerate(ACTIONS):
        x0, y0 = c * cw, r * ch
        first_arr = None
        last_arr = None
        diffs = []
        prev_arr = None
        for s_i, full_im in enumerate(sampled_imgs):
            cell_im = full_im.crop((x0, y0, x0 + cw, y0 + ch))
            arr = np.asarray(cell_im, dtype=np.float32)
            if s_i == 0:
                first_arr = arr
            last_arr = arr
            if prev_arr is not None:
                diffs.append(float(np.mean(np.abs(arr - prev_arr))))
            prev_arr = arr
            t = cell_im.resize((thumb, thumb), Image.NEAREST)
            sheet.paste(t, (label_w + s_i * thumb, idx * thumb))

        loop_diff = float(np.mean(np.abs(first_arr - last_arr)))
        motion_avg = float(np.mean(diffs)) if diffs else 0.0
        metrics.append({
            "id": aid,
            "label": label,
            "row": r,
            "col": c,
            "weapon": weapon,
            "loopDiff": round(loop_diff, 2),
            "motionAvg": round(motion_avg, 2),
        })
        draw.line([(0, idx * thumb), (sheet.width, idx * thumb)], fill=(200, 205, 215), width=1)
        draw.text((8, idx * thumb + 12), f"{aid}", fill=(20, 24, 36))
        draw.text((8, idx * thumb + 34), f"loopDiff: {loop_diff:.1f}", fill=(80, 90, 110))
        draw.text((8, idx * thumb + 54), f"motion:   {motion_avg:.1f}", fill=(80, 90, 110))

    timeline_path = out_dir / "timeline_3x3.png"
    sheet.save(timeline_path)
    (out_dir / "metrics.json").write_text(json.dumps({"video": info, "actions": metrics}, ensure_ascii=False, indent=2), encoding="utf-8")

    # Clean tmp sample PNGs
    for fp in sample_dir.glob("*.png"):
        fp.unlink()
    sample_dir.rmdir()

    # Write a lightweight HTML review page for the user to inspect all 9 split loops interactively
    cards_html = []
    for m in metrics:
        cards_html.append(f"""
        <div class="card">
          <div class="card-head">
            <strong>{m['label']}</strong>
            <code>{m['id']}</code>
          </div>
          <video src="cells/{m['id']}.mp4" autoplay loop muted playsinline controls></video>
          <div class="meta">首尾差: {m['loopDiff']} · 动作幅度: {m['motionAvg']} · 预设武器: {m['weapon']}</div>
        </div>""")

    html = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>3x3 武器攻击动作拆格审查（握空气）</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #141824; color: #e8ecf4; margin: 0; padding: 20px; }}
  h1 {{ margin: 0 0 8px; font-size: 20px; }}
  .toolbar {{ display: flex; gap: 12px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }}
  button {{ background: #2c3550; color: #fff; border: 1px solid #45527a; border-radius: 6px; padding: 6px 12px; cursor: pointer; }}
  button:hover {{ background: #3b476b; }}
  .grid {{ display: grid; grid-template-columns: repeat(3, minmax(240px, 1fr)); gap: 16px; max-width: 1120px; }}
  .card {{ background: #1e2436; border: 1px solid #2e3752; border-radius: 10px; padding: 12px; }}
  .card-head {{ display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }}
  .card-head code {{ color: #8fb4ff; font-size: 12px; }}
  video {{ width: 100%; aspect-ratio: 1 / 1; background: #fff; border-radius: 6px; image-rendering: pixelated; }}
  .meta {{ margin-top: 6px; font-size: 12px; color: #9aa7c2; }}
  .timeline {{ margin-top: 24px; max-width: 1120px; }}
  .timeline img {{ width: 100%; border-radius: 8px; border: 1px solid #2e3752; }}
</style>
</head>
<body>
  <h1>3×3 武器攻击动作（握空气）拆格流畅度审查</h1>
  <div class="toolbar">
    <span>倍速：</span>
    <button onclick="setRate(0.25)">0.25x 逐帧看</button>
    <button onclick="setRate(0.5)">0.5x 慢放</button>
    <button onclick="setRate(1)">1.0x 原速</button>
    <button onclick="setRate(1.5)">1.5x 加速</button>
    <button onclick="togglePlay()">全部暂停/播放</button>
  </div>
  <div class="grid">{''.join(cards_html)}</div>
  <div class="timeline">
    <h2>9 动作时间轴抽帧总览</h2>
    <img src="timeline_3x3.png" alt="timeline" />
  </div>
  <script>
    const vids = () => Array.from(document.querySelectorAll('video'));
    function setRate(r) {{ vids().forEach(v => v.playbackRate = r); }}
    function togglePlay() {{
      const vs = vids();
      const anyPlaying = vs.some(v => !v.paused);
      vs.forEach(v => anyPlaying ? v.pause() : v.play());
    }}
  </script>
</body>
</html>"""
    (out_dir / "index.html").write_text(html, encoding="utf-8")
    print(f"Wrote timeline to {timeline_path} and review page to {out_dir / 'index.html'}")


if __name__ == "__main__":
    main()
