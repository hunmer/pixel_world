---
name: grid-guided-character-sheet
description: >-
  Uses invisible framed grid templates, head-to-body alignment ticks, and color-coded
  joint mannequins to constrain character proportions, multi-view alignment (SIDE / FRONT / BACK),
  and multi-scale chibi conversion (8H / 6H / 3H / 2H) via libtv CLI. Prioritizes Seedream 5.5
  with native transparent background (background=transparent) so borders/labels act only as
  invisible spatial guides and never appear in the final RGBA output. Use when the user asks
  for grid-constrained character sprite sheets, 3x3 single-character 9-variant turnaround sheets,
  chibi proportion conversion, or mannequin-driven character proportion sheets.
---

# Grid-Guided Character Sheet Generation (`libtv` + Seedream 5.5)

Constrains AI image generation spatially using **framed grid templates** or **color-coded joint mannequins**, while instructing the model to **strip all frames, ticks, and text** and output **native transparent RGBA** (`background=transparent`).

## Default Model & Benchmark Notes

- **Default (Recommended): `Seedream 5.5`**
  - Settings: `-s "model=Seedream 5.5" -s modeType=image2image -s ratio=16:9 -s quality=2K -s background=transparent`
  - Strengths: Cleanest native RGBA alpha edges (zero chroma fringe), highest 2K resolution (`2816×1584`), faithfully removes all guide borders/text while keeping exact 3×3 coordinates, top/bottom alignment, and 16-bit pixel style.
- **Alternative 1: `Lib Image 2.6 Pro`** (`-s ratio=16:9 -s resolution=2K -s quality=high -s output_format=png -s background=transparent`)
  - Strengths: Strictest pose/empty-hands obedience and ultra-sharp cel-shaded anime lineart (`2048×1152`). Watch for faint cyan matte dots on light skin tones.
- **Alternative 2 (White-BG only): `MiniMax H3 Image`** (`-s ratio=16:9 -s quality=2K`)
  - Strengths: Exceptional 4-scale symmetry & consistency on mannequin-driven dressing; no native alpha channel.
- **Avoid for color-coded mannequins: `Kling Image 4.0`** — tends to leak mannequin joint colors (purple thighs, yellow hands) onto 3H/2H chibi outputs.

Requires `libtv` logged in and `.libtv/project.json` in the project root (`e:\pixel_world`).
Scripts live in `S = ".agents/skills/grid-guided-character-sheet/scripts"`.

---

## Workflow A: Single-Character 3×3 Nine-Variant Turnaround (Pixel Chibi)

Best for turning a tall anime concept turnaround into **9 clean 2-head chibi pixel candidates** (`SIDE / FRONT / BACK` per cell) so the user can pick the best one with zero cross-character drift.

### 1. Generate & Upload the Transparent 3×3 Guide

```powershell
python ".agents/skills/grid-guided-character-sheet/scripts/make_grid_template.py" `
  --mode 3x3-2head --out gen/refs/template_3x3_2head_rgba.png

libtv upload "template_3x3_2head_rgba" -f gen/refs/template_3x3_2head_rgba.png
```

Upload your pixel style ref (e.g. `style_ref.jpg`), optional 2-head proportion anchor (an already-approved 2-head sprite), and the cropped single-character concept ref.

### 2. Run Seedream 5.5 (Invisible Guide + Borderless Transparent Output)

```powershell
$prompt = @'
Use {{Node <TPL_KEY>}} (16:9) ONLY as an INVISIBLE spatial layout guide to position 9 candidate variations (3x3 grid, each cell having SIDE / FRONT / BACK left-to-right) of the EXACT SAME SINGLE CHARACTER from {{Node <CHAR_KEY>}}, drawn in the EXACT chunky 2-HEAD-TALL chibi 16-bit SNES/Octopath pixel art style, big rounded pixel head (head = 45% of total height, short compact body+legs = 55% of total height), thick dark outlines, and flat shading of {{Node <ANCHOR_KEY>}} and {{Node <STYLE_KEY>}}.

CRITICAL RULES:
1. NO BORDERS OR TEXT: DO NOT draw ANY blue outer frames, grey inner boxes, alignment tick marks, grid lines, #1-#9 numbers, or SIDE/FRONT/BACK text labels! Completely REMOVE all borders, lines, frames, and text from the guide!
2. PURE TRANSPARENT OUTPUT: Output ONLY the 27 clean pixel-art character sprites (3x3 groups of 3 views: SIDE facing left, FRONT symmetrical straight ahead, BACK symmetrical back) floating cleanly on a 100% PURE TRANSPARENT RGBA BACKGROUND.
3. STRICT 2-HEAD CHIBI & ALIGNMENT: Every sprite MUST match the exact squat 2-head chibi ratio of {{Node <ANCHOR_KEY>}}. Within every group, the top of the head and bottom of the boots/shoes MUST align on the exact same horizontal lines across SIDE, FRONT, and BACK.
4. EMPTY HANDS (optional): Both hands MUST be empty and relaxed naturally at the character's sides — strap weapons on back or sheathe at waist/hip instead.
5. LOCK COLORS: Keep the exact same hair color and outfit colors in ALL 9 groups (no random recolors).

Character design from {{Node <CHAR_KEY>}}:
- <Bullet list of locked hair color, bareheaded/headgear, armor/outfit, cape, sheathed/back weapon>

Pure crisp hard-edge 16-bit pixel art, fully transparent RGBA background, ZERO frames, ZERO lines, ZERO text, no smoothing, no gradients.
'@

libtv node create "<NAME>_3x3_borderless" -t image `
  --left <TPL_KEY> --left <ANCHOR_KEY> --left <STYLE_KEY> --left <CHAR_KEY> `
  -s "model=Seedream 5.5" -s modeType=image2image -s ratio=16:9 -s quality=2K -s background=transparent `
  --prompt $prompt --run
```

### 3. Slice Directly into 9 Transparent PNGs

No line-inpainting needed when the output is borderless RGBA:

```powershell
python ".agents/skills/grid-guided-character-sheet/scripts/slice_borderless_3x3.py" `
  --input gen/refs/<NAME>_3x3_rgba.png `
  --out-dir gen/refs/<NAME>_variants `
  --prefix "<NAME>_var"
```

- Automatically detects if the model accidentally rendered an opaque pure-black (`#000000`) or pure-white (`#FFFFFF`) background and removes ONLY the exterior via border `floodFill` (preserving internal white armor highlights and black hair/outlines).

---

## Workflow B: Multi-Scale Proportion Mannequin (8H / 6H / 3H / 2H) → Character Dressing

Best for converting a character accurately across multiple head-to-body scales (`8-HEAD`, `6-HEAD`, `3-HEAD CHIBI`, `2-HEAD CHIBI`) with locked anatomical landmarks.

### 1. Build the 4-Scale Proportion Box Template

```powershell
python ".agents/skills/grid-guided-character-sheet/scripts/make_grid_template.py" `
  --mode proportion-4scale --out gen/refs/proportion_mannequin_template.png
libtv upload "proportion_mannequin_template" -f gen/refs/proportion_mannequin_template.png
```

### 2. Generate the Reusable Color-Coded Joint Mannequin

Run Seedream 5.5 (`background=auto`, keeping boxes & labels) to fill the 4 boxes with color-coded anatomical mannequins (beige head, sky-blue chest, indigo pelvis, teal arms, orange arm joints, lavender legs, coral-red leg joints, yellow hands/feet). Reuse this generated mannequin node for all characters.

### 3. Dress Any Character onto the Mannequin (Borderless Transparent)

Pass `--left <MANNEQUIN_NODE> --left <CHAR_REF_NODE>` to Seedream 5.5 with `-s background=transparent`, declaring the mannequin image as an **INVISIBLE proportion skeleton** and instructing it to remove all boxes, ticks, legend, ground line, and text.

---

## Gotchas & Hard-Won Rules

1. **Always use transparent templates for transparent outputs**: If the input grid template has a white background, models often keep white fills inside sub-boxes; drawing borders on `RGBA (0,0,0,0)` + `-s background=transparent` yields native transparent outputs.
2. **Never use wide dilation masks near character feet**: If you ever keep visible borders and erase them in post, wide `cv2.dilate` on the bottom sub-box border will eat shoes/golden shoe tips. Prefer the borderless prompt rule (Workflow A) so zero post-erasure is needed.
3. **Explicitly specify `BAREHEADED (NO HELMET)`** when describing cool dark-grey / charcoal hair next to silver plate armor, or the model may interpret "dark-grey + plate armor" as a knight helmet.
4. **Lock hair & outfit colors explicitly**: Without `LOCK HAIR COLOR in ALL 9 cells`, 3×3 variant sheets may drift into blonde/brown/black recolors on the bottom rows.
5. **One character per 3×3 sheet beats 9 different characters per sheet**: Putting 9 distinct characters in one 3×3 causes view-bleed and proportion drift; 1 character × 9 variants gives near-100% accuracy and easy cherry-picking.
6. **PowerShell CLI quoting**: Never put unescaped `"` inside `--prompt` strings passed to `libtv` on Windows PowerShell 5.1; use single-quoted here-strings `@' ... '@` without inner double quotes.
