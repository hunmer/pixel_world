#!/usr/bin/env python3
"""Download LibTV video act nodes, stitch into one MP4 via ffmpeg, and emit a 4x3 QA contact sheet."""

import argparse
import json
import os
import subprocess
import urllib.request


def fetch_video_url(node_key: str, group: str | None) -> str:
    cmd = ["libtv", "node", node_key]
    if group:
        cmd.extend(["-g", group])
    raw = subprocess.check_output(cmd, text=True)
    obj = json.loads(raw)
    urls = obj.get("data", {}).get("url") or obj.get("url") or []
    if not urls:
        raise RuntimeError(f"No video URL found for node {node_key}: {raw[:400]}")
    return urls[0]


def probe_media(path: str) -> str:
    return subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels",
            "-of",
            "compact",
            path,
        ],
        text=True,
    ).strip()


def probe_duration(path: str) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            path,
        ],
        text=True,
    ).strip()
    return float(out)


def main() -> None:
    parser = argparse.ArgumentParser(description="Download, stitch, and verify LibTV cutscene acts.")
    parser.add_argument("--group", default=None, help="LibTV groupNodeKey or group display name")
    parser.add_argument("--nodes", nargs="+", required=True, help="Ordered list of LibTV video nodeKeys")
    parser.add_argument("--out-dir", required=True, help="Output directory for parts and final MP4")
    parser.add_argument("--output", required=True, help="Filename of stitched final MP4")
    parser.add_argument("--crf", type=int, default=18, help="x264 CRF quality (default: 18)")
    parser.add_argument("--tile", default="4x3", help="Contact sheet tile grid (default: 4x3)")
    args = parser.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    downloaded: list[str] = []

    for idx, key in enumerate(args.nodes, start=1):
        url = fetch_video_url(key, args.group)
        dst = os.path.join(args.out_dir, f"part{idx:02d}_{key}.mp4")
        print(f"[{idx}/{len(args.nodes)}] Downloading {key} -> {dst}")
        urllib.request.urlretrieve(url, dst)
        print(f"  Size: {os.path.getsize(dst):,} bytes")
        print(f"  Probe: {probe_media(dst)}")
        downloaded.append(dst)

    final_mp4 = os.path.join(args.out_dir, args.output)
    ffmpeg_cmd = ["ffmpeg", "-y"]
    for p in downloaded:
        ffmpeg_cmd.extend(["-i", p])

    n = len(downloaded)
    concat_inputs = "".join(f"[{i}:v][{i}:a]" for i in range(n))
    filter_complex = f"{concat_inputs}concat=n={n}:v=1:a=1[v][a]"

    ffmpeg_cmd.extend(
        [
            "-filter_complex",
            filter_complex,
            "-map",
            "[v]",
            "-map",
            "[a]",
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            str(args.crf),
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            final_mp4,
        ]
    )
    subprocess.check_call(ffmpeg_cmd)

    total_dur = probe_duration(final_mp4)
    print(f"\n=== FINAL: {final_mp4} ({os.path.getsize(final_mp4):,} bytes) ===")
    print(probe_media(final_mp4))

    cols, rows = (int(x) for x in args.tile.lower().split("x"))
    frames = max(1, cols * rows)
    interval = max(0.5, total_dur / (frames + 0.2))
    contact = os.path.join(args.out_dir, "contact_sheet.jpg")
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-i",
            final_mp4,
            "-vf",
            f"fps=1/{interval:.3f},scale=320:-1,tile={args.tile}",
            "-frames:v",
            "1",
            "-update",
            "1",
            contact,
        ]
    )
    print(f"Contact sheet saved: {contact}")


if __name__ == "__main__":
    main()
