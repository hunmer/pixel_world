set -e
k="$1"; x="$2"; y="$3"; dx="$4"
magick "base.png" -region 25x12+0+39 -channel A -evaluate set 0 +channel +region -region 22x10+42+43 -channel A -evaluate set 0 +channel +region -fill "#141321" -draw 'line 25,39 24,43 line 24,43 26,45 line 41,44 41,48' -roll "$(printf "%+d" "$dx")+0" "torso.png"
magick "torso.png" -fill "#141321" -draw "polygon $((26+dx)),43 $((30+dx)),42 $x,$((y-3)) $x,$((y+3)) $((27+dx)),48 $((25+dx)),46" -fill "#636277" -draw "polygon $((27+dx)),44 $((30+dx)),43 $x,$((y-2)) $x,$((y+2)) $((27+dx)),47 $((26+dx)),46" "armor.png" -geometry "+$((26+dx))+$((y-3))" -composite "fore.png" -geometry "+$((x-9))+$((y-3))" -composite "glove.png" -geometry "+$((x-3))+$((y-3))" -composite "body$k.png"
