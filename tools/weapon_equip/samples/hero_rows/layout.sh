set -e
cd "$1"
for n in 78 79 80 81 82 83 84 85 86 87 88 89 90 91 92 93 94 95 96 97 6 7 8 9 10 11; do
magick "orig.png" -crop "64x64+$((n%6*64))+$((n/6*64))" +repage -gravity south -background white -splice 0x10 -gravity north -chop 0x10 "f$n.png"
done
magick "f78.png" "f79.png" "f80.png" "f81.png" "f78.png" "f79.png" "f80.png" "f81.png" +append "a.png"
magick f{82..89}.png +append "b.png"
magick f{90..97}.png +append -flop "c.png"
magick "f78.png" f{6..11}.png "f78.png" -flop +append "e.png"
magick -size 512x128 xc:white -sample 400% -fill none -stroke "#ef2929" -strokewidth 3 -draw "$(for x in {0..7};do for y in 0 1;do echo "rectangle $((x*256+14)),$((y*256+24)) $((x*256+241)),$((y*256+222))";done;done)" "blanks.png"
magick "a.png" "b.png" -append -sample 400% "up.png"
magick "e.png" "c.png" -append -sample 400% "down.png"
magick "up.png" "blanks.png" "down.png" -append "rows.png"
magick "m.png" -sample 400% "guide.png"
magick "rows.png" -sample 50% "layout.png"
