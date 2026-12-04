#!/bin/bash
# Batch: 3x4 expression sheets with Lib Image 2.6 Pro (4:3, 2K, high, transparent), refs = cropped busts.
export PATH="$HOME/.libtv:$PATH"
cd /Users/Zhuanz/Documents/pixel_world/gen/new || exit 1
mkdir -p expressions

P='Using the character in {{Node "ref-SLUG"}} as the exact identity reference, draw a 3-row × 4-column expression sheet (12 cells, 3 rows of 4) of the SAME character: the same face, hairstyle, hair color, eyes, skin tone, armor, cloak and colors as the reference, bust portraits (head and shoulders, front view, same head size and position in every cell, evenly aligned on a clean grid, fully transparent background). Each cell shows only the head-and-shoulders bust with a different facial expression, in this exact order reading left to right, top to bottom: Row 1: calm neutral / default smile / happy laughing / gentle warm smile. Row 2: sad / worried / angry / stern serious. Row 3: surprised / puzzled confused / shy embarrassed / blushing. Expressions are conveyed by eyes, eyebrows and mouth only; keep the body, armor and clothing identical across all cells. Same art style and line quality as the reference. No text, no labels, no grid lines, no cell borders, no background.'

SLUGS="imperial-officer young-crusader ash-folk-berserker veteran-shieldbearer worldweary-priest aristocratic-knight mercenary-archer young-swordsman pegasus-knight knight-officer young-thief elf-woman elderly-pontiff iron-willed-emperor"

i=1
for s in $SLUGS; do
  i=$((i+1)); y=$((i*420)); echo "=== $s"
  [ -f "expressions/$s-表情.png" ] && { echo skip; continue; }
  up=""; for t in 1 2 3; do up=$(libtv upload "ref-$s" -t image -f "expressions/refs/$s.png" --x 0 --y "$y" </dev/null 2>&1) && break; echo "upload retry $t"; sleep 3; up=""; done
  [ -z "$up" ] && { echo "UPLOAD FAIL $s"; continue; }
  for t in 1 2; do
    libtv node --x 520 --y "$y" create "$s-表情" -t image --left "ref-$s" \
      -s "model=Lib Image 2.6 Pro" -s modeType=image2image -s ratio=4:3 -s quality=high -s resolution=2K -s background=transparent -s output_format=png -s count=1 \
      --prompt "${P/SLUG/$s}" --run </dev/null >/dev/null 2>&1 && break
    echo "gen retry $t"; sleep 3; libtv node delete "$s-表情" </dev/null >/dev/null 2>&1 || true
  done
  libtv download -n "$s-表情" -o expressions --watermark false </dev/null >/dev/null 2>&1 || echo "DL FAIL $s"
  ls "expressions/$s-表情.png" >/dev/null 2>&1 && sips -g pixelWidth -g pixelHeight -g hasAlpha "expressions/$s-表情.png" | tail -3 | tr '\n' ' '; echo
done
echo "=== DONE"
