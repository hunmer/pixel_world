set -e
sword="$PWD/tools/weapon_equip/assets/weapons/iron_sword.png"
cd "$1"
magick "$sword" -background none -gravity north -extent 11x57 -gravity center -extent 65x65 -sample 49x49 "weapon.png"
i=0
while read src h shift x y angle delay; do
 k=$(printf "%02d" "$i")
 magick "cut$src.png" -sample "x$h" -gravity south -background none -extent 64x64 -roll "${shift}-1" "body$k.png"
 if [[ "$src" == 21 ]];then bash "arm.sh" "$k" "$x" "$y" "$((shift-4))";fi
 magick "weapon.png" -virtual-pixel transparent -filter point -distort SRT "$angle" -region 4x4+22+22 -channel A -evaluate set 0 +channel +region "rot.png"
 magick "body$k.png" -gravity center -background none -extent 96x80 -gravity northwest "rot.png" -geometry "+$((x-8))+$((y-16))" -compose over -composite "equip$k.png"
 magick "equip$k.png" -background "#dae1eb" -alpha remove -sample 600% "p$k.png"
 args+=(-delay "$delay" "p$k.png")
 i=$((i+1))
done < "keys.txt"
magick "${args[@]}" -loop 0 "slash.gif"
magick body??.png +append "strip.png"
magick montage equip??.png -tile 4x4 -geometry +0+0 -background "#dae1eb" "grid.png"
magick "grid.png" -sample 300% "review.png"
