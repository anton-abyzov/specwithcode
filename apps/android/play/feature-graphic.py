#!/usr/bin/env python3
"""Play feature graphic (1024 x 500) from the launcher icon and tokens; store icon check (512 x 512).

Run from apps/android: python3 play/feature-graphic.py [font.ttc]. Needs Pillow. The tile gradient is
brand_tile_top, brand_tile_center and brand_tile_bottom from res/values/colors.xml, top left to bottom
right; the mark is the launcher foreground, and the text is white. The store icon comes from the Persi
icon kit (play-icon-512.png); this script only stores it as Play asks. As Play asks, the feature graphic
is 24-bit PNG without alpha and the icon a 32-bit PNG (opaque RGBA).
"""
import pathlib
import re
import sys

from PIL import Image, ImageDraw, ImageFont

res = pathlib.Path("app/src/main/res")
out = pathlib.Path("play/listing/en-US/images")
colors = dict(re.findall(r'<color name="(brand_tile_\w+)">#(\w{6})</color>', (res / "values/colors.xml").read_text()))
stops = [tuple(int(colors[k][i:i + 2], 16) for i in (0, 2, 4)) for k in ("brand_tile_top", "brand_tile_center", "brand_tile_bottom")]
foreground = Image.open(res / "drawable-xxxhdpi/ic_launcher_foreground.png").convert("RGBA")
# A launcher shows the middle 72 of the adaptive icon's 108 dp; crop to that, as a launcher would.
inset = round(foreground.width * 18 / 108)
mark = foreground.crop((inset, inset, foreground.width - inset, foreground.height - inset))
font_path = sys.argv[1] if len(sys.argv) > 1 else "/System/Library/Fonts/HelveticaNeue.ttc"


def mix(t):
    # Three stops at 0, 0.5 and 1.
    a, b, t = (stops[0], stops[1], t * 2) if t < 0.5 else (stops[1], stops[2], t * 2 - 1)
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def gradient(width, height):
    # Top left to bottom right, as the launcher tile (android:angle 315).
    tile = Image.new("RGB", (width, height))
    pixels = tile.load()
    span = width + height - 2 or 1
    ramp = [mix(d / span) for d in range(width + height - 1)]
    for y in range(height):
        for x in range(width):
            pixels[x, y] = ramp[x + y]
    return tile


def font(size, index):
    return ImageFont.truetype(font_path, size, index=index)


out.mkdir(parents=True, exist_ok=True)

# Store icon: the kit's full-bleed square (Play applies its own mask), stored as a 32-bit PNG, fully opaque.
icon = Image.open(out / "icon.png")
assert icon.size == (512, 512), icon.size
icon.convert("RGB").convert("RGBA").save(out / "icon.png", optimize=True)

# Feature graphic: mark on the left, name and line on the right. Nothing important near the edges.
graphic = gradient(1024, 500)
size = 380
big = mark.resize((size, size), Image.LANCZOS)
graphic.paste(big, (30, (500 - size) // 2), big)
draw = ImageDraw.Draw(graphic)
draw.text((440, 175), "Persi", font=font(78, 1), fill=(255, 255, 255))
draw.text((444, 275), "Your assistant and coding agents", font=font(34, 0), fill=(243, 239, 249))
draw.text((444, 318), "on your own computers.", font=font(34, 0), fill=(243, 239, 249))
graphic.save(out / "featureGraphic.png", optimize=True)

for name in ("icon.png", "featureGraphic.png"):
    image = Image.open(out / name)
    print(out / name, image.size, image.mode)
