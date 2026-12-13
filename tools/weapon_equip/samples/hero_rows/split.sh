set -e
cd "$1"
magick "result.png" -sample 2048x1536! -crop 2048x512+0+512 +repage -crop 256x256 +repage -gravity center -extent 228x216 -alpha set -fuzz 12% -fill none -draw 'alpha 0,0 floodfill' -gravity northwest -trim +repage "cut%02d.png"
magick identify -format '%f %wx%h\n' cut*.png
magick montage cut*.png -tile 8x2 -geometry 130x130+0+0 -background "#dae0ea" "inspection.png"
