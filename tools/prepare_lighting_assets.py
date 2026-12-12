from PIL import Image, ImageDraw
from pathlib import Path

root = Path(__file__).resolve().parents[1]
asset_dir = root / "game/assets/buildings/medieval_watchtower"
src = Image.open(root / "game-archive/game_data/projects/2d6d852c-42f8-4276-a3b7-5bcd6cf66f4a/content/buildings/medieval_watchtower/sheet.png").convert("RGBA")
ai = Image.open(asset_dir / "normal.png").convert("RGBA").resize(src.size, Image.Resampling.LANCZOS)
ai.putalpha(src.getchannel("A"))
ai.save(asset_dir / "normal.png", format="PNG", optimize=True)

props = root / "game/assets/props"
props.mkdir(parents=True, exist_ok=True)
size = 64
sheet = Image.new("RGBA", (size * 4, size), (0, 0, 0, 0))
for d in range(4):
    draw = ImageDraw.Draw(sheet)
    x = d * size
    # pixel-art wooden shaft and iron bracket
    draw.rectangle((x+30, 24, x+34, 57), fill=(91, 52, 29, 255))
    draw.rectangle((x+28, 52, x+36, 58), fill=(55, 35, 25, 255))
    draw.rectangle((x+24, 20, x+40, 28), fill=(70, 70, 72, 255))
    draw.rectangle((x+27, 16, x+37, 23), fill=(130, 130, 135, 255))
    # flame silhouette, direction-specific one-pixel lean
    lean = (d % 3) - 1
    draw.polygon([(x+32+lean, 20), (x+23+lean, 11), (x+29+lean, 5), (x+32+lean, 0), (x+38+lean, 9), (x+40+lean, 16)], fill=(245, 95, 24, 255))
    draw.polygon([(x+32+lean, 17), (x+28+lean, 10), (x+33+lean, 5), (x+37+lean, 13)], fill=(255, 211, 64, 255))
sheet.save(props / "torch_four_direction.png", format="PNG", optimize=True)
normal = Image.new("RGBA", sheet.size, (128, 128, 255, 0))
normal.putalpha(sheet.getchannel("A"))
normal.save(props / "torch_four_direction_normal.png", format="PNG", optimize=True)
print("prepared", asset_dir / "normal.png", props / "torch_four_direction.png")
