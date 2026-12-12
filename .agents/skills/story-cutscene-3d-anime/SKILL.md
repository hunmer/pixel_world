---
name: story-cutscene-3d-anime
description: >-
  Generates full multi-shot 3D anime JRPG cutscene videos (16:9, Japanese voiceover + SFX/BGM)
  from story/videos/cv*.md scripts via the libtv CLI using a proven two-stage pipeline:
  (1) Seedream 5.5 2K 16:9 2x2 3D-anime storyboard sheets anchored to character turnarounds,
  then (2) HappyWan (480P preview or 720P/1080P master) mixed2video expanding each storyboard
  panel into full-screen 16:9 motion with Japanese voice timbre references, followed by ffmpeg
  stitching and contact-sheet verification. Use whenever the user asks to generate a cutscene
  video, OP, or CG from story/videos/ scripts in 3D anime style via libtv.
---

# Story Cutscene — 3D Anime Pipeline (`Seedream 5.5` → `HappyWan`)

Proven two-stage workflow for turning any `story/videos/cv*.md` cutscene script into a coherent,
multi-act **3D anime JRPG cutscene** (`16:9`, Japanese voiceover, consistent characters & lighting)
using the `libtv` CLI.

## Why This Two-Stage Pipeline Works

1. **Stage 1 (`Seedream 5.5`, `2K`, `16:9`, `2×2` grid)** locks the exact **3D anime film / 3D JRPG**
   look (*Final Fantasy VII Rebirth* / *Granblue Fantasy: Relink* style — refined anime faces,
   sculpted 3D hair, PBR steel armor, volumetric lighting, zero 2D black outlines) and pins down
   every shot's composition before spending video-generation time.
2. **Stage 2 (`HappyWan`, `mixed2video`, `16:9`, `enableSound=on`)** takes each act's `Seedream 5.5`
   2×2 storyboard sheet as its primary visual base (plus character turnarounds and Japanese voice
   timbre clips) and expands each of the 4 panels in sequence into **full-screen 16:9** animated
   shots (`2–45s` per act).
3. **Stage 3 (`scripts/stitch_and_verify.py`)** downloads all acts, stitches them with `ffmpeg`
   into a single synced MP4, verifies streams via `ffprobe`, and outputs a 4×3 contact sheet for
   visual QA.

## Prerequisites & Asset Paths

- `libtv` CLI logged in (`libtv account info`) and workspace bound in `.libtv/project.json`.
- `ffmpeg` and `ffprobe` installed locally.
- Character turnarounds:
  `game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/characters/turnarounds/*.webp`
- Japanese voice reference clips (from `cut/`, **must be ≥ 2.0s** for HappyWan):
  `game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/audio/voice/cut/`

### Verified Voice Reference Clips (`≥ 2.0s`, Safe for HappyWan)

HappyWan enforces `mediaConstraints.audio.duration.min = 2` seconds. Use these verified clips
from `voice/cut/` (or `../voice_<char>_sample_ja.wav` if a longer clean sample is needed):

| Role / Character | Turnaround File | Verified `voice/cut/` Clip (≥ 2.0s) | Duration |
|---|---|---|---|
| **旁白（统一日配旁白音色）** | — | `voice_veteran_confused.wav` | 2.22s |
| `[帝国君主]`（原 `demon`） | `emperor.webp` | `voice_demon_confused.wav` | 2.99s |
| `[神权国圣座]` | `hierarch.webp` | `voice_hierarch_laugh.wav` | 2.22s |
| `[主角]` | `hero.webp` | `voice_hero_confused.wav` / `voice_hero_laugh.wav` | 2.82s / 2.13s |
| `[精灵同伴]` | `elf_companion.webp` | `voice_elf_companion_laugh.wav` | 2.82s |
| `[老将盾卫]` | `veteran_shieldbearer.webp` | `voice_veteran_confused.wav` | 2.22s |
| `[随军司祭]` | `priest.webp` | `voice_priest_laugh.wav` / `voice_priest_confused.wav` | 2.47s / 2.13s |

> Reusing one consistent narrator clip (`voice_veteran_confused.wav`) across every act keeps
> the Japanese narrator's voice identical from start to finish.

## Step-by-Step Procedure

### Step 1 — Partition the Script into Acts

- Read the target `story/videos/cvXX_*.md` script.
- Group consecutive shots into acts of **4 shots per act** (matching a `2×2` storyboard sheet),
  keeping each act's duration within **15–35 seconds** (HappyWan max is `45s`, sweet spot is
  `18–30s`).
- Translate all Chinese dialogue / narration lines into natural, dramatic Japanese for the
  video prompts.

### Step 2 — Create a Dedicated LibTV Group & Upload Assets

Never mutate `.libtv/project.json` with `libtv group use`; always pass `-g "<groupNodeKey>"`
explicitly on every command. Prefix every node name with `<cvXX>_` to avoid name collisions.

```bash
GRP_JSON=$(libtv group create "CVXX-标题")
GRP=$(echo "$GRP_JSON" | jq -r '.groupNodeKey')

# Upload only the turnarounds & ≥2s voice clips needed for this cutscene
libtv upload "cvXX_char_hero" -t image -g "$GRP" --x 40 --y 40 -f "$CHARS/hero.webp"
libtv upload "cvXX_voice_narrator" -t audio -g "$GRP" --x 360 --y 40 -f "$VOICE/voice_veteran_confused.wav"
```

Record the returned `nodeKey` (`i-...` / `a-...`) for every uploaded asset and reference them
with `{{Node <nodeKey>}}` in prompts.

### Step 3 — Stage 1: Generate 2×2 3D-Anime Storyboard Sheets (`Seedream 5.5`)

Run one `Seedream 5.5` node per act (all acts can run in parallel; ~35–45s each):

- `-s "model=Seedream 5.5"`
- `-s modeType=image2image` (max **10** reference images per node)
- `-s ratio=16:9`
- `-s quality=2K` (note: Seedream 5.5 uses `quality`, **not** `resolution`)
- `-s background=opaque`

```bash
libtv node --x 800 --y 40 create "cvXX_sb_part1" -t image -g "$GRP" \
  -s "model=Seedream 5.5" -s modeType=image2image -s ratio=16:9 -s quality=2K -s background=opaque \
  --left <char1Key> --left <char2Key> \
  --prompt 'A clean 2x2 grid of 4 equal 16:9 widescreen frames in high-end 3D anime film / 3D JRPG cutscene style (Final Fantasy VII Rebirth, Granblue Fantasy: Relink, and Unreal Engine 5 3D anime CGI cinema). Every character is rendered as a polished 3D-modeled stylized anime character with refined Japanese anime facial features, expressive eyes, sculpted 3D hair volumes, soft subsurface skin shading, no flat 2D black ink outlines, paired with detailed 3D PBR metallic armor, simulated cloth physics, volumetric god rays, atmospheric fog, and cinematic 3D depth of field. Thin clean dark borders between the 4 panels, no text, no labels, no UI.

Top-Left Panel (S01): ...
Top-Right Panel (S02): ...
Bottom-Left Panel (S03): ... (translating {{Node <char1Key>}} into polished 3D anime CGI ...)
Bottom-Right Panel (S04): ...' \
  --run
```

Download and visually inspect all storyboard PNGs before running Stage 2.

### Step 4 — Stage 2: Animate Each Act Full-Screen (`HappyWan`)

Attach the act's **Seedream 5.5 storyboard node first** (`--left <sbNodeKey>`), followed by the
act's character turnarounds and Japanese voice audio refs. Run all acts in parallel (~6–9 min
per act at `480P`):

- `-s "model=HappyWan"`
- `-s modeType=mixed2video`
- `-s ratio=16:9`
- `-s resolution=480P` (use uppercase `480P` for fast preview; `720P` or `1080P` for final master)
- `-s duration=<actSeconds>` (integer `2..45`)
- `-s enableSound=on`

```bash
libtv node --x 1300 --y 40 create "cvXX_hw_part1" -t video -g "$GRP" \
  -s "model=HappyWan" -s modeType=mixed2video -s ratio=16:9 -s resolution=480P -s duration=29 -s enableSound=on \
  --left <sbNodeKey> --left <char1Key> --left <char2Key> \
  --left <narratorAudioKey> --left <char1AudioKey> \
  --prompt 'High-end 3D anime film / 3D JRPG cutscene (Final Fantasy VII Rebirth / Unreal Engine 5 3D anime CGI style), strictly matching the 3D anime visual style, lighting, PBR armor, and 4-shot composition of storyboard reference {{Node <sbNodeKey>}}. IMPORTANT: Render every shot as a FULL-SCREEN 16:9 cinematic camera shot (never show a 2x2 grid or borders), animating each of the 4 storyboard panels in sequence with smooth 24fps 3D camera motion, volumetric lighting, and no on-screen subtitles or text.

[00:00-00:07] Animate Top-Left panel of {{Node <sbNodeKey>}} full-screen: ... Solemn Japanese male narrator using the voice timbre of {{Node <narratorAudioKey>}} speaks in Japanese: 「…」 ...
[00:07-00:15] Animate Top-Right panel of {{Node <sbNodeKey>}} full-screen: ...
[00:15-00:22] Animate Bottom-Left panel of {{Node <sbNodeKey>}} full-screen: ... ({{Node <char1Key>}}) ... speaks in Japanese using the voice timbre of {{Node <char1AudioKey>}}: 「…」 ...
[00:22-00:29] Animate Bottom-Right panel of {{Node <sbNodeKey>}} full-screen: ...' \
  --run
```

### Step 5 — Stage 3: Download, Stitch & Verify

Run the bundled helper script from the repo root:

```bash
python3 .agents/skills/story-cutscene-3d-anime/scripts/stitch_and_verify.py \
  --group "$GRP" \
  --nodes <part1NodeKey> <part2NodeKey> <part3NodeKey> \
  --out-dir story/videos/out/cvXX_3danime_480p \
  --output cvXX_3danime_480p.mp4
```

Then visually inspect the generated `contact_sheet.jpg` to confirm:
- Every shot expanded cleanly to full-screen 16:9 (zero 2×2 grid borders).
- Character appearances match the 3D-anime storyboard sheets and turnarounds.
- `ffprobe` confirms expected total duration, `h264` video, and `aac` stereo audio.

## Model Selection Notes & Gotchas

- **Why `Seedream 5.5` for 3D anime storyboards?**
  - `General Image 3` tends to pull 2D cel-shaded outlines from 2D turnaround refs.
  - `Lib Image 2.6 Pro` excels at hyper-realistic AAA 3D (*Elden Ring* / *FF16*), less anime.
  - `Seedream 5.5` nails the exact **3D anime JRPG** balance (anime faces + 3D lighting/PBR).
- **Exact CLI flags**:
  - `Seedream 5.5`: `-s "model=Seedream 5.5" -s quality=2K -s ratio=16:9 -s background=opaque` (max 10 images).
  - `HappyWan`: `-s "model=HappyWan" -s modeType=mixed2video -s ratio=16:9 -s resolution=480P -s duration=<N> -s enableSound=on` (uppercase `P` in `480P`/`720P`/`1080P`; audio refs must be `2–45s`).
  - Always pass `modelName` (e.g. `HappyWan`, `Seedream 5.5`), never `modelKey`.
- **No grid bleed**: Always include `Render every shot as a FULL-SCREEN 16:9 cinematic camera shot (never show a 2x2 grid or borders)` and start each `[MM:SS-MM:SS]` block with `Animate <Corner> panel of {{Node <sbNodeKey>}} full-screen:`.
- **Transient upload errors**: If `libtv upload` hits a transient `fetch failed`, simply retry only the remaining files into the same `$GRP`.
