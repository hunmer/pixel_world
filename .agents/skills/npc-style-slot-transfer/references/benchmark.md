# Empirical Benchmark: Character-to-NPC-Sheet Pixel Style Transfer (12-Condition A/B Matrix)

Tested on transferring a 7-head-tall anime illustration (`816×1456`, angel valkyrie knight) into the empty 9th slot of an isometric 3×3 chibi pixel NPC sheet (`512×720`, 8 existing sprites, ~4px grid, ~2.2-head ratio, 1px dark outline) at `ratio=3:4`, `2K`.

> **Model alias note**: `nanobanana 2.1` = `General image V2.1` (`nebula-2.1`) in `libtv` CLI; `gpt image 2.6` = `Lib Image 2.6 Pro` (`lib-image-2.6-s`) in `libtv` CLI.

## 1. Round 1 (Direct 7-Head Source) vs Round 2 (2.5-Head Mini Intermediate)

| Setup | Seedream 5.5 | nanobanana 2.1 | gpt image 2.6 |
| :--- | :--- | :--- | :--- |
| **A1** (7H + Empty Red Box) | ❌ Non-pixel smooth vector chibi (`MAE 14.1`) | ⚠️ Pixelated but too tall (~3.5H), ~2× finer pixels, framing drift (`MAE 38.7`) | ✅ Strong chunky pixel art, correct 2.2H ratio & 3/4 stance (`MAE 27.5`) |
| **B1** (7H + Contour & Color Blocks) | ⚠️ Forced into pixel art, but ~2× finer mixels (`MAE 22.9`) | 🏆 **Best strict 1:1 coarse pixel grid lock** & 2.2H stance (`MAE 17.2`) | ⚠️ High detail fidelity, but ~1.5× finer sub-pixels on face/wings (`MAE 28.7`) |
| **A2** (2.5H Mini + Empty Red Box) | ❌ Copy-pastes vector mini directly (`MAE 18.9`) | ✅ Major jump: fixes 3.5H tall bug & drift (`MAE 17.1`), ~1.3× finer pixels | 🏆 **Near-perfect coarse pixel art with zero contour prep** (`MAE 26.9`) |
| **B2** (2.5H Mini + Contour & Color Blocks) | ❌ **Regresses vs B1**: pastes smooth vector over guide (`MAE 14.3`) | ✅ Clean & faithful, slightly finer (~1.3×) than B1 (`MAE 17.3`) | 🏆 **#1 overall quality + coarse pixel lock** (eliminates B1 sub-pixel drift, `MAE 28.3`) |

*MAE = Mean Absolute Error on the top 2 rows (first 6 existing NPCs) against the original sheet; lower means less unintended drift on untouched slots.*

## 2. Why Each Model Behaves This Way

1. **`gpt image 2.6` + Two-Stage Mini Intermediate (Default Recommended)**:
   - Strongest in-context pixel-style imitation across all models.
   - When the source image is a tall 7-head illustration, giving it a rough contour guide (B1) tempts it to "upscale/refine" into finer sub-pixels; closing the head-to-body gap first with a 2.5-head Mini intermediate completely eliminates sub-pixel drift in both **A2** (zero contour prep) and **B2** (contour+color-block lock).
2. **`nanobanana 2.1` + Single-Stage B1 (Contour & Color Blocks)**:
   - When given a tall 7-head source + extracted coarse pixel contour/color blocks, `nanobanana 2.1` obeys the coarse pixel block scale almost 1:1 (best single-stage strict pixel-grid match).
   - When given a sharp vector Mini reference in B2, it shifts weight toward the crisp vector edges, making pixels slightly finer than B1.
3. **`Seedream 5.5` (Use ONLY for Stage 1 Chibi Compression, NOT Stage 2 Low-Res Pixel Fill)**:
   - Excels at compressing a 7-head anime illustration into a clean, faithful 2.5-head chibi character (Stage 1) with zero anatomy errors.
   - Fails low-res pixel transfer in Stage 2 because its strong subject-preservation prior copy-pastes smooth vector/high-res textures straight into the slot—especially when the reference already shares the slot's proportion/background (A2/B2).

## 3. Recommended Decision Matrix

- **Best overall quality & fastest repeatable workflow (Two-Stage, Default)**:
  1. Stage 1 (`Seedream 5.5`): 7H source → clean 2.5H Mini chibi reference.
  2. Stage 2 (`gpt image 2.6` + Mode A red-box empty slot): drop straight into the NPC sheet; add Mode B contour+color blocks if you need strict pose/silhouette/weapon placement locking.
- **Best single-stage workflow (when you already have a coarse contour+color-block guide and skip Stage 1)**:
  - `nanobanana 2.1` + Mode B (extracted existing NPC silhouette + 4px flat color blocks).

## 4. Cross-Style Generalization Test: 5×8 Bold-Outlined SD Chibi Sheet (Non-Pixel)

Tested the exact same 2.5H Mini character reference in an empty slot `(5, 4)` of a 5×8 cel-shaded, bold warm-brown-outlined 2H SD chibi RPG sheet (33 existing characters, `#919191` grey background, `2K`, Mode A red box):

| Model | Style Transfer Result | Top-4-Rows MAE | Verdict |
| :--- | :--- | :---: | :--- |
| **Seedream 5.5** (`ratio=4:3`) | ❌ Copy-pasted Mini ref verbatim (only added ground shadow); thin lines & ~2.8H ratio clash sharply with 2H neighbors | 20.11 | Copy-paste trap — no true style transfer |
| **nanobanana 2.1** (`ratio=5:4`) | ❌ Copy-pasted Mini ref verbatim (not even adding ground shadow); thin lines & unchanged anime face | 26.63 | Copy-paste trap — no true style transfer |
| **gpt image 2.6** (`ratio=5:4`, `quality=high`) | 🏆 **True style re-drawing**: re-proportioned to exact big-head 2H SD ratio, bold warm dark-brown outlines, cute oval eyes, warm cel shading, exact ground shadow & baseline alignment | 29.17 | **Only model achieving genuine in-context slot style transfer** |

**Takeaway**: `gpt image 2.6` is the clear default for Stage 2 slot style transfer across **both** retro pixel-art sheets and hand-drawn bold-outlined SD chibi sheets; `Seedream 5.5` and `nanobanana 2.1` tend to copy-paste already-chibi inputs verbatim in Mode A.

## 5. Optional Fallback Mode Benchmark: 4-Column Exploded Parts + Merge (16:9, 2K)

Tested using the 3 bottom-row characters from the 5×8 SD chibi sheet arranged in Columns 1–3 with Step-1 generated 5-row Spine/paper-doll parts breakdowns below them, and Column 4 boxed (top = merged full body, bottom = 5-row exploded parts) using the 2.5H Mini character reference:

| Model | Col 4 Top (Merged Full Body) | Col 4 Bottom (5-Row Parts) | Cols 1–3 Preservation MAE | Verdict |
| :--- | :--- | :--- | :---: | :--- |
| **Seedream 5.5** | ❌ **Dropped completely** (left top box blank grey) | ✅ Crisp parts, but thinner outlines & anime-mini proportions | 13.02 | Fails dual-box instruction |
| **nanobanana 2.1** | ✅ Better outlines/eyes than 5×8 test, slightly tall (~2.4H) | ⚠️ Missing headgear, only 1 wing, faceless head artifact | 16.44 (**❌ Severe cross-column bleed**: overwrote Col 3 Fox Warrior's parts with Valkyrie armor & recolored Col 2 cape blue) | Unacceptable cross-column contamination |
| **gpt image 2.6** | 🏆 **Higher resolution & expression fidelity than 5×8 test**; exact 2H height, baseline, bold warm-brown outlines & ground shadow | 🏆 **Complete 5-row self-consistent Spine parts** (head/braid/circlet, torso+both wings, 5 gauntlets, boots+skirt flaps, horizontal lance+back cape), zero overlap | **9.96 (zero bleed)** | 🏆 **Undisputed champion** for parts-split + merge mode |

**When to use this optional fallback mode**:
- When the target sheet has many tiny characters (e.g. 5×8) so a single slot lacks resolution for fine face/armor detail.
- When you want **both** the style-transferred full-body character **and** modular separated transparent parts (head, torso, wings, arms, boots, weapons) ready for Spine 2D / Live2D / Unity 2D rigging.
- Always use **`gpt image 2.6`** (`ratio=16:9`, `resolution=2K`, `quality=high`) for both Step 1 and Step 2.

## 6. Iterative Multi-Pass Sampling (`-Passes 2`) on Extreme-Gap Styles

Tested on two extreme-simplification styles where Pass 1 still retained excessive armor detail / dark outlines from the 2.5H Mini reference (`gpt image 2.6`, `2K`, `quality=high`):

| Target Style | Pass 1 Result (Mini Ref → Multi-Sample Sheet) | Pass 2 Result (Pass-1 Crop → Re-Boxed Multi-Sample Sheet) | Why It Beats Single-Sample Degradation Strips |
| :--- | :--- | :--- | :--- |
| **1.5H Genshin Doodle Chibi** (7 diverse samples on sheet) | Cute vertical eyes & blush, but retained layered metallic armor & shading | 🏆 **10/10 Seamless**: armor completely simplified into flat white/blue dress + gold ribbon, 1.5H stubby pointed feet, single-weight soft brown lines, **zero neighbor identity bleed** | 7 diverse samples define pure style without pulling hair/leaves toward any single neighbor (unlike 1-sample strips) |
| **FGO Lineless Glowing Pixel** (8 diverse samples on pure black) | Matching sparkles & crest, but retained dark outlines & semi-smooth anime armor | 🏆 **10/10 Seamless**: 100% lineless chunky square pixel clusters matching all 8 FGO sprites 1:1 in block size, glowing blue pixel eyes, simplified armor blocks & crisp `Valkyrie` label, **zero identity bleed** | Multi-sample 8-character context locks exact low-res pixel block size while preserving 100% Valkyrie identity |

**Key Rule**: Whenever a single pass leaves residual source complexity (armor seams, dark outlines, or sub-pixel smoothing), run **`-Passes 2`** on the **full multi-sample sheet** rather than narrowing down to a single style-reference character.



