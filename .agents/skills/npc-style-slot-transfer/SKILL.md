---
name: npc-style-slot-transfer
description: >-
  Transfers any character illustration (tall anime/concept art or chibi) into the exact style,
  head-to-body ratio, outline weight, and palette of an existing MxN NPC/chibi sprite sheet via
  libtv CLI. Primary workflow: (1) compress tall characters to a 2.5-head Mini chibi intermediate
  with Seedream 5.5, (2) fill a red-boxed slot on the existing sheet (Mode A: empty red box, or
  Mode B: extracted existing NPC silhouette + flat color blocks) using Lib Image 2.6 Pro (default)
  or General image V2.1 (single-stage Mode B), then (3) extract a clean transparent RGBA sprite.
  Includes an optional fallback/advanced mode (4-Column Exploded Parts + Merge) that generates
  a 5-row Spine/Live2D modular parts breakdown and merged full-body character in Column 4 for
  higher per-character resolution and reusable animation parts. Use whenever the user asks to
  transfer a character into an existing pixel or SD chibi sheet's style, fill an empty slot,
  or produce style-matched exploded character parts + merged sprite.
---

# NPC Style Slot Transfer (`libtv`, Two-Stage Mini → Pixel Slot)

Migrates any character concept or illustration into the **exact pixel-art grid, 2–2.5 head chibi proportion, 1px dark outline, and isometric/3/4 stance** of an existing `MxN` NPC sprite sheet (e.g., a 3×3 sheet with 8 existing NPCs and 1 empty slot), then extracts a clean transparent RGBA sprite.

## Recommended Workflows & Model Selection

Backed by a 12-condition empirical benchmark ([references/benchmark.md](./references/benchmark.md)):

| Scenario | Recommended Pipeline | Model(s) | Why |
| :--- | :--- | :--- | :--- |
| **Default (Tall 6–8H concept art → Chibi pixel NPC)** | **Two-Stage** (`-Stage two-stage -Mode box` or `guide`) | Stage 1: `Seedream 5.5` → Stage 2: `Lib Image 2.6 Pro` | Closing the 7H→2.5H proportion gap first eliminates sub-pixel/anime drift; `Lib Image 2.6 Pro` locks coarse pixel blocks 1:1 in both Mode A and Mode B. |
| **Already have a 2–3H Mini/chibi character** | **Stage 2 only** (`-Stage slot -Mode box` or `guide`) | `Lib Image 2.6 Pro` | Mode A (`box`) needs zero manual color-block prep; add Mode B (`guide`) if you want strict weapon/wing/silhouette placement. |
| **Single-stage direct 7H → Pixel (skip Stage 1)** | **Stage 2 + Mode B** (`-Stage slot -Mode guide`) | `General image V2.1` | Strictly obeys the extracted coarse pixel silhouette + 4px color blocks (best single-stage 1:1 pixel-grid lock, low drift on untouched NPCs). |
| **Avoid in Stage 2** | Do **not** use `Seedream 5.5` for Stage 2 low-res pixel fill | — | Strong copy-paste prior causes smooth vector/high-res paste-ins (especially when fed a Mini ref). Use `Seedream 5.5` **only** for Stage 1 chibi compression. |

Requires `libtv` logged in and `.libtv/project.json` in the cwd (`libtv project use <canvas-uuid>`).
Run from the project root with `$S = ".agents/skills/npc-style-slot-transfer/scripts"`.

### Fallback When `libtv` Is Unavailable (IMPORTANT)

Before running `generate.ps1`, check whether `libtv` is installed and authenticated (`Get-Command libtv -ErrorAction SilentlyContinue; libtv account info`).
- **If `libtv` is NOT installed or NOT logged in**: **Do NOT fabricate HTTP calls or silently abort.** Immediately inform the user that local `libtv` is unavailable and **ask the user to provide an alternative image-generation channel/backend** (for example: OpenAI GPT-Image API, Google Gemini / NanoBanana API, Volcengine Seedream API, local ComfyUI workflow, an installed image-generation MCP tool, or manual web UI upload).
- **Everything else remains 100% local & reusable**: Still run all Python scripts (`make_slot_ref.py`, `prep_next_pass.py`, `extract_slot.py`, `make_parts_4col.py`) locally and render the exact prompt from `templates/*.txt` (replacing `{{Node ...}}` placeholders with the backend's image reference syntax such as "Image 1 / Image 2"), then send the prepared reference image(s) + prompt through the user's chosen channel and continue post-processing (`prep_next_pass.py` / `extract_slot.py`) on the returned image.

---

## Step-by-Step Procedure

### 1. Prepare the Target-Slot Reference Sheet (`make_slot_ref.py`)

Auto-detects the empty slot (or uses `--target-slot r,c`), draws a clean red guide box aligned to the row's foot baseline, and writes `<out>.meta.json` for automatic extraction later.

**Mode A (Red-boxed empty slot — fastest, recommended with Two-Stage + `Lib Image 2.6 Pro`):**

```powershell
python "$S/make_slot_ref.py" `
  --sheet path/to/npcs.png `
  --out gen/npc_transfer/ref_box.png `
  --mode box --rows 3 --cols 3 --target-slot auto --pixel-size 4
```

**Mode B (Red box + extracted existing NPC contour + flat color blocks — best for strict silhouette locking or single-stage `General image V2.1`):**

```powershell
python "$S/make_slot_ref.py" `
  --sheet path/to/npcs.png `
  --out gen/npc_transfer/ref_guide.png `
  --mode guide --rows 3 --cols 3 --target-slot auto --template-slot auto --pixel-size 4 `
  --hair "#F2E0A2" --skin "#E8B6A2" --eye "#4A90D9" `
  --top "#ECF0F7" --bottom "#708AAE" --accent "#CCA85C" --boots "#ECF0F7" `
  --extras "wings,spear-left,headgear"
```

- `--template-slot auto` picks the cleanest (narrowest) existing NPC on the sheet as the neutral body skeleton; pass `--template-slot 2,1` to pin a specific NPC's pose/proportions.
- Inspect the generated `ref_box.png` / `ref_guide.png` visually to verify the red box has clean margin and doesn't touch adjacent sprites.

### 2. Generate via `libtv` (`generate.ps1`)

**Option 1 — Recommended Two-Stage Pipeline (7H illustration → 2.5H Mini → Pixel NPC):**

```powershell
& "$S/generate.ps1" -Stage two-stage -Mode box `
  -Char path/to/char.png `
  -SheetRef gen/npc_transfer/ref_box.png `
  -Name valkyrie_slot9 `
  -CharDesc "金色麻花辫长发、蓝色眼睛、银白羽翼头饰、白蓝骑士铠甲、金色腰带、白色天使羽翼、右手垂直握持银蓝长枪" `
  -Ratio 3:4 -OutDir gen/npc_transfer
```

- Uses `Seedream 5.5` for Stage 1 (`valkyrie_slot9_mini.png`), automatically uploads it, then runs `Lib Image 2.6 Pro` for Stage 2 (`valkyrie_slot9.png`).
- Switch `-Mode guide` + `-SheetRef gen/npc_transfer/ref_guide.png` if you want exact pose/wing/weapon layout locking (yields the highest overall coarse-pixel + detail quality).
- Pass `-Count 4` to generate 4 Stage-2 candidates in one run for cherry-picking.

**Option 1B — Iterative Multi-Pass Sampling (`-Passes 2`, Recommended for Ultra-Simplified Doodle / Lineless Low-Res Pixel Styles):**

When Pass 1 still retains too much source armor detail, dark outlines, or smooth shading (common on extreme-deformed 1.5H doodles or lineless glowing FGO-style low-res pixels), enable `-Passes 2` so `generate.ps1` automatically extracts the Pass-1 character via `prep_next_pass.py`, erases + re-boxes the target slot on the **full multi-sample reference sheet**, and runs Pass 2 to complete the final 50% of style simplification **without losing character identity to a single neighbor**:

```powershell
& "$S/generate.ps1" -Stage slot -Mode box -Passes 2 `
  -Char gen/npc_transfer/valkyrie_mini.png `
  -SheetRef gen/npc_transfer/ref_box.png `
  -MetaFile gen/npc_transfer/ref_box.meta.json `
  -Name valkyrie_iter2 `
  -Model "Lib Image 2.6 Pro" -Ratio 1:1 -Resolution 2K -LibQuality high `
  -StyleDesc "纯黑底无黑线粗方格厚涂辉光像素艺术，零黑线描边，大块发光蓝眼与冰蓝金白像素星芒" `
  -CharDesc "金色麻花辫、蓝眼、银白羽翼头饰、白蓝铠甲金腰带、白色天使羽翼、银蓝长枪" `
  -OutDir gen/npc_transfer
```

You can also run `prep_next_pass.py` standalone on any Pass-1 generated sheet to prepare Pass-2 inputs manually:

```powershell
python "$S/prep_next_pass.py" `
  --input gen/npc_transfer/pass1_sheet.png `
  --box-rel "0.665,0.635,0.975,0.975" `
  --out-char gen/npc_transfer/pass1_char.png `
  --out-sheet gen/npc_transfer/pass2_boxed.png
```

**Option 2 — Single-Stage Mode B (`General image V2.1`, skips Stage 1):**

```powershell
& "$S/generate.ps1" -Stage slot -Mode guide -Model "General image V2.1" `
  -Char path/to/char.png `
  -SheetRef gen/npc_transfer/ref_guide.png `
  -Name valkyrie_b1 `
  -CharDesc "金色麻花辫长发、蓝色眼睛、银白羽翼头饰、白蓝骑士铠甲、金色腰带、白色天使羽翼、右手垂直握持银蓝长枪" `
  -Ratio 3:4 -OutDir gen/npc_transfer
```

### 3. Extract Clean Transparent Sprite & Verify (`extract_slot.py`)

Uses the `.meta.json` saved in Step 1 to crop the target slot at any output resolution (1K/2K/4K), removes the solid sheet background via 4-connected border flood-fill (preserving interior white armor/highlights), strips stray edge fragments, optionally downscales to native pixel-art height, and renders a side-by-side verification strip next to two reference NPCs:

```powershell
python "$S/extract_slot.py" `
  --input gen/npc_transfer/valkyrie_slot9.png `
  --meta gen/npc_transfer/ref_box.meta.json `
  --out gen/npc_transfer/valkyrie_sprite_rgba.png `
  --native-auto `
  --preview gen/npc_transfer/valkyrie_preview.png
```

- Omit `--native-auto` if you want the full 2K cropped transparent PNG first, or pass `--native-height 48 --canvas 64x64` to match a fixed game sprite tile size.
- Open `valkyrie_preview.png` to verify pixel block scale, outline thickness, and palette consistency right beside the original sheet's NPCs.

---

## Optional Fallback / Advanced Mode: 4-Column Exploded Parts + Merge

Use this optional mode instead of direct full-sheet slot filling when:
- The reference sheet has many tiny characters (e.g. 5×8) so a single slot lacks resolution for fine face/armor detail;
- Direct slot transfer feels slightly flat or stiff and you want the model to learn the target style's modular anatomy;
- You want **both** the assembled full-body character **and** separated transparent modular parts (head/hair, torso, wings/cape, arms/hands, boots/legs, weapons) ready for Spine 2D / Live2D / Unity 2D rigging.

> **Model rule**: Always use **`Lib Image 2.6 Pro`** (`-Ratio 16:9 -Resolution 2K -LibQuality high`) for both Step 1 and Step 2. In benchmarks ([references/benchmark.md](./references/benchmark.md)), `Seedream 5.5` dropped the top merged box completely, and `General image V2.1` bled the target character into Column 3 (`MAE 16.44` vs `Lib Image 2.6 Pro`'s zero-bleed `9.96`).

### 1. Arrange 3 Reference Characters into a 4-Column Top Layout (`make_parts_4col.py`)

Crop 3 style-reference characters from a row of an existing sheet (or pass `--chars a.png,b.png,c.png`):

```powershell
python "$S/make_parts_4col.py" --step prep-top3 `
  --sheet path/to/sheet_5x8.jfif --rows 5 --cols 8 --row 5 `
  --out gen/parts_4col/step1_top3.png
```

### 2. Generate 5-Row Parts Breakdowns for Columns 1–3 (Column 4 Empty)

```powershell
& "$S/generate.ps1" -Stage parts-step1 `
  -SheetRef gen/parts_4col/step1_top3.png `
  -Name parts4col_step1 `
  -Model "Lib Image 2.6 Pro" -Ratio 16:9 -Resolution 2K -LibQuality high `
  -StyleDesc "日系手游 2 头身粗实暖深褐描边手绘 Q 版赛璐璐风格、简洁竖椭圆大眼、无像素化马赛克" `
  -OutDir gen/parts_4col
```

### 3. Draw Red Boxes on Column 4 (Top Merged + Bottom Parts)

```powershell
python "$S/make_parts_4col.py" --step box-col4 `
  --step1-sheet gen/parts_4col/parts4col_step1.png `
  --out gen/parts_4col/step2_col4_boxed.png
```

### 4. Generate Column 4's Modular Parts + Merged Full-Body Character

Pass the boxed 4-column table + your target Mini character reference (reusing the same `step2_col4_boxed.png` for any number of future characters!):

```powershell
& "$S/generate.ps1" -Stage parts-step2 `
  -SheetRef gen/parts_4col/step2_col4_boxed.png `
  -Char gen/npc_transfer/valkyrie_mini.png `
  -Name valkyrie_parts4col `
  -Model "Lib Image 2.6 Pro" -Ratio 16:9 -Resolution 2K -LibQuality high `
  -CharDesc "金色麻花辫长发、银白羽翼头饰、白蓝骑士铠甲、金色腰带、左右白色天使羽翼、银蓝长枪" `
  -StyleDesc "日系手游 2 头身粗实暖深褐描边手绘 Q 版赛璐璐风格、简洁竖椭圆大眼、无像素化马赛克" `
  -OutDir gen/parts_4col
```

### 5. Extract Merged Transparent Character & Individual Part PNGs

```powershell
python "$S/make_parts_4col.py" --step extract-col4 `
  --step2-sheet gen/parts_4col/valkyrie_parts4col.png `
  --out-dir gen/parts_4col/extracted `
  --prefix valkyrie --slice-parts
```

Outputs:
- `valkyrie_merged_rgba.png`: clean transparent full-body character assembled from Column 4's parts
- `valkyrie_parts_panel.png` & `valkyrie_col4_full.png`: inspection crops
- `valkyrie_parts/part_01.png .. part_NN.png`: every separated modular part sliced into an individual transparent RGBA PNG in reading order.

---

## Gotchas & Hard-Won Rules

1. **Always match `-Ratio` to the NPC sheet aspect ratio**: A `512×720` sheet fits `3:4`; a square 3×3 sheet should use `1:1`. Mismatched ratios cause cropping or vertical stretching of the existing 8 NPCs.
2. **Keep breathing room inside the red box**: Leave at least `8–12px` between the red box border and adjacent NPCs (and between the Mode B silhouette and the red border) so neighboring feet/weapons never bleed into the target slot.
3. **Never feed a clean vector Mini reference to `Seedream 5.5` in Stage 2**: Because the Mini reference already matches the target slot's chibi proportion and beige background, `Seedream 5.5` will copy-paste it verbatim without pixelating.
4. **PowerShell 5.1 quoting**: `generate.ps1` replaces embedded `"` with `'` automatically and caches uploaded files by SHA1 in `.libtv/ref_cache.json`. Do not add a `$count` local variable inside `generate.ps1` (case-insensitive collision with `-Count`).
5. **Interior whites survive flood-fill**: `extract_slot.py` keys out only pixels reachable from the crop border; if a dark-outlined sprite has a tiny gap in its outline touching the background, lower `--tol` (e.g. `--tol 24`) to prevent interior leaks.
