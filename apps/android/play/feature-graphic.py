#!/usr/bin/env python3
"""Play feature graphic (1024 x 500) and store icon (512 x 512), from the launcher icon and tokens.

Run from apps/android: python3 play/feature-graphic.py [font.ttc]. Needs Pillow. The tile gradient is
brand_tile_top/bottom from res/values/colors.xml, the mark is the launcher foreground, and the text
uses the white of the launcher mark. As Play asks, the feature graphic is 24-bit PNG without alpha and
the icon a 32-bit PNG (opaque RGBA).
"""
import pathlib
import re
import sys

from PIL import Image, ImageDraw, ImageFont

res = pathlib.Path("app/src/main/res")
out = pathlib.Path("play/listing/en-US/images")
colors = dict(re.findall(r'<color name="(brand_tile_\w+)">#(\w{6})</color>', (res / "values/colors.xml").read_text()))
top, bottom = (tuple(int(colors[k][i:i + 2], 16) for i in (0, 2, 4)) for k in ("brand_tile_top", "brand_tile_bottom"))
foreground = Image.open(res / "drawable-xxxhdpi/ic_launcher_foreground.png").convert("RGBA")
# A launcher shows the middle 72 of the adaptive icon's 108 dp; crop to that, as a launcher would.
inset = round(foreground.width * 18 / 108)
mark = foreground.crop((inset, inset, foreground.width - inset, foreground.height - inset))
font_path = sys.argv[1] if len(sys.argv) > 1 else "/System/Library/Fonts/HelveticaNeue.ttc"


def gradient(width, height):
    tile = Image.new("RGB", (width, height))
    draw = ImageDraw.Draw(tile)
    for y in range(height):
        t = y / max(height - 1, 1)
        draw.line([(0, y), (width, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return tile


def font(size, index):
    return ImageFont.truetype(font_path, size, index=index)


out.mkdir(parents=True, exist_ok=True)

# Store icon: the adaptive icon's full-bleed square (Play applies its own mask).
icon = gradient(512, 512)
icon.paste(mark.resize((512, 512), Image.LANCZOS), (0, 0), mark.resize((512, 512), Image.LANCZOS))
# Play asks for a 32-bit PNG icon: RGBA, fully opaque.
icon.convert("RGBA").save(out / "icon.png", optimize=True)

# Feature graphic: mark on the left, name and line on the right. Nothing important near the edges.
graphic = gradient(1024, 500)
size = 380
big = mark.resize((size, size), Image.LANCZOS)
graphic.paste(big, (30, (500 - size) // 2), big)
draw = ImageDraw.Draw(graphic)
draw.text((440, 175), "SpecWithCode", font=font(78, 1), fill=(255, 255, 255))
draw.text((444, 275), "Follow and steer coding work", font=font(34, 0), fill=(232, 234, 255))
draw.text((444, 318), "on your own computers.", font=font(34, 0), fill=(232, 234, 255))
graphic.save(out / "featureGraphic.png", optimize=True)

for name in ("icon.png", "featureGraphic.png"):
    image = Image.open(out / name)
    print(out / name, image.size, image.mode)
